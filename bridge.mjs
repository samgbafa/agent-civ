import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { isCardNote } from './cards.mjs';
import { telegramWords } from './telegram-wire.mjs';
import { isCheckText } from './checking.mjs';
import { apart } from './public/files.js';
import { isFullText, isGoOn } from './limits.mjs';
import { isSafetyNote } from './safety.mjs';
import { squeeze } from './text.mjs';
import { openStore } from './store.mjs';

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024, MAX_HISTORY_BYTES = 256 * 1024 * 1024;
const READ_MS = 15_000;
// Sending waits until the agent has begun its turn. The CLI gives up on that after 150 seconds.
const SEND_MS = 160_000;
const CREATE_MS = 90_000;
const HISTORY_MS = 60_000;
const TRANSCRIPT_ITEMS = 200, ALL_ITEMS = 1_000_000;
export const DEED_LOOKBACK = 6000; // the deepest window from which the app judges tool calls
const FURTHER_ITEMS = [2000, DEED_LOOKBACK]; // most entries are tool calls; 6,000 come close to MAX_OUTPUT_BYTES
const ACTIVITY_LIMIT = 60;
const MESSAGE_LIMIT = 8_000;
const AGENT_ID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const PASEO_ID = /^[a-z\d][a-z\d_-]{0,127}$/i;
const PROVIDER = /^[a-z\d][\w.-]*(?:\/[\w.:-]+)*$/i;
const OPTION_ID = /^[a-z\d][\w.-]{0,63}$/i;
const REQUEST = /^(?!-)[^\0]{1,256}$/;
const LABEL = /^[a-z][\w.-]{0,63}$/i;
// What a delivered agent message and a daemon notice look like in a transcript.
const FROM_AGENT = /^From .{1,300}? \(([\da-f]{8})\), (\d\d:\d\d:\d\dZ):\n/;
// The line that names a message from the map, so that a look at the transcript tells whether it arrived.
const MARK = /\n\n\[Map\] Message ([a-z\d]+)\.(?=\s*$|\n)/;
const PASEO_CALL = 'paseo-agent-message:'; // what the IDs of tool calls begin with that bring messages and notices
const NOTICE = /^Agent [\da-f-]{36}(?: \(.*\))? (?:finished|errored|needs permission|is unavailable|was (?:closed|canceled|archived|deleted))\b/;

function agentId(id) {
  if (typeof id !== 'string' || id.length !== 36 || !AGENT_ID.test(id)) {
    throw new TypeError('id must be a full Paseo agent UUID');
  }
  return id.toLowerCase();
}

function check(value, pattern, label) {
  if (typeof value !== 'string' || !pattern.test(value) || value !== value.trim()) {
    throw new TypeError(`${label} is not valid`);
  }
  return value;
}

function checkText(value, label, maxBytes) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new TypeError(`${label} must be a nonblank string without NUL characters`);
  }
  if (Buffer.byteLength(value) > maxBytes) {
    throw new RangeError(`${label} must be at most ${maxBytes} UTF-8 bytes`);
  }
}

function invalidResponse(command) {
  return new Error(`Unexpected JSON response from paseo ${command}`);
}

/** The CLI prints { error: { code, message } } when a command fails. */
function cliError(...outputs) {
  for (const output of outputs) {
    try {
      const { code, message } = JSON.parse(output).error;
      if (/^[A-Z_]{1,64}$/.test(code)) return { code, message: String(message ?? '') };
    } catch {
      // Plain text, or nothing at all.
    }
  }
}

const NO_LINE = ['NO_CLI', 'DAEMON_UNREACHABLE', 'DAEMON_NOT_RUNNING', 'DAEMON_NOT_READY', 'AUTH_REQUIRED', 'AUTH_FAILED'];
/** Whether a command failed before it could reach the daemon, so that nothing came of it. */
export const unreachable = (error) => NO_LINE.includes(error.code);

