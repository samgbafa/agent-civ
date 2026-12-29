import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, before, test } from 'node:test';
import { activity, archive, arrived, cancel, changeOmpModel, createWorkspace, launch, list, renameWorkspace, send, transcript, unreachable } from './bridge.mjs';

const id = '91111111-0000-4000-8000-000000000003';
const workspaceId = 'wks_1234567890abcdef';
const order = { workspaceId, title: 'Title', prompt: 'Prompt', provider: 'omp/devin/swe-2', mode: 'full', thinking: 'high' };
const originalPath = process.env.PATH;
let directory;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'paseo-bridge-test-'));
  await writeFile(join(directory, 'paseo'), `#!/usr/bin/env node
    const [command, json, ...args] = process.argv.slice(2);
    if (command === 'daemon' && json === 'status' && args[0] === '--json') {
      console.log(JSON.stringify({ listen: '127.0.0.1:49180' }));
      process.exit(0);
    }
    if (json !== '--json') process.exit(1);
    const agentId = ${JSON.stringify(id)};
    const row = {
      id: agentId, name: 'Session', status: 'idle', cwd: '/example',
      workspaceId: ${JSON.stringify(workspaceId)}, provider: 'codex/model',
      updatedAt: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      labels: { 'paseo.parent-agent-id': agentId, 'civ.kind': 'farm' },
    };
    if (command === 'archive') {
      console.log(JSON.stringify({ error: { code: args.at(-1) === agentId ? 'AGENT_ALREADY_ARCHIVED' : 'AGENT_NOT_FOUND' } }));
      process.exit(1);
    }
    const responses = {
      ls: [row, {...row, status: 'closed'}, {...row, archivedAt: row.updatedAt}],
      logs: { agentId, items: [
        { type: 'user_message', messageId: 'm1', text: 'Question' },
        { type: 'reasoning', text: 'Hidden' },
        { type: 'tool_call', callId: 'c0', name: 'bash', detail: 'Hidden' },
        { type: 'tool_call', callId: 'paseo-agent-message:' + agentId + ':final', name: 'agent_finished', status: 'completed', error: null,
          detail: { type: 'plain_text', label: 'A (b)', text: 'Agent ' + agentId + ' (A (b)) finished.\\n\\nHidden', icon: 'bot' } },
        { type: 'user_message', messageId: 'm2', text: 'Agent ' + agentId + ' (A (b)) finished.\\n\\nHidden' },
        { type: 'notification', level: 'info', message: 'Background job x finished' },
        { type: 'user_message', messageId: 'm3', text: 'From Harbor (old) (0a1b2c3d), 14:32:39Z:\\nHello\\nthere' },
        { type: 'tool_call', callId: 'c2', name: 'agent_message',
          agentMessage: { event: 'message', sender: { id: agentId }, text: 'From Harbor (94dbe583), 14:33:00Z:\\nAgain' } },
        { type: 'assistant_message', text: 'a'.repeat(8001) },
      ] },
      send: { agentId, status: 'queued', args },
      run: { agentId, status: 'created', args },
      stop: { stoppedCount: 0, agentIds: [] },
    };
    if (command === 'stop' && args[1] !== agentId) {
      console.error('Warning: Failed to stop agent test: simulated failure');
    }
    if (command === 'send') {
      const { readFileSync, statSync } = require('node:fs'), { dirname } = require('node:path');
      const file = args[args.indexOf('--prompt-file') + 1], mode = (path) => (statSync(path).mode & 0o777).toString(8);
      const text = readFileSync(file, 'utf8');
      if (text.startsWith('hang')) {
        setInterval(() => {}, 1000);
        return;
      }
      if (text.startsWith('fail ')) {
        console.error(text);
        console.log(text.slice(5));
        process.exit(1);
      }
      Object.assign(responses.send, { text, modes: [mode(file), mode(dirname(file))] });
    }
    // Like the CLI: the last entries of all, then the filter. With a filter alone it reads the whole history.
    if (command === 'logs' && args.at(-1) !== agentId) {
      const after = (flag) => args.includes(flag) && args[args.indexOf(flag) + 1];
      let items = Array.from({ length: 900 }, (_, i) => ({ type: i % 3 ? 'assistant_message' : 'user_message', text: 'Entry ' + i }));
      items[0].text = 'Ship it\\n\\n[Map] Message ' + 'a'.repeat(20) + '.';
      items[1].text = 'It says [Map] Message ' + 'b'.repeat(20) + '.';
      if (after('--tail')) items = items.slice(-after('--tail'));
      if (after('--filter')) items = items.filter((item) => item.type === after('--filter'));
      responses.logs = { agentId: args.at(-1), items };
    }
    console.log(JSON.stringify(responses[command]));
  `, { mode: 0o700 });
  process.env.PATH = [directory, originalPath].filter(Boolean).join(delimiter);
});

