import { WHOLE } from './regions.mjs';
import { regionGroups } from './installation.mjs';
// reads: nothing
// A small Paseo and a game on it, for tests about what agents and the player say to each other.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import childProcess from 'node:child_process';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';
import './patience.mjs';
import { bestSites, generate } from './public/world.js';

// Agents and their conversations in one JSON file. p.mute: the answer to this command gets lost, after Paseo acted on it.
// p.count: writes down every call. p.slow: see stage.late.
// p.ready: what the next governor says when it is asked to take over. The one before then hands over at once too.
// p.noTail: all conversation reads fail (true), or those that reach further back than this many entries. p.refuse: a plain no to this command.
const PASEO = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmdirSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const file = __dirname + '/paseo.json';
if (!process.inline) {
  for (;;) try { mkdirSync(file + '.lock'); break; } catch (error) {
    if (error.code !== 'EEXIST') process.exit(1);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
  }
  process.on('exit', () => rmdirSync(file + '.lock'));
}
const p = JSON.parse(readFileSync(file, 'utf8')), args = process.argv.slice(2), last = args.at(-1);
const command = ['workspace', 'permit', 'provider', 'agent', 'schedule', 'daemon'].includes(args[0]) ? args.slice(0, 2).join(' ') : args[0];
const many = (name) => args.filter(a => a.startsWith('--' + name + '=')).map(a => a.slice(name.length + 3));
const next = (name) => args[args.indexOf('--' + name) + 1];
const labels = () => Object.fromEntries(many('label').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
if (p.count) appendFileSync(file + '.calls', args.join(' ') + '\\n');
if (p.offline === true || p.offline === command) { console.log(JSON.stringify({ error: { code: 'DAEMON_UNREACHABLE' } })); process.exit(1); }
if (command === 'logs' && (p.noTail === true || p.noTail && (args.includes('--filter') || next('tail') > p.noTail))) process.exit(1);
if (p.refuse === command) { console.log(JSON.stringify({ error: { code: 'AGENT_CREATE_FAILED', message: 'Model is not available' } })); process.exit(1); }
const me = p.agents.find(a => a.id === process.env.PASEO_AGENT_ID); // in whose name
const agent = p.agents.find(a => a.id === last);
const permit = (result) => {
  const a = p.agents.find(a => a.id === args.at(-2));
  a.pending = a.pending.filter(r => r.id !== last);
  (p.permits ||= []).push([last, result]);
  return [{ agentId: a.id, requestId: last, result }];
};
const replies = {
  ls: () => p.agents.filter(a => (args.includes('--all') || !a.archivedAt) && Object.entries(labels()).every(([k, v]) => a.labels[k] === v)),
  'provider ls': () => p.providers ?? [
    { provider: 'antigravity', status: 'available', enabled: 'Enabled', modes: 'Default, Accept edits, Auto, Plan, Full access' },
    { provider: 'omp', status: 'available', enabled: 'Enabled', modes: 'Full Access, Write Approval, Always Ask' },
  ],
  'provider models': () => (p.models?.[last] ?? {
    antigravity: ['gemini-4-neon', 'mythos'], omp: ['anthropic/claude-opus-5-6', 'openai-codex/gpt-6.2-sol'],
  }[last] ?? []).map(id => ({ id })),
  run() {
    const a = { id: randomUUID(), name: many('title')[0], provider: next('provider'), status: 'running', labels: { ...labels(), ...(me && { 'paseo.parent-agent-id': me.id }) }, workspaceId: next('workspace'), createdAt: p.date, updatedAt: p.date, mode: next('mode') };
    p.agents.push(a);
    p.logs[a.id] = [{ type: 'user_message', messageId: randomUUID(), text: last }];
    if (p.ready && a.labels['civ.handover']) {
      p.logs[a.id].push({ type: 'assistant_message', messageId: randomUUID(), text: 'CIV READY ' + a.labels['civ.handover'] + '\\n' + p.ready });
      a.status = 'idle';
    }
    return { agentId: a.id, status: 'created' };
  },
  send() {
    agent.status = 'running';
    const text = readFileSync(next('prompt-file'), 'utf8'), handover = /CIV HANDOVER [a-f0-9]+/.exec(text)?.[0];
    p.logs[last].push(me ? { type: 'tool_call', callId: 'paseo-agent-message:' + randomUUID(), name: 'agent_message', status: 'completed', agentMessage: { event: 'message', sender: { id: me.id, title: me.name }, text } }
      : { type: 'user_message', messageId: randomUUID(), text });
    if (handover && p.ready) {
      p.logs[last].push({ type: 'assistant_message', messageId: randomUUID(), text: handover + '\\nWhat should I add? All is in order.' });
      agent.status = 'idle';
    }
    return { agentId: last, status: 'queued' };
  },
  archive() {
    for (const a of p.agents) if (a === agent || a.labels['paseo.parent-agent-id'] === last) a.archivedAt = p.date;
    return { agentId: last, status: 'archived' };
  },
  stop() { agent.status = 'idle'; return { stoppedCount: 1, agentIds: [last] }; },
  'agent detach'() { delete agent.labels['paseo.parent-agent-id']; return { agentId: last, status: 'detached' }; },
  'schedule ls': () => [],
  'daemon status': () => ({ listen: p.listen ?? null }),
  usage: () => p.usage || [],
  logs: () => ({ agentId: last, items: args.includes('--filter') ? p.logs[last].filter(i => i.type.includes(next('filter'))) : p.logs[last].slice(-next('tail')) }),
  inspect: () => ({ Id: last, Status: agent.status, UpdatedAt: agent.updatedAt, Mode: agent.mode, Provider: agent.provider.split('/')[0], Model: Object.hasOwn(agent, 'model') ? agent.model : agent.provider.split('/').slice(1).join('/'), PendingPermissions: agent.pending || [] }),
  'permit allow': () => permit('allowed'),
  'permit deny': () => permit('denied'),
  'workspace create'() { const w = { workspaceId: 'wks_' + (p.workspaces.length + 1) }; p.workspaces.push(w); return w; },
  'workspace ls': () => p.workspaces.filter(w => !w.archived),
  'workspace archive'() { p.workspaces.find(w => w.workspaceId === last).archived = true; return { workspaceId: last, status: 'archived' }; },
};
const reply = replies[command]();
if (!['ls', 'logs', 'inspect', 'provider ls', 'provider models', 'workspace ls', 'schedule ls', 'daemon status', 'usage'].includes(command)) { writeFileSync(file + process.pid, JSON.stringify(p)); renameSync(file + process.pid, file); }
if (p.mute === command) process.exit(1);
if (p.slow === command) {
  process.removeAllListeners('exit');
  rmdirSync(file + '.lock');
  writeFileSync(file + '.late', '');
  while (existsSync(file + '.wait')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
}
console.log(JSON.stringify(reply));
`;
const world = generate();
/** The app draws a name, and one time in thirty it would be one that the test gives to somebody else. These are in no list of the app. */
const GOVERNORS = ['Tamsin', 'Odalys', 'Ruvim', 'Ysolde', 'Bertil', 'Wenzel', 'Saskia', 'Ottokar'];
const inherited = process.env.PATH;

/** Same fake CLI without a Node process per request. `before` can hold a call without holding the daemon's lock. */
export function inlinePaseo(before) {
  const require = createRequire(import.meta.url), run = new Function('require', '__dirname', 'process', 'console',
    PASEO.slice(PASEO.indexOf('\n') + 1));
  const original = childProcess.execFile;
  mock.method(childProcess, 'execFile', (command, args, options, done) => {
    const dir = (options?.env?.PATH ?? process.env.PATH).split(delimiter, 1)[0];
    if (command !== 'paseo' || !dir.includes('/civ-stage-')) return original(command, args, options, done);
    const lock = join(dir, 'paseo.json.lock');
    void (async () => {
      const held = before?.(args);
      if (held) await held;
      // An answer that comes late must not hold up the test: that takes a process of its own. The test says how late, not the app's limit.
      if (/"slow":"/.test(await readFile(join(dir, 'paseo.json'), 'utf8'))) return original(command, args, { ...options, timeout: 0 }, done);
      for (;;) try { await mkdir(lock); break; } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        await sleep(2);
      }
      let stdout = '', error = null;
      try {
        run(require, dir, { inline: true, argv: ['node', 'paseo', ...args], env: options?.env ?? process.env, pid: process.pid, exit(code) { throw code; } },
          { log(text) { stdout += text + '\n'; } });
      } catch (cause) {
        error = Object.assign(new Error('fake paseo failed', { cause }), { code: Number.isInteger(cause) ? cause : 1, stdout, stderr: '' });
      } finally {
        await rmdir(lock);
      }
      done(error, stdout, '');
    })().catch((error) => done(error, '', ''));
    // permission.mjs and bridge.mjs promisify execFile, which keeps this handle on its promise.
    return {};
  });
  // copy the native custom promisifier's output contract, but call the fake where applicable.
  const key = Symbol.for('nodejs.util.promisify.custom');
  Object.defineProperty(childProcess.execFile, key, { value: (cmd, args, options) => new Promise((resolve, reject) =>
    childProcess.execFile(cmd, args, options, (err, stdout, stderr) => err ? reject(err) : resolve({ stdout, stderr }))) });
  syncBuiltinESMExports();
}

export const until = async (check, what = check) => {
  for (const end = Date.now() + 60_000; !(await check()); await sleep(20)) assert.ok(Date.now() < end, 'took too long: ' + what);
};

const fixtureRepo = regionGroups?.Core.split(' ')[1] || 'field-notes';
export const FIXTURE_REGION = WHOLE + '/' + fixtureRepo;

/** A folder with a Paseo on the PATH and a world of its own. options: more for createGame. Most tests write bare cards, so the map asks nobody to complete them, and checks no rules. */
export async function openStage(options = {}) {
  const { createGame } = await import('./game.mjs');
  const root = await mkdtemp(join(tmpdir(), 'civ-stage-')), bin = join(root, 'bin'), home = join(root, 'world'), file = join(bin, 'paseo.json');
  await mkdir(bin);
  await mkdir(join(root, 'checkout/repositories', fixtureRepo, '.git'), { recursive: true });
  await writeFile(join(root, 'checkout/projects.json'), JSON.stringify({ projects: [{ path: fixtureRepo, description: 'Notebook project' }] }));
  await writeFile(join(bin, 'paseo'), PASEO, { mode: 0o700 });
  process.env.PATH = bin + delimiter + inherited;
  const stage = {
    root, bin, home, clock: Date.parse('2027-03-01T12:00:00Z'), logged: [], game: null,
    /** Starts the app, or starts it again. createGame: of another version. */
    open({ createGame: other, ...more } = {}) {
      stage.game?.close();
      stage.game = (other ?? createGame)({
        home, projects: join(root, 'projects'), checkout: join(root, 'checkout'), now: () => stage.clock, pollMs: 0, retryMs: 20,
        log: (...words) => stage.logged.push(words.join(' ')), accounts: async () => [], chains: async () => ({}), completes: false, checking: false, ...options, ...more,
      });
      return stage.game;
    },
    async stop() {
      stage.game.close();
      await stage.game.settled();
    },
    async close() {
      await stage.stop();
      process.env.PATH = inherited;
      await rm(root, { recursive: true, force: true });
    },
    read: async () => JSON.parse(await readFile(file, 'utf8')),
    /** What was read of conversations since p.count was set: how far back each time. */
    looks: async () => (await readFile(file + '.calls', 'utf8').catch(() => '')).split('\n').filter((c) => c.startsWith('logs')).map((c) => /--(?:tail|filter) (\S+)/.exec(c)[1]),
    /** Changes what Paseo knows, a second later. */
    async paseo(change) {
      stage.clock += 1000;
      while (!(await mkdir(file + '.lock').then(() => true, () => false))) await sleep(2);
      const p = await stage.read();
      p.date = new Date(stage.clock).toISOString();
      change(p, p.date);
      await writeFile(file + '.new', JSON.stringify(p));
      await rename(file + '.new', file);
      await rmdir(file + '.lock');
    },
    /**
     * Holds back what Paseo answers to the next call of this command: it has done it, or says what is true now, and nobody hears it yet.
     * reached: when the call is there. go: lets the answer through. Nothing here depends on how fast the machine is.
     */
    async late(command) {
      await rm(file + '.late', { force: true });
      await writeFile(file + '.wait', '');
      await stage.paseo((p) => { p.slow = command; });
      return { go: () => rm(file + '.wait'), reached: async () => {
        await until(() => stat(file + '.late').then(() => true, () => false), command + ' is asked');
        await stage.paseo((p) => { delete p.slow; });
      } };
    },
    /** What is added to a conversation. A text is something the agent says. Then it is quiet, or as `status` says. */
    say: (id, items, status = 'idle', also = () => {}) => stage.paseo((p, date) => {
      also(p); // in the same moment, so that the app cannot look in between
      for (const item of [items].flat()) p.logs[id].push(typeof item === 'string' ? { type: 'assistant_message', messageId: 'm-' + randomUUID(), text: item } : item);
      Object.assign(p.agents.find((a) => a.id === id), { status, updatedAt: date });
    }),
    /** An agent gets an order and stops at its usage limit. wait: how long that lasts, in ms, or nothing when the provider does not say. */
    limit: (id, wait, order = 'Build it') => stage.say(id, [typed(order), `[System Error] 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account's rate limit."},"request_id":"req_${randomUUID()}"}${wait ? ' retry-after-ms=' + wait : ''}`], 'error'),
    /** What the player told an agent through the map. */
    said: async (id) => (await stage.read()).logs[id].filter((i) => i.type === 'user_message' && i.text.includes('[Map] Message ')).map((i) => i.text),
    /** A standing town whose governor is quiet. Returns the ID of the governor. */
    async town(name = 'Keystone') {
      const { game } = stage;
      if (!(await game.state()).units.some((u) => u.type === 'settler' && !u.founding)) await game.act('train', { townId: (await game.state()).towns[0].id, type: 'settler' });
      const state = await game.state(), settler = state.units.find((u) => u.type === 'settler' && !u.founding);
      const [spot] = bestSites(world, state.towns, state.explored, settler), taken = [...state.towns.map((t) => t.governor.name), ...state.units.map((u) => u.founding?.governor)];
      const governorName = GOVERNORS.find((n) => !taken.includes(n));
      const { townId } = await game.act('found', { id: settler.id, q: spot.q, r: spot.r, name, charter: 'Core platform', regions: [FIXTURE_REGION], governorName });
      await game.settled();
      await game.act('unit/skip', { id: settler.id }).catch(() => {});
      await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.labels['civ.town'] === townId), { status: 'idle', updatedAt: date }));
      return (await game.state()).towns.find((t) => t.id === townId).governor.id;
    },
    /** A governor as decisions and cards name it. */
    async asker(id) {
      const { governor, name } = (await stage.game.state()).towns.find((t) => t.governor.id === id);
      return `${governor.name}, Governor of ${name}`;
    },
    decisions: async (state) => (await stage.game.state()).decisions.filter((d) => !state || d.state === state),
    /** Answers decisions, as a page does that shows them as they are now, and waits until the message has gone as far as it can. */
    async answer(...answers) {
      const now = await stage.decisions(), decisions = answers.map((a) => ({ shown: now.find((d) => d.id === a.id)?.terms, ...a }));
      const answer = await stage.game.act('decision/answer', { decisions });
      await stage.game.settled();
      return answer;
    },
  };
  await writeFile(file, JSON.stringify({ date: new Date(stage.clock).toISOString(), agents: [], workspaces: [], logs: {} }));
  stage.open();
  return stage;
}
/** A PNG fixture with real chunks and image data. Very large dimensions are used to exercise the size gate without allocating them. */
export function png(width = 40, height = 30, comment = '') {
  const part = (name, data = Buffer.alloc(0)) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length);
    b.write(name, 4);
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // grey, one byte per pixel
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), part('IHDR', ihdr), part('tEXt', Buffer.from('Comment\0' + comment)),
    part('IDAT', deflateSync(Buffer.alloc(Math.min(1e6, (width + 1) * height)))), part('IEND')]);
}

/** Something typed in Paseo itself. */
export const typed = (text) => ({ type: 'user_message', messageId: 'u-' + randomUUID(), text });