// The CLI stopped over what it was given, before it asked the daemon.
const NOT_ASKED = [
  'AGENT_NOT_FOUND', 'WORKSPACE_NOT_FOUND', 'MISSING_AGENT_ID', 'MISSING_PROMPT', 'CONFLICTING_PROMPT_INPUT',
  'PROMPT_FILE_READ_ERROR', 'INVALID_OPTIONS', 'INVALID_LABEL', 'INVALID_THINKING_OPTION',
];
// The daemon answered no. When its reason sounds like a line that broke, the agent may have the message all the same.
const SAID_NO = ['SEND_FAILED', 'AGENT_CREATE_FAILED'];
const DOUBT = /tim(e|ing)|abort|cancel|unknown|clos|exit|connect|transport|socket|pipe|stdin|reset|lost|gone|ECONN/i;
/** Whether what the daemon said is a plain no, so that nothing came of it. */
export const isPlainNo = (reason) => reason !== '' && !DOUBT.test(reason);
const isSure = (failure) => NOT_ASKED.includes(failure?.code) || (SAID_NO.includes(failure?.code) && isPlainNo(failure.message));

/** as: the agent in whose name this happens. What it starts is its subagent, and what it writes comes from it. */
async function paseo(command, args, timeout = READ_MS, as = null, maxBuffer = MAX_OUTPUT_BYTES) {
  // Keep the daemon configuration, but don't attribute app actions to a
  // Paseo agent that happened to start the bridge.
  const env = { ...process.env };
  delete env.PASEO_AGENT_ID;
  delete env.PASEO_AGENT_CWD;
  delete env.PASEO_WORKSPACE_ID;
  if (as) env.PASEO_AGENT_ID = agentId(as);

  let result;
  try {
    result = await execFileAsync('paseo', [...command.split(' '), '--json', ...args], {
      env,
      encoding: 'utf8',
      shell: false,
      timeout,
      maxBuffer,
    });
  } catch (error) {
    // Node's original error can contain the complete prompt and CLI output.
    if (error.code === 'ENOENT') throw Object.assign(new Error('paseo executable was not found on PATH'), { code: 'NO_CLI' });
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw Object.assign(new Error(`paseo ${command} exceeded the output limit`), { long: true });
    }
    if (error.killed) throw new Error(`paseo ${command} timed out`);
    const exitCode = Number.isInteger(error.code) ? ` (exit ${error.code})` : '';
    const failure = cliError(error.stdout, error.stderr);
    // sure: nothing came of it. Its message can quote the prompt, so it stays here.
    throw Object.assign(new Error(`paseo ${command} failed${exitCode}`), { code: failure?.code, sure: isSure(failure) });
  }

  // The CLI reports interrupt failures on stderr with a successful exit.
  if (command === 'stop' && /^Warning: Failed to stop agent /m.test(result.stderr)) {
    throw new Error('paseo stop could not interrupt the agent');
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw invalidResponse(command);
  }
}

/** As Paseo counts: a heartbeat is no work. */
export const countedWork = ({ backgroundWork }) => backgroundWork?.runningCount ?? backgroundWork?.count ?? 0;

async function agents(args) {
  const rows = await paseo('ls', args);
  if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== 'string')) {
    throw invalidResponse('ls');
  }
  const home = homedir();
  return rows.map(row => ({
    id: row.id,
    title: row.name ?? null,
    status: row.status ?? null,
    workspaceId: row.workspaceId ?? null,
    cwd: row.cwd === '~' || row.cwd?.startsWith('~/') ? home + row.cwd.slice(1) : row.cwd ?? null,
    provider: row.provider ?? null,
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
    archived: Boolean(row.archivedAt) || row.status === 'archived',
    waitingOn: row.waitingOn ?? countedWork(row), // programs it left running, and other agents it wants to hear from
    running: countedWork(row), // the programs alone
    heartbeats: row.backgroundWork?.heartbeatCount ?? 0,
    parentId: row.labels?.['paseo.parent-agent-id'] ?? null,
    labels: row.labels ?? {},
  }));
}

/** Every agent that is not archived, on the whole host. */
export async function list() {
  return (await agents(['--global', '--background'])).filter(row => !row.archived);
}

/** Paseo's list gives the target agent's short ID, but not who created a new-agent schedule. */
export async function scheduleTargets() {
  const rows = await paseo('schedule ls', ['--all']);
  if (!Array.isArray(rows)) throw invalidResponse('schedule ls');
  return rows.flatMap(({ target, name, status }) => {
    const prefix = /^agent:([a-f\d]{7,36})$/i.exec(target)?.[1];
    return prefix && status !== 'completed' && typeof name === 'string' && name.trim() ? [{ prefix, name: squeeze(name, 160) }] : [];
  });
}

/** Every agent one agent created, archived ones included. */
export function children(id) {
  return agents(['--all', '--global', `--label=paseo.parent-agent-id=${agentId(id)}`]);
}