after(async () => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('lists agents that are not archived, closed ones included', async () => {
  const row = {
    id, title: 'Session', status: 'idle', workspaceId, cwd: '/example', provider: 'codex/model',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', archived: false, waitingOn: 0, running: 0, heartbeats: 0,
    parentId: id, labels: { 'paseo.parent-agent-id': id, 'civ.kind': 'farm' },
  };
  assert.deepEqual(await list(), [row, { ...row, status: 'closed' }]);
});

test('transcript names the senders of agent messages in both formats and drops notices', async () => {
  const messages = await transcript(id);
  assert.deepEqual(messages.slice(0, 3), [
    { key: 'm1', turn: 1, role: 'user', text: 'Question', from: null, clock: null, after: true }, // it thought and used a tool
    { key: 'm3', turn: 5, role: 'user', text: 'Hello\nthere', from: '0a1b2c3d', clock: '14:32:39Z' },
    { key: 'c2', turn: 6, role: 'user', text: 'Again', from: id, clock: '14:33:00Z' },
  ], 'each notice begins a turn too');
  assert.equal(messages[3].turn, 6);
  assert.equal(messages.length, 4);
});

test('activity keeps readable messages and truncates long text', async () => {
  const { messages: said, older } = await activity(id);
  assert.equal(older, false);
  assert.deepEqual(said, [
    { key: 'm1', role: 'user', text: 'Question' },
    { key: 'm3', role: 'user', text: 'Hello\nthere', from: '0a1b2c3d' },
    { key: 'c2', role: 'user', text: 'Again', from: id },
    { key: said.at(-1).key, role: 'assistant', text: said.at(-1).text },
  ]);
  // The end stays: a governor can take a plan back there.
  assert.match(said.at(-1).text, /^a{3990,}\n\n…\n\na{3990,}$/);
});

test('send keeps the text off the command line, in a private file that is gone afterwards', async () => {
  const dir = join(directory, 'outgoing');
  const sent = await send(id, '--help; $(exit 3)\nhello', dir);
  assert.deepEqual([sent.text, sent.modes], ['--help; $(exit 3)\nhello', ['600', '700']]);
  assert.deepEqual(sent.args.filter((arg) => !arg.startsWith(dir)), ['--no-wait', '--behavior', 'steer', '--prompt-file', '--', id]);
  await assert.rejects(send(id, 'fail secret', dir), { message: 'paseo send failed (exit 1)' });
  await assert.rejects(send(id, 'hang', dir, 200), { message: 'paseo send timed out' });
  assert.deepEqual(await readdir(dir), []);
});

test('a failure is certain only when nothing can have come of it', async () => {
  const outcome = async (code, message) => {
    const error = await send(id, 'fail ' + JSON.stringify({ error: { code, message } }), join(directory, 'outgoing')).catch((e) => e);
    assert.doesNotMatch(error.message, /because/);
    return [unreachable(error), error.sure];
  };
  const [away, no, doubt] = [[true, false], [false, true], [false, false]];
  assert.deepEqual(await outcome('DAEMON_UNREACHABLE', 'connect ECONNREFUSED'), away);
  assert.deepEqual(await outcome('PROMPT_FILE_READ_ERROR', 'Failed to read'), no);
  assert.deepEqual(await outcome('SEND_FAILED', 'Failed to send message: Provider is not available, because'), no);
  assert.deepEqual(await outcome('SEND_FAILED', 'Failed to send message: Active turn changed before steering could be delivered'), no);
  for (const message of [
    'omp run did not start within 120 seconds (phase: run start), timeout', 'agent_request_outcome_unknown', 'OMP process exited with code 1',
    'Codex app-server client is closed', 'write EPIPE: broken pipe', 'Request aborted', '',
  ]) assert.deepEqual(await outcome('SEND_FAILED', message), doubt, message);
  for (const code of ['DAEMON_CONNECTION_LOST', 'DAEMON_REQUEST_TIMEOUT', 'UNKNOWN_ERROR', 'SOMETHING_NEW'])
    assert.deepEqual(await outcome(code, 'No'), doubt, code);
  assert.equal((await send(id, 'fail plain text', join(directory, 'outgoing')).catch((e) => e)).sure, false);
});

test('a message is looked for in the whole conversation, and only where the player speaks', async () => {
  const other = '91111111-0000-4000-8000-000000000004';
  assert.equal(await arrived(other, 'a'.repeat(20)), true, 'the first of 900 entries');
  assert.equal(await arrived(other, 'b'.repeat(20)), false, 'an agent quoting it');
  assert.equal(await arrived(other, 'c'.repeat(20)), false);
});

test('launch passes flag-shaped text literally', async () => {
  const prompt = '--help; $(exit 3)\nhello';
  const launched = await launch({ ...order, title: '--help', prompt, labels: { 'civ.town': 'town-1' } });
  assert.deepEqual(launched.args, [
    '--no-wait', '--provider', 'omp/devin/swe-2', '--mode', 'full', '--thinking', 'high',
    '--workspace', workspaceId, '--title=--help', '--label=civ.town=town-1', '--', prompt,
  ]);
});

test('OMP advisor and visit starts opt out of the host fallback chain', async () => {
  const previous = process.env.CIV_HOME;
  const home = join(directory, 'advisor-world');
  process.env.CIV_HOME = home;
  try {
    for (const labels of [{ 'civ.advisor': 'advisor-1' }, { 'civ.visit': 'visit-1' }]) {
      const result = await launch({ ...order, mode: 'ask', labels });
      assert.equal(result.args[result.args.indexOf('--env') + 1], `PI_CONFIG_FILES=${join(home, 'omp-model-policy.yml')}`);
    }
    assert.equal(await readFile(join(home, 'omp-model-policy.yml'), 'utf8'), 'retry:\n  modelFallback: false\ncontextPromotion:\n  enabled: false\n');
  } finally {
    if (previous === undefined) delete process.env.CIV_HOME;
    else process.env.CIV_HOME = previous;
  }
});

test('in-place switches only apply settings to the expected quiet OMP agent', async () => {
  const Saved = globalThis.WebSocket;
  const from = order.provider, to = 'omp/openai-codex/gpt-6.2-sol';
  const base = { id, provider: 'omp', model: 'devin/swe-2', status: 'idle' };
  let agent, applies, features = { agentConfigApply: true };
  globalThis.WebSocket = class {
    constructor(url) {
      assert.equal(url, 'ws://127.0.0.1:49180/ws');
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const { message, type } = JSON.parse(data);
      const event = (type, payload) => queueMicrotask(() => this.onmessage({ data: JSON.stringify({ message: { type, payload } }) }));
      if (type === 'hello') return event('status', { status: 'server_info', features });
      assert.equal(message.agentId, id);
      if (message.type === 'fetch_agent_request') return event('fetch_agent_response', { requestId: message.requestId, agent });
      applies.push(message);
      event('agent.config.apply.response', { requestId: message.requestId, accepted: true, agentId: id });
    }
    close() {}
  };
  try {
    for (const [fields, expected, stop] of [
      [{ provider: 'antigravity' }, 'unchanged'], [{ id: 'another' }, 'unchanged'], [{ archivedAt: '2027-01-01' }, 'unchanged'],
      [{ runtimeInfo: { model: 'devin/another' } }, 'unchanged'], [{ activeTurn: {} }, 'busy'],
      [{ nextTurnPending: true }, 'busy'], [{ pendingPermissions: [{}] }, 'busy'], [{ status: 'running' }, 'busy'],
      [{ status: 'error' }, 'busy'], [{ model: to.slice(4) }, 'changed'],
    ]) {
      agent = { ...base, ...fields };
      applies = [];
      assert.equal(await changeOmpModel(id, { from, to, stop }), expected, JSON.stringify(fields));
      assert.deepEqual(applies, []);
    }
    features = {};
    assert.equal(await changeOmpModel(id, { from, to }), 'unavailable');
    features = { agentConfigApply: true };
    agent = { ...base, status: 'error', waitingOn: 2, backgroundWork: { count: 1 } };
    assert.equal(await changeOmpModel(id, { from, to, stop: 'held' }), 'changed', 'workers and jobs stay with the agent, so they are no reason to wait');
    applies = [];
    agent = { ...base, status: 'closed' };
    assert.equal(await changeOmpModel(id, { from: 'omp', to, stop: 'held' }), 'changed');
    const [{ type, expectedProvider, config }] = applies;
    assert.deepEqual([type, expectedProvider, config], ['agent.config.apply.request', 'omp', { modelId: to.slice(4) }]);
  } finally { globalThis.WebSocket = Saved; }
});

test('archive accepts an agent that is already archived and nothing else', async () => {
  await archive(id);
  await assert.rejects(archive('91111111-0000-4000-8000-000000000004'), { code: 'AGENT_NOT_FOUND' });
});

test('rejects invalid input', async () => {
  await assert.rejects(cancel('--all'), TypeError);
  await assert.rejects(activity(id.slice(0, 7)), TypeError);
  await assert.rejects(launch({ ...order, workspaceId: '--workspace' }), TypeError);
  await assert.rejects(launch({ ...order, provider: '--mode' }), TypeError);
  await assert.rejects(launch({ ...order, mode: 'full --host x' }), TypeError);
  await assert.rejects(launch({ ...order, labels: { 'a=b': 'c' } }), TypeError);
  await assert.rejects(createWorkspace({ path: 'relative', title: 'Title' }), TypeError);
  await assert.rejects(renameWorkspace('--reset', 'Title'), TypeError);
  await assert.rejects(renameWorkspace(workspaceId, ' '), TypeError);
  await assert.rejects(send(id, ' ', directory), TypeError);
  await assert.rejects(send(id, 'a'.repeat(192 * 1024 + 1), directory), RangeError);
});

test('cancel accepts an idle no-op and surfaces CLI interrupt failures', async () => {
  assert.deepEqual(await cancel(id), { stoppedCount: 0, agentIds: [] });
  await assert.rejects(cancel('91111111-0000-4000-8000-000000000004'), /could not interrupt/);
});
