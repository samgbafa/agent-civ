import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { shorten } from './text.mjs';

const execFileAsync = promisify(execFile);
const MAX_INSPECTIONS = 4;
const INSPECT_MS = 1_000;
const ENRICH_MS = 2_500;
const DECISION_MS = 2_000;
const AGENT_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const inspections = new Set();

function isAgentId(id) {
  return typeof id === 'string' && id.length === 36 && AGENT_ID.test(id);
}

function isRequestId(id) {
  return typeof id === 'string' && id.length > 0 && id === id.trim()
    && !id.startsWith('-') && !id.includes('\0') && Buffer.byteLength(id) <= 1024;
}

async function paseo(args, timeout) {
  const command = args[0] === 'permit' ? args.slice(0, 2).join(' ') : args[0];
  const env = { ...process.env };
  delete env.PASEO_AGENT_ID;
  delete env.PASEO_AGENT_CWD;
  delete env.PASEO_WORKSPACE_ID;

  let stdout;
  try {
    ({ stdout } = await execFileAsync('paseo', args, {
      env, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    }));
  } catch (error) {
    if (error.killed) throw new Error(`paseo ${command} timed out`);
    throw new Error(`paseo ${command} failed`);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`Unexpected JSON response from paseo ${command}`);
  }
}

async function inspect(id, deadline) {
  while (inspections.size >= MAX_INSPECTIONS && performance.now() < deadline) {
    await Promise.race(inspections);
  }
  const timeout = Math.min(INSPECT_MS, Math.ceil(deadline - performance.now()));
  if (timeout <= 0) throw new Error('paseo inspect timed out');

  const request = paseo(['inspect', '--json', '--', id], timeout);
  const finished = request.then(() => {}, () => {});
  inspections.add(finished);
  try {
    const response = await request;
    if (response?.Id !== id || !Array.isArray(response.PendingPermissions)) {
      throw new Error('Unexpected JSON response from paseo inspect');
    }
    return response.PendingPermissions.filter(row => isRequestId(row?.id));
  } finally {
    inspections.delete(finished);
  }
}

function permission(row) {
  const tool = typeof row.tool === 'string' && row.tool.trim() ? row.tool.trim() : 'unknown';
  const description = typeof row.description === 'string' ? row.description.trim() : '';
  return {
    id: row.id,
    tool,
    description: tool !== 'unknown' && description && description !== '-' ? description : null,
  };
}

export async function enrich(agents) {
  const asks = agent => agent.status === 'running' && isAgentId(agent.id);
  const rows = agents.map(agent => ({ ...agent, permissions: asks(agent) ? agent.permissions ?? [] : [] }));
  const running = rows.filter(asks);
  const deadline = performance.now() + ENRICH_MS;
  let next = 0;
  async function worker() {
    while (next < running.length && performance.now() < deadline) {
      const row = running[next++];
      try {
        row.permissions = (await inspect(row.id.toLowerCase(), deadline)).map(permission);
      } catch {
        // Keep what was known, so a slow inspection doesn't hide a request.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(running.length, MAX_INSPECTIONS) }, worker));
  return rows;
}

/**
 * Closes a request without an answer, so that its agent goes on. closing is called right before. False when Paseo does not
 * wait for it any more, so it was settled some other way.
 */
export async function release(agentId, requestId, closing = () => {}) {
  if (!isAgentId(agentId)) throw new TypeError('agentId must be a full Paseo agent UUID');
  const pending = await inspect(agentId.toLowerCase(), performance.now() + INSPECT_MS);
  if (!pending.some(row => row.id === requestId)) return false;
  closing();
  await decide(agentId, requestId, false);
  return true;
}

/**
 * Allows or denies a request. shown: { tool, description } as the player saw it. Without the same, nothing is allowed.
 * An error is `sure` when nothing was decided.
 */
export async function decide(agentId, requestId, allowBoolean, shown) {
  if (!isAgentId(agentId)) throw new TypeError('agentId must be a full Paseo agent UUID');
  if (!isRequestId(requestId)) throw new TypeError('requestId must be a Paseo permission request ID');
  if (typeof allowBoolean !== 'boolean') throw new TypeError('allowBoolean must be a boolean');

  const id = agentId.toLowerCase();
  const refuse = message => { throw Object.assign(new Error(message), { sure: true }); };
  const pending = await inspect(id, performance.now() + INSPECT_MS).catch(error => refuse(error.message));
  // The CLI also accepts request prefixes. Require one exact, unambiguous ID.
  const matches = pending.filter(row => row.id.startsWith(requestId));
  if (matches.length !== 1 || matches[0].id !== requestId) refuse('Permission request is no longer pending or its ID is ambiguous');
  if (allowBoolean) {
    const { tool, description } = permission(matches[0]);
    if (description === null) refuse('Permission request details are unavailable. Only denial is possible.');
    if (shown?.tool !== tool || shown.description !== description) refuse('Permission request has changed since it was shown');
  }

  const command = allowBoolean ? 'allow' : 'deny';
  const response = await paseo(['permit', command, '--json', '--', id, requestId], DECISION_MS);
  const result = Array.isArray(response) && response.length === 1 ? response[0] : null;
  const expected = allowBoolean ? 'allowed' : 'denied';
  if (result?.agentId !== id || result.requestId !== requestId || result.result !== expected) {
    throw new Error(`Unexpected JSON response from paseo permit ${command}`);
  }
  return result;
}

/** The tools with which agents ask the person in front of them, as Paseo names their requests. */
const ASK_TOOLS = /^(?:OMP ask|ask|ask_user|AskUserQuestion|request_user_input(?:_async)?)$/;
export const isAskTool = (tool) => ASK_TOOLS.test(tool);
/**
 * Which question belongs to which request: a Map of request ID -> { asks, call }. Of OMP's own tool, Paseo passes on the
 * first line only. taken: the calls that belong to other requests. One call can ask several things in turn, and only
 * the first has its text, so a call never counts for two. A request that nobody can place for certain is not in the Map.
 */
export function askedWith(items, requests, taken = []) {
  const calls = [...new Map(items.filter((i) => i?.type === 'tool_call' && i.callId && isAskTool(i.name)).map((i) => [i.callId, i])).values()];
  const found = new Map(requests.map((id) => [id, calls.find((c) => id === c.callId || id === 'permission-' + c.callId)]).filter(([, call]) => call)); // Codex
  const left = calls.filter((c) => c.status === 'running' && !taken.includes(c.callId) && ![...found.values()].includes(c)), rest = requests.filter((id) => !found.has(id));
  if (rest.length === 1 && left.length === 1) found.set(rest[0], left[0]);
  return new Map([...found].flatMap(([id, { callId: call, detail }]) => {
    const text = detail?.label ?? detail?.input?.questions?.[0]?.question ?? detail?.input?.question ?? detail?.text?.split('\n')[0];
    return typeof text === 'string' && text.trim() && text !== 'Question' ? [[id, { asks: shorten(text.trim(), 500), call }]] : [];
  }));
}