/** How a message begins that asks a governor, or the chancellor, for a handover. */
export const changing = (role) => `The player has asked to change ${role}.`;
export const CHANGING = /^The player has asked to change (?:governor|chancellor)\./;
export const ANSWERED = '[Map] About a request to the player: ';
/** And one that prepares a governor for a model in another program, or meets it there. What it answers is for the map. */
export const MODEL_NOTE = '[Map] Change of model. ';

/**
 * The latest conversation, oldest first: [{ key, turn, role, text, from, clock, mark?, byMap?, resumes?, files?, after?, ended? }].
 * from is the sender's agent ID (or its first 8 characters) when another agent
 * wrote the message. Daemon notices are left out. A message or a notice begins a new turn, and what the agent says until
 * the next one belongs to it. mark names a message the map sent, files are what the player attached to it: those that
 * `holds` knows. after: the agent thought or used a tool after this message and before the next one. ended: the agent said this
 * last before a notice came, so its turn was over. byMap: the map wrote it by itself, so it is not the player's word.
 * resumes: it told the agent to go on after a usage limit or a safety stop, so the turn that was cut short goes on.
 * completes: it asked the agent to complete cards, see cards.mjs. growing: nothing else has come from the agent since, so while
 * it is at work, more of this message can follow.
 *
 * Reads the raw tail. deep: the whole conversation, for what must not depend on how much has come since.
 */
export async function transcript(id, holds, deep = false) {
  return (await transcriptWindow(id, holds, deep ? ALL_ITEMS : TRANSCRIPT_ITEMS)).messages;
}

/**
 * The same, with what the agent did in between: { messages, deeds, limited }. deeds: [{ key, name, status, kind, command?,
 * path?, input? }] for every tool it used in the order of the conversation. What the tools answered is left out.
 * limited: whether the tail filled its limit, measured before filtering out tool calls. rest: the first message may lack its beginning.
 */
export async function transcriptWindow(id, holds, items = TRANSCRIPT_ITEMS) {
  const response = await paseo('logs', ['--tail', String(items), '--', agentId(id)], ...(items === ALL_ITEMS ? [HISTORY_MS, null, MAX_HISTORY_BYTES] : []));
  if (!Array.isArray(response?.items)) throw invalidResponse('logs');
  const limited = response.items.length >= items;
  return { ...wordsIn(response.items, holds), limited, rest: limited && isRest(response.items) };
}

/**
 * Reads a conversation back until reaches(messages) says that it is far enough. Most of what Paseo keeps are tool calls, so a
 * fixed number of entries can hold a few words or hundreds. limited: there is more before these. short: and it was not
 * far enough, but reading on failed.
 * The last step asks for the words alone. Paseo looks through all of the conversation for that, 5 to 10 seconds for the
 * longest ones, and leaves out what other agents wrote and its own notices. Then `near` has the messages of the step
 * before, with nothing left out, and deeds reach back only as far as those.
 */
export async function readBack(id, holds, reaches) {
  let window = await transcriptWindow(id, holds, TRANSCRIPT_ITEMS);
  const enough = () => !window.limited || reaches(window.messages);
  const further = async (ask) => {
    try {
      window = await ask();
    } catch (error) {
      if (unreachable(error)) throw error;
      return false;
    }
    return true;
  };
  for (const items of FURTHER_ITEMS) if (enough() || !(await further(() => transcriptWindow(id, holds, items)))) break;
  if (enough()) return window;
  const all = await further(async () => {
    const response = await paseo('logs', ['--filter', '_message', '--', agentId(id)], HISTORY_MS, null, MAX_HISTORY_BYTES);
    if (!Array.isArray(response?.items)) throw invalidResponse('logs');
    return { messages: wordsIn(response.items, holds).messages, near: window.messages, deeds: window.deeds, limited: false };
  });
  return all ? window : { ...window, short: true };
}

/** Whether the first of these entries can be the rest of a message that begins before them. */
export const isRest = (items) => items[0]?.type === 'assistant_message';
/**
 * at and seq go along to the messages from entries that have them, see paseo-history.mjs.
 * What reaches an agent while it writes stands in the middle of its words. Paseo puts them together again under their ID,
 * but not across notices and the messages of other agents. So that happens here, before anybody reads a card in half a message.
 */
export function wordsIn(items, holds) {
  const messages = [], deeds = [];
  let turn = 0, origin = null, growing = null; // growing: { id, m }, the agent's words as long as nothing else has come from it
  for (const entry of items) {
    // Paseo writes a failed turn as an answer that begins with “[System Error] ”, or as an entry of its own.
    const item = entry?.type === 'error' ? { ...entry, type: 'assistant_message', text: '[System Error] ' + entry.message } : entry;
    const sender = item?.type === 'tool_call' ? item.agentMessage?.sender?.id : undefined;
    const role = item?.type === 'assistant_message' ? 'assistant'
      : item?.type === 'user_message' || sender ? 'user' : null;
    const raw = sender ? item.agentMessage.text : item?.text;
    // A notice is a tool call that Paseo made, not the agent, or one from the agent's own program. In some conversations it
    // is written like a message.
    const notice = role ? role === 'user' && NOTICE.test(raw)
      : item?.type === 'notification' || (item?.type === 'tool_call' && String(item.callId).startsWith(PASEO_CALL));
    if (!notice && !sender && item?.type === 'tool_call') {
      const { type: kind, command, filePath, Path, AbsolutePath, cwd, input, url } = item.detail ?? {};
      // OMP finishes the tool call when it moves the shell to the background, not when that shell has exited. backgrounded: why it did that.
      const moved = item.status === "completed" && !item.error && /^\[backgrounded as [\w.-]+(?: \(([^()]*)\))?, deadline [^\]]*\]\s*$/.exec(item.detail?.output ?? "");
      deeds.push({ key: item.callId, name: item.name, status: item.status, kind, command, path: filePath ?? AbsolutePath ?? Path, cwd: cwd ?? input?.cwd, input, origin,
        ...(url && { url }), ...(Number.isSafeInteger(entry.seq) && { seq: entry.seq }), ...(moved && { backgrounded: moved[1] ?? "for another reason" }) });
    }
    if (notice) {
      turn++;
      if (messages.at(-1)?.role === 'assistant' && !messages.at(-1).after) messages.at(-1).ended = true;
    }
    // What an agent does after its last words is not among the messages, but whoever reads them can see that there was something.
    if (messages.at(-1)?.turn === turn && !role && !notice && ['tool_call', 'reasoning'].includes(item?.type) && !String(item.callId).startsWith('paseo-')) messages.at(-1).after = true;
    if (role === 'assistant' && growing?.id && growing.id === item.messageId) {
      growing.m.text += raw;
      continue;
    }
    if (role !== 'user' && !notice && item?.type !== 'plugin') growing = null;
    if (notice || !role || typeof raw !== 'string' || !raw.trim()) continue;
    const header = role === 'user' ? FROM_AGENT.exec(raw) : null;
    const mark = role === 'user' ? MARK.exec(raw)?.[1] : undefined, resumes = Boolean(mark) && !sender && !header && (isGoOn(raw) || isSafetyNote(raw));
    const completes = Boolean(mark) && !sender && !header && isCardNote(raw);
    const byMap = resumes || completes || (role === 'user' && !sender && !header && (CHANGING.test(raw) || raw.startsWith(ANSWERED) || raw.startsWith(MODEL_NOTE) || isCheckText(raw) || isFullText(raw)));
    if (role === 'user' && !resumes) turn++;
    const said = header ? raw.slice(header[0].length) : raw;
    const wire = mark ? said.replace(MARK, '') : said;
    const telegram = role === 'user' && !sender && !header && telegramWords(mark, wire) !== undefined;
    const { words: text, files } = role === 'user' && !telegram ? apart(wire, holds) : { words: wire, files: [] };
    const key = item.callId ?? item.messageId ?? createHash('sha256').update(raw).digest('hex').slice(0, 24);
    if (role === 'user') origin = mark ?? key;
    messages.push({
      key,
      turn,
      role,
      text,
      from: sender ?? header?.[1] ?? null,
      clock: header?.[2] ?? null,
      ...(entry.at && { at: entry.at }),
      ...(entry.seq !== undefined && { seq: entry.seq }),
      ...(mark && { mark }),
      ...(byMap && { byMap }),
      ...(telegram && { telegram }),
      ...(role === 'assistant' && item.messageId && { anchored: true }),
      ...(resumes && { resumes }),
      ...(completes && { completes }),
      ...(files.length && { files: files.map(({ path, ...file }) => file) }),
    });
    if (role === 'assistant') growing = { id: item.messageId, m: messages.at(-1) };
  }
  if (growing) growing.m.growing = true;
  return { messages, deeds };
}

/** What Paseo says about an agent right now: its mode, the model it really runs on, the requests it waits with, and whether it works. */
export async function inspect(id) {
  const { Id, Mode, Provider, Model, PendingPermissions, Status, UpdatedAt } = await paseo('inspect', ['--', agentId(id)]);
  if (Id !== id) throw invalidResponse('inspect');
  return {
    mode: Mode ?? null, model: Provider && Model ? Provider + '/' + Model : null, requests: PendingPermissions ?? [],
    status: Status ?? null, updatedAt: UpdatedAt ?? null,
  };
}

/** The CLI advertises mode labels, not IDs. Callers must also know what a mode actually enforces. */
export async function providerModes(provider) {
  check(provider, OPTION_ID, 'provider');
  const providers = await paseo('provider ls', []);
  if (!Array.isArray(providers)) throw invalidResponse('provider ls');
  const row = providers.find((row) => row.provider === provider && row.status === 'available' && row.enabled === 'Enabled');
  return typeof row?.modes === 'string' ? row.modes.split(',').map((label) => label.trim().toLowerCase()) : [];
}

export async function providerModels(provider) {
  check(provider, OPTION_ID, "provider");
  const rows = await paseo("provider models", [provider]);
  if (!Array.isArray(rows)) throw invalidResponse("provider models");
  return rows.map(({ id }) => id);
}

/** Answers a request of an agent. why: what the agent hears with a no, where its provider passes that on. */
export async function answer(id, request, allow, why) {
  check(request, REQUEST, 'request');
  const command = allow ? 'permit allow' : 'permit deny';
  const reply = await paseo(command, [...(allow ? [] : ['--message', why]), '--', agentId(id), request]);
  if (reply?.length !== 1 || reply[0].agentId !== id || reply[0].requestId !== request || reply[0].result !== (allow ? 'allowed' : 'denied'))
    throw invalidResponse(command);
}

/** The last things that happened in a conversation, as Paseo has them. */
export async function tail(id, items) {
  const response = await paseo('logs', ['--tail', String(items), '--', agentId(id)]);
  if (!Array.isArray(response?.items)) throw invalidResponse('logs');
  return response.items;
}

/** Messages as a page gets them. leaveOut: takes the cards out of what an agent said, see elsewhere.mjs. */
export const forReading = (messages, leaveOut) => messages.map((m) => {
  const { key, role, from, mark, byMap, telegram, files, at } = m, { text, cards = [], writing } = role === 'assistant' && leaveOut ? leaveOut(m) : m;
  return { key, role, text: telegram ? text : squeeze(text, MESSAGE_LIMIT), ...(from && { from }), ...(mark && { mark }), ...(byMap && { byMap }), ...(telegram && { telegram }), ...(files && { files }), ...(at && { at }),
    ...(cards.length > 0 && { cards: cards.map((c) => (c.text ? { ...c, text: squeeze(c.text, MESSAGE_LIMIT) } : c)) }), ...(writing && { writing }) };
});
/** The end of a conversation: { messages, older, said }. older: whether there is more before it. said: the same messages, whole. */
export async function activity(id, holds, leaveOut) {
  const { messages, limited, rest } = await transcriptWindow(id, holds);
  if (rest && messages.length > 1) messages.shift(); // the page before this one has all of it
  const said = messages.slice(-ACTIVITY_LIMIT);
  return { messages: forReading(said, leaveOut), older: limited || messages.length > ACTIVITY_LIMIT, said };
}

/** A prompt that starts with a command is the agent's program's to read, so nothing may be added to it. */
export const isCommand = (prompt) => /^\s*\/[^\s/]+(\s|$)/.test(prompt);
/** Signs a prompt with the ID of its message. */
export const signed = (prompt, mark) => `${prompt}\n\n[Map] Message ${mark}.`;

/** Whether an agent's conversation holds the signed message: all of it, or the latest part for one in the name of an agent. */
export async function arrived(id, mark, fromAgent = false) {
  const response = await paseo('logs', [...(fromAgent ? ['--tail', '1000'] : ['--filter', 'user_message']), '--', agentId(id)], HISTORY_MS);
  if (!Array.isArray(response?.items)) throw invalidResponse('logs');
  return response.items.some((item) => {
    const text = item?.type === 'user_message' ? item.text : item?.agentMessage?.text;
    return typeof text === 'string' && MARK.exec(text)?.[1] === mark;
  });
}

/**
 * Resolves once Paseo has the message. The CLI names every attempt anew, so sending again means a second message.
 * as: the agent it comes from, or else the player. The text goes through a file in dir, because every user of this machine can read a command line.
 */
export async function send(id, prompt, dir, timeout = SEND_MS, as = null, behavior = 'steer') {
  // It goes in a file, so it can be longer than what fits on a command line.
  const target = agentId(id);
  checkText(prompt, 'prompt', 192 * 1024);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, randomUUID() + '.tmp'); // backups leave .tmp files out
  try {
    await writeFile(file, prompt, { mode: 0o600, flag: 'wx' });
    const response = await paseo('send', ['--no-wait', '--behavior', behavior, '--prompt-file', file, '--', target], timeout, as);
    if (response?.agentId !== target || typeof response.status !== 'string') {
      throw invalidResponse('send');
    }
    return response;
  } finally {
    await rm(file, { force: true });
  }
}

/**
 * Paseo's local daemon API: the same fetch and agent.config.apply messages as
 * @getpaseo/client. The CLI's update command cannot set a model. Discover the
 * loopback listener through the CLI; never read the daemon's files or expose
 * the socket to the browser. Once sent, a broken connection is not a refusal.
 */
export async function changeOmpModel(id, { from, to, stop, stands }) {
  const agent = agentId(id);
  const modelId = check(to, PROVIDER, 'model').slice('omp/'.length);
  if (!(from === 'omp' || from.startsWith('omp/')) || !to.startsWith('omp/')) throw new TypeError('Expected two OMP models');
  const { listen } = await paseo('daemon status', [], 4000).catch(() => ({}));
  if (typeof listen !== 'string' || !/^(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/.test(listen)) return 'unavailable';
  const ws = new WebSocket(`ws://${listen}/ws`);
  let sent = false;
  try {
    return await new Promise((resolve) => {
      const finish = (result) => { clearTimeout(timer); resolve(result); };
      const lost = () => finish(sent ? 'unknown' : 'unavailable');
      const timer = setTimeout(lost, READ_MS).unref();
      ws.onclose = ws.onerror = lost;
      const request = (type, fields) => {
        ws.send(JSON.stringify({ type: 'session', message: { type, agentId: agent, ...fields } }));
      };
      const fetchId = randomUUID(), applyId = randomUUID();
      ws.onopen = () => ws.send(JSON.stringify({
        type: 'hello', protocolVersion: 1, clientType: 'cli', clientId: 'agent-civ-models',
        capabilities: { all_providers: true },
      }));
      ws.onmessage = ({ data }) => {
        let message;
        try { message = JSON.parse(data).message; } catch { return lost(); }
        const { type, payload } = message ?? {};
        if (type === 'status' && payload?.status === 'server_info') {
          if (!payload.features?.agentConfigApply) return finish('unavailable');
          request('fetch_agent_request', { requestId: fetchId });
        } else if (type === 'fetch_agent_response' && payload?.requestId === fetchId) {
          const a = payload.agent;
          if (!a || a.id !== agent || a.archivedAt || a.provider !== 'omp') return finish('unchanged');
          const current = 'omp/' + (a.runtimeInfo?.model ?? a.model);
          if (current === to) return finish('changed');
          if (from !== 'omp' && current !== from) return finish('unchanged');
          // What it left running and the agents it waits for stay with it: the model changes, the program and its conversation don't.
          if (a.activeTurn || a.nextTurnPending || a.pendingPermissions?.length ||
              (a.status !== 'idle' && a.status !== 'closed' && !((stop || stands) && a.status === 'error'))) return finish('busy');
          sent = true;
          request('agent.config.apply.request', { requestId: applyId, expectedProvider: 'omp', config: { modelId } });
        } else if (type === 'agent.config.apply.response' && payload?.requestId === applyId && payload.agentId === agent) {
          finish(payload.accepted ? 'changed' : 'rejected');
        }
      };
    });
  } finally {
    ws.close();
  }
}

/** Loads an agent anew, or one that Paseo has unloaded. It gets no message. */
export const reload = (id) => paseo('agent reload', ['--', agentId(id)], SEND_MS);

/** Paseo keeps the environment when it resumes the agent. The overlay stays with the world across code updates. */
export function fixedOmpModel(home, store = openStore(home)) {
  const name = 'omp-model-policy.yml';
  store.write(name, 'retry:\n  modelFallback: false\ncontextPromotion:\n  enabled: false\n', { sure: true });
  return join(home, name);
}

export async function launch({ workspaceId, title, prompt, provider, mode, thinking, configFile, labels = {}, as = null }) {
  check(workspaceId, PASEO_ID, 'workspaceId');
  checkText(title, 'title', 512);
  checkText(prompt, 'prompt', 64 * 1024);
  check(provider, PROVIDER, 'provider');
  check(mode, OPTION_ID, 'mode');
  if (thinking !== undefined) check(thinking, OPTION_ID, 'thinking');
  if (configFile !== undefined && (!isAbsolute(configFile) || configFile.includes('\0')))
    throw new TypeError('configFile must be an absolute path');
  const flags = Object.entries(labels).map(([name, value]) => {
    check(name, LABEL, 'label name');
    checkText(value, 'label value', 256);
    return `--label=${name}=${value}`;
  });
  // Advisor visits and advisors must not inherit the machine chain either. Their branch uses these same launch labels.
  if (!configFile && provider.startsWith('omp/') && (labels['civ.advisor'] || labels['civ.visit']))
    configFile = fixedOmpModel(resolve(process.env.CIV_HOME || join(homedir(), '.local/share/agent-civ/world')));
  const response = await paseo('run', [
    '--no-wait', '--provider', provider, '--mode', mode, ...(thinking === undefined ? [] : ['--thinking', thinking]),
    '--workspace', workspaceId, `--title=${title}`, ...(configFile ? ['--env', `PI_CONFIG_FILES=${configFile}`] : []), ...flags, '--', prompt,
  ], CREATE_MS, as);
  if (!AGENT_ID.test(response?.agentId) || typeof response.status !== 'string') {
    throw invalidResponse('run');
  }
  return response;
}

export async function cancel(id) {
  const target = agentId(id);
  const response = await paseo('stop', ['--', target]);
  if (!Number.isInteger(response?.stoppedCount) || !Array.isArray(response.agentIds)) {
    throw invalidResponse('stop');
  }
  return response;
}

/** Keeps a settled worker independent of its former parent's archive cascade. */
export async function detach(id) {
  const target = agentId(id);
  const response = await paseo('agent detach', ['--', target]);
  if (response?.agentId !== target || response.status !== 'detached') throw invalidResponse('agent detach');
}

/** Interrupts and archives an agent. An agent that is already archived is a success. */
export async function archive(id) {
  const target = agentId(id);
  let response;
  try {
    response = await paseo('archive', ['--force', '--', target]);
  } catch (error) {
    if (error.code === 'AGENT_ALREADY_ARCHIVED') return;
    throw error;
  }
  if (response?.agentId !== target || response.status !== 'archived') throw invalidResponse('archive');
}

/** Registers a local workspace for an existing directory and returns its ID. */
export async function createWorkspace({ path, title }) {
  if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) {
    throw new TypeError('path must be an absolute directory');
  }
  checkText(title, 'title', 512);
  const response = await paseo('workspace create', [
    '--isolation', 'local', `--path=${path}`, `--title=${title}`, '--no-background',
  ], CREATE_MS);
  if (!PASEO_ID.test(response?.workspaceId ?? '')) throw invalidResponse('workspace create');
  return response.workspaceId;
}

/** Gives a workspace another title. */
export async function renameWorkspace(workspaceId, title) {
  check(workspaceId, PASEO_ID, 'workspaceId');
  checkText(title, 'title', 512);
  const response = await paseo('workspace rename', ['--', workspaceId, title]);
  if (response?.workspaceId !== workspaceId) throw invalidResponse('workspace rename');
}

/** Removes a workspace registration and its agents. The directory stays. */
export async function archiveWorkspace(workspaceId) {
  check(workspaceId, PASEO_ID, 'workspaceId');
  const active = await paseo('workspace ls', ['--background']);
  if (!Array.isArray(active)) throw invalidResponse('workspace ls');
  if (!active.some(row => row?.workspaceId === workspaceId)) return;
  const response = await paseo('workspace archive', ['--', workspaceId]);
  if (response?.workspaceId !== workspaceId || response.status !== 'archived') {
    throw invalidResponse('workspace archive');
  }
}
