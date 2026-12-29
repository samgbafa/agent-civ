// reads: public/index.html
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { chmod, copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable } from 'node:stream';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { crc32, gunzipSync } from 'node:zlib';
import { fastCommands } from './patience.mjs';
import { createAccess } from './access.mjs';
import { openAccess } from './access-store.mjs';
import { createHandler } from './app.mjs';
import { signed } from './bridge.mjs';
import { withoutAsking } from './charter.mjs';
import { createGame } from './game.mjs';
import { openRecordings } from './recordings.mjs';
import { parseNotes } from './scouting.mjs';
import { MAX_LENGTH, withFiles } from './public/files.js';
import { createOutbox } from './public/hud/outbox.js';
import { hashMessage, SigningKey } from './vendor/ethereum-message.mjs';
import { TURN_MS, UNITS, turnsLeft } from './public/rules.js';
import { oldName } from './public/old-world.js';
import { TOWN_RADIUS, bestSites, buildable, canSettle, disk, distance, findPath, generate, habitable, key, unpack } from './public/world.js';

// The same read-only replies in the subprocess and in the test process.
function fakeQuery(p, args) {
  switch (args[0]) {
    case 'ls': {
      const labels = args.filter(a => a.startsWith('--label=')).map(a => a.slice(8)).map(l => l.split(/=(.*)/, 2));
      return p.agents.filter(a => (args.includes('--all') || !a.archivedAt) && labels.every(([k, v]) => a.labels[k] === v));
    }
    case 'logs': {
      const agentId = args.at(-1), i = args.indexOf('--filter'), n = args.indexOf('--tail');
      return { agentId, items: (p.logs[agentId] || []).filter(m => i === -1 || m.type === args[i + 1]).slice(n === -1 ? 0 : -args[n + 1]) };
    }
    case 'inspect': return { Id: args.at(-1), PendingPermissions: p.agents.find(a => a.id === args.at(-1)).pending || [] };
    case 'workspace': if (args[1] === 'ls') return p.workspaces.filter(w => !w.archived);
  }
  return undefined;
}

// A small Paseo: agents, workspaces and transcripts in one JSON file.
const FAKE = `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync, appendFileSync, renameSync, mkdirSync, rmdirSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const file = join(__dirname, 'paseo.json');
// A slow answer: a new title waits as long as there is a file 'hold <title>'.
while (process.argv[3] === 'rename' && existsSync(join(__dirname, 'hold ' + process.argv.at(-1)))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
while (existsSync(join(__dirname, 'hold ' + process.argv[2]))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
while (process.argv[2] === 'logs' && process.argv.includes('--filter') && existsSync(join(__dirname, 'hold receipt'))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
// One at a time: two that read and write at once would lose what one of them wrote.
for (;;) try { mkdirSync(file + '.lock'); break; } catch (error) {
  if (error.code !== 'EEXIST') process.exit(1); // the tests are over and took the folder along
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
}
process.on('exit', () => rmdirSync(file + '.lock'));
const p = JSON.parse(readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
appendFileSync(join(__dirname, 'calls.jsonl'), JSON.stringify(args) + '\\n');
const many = (name) => args.filter(a => a.startsWith('--' + name + '=')).map(a => a.slice(name.length + 3));
const next = (name) => args[args.indexOf('--' + name) + 1];
const last = args.at(-1);
const command = ['workspace', 'permit', 'agent', 'schedule'].includes(args[0]) ? args.slice(0, 2).join(' ') : args[0];
const fail = (code) => { console.log(JSON.stringify({ error: { code } })); process.exit(1); };
const labels = () => Object.fromEntries(many('label').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const keep = () => { writeFileSync(file + process.pid, JSON.stringify(p)); renameSync(file + process.pid, file); };
// The prompt on stderr: what Paseo prints must not reach a log. 'refuse' is a plain no.
const mute = (text) => { console.error(text); process.exit(1); };
if (p.offline || p.away === command) fail('DAEMON_UNREACHABLE');
if (p.refuse === command) { console.log(JSON.stringify({ error: { code: command === 'run' ? 'AGENT_CREATE_FAILED' : 'SEND_FAILED', message: 'Provider is not available' } })); process.exit(1); }
if (p.fail === command || p.fail === command + ' ' + last) fail('SIMULATED');
if (p.slow === command) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
const agent = p.agents.find(a => a.id === last);
const query = (${fakeQuery})(p, args);
const replies = {
  run() {
    const a = { id: p.nextId || randomUUID(), name: many('title')[0], provider: next('provider'), status: 'running', labels: labels(),
      workspaceId: next('workspace'), createdAt: p.date, updatedAt: p.date, prompt: last };
    const env = next('env');
    if (p.ompFallback && a.provider.startsWith('omp/')) {
      const file = env?.startsWith('PI_CONFIG_FILES=') && env.slice('PI_CONFIG_FILES='.length);
      a.ompFallback = !(file && /^  modelFallback: false$/m.test(readFileSync(file, 'utf8')));
    }
    p.agents.push(a);
    if (p.autoHandover) a.status = 'idle';
    if (p.autoHandover && a.labels['civ.handover']) {
      const first = 'CIV READY ' + a.labels['civ.handover'] + '\\nReady for the town.';
      (p.logs[a.id] ||= []).push({ type: 'assistant_message', messageId: randomUUID(), text: first });
      a.status = 'idle';
    }
    return { agentId: a.id, status: 'created' };
  },
  send() {
    agent.status = 'running';
    const text = readFileSync(next('prompt-file'), 'utf8');
    if (!p.holdSend) (p.logs[last] ||= []).push({ type: 'user_message', messageId: randomUUID(), text });
    const handover = text.match(/CIV HANDOVER [a-f0-9]+/)?.[0];
    if (handover && p.autoHandover) {
      p.logs[last].push({ type: 'assistant_message', messageId: randomUUID(), text: handover + '\\nOpen orders: none. Promise: send the finished result.' });
      agent.status = 'idle';
    }
    // It fails again at once, before anybody can see it work.
    if (p.relapse) { agent.status = 'error'; p.logs[last].push({ type: 'assistant_message', messageId: randomUUID(), text: p.relapse.replace('req_1', 'req_' + randomUUID()) }); agent.updatedAt = new Date(Date.parse(p.date) + p.logs[last].length).toISOString(); }
    return { agentId: last, status: 'queued' };
  },
  stop() { agent.status = 'idle'; return { stoppedCount: 1, agentIds: [last] }; },
  archive() {
    agent.archivedAt = p.date;
    for (const child of p.agents.filter(a => a.labels['paseo.parent-agent-id'] === agent.id)) child.archivedAt = p.date;
    return { agentId: last, status: 'archived' };
  },
  'agent detach'() {
    delete agent.labels['paseo.parent-agent-id'];
    return { agentId: last, status: 'detached' };
  },
  usage() {
    if (args.includes('--refresh') && p.refreshedUsage) p.usage = p.refreshedUsage;
    return p.usage || [];
  },
  'schedule ls'() { return p.schedules || []; },
  logs() { return { agentId: last, items: (p.logs[last] || []).filter(i => !args.includes('--filter') || i.type.includes(next('filter'))).slice(args.includes('--tail') ? -next('tail') : 0) }; },
  inspect() { return { Id: last, PendingPermissions: agent.pending || [] }; },
  'permit deny'() { p.agents.find(a => a.id === args.at(-2)).pending = []; return [{ agentId: args.at(-2), requestId: last, result: 'denied' }]; },
  'permit allow'() { p.agents.find(a => a.id === args.at(-2)).pending = []; return [{ agentId: args.at(-2), requestId: last, result: 'allowed' }]; },
  'workspace create'() { const w = { workspaceId: 'wks_' + (p.workspaces.length + 1), cwd: many('path')[0], title: many('title')[0] }; p.workspaces.push(w); return w; },
  'workspace rename'() { const w = p.workspaces.find(w => w.workspaceId === args.at(-2)); w.title = last; return { workspaceId: w.workspaceId, title: last }; },
  'workspace archive'() { p.workspaces.find(w => w.workspaceId === last).archived = true; return { workspaceId: last, status: 'archived' }; },
};
// p.mute: the answer to this command gets lost, 'before' Paseo acts on it or 'after'
const [muted, when] = p.mute || [];
if (muted === command && when === 'before') mute(last);
const reply = query ?? replies[command]();
if (muted === command && p.hideLaunch) p.away = 'ls';
if (query === undefined) keep();
if (muted === command) mute(last);
console.log(JSON.stringify(reply));
`;

const world = generate();
const path = process.env.PATH;
const HOUR = 3_600_000;
let bin, root, clock, game, goals, logged, used;

const fixture = () => join(bin, 'paseo.json');
// Most polls only read a healthy fixture. Keep actual subprocesses for writes, faults, and reads held by a test.
function fastPaseo(args) {
  const cmd = args[0];
  if (!['ls', 'logs', 'inspect'].includes(cmd) && !(cmd === 'workspace' && args[1] === 'ls')) return;
  if (existsSync(fixture() + '.lock') || existsSync(join(bin, 'hold ' + cmd)) ||
    (cmd === 'logs' && args.includes('--filter') && existsSync(join(bin, 'hold receipt')))) return;
  const p = JSON.parse(readFileSync(fixture(), 'utf8')), command = cmd === 'workspace' ? 'workspace ls' : cmd;
  if (p.offline || p.away === command || p.refuse === command || p.mute?.[0] === command ||
    p.fail === command || p.fail === `${command} ${args.at(-1)}`) return;
  const reply = fakeQuery(p, args);
  appendFileSync(join(bin, 'calls.jsonl'), JSON.stringify(args) + '\n');
  return { stdout: JSON.stringify(reply) + '\n', stderr: '' };
}
const read = async () => JSON.parse(await readFile(fixture(), 'utf8'));
/** Changes what Paseo knows, a second later. */
async function paseo(change) {
  clock += 1000;
  while (!(await mkdir(fixture() + '.lock').then(() => true, () => false))) await sleep(2);
  const p = await read();
  p.date = new Date(clock).toISOString();
  change(p, p.date);
  await writeFile(fixture() + '.new', JSON.stringify(p));
  await rename(fixture() + '.new', fixture());
  await rmdir(fixture() + '.lock');
}
const calls = async (command) => (await readFile(join(bin, 'calls.jsonl'), 'utf8').catch(() => ''))
  .split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => c.join(' ').startsWith(command));

function open(more = {}) {
  game?.close();
  game = createGame({
    home: join(root, 'home'), projects: join(root, 'projects'), checkout: join(root, 'checkout'),
    saveGoal: async (goal) => { goals.push(goal); throw new Error('TinyCloud is away'); },
    now: () => clock, pollMs: 0, retryMs: 20, log: (...words) => logged.push(words.join(' ')), accounts: async () => [], chains: async () => ({}), completes: false, checking: false, // see complete.test.mjs, rule-check.test.mjs
    spoken: (use) => { used.push(use); throw new Error('The disk is full'); },
    ...more,
  });
  return game;
}
/** Sends a message and waits until it has gone as far as it can. */
async function tell(path, body) {
  const answer = await game.act(path, body);
  await game.settled();
  return answer;
}
const refusal = (status, message) => ({ name: 'Error', status, message });

async function found({ name = 'Keystone', on, ...more } = {}) {
  const state = await game.state();
  const settler = state.units.find((u) => u.type === 'settler' && !u.founding);
  const coming = state.units.filter((u) => u.founding).map((u) => ({ ...u.founding, ...u.plan.at(-1) }));
  const spot = on ?? bestSites(world, [...state.towns, ...coming], state.explored, settler)[0];
  const { townId } = await game.act('found', {
    id: settler.id, q: spot.q, r: spot.r, name, charter: 'Core platform', regions: ['workspace/river-client'], ...more,
  });
  return { townId, settler: settler.id, spot };
}
/** A standing town whose governor has gone quiet. */
async function town(name) {
  if (!(await game.state()).units.some((u) => u.type === 'settler' && !u.founding)) {
    const { towns } = await game.state();
    await game.act('train', { townId: towns[0].id, type: 'settler' });
  }
  const { townId, settler } = await found({ name });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  await paseo((p, date) => {
    const g = p.agents.find((a) => a.labels['civ.town'] === townId);
    Object.assign(g, { status: 'idle', updatedAt: date });
  });
  return (await game.state()).towns.find((t) => t.id === townId);
}
let serial = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
async function worker(parent, title, more = {}) {
  const id = uuid();
  await paseo((p, date) => p.agents.push({
    id, name: title, provider: 'omp/anthropic/claude-opus-5-6', status: 'running', createdAt: date, updatedAt: date, ...more,
    labels: { 'paseo.parent-agent-id': parent, ...more.labels },
  }));
  return id;
}
const change = (id, fields) => paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date }, fields));
const say = (id, ...items) => paseo((p, date) => {
  (p.logs[id] ||= []).push(...items);
  Object.assign(p.agents.find((a) => a.id === id), { status: 'idle', updatedAt: date });
});
const reply = (messageId, text) => ({ type: 'assistant_message', messageId, text });
test('only the current Paseo failure marks a worker as stopped at a provider limit', async () => {
  const seat = await town('Harbor'), id = await worker(seat.governor.id,'Repair the ford');
  const current = async () => (await game.state()).towns[0].workers.find(w => w.id === id);
  for (const [item, expected] of [
    [reply('0', '[System Error] 429 Too Many Requests'), false],
    [reply('1', '[System Error] 429 {"error":{"type":"rate_limit_error"}}'), true],
    [{ type: 'tool_call', callId: 'c1', name: 'bash', status: 'failed' }, false],
    [{ type: 'error', message: 'rate_limit_error' }, true],
    [reply('2', '[System Error] connection lost'), false],
    [reply('3', 'The manual describes HTTP 429'), false],
  ]) {
    await say(id,item); await change(id,{status:'error'});
    assert.equal(Boolean((await current()).limitStop),expected);
  }
  await say(id,reply('4','[System Error] rate_limit_error')); await change(id,{status:'error'});
  assert.equal((await current()).limitStop,true);
  await change(id,{status:'running'});
  assert.equal((await current()).limitStop,undefined);
});
/** What Paseo writes into the conversation of an agent whose worker is done. It wakes the agent. */
const notice = (title, id = uuid()) => ({
  type: 'tool_call', callId: `paseo-agent-message:${randomUUID()}:final`, name: 'agent_finished', status: 'completed', error: null,
  detail: { type: 'plain_text', label: title, text: `Agent ${id} (${title}) finished.\n\nPlan for approval`, icon: 'bot' },
});
const NOTES = '# Latchkey Vale\nPurpose: Passkey sign-in\nRegions: river-client\n\nYes, it works. Recovery is open.\n\n## What I found\n- `src/session.ts:12`\n';
const scoutOf = async () => (await game.state()).units.find((u) => u.type === 'scout');
/** Sends the first scout out with a question and returns { scout, study, agent }. */
async function research(question = 'Can people sign in with passkeys?') {
  const { id } = await scoutOf();
  await tell('unit/research', { id, question });
  const { study, agent } = await scoutOf();
  return { scout: id, study, agent };
}
const writeNotes = (study, text = NOTES) => writeFile(join(root, 'home/scouts', study.id + '.md'), text);
/** The same, up to the find on the map. */
async function discovery(question, text) {
  const { scout, study, agent } = await research(question);
  await writeNotes(study, text);
  await say(agent.id, reply('done-' + study.id, 'It works.'));
  return { scout, agent, find: (await game.state()).finds.find((f) => f.id === study.id) };
}

before(async () => {
  bin = await mkdtemp(join(tmpdir(), 'civ-paseo-'));
  await writeFile(join(bin, 'paseo'), FAKE, { mode: 0o700 });
  process.env.PATH = bin + delimiter + path;
  fastCommands.set('paseo', fastPaseo);
});
beforeEach(async () => {
  clock = Date.parse('2027-03-01T12:00:00Z');
  goals = [];
  logged = [];
  used = [];
  root = await mkdtemp(join(tmpdir(), 'civ-world-'));
  await mkdir(join(root, 'checkout/repositories/river-client/.git'), { recursive: true });
  await writeFile(join(root, 'checkout/projects.json'), JSON.stringify({ projects: [{ path: 'river-client', description: 'The SDK' }] }));
  await writeFile(fixture(), JSON.stringify({ date: new Date(clock).toISOString(), agents: [], workspaces: [], logs: {} }));
  await writeFile(join(bin, 'calls.jsonl'), '');
  open();
});
afterEach(async () => {
  game.close();
  await game.settled();
  await rm(root, { recursive: true, force: true });
});
after(async () => {
  fastCommands.delete('paseo');
  process.env.PATH = path;
  await rm(bin, { recursive: true, force: true });
});

test('a new world has a settler and a scout on explored land, and is private on disk', async () => {
  const s = await game.state();
  assert.deepEqual(s.towns, []);
  assert.deepEqual(s.units.map((u) => u.type), ['settler', 'scout']);
  assert.deepEqual([s.units[0].q, s.units[0].r], [world.start.q, world.start.r]);
  assert.ok(s.explored.every((k) => distance(world.tiles.get(k), world.start) <= 6));
  assert.deepEqual(s.regions.map((r) => r.id), ['workspace', 'workspace/river-client']);
  assert.equal(s.online, true);
  assert.equal((await stat(join(root, 'home/world.json'))).mode & 0o777, 0o600);
});

test('a journey takes turns, can be redirected on the way, skipped, and survives a restart', async () => {
  const { units: [settler], explored } = await game.state();
  const known = explored.map((k) => world.tiles.get(k)).filter((t) => canSettle(world, [], t).ok);
  const far = known.find((t) => distance(t, settler) === 5);
  await game.act('unit/move', { id: settler.id, q: far.q, r: far.r });
  clock += TURN_MS;
  const [walking] = (await game.state()).units;
  assert.equal(distance(walking, settler), UNITS.settler.moves);
  assert.ok(turnsLeft(walking) > 0);

  open(); // restart
  const back = known.find((t) => distance(t, walking) >= 4 && t !== far);
  await game.act('unit/move', { id: settler.id, q: back.q, r: back.r });
  const [turned] = (await game.state()).units;
  assert.deepEqual(turned.plan[0], { q: walking.q, r: walking.r });
  assert.deepEqual(turned.plan.at(-1), { q: back.q, r: back.r });

  await game.act('unit/skip', { id: settler.id });
  const [arrived] = (await game.state()).units;
  assert.deepEqual([arrived.q, arrived.r, arrived.plan], [back.q, back.r, null]);
});

test('a founding wagon returned from rollback keeps its governor and takes the nearest free site', async () => {
  const home = await town('Brightwater');
  const { id } = await game.act('train', { townId: home.id, type: 'settler' });
  await game.act('unit/move', { id, q: 19, r: 6 });
  await game.act('unit/skip', { id });
  const spot = { q: -1, r: 10 };
  const { townId } = await found({ name: 'Inbound Camp', on: spot });
  await game.settled();
  const file = join(root, 'home/world.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  const wagon = saved.beyond.units.find((u) => u.id === id), original = wagon.founding;
  assert.ok(wagon.plan.length > 1 && original.governor.id);
  // What the old version can add: a town, but not the hidden wagon or its reservation.
  const standing = { ...original, ...spot, id: 'town-standing', name: 'Standing Camp', founded: clock,
    governor: { ...original.governor, id: uuid() }, workspaceId: 'wks_standing' };
  saved.towns.push(standing);
  await writeFile(file, JSON.stringify(saved));
  open();

  const state = await game.state(), resumed = state.units.find((u) => u.id === id), target = resumed.plan.at(-1);
  const map = generate(state.land);
  assert.deepEqual(resumed.plan[0], { q: wagon.q, r: wagon.r });
  assert.ok(canSettle(map, state.towns, target).ok);
  for (const [q, r] of disk(spot.q, spot.r, distance(spot, target) - 1))
    assert.ok(!canSettle(map, state.towns, { q, r }).ok || !findPath(map, wagon, { q, r }));
  const notice = state.attention.find((a) => a.notice === 'site');
  assert.match(notice.detail, /^Inbound Camp's site changed from \(-1,10\) to /);
  await game.act('unit/skip', { id });
  open();
  const after = await game.state(), arrived = after.towns.find((t) => t.id === townId);
  assert.deepEqual([arrived.q, arrived.r, arrived.governor.id, arrived.charter, arrived.workspaceId],
    [target.q, target.r, original.governor.id, original.charter, original.workspaceId]);
  const kept = after.towns.find((t) => t.id === standing.id);
  assert.deepEqual([kept.q, kept.r], [-1, 10]);
  assert.ok(buildable(generate(after.land), after.towns, arrived).length > 0);
  await game.act('ack', { id: notice.id });
  assert.ok(!(await game.state()).attention.some((a) => a.id === notice.id));
});

test('loading standing towns moves only the younger town of a shared hex', async () => {
  const older = await town('Standing Camp');
  const file = join(root, 'home/world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  const [base] = saved.towns;
  const younger = { ...base, id: 'younger', name: 'Younger Camp', founded: older.founded + 1,
    governor: { ...base.governor, id: uuid() }, workspaceId: 'wks_younger' };
  const [q, r] = disk(base.q, base.r, 1).find(([q, r]) => key(q, r) !== key(base.q, base.r) && habitable(world.tiles.get(key(q, r))));
  const neighbor = { ...base, q, r, id: 'neighbor', name: 'Neighbor Camp', governor: { ...base.governor, id: uuid() } };
  saved.towns = [younger, neighbor, base]; // file order is not founding order
  await writeFile(file, JSON.stringify(saved));
  open();
  const { towns, land, attention } = await game.state(), at = (t) => [t.q, t.r];
  assert.deepEqual(at(towns.find((t) => t.id === older.id)), at(older));
  assert.deepEqual(at(towns.find((t) => t.id === neighbor.id)), [q, r]);
  const moved = towns.find((t) => t.id === younger.id), others = towns.filter((t) => t !== moved);
  assert.ok(canSettle(generate(land), others, moved).ok);
  assert.deepEqual([moved.governor.id, moved.workspaceId, moved.charter], [younger.governor.id, younger.workspaceId, younger.charter]);
  assert.match(attention.find((a) => a.notice === 'site').detail, /^Younger Camp's site changed /);
});

test('units without orders ask once and sleep until new orders end', async () => {
  const { units: [, scout], attention } = await game.state();
  const item = attention.find((a) => a.unitId === scout.id);
  assert.equal(item.type, 'unit');
  await game.act('ack', { id: item.id });
  const asking = async () => (await game.state()).attention.some((a) => a.unitId === scout.id);
  assert.equal(await asking(), false);
  await game.act('unit/explore', { id: scout.id, on: true });
  clock += TURN_MS;
  const s = await game.state();
  assert.notDeepEqual([s.units[1].q, s.units[1].r], [scout.q, scout.r]);
  assert.equal(await asking(), false);
  await game.act('unit/explore', { id: scout.id, on: false });
  assert.equal(await asking(), true);
});

test('a scout researches while it walks, and its notes become an area a town can be founded on', async () => {
  const { scout, study, agent } = await research();
  const [row] = (await read()).agents;
  assert.deepEqual([row.labels['civ.unit'], row.labels['civ.role']], [scout, 'scout']);
  assert.match(row.prompt, /Can people sign in with passkeys\?/);
  assert.ok(row.prompt.includes(join(root, 'home/scouts', study.id + '.md')));
  await assert.rejects(game.act('unit/research', { id: scout, question: 'And another?' }), { status: 409 });

  const start = await scoutOf();
  clock += TURN_MS;
  const walked = await scoutOf();
  assert.ok(distance(walked, start) > 0);
  assert.equal(walked.study.id, study.id);

  await writeNotes(study);
  assert.deepEqual((await game.state()).finds, [], 'notes count once the agent is done');
  await say(agent.id, reply('m1', 'Passkeys work.'));
  let s = await game.state();
  const [find] = s.finds;
  assert.deepEqual([find.name, find.purpose, find.regions, find.summary],
    ['Latchkey Vale', 'Passkey sign-in', ['workspace/river-client'], 'Yes, it works. Recovery is open.']);
  assert.ok(canSettle(world, [], find).ok && s.explored.includes(key(find.q, find.r)));
  assert.deepEqual(s.units.find((u) => u.id === scout).study, null);
  assert.deepEqual(s.attention.filter((a) => a.type === 'report').map((a) => [a.findId, a.title]), [[find.id, 'A scout has found Latchkey Vale']]);
  assert.equal(s.attention.some((a) => a.unitId === scout), false);
  assert.match((await game.notes(find.id)).text, /src\/session\.ts/);

  await writeNotes(study, NOTES.replace('Recovery is open.', 'Recovery is solved.'));
  open();
  assert.equal((await game.state()).finds[0].summary, 'Yes, it works. Recovery is solved.');

  // Any site inside the area counts, and calling the wagon off opens the area again.
  const near = [...world.tiles.values()].find((t) => distance(t, find) === TOWN_RADIUS && canSettle(world, [], t).ok);
  const { townId } = await found({ on: near });
  await game.settled();
  assert.ok((await read()).agents.at(-1).prompt.includes(join(root, 'home/scouts', find.id + '.md')));
  assert.deepEqual((await game.state()).finds, []);
  await game.act('abandon', { townId });
  assert.deepEqual((await game.state()).finds.map((f) => f.id), [find.id]);

  const { settler } = await found({ on: find });
  await game.settled();
  await game.act('unit/skip', { id: settler });
  s = await game.state();
  assert.deepEqual([s.finds, s.towns[0].notes], [[], find.id]);
  assert.match((await game.notes(find.id)).text, /Recovery is solved/);
});

test('a scout that stops without notes asks the player, and its answer goes to the same agent', async () => {
  const { scout, agent } = await research('Look into it');
  await say(agent.id, reply('q1', 'Into what? Sign-in or storage?'));
  const asks = async () => (await game.state()).attention.filter((a) => a.type === 'report');
  assert.deepEqual((await asks()).map((a) => [a.unitId, a.agentId, a.title, a.detail]), [[scout, agent.id, 'A scout has a question', 'Into what? Sign-in or storage?']]);
  await tell('send', { agentId: agent.id, prompt: 'Sign-in' });
  assert.deepEqual((await said(agent.id)), ['Sign-in']);
  assert.deepEqual(await asks(), []);
});

test('a scout that asks on a card does not call for its conversation too', async () => {
  const { scout, agent } = await research('Look into it');
  await say(agent.id, reply('q1', '**Your decisions**\n- **Shall I look into sign-in?** Storage has been looked at before, and nobody has looked at sign-in since it was built. I am not sure which of the two you meant. I suggest sign-in, because the last three faults came from there. Against it: storage has grown a lot.\n  - Yes, sign-in (suggested)\n  - No, storage'));
  const { decisions, attention } = await game.state();
  assert.deepEqual([decisions.map((d) => [d.unitId, d.options.length]), attention.filter((a) => a.type === 'report')], [[[scout, 2]], []]);
});

test('a second question goes to the same scout and finds never overlap', async () => {
  const { scout, agent, find } = await discovery();
  const second = await discovery('What about recovery?', NOTES.replace('Latchkey Vale', 'Spare Key'));
  assert.equal(second.agent.id, agent.id);
  assert.equal((await read()).agents.length, 1);
  assert.equal(second.find.name, 'Spare Key');
  assert.ok(distance(find, second.find) > 2 * TOWN_RADIUS);

  await game.act('find/discard', { id: find.id });
  await assert.rejects(game.notes(find.id), { status: 404 });
  await game.act('unit/disband', { id: scout });
  const p = await read();
  assert.ok(p.agents[0].archivedAt && p.workspaces[0].archived);
  assert.deepEqual((await game.state()).finds.map((f) => f.name), ['Spare Key'], 'finds outlive their scout');
});

test('a scout that cannot start is a plain piece again, and one cut short by a restart is adopted', async () => {
  await paseo((p) => { p.refuse = 'run'; });
  const { id } = await scoutOf();
  await tell('unit/research', { id, question: 'Anything?' });
  await until(async () => (await fate()) === 'refused');
  const s = await game.state(), u = s.units.find((u) => u.id === id);
  assert.deepEqual([u.study, u.agent, u.exploring], [null, null, false]);
  assert.match(s.attention.find((a) => a.unitId === id).title, /question for your scout was not delivered/);
  assert.deepEqual(s.messages.map((m) => [m.state, m.body.question]), [['refused', 'Anything?']]);
  assert.ok((await read()).workspaces.every((w) => w.archived));

  await paseo((p) => { p.refuse = null; });
  const { agent, study } = await research();
  const file = join(root, 'home/world.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  saved.units.find((u) => u.id === id).agent.id = null;
  await writeFile(file, JSON.stringify(saved));
  open();
  const back = await scoutOf();
  assert.deepEqual([back.agent.id, back.study.id], [agent.id, study.id]);
});

test('notes are read as scouts write them, and names always fit a town', () => {
  const regions = [{ id: 'a/river-client', name: 'river-client' }, { id: 'a/docs', name: 'docs' }];
  const read = (text) => parseNotes(text, regions);
  const loose = read('\n# **The "Glass/Harbour" of Everlasting Synchronisation**\n\n**Purpose:** Sync: done well\n- Regions: `RIVER-CLIENT`, docs, unknown\n\n## Answer\n\nIt works. Mostly. Not always.');
  assert.deepEqual([loose.name, loose.purpose, loose.regions, loose.summary],
    ['The Glass Harbour of Everlasting', 'Sync: done well', ['a/river-client', 'a/docs'], 'It works. Mostly.']);
  assert.deepEqual(read('# Fen\nRegions: new project\n\nYes.').regions, []);
  assert.equal(read('# 🚀\n\nYes.').name, 'Unnamed Land');
  assert.equal(read('# Fen\nPurpose: only a header'), null);
  assert.equal(read('Still working on it'), null);
});

test('founding starts the governor at once and the town stands when the wagon arrives', async () => {
  const { townId, settler, spot } = await found();
  await assert.rejects(game.act('found', { id: settler, q: spot.q, r: spot.r, name: 'Keystone' }), { status: 409 });
  await assert.rejects(game.act('unit/disband', { id: settler }), { status: 409 });
  await game.settled();
  let s = await game.state();
  assert.deepEqual(s.towns, []);
  const { agents: [governor], workspaces } = await read();
  assert.deepEqual(s.units[0].founding, {
    id: townId, name: 'Keystone', charter: 'Core platform', regions: ['workspace/river-client'], status: 'working', governor: s.units[0].founding.governor,
    face: s.units[0].founding.face, provider: s.models.find(m => m.id === governor.provider).name,
  });
  assert.deepEqual(governor.labels, { 'civ.town': townId, 'civ.role': 'governor', 'civ.advised': 'design-and-check', 'civ.models': 'listed' });
  assert.equal(governor.name, s.units[0].founding.governor);
  assert.equal(workspaces[0].cwd, join(root, 'checkout'));

  clock += TURN_MS * 20;
  s = await game.state();
  assert.equal(s.units.some((u) => u.id === settler), false);
  const [t] = s.towns;
  assert.deepEqual([t.id, t.q, t.r, t.governor.id, t.workspaceId], [townId, spot.q, spot.r, governor.id, 'wks_1']);
  assert.match(await readFile(join(root, 'home/towns.md'), 'utf8'), new RegExp(governor.id));
  assert.equal(goals[0].goal, 'Core platform');
});

test('Neon governs and scouts using native unattended settings, and founding reserves the chosen name', async () => {
  const model = 'antigravity/gemini-4-neon';
  const face = 'scarf';
  const { townId, settler } = await found({ governorName: 'Loamara', face, model });
  await game.settled();
  await game.act('unit/skip', { id: settler });
  const t = (await game.state()).towns.find((o) => o.id === townId);
  assert.deepEqual([t.governor.name, t.governor.face, t.governor.provider], ['Loamara', face, 'Gemini 4 Neon']);
  await game.act('train', { townId, type: 'settler' });
  await assert.rejects(found({ name: 'Harbor', governorName: 'LOAMARA', model }), { status: 409 });
  await assert.rejects(found({ name: 'Harbor', governorName: 'Leila', model: 'antigravity/gone' }), { status: 400 });
  const scout = (await game.state()).units.find((u) => u.type === 'scout');
  await tell('unit/research', { id: scout.id, question: 'What grows here?', model });
  const [governor] = (await read()).agents;
  assert.match(governor.prompt, /You are Loamara, the governor of Keystone/);
  assert.match(governor.prompt, /provider "antigravity\/gemini-4-neon", settings.modeId "full-access"/);
  for (const run of await calls('run')) {
    assert.equal(run[run.indexOf('--provider') + 1], model);
    assert.equal(run[run.indexOf('--mode') + 1], 'full-access');
    assert.ok(!run.includes('--thinking'));
  }
  assert.equal((await calls('run')).length, 2);
});

test('founding adopts a governor whose start reply was lost', async () => {
  await paseo((p) => { p.mute = ['run', 'after']; });
  const { townId } = await found({ governorName: 'Loamara' });
  await game.settled();
  const [{ id, archivedAt }] = (await read()).agents;
  assert.equal(archivedAt, undefined);
  assert.match(await readFile(join(root, 'home/towns.md'), 'utf8'), new RegExp(id));
  assert.equal((await game.state()).units.find((u) => u.founding?.id === townId).founding.governor, 'Loamara');
});

const neon = 'antigravity/gemini-4-neon';
/** As the page does it: what the change would not wait for is shown, and the player goes on. */
const replacement = async (t, fields = {}) => game.act('governor/replace', {
  townId: t.id, agentId: t.governor.id, name: 'Loamara', face: 'scarf', model: neon,
  despite: (await game.state()).towns.find((it) => it.id === t.id)?.handoverAsks?.mark, ...fields,
});
const aTown = async () => (await game.state()).towns[0];
async function untilGame(predicate) {
  for (let i = 0; i < 10; i++) {
    await game.settled();
    const result = await predicate();
    if (result) return result;
  }
  assert.fail('The handover did not reach the expected state: ' + logged.join('; '));
}
const incoming = async () => (await read()).agents.find((a) => a.labels['civ.handover']);
const handoverFile = (agent) => join(root, 'home/handover-' + agent.labels['civ.handover'] + '.md');

test('handover survives a lost launch reply and restart, routes waiting mail once, and preserves a worker finishing in the middle', async () => {
  const t = await town();
  const old = t.governor.id;
  await tell('order', { townId: t.id, prompt: 'Earlier order, never replay' });
  await say(old, reply('earlier', 'The earlier order is complete.'));
  await writeFile(join(root, 'home/laws', t.id + '.md'), '# Laws\n- Keep the map working.\n');

  await replacement(t);
  await assert.rejects(replacement(t), { status: 409 });
  await untilGame(async () => (await read()).logs[old]?.some((m) => /CIV HANDOVER/.test(m.text)));
  const report = (await read()).logs[old].at(-1).text.match(/CIV HANDOVER [a-f0-9]+/)[0];
  await paseo((p) => { p.mute = ['run', 'after']; });
  await say(old, reply('handover', report + '\nOpen orders: none. A decision awaits the player.'));
  const candidate = await untilGame(incoming);
  assert.equal((await aTown()).governor.id, old, 'the candidate is not yet governor');
  assert.match(candidate.prompt, /Read the laws at .+laws.+ and the handover at .+handover-/);
  assert.match(await readFile(handoverFile(candidate), 'utf8'), /A decision awaits the player/);

  await tell('order', { townId: t.id, prompt: 'Run the new order once' });
  await tell('send', { agentId: old, prompt: 'Next message goes to the same governor' });
  const w = await worker(old, 'Late-running worker');
  await game.settled();
  await say(candidate.id, reply('ready', 'CIV READY ' + candidate.labels['civ.handover'] + '\nReady to govern.'));
  assert.equal((await aTown()).governor.id, old, 'a working child prevents promotion');
  await game.settled();
  game.close();
  await game.settled();
  await say(w, reply('result', 'Completed the file; check proved it.'));
  open();
  const after = await untilGame(async () => {
    const current = await aTown();
    return !current.handover && current;
  });
  assert.equal(after.governor.id, candidate.id);
  assert.equal(after.governor.name, 'Loamara');
  assert.equal(after.governor.provider, 'Gemini 4 Neon');
  assert.equal(after.workspaceId, t.workspaceId);
  assert.deepEqual(after.laws, ['Keep the map working.']);
  assert.ok(after.workers.some((a) => a.id === w));
  assert.match(await readFile(handoverFile(candidate), 'utf8'), /Completed the file; check proved it/);
  const directory = await readFile(join(root, 'home/towns.md'), 'utf8');
  assert.match(directory, new RegExp(candidate.id));
  assert.doesNotMatch(directory, new RegExp(old));
  await game.settled();
  const { agents, logs } = await read();
  assert.ok(agents.find((a) => a.id === old).archivedAt);
  assert.equal(agents.find((a) => a.id === w).archivedAt, undefined);
  assert.equal(agents.find((a) => a.id === w).labels['paseo.parent-agent-id'], undefined);
  assert.equal(agents.filter((a) => a.labels['civ.handover']).length, 1);
  assert.deepEqual(logs[candidate.id].filter((m) => m.type === 'user_message').map((m) => m.text.split('\n')[0]),
    ['Run the new order once', 'Next message goes to the same governor']);
  assert.equal(logs[old].filter((m) => m.text.startsWith('Earlier order')).length, 1);
  assert.ok((await game.activity(old)).some((m) => m.text.includes('The earlier order is complete.')));
  const history = (await game.activity(old)).map(m => m.text).join('\n');
  assert.match(history, /Open orders: none/);
  assert.doesNotMatch(history, /CIV HANDOVER [a-f\d]{32}/);
  await assert.rejects(game.act('cancel', { agentId: old }), { status: 404 });
});

test('if the selected model disappears or does not respond, the old governor stays and gets its mail', async () => {
  const t = await town();
  const old = t.governor.id;
  await say(old, reply('prior', 'Existing work was already delivered.'));
  await change(old, { status: 'error' });
  await paseo((p) => { p.refuse = 'run'; });
  await replacement(t);
  await tell('order', { townId: t.id, prompt: 'Still for the current governor' });
  const first = await untilGame(async () => (await aTown()).handoverError);
  assert.match(first, /could not start the new model/);
  await game.settled();
  assert.equal((await aTown()).governor.id, old);
  assert.equal((await read()).logs[old].filter((m) => m.text.startsWith('Still for')).length, 1);

  await paseo((p) => { p.refuse = null; });
  await change(old, { status: 'error' });
  await replacement(t);
  const candidate = await untilGame(incoming);
  const text = await readFile(handoverFile(candidate), 'utf8');
  assert.match(text, /Conversation fallback/);
  assert.match(text, /Existing work was already delivered/);
  await change(candidate.id, { status: 'error' });
  assert.match(await untilGame(async () => (await aTown()).handoverError), /could not read the handover/);
  await assert.rejects(readFile(handoverFile(candidate)), { code: 'ENOENT' });
  assert.equal((await aTown()).governor.id, old);
  assert.ok((await read()).agents.find((a) => a.id === candidate.id).archivedAt);
});

test('a handover preserves one unread call for the old conversation and sends the successor the open question', async () => {
  const { settler } = await found({ governorName: 'Nerissa' });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const t = await aTown(), id = t.governor.id;
  await tell('order', { townId: t.id, prompt: 'Survey the north route', care: 'careful' });
  await say(id, ...Array.from({ length: 7 }, (_, i) => reply('update-' + i, `North route update ${i + 1}.`)),
    reply('plan', 'Open the north gate.\n\n**Your decisions**\n- **Plan for approval: the gate** I would do it.'), reply('question', 'Should we also open the east gate?'));
  const old = await aTown();
  assert.equal(old.governor.unread, 9);
  assert.equal(old.governor.plan, true);
  await paseo(p => {
    p.autoHandover = true;
    p.schedules = [{ name: 'Evening patrol', target: 'agent:' + id.slice(0, 7), status: 'active' }];
  });
  await replacement(t);
  const current = await untilGame(async () => {
    const t = await aTown();
    return !t.handover && t.governor.id !== id && t;
  });
  const candidate = await incoming();
  assert.equal(current.governor.id, candidate.id);
  const brief = await readFile(handoverFile(candidate), 'utf8');
  assert.match(brief, /Decisions already awaiting the player[\s\S]*Should we also open the east gate\?/);
  open();
  const after = await game.state(), [call] = after.attention.filter(a => a.former && a.agentId === id);
  assert.equal(call?.title, 'Nerissa left you something to read');
  assert.match(brief, /Heartbeats.*end when it is archived\. Schedules that start new agents keep running/);
  assert.match(brief, /Evening patrol/);
  assert.equal(call.townId, t.id);
  assert.equal(after.towns[0].formerGovernors[0].left, 9);
  assert.ok((await game.activity(id)).some(m => m.text === 'Should we also open the east gate?'));
  await game.act('ack', { id: call.id });
  open();
  assert.equal((await game.state()).attention.some(a => a.id === call.id), false);
});

test('a worker keeps its lead: during a handover it gets no message, and nobody lets go of one that cannot be read', async () => {
  const t = await town(), old = t.governor.id, w = await worker(old, 'Carve the gate');
  await game.state();
  await say(w, reply('done', 'The gate is ready.'));
  await game.state();
  await replacement(t);
  await assert.rejects(game.act('send', { agentId: w, prompt: 'Paint it too' }), refusal(409, 'The town is changing governor. Write to this worker when that is done.'));
  assert.equal((await said(w)).length, 0);

  // It has stopped at its limit, and all that Paseo says is that it is idle.
  await limited(w);
  await paseo((p, date) => {
    Object.assign(p.agents.find((a) => a.id === w), { status: 'idle', updatedAt: date });
    Object.assign(p, { fail: 'logs ' + w, autoHandover: true });
  });
  const parent = async () => (await read()).agents.find((a) => a.id === w).labels['paseo.parent-agent-id'];
  for (let n = 0; n < 5; n++) { await aTown(); await game.settled(); }
  assert.deepEqual([(await aTown()).governor.id, await parent()], [old, old]);
  await game.settled(); // or a look from before still finds the conversation unreadable, at the later time
  await paseo((p) => { delete p.fail; });
  clock += 181_000;
  const after = await untilGame(async () => { const now = await aTown(); return !now.handover && now; });
  assert.match(after.handoverError, /A worker is still running/);
  assert.deepEqual([after.governor.id, await parent()], [old, old]);
});

test('a handover waits for an order that Paseo still holds for a worker, and ends when it never arrives', async () => {
  const t = await town(), old = t.governor.id, w = await worker(old, 'Carve the gate');
  await game.state();
  await say(w, reply('done', 'The gate is ready.'));
  await paseo((p) => { p.holdSend = true; });
  await tell('send', { agentId: w, prompt: 'Paint it too' });
  await change(w, { status: 'idle' });
  await paseo((p) => { Object.assign(p, { holdSend: false, autoHandover: true }); });
  await aTown();
  await replacement(await aTown());
  for (let n = 0; n < 5; n++) { await aTown(); await game.settled(); }
  assert.equal((await aTown()).governor.id, old);
  clock += 181_000;
  const after = await untilGame(async () => { const now = await aTown(); return !now.handover && now; });
  assert.match(after.handoverError, /Paseo still has a message for Carve the gate/);
  assert.equal((await read()).agents.find((a) => a.id === w).labels['paseo.parent-agent-id'], old);
});

test('a new governor whose conversation cannot be read does not hold the town for ever', async () => {
  const t = await town();
  await change(t.governor.id, { status: 'error' });
  await game.state();
  await replacement(t);
  const candidate = await untilGame(incoming);
  await change(candidate.id, { status: 'idle' });
  await paseo((p) => { p.fail = 'logs ' + candidate.id; });
  await aTown();
  clock += 181_000;
  const after = await untilGame(async () => { const now = await aTown(); return !now.handover && now; });
  assert.match(after.handoverError, /could not read the handover/);
  assert.equal(after.governor.id, t.governor.id);
});

test('a departing governor on a model that the player took off its list is not asked for a report', async () => {
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await change(id, { provider: sol });
  await say(id, reply('earlier', 'The wall stands.'));
  await aTown();
  await game.act('governor/backups', { townId: t.id, backupModels: [] });
  await paseo((p) => { p.autoHandover = true; });
  await replacement(await aTown());
  const after = await untilGame(async () => { const now = await aTown(); return !now.handover && now; });
  assert.notEqual(after.governor.id, id);
  assert.deepEqual(await said(id), []);
  assert.match(await readFile(handoverFile(await incoming()), 'utf8'), /The wall stands/);
});

test('a governor from before lists may follow the list of the machine, and goes on to its own when that is used up', async () => {
  const machine = sol, moves = [], chains = async () => ({ 'anthropic/claude-opus-5-6': ['openai-codex/gpt-6.2-sol:high'] });
  open({
    chains,
    accounts: async () => [quota('anthropic', false), quota('openai-codex', false), quota('devin', true)],
    changeModel: async (id, move) => { moves.push([move.from, move.to]); return swapped(id, move); },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [swe] });
  assert.equal((await aTown()).governor.machineModels, false);
  await change(id, { provider: machine });
  assert.equal((await aTown()).governor.outsideModelPolicy, true, 'one with a list of its own never does');
  await paseo((p) => { delete p.agents.find((a) => a.id === id).labels['civ.models']; });
  await aTown();
  const before = await aTown();
  assert.deepEqual([before.governor.outsideModelPolicy, before.governor.machineModels], [false, true]);
  assert.match(before.governor.modelReason, /OMP's own list/);
  await change(id, { provider: astra });
  assert.equal((await aTown()).governor.outsideModelPolicy, true, 'on neither list');
  await change(id, { provider: machine });
  await aTown();
  await tell('order', { townId: t.id, prompt: 'Mend the roof' });
  assert.equal((await said(id)).length, 1);
  await limited(id);
  await later(2);
  await untilGame(async () => (await aTown()).governor.model === swe && await toldTo(id) === 1);
  await later(20);
  assert.deepEqual([moves, await toldTo(id)], [[[machine, swe]], 1]);

  // What the player takes off stays off, also when the machine chooses it later.
  await say(id, reply('roof', 'The roof is mended.'));
  await aTown();
  await game.act('governor/backups', { townId: t.id, backupModels: [swe, machine] });
  await game.act('governor/backups', { townId: t.id, backupModels: [swe] });
  open({ chains });
  await change(id, { provider: machine });
  await aTown();
  assert.equal((await aTown()).governor.outsideModelPolicy, true);
  await assert.rejects(game.act('order', { townId: t.id, prompt: 'Not on this one' }), { status: 409 });
});

test('the machine\'s list counts from every model a governor may use, and no longer once the player empties it', async () => {
  let list = ['openai-codex/gpt-6.2-sol'], isOpen = false;
  open({ chains: async () => ({ 'anthropic/claude-opus-5-6': list }), accounts: async () => [quota('openai-codex', isOpen)] });
  const { townId, settler } = await found({ model: swe, backupModels: [opus] });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const id = (await aTown()).governor.id;
  await paseo((p) => { delete p.agents.find((a) => a.id === id).labels['civ.models']; });
  await change(id, { provider: sol, status: 'idle' });
  await aTown();
  assert.equal((await aTown()).governor.outsideModelPolicy, false);
  await limited(id);
  await later(1);
  list = [];
  await later(2);
  isOpen = true;
  await later(6);
  assert.deepEqual([(await aTown()).governor.outsideModelPolicy, await toldTo(id)], [true, 0]);
  list = ['openai-codex/gpt-6.2-sol'];
  await later(2);
  await later(2);
  await later(2);
  assert.equal(await toldTo(id), 1);
});

test('a provider mismatch is refused even before the candidate finishes its first turn', async () => {
  const t = await town();
  await change(t.governor.id, { status: 'error' });
  await game.state();
  await replacement(t);
  const candidate = await untilGame(incoming);
  await change(candidate.id, { provider: 'omp', status: 'running' });
  const result = await untilGame(async () => {
    const current = await aTown();
    return !current.handover && current;
  });
  assert.match(result.handoverError, /did not start the model you chose/);
  assert.equal(result.governor.id, t.governor.id);
  assert.ok((await read()).agents.find(a => a.id === candidate.id).archivedAt);
  await assert.rejects(readFile(handoverFile(candidate)), { code: 'ENOENT' });
});

test('a handover does not accept or forward approval of the old plan', async () => {
  const t = await town(), id = t.governor.id;
  await tell('order', { townId: t.id, prompt: 'Plan the gate', care: 'careful' });
  await say(id, reply('plan', 'Rebuild the gate.\n\n**Your decisions**\n- **Plan for approval: the gate** I would do it.'));
  const p = (await aTown()).governor;
  assert.equal(p.plan, true);
  await replacement(t);
  const approve = () => game.act('send', { agentId: id, answers: p.reportKey, prompt: 'Approve the old plan', approves: true });
  await assert.rejects(approve(), { status: 409, message: /change of governor is under way/ });
  await untilGame(async () => (await said(id)).find(m => m.includes('CIV HANDOVER')));
  const marker = (await said(id)).at(-1).match(/CIV HANDOVER [a-f\d]+/)[0];
  await say(id, reply('handover', marker + '\nThe gate needs approval.'));
  const candidate = await untilGame(incoming);
  await say(candidate.id, reply('ready', 'CIV READY ' + candidate.labels['civ.handover'] + '\nWaiting.'));
  await untilGame(async () => (await aTown()).governor.id === candidate.id && !(await aTown()).handover);
  await assert.rejects(approve(), { status: 409, message: /departing governor/ });
  assert.deepEqual((await said(candidate.id)).filter(m => m.includes('Approve the old plan')), []);
});

test('a heartbeat blocks a handover before it holds mail, even before the next map poll', async () => {
  const t = await town(), id = t.governor.id;
  await change(id, { waitingOn: 1 });
  await paseo(p => { p.schedules = [{ name: 'Evening patrol', target: 'agent:' + id.slice(0, 7), status: 'active' }]; });
  await assert.rejects(replacement(t), { status: 409, message: /end the heartbeat.*Evening patrol/ });
  const current = await aTown();
  assert.match(current.handoverBlock, /blocks changing the governor.*Evening patrol/);
  assert.equal(current.handover, null);
  await tell('order', { townId: t.id, prompt: 'Ordinary orders are not held for a handover' });
  assert.ok((await said(id)).some(m => m.startsWith('Ordinary orders')));
  assert.equal(await incoming(), undefined);
});

test('an update cannot begin a handover on a version that is about to be replaced', async () => {
  const t = await town();
  await writeFile(join(root, 'home.updating'), '');
  await assert.rejects(replacement(t), refusal(409, 'Wait until the app has finished updating'));
  assert.equal((await aTown()).handover, null);
  assert.equal((await read()).agents.length, 1);
});

test('handover refuses a busy worker and does not discard messages still inside Paseo', async () => {
  const t = await town();
  const old = t.governor.id;
  const w = await worker(old, 'Open work');
  await game.state();
  await assert.rejects(replacement(t), refusal(409, "Wait for the town's workers to finish before changing governor"));
  await say(w, reply('completed', 'Now settled.'));
  await paseo((p) => { p.holdSend = true; });
  await tell('order', { townId: t.id, prompt: 'Admitted, but not yet seen by the old governor' });
  await change(old, { status: 'error' });
  await game.state();
  await replacement(t);
  await game.settled();
  clock += 181_000;
  const error = await untilGame(async () => (await aTown()).handoverError);
  assert.match(error, /Paseo still has messages/);
  assert.equal((await aTown()).governor.id, old);
  assert.equal((await read()).agents.filter((a) => a.labels['civ.handover']).length, 0);
});

test('a held governor can hand over to a listed backup and only offers the primary after it has room', async () => {
  const swe = 'omp/devin/swe-2';
  const { townId, settler } = await found({ model: swe, backupModels: [neon] });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const t = await aTown(), id = t.governor.id;
  const reset = clock + 1_800_000;
  open({ accounts: async () => [{ pool: 'omp/devin', readAt: clock, open: clock >= reset, freeAt: reset },
    { pool: 'antigravity', readAt: clock, open: true }] });
  await say(id, reply('quota', '[System Error] 429 usage limit reached retry-after-ms=1800000'));
  await change(id, { status: 'error' });
  assert.equal((await aTown()).governor.status, 'held');
  assert.equal((await aTown()).governor.limitStop, true);
  const offered = (state) => state.attention.find(a => a.modelOffer);
  const call = await untilGame(async () => offered(await game.state()));
  assert.deepEqual([call.modelOffer, call.townId, call.title], [neon, t.id, 'Gemini 4 Neon has room for Keystone']);
  assert.equal(await toldTo(id), 0);
  await paseo((p) => { p.autoHandover = true; });
  await replacement(t, { temporary: true, model: neon });
  const backup = await untilGame(async () => {
    const current = await aTown();
    return !current.handover && current;
  });
  assert.match(backup.governor.modelReason, /hit its usage limit/);
  const candidate = await incoming(), firstBriefing = handoverFile(candidate);
  assert.match(await readFile(firstBriefing, 'utf8'), /Conversation fallback/);
  assert.match(candidate.prompt, /heartbeats targeting the departing agent end.*schedules that start new agents keep running/i);
  assert.equal(offered(await game.state()), undefined);
  clock = reset + 60_000;
  assert.equal((await untilGame(async () => offered(await game.state()))).modelOffer, swe);
  assert.equal((await aTown()).governor.id, backup.governor.id, 'the player still decides when to move');
  await replacement(backup, { temporary: true, model: swe });
  const returned = await untilGame(async () => {
    const current = await aTown();
    return !current.handover && current.governor.model === swe && current;
  });
  assert.equal(returned.model, swe);
  assert.deepEqual(returned.backupModels, [neon]);
  assert.equal(returned.governor.modelReason, null);
  await assert.rejects(readFile(firstBriefing), { code: 'ENOENT' });
  assert.match(await readFile(handoverFile((await read()).agents.find(a => a.id === returned.governor.id)), 'utf8'), /Heartbeats and schedules/);
  const oldLog = (await read()).logs[id];
  assert.ok(!oldLog.some((entry) => entry.type === 'user_message' && /go on where you left off|CIV HANDOVER/.test(entry.text)));
  assert.equal((await read()).agents.filter((a) => !a.archivedAt && a.labels['civ.town'] === townId).length, 1);
});

test('ordered backups and the observed model survive a restart and an unlisted runtime is flagged', async () => {
  const swe = 'omp/devin/swe-2', sol = 'omp/openai-codex/gpt-6.2-sol';
  const { townId, settler } = await found({ model: swe, backupModels: [sol, neon] });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const t = await aTown(), id = t.governor.id;
  assert.deepEqual(t.backupModels, [sol, neon]);
  const [run] = await calls('run');
  assert.match(run[run.indexOf('--env') + 1], /^PI_CONFIG_FILES=.*\/omp-model-policy\.yml$/);
  assert.match(await readFile(join(root, 'home/omp-model-policy.yml'), 'utf8'), /modelFallback: false/);
  await assert.rejects(replacement(t, { temporary: true, model: 'omp/anthropic/claude-opus-5-6' }), { status: 409 });
  await game.act('governor/backups', { townId, backupModels: [neon, sol] });
  await change(id, { provider: sol, status: 'idle' });
  let active = await aTown();
  assert.equal(active.model, swe);
  assert.equal(active.governor.model, sol);
  const since = active.governor.modelSince;
  assert.ok(active.governor.modelReason);
  open();
  active = await aTown();
  assert.deepEqual(active.backupModels, [neon, sol]);
  assert.equal(active.governor.modelSince, since);
  await change(id, { provider: 'omp/anthropic/claude-opus-5-6', status: 'idle' });
  assert.equal((await aTown()).governor.outsideModelPolicy, true);
  await assert.rejects(game.act('order', { townId, prompt: 'No unlisted model gets this' }), { status: 409 });
  await change(id, { provider: swe, status: 'idle' });
  await paseo((p) => { p.autoHandover = true; });
  const primary = await aTown(); // the map must observe the external change before starting a handover
  await replacement(primary, { temporary: true, model: neon });
  const result = await untilGame(async () => {
    const current = await aTown();
    return !current.handover && current;
  });
  assert.equal(result.governor.name, t.governor.name);
  assert.equal(result.model, swe);
  assert.equal(result.governor.model, neon);
  assert.deepEqual(result.backupModels, [neon, sol]);
  assert.match(result.governor.modelReason, /player chose this listed backup/);
});

test('the site of a founding wagon is reserved', async () => {
  await town('Keystone');
  const s = await game.state();
  await game.act('train', { townId: s.towns[0].id, type: 'settler' });
  const first = await found({ name: 'Harbor' });
  await game.act('train', { townId: s.towns[0].id, type: 'settler' });
  await assert.rejects(found({ name: 'Pier', on: first.spot }), refusal(400, 'Too close to Harbor'));
  await assert.rejects(found({ name: 'HARBOR' }), { status: 409 });
});

test('a governor that cannot start leaves the settler and nothing else', async () => {
  await paseo((p) => { p.fail = 'run'; });
  const { settler } = await found({ name: 'New Ground', regions: [], newProject: true });
  await game.settled();
  const s = await game.state();
  const u = s.units.find((u) => u.id === settler);
  assert.deepEqual([u.founding, u.plan, s.towns.length], [null, null, 0]);
  assert.match(s.attention.find((a) => a.unitId === settler).title, /New Ground could not be founded/);
  assert.equal((await read()).workspaces[0].archived, true);
  await assert.rejects(stat(join(root, 'projects/new-ground')), { code: 'ENOENT' });

  await paseo((p) => { p.fail = null; });
  await found({ name: 'New Ground', regions: [], newProject: true });
  await game.settled();
  assert.equal((await game.state()).units[0].founding.status, 'working');
  assert.equal((await read()).workspaces[1].cwd, join(root, 'projects/new-ground'));
});

const preparedFile = ({ name = 'Beacon Point', governor = 'Eloise', regions = 'river-client', rank = 'soon' } = {}) =>
  `# ${name}\nPurpose: Look after the SDK.\nRegions: ${regions}\nGovernor: ${governor}\n\nThe library needs a home.\n\nHow urgent: ${rank}. The changes are in review.\n\n## Open work\nCheck what is live before doing anything.\n`;
const preparedDir = () => join(root, 'prepared');
async function putPrepared(file, body, age = 4) {
  await mkdir(preparedDir(), { recursive: true });
  const path = join(preparedDir(), file);
  await writeFile(path, body);
  if (age) await utimes(path, 1, Date.now() / 1000 - age);
  return path;
}
async function moreLand({ noSettlers = false } = {}) {
  await game.settled();
  const file = join(root, 'home/world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  // Old-chart keys load as explored on the Huge map as well.
  saved.explored = disk(world.start.q, world.start.r, 23).filter(([q, r]) => world.tiles.has(key(q, r))).map(([q, r]) => `${q},${r}`);
  if (noSettlers) saved.units = saved.units.filter((u) => u.type !== 'settler');
  await writeFile(file, JSON.stringify(saved));
}

test('prepared inbox rejects incomplete, fresh, oversized, linked and non-Markdown entries, then takes a finished file on a slow look', async () => {
  const valid = preparedFile();
  const fresh = await putPrepared('fresh.md', valid, 0);
  const broken = await putPrepared('broken.md', valid.split('## Open work')[0] + '## Open work\n');
  await putPrepared('part.md', valid.trimEnd());
  await putPrepared('too-much.md', valid + 'é'.repeat(32_000) + '\n');
  await putPrepared('non-markdown.txt', valid);
  await putPrepared('FORMAT.md', valid);
  await putPrepared('.hidden.md', preparedFile({ name: 'Hidden Point' }));
  const outside = join(root, 'outside.md');
  await writeFile(outside, preparedFile({ name: 'Linked Point' }));
  await utimes(outside, 1, 1);
  await link(outside, join(preparedDir(), 'hardlink.md'));
  await symlink(broken, join(preparedDir(), 'symlink.md'));
  await mkdir(join(preparedDir(), 'directory.md'));
  await game.settled();
  open();
  assert.deepEqual((await game.state()).finds, []);
  for (const [file, why] of [['fresh.md', 'writer'], ['broken.md', 'finished'], ['part.md', 'final newline'],
    ['too-much.md', '32000'], ['non-markdown.txt', 'Markdown'], ['symlink.md', 'plain'], ['directory.md', 'plain'], ['hardlink.md', 'hard link']])
    assert.ok(logged.some(l => l.includes(file) && l.includes(why)), file);
  assert.ok(logged.every(l => !l.includes('FORMAT.md') && !l.includes('.hidden.md')));
  assert.equal(await readFile(fresh, 'utf8'), valid);
  assert.ok((await lstat(join(preparedDir(), 'symlink.md'))).isSymbolicLink());
  await utimes(fresh, 1, 1);
  assert.equal((await game.state()).finds.length, 0, 'not on each state request');
  clock += 60_001;
  const [picked] = (await game.state()).finds;
  assert.equal(picked.name, 'Beacon Point');
  assert.equal((await game.notes(picked.id)).text, valid);
  assert.equal(await readFile(broken, 'utf8'), valid.split('## Open work')[0] + '## Open work\n');
});

test('prepared finds reserve good explored sites and share one quiet call; the snapshot, discard and receipt survive restart', async () => {
  await moreLand();
  const content = preparedFile({ name: 'Birch Point', rank: 'found now' });
  await putPrepared('birch.md', content);
  const cedar = await putPrepared('cedar.md', preparedFile({ name: 'Cedar Point', rank: 'can wait' }));
  const fir = await putPrepared('fir.md', preparedFile({ name: 'Fir Point' }));
  open();
  const state = await game.state(), { finds } = state;
  assert.equal(finds.length, 3);
  assert.deepEqual(state.attention.filter(a => a.type === 'report').map(a => [a.title, a.prepared, a.findId]), [['Prepared towns', true, undefined]]);
  for (const [i, f] of finds.entries()) {
    assert.ok(state.explored.includes(key(f.q, f.r)));
    assert.ok(canSettle(world, state.towns, f).ok);
    assert.ok(finds.slice(0, i).every(other => distance(other, f) > TOWN_RADIUS * 2));
  }
  await rm(cedar);
  await game.act('find/discard', { id: finds[2].id });
  await copyFile(join(preparedDir(), 'birch.md'), join(preparedDir(), 'same-town.md'));
  await utimes(join(preparedDir(), 'same-town.md'), 1, 1);
  await putPrepared('fir.md', preparedFile({ name: 'Changed Fir' }));
  await game.settled();
  open();
  assert.deepEqual((await game.state()).finds.map(f => f.id), finds.slice(0, 2).map(f => f.id));
  assert.equal((await game.notes(finds[0].id)).text, content);
  assert.match((await game.notes(finds[1].id)).text, /^# Cedar Point/);
  assert.match(await readFile(fir, 'utf8'), /^# Changed Fir/);
  await assert.rejects(game.notes(finds[2].id), { status: 404 });
});

test('viewing the prepared list clears its call across turns and restarts, until a new town arrives', async () => {
  await moreLand();
  await putPrepared('birch.md', preparedFile({ name: 'Birch Point' }));
  open();
  const waiting = async () => (await game.state()).attention.filter(a => a.prepared);
  const [first] = await waiting();
  await game.act('ack', { id: first.id });
  await game.act('turn', {});
  await game.settled();
  open();
  assert.deepEqual(await waiting(), []);
  assert.deepEqual((await game.state()).finds.map(f => f.name), ['Birch Point']);

  await putPrepared('cedar.md', preparedFile({ name: 'Cedar Point' }));
  clock += 60_001;
  const [second] = await waiting();
  assert.notEqual(second.id, first.id);
  assert.match(second.detail, /^1 town is /);
  await game.act('ack', { id: first.id }); // a tab that only saw Birch must not clear the new call
  assert.deepEqual((await waiting()).map(a => a.id), [second.id]);

  const cedar = (await game.state()).finds.find(f => f.name === 'Cedar Point');
  await game.act('find/discard', { id: cedar.id });
  assert.deepEqual(await waiting(), []);
  assert.deepEqual((await game.state()).finds.map(f => f.name), ['Birch Point']);
});

test('prepared defaults found once without a settler, honor exact regions and preserve the governor and file', async () => {
  await moreLand({ noSettlers: true });
  const full = preparedFile({ governor: 'Eloise' });
  await putPrepared('beacon.md', full);
  await putPrepared('birch.md', preparedFile({ name: 'Birch Point', governor: 'Eloise' }));
  await putPrepared('cedar.md', preparedFile({ name: 'Cedar Point', governor: 'Vela', regions: 'river-client, RIVER-CLIENT, Unknown place' }));
  await putPrepared('fir.md', preparedFile({ name: 'Fir Point', governor: 'Ivara' }));
  open();
  const state = await game.state(), [beacon, birch, cedar, fir] = state.finds;
  assert.ok(!state.units.some(u => u.type === 'settler'));
  const [first, second] = await Promise.all([game.act('found', { findId: beacon.id }), game.act('found', { findId: beacon.id })]);
  assert.equal(first.townId, second.townId);
  await game.settled();
  assert.equal((await calls('run')).length, 1);
  const [t] = (await game.state()).towns, [a] = (await read()).agents;
  assert.deepEqual([t.name, t.charter, t.regions, t.governor.name, t.model, t.notes],
    [beacon.name, beacon.purpose, beacon.regions, 'Eloise', state.models[0].id, beacon.id]);
  assert.ok(a.prompt.includes(`Read the entire prepared town file first: ${join(root, 'home/scouts', beacon.id + '.md')}`));
  assert.match(a.prompt, /states in it are from the date of the file.*Check what you build on/);
  assert.match(a.prompt, /do not start, move or repeat any of them unless the player orders it/);
  assert.equal((await game.notes(t.notes)).text, full);
  assert.deepEqual((await game.state()).units.map(u => u.id), state.units.map(u => u.id));
  assert.deepEqual(cedar.regions, ['workspace/river-client']);
  assert.deepEqual(cedar.prepared.missing, ['RIVER-CLIENT', 'Unknown place']);
  assert.match((await game.act('found', { findId: cedar.id })).reason, /RIVER-CLIENT, Unknown place/);
  assert.match((await game.act('found', { findId: birch.id })).reason, /Eloise already/);
  const changed = await tell('found', {
    findId: birch.id, change: true, name: 'Birch Haven', charter: 'Watch over the SDK.', regions: birch.regions,
    governorName: 'Marta', face: t.governor.face, model: state.models[1].id, backupModels: [state.models[0].id],
  });
  const changedTown = (await game.state()).towns.find(o => o.id === changed.townId);
  assert.deepEqual([changedTown.name, changedTown.charter, changedTown.governor.name, changedTown.model, changedTown.backupModels],
    ['Birch Haven', 'Watch over the SDK.', 'Marta', state.models[1].id, [state.models[0].id]]);
  assert.notEqual(changedTown.governor.face, t.governor.face);
  const third = await tell('found', { findId: fir.id });
  assert.match((await game.state()).towns.find(o => o.id === third.townId).foundingNotice, /third prepared town in a day.*share the same accounts/);
  await game.settled();
  open();
  assert.deepEqual((await game.state()).finds.map(f => f.id), [cedar.id]);
  assert.equal((await game.act('found', { findId: beacon.id })).townId, first.townId);
  await tell('abandon', { townId: first.townId });
  await assert.rejects(game.act('found', { findId: beacon.id }), { status: 409 });
  assert.equal((await read()).agents.length, 3);
});

for (const distanceFromSite of [0, 2]) {
  test(`an ordinary settler takes precedence ${distanceFromSite} hexes from a prepared site`, async () => {
    await moreLand();
    await putPrepared('beacon.md', preparedFile());
    open();
    const state = await game.state(), [beacon] = state.finds, settler = state.units.find(u => u.type === 'settler');
    const on = disk(beacon.q, beacon.r, distanceFromSite).map(([q, r]) => world.tiles.get(key(q, r)))
      .find(h => h && distance(h, beacon) === distanceFromSite && habitable(h) &&
        state.explored.includes(key(h.q, h.r)) && findPath(world, settler, h));
    assert.ok(on, 'an explored reachable site');
    const { townId } = await found({ on, name: 'The Player’s Town' });
    const moved = (await game.state()).finds.find(f => f.id === beacon.id);
    assert.ok(moved && (moved.prepared.blocked || distance(moved, on) >= 4), 'the prepared find moved or no longer claims a site');
    await game.settled();
    await game.act('unit/skip', { id: settler.id });
    const settled = (await game.state()).towns.find(t => t.id === townId);
    assert.deepEqual([settled.q, settled.r, settled.notes], [on.q, on.r, null]);
  });
}

test('a displaced prepared find waits without a site when the settler takes the only explored site', async () => {
  await putPrepared('beacon.md', preparedFile());
  open();
  const [site] = (await game.state()).finds;
  await game.settled();
  const file = join(root, 'home/world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  const { q, r } = oldName(site.q, site.r);
  saved.explored = [`${q},${r}`];
  if (saved.beyond) delete saved.beyond.explored;
  await writeFile(file, JSON.stringify(saved));
  open();
  const [before] = (await game.state()).finds;
  assert.equal(before.prepared.blocked, undefined);
  const hold = join(bin, 'hold workspace');
  await writeFile(hold, '');
  try {
    await found({ on: before });
    const onDisk = JSON.parse(await readFile(file, 'utf8'));
    const [waiting] = [...onDisk.finds, ...(onDisk.beyond?.finds ?? [])];
    assert.equal(waiting.id, site.id);
    assert.equal(waiting.prepared.blocked, true);
    assert.equal(waiting.founding, undefined);
  } finally {
    await rm(hold);
  }
  await game.settled();
});

test('spaces in a prepared name are normalized before checking for collisions', async () => {
  await town('Beacon Point');
  await moreLand();
  await putPrepared('beacon.md', preparedFile({ name: 'Beacon   Point', governor: 'Marie  Lu' }));
  open();
  const [site] = (await game.state()).finds;
  assert.equal(site.name, 'Beacon Point');
  assert.equal(site.prepared.governor, 'Marie Lu');
  assert.match((await game.act('found', { findId: site.id })).reason, /already have a town called Beacon Point/);
});

test('prepared founding resumes after a process dies before starting and adopts a governor whose start was not confirmed', async () => {
  await putPrepared('beacon.md', preparedFile());
  open();
  const [{ id }] = (await game.state()).finds;
  await game.settled();
  game.close();
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { fastCommands } from './patience.mjs';
    const { createGame } = await import('./game.mjs');
    fastCommands.set('paseo', args => {
      if (args[0] === 'workspace' && args[1] === 'create') process.kill(process.pid, 'SIGKILL');
    });
    const [root, findId] = process.argv.slice(1);
    const game = createGame({ home: root + '/home', projects: root + '/projects', checkout: root + '/checkout' });
    await game.act('found', { findId });
    await game.settled();
  `, root, id], { cwd: import.meta.dirname, stdio: 'inherit' });
  assert.deepEqual(await once(child, 'exit'), [null, 'SIGKILL']);
  const saved = JSON.parse(await readFile(join(root, 'home/world.json'), 'utf8'));
  assert.deepEqual([...saved.towns, ...(saved.beyond?.towns ?? [])], []);
  const reserved = [...saved.finds, ...(saved.beyond?.finds ?? [])].find(f => f.id === id).founding;
  assert.deepEqual(reserved.opening, { attempt: 1 });
  assert.equal(reserved.notes, id);
  assert.equal((await calls('run')).length, 0);
  await paseo(p => { p.mute = ['run', 'after']; p.hideLaunch = true; });
  open();
  await game.state(); // resumes the saved town
  await game.settled();
  assert.equal((await read()).agents.length, 1);
  const waiting = (await game.state()).finds.find(f => f.id === id).founding;
  assert.match(waiting.error, /did not confirm/);
  assert.equal(waiting.retry, false);
  await paseo(p => { delete p.away; });
  open();
  const state = await game.state(), [town] = state.towns;
  assert.equal(town.id, reserved.id);
  assert.equal(town.governor.id, (await read()).agents[0].id);
  assert.equal(town.opening, undefined);
  assert.deepEqual(state.finds, []);
  assert.equal((await calls('run')).length, 1);
  assert.match((await read()).agents[0].prompt, /node civ\.mjs help/);
  await tell('send', { agentId: town.governor.id, prompt: 'Check the library.' });
  assert.deepEqual(await said(town.governor.id), ['Check the library.']);
});

test('a refused prepared foundation survives restart on the find and can be retried or edited, not handed over', async () => {
  await moreLand();
  await putPrepared('beacon.md', preparedFile());
  await putPrepared('second.md', preparedFile({ name: 'Belle Point', governor: 'Rosa' }));
  open();
  const [beacon, belle] = (await game.state()).finds;
  await paseo(p => { p.refuse = 'run'; });
  const { townId } = await tell('found', { findId: beacon.id });
  const { townId: other } = await tell('found', { findId: belle.id });
  open();
  const state = await game.state(), [first, second] = state.finds.map(f => f.founding);
  assert.deepEqual(state.towns, []);
  assert.ok(first.retry && second.retry);
  assert.match(first.error, /could not start/);
  assert.equal(first.draft.governor.name, 'Eloise');
  await assert.rejects(game.act('governor/replace', { townId, agentId: null, name: 'Other', model: state.models[1].id }), { status: 404 });
  await assert.rejects(game.act('find/discard', { id: beacon.id }), { status: 409 });

  await paseo(p => { delete p.refuse; });
  const changed = await tell('found', { findId: beacon.id, change: true, attempt: first.attempt,
    name: 'Beacon Reach', charter: 'Watch the SDK.', regions: beacon.regions, governorName: 'Marta', model: state.models[1].id });
  assert.equal(changed.townId, townId);
  const [edited] = (await game.state()).towns;
  assert.deepEqual([edited.name, edited.governor.name, edited.model], ['Beacon Reach', 'Marta', state.models[1].id]);
  const agents = await read();
  assert.equal(agents.workspaces[0].archived, true);
  assert.equal(agents.agents.length, 1);

  await tell('town/start', { townId: other, attempt: second.attempt });
  await assert.rejects(game.act('town/start', { townId: other, attempt: second.attempt }), { status: 409 });
  assert.equal((await game.state()).towns.find(t => t.id === other).governor.name, 'Rosa');
  assert.equal((await calls('run')).length, 4);
});

test('calling off a lost prepared start archives its unclaimed governor instead of leaving it live', async () => {
  await putPrepared('beacon.md', preparedFile());
  open();
  const [site] = (await game.state()).finds;
  await paseo(p => { p.mute = ['run', 'after']; p.hideLaunch = true; });
  const { townId } = await tell('found', { findId: site.id });
  assert.equal((await read()).agents.length, 1, 'Paseo created a governor but the app could not look it up');
  await paseo(p => { delete p.away; });
  await tell('abandon', { townId }); // no intervening state request to adopt the governor
  assert.equal((await read()).agents[0].archivedAt != null, true);
  assert.equal((await read()).workspaces[0].archived, true);
  open();
  assert.deepEqual((await game.state()).finds, []);
  assert.equal((await calls('run')).length, 1);
});

for (const prepared of [true, false]) test(`a late governor of a called-off ${prepared ? 'prepared town' : 'settler'} is archived after restart only in its own workspace`, async () => {
  const standing = await town('Standing');
  await moreLand();
  if (prepared) await putPrepared('beacon.md', preparedFile());
  else await game.act('train', { townId: standing.id, type: 'settler' });
  await paseo(p => { p.mute = ['run', 'before']; });
  open();
  const { townId } = prepared ? await tell('found', { findId: (await game.state()).finds[0].id }) : await found({ name: 'Wagon' });
  await game.settled();
  const { workspaces } = await read(), workspaceId = workspaces.at(-1).workspaceId;
  if (prepared) await tell('abandon', { townId }); // no governor registered yet
  else assert.ok(!(await game.state()).units.some(u => u.founding?.id === townId)); // the uncertain wagon start called itself off
  assert.ok(!(await read()).agents.some(a => a.labels['civ.town'] === townId));
  const [ours, foreign, handover] = [uuid(), uuid(), uuid()];
  await paseo((p, date) => {
    const row = { name: 'Late', provider: p.agents[0].provider,
      status: 'running', createdAt: date, updatedAt: date, workspaceId, labels: { 'civ.town': townId, 'civ.role': 'governor' } };
    p.agents.push({ ...row, id: ours }, { ...row, id: foreign, workspaceId: 'wks_foreign' },
      { ...row, id: handover, labels: { ...row.labels, 'civ.handover': 'earlier-handover' } });
  });
  open();
  assert.equal((await game.state()).towns[0].id, standing.id);
  await game.settled();
  const { agents } = await read();
  assert.deepEqual(agents.filter(a => a.archivedAt).map(a => a.id), [ours]);
});

test('opening a refused prepared error leaves it visible until the founding is settled', async () => {
  await putPrepared('beacon.md', preparedFile());
  open();
  const [site] = (await game.state()).finds;
  await paseo(p => { p.refuse = 'run'; });
  const { townId } = await tell('found', { findId: site.id });
  const call = (await game.state()).attention.find(a => a.type === 'error' && a.findId === site.id);
  await tell('ack', { id: call.id });
  open();
  const pending = await game.state();
  assert.ok(pending.attention.some(a => a.id === call.id));
  await paseo(p => { delete p.refuse; });
  await tell('town/start', { townId, attempt: pending.finds[0].founding.attempt });
  const settled = await game.state();
  assert.ok(settled.towns.some(t => t.id === townId));
  assert.ok(!settled.attention.some(a => a.id === call.id));
});

test('stale prepared edits conflict, but the same accepted edit survives lost replies and restart', async () => {
  await moreLand();
  await putPrepared('beacon.md', preparedFile());
  await putPrepared('other.md', preparedFile({ name: 'Harbor', governor: 'Ina' }));
  open();
  const [first, second] = (await game.state()).finds;
  const draft = { findId: first.id, change: true, name: 'Changed Beacon', charter: 'Watch changes', regions: first.regions, governorName: 'Irene' };
  const { townId } = await tell('found', { findId: first.id });
  await assert.rejects(game.act('found', draft), refusal(409, 'This town has already been founded. Your draft was kept.'));
  assert.equal((await game.state()).towns.find(t => t.id === townId).name, first.name);
  await paseo(p => { p.refuse = 'run'; });
  const { townId: retry } = await tell('found', { findId: second.id });
  const old = { ...draft, findId: second.id, attempt: 1 };
  await tell('town/start', { townId: retry, attempt: 1 });
  await assert.rejects(game.act('found', old), refusal(409, 'Another founding attempt has already started. Your draft was kept.'));
  const edit = { ...old, attempt: 2 };
  assert.equal((await tell('found', edit)).townId, retry); // pretend the answer was lost
  open();
  assert.equal((await tell('found', edit)).townId, retry);
  await assert.rejects(game.act('found', { ...edit, charter: 'Different edit' }), { status: 409 });
  assert.equal((await game.state()).finds[0].founding.attempt, 3);
  assert.equal((await calls('run')).length, 4);
  await paseo(p => { delete p.refuse; });
  await tell('town/start', { townId: retry, attempt: 3 });
  assert.equal((await game.act('found', edit)).townId, retry);
  assert.equal((await game.state()).towns.find(t => t.id === retry).charter, edit.charter);
});

test('only prepared towns that stand count toward the shared-accounts reminder', async () => {
  await moreLand();
  for (const [i, governor] of ['Eloise', 'Ina', 'Rosa', 'Marta'].entries())
    await putPrepared(`${i}.md`, preparedFile({ name: `Site ${i}`, governor }));
  open();
  const [refused, ...others] = (await game.state()).finds;
  await paseo(p => { p.refuse = 'run'; });
  const { townId } = await tell('found', { findId: refused.id });
  await tell('abandon', { townId });
  await paseo(p => { delete p.refuse; });
  for (const [i, f] of others.entries()) {
    const made = await tell('found', { findId: f.id });
    const t = (await game.state()).towns.find(t => t.id === made.townId);
    assert.ok(t);
    if (i < 2) {
      assert.equal(made.notice, undefined);
      assert.equal(t.foundingNotice, undefined);
    } else assert.match(t.foundingNotice, /third prepared town in a day/);
  }
});

test('a displaced prepared foundation owns no land even when it has a governor, and governor trouble links to the find', async () => {
  const standing = await town('Standing');
  await moreLand();
  await putPrepared('beacon.md', preparedFile());
  open();
  const [site] = (await game.state()).finds;
  await paseo(p => { p.mute = ['run', 'after']; p.hideLaunch = true; });
  const { townId } = await tell('found', { findId: site.id });
  const { agents } = await read(), governor = agents.find(a => a.labels['civ.town'] === townId);
  const file = join(root, 'home/world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  const [find] = [...saved.finds, ...(saved.beyond?.finds ?? [])];
  const nearby = buildable(world, [standing], standing).find(h => oldName(h.q, h.r) && distance(h, standing) > 1);
  assert.ok(nearby);
  Object.assign(find, oldName(nearby.q, nearby.r));
  Object.assign(find.founding, { q: nearby.q, r: nearby.r });
  saved.explored = [`${find.q},${find.r}`];
  if (saved.beyond) delete saved.beyond.explored;
  await writeFile(file, JSON.stringify(saved));
  await paseo(p => { delete p.away; });
  await change(governor.id, { status: 'error' });
  open();
  let state = await game.state();
  const [waiting] = state.finds;
  assert.ok(waiting.prepared.blocked && waiting.founding.ready);
  const call = state.attention.find(a => a.type === 'error' && a.agentId === governor.id);
  assert.equal(call?.findId, site.id);
  for (const [action, fields] of [
    ['governor/replace', { agentId: governor.id, name: 'Rosa', model: state.models[1].id }],
    ['governor/rename', { name: 'Rosa' }],
    ['town/rename', { name: 'Beacon Reach' }],
  ]) {
    const body = { townId, ...fields }, travelling = { status: 404, message: 'The wagon is still on its way' };
    await assert.rejects(game.act(action, body), travelling);
    await assert.rejects(game.hands({ action, body, by: standing.governor.id, order: 'Make this change to Beacon Point.' }), travelling);
  }
  await worker(standing.governor.id, 'Build a library', { labels: { 'civ.tile': `${find.q},${find.r}`, 'civ.kind': 'library' } });
  state = await game.state();
  assert.ok(state.towns[0].improvements.some(i => i.q === nearby.q && i.r === nearby.r && i.kind === 'library'));
});

test('a slow prepared launch interrupted by server death is looked up, never sent a second time', async () => {
  await putPrepared('beacon.md', preparedFile());
  open();
  const [site] = (await game.state()).finds;
  await game.settled();
  game.close();
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { fastCommands } from './patience.mjs';
    const { createGame } = await import('./game.mjs');
    fastCommands.set('paseo', args => {
      if (args[0] === 'run') {
        console.log('governor launch is in flight');
        return new Promise(() => {});
      }
    });
    const [root, findId] = process.argv.slice(1);
    const game = createGame({ home: root + '/home', projects: root + '/projects', checkout: root + '/checkout' });
    await game.act('found', { findId });
    setInterval(() => {}, 60_000);
  `, root, site.id], { cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  try {
    await Promise.race([once(child.stdout, 'data'), exited.then(() => assert.fail('child exited before launch')), sleep(5000, undefined, { ref: false }).then(() => assert.fail('child did not reach launch'))]);
    const file = join(root, 'home/world.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved.towns.length, 0);
    const reservation = [...saved.finds, ...(saved.beyond?.finds ?? [])].find(f => f.id === site.id).founding;
    assert.equal(reservation.opening.sent, true);
    child.kill('SIGKILL');
    await exited;
    // The outstanding start on a world from before local commands had no notice in its charter.
    delete reservation.governor.knowsHands;
    await writeFile(file, JSON.stringify(saved) + '\n');
    open();
    const { towns, finds } = await game.state();
    assert.deepEqual(towns, []);
    assert.match(finds[0].founding.error, /will not send another start/);
    assert.equal(finds[0].founding.retry, false);
    assert.equal(finds[0].founding.starting, true, 'an unconfirmed launch still blocks an update');
    assert.equal((await calls('run')).length, 0);
    const id = uuid();
    await paseo((p, createdAt) => {
      p.agents.push({ id, name: reservation.governor.name, provider: reservation.model,
        status: 'running', createdAt, updatedAt: createdAt, workspaceId: reservation.workspaceId,
        labels: { 'civ.town': reservation.id, 'civ.role': 'governor' } });
      p.logs[id] = [];
    });
    assert.equal((await game.state()).towns[0].governor.id, id);
    assert.equal((await calls('run')).length, 0);
    await tell('send', { agentId: id, prompt: 'Check the library.' });
    await tell('send', { agentId: id, prompt: 'Thanks.' });
    const [first, second] = await said(id);
    assert.match(first, /node civ\.mjs help/);
    assert.equal(second, 'Thanks.');
  } finally {
    child.kill();
    await exited;
  }
});

test('a founding cut short by a restart adopts its governor, or is called off without one', async () => {
  const { townId, settler } = await found();
  await game.settled();
  const file = join(root, 'home/world.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  const id = saved.units[0].founding.governor.id;
  saved.units[0].founding.governor.id = null;
  await writeFile(file, JSON.stringify(saved));
  open();
  assert.equal((await game.state()).units[0].founding.id, townId);
  await game.act('unit/skip', { id: settler });
  assert.equal((await game.state()).towns[0].governor.id, id);

  await writeFile(file, JSON.stringify(saved));
  await paseo((p) => { p.agents = []; });
  open();
  assert.equal((await game.state()).units[0].founding, null);
  assert.equal((await read()).workspaces[0].archived, true);
});

test('a worker takes the tile it is labelled with, and its building outlives it', async () => {
  const t = await town('Keystone');
  const tile = buildable(world, [t], t)[4];
  const id = await worker(t.governor.id, 'Write the storage guide', { labels: { 'civ.tile': `${tile.q},${tile.r}`, 'civ.kind': 'library' } });
  await worker(uuid(), 'A stranger');
  let [{ workers, improvements, capacity }] = (await game.state()).towns;
  assert.deepEqual(workers.map((w) => [w.id, w.kind, key(w.q, w.r), w.status]), [[id, 'library', tile.key, 'working']]);
  assert.deepEqual([improvements.length, improvements[0].status, improvements[0].workerId], [1, 'building', id]);
  assert.equal(capacity.used, 1);

  await change(id, { status: 'idle' });
  [{ workers, improvements }] = (await game.state()).towns;
  assert.deepEqual([workers[0].status, improvements[0].status], ['idle', 'done']);
  await change(id, { status: 'running' });
  assert.equal((await game.state()).towns[0].improvements[0].status, 'building');
  await change(id, { archivedAt: new Date(clock).toISOString() });
  open();
  [{ workers, improvements, capacity }] = (await game.state()).towns;
  assert.deepEqual([workers, improvements[0].status, improvements[0].workerId, capacity.used], [[], 'done', null, 0]);
});

const LIMIT = '[System Error] 429 {"type":"error","error":{"type":"rate_limit_error"},"request_id":"req_1"} retry-after-ms=7200000 (stopReason=error, model=anthropic/claude-opus-5-6)';
/** Agents that all stop at their limit at the same moment. */
const limited = (...ids) => paseo((p, date) => ids.forEach((id) => {
  (p.logs[id] ||= []).push({ type: 'user_message', messageId: uuid(), text: 'Build it' }, reply('limit-' + uuid(), LIMIT));
  const a = p.agents.find((a) => a.id === id);
  if (a.ompFallback) a.provider = p.ompFallback;
  Object.assign(a, { status: 'error', updatedAt: date });
}));
const later = async (minutes) => { clock += minutes * 60_000; await game.state(); await game.settled(); return game.state(); };
const toldTo = async (id) => ((await read()).logs[id] ?? []).filter((i) => i.text?.startsWith('[Map] You stopped')).length;
let room;
const openWithAccounts = () => open({ accounts: async () => [{ pool: 'omp/anthropic', readAt: clock, open: room, freeAt: room ? null : clock + HOUR }] });

const opus = 'omp/anthropic/claude-opus-5-6', sol = 'omp/openai-codex/gpt-6.2-sol';
const astra = 'omp/openai-codex/gpt-6.2-astra', swe = 'omp/devin/swe-2';
const quota = (pool, open) => ({ pool: `omp/${pool}`, readAt: clock, open, freeAt: open ? null : clock + HOUR });
const swapped = async (id, move) => {
  await change(id, { provider: move.to, status: 'idle' });
  return 'changed';
};
const sentBetweenModels = async (id) => (await said(id)).filter((text) => /go on where you left off/.test(text));

test('Neon is offered with unknown quota, using a demand-only ten-minute refresh that survives a restart', async (test) => {
  const cmd = join(bin, 'omp');
  await writeFile(cmd, '#!/bin/sh\nprintf \'%s\\n\' \'{"reports":[]}\'\n', { mode: 0o700 });
  test.after(() => rm(cmd));
  const refreshes = async () => (await calls('usage --json --refresh')).length;
  const opts = { accounts: undefined };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [neon] });
  await later(2);
  assert.equal(await refreshes(), 0, 'a listed backup does not refresh usage for a healthy governor');
  const reading = (when, windows) => [{ sourceId: 'antigravity', successfulAt: when,
    report: { status: 'available', windows: windows.map(([id, usedPct]) => ({ id, usedPct })) } }];
  await paseo(p => { p.usage = reading(new Date(clock - 4 * 24 * HOUR).toISOString(), [['gemini-5h', 10], ['gemini-weekly', 10]]); });
  await limited(id);
  await later(2);
  let current = await untilGame(async () => {
    const town = await aTown();
    return town.modelOffer && town;
  });
  assert.deepEqual([current.modelOffer, current.modelOfferUnknown, await refreshes()], [neon, true, 1]);
  assert.match((await game.state()).attention.find(a => a.modelOffer === neon).detail, /could not check its quota/);
  open(opts);
  await later(6);
  assert.equal(await refreshes(), 1);
  await paseo((p, at) => { p.refreshedUsage = reading(at, [['3p-5h', 100], ['3p-weekly', 100], ['gemini-5h', 10], ['gemini-weekly', 10]]); });
  await later(4);
  current = await aTown();
  assert.deepEqual([current.modelOffer, current.modelOfferUnknown, await refreshes()], [neon, false, 2]);
  await game.act('cancel', { agentId: id });
  assert.equal((await game.state()).attention.some(a => a.modelOffer === neon), false);
  assert.equal(await refreshes(), 2);
});

test('a governor can be offered its Neon primary again without a fresh reading', async () => {
  const { settler } = await found({ model: neon, backupModels: [swe] });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const t = await aTown();
  await change(t.governor.id, { status: 'error' });
  await aTown();
  await paseo(p => { p.autoHandover = true; });
  await replacement(t, { temporary: true, model: swe });
  const call = await untilGame(async () => (await game.state()).attention.find(a => a.modelOffer === neon));
  assert.equal(call.title, 'Try Gemini 4 Neon for Keystone?');
  const current = await aTown();
  assert.deepEqual([current.governor.model, current.modelOfferUnknown], [swe, true]);
});

test('a healthy higher-priority OMP backup does not offer a lower Neon backup', async () => {
  const opts = {
    accounts: async () => [quota('anthropic', false), quota('devin', true), { pool: 'antigravity', readAt: clock, open: true }],
    changeModel: swapped,
  };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [swe, neon] });
  await limited(id);
  await untilGame(async () => (await aTown()).governor.model === swe && await toldTo(id) === 1);
  await say(id, reply('healthy', 'I finished on the first backup.'));
  let state = await later(2);
  assert.equal(state.towns[0].governor.model, swe);
  assert.equal(state.attention.some(a => a.modelOffer === neon), false);
  open(opts);
  state = await later(2);
  assert.equal(state.attention.some(a => a.modelOffer === neon), false);
});

test('removing the running backup lets its governor try the next listed one, not an earlier entry', async () => {
  let openBackup = false;
  const moves = [];
  const opts = { accounts: async () => [quota('anthropic', false), quota('openai-codex', openBackup)],
    changeModel: (id, move) => { moves.push(move.to); return swapped(id, move); } };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [astra, swe, sol] });
  await change(id, { provider: swe });
  await aTown();
  await game.act('governor/backups', { townId: t.id, backupModels: [astra, sol] });
  openBackup = true;
  open(opts);
  await untilGame(async () => (await aTown()).governor.model === sol);
  const current = await aTown();
  assert.deepEqual([current.governor.id, current.backupModels, moves], [id, [astra, sol], [sol]]);
});

test('the first cross-provider backup stays offered after the governor takes a later OMP choice', async () => {
  const moves = [];
  open({
    accounts: async () => [quota('anthropic', false), { pool: 'antigravity', readAt: clock, open: true }, quota('openai-codex', true)],
    changeModel: async (id, move) => { moves.push(move.to); return swapped(id, move); },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [neon, sol] });
  await limited(id);
  await untilGame(async () => (await aTown()).governor.model === sol && await toldTo(id) === 1);
  const state = await untilGame(async () => {
    const s = await game.state();
    return s.attention.some(a => a.modelOffer === neon) && s;
  });
  assert.equal(state.towns[0].modelOffer, neon);
  assert.match(state.attention.find(a => a.modelOffer === neon).title, /Gemini 4 Neon/);
  assert.deepEqual(moves, [sol]);
});

test('the live model can be removed and a bare provider is out of policy, without stranding either governor', async () => {
  const moves = [];
  const opts = { accounts: async () => [quota('anthropic', true)], changeModel: async (id, move) => {
    moves.push([move.from, move.to]);
    return swapped(id, move);
  } };
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await change(id, { provider: sol });
  assert.equal((await aTown()).governor.outsideModelPolicy, false);
  await game.act('governor/backups', { townId: t.id, backupModels: [] });
  assert.equal((await aTown()).governor.outsideModelPolicy, true);
  open(opts);
  await untilGame(async () => (await aTown()).governor.model === opus);
  await change(id, { provider: 'omp', status: 'running' });
  assert.equal((await aTown()).governor.outsideModelPolicy, true);
  await assert.rejects(game.act('order', { townId: t.id, prompt: 'No unlisted model gets this' }), { status: 409 });
  assert.deepEqual(moves, [[sol, opus]]);
  await say(id, reply('quiet', 'I have finished.'));
  await later(2);
  await untilGame(async () => (await aTown()).governor.model === opus);
  assert.deepEqual(moves, [[sol, opus], ['omp', opus]]);
  assert.equal((await aTown()).governor.id, id);
});

test('missing, null and non-list backups read as an empty policy after restart', async () => {
  const t = await town(), file = join(root, 'home/world.json');
  for (const backupModels of [undefined, null, neon, ["", null, 2, {}, "omp/retired/model", sol]]) {
    game.close();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    saved.towns[0].backupModels = backupModels;
    await writeFile(file, JSON.stringify(saved) + '\n');
    open();
    assert.deepEqual((await aTown()).backupModels, Array.isArray(backupModels) ? [sol] : []);
    await assert.rejects(replacement(t, { temporary: true, model: neon, backupModels: [neon] }), { status: 409 });
  }
  assert.equal(await incoming(), undefined);
});

test('a player may switch to a listed model in place without measured quota, but never expand the temporary list', async () => {
  const moves = [];
  open({ changeModel: async (id, move) => { moves.push(move.to); return swapped(id, move); } });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol, neon] });
  await assert.rejects(replacement(t, { temporary: true, model: swe, backupModels: [swe] }), { status: 409 });
  await replacement(t, { temporary: true, model: sol, backupModels: [swe] });
  const current = await untilGame(async () => {
    const state = await aTown();
    return state.governor.model === sol && !state.modelMovingTo && state;
  });
  assert.deepEqual([current.governor.id, current.model, current.backupModels, moves], [id, opus, [sol, neon], [sol]]);
  assert.equal(await incoming(), undefined);
});

test('does not send go on to a governor on an unlisted model even when that pool has room', async () => {
  open({ accounts: async () => [quota('openai-codex', true), { pool: 'omp', readAt: clock, open: true }] });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [] });
  for (const provider of ['omp', sol]) {
    await change(id, { provider });
    await limited(id);
    assert.equal((await later(6)).towns[0].governor.outsideModelPolicy, true);
    assert.equal(await toldTo(id), 0);
    await say(id, reply('done-' + provider, 'Finished outside the map.'));
    await aTown();
  }
  assert.deepEqual(await calls('send'), []);
});

test('a recovered current pool wins over any backup, and the last backup can return to primary at a stop', async () => {
  let primaryOpen = true, backupOpen = true;
  const moves = [];
  open({
    accounts: async () => [quota('anthropic', primaryOpen), quota('openai-codex', backupOpen)],
    changeModel: async (id, move) => { moves.push(move.to); return swapped(id, move); },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  await later(6);
  assert.equal(await toldTo(id), 1);
  assert.deepEqual(moves, [], 'resume on the recovered primary instead of moving');

  await say(id, reply('finished', 'Completed the first order.'));
  await aTown();
  primaryOpen = false;
  await later(2);
  clock += 60_000;
  await limited(id);
  await untilGame(async () => (await aTown()).governor.model === sol && await toldTo(id) === 2);
  await say(id, reply('backup-finished', 'Completed the second order.'));
  await aTown();
  backupOpen = false;
  primaryOpen = true;
  clock += 2 * 60_000;
  await limited(id);
  await untilGame(async () => (await aTown()).governor.model === opus && await toldTo(id) === 3);
  assert.deepEqual(moves, [sol, opus]);
  assert.equal((await aTown()).governor.id, id);
});

test('uses the first eligible OMP backup once, keeps workers, and returns to a quiet primary on the same ID', async () => {
  let primaryOpen = false;
  const moves = [];
  open({
    accounts: async () => [quota('anthropic', primaryOpen), quota('openai-codex', true), quota('devin', true)],
    changeModel: async (id, move) => { moves.push([id, move.to]); return swapped(id, move); },
  });
  const t = await town(), id = t.governor.id, carpenter = await worker(id, 'Carve the gate');
  await game.act('governor/backups', { townId: t.id, backupModels: [neon, sol, swe] });
  await limited(id);
  const backup = await untilGame(async () => {
    const current = await aTown();
    return current.governor.model === sol && !current.modelMovingTo && current;
  });
  assert.equal(backup.governor.id, id);
  assert.match(backup.governor.modelReason, /Opus 5\.6 hit its usage limit/);
  assert.deepEqual(backup.backupModels, [neon, sol, swe]);
  assert.deepEqual(backup.workers.map(w => w.id), [carpenter]);
  await game.settled();
  assert.match((await sentBetweenModels(id)).join(), /changed to a backup with room/);

  primaryOpen = true;
  await later(31);
  assert.deepEqual(moves, [[id, sol]], 'the governor is still working; do not return on top of it');
  await say(carpenter, reply('worker-result', 'The gate is ready.'));
  await say(id, notice('Carve the gate', carpenter), reply('governor-result', 'I have the gate.'));
  await untilGame(async () => {
    const current = await aTown();
    return current.governor.model === opus && !current.modelMovingTo;
  });
  const returned = await aTown();
  assert.deepEqual(moves, [[id, sol], [id, opus]]);
  assert.equal(returned.governor.id, id);
  assert.equal(returned.governor.modelReason, null);
  assert.equal(returned.workers[0].id, carpenter);
  assert.equal((await read()).agents.find((a) => a.id === carpenter).labels['paseo.parent-agent-id'], id);
  assert.equal((await sentBetweenModels(id)).length, 1);
  assert.equal((await calls('run')).length, 1);
  assert.deepEqual(await calls('archive'), []);
});

test('a lost switch reply survives restart and the waiting order goes on instead of a separate continuation', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let requests = 0;
  const opts = {
    accounts: async () => [quota('anthropic', false), quota('openai-codex', true)],
    changeModel: async (id, move) => {
      requests++;
      started.resolve();
      await release.promise;
      await swapped(id, move);
      return 'unknown';
    },
  };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  clock += 6 * 60_000;
  await game.state();
  await started.promise;
  const previous = game;
  try {
    assert.equal((await aTown()).modelMovingTo, sol);
    await game.act('order', { townId: t.id, prompt: 'Then open the gate' });
    assert.equal((await sentBetweenModels(id)).length, 0);
    assert.deepEqual(await calls('send'), []);
    open(opts);
  } finally { release.resolve(); }
  await previous.settled();
  await untilGame(async () => {
    await game.state();
    return (await said(id)).some((text) => text.startsWith('Then open the gate'));
  });
  const mail = await said(id);
  assert.equal(requests, 1);
  assert.equal((await sentBetweenModels(id)).length, 0);
  assert.equal(mail.filter((text) => text.startsWith('Then open the gate')).length, 1);
  assert.deepEqual([(await aTown()).governor.id, (await aTown()).governor.model], [id, sol]);
});

test('an expired OpenKey session during a governor switch keeps the next order waiting until sign-in', async (test) => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  open({
    accounts: async () => [quota('anthropic', false), quota('openai-codex', true)],
    changeModel: async (id, move) => {
      started.resolve();
      await release.promise;
      return swapped(id, move);
    },
  });
  const townView = await town(), id = townView.governor.id;
  await game.act('governor/backups', { townId: townView.id, backupModels: [sol] });

  const wallet = new SigningKey('0x' + '1'.padStart(64, '0')); // test key with no access outside this fixture
  const address = '0x7E5F455209' + '1A69125d5DfCb7b8C2659029395Bdf';
  const worldHome = join(root, 'home'), ledger = openAccess(worldHome);
  try { ledger.reset(address.toLowerCase()); } finally { ledger.close(); }
  let wall = clock, elapsed = 0, cookie;
  const access = createAccess(worldHome, { now: () => wall, elapsed: () => elapsed });
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  test.after(() => { server.close(); access.close(); });
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const handle = createHandler({ game, port, access });
  const post = async (path, body, session = cookie) => {
    const response = await fetch(origin + path, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', ...(session && { cookie: session }) },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data), { status: response.status });
    return { data, cookie: response.headers.getSetCookie()[0]?.split(';', 1)[0] };
  };
  async function signIn() {
    const proof = await post('/auth/challenge', { address }, '');
    const { message, nonce } = proof.data;
    const verified = await post('/auth/verify', { nonce, signature: wallet.sign(hashMessage(message)).serialized }, proof.cookie);
    cookie = verified.cookie;
  }
  await signIn();
  const storage = new Map(), statuses = [];
  const outbox = createOutbox({
    keep: {
      keys: prefix => [...storage.keys()].filter(k => k.startsWith(prefix)), get: key => storage.get(key),
      set: (key, value) => storage.set(key, value), remove: key => storage.delete(key),
    },
    post: async (path, body) => {
      try { return (await post('/api/' + path, body)).data; }
      catch (error) { statuses.push(error.status); throw error; }
    },
    changed() {}, late() {}, now: () => clock,
  });
  const order = prompt => outbox.write('order', { townId: townView.id, prompt }, { to: id, town: townView.id, name: townView.governor.name });

  await limited(id);
  await game.state();
  await started.promise;
  try {
    order('Build the west gate');
    await until(() => !outbox.waiting());
    wall += 31 * 24 * HOUR;
    elapsed += 31 * 24 * HOUR;
    const pending = order('Then open the west gate');
    await until(() => outbox.all()[0]?.trouble);
    assert.deepEqual(statuses, [401]);
    assert.deepEqual(outbox.all().map(m => [m.id, m.state, m.body.prompt]), [[pending.id, 'waiting', 'Then open the west gate']]);
    assert.deepEqual((await game.state()).messages.map(m => m.body.prompt), ['Build the west gate']);
    await signIn();
    await outbox.pump();
    await until(() => !outbox.waiting());
    assert.deepEqual(await calls('send'), []);
  } finally { release.resolve(); }
  await untilGame(async () => {
    await game.state();
    return (await said(id)).some(words => words.startsWith('Then open the west gate'));
  });
  assert.deepEqual((await said(id)).slice(1).map(words => words.split('\n')[0]), ['Build the west gate', 'Then open the west gate']);
  assert.equal((await aTown()).governor.model, sol);
});

test('a closed governor waits when both pools are full and switches and resumes once across restarts', async () => {
  let moves = 0, backupOpen = false;
  const opts = {
    accounts: async () => [
      { ...quota('anthropic', false), full: true, freeAt: null },
      { ...quota('openai-codex', backupOpen), full: !backupOpen, freeAt: null },
    ],
    changeModel: async (id, move) => { moves++; await swapped(id, move); return 'unknown'; },
  };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  await change(id, { status: 'closed' }); // unloaded before the app can observe the error
  open(opts);
  let state = await later(6);
  assert.deepEqual([state.towns[0].governor.status, state.towns[0].governor.continues, moves, await toldTo(id)],
    ['held', null, 0, 0]);
  assert.deepEqual(state.attention.filter(a => a.agentId === id), [], 'the accounts may just not have been read yet');
  state = await later(6);
  assert.deepEqual(state.attention.filter(a => a.agentId === id).map(a => [a.title, a.goesOn]), [['No listed model has room for Keystone', null]]);
  const worldFile = join(root, 'home/world.json');
  const stop = JSON.parse(await readFile(worldFile, 'utf8')).towns[0].governor.limit;
  assert.equal(stop.place.nth, 1);
  backupOpen = true;
  clock += 2 * 60_000;
  await game.state();
  await game.settled(); // Paseo switched but the app has not seen the result yet
  open(opts);
  await paseo((p) => { p.away = 'send'; });
  await game.state();
  await game.settled(); // switch confirmed and persisted, first continuation attempt refused by the transport
  state = await game.state();
  assert.equal(state.towns[0].governor.model, sol);
  assert.equal(state.attention.some(a => a.title.startsWith('No listed model has room')), false);
  assert.equal(await toldTo(id), 0);
  assert.deepEqual(await onDisk(), []);
  open(opts);
  await paseo((p) => { delete p.away; });
  const release = await holdBack('receipt');
  const previous = game;
  try {
    clock += 2 * 60_000;
    await game.state();
    await watch(async () => (await onDisk()).some(m => m.state === 'checking'));
    assert.equal(await toldTo(id), 1); // Paseo has it, but the map hasn't confirmed delivery
    assert.match((await read()).logs[id].at(-1).text, new RegExp(`\\[Map\\] Message ${stop.id}\\.$`));
    const saved = JSON.parse(await readFile(worldFile, 'utf8')).towns[0].governor.limit;
    assert.deepEqual([saved.id, saved.place, saved.sentAt], [stop.id, stop.place, null]);
    open(opts);
  } finally { await release(); }
  await previous.settled();
  await watch(async () => (await toldTo(id)) === 1 && !(await onDisk()).length);
  open(opts); // it was delivered; the same stop is not sent again
  await later(6);
  assert.equal(moves, 1);
  assert.equal(await toldTo(id), 1);
  assert.equal((await aTown()).governor.id, id);
});

test('an unreadable closed governor cannot switch models until its stop can be checked', async () => {
  let backupOpen = false, moves = 0;
  open({
    accounts: async () => [quota('anthropic', false), quota('openai-codex', backupOpen)],
    changeModel: async (id, move) => { moves++; return swapped(id, move); },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  assert.equal((await aTown()).governor.status, 'held');
  await paseo((p, date) => {
    p.fail = 'logs ' + id;
    Object.assign(p.agents.find((a) => a.id === id), { status: 'closed', updatedAt: date });
  });
  backupOpen = true;
  const { governor } = (await later(6)).towns[0];
  assert.deepEqual([governor.status, governor.model, moves, await toldTo(id)], ['held', opus, 0, 0]);
  await paseo(p => { delete p.fail; });
  await untilGame(async () => (await aTown()).governor.model === sol && await toldTo(id) === 1);
  assert.equal(moves, 1);
});

test('when the original pool already owns the continuation, a later backup does not take the same stop', async () => {
  let backupOpen = false, moves = 0;
  open({
    accounts: async () => [quota('anthropic', true), quota('openai-codex', backupOpen)],
    changeModel: async () => { moves++; return 'changed'; },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  const release = await holdBack('send');
  try {
    clock += 6 * 60_000;
    await game.state();
    await watch(async () => (await onDisk()).some(m => m.state === 'sending'));
    backupOpen = true;
    clock += 2 * 60_000;
    await game.state();
    assert.equal(moves, 0);
  } finally { await release(); }
  await game.settled();
  await later(6);
  assert.deepEqual([moves, await toldTo(id), (await aTown()).governor.model], [0, 1, opus]);
});

test('Keep paused during an in-place switch stops the continuation, also after restart', async () => {
  let moves = 0;
  const start = Promise.withResolvers(), release = Promise.withResolvers();
  const opts = {
    accounts: async () => [quota('anthropic', false), quota('openai-codex', true)],
    changeModel: async (id, move) => {
      moves++;
      start.resolve();
      await release.promise;
      return swapped(id, move);
    },
  };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  await game.state();
  await start.promise;
  try {
    await game.act('cancel', { agentId: id, pause: true });
  } finally { release.resolve(); }
  await game.settled();
  open(opts);
  await later(6);
  assert.deepEqual([(await aTown()).governor.model, (await aTown()).governor.status], [sol, 'paused']);
  assert.equal(moves, 1);
  assert.equal(await toldTo(id), 0);
  assert.deepEqual(await calls('stop'), []);
});

test('a paused closed governor stays on its model when a listed backup gains room after restart', async () => {
  let backupOpen = false, moves = 0;
  const opts = {
    accounts: async () => [quota('anthropic', false), quota('openai-codex', backupOpen)],
    changeModel: async () => { moves++; return 'changed'; },
  };
  open(opts);
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  await change(id, { status: 'closed' });
  assert.equal((await aTown()).governor.status, 'held');
  await game.act('cancel', { agentId: id });
  backupOpen = true;
  open(opts);
  const { governor } = (await later(6)).towns[0];
  assert.deepEqual([governor.status, governor.model, moves, await toldTo(id)], ['paused', opus, 0, 0]);
});

test('a backup governor stays put near quota and only returns to primary with room between turns', async () => {
  let primaryOpen = false, primaryNear = true;
  const moves = [];
  const opts = {
    accounts: async () => [{ ...quota('openai-codex', primaryOpen), near: primaryNear }, { ...quota('devin', true), near: true }],
    changeModel: async (id, move) => { moves.push(move.to); return swapped(id, move); },
  };
  open(opts);
  const { settler } = await found({ model: sol, backupModels: [swe] });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const id = (await aTown()).governor.id;
  await limited(id);
  await untilGame(async () => { await aTown(); return await toldTo(id) === 1; });

  primaryOpen = true;
  await say(id, reply('one-done', 'The first job is done.'));
  await later(2);
  assert.deepEqual(moves, [swe], 'fresh room near the primary limit is not enough to return');
  await limited(id);
  await later(6);
  assert.deepEqual(moves, [swe], 'another stop on the backup cannot cycle back through the list');

  primaryNear = false;
  clock += 30 * 60_000;
  await change(id, { status: 'running' });
  await later(2);
  assert.deepEqual(moves, [swe], 'do not change models in a running turn');
  await say(id, reply('two-done', 'The second job is done.'));
  open(opts);
  await untilGame(async () => {
    const current = await aTown();
    return current.governor.model === sol && !current.modelMovingTo;
  });
  assert.deepEqual(moves, [swe, sol]);
});

test('an unlisted Claude stays out even if the fake OMP machine fallback names it', async () => {
  let backupOpen = false;
  const moves = [];
  open({
    accounts: async () => [{ ...quota('openai-codex', false), full: true, freeAt: null },
      quota('devin', backupOpen), quota('anthropic', true)],
    changeModel: async (id, move) => { moves.push(move.to); return swapped(id, move); },
  });
  await paseo(p => { p.ompFallback = opus; });
  const { settler } = await found({ model: sol, backupModels: [swe], charter: 'Security review' });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const { id } = (await aTown()).governor;
  await limited(id);
  const stalled = (await later(6)).towns[0];
  assert.deepEqual([stalled.governor.model, stalled.governor.status, moves, await toldTo(id)], [sol, 'held', [], 0]);
  backupOpen = true;
  await later(2);
  await untilGame(async () => { await aTown(); return await toldTo(id) === 1; });
  assert.equal((await aTown()).governor.model, swe);
  assert.deepEqual(moves, [swe]);
});

test('waits with an empty list, a full backup, or a backup sharing the exhausted OMP pool', async () => {
  let originalFree = false;
  const moves = [];
  open({
    accounts: async () => [quota('openai-codex', originalFree), quota('devin', false), quota('anthropic', true)],
    changeModel: async (id, move) => { moves.push(move); return swapped(id, move); },
  });
  const { settler } = await found({ model: sol });
  await game.settled();
  await game.act('unit/skip', { id: settler }).catch(() => {});
  const t = await aTown(), id = t.governor.id;
  await limited(id);
  assert.equal((await later(6)).towns[0].governor.status, 'held');
  assert.deepEqual(moves, []);
  await game.act('governor/backups', { townId: t.id, backupModels: [astra, swe] });
  assert.equal((await later(2)).towns[0].governor.status, 'held');
  assert.deepEqual(moves, []);
  assert.equal(await toldTo(id), 0);
  originalFree = true;
  await later(2);
  assert.equal(await toldTo(id), 1);
  assert.deepEqual(moves, []);
  assert.equal((await aTown()).governor.model, sol);
});

test('a governor whose workers still run, and with a heartbeat, moves and goes on all the same, and keeps them', async () => {
  const moves = [];
  open({
    accounts: async () => [quota('anthropic', false), { ...quota('openai-codex', true), readAt: clock - 4 * 60_000 }], // read before it stopped
    changeModel: async (id, move) => { moves.push(move.to); return swapped(id, move); },
  });
  const t = await town(), id = t.governor.id, mason = await worker(id, 'Add retries');
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await change(id, { waitingOn: 3, backgroundWork: { runningCount: 1, heartbeatCount: 1 } });
  await aTown();
  await limited(id);
  await later(1);
  await later(1);
  const after = await later(1);
  assert.deepEqual([after.towns[0].governor.model, moves, await toldTo(id)], [sol, [sol], 1]);
  assert.deepEqual([after.towns[0].governor.id, after.towns[0].workers.map((w) => w.id)], [id, [mason]]);
  assert.deepEqual(after.attention.filter((i) => i.agentId), []);
  await later(30);
  assert.deepEqual([moves, await toldTo(id)], [[sol], 1]);
});

test('a switch that fails is tried again, on another backup if there is one, and in the end the player is told', async () => {
  const moves = [];
  open({
    accounts: async () => [quota('anthropic', false), quota('openai-codex', true), quota('devin', true)],
    changeModel: async (id, move) => { moves.push(move.to); return 'rejected'; },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol, swe] });
  await limited(id);
  let state = await later(1);
  assert.deepEqual(moves, [sol]);
  assert.deepEqual(state.attention.filter((i) => i.agentId), [], 'it is still being tried');
  for (let n = 0; n < 12; n++) state = await later(2);
  assert.deepEqual(moves, [sol, swe, sol]);
  const [call, ...others] = state.attention.filter((i) => i.agentId);
  assert.match(call.title, /could not switch to a backup model/);
  assert.deepEqual([others, state.towns[0].governor.status, await toldTo(id)], [[], 'held', 0]);
});

test('does not send on an uncertain move, and tries it again only once Paseo still reports the old model', async () => {
  let originalFree = false, attempts = 0;
  open({
    accounts: async () => [quota('anthropic', originalFree), quota('openai-codex', true)],
    changeModel: async () => { attempts++; return 'unknown'; },
  });
  const t = await town(), id = t.governor.id;
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await limited(id);
  await game.state();
  await game.settled();
  assert.equal((await aTown()).modelMovingTo, sol);
  assert.deepEqual(await calls('send'), []);
  await later(1);
  assert.deepEqual([(await aTown()).modelMovingTo, attempts], [sol, 1], 'it may still have happened');
  await later(1);
  assert.equal((await aTown()).modelMovingTo, null);
  assert.match((await aTown()).modelMoveError, /Paseo did not confirm.*tries again/);
  assert.equal((await aTown()).governor.model, opus);
  assert.equal(await toldTo(id), 0);
  originalFree = true;
  await later(5);
  assert.equal(await toldTo(id), 1);
  assert.equal(attempts, 1);
});

test('agents at their usage limit pause without calling the player, and go on by themselves, governor first', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), lead = t.governor.id, mason = await worker(lead, 'Add retries');
  await game.state();
  await limited(lead, mason);
  let s = await later(6);
  const [now] = s.towns;
  assert.deepEqual([now.governor.status, now.workers[0].status, now.improvements[0].status], ['held', 'held', 'building']);
  assert.ok(now.governor.continues > clock && now.workers[0].continues > clock);
  assert.doesNotMatch(now.governor.report ?? '', /System Error/);
  assert.equal(now.governor.unread, 0);
  assert.deepEqual(s.attention.filter((i) => i.townId === t.id), []);
  assert.deepEqual([await toldTo(lead), await toldTo(mason)], [0, 0]);

  room = true;
  await later(2);
  assert.deepEqual([await toldTo(lead), await toldTo(mason)], [1, 0]);
  openWithAccounts(); // a restart in between tells nobody twice
  await later(2);
  await later(2);
  assert.deepEqual([await toldTo(lead), await toldTo(mason)], [1, 1]);
  s = await game.state();
  assert.deepEqual([s.towns[0].governor.status, s.towns[0].workers[0].status], ['working', 'working']);
  assert.deepEqual([s.messages, used], [[], []], 'none of this is from the player, nor from a recording');
  await say(lead, reply('done-1', 'The retries are in.'));
  assert.equal((await game.state()).towns[0].governor.report, 'The retries are in.');
});

test('the player can keep an agent paused, and a paused agent they write to is not told to go on as well', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), lead = t.governor.id, [mason, smith] = [await worker(lead, 'Add retries'), await worker(lead, 'Fix login')];
  await game.state();
  await limited(mason, smith);
  await game.state();
  await game.act('cancel', { agentId: mason });
  await tell('send', { agentId: smith, prompt: 'Leave the tests' });
  room = true;
  for (let n = 0; n < 5; n++) await later(4);
  assert.deepEqual([await toldTo(mason), await toldTo(smith)], [0, 0]);
  assert.equal((await game.state()).towns[0].workers.find((w) => w.id === mason).status, 'paused');
  assert.deepEqual(await calls('stop'), []);
  assert.deepEqual((await game.state()).attention.filter((i) => i.agentId === mason), []);
});

const onDisk = async () => JSON.parse(await readFile(join(root, 'home', 'messages.json'), 'utf8').catch(() => '{"messages":[]}')).messages.filter((m) => m.body?.resumes);
/** Waits until something is true, and lets the map look at Paseo meanwhile. */
async function watch(check) {
  for (let n = 0; n < 500; n++) {
    if (await check()) return;
    await sleep(10);
    await game.state();
  }
  assert.fail('took too long: ' + check);
}
/** Paseo holds back the answer to one command until the returned function is called. */
async function holdBack(command) {
  const file = join(bin, 'hold ' + command);
  await writeFile(file, '');
  return () => rm(file, { force: true });
}

test('what cannot leave is not kept for later: neither this version nor the one before sends it then', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  await paseo((p) => { p.away = 'send'; });
  let s = await later(6);
  assert.deepEqual([s.messages, await onDisk(), s.towns[0].workers[0].status], [[], [], 'held']);
  assert.ok((await calls('send')).length);
  s = await later(11); // for a long time
  assert.deepEqual([s.towns[0].workers[0].status, await onDisk()], ['held', []]);
  await change(mason, { status: 'running' });
  await paseo((p) => { delete p.away; });
  s = await later(2);
  assert.equal(await toldTo(mason), 0);
  assert.deepEqual(s.attention.filter((i) => i.agentId === mason), []);
  await assert.rejects(game.act('send', { agentId: uuid(), prompt: 'Hi', resumes: 'x' }), refusal(404, 'That agent does not belong to you'));
});

test('an outage only delays going on', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  await paseo((p) => { p.offline = true; });
  for (let n = 0; n < 4; n++) await later(6);
  await paseo((p) => { delete p.offline; });
  await later(1);
  await later(1);
  assert.equal(await toldTo(mason), 1);
});

test('a conversation that cannot be read in the last look holds the message back', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  await paseo((p) => { p.fail = 'logs'; });
  await later(6);
  await later(2);
  assert.deepEqual(await calls('send --no-wait'), []);
  await paseo((p) => { delete p.fail; });
  await later(2);
  assert.equal(await toldTo(mason), 1);
});

test('who is told to stay while the message to go on is leaving is stopped again', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  const release = await holdBack('send');
  clock += 6 * 60_000;
  await game.state();
  await watch(async () => (await onDisk()).length);
  const [m] = await onDisk();
  assert.ok(m.at < clock - 24 * HOUR, 'a version that does not know it asks the player');
  await game.act('cancel', { agentId: mason });
  await release();
  await game.settled();
  assert.deepEqual([await toldTo(mason), (await calls('stop')).length], [1, 1]);
  for (let n = 0; n < 5; n++) await later(4);
  assert.equal(await toldTo(mason), 1);
  assert.deepEqual(await onDisk(), []);
});

test('a stop that Paseo does not take is tried again, also after a restart', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  const release = await holdBack('send');
  clock += 6 * 60_000;
  await game.state();
  await watch(async () => (await onDisk()).length);
  await game.act('cancel', { agentId: mason });
  await paseo((p) => { p.fail = 'stop ' + mason; });
  await release();
  await game.settled();
  openWithAccounts();
  await paseo((p) => { delete p.fail; });
  await later(1);
  await watch(async () => (await read()).agents.find((a) => a.id === mason).status === 'idle');
  const stops = (await calls('stop')).length;
  await later(1);
  await later(1);
  assert.equal((await calls('stop')).length, stops);
});

test('the player hears of an agent that keeps stopping, of one found long after it stopped, and of one that does not move', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), [often, old, deaf] = [await worker(t.governor.id, 'Add retries'), await worker(t.governor.id, 'Fix login'), await worker(t.governor.id, 'Write docs')];
  await game.state();
  await limited(often);
  await paseo((p) => {
    p.logs[old] = [{ type: 'user_message', messageId: 'go', text: 'Build it' }, reply('l', LIMIT)];
    Object.assign(p.agents.find((a) => a.id === old), { status: 'error', updatedAt: new Date(clock - 25 * HOUR).toISOString() });
  });
  const calling = async (id) => (await game.state()).attention.filter((i) => i.agentId === id).map((i) => i.title);
  assert.deepEqual(await calling(old), ['Fix login (Keystone) has stopped at its usage limit']);
  for (const [n, wait] of [6, 11, 21, 41, 81].entries()) {
    assert.deepEqual(await calling(often), []);
    await later(wait);
    assert.equal(await toldTo(often), n + 1);
    await say(often, reply('again-' + n, LIMIT));
    await change(often, { status: 'error' });
    await game.state();
  }
  assert.deepEqual(await calling(often), ['Add retries (Keystone) has stopped at its usage limit']);
  await later(10 * 60);
  assert.deepEqual([await toldTo(often), await toldTo(old)], [5, 0]);

  await limited(deaf);
  await game.state();
  await later(6);
  assert.equal(await toldTo(deaf), 1);
  await paseo((p) => { Object.assign(p.agents.find((a) => a.id === deaf), { status: 'error' }); p.logs[deaf].pop(); });
  await later(11);
  assert.deepEqual(await calling(deaf), ['Write docs (Keystone) has stopped at its usage limit']);
});

test('agents that Paseo unloaded at their limit go on too, and one closed with its work done stays closed', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), lead = t.governor.id, [mason, smith] = [await worker(lead, 'Add retries'), await worker(lead, 'Fix login')];
  await game.state();
  await limited(lead, mason);
  await say(smith, reply('s', 'Done.'));
  await paseo((p) => { for (const a of p.agents) if ([lead, mason, smith].includes(a.id)) a.status = 'closed'; });
  const s = await game.state();
  assert.deepEqual([s.towns[0].governor.status, s.towns[0].workers.map((w) => [w.id, w.status])], ['held', [[mason, 'held']]]);
  room = true;
  for (let n = 0; n < 4; n++) await later(3);
  assert.deepEqual([await toldTo(lead), await toldTo(mason), await toldTo(smith)], [1, 1, 0]);
});

test('the call after the last relapse is a new one, also when the player had put earlier ones away', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), lead = t.governor.id;
  await say(lead, reply('other', '[System Error] connection lost'));
  await change(lead, { status: 'error' });
  const calling = async () => (await game.state()).attention.filter((i) => i.agentId === lead && i.type === 'error');
  const [call] = await calling();
  await game.act('ack', { id: call.id });
  assert.deepEqual(await calling(), []);
  await limited(lead);
  await paseo((p) => { p.relapse = LIMIT; });
  for (const wait of [6, 11, 21, 41, 81]) await later(wait);
  await game.state();
  assert.equal(await toldTo(lead), 5);
  assert.match((await calling())[0]?.detail ?? '', /several times/);
});

test('a pause that cannot be saved is refused, and so it is not shown', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  await chmod(join(root, 'home'), 0o500);
  try {
    await assert.rejects(game.act('cancel', { agentId: mason }), { status: 507 });
  } finally {
    await chmod(join(root, 'home'), 0o700);
  }
  assert.equal((await game.state()).towns[0].workers[0].status, 'held');
  await game.act('cancel', { agentId: mason });
  assert.equal((await game.state()).towns[0].workers[0].status, 'paused');
});

test('when no account can have room, one call says so for everybody', async () => {
  let out = true;
  open({ accounts: async () => [{ pool: 'omp/anthropic', readAt: clock, disabled: out, full: false, open: !out, freeAt: null }] });
  const t = await town(), [a, b] = [await worker(t.governor.id, 'Add retries'), await worker(t.governor.id, 'Fix login')];
  await game.state();
  await limited(a, b);
  await later(6);
  let s = await later(54);
  const calls = s.attention.filter((i) => i.type === 'error');
  assert.deepEqual(calls.map((i) => i.title), ['No account has room for Opus 5.6']);
  assert.match(calls[0].detail, /^2 agents wait/);
  assert.deepEqual([s.towns[0].workers[0].status, s.towns[0].workers[0].continues, await toldTo(a)], ['held', null, 0]);
  out = false;
  for (let n = 0; n < 3; n++) s = await later(2);
  assert.deepEqual([await toldTo(a), await toldTo(b), s.attention.filter((i) => i.type === 'error')], [1, 1, []]);
});

test('"Keep paused" from an old screen stops nobody who is at work again, and says so', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries'), at = async () => (await game.state()).towns[0].workers[0].status;
  await game.state();
  await limited(mason);
  assert.equal(await at(), 'held');
  await change(mason, { status: 'running' });
  await assert.rejects(game.act('cancel', { agentId: mason, pause: true }), refusal(409, 'It is working again, so nothing was paused. To end what it is doing, press Stop.'));
  assert.equal(await at(), 'working');
  await assert.rejects(game.act('cancel', { agentId: mason, pause: true }), { status: 409 }, 'also when the map knows');
  await say(mason, reply('done', 'It is built.'));
  await assert.rejects(game.act('cancel', { agentId: mason, pause: true }), refusal(409, 'It no longer stands at its usage limit, so nothing was paused.'));
  assert.deepEqual(await calls('stop'), []);

  await limited(mason);
  assert.equal(await at(), 'held');
  await change(mason, { status: 'running' });
  await paseo((p) => { p.fail = 'ls'; });
  await assert.rejects(game.act('cancel', { agentId: mason, pause: true }), refusal(502, 'Paseo does not answer, so nothing was paused. Try again.'));
  await paseo((p) => { p.fail = null; });
  assert.deepEqual([await at(), await calls('stop')], ['working', []]);

  await limited(mason);
  await game.act('cancel', { agentId: mason, pause: true }); // the map has not even seen this stop
  assert.equal(await at(), 'paused');
  openWithAccounts();
  assert.equal(await at(), 'paused');
});

test('a pause ends with a new order and not with a notice, however much was done before and since', async () => {
  const steps = (n) => Array.from({ length: n }, () => ({ type: 'tool_call', callId: uuid(), name: 'bash', status: 'completed' }));
  const order = () => ({ type: 'user_message', messageId: uuid(), text: 'Continue' });
  const stop = () => reply(uuid(), '[System Error] Codex error event: The usage limit has been reached (code=usage_limit_reached)');
  room = false;
  openWithAccounts();
  const t = await town(), names = ['Add retries', 'Fix login', 'Write docs'], ids = [];
  for (const name of names) ids.push(await worker(t.governor.id, name));
  await game.state();
  const befores = [2100, 1998, 10], sinces = [[order(), ...steps(2100)], [notice('Add retries'), ...steps(2)], [order(), ...steps(5000)]];
  const status = async () => { const { workers } = (await game.state()).towns[0]; return ids.map((id) => workers.find((w) => w.id === id).status); };
  for (const [n, id] of ids.entries()) { await say(id, order(), ...steps(befores[n]), stop()); await change(id, { status: 'error' }); }
  assert.deepEqual(await status(), ['held', 'held', 'held']);
  for (const agentId of ids) await game.act('cancel', { agentId, pause: true });
  openWithAccounts();
  clock += HOUR;
  for (const [n, id] of ids.entries()) { await say(id, ...sinces[n], stop()); await change(id, { status: 'closed' }); }
  assert.deepEqual(await status(), ['held', 'paused', 'held']);
  room = true;
  for (let n = 0; n < 6; n++) await later(4);
  assert.deepEqual(await Promise.all(ids.map(toldTo)), [1, 0, 1]);
});

test('a worker at its limit that could not be read at first goes on too, also when somebody has opened it since', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await paseo((p) => { p.fail = 'logs ' + mason; });
  assert.equal((await game.state()).towns[0].improvements[0].status, 'failed', 'all that is known is an error');
  await change(mason, { status: 'idle' });
  assert.equal((await game.state()).towns[0].improvements[0].status, 'failed', 'and not done');
  await paseo((p) => { delete p.fail; });
  const s = await game.state();
  assert.deepEqual([s.towns[0].workers[0].status, s.towns[0].improvements[0].status], ['held', 'building']);
  room = true;
  for (let n = 0; n < 3; n++) await later(4);
  assert.equal(await toldTo(mason), 1);
});

test('an unloaded worker whose conversation cannot be read is not done, and after an hour the player is told', async () => {
  open();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await say(mason, reply('done', 'It is built.'));
  await paseo((p) => { p.agents.find((a) => a.id === mason).status = 'closed'; p.fail = 'logs ' + mason; });
  const seen = async () => { const s = await game.state(); return [s.towns[0].improvements[0].status, s.towns[0].capacity.used, s.attention.filter((i) => i.agentId === mason).map((i) => i.title)]; };
  assert.deepEqual(await seen(), ['building', 1, []]);
  open(); // also after a restart
  clock += 59 * 60_000;
  assert.deepEqual(await seen(), ['building', 1, []]);
  clock += 2 * 60_000;
  assert.deepEqual(await seen(), ['building', 1, ['Add retries (Keystone) cannot be looked at']]);
  await paseo((p) => { delete p.fail; });
  assert.deepEqual(await seen(), ['done', 0, []]);
});

test('a message to go on that the player discarded in an older version is never sent, and the others go on', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), [mason, smith] = [await worker(t.governor.id, 'Add retries'), await worker(t.governor.id, 'Fix login')];
  await game.state();
  await limited(mason);
  await game.state();
  await limited(smith);
  await game.state();
  await game.settled();
  game.close();
  const { agents } = JSON.parse(await readFile(join(root, 'home', 'world.json'), 'utf8'));
  // What a version that does not know such messages leaves of one that the player did not want sent.
  const receipt = { id: agents[mason].limit.id, path: 'send', to: mason, name: 'Add retries', town: t.id, state: 'dropped', at: clock };
  await writeFile(join(root, 'home', 'messages.json'), JSON.stringify({ version: 1, messages: [receipt], askBefore: 0, why: null, damaged: null }));
  openWithAccounts();
  room = true;
  for (let n = 0; n < 6; n++) await later(6);
  assert.deepEqual([await toldTo(mason), await toldTo(smith)], [0, 1]);
  await later(31 * 24 * 60);
  for (let n = 0; n < 3; n++) await later(6);
  assert.equal(await toldTo(mason), 0);
  assert.equal((await game.state()).towns[0].workers.find((w) => w.id === mason).status, 'paused');
});

test('a copy of the world stops nobody by itself either', async () => {
  room = true;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries');
  await game.state();
  await limited(mason);
  await game.state();
  const release = await holdBack('send');
  clock += 6 * 60_000;
  await game.state();
  await watch(async () => (await onDisk()).length);
  await game.act('cancel', { agentId: mason });
  await paseo((p) => { p.fail = 'stop ' + mason; });
  await release();
  await game.settled();
  const stops = (await calls('stop')).length;
  open({ continues: false });
  for (let n = 0; n < 3; n++) await later(2);
  assert.equal((await calls('stop')).length, stops);
});

test('a paused worker that is archived has not built anything, and its replacement goes on', async () => {
  room = false;
  openWithAccounts();
  const t = await town(), mason = await worker(t.governor.id, 'Add retries', { labels: { 'civ.kind': 'workshop' } });
  await game.state();
  await limited(mason);
  await game.state();
  await paseo((p, date) => { p.agents.find((a) => a.id === mason).archivedAt = date; });
  const smith = await worker(t.governor.id, 'Add retries again', { labels: { 'civ.kind': 'workshop' } });
  let s = await later(2);
  assert.deepEqual(s.towns[0].improvements.filter((i) => i.status === 'done'), []);
  await limited(smith);
  await game.state();
  room = true;
  await later(6);
  assert.deepEqual([await toldTo(mason), await toldTo(smith)], [0, 1]);
});

test('a copy of the world shows who has stopped without continuing or changing models', async () => {
  let moves = 0;
  open({
    continues: false, accounts: async () => [quota('anthropic', true), quota('openai-codex', true)],
    changeModel: async () => { moves++; return 'changed'; },
  });
  const t = await town(), id = t.governor.id, mason = await worker(id, 'Add retries');
  await game.act('governor/backups', { townId: t.id, backupModels: [sol] });
  await game.state();
  await limited(id, mason);
  for (let n = 0; n < 4; n++) await later(6);
  const { governor, workers: [w] } = await aTown();
  assert.deepEqual([w.status, w.limitStop, governor.model, governor.limitStop], ['error', true, opus, true]);
  assert.deepEqual([await toldTo(mason), await toldTo(id), moves], [0, 0, 0]);
});
test('failed work can resume, and a subagent of a worker belongs to the town', async () => {
  const t = await town('Keystone');
  const lead = await worker(t.governor.id, 'Implement batched reads');
  await game.state();
  await change(lead, { status: 'error' });
  assert.equal((await game.state()).towns[0].improvements[0].status, 'failed');
  await change(lead, { status: 'running' });
  await worker(lead, 'Review batched reads');
  const [{ workers, improvements }] = (await game.state()).towns;
  assert.deepEqual(improvements.map((i) => [i.kind, i.status]), [['workshop', 'building'], ['watchtower', 'building']]);
  assert.equal(workers.length, 2);
});

test('a worker that came and went while nobody watched still built something', async () => {
  const t = await town('Keystone');
  clock += HOUR;
  await worker(t.governor.id, 'Release 2.4', { status: 'closed', archivedAt: new Date(clock).toISOString() });
  const [{ workers, improvements }] = (await game.state()).towns;
  assert.deepEqual([workers.length, improvements[0].kind, improvements[0].status], [0, 'monument', 'done']);
});

test('an order plans a building that the matching worker takes over, and stale plans expire', async () => {
  const t = await town('Keystone');
  const [, , tile] = buildable(world, [t], t);
  await tell('order', { townId: t.id, prompt: 'Survey competing SDKs', q: tile.q, r: tile.r });
  const [send] = await said(t.governor.id);
  assert.match(send, new RegExp(`^Survey competing SDKs\\n\\n.*civ\\.tile="${tile.key}"`));
  let [plan] = (await game.state()).towns[0].improvements;
  assert.deepEqual([plan.status, plan.kind, key(plan.q, plan.r)], ['planned', 'observatory', tile.key]);

  await worker(t.governor.id, 'Survey of SDKs', { labels: { 'civ.kind': 'observatory' } });
  const [{ improvements, workers }] = (await game.state()).towns;
  assert.deepEqual(improvements.map((i) => [i.id, i.status, i.title]), [[plan.id, 'building', 'Survey of SDKs']]);
  assert.equal(key(workers[0].q, workers[0].r), tile.key);

  await tell('order', { townId: t.id, prompt: 'Bump everything', kind: 'farm' });
  assert.equal((await game.state()).towns[0].improvements[1].status, 'planned');
  clock += 2 * HOUR;
  assert.equal((await game.state()).towns[0].improvements.length, 1);
  await assert.rejects(game.act('order', { townId: t.id, prompt: 'Too far', q: t.q, r: t.r }), refusal(400, 'The town cannot build there'));
});

test('a page from before can still name a care level, and other levels are refused', async () => {
  const t = await town('Keystone');
  await tell('order', { townId: t.id, prompt: 'Fix the typo', care: 'quick' });
  await tell('order', { townId: t.id, prompt: 'Fix the parser' });
  await assert.rejects(game.act('order', { townId: t.id, prompt: 'Hurry', care: 'reckless' }), { status: 400 });
  assert.deepEqual(await said(t.governor.id), [
    'Fix the typo\n\n[Map] Care: quick.', 'Fix the parser\n\n[Map] Care: standard.',
  ]);
});

test('laws a governor writes down show on its town, bounded, and survive a restart', async () => {
  const t = await town('Keystone');
  assert.deepEqual(t.laws, []);
  const file = join(root, 'home/laws', t.id + '.md');
  assert.ok((await read()).agents[0].prompt.includes(file));
  const laws = ['Ship an example with every SDK change.', 'x'.repeat(300), ...Array(30).fill('One more')];
  await writeFile(file, await readFile(file, 'utf8') + laws.map((l) => '- ' + l).join('\n'));
  open();
  const [{ laws: shown }] = (await game.state()).towns;
  assert.equal(shown.length, 20);
  assert.equal(shown[0], laws[0]);
  assert.equal(shown[1].length, 200);
});

const titles = async () => (await read()).workspaces.map((w) => w.title);

test('a town gets another name everywhere the name is read, and nothing else about it changes', async () => {
  const t = await town('Keystone'), file = join(root, 'home/laws', t.id + '.md');
  const rules = Buffer.concat([Buffer.from('\r\n\n# Laws of Keystone\n- Keystone ships on Fridays. \n\n- Größe\t'), Buffer.from([0xff, 0xfe])]);
  await writeFile(file, Buffer.concat([Buffer.from('# Laws of Keystone'), rules]));
  const [before] = (await game.state()).towns, governor = (await read()).agents[0];

  assert.deepEqual(await game.act('town/rename', { townId: t.id, name: '  Zoë’s   Harbor ' }), { ok: true });
  const [after] = (await game.state()).towns;
  assert.deepEqual(after, { ...before, name: 'Zoë’s Harbor' });
  assert.deepEqual(await readFile(file), Buffer.concat([Buffer.from('# Laws of Zoë’s Harbor'), rules]));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.match(await readFile(join(root, 'home/towns.md'), 'utf8'), /^## Zoë’s Harbor$/m);
  assert.deepEqual(await titles(), ['Zoë’s Harbor']);
  assert.deepEqual((await read()).agents, [governor], 'the agent and its title stay');
  assert.deepEqual(await said(governor.id), [], 'renaming alone wakes nobody');

  // A title that somebody has written differently is theirs.
  await writeFile(file, '# Our rules\n- One\n');
  await game.act('town/rename', { townId: t.id, name: 'Harbor' });
  assert.equal(await readFile(file, 'utf8'), '# Our rules\n- One\n');
});

test('the laws file keeps its mode, a link stays a link, and the player hears when the heading kept the old name', async () => {
  const t = await town('Keystone'), file = join(root, 'home/laws', t.id + '.md'), other = join(root, 'laws-elsewhere.md');
  const rename = async (name) => (await game.act('town/rename', { townId: t.id, name })).notice;
  const heading = async () => (await readFile(file, 'utf8')).split('\n')[0];
  await chmod(file, 0o640);
  assert.equal(await rename('Harbor'), undefined);
  assert.equal(await heading(), '# Laws of Harbor');
  assert.equal((await stat(file)).mode & 0o777, 0o640);

  // A folder where the new file should go: what root can do and a full disk cannot.
  await mkdir(file + '.tmp');
  assert.equal(await rename('Ridge'), 'The town is called Ridge now, but the heading of its laws could not be changed.');
  assert.equal(await heading(), '# Laws of Harbor');
  await paseo((p) => { p.offline = true; });
  assert.equal(await rename('Ridge'), 'The town is called Ridge now, but the heading of its laws could not be changed, and its workspace in Paseo kept its old title.');
  await paseo((p) => { p.offline = false; });
  await rmdir(file + '.tmp');
  assert.equal(await rename('Ridge'), undefined, 'the same name again puts it right');
  assert.equal(await heading(), '# Laws of Ridge');

  for (const [make, name] of [[symlink, 'Delta'], [link, 'Mesa']]) {
    await writeFile(other, '# Laws of Ridge\n- One\n');
    await rm(file);
    await make(other, file);
    const { ino } = await lstat(file);
    assert.equal(await rename(name), `The town is called ${name} now, but its laws file is a link, so the heading there kept the old name.`);
    assert.equal((await lstat(file)).ino, ino);
    assert.equal(await readFile(other, 'utf8'), '# Laws of Ridge\n- One\n');
    await rm(other);
  }
  await rm(file, { force: true });
  assert.equal(await rename('Vale'), undefined, 'no laws, no heading');
});

test('a new name for a town follows the rules of founding, and only its own capitals may change', async () => {
  const t = await town('Keystone');
  await town('Harbor');
  await game.act('train', { townId: t.id, type: 'settler' });
  const { townId: coming } = await found({ name: 'Ridge' });
  await game.settled();
  const rename = (name, townId = t.id) => game.act('town/rename', { townId, name });
  await assert.rejects(rename('hARBOR'), refusal(409, 'You already have a town called hARBOR'));
  await assert.rejects(rename('ridge'), refusal(409, 'You already have a town called ridge'));
  for (const name of ['', '  ', undefined, 7]) await assert.rejects(rename(name), refusal(400, 'Give the town a name'));
  for (const name of ['x'.repeat(33), '# Title', '-- reset', 'a\u0007b'])
    await assert.rejects(rename(name), refusal(400, 'Use 1 to 32 letters, numbers, spaces, hyphens or apostrophes for the name'));
  await assert.rejects(rename('Delta', coming), refusal(404, 'The wagon is still on its way'));
  await assert.rejects(rename('Delta', 'x'), refusal(404, 'That town no longer exists'));
  assert.deepEqual(await calls('workspace rename'), []);
  assert.deepEqual((await game.state()).towns.map((o) => o.name), ['Keystone', 'Harbor']);

  await rename('KeyStone');
  await rename('x'.repeat(32), (await game.state()).towns[1].id);
  assert.deepEqual((await game.state()).towns.map((o) => o.name), ['KeyStone', 'x'.repeat(32)]);
});

test('a town is renamed while Paseo is away or refuses, and the same name again changes the title too', async () => {
  const t = await town('Keystone');
  for (const [name, trouble] of [['Harbor', { offline: true }], ['Ridge', { offline: false, refuse: 'workspace rename' }]]) {
    await paseo((p) => Object.assign(p, trouble));
    const { ok, notice } = await game.act('town/rename', { townId: t.id, name });
    assert.equal(ok, true);
    assert.match(notice, /workspace in Paseo kept its old title/);
    assert.equal((await game.state()).towns[0].name, name);
    assert.deepEqual(await titles(), ['Keystone']);
  }
  await paseo((p) => { delete p.refuse; });
  assert.deepEqual(await game.act('town/rename', { townId: t.id, name: 'Ridge' }), { ok: true });
  assert.deepEqual(await titles(), ['Ridge']);
});

test('a rename that cannot be saved is refused and changes nothing, now and after a restart', async () => {
  const t = await town('Keystone'), { id } = t.governor, rename = (name) => game.act('town/rename', { townId: t.id, name });
  await rename('Harbor');
  const files = [join(root, 'home/laws', t.id + '.md'), join(root, 'home/towns.md')];
  const look = async () => [(await game.state()).towns[0].name, ...await Promise.all(files.map((f) => readFile(f, 'utf8'))), ...await titles()];
  const before = await look();
  // A folder where the new file should go: what root can do and a full disk cannot.
  await mkdir(join(root, 'home/world.json.tmp'));
  await assert.rejects(rename('Ridge'), refusal(507, 'The app cannot write to its disk, so the town was not renamed. Try again later.'));
  assert.deepEqual(await look(), before);
  assert.equal((await calls('workspace rename')).length, 1);
  await rmdir(join(root, 'home/world.json.tmp'));
  open();
  assert.deepEqual(await look(), before);
  await tell('send', { agentId: id, prompt: 'One' });
  assert.deepEqual(await said(id), ['One\n\n[Map] This town is called "Harbor" now.'], 'the news from before is still told');

  await mkdir(files[1] + '.tmp');
  assert.deepEqual(await rename('Ridge'), { ok: true, notice: 'The town is called Ridge now, but the list that governors read could not be changed.' });
  await rmdir(files[1] + '.tmp');
  assert.deepEqual(await rename('Ridge'), { ok: true });
  assert.match(await readFile(files[1], 'utf8'), /^## Ridge$/m);
});

test('of two renames in quick succession the last one names the workspace, however slow the first is', async () => {
  const t = await town('Keystone'), rename = (name) => game.act('town/rename', { townId: t.id, name }), hold = join(bin, 'hold Harbor');
  await writeFile(hold, '');
  const first = rename('Harbor'), second = rename('Ridge');
  await Promise.race([second, sleep(1500)]); // time to overtake
  assert.equal((await game.state()).towns[0].name, 'Ridge', 'the map does not wait for Paseo');
  await rm(hold);
  assert.deepEqual(await Promise.all([first, second]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(await titles(), ['Ridge']);

  // A first call that fails holds up nobody.
  await paseo((p) => { p.fail = 'workspace rename Delta'; });
  const [failed, last] = await Promise.all([rename('Delta'), rename('Mesa')]);
  assert.match(failed.notice, /kept its old title/);
  assert.deepEqual([last, await titles()], [{ ok: true }, ['Mesa']]);
});

test('a governor hears once that its town was renamed, also after a restart and an older version', async () => {
  const t = await town('Keystone'), { id } = t.governor, news = '\n\n[Map] This town is called "Harbor" now.';
  const helper = await worker(id, 'Parser');
  await game.act('town/rename', { townId: t.id, name: 'Harbor' });
  game.close();
  await game.settled();
  // The version before saves what it loaded and knows nothing of the news.
  const file = join(root, 'home/world.json');
  await writeFile(file, JSON.stringify(JSON.parse(await readFile(file, 'utf8'))) + '\n');
  open();
  assert.equal((await game.state()).towns[0].name, 'Harbor');

  await tell('send', { agentId: helper, prompt: 'Faster' });
  await tell('send', { agentId: id, prompt: '/compact' });
  await tell('order', { townId: t.id, prompt: 'Fix it', care: 'quick' });
  await tell('send', { agentId: id, prompt: 'Thanks' });
  assert.deepEqual(await said(helper), ['Faster']);
  assert.deepEqual(await said(id), ['/compact', 'Fix it\n\n[Map] Care: quick.' + news, 'Thanks']);

  open();
  await tell('send', { agentId: id, prompt: 'Again' });
  assert.equal((await said(id)).at(-1), 'Again', 'not after another restart either');
  await game.act('town/rename', { townId: t.id, name: 'Harbor' });
  await tell('send', { agentId: id, prompt: 'Still' });
  assert.equal((await said(id)).at(-1), 'Still', 'the same name is no news');
});

test('a message that was on its way when the town was renamed does not count as telling the governor', async () => {
  const t = await town('Keystone'), { id } = t.governor, messageId = letter();
  await paseo((p) => { p.mute = ['send', 'before']; });
  await tell('send', { messageId, age: 0, agentId: id, prompt: 'One' });
  assert.equal(await fate(), 'checking');
  await game.act('town/rename', { townId: t.id, name: 'Harbor' }); // in the same millisecond
  await paseo((p) => { delete p.mute; });
  await say(id, { type: 'user_message', messageId: 'u1', text: signed('One', messageId) });
  await until(async () => (await fate()) === 'delivered');
  await tell('send', { agentId: id, prompt: 'Two. Use the blue folder' });
  assert.deepEqual(await said(id), ['One', 'Two. Use the blue folder\n\n[Map] This town is called "Harbor" now.']);
});

test('what a message told the governor counts by the name it carried, across restarts and versions', async () => {
  const t = await town('Keystone'), { id } = t.governor, news = (name) => `\n\n[Map] This town is called "${name}" now.`;
  const rename = (name) => game.act('town/rename', { townId: t.id, name });
  const last = async () => (await said(id)).at(-1);
  const arrived = () => until(async () => (await game.state()).messages.every((m) => m.state === 'delivered'));

  // Paseo takes the news, and the app stops before it knows.
  await rename('Harbor');
  await paseo((p) => { p.mute = ['send', 'after']; });
  await tell('send', { agentId: id, prompt: 'One' });
  open();
  await paseo((p) => { delete p.mute; });
  await arrived();
  await tell('send', { agentId: id, prompt: 'Two' });
  assert.deepEqual(await said(id), ['One' + news('Harbor'), 'Two']);

  // The same, and the town has yet another name by then.
  await rename('Ridge');
  await paseo((p) => { p.mute = ['send', 'after']; });
  await tell('send', { agentId: id, prompt: 'Three' });
  await rename('Delta');
  await paseo((p) => { delete p.mute; });
  await arrived();
  await tell('send', { agentId: id, prompt: 'Four' });
  assert.equal(await last(), 'Four' + news('Delta'));

  // Paseo refuses the news. An older version then sends the message without it, and stops before it knows.
  const messageId = letter();
  await rename('Mesa');
  await paseo((p) => { p.refuse = 'send'; });
  await tell('send', { messageId, age: 0, agentId: id, prompt: 'Five' });
  await until(async () => (await game.state()).messages.at(-1).state === 'refused');
  game.close();
  await game.settled();
  const file = join(root, 'home/messages.json'), box = JSON.parse(await readFile(file, 'utf8'));
  Object.assign(box.messages.find((m) => m.id === messageId), { state: 'sending', sentAt: clock + 1000 });
  await writeFile(file, JSON.stringify(box));
  await paseo((p) => { delete p.refuse; });
  await say(id, { type: 'user_message', messageId: 'u1', text: signed('Five', messageId) });
  open();
  await arrived();
  await tell('send', { agentId: id, prompt: 'Six' });
  assert.equal(await last(), 'Six' + news('Mesa'));
});

test('what still waits goes by the new names of its town and its governor', async () => {
  const t = await town('Keystone'), { id } = t.governor;
  await say(id, reply('r1', 'The first report.'));
  await game.state();
  await tell('send', { agentId: id, prompt: 'Go on', answers: 'none' }); // a page that had not seen the report
  assert.equal((await game.state()).attention.find((a) => a.earlier).title, 'Keystone has a report');
  await paseo((p) => { p.offline = true; });
  await tell('order', { townId: t.id, prompt: 'Fix it' });
  await game.act('town/rename', { townId: t.id, name: 'Harbor' });
  await game.act('governor/rename', { townId: t.id, name: 'Ada' });
  let s = await game.state();
  assert.equal(s.messages.at(-1).name, 'Ada');
  assert.equal(s.attention.find((a) => a.earlier).title, 'Harbor has a report');
  clock += 25 * HOUR;
  await until(async () => (await game.state()).messages.at(-1).state === 'old');
  s = await game.state();
  assert.match(s.attention.find((a) => a.messageId).title, /Does your order for Ada still hold/);
  assert.doesNotMatch(JSON.stringify([s.towns[0].name, s.messages, s.attention]), /Keystone/);
});

test('a town with no room to build still places and counts more than ten workers', async () => {
  const t = await town('Keystone');
  const room = buildable(world, [t], t).length;
  await paseo((p, date) => {
    for (let i = 0; i < room; i++) p.agents.push({
      id: uuid(), name: 'Chore ' + i, status: i < 11 ? 'running' : 'closed', createdAt: new Date(clock + i).toISOString(), updatedAt: date,
      labels: { 'paseo.parent-agent-id': t.governor.id },
    });
  });
  let [now] = (await game.state()).towns;
  assert.deepEqual(now.capacity, { used: 11, max: 10 });
  assert.equal(new Set(now.improvements.map((i) => key(i.q, i.r))).size, room);
  clock += HOUR;
  for (let i = 12; i <= 14; i++) await worker(t.governor.id, 'Small chore ' + i);
  const id = await worker(t.governor.id, 'Another chore');
  await game.state();
  await change(id, { status: 'idle' });
  [now] = (await game.state()).towns;
  assert.deepEqual(now.capacity, { used: 15, max: 10 });
  assert.equal(now.workers.length, 15);
  assert.equal(now.improvements.length, room);
  assert.deepEqual(now.improvements.filter((i) => i.level === 2).map((i) => i.kind), ['farm']);
});

test('messages between towns are trade, once, and notices are not', async () => {
  const a = await town('Keystone'), b = await town('Harbor');
  const text = (body, clock = '12:00:01Z') => `From Keystone (${a.governor.id.slice(0, 8)}), ${clock}:\n${body}`;
  await say(b.governor.id,
    { type: 'user_message', messageId: 'u1', text: text('Can you expose the TTL?') },
    { type: 'user_message', messageId: 'u2', text: `Agent ${a.governor.id} (Keystone) finished.\n\nDone` },
    { type: 'user_message', messageId: 'u3', text: 'From the player: hello' },
    { type: 'tool_call', callId: 'c1', name: 'agent_message', agentMessage: { sender: { id: a.governor.id }, text: 'x'.repeat(900) } });
  let { trades } = await game.state();
  assert.deepEqual(trades.map((t) => [t.from, t.to]), [[a.id, b.id], [a.id, b.id]]);
  assert.deepEqual([trades[0].text, trades[0].at], ['Can you expose the TTL?', Date.parse('2027-03-01T12:00:01Z')]);
  assert.equal(trades[1].text.length, 600);

  open();
  await paseo((p, date) => {
    p.logs[b.governor.id][0].messageId = 'replayed';
    p.agents.find((x) => x.id === b.governor.id).updatedAt = date;
  });
  assert.deepEqual((await game.state()).trades, trades);
});

test('attention: a permission, then a report, acknowledged until a newer one', async () => {
  const t = await town('Keystone');
  const id = await worker(t.governor.id, 'Deploy the canary', { pending: [{ id: 'req-1', tool: 'Bash', description: 'git push' }] });
  await say(t.governor.id, reply('m1', '## Survey\nThe SDK is **healthy**. Tests pass. More below.'));
  const kinds = async () => (await game.state()).attention.filter((a) => a.type !== 'unit');
  let items = await kinds();
  assert.deepEqual(items.map((i) => i.type), ['permission', 'report']);
  assert.equal(items[0].agentId, id);
  assert.match(items[1].detail, /The SDK is healthy\./);
  assert.equal((await game.state()).towns[0].workers[0].status, 'waiting');

  const [d] = (await game.state()).decisions;
  await game.act('decision/answer', { decisions: [{ id: d.id, option: 'deny', shown: d.terms }] });
  await game.act('ack', { id: items[1].id });
  open();
  assert.deepEqual(await kinds(), []);
  await say(t.governor.id, reply('m2', 'Reads are batched.'));
  items = await kinds();
  assert.deepEqual(items.map((i) => i.detail), ['Reads are batched.']);
  assert.equal((await game.state()).towns[0].governor.report, 'Reads are batched.');

  await change(t.governor.id, { status: 'error' });
  assert.deepEqual((await kinds()).map((i) => i.type), ['error']);
});

test('the map can be asked for while a new worker is still being looked at', async () => {
  const t = await town('Keystone');
  await paseo((p) => { p.slow = 'inspect'; });
  await worker(t.governor.id, 'Deploy the canary');
  let looking = true;
  const look = game.state().finally(() => { looking = false; });
  while (looking) {
    await game.act('ack', { id: 'nothing' }); // goes through everything that could need the player
    await sleep(5);
  }
  const { attention, towns } = await look;
  assert.deepEqual(towns[0].workers.map((w) => [w.status, w.permissions]), [['working', []]]);
  assert.ok(!attention.some((a) => a.type === 'permission'));
});

test('a recording is only told to have been used when its message has arrived, or its governor has started', async () => {
  const [one, two, three] = ['a', 'b', 'c'].map((x) => x.repeat(20));
  await paseo((p) => { p.fail = 'run'; });
  await found({ voices: [one] });
  await game.settled();
  assert.ok((await game.state()).attention.some((a) => a.type === 'error'), 'the founding failed');
  assert.deepEqual(used, []);
  await paseo((p) => { p.fail = null; });
  const { settler } = await found({ voices: [one, '../../etc', 7] });
  await game.settled();
  await game.act('unit/skip', { id: settler });
  const { towns: [t] } = await game.state(), to = t.governor.name;
  assert.deepEqual(used, [{ ids: [one], words: 'Core platform', to }]);
  await paseo((p) => { p.offline = true; });
  await tell('order', { townId: t.id, prompt: 'Build it', voices: [two] });
  await tell('send', { agentId: t.governor.id, prompt: 'Never mind', voices: [three], messageId: 'd'.repeat(20) });
  await game.act('message/drop', { id: 'd'.repeat(20) });
  assert.equal(used.length, 1, 'nothing has arrived');
  assert.deepEqual((await game.state()).messages.map((m) => m.voices), [[two]]);
  open();
  await paseo((p) => { p.offline = false; });
  for (let i = 0; i < 500 && used.length < 2; i++) await sleep(10);
  await game.settled();
  assert.deepEqual(used.slice(1), [{ ids: [two], words: 'Build it', to }]);
});

test('orders, messages and scout questions compare only the player’s text, not their file descriptions', async () => {
  const t = await town('Keystone');
  const used = [], voices = ['a'.repeat(20)], file = await upload('Old-editor-printout.txt', 'The old design.');
  open({ spoken: (use) => used.push(use) });
  await tell('send', { agentId: t.governor.id, prompt: withFiles('Look it over.', [file]), voices });
  await tell('order', { townId: t.id, prompt: withFiles('Revise the fonts.', [file]), voices });
  const { id } = await game.act('train', { townId: t.id, type: 'scout' });
  await tell('unit/research', { id, question: withFiles('Where does it overflow?', [file]), voices });
  assert.deepEqual(used.map(({ ids, words }) => [ids, words]), [
    [voices, 'Look it over.'], [voices, 'Revise the fonts.'], [voices, 'Where does it overflow?'],
  ]);
});

test('a recording survives uncertain delivery or refusal, and goes when a restart proves arrival', async (t) => {
  const { governor: { id: agentId } } = await town('Keystone'), prompt = 'Fix the parser';
  const dir = join(root, 'recordings'), data = Buffer.alloc(32_000), recordings = openRecordings({ dir, transcribe: async () => prompt });
  t.after(() => recordings.close());
  for (const id of ['a', 'b', 'c'].map((x) => x.repeat(20))) {
    recordings.start({ id });
    recordings.take(id, 0, data);
    await recordings.finish({ id, size: data.length, sum: crc32(data) });
  }
  await recordings.settled();
  const [first, doubtful, refused] = recordings.list().map((r) => r.id), recorded = () => recordings.list().map((r) => r.id).sort();
  const start = () => open({ spoken: recordings.used });
  const send = async (id) => {
    const messageId = letter();
    await tell('send', { messageId, agentId, prompt, voices: [id] });
    return async () => (await game.state()).messages.find((m) => m.id === messageId)?.state;
  };
  start();
  await paseo((p) => { p.mute = ['send', 'after']; p.fail = 'logs ' + agentId; });
  const arrived = await send(first);
  assert.equal(await arrived(), 'checking');
  assert.deepEqual(recorded(), [first, doubtful, refused].sort());
  game.close();
  await game.settled();
  await paseo((p) => { p.mute = null; p.fail = null; });
  start();
  await until(async () => await arrived() === 'delivered');
  assert.deepEqual(recorded(), [doubtful, refused].sort());
  assert.deepEqual(await said(agentId), [prompt]);

  await paseo((p) => { p.refuse = 'send'; });
  const no = await send(refused);
  await until(async () => await no() === 'refused');
  await paseo((p) => { p.refuse = null; p.mute = ['send', 'after']; p.fail = 'logs ' + agentId; });
  const maybe = await send(doubtful);
  assert.equal(await maybe(), 'checking');
  clock += 11 * 60_000;
  await until(async () => await maybe() === 'unsure');
  assert.deepEqual(recorded(), [doubtful, refused].sort());
  for (const id of recorded()) assert.deepEqual(await readFile(join(dir, id + '.pcm')), data);
});

test('what the player wrote for a town comes back when no governor started, also after a restart, until one does', async () => {
  const wrote = { name: 'New Ground', charter: 'Payments, and nothing about refunds', regions: ['workspace/river-client'],
    voices: ['a'.repeat(20)], governorName: 'Loamara', backupModels: [sol] };
  const draft = async () => {
    const { id, ...more } = (await game.state()).units.find((u) => u.type === 'settler').draft ?? {};
    return more;
  };
  assert.deepEqual(await draft(), {});
  await paseo((p) => { p.fail = 'run'; });
  await found(wrote);
  await game.settled();
  const { governorName, ...fields } = wrote, first = await draft();
  assert.match(first.governor.face, /^./);
  assert.deepEqual(first, { ...fields, newProject: false, model: (await game.state()).models[0].id, governor: { name: governorName, face: first.governor.face } });
  open();
  assert.deepEqual(await draft(), first);

  await found({ ...wrote, charter: 'Payments' });
  await game.settled();
  assert.equal((await draft()).charter, 'Payments', 'the second try failed too');
  await paseo((p) => { p.fail = null; });
  await found(wrote);
  await game.settled();
  assert.deepEqual(await draft(), {});
});

test('a founding cut short by a restart counts its recordings once its governor is found', async () => {
  const voice = 'a'.repeat(20);
  await paseo((p) => { p.mute = ['run', 'after']; });
  const { townId, settler } = await found({ voices: [voice], governorName: 'Loamara' });
  await game.settled();
  const { units } = await game.state();
  assert.equal(Object.hasOwn(units.find((u) => u.id === settler).founding, 'voices'), false);
  used = [];
  const file = join(root, 'home/world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  // As the file was when the server died: the governor had been asked for, and nobody knew of it yet.
  saved.units.find((u) => u.id === settler).founding.governor.id = null;
  game.close();
  await writeFile(file, JSON.stringify(saved) + '\n');
  open();
  assert.equal((await game.state()).units.find((u) => u.id === settler).founding.id, townId);
  await game.act('unit/skip', { id: settler });
  assert.equal((await game.state()).towns.find((t) => t.id === townId).governor.name, 'Loamara');
  assert.deepEqual(used, [{ ids: [voice], words: 'Core platform', to: 'Loamara' }]);
});

test('answering another town is no report to the player, unless an order is open', async () => {
  const a = await town('Keystone'), b = await town('Harbor');
  const reports = async () => (await game.state()).attention.filter((i) => i.type === 'report');
  await say(b.governor.id, reply('m1', 'The docs are in order.'));
  await game.act('ack', { id: (await reports())[0].id });
  const asks = (id) => ({ type: 'tool_call', callId: id, name: 'agent_message', agentMessage: { sender: { id: a.governor.id }, text: 'Which page first?' } });
  await say(b.governor.id, asks('c1'), reply('m2', 'I told Keystone: the home page.'));
  assert.deepEqual(await reports(), []);
  await tell('order', { townId: b.id, prompt: 'Fix the quickstart' });
  await say(b.governor.id, asks('c2'), reply('m3', 'The quickstart is fixed.'));
  assert.deepEqual((await reports()).map((i) => i.detail), ['The quickstart is fixed.']);
});

test('a governor waiting for its workers has nothing final to report', async () => {
  const t = await town('Keystone');
  const id = await worker(t.governor.id, 'Implement batched reads');
  await say(t.governor.id, reply('m1', 'One worker is on it.'));
  await change(t.governor.id, { waitingOn: 1 });
  const reports = async () => (await game.state()).attention.filter((a) => a.type === 'report').length;
  assert.equal(await reports(), 0);
  await change(id, { status: 'idle' });
  assert.equal(await reports(), 1);
});

test('abandoning keeps the town until everyone is archived, then keeps the directory', async () => {
  const t = await town('Keystone');
  const id = await worker(t.governor.id, 'Implement batched reads');
  await paseo((p) => { p.fail = 'archive ' + id; });
  await assert.rejects(game.act('abandon', { townId: t.id }), { status: 502 });
  assert.equal((await game.state()).towns.length, 1);
  assert.equal((await read()).agents.find((a) => a.id === t.governor.id).archivedAt, undefined);

  await paseo((p) => { p.fail = null; });
  await game.act('abandon', { townId: t.id });
  const p = await read();
  assert.ok(p.agents.every((a) => a.archivedAt));
  assert.equal(p.workspaces[0].archived, true);
  assert.ok(await stat(join(root, 'checkout')));
  const s = await game.state();
  assert.deepEqual([s.towns.length, s.units.filter((u) => u.type === 'settler').length], [0, 1]);
});

test('calling off a founding archives its governor and leaves the settler', async () => {
  const { townId, settler } = await found();
  await game.act('abandon', { townId });
  const u = (await game.state()).units.find((u) => u.id === settler);
  assert.deepEqual([u.founding, u.plan], [null, null]);
  assert.ok((await read()).agents[0].archivedAt);
});

test('with Paseo offline the last known world stays', async () => {
  const t = await town('Keystone');
  await worker(t.governor.id, 'Implement batched reads');
  await game.state();
  await paseo((p) => { p.offline = true; });
  const s = await game.state();
  assert.deepEqual([s.online, s.towns[0].workers.length, s.towns[0].governor.status], [false, 1, 'idle']);
});

/** What an agent was told, without the line that names each message. */
const said = async (id) => ((await read()).logs[id] ?? []).filter((i) => i.type === 'user_message')
  .map((i) => withoutAsking(i.text.replace(/\n\n\[Map\] Message [a-z\d]+\.$/, '')));
const letter = () => randomUUID().replaceAll('-', '');
const kept = async () => (await readFile(join(root, 'home/messages.json'), 'utf8'));
/** The one message the map tells about: its state and why. */
const fate = async () => (await game.state()).messages.map((m) => m.state).join();
const until = async (check) => {
  for (const end = Date.now() + 60_000; !(await check()); await sleep(20)) assert.ok(Date.now() < end, 'took too long: ' + check);
};

test('a repeat is recognised: at once, from a second tab, and after a restart', async () => {
  const t = await town('Keystone');
  const order = { messageId: letter(), age: 0, townId: t.id, prompt: 'Fix the parser', kind: 'farm' };
  await Promise.all([game.act('order', order), game.act('order', order)]);
  await game.settled();
  assert.equal((await game.act('order', order)).state, 'delivered');
  open();
  assert.equal((await game.act('order', order)).state, 'delivered');
  await game.settled();
  assert.equal((await said(t.governor.id)).length, 1);
  const s = await game.state();
  assert.equal(s.towns[0].improvements.length, 1);
  assert.deepEqual(s.messages.map((m) => [m.state, m.body]), [['delivered', null]]);
  assert.equal((await stat(join(root, 'home/messages.json'))).mode & 0o777, 0o600);
  assert.doesNotMatch(await kept(), /parser/, 'only a receipt is left');
  clock += 31 * 24 * HOUR;
  await tell('send', { agentId: t.governor.id, prompt: 'Hello' });
  assert.doesNotMatch(await kept(), new RegExp(order.messageId));
});

test('a reply that got lost over HTTP does not deliver twice', async (t) => {
  const { governor } = await town('Keystone');
  let cut = true;
  const server = http.createServer((req, res) => {
    if (cut) res.writeHead = () => res.destroy();
    handle(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  const handle = createHandler({ game, port, log() {} });
  const send = () => fetch(origin + '/api/send', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ messageId: 'a'.repeat(20), age: 5, agentId: governor.id, prompt: 'Ship it' }),
  });
  await assert.rejects(send(), TypeError);
  cut = false;
  assert.deepEqual([(await send()).status, (await send()).status], [200, 200]);
  await game.settled();
  assert.deepEqual(await said(governor.id), ['Ship it']);
});

test('while Paseo is away messages wait on disk, and go out in order when it is back', async () => {
  const a = await town('Keystone'), b = await town('Harbor');
  await paseo((p) => { p.offline = true; });
  assert.equal((await tell('order', { townId: a.id, prompt: 'One' })).state, 'waiting');
  await tell('send', { agentId: a.governor.id, prompt: 'Two' });
  open();
  await tell('send', { agentId: a.governor.id, prompt: 'Three' });
  await tell('send', { agentId: b.governor.id, prompt: 'Other' });
  assert.equal(await fate(), 'waiting,waiting,waiting,waiting');
  assert.deepEqual((await game.state()).messages.map((m) => m.body.prompt), ['One', 'Two', 'Three', 'Other']);
  assert.deepEqual(await calls('send'), []);

  await paseo((p) => { p.offline = false; });
  await until(async () => (await fate()) === 'delivered,delivered,delivered,delivered');
  assert.deepEqual(await said(a.governor.id), ['One\n\n[Map] Care: standard.', 'Two', 'Three']);
  assert.deepEqual(await said(b.governor.id), ['Other']);
  assert.doesNotMatch(logged.join('\n'), /One|Two|Three|Other/);
});

test('a send whose answer got lost is looked up in the conversation, and the text leaves no trace', async () => {
  const { governor: { id } } = await town('Keystone');
  await paseo((p) => { p.mute = ['send', 'after']; });
  await tell('send', { agentId: id, prompt: 'Swordfish arrived' });
  assert.equal(await fate(), 'delivered');
  await paseo((p) => { p.mute = ['send', 'before']; });
  await game.act('send', { agentId: id, prompt: 'Swordfish lost' });
  await until(async () => (await fate()).endsWith('checking'));
  await paseo((p) => { p.mute = null; });
  open(); // restart
  clock += 3 * 60_000;
  await until(async () => (await fate()).endsWith('delivered'));
  assert.deepEqual(await said(id), ['Swordfish arrived', 'Swordfish lost']);

  assert.match(logged.join('\n'), /paseo send failed/);
  assert.doesNotMatch(logged.join('\n'), /Swordfish/);
  assert.doesNotMatch(await readFile(join(bin, 'calls.jsonl'), 'utf8'), /Swordfish/, 'other users can read a command line');
  assert.deepEqual(await readdir(join(root, 'home/outgoing')), []);
  await writeFile(join(root, 'home/outgoing/left-by-a-crash.tmp'), 'Swordfish');
  open();
  await assert.rejects(stat(join(root, 'home/outgoing')), { code: 'ENOENT' });
});

test('a message only answers the report the player had read', async () => {
  const { governor: { id }, id: townId } = await town('Keystone');
  const reports = async () => (await game.state()).attention.filter((a) => a.type === 'report').map((a) => a.detail);
  await say(id, reply('r1', 'First report.'));
  const [{ governor }] = (await game.state()).towns;
  assert.equal(governor.reportKey, 'r1');
  // Written offline. Meanwhile the governor reports again, and nobody has the map open.
  await say(id, reply('r2', 'Second report.'));
  await tell('order', { messageId: letter(), age: HOUR, answers: 'r1', townId, prompt: 'Next' });
  await change(id, { status: 'running' });
  assert.deepEqual(await reports(), ['Second report.'], 'unread, though the governor is busy again');
  const item = (await game.state()).attention.find((a) => a.type === 'report');
  assert.deepEqual([item.earlier, item.agentId], [true, id]);

  await game.act('ack', { id: item.id });
  open();
  assert.deepEqual(await reports(), []);
  // What it answered another town still counts as the answer the player is owed.
  await say(id, { type: 'tool_call', callId: 'c1', name: 'agent_message', agentMessage: { sender: { id: uuid() }, text: 'Hello' } }, reply('r3', 'Third report.'));
  assert.deepEqual(await reports(), ['Third report.']);
  await tell('send', { messageId: letter(), age: 0, answers: 'r3', agentId: id, prompt: 'Thanks' });
  await change(id, { status: 'idle' });
  assert.deepEqual(await reports(), [], 'answered is read');
});

test('a question that comes late does not hide what the scout had reported', async () => {
  const { scout, agent } = await discovery();
  await tell('send', { agentId: agent.id, prompt: 'What about cost?' });
  await say(agent.id, reply('r1', 'It is cheap.'));
  const reports = async () => (await game.state()).attention.filter((a) => a.agentId === agent.id).map((a) => [a.title, a.detail]);
  assert.deepEqual(await reports(), [['A scout has an answer', 'It is cheap.']]);
  await tell('unit/research', { messageId: letter(), age: HOUR, answers: null, id: scout, question: 'And recovery?' });
  assert.deepEqual(await reports(), [['A scout has an answer', 'It is cheap.']]);
  await change(agent.id, { status: 'idle' });
  assert.deepEqual(await reports(), [['A scout has an answer', 'It is cheap.']], 'and it is not a question about the new study');
});

test('a scout that Paseo makes after the app stopped waiting is adopted, and a later one is archived', async () => {
  const { id } = await scoutOf(), agentId = uuid();
  await paseo((p) => { p.mute = ['run', 'before']; });
  await game.act('unit/research', { id, question: 'Passkeys?' });
  await until(async () => (await fate()) === 'checking');
  const labels = { 'civ.unit': id, 'civ.role': 'scout', 'civ.message': (await game.state()).messages[0].id };
  await assert.rejects(game.act('unit/disband', { id }), { status: 409 });
  open(); // killed while the agent was being made
  await sleep(100);
  assert.equal((await calls('run')).length, 1, 'no second one is started meanwhile');
  const arrive = (agent) => paseo((p, date) => p.agents.push({ id: agent, name: 'Scout', status: 'running', createdAt: date, updatedAt: date, labels }));
  await arrive(agentId);
  await until(async () => (await fate()) === 'delivered');
  assert.deepEqual([(await scoutOf()).agent.id, (await calls('run')).length], [agentId, 1]);

  // The same, but the agent takes longer than anybody waits.
  await change(agentId, { archivedAt: new Date(clock).toISOString() });
  await game.state();
  await game.act('unit/research', { id, question: 'Recovery?' });
  await until(async () => (await fate()) === 'delivered,checking');
  labels['civ.message'] = (await game.state()).messages[1].id;
  await paseo((p) => { p.mute = null; });
  clock += 3 * 60_000;
  await until(async () => (await scoutOf()).agent?.id);
  await game.settled();
  const { agent } = await scoutOf(), late = uuid();
  await arrive(late);
  const archived = async () => (await read()).agents.filter((a) => a.archivedAt).map((a) => a.id);
  await until(async () => (await archived()).includes(late));
  assert.deepEqual([(await scoutOf()).agent.id, (await archived()).includes(agent.id)], [agent.id, false]);
});

for (const first of ['map', 'message']) test('a scout whose agent was archived while a question waited starts anew, and is not called off meanwhile: the ' + first + ' looks first', async () => {
  const { agent, scout } = await discovery();
  await paseo((p) => { p.offline = true; });
  await tell('unit/research', { id: scout, question: 'And recovery?' });
  if (first === 'map') { // no message goes out until the map has seen that the agent is gone
    game.close();
    await game.settled();
  }
  await paseo((p, date) => {
    p.offline = false;
    p.mute = ['run', 'before'];
    p.agents.find((a) => a.id === agent.id).archivedAt = date;
  });
  if (first === 'map') {
    await game.state();
    open();
  }
  await until(async () => JSON.parse(await kept()).messages.at(-1).state === 'checking'); // nothing here wakes the map
  for (let n = 0; n < 3; n++) assert.equal((await scoutOf()).study.question, 'And recovery?', 'still being settled');
  assert.equal((await game.state()).attention.some((a) => a.unitId === scout && a.type === 'error'), false);
  await paseo((p) => { p.mute = null; });
  clock += 3 * 60_000;
  await until(async () => (await scoutOf()).agent?.id);
  assert.equal((await calls('run')).length, 3);
});

test('the scouts of another map are left alone', async () => {
  const theirs = uuid();
  await paseo((p, date) => p.agents.push({
    id: theirs, name: 'Scout', status: 'idle', createdAt: date, updatedAt: date, labels: { 'civ.unit': 'scout-elsewhere', 'civ.role': 'scout', 'civ.message': letter() },
  }));
  // While this map looks out for a late agent of its own.
  const { id } = await scoutOf();
  await paseo((p) => { p.mute = ['run', 'before']; });
  await game.act('unit/research', { id, question: 'Passkeys?' });
  await until(async () => (await fate()) === 'checking');
  await paseo((p) => { p.mute = null; });
  clock += 3 * 60_000;
  await until(async () => (await scoutOf()).agent?.id);
  await sleep(100);
  await game.state();
  await game.settled();
  assert.equal((await read()).agents.find((a) => a.id === theirs).archivedAt, undefined);
  assert.deepEqual(await calls('archive'), []);
});

test('after an older version ran on this world, waiting messages ask first', async () => {
  const { governor: { id, name } } = await town('Keystone');
  await paseo((p) => { p.offline = true; });
  await tell('send', { agentId: id, prompt: 'Cut release 1.3' });
  open();
  assert.equal(await fate(), 'waiting', 'a plain restart changes nothing');
  game.close();
  await game.settled();
  // An older version saves what it loaded as soon as it starts, even when nothing changes.
  const file = join(root, 'home/world.json');
  await writeFile(file, JSON.stringify(JSON.parse(await readFile(file, 'utf8'))));
  await paseo((p) => { p.offline = false; });
  open();
  await until(async () => (await fate()) === 'old');
  assert.deepEqual(await said(id), []);
  assert.match((await game.state()).attention.find((a) => a.messageId).title, new RegExp('Does your message for ' + name + ' still hold'));
});

test('nothing in messages.json stops the map: it is set aside, and the player hears where it is', async () => {
  await town('Keystone');
  const file = join(root, 'home/messages.json');
  for (const text of ['{"version":1,"messages":[{"body":"Swordf', '', '{"version":1,"messages":{"body":"Swordfish"}}', '{"version":2,"queues":["Swordfish"]}']) {
    game.close();
    await game.settled();
    await writeFile(file, text, { mode: 0o600 });
    open();
    const s = await game.state(), item = s.attention.find((a) => a.notice);
    assert.equal(s.towns.length, 1, text);
    const name = /messages-damaged-\d+\.json/.exec(item.detail)[0];
    assert.equal(await readFile(join(root, 'home', name), 'utf8'), text);
    assert.equal((await stat(join(root, 'home', name))).mode & 0o777, 0o600);
    await game.act('ack', { id: item.id });
    open();
    assert.equal((await game.state()).attention.some((a) => a.notice), false);
  }
  assert.equal((await readdir(join(root, 'home'))).filter((n) => n.startsWith('messages-damaged')).length, 4, 'none is ever deleted');
  assert.doesNotMatch(logged.join('\n'), /Swordf/);
});

test('refusals: a town or an agent that is gone, and a text that is too long', async () => {
  const t = await town('Keystone'), other = await town('Harbor');
  const id = await worker(t.governor.id, 'Implement batched reads');
  await game.state();
  await assert.rejects(game.act('send', { agentId: id, prompt: 'x'.repeat(MAX_LENGTH.prompt + 1) }), { status: 400 });
  await assert.rejects(game.act('order', { messageId: 'short', townId: t.id, prompt: 'Hi' }), { status: 400 });
  assert.deepEqual((await game.state()).messages, []);

  await paseo((p) => { p.offline = true; });
  await tell('send', { agentId: id, prompt: 'To the worker' });
  await tell('order', { townId: other.id, prompt: 'To the town' });
  await paseo((p, date) => {
    p.offline = false;
    p.agents.find((a) => a.id === id).archivedAt = date;
    p.agents.find((a) => a.id === other.governor.id).archivedAt = date;
  });
  await until(async () => (await fate()) === 'refused,refused');
  let s = await game.state();
  assert.deepEqual(s.messages.map((m) => [m.body.prompt, m.reason]), [
    ['To the worker', 'Its agent was archived in Paseo'], ['To the town', 'Its agent was archived in Paseo'],
  ]);
  assert.deepEqual(await calls('send'), []);
  await assert.rejects(game.act('send', { agentId: id, prompt: 'Again' }), refusal(409, 'Its agent was archived in Paseo'));
  await game.act('abandon', { townId: other.id });
  await tell('message/again', { id: s.messages[1].id });
  s = await game.state();
  assert.equal(s.messages.find((m) => m.path === 'order').reason, 'That town no longer exists');
  await game.act('message/drop', { id: s.messages[0].id });
  await game.act('message/drop', { id: s.messages[1].id });
  s = await game.state();
  assert.deepEqual([s.messages, s.attention.filter((a) => a.messageId)], [[], []]);
  assert.doesNotMatch(await kept(), /To the/);
});

test('a message taken back never arrives, not even when it comes later', async () => {
  const { governor: { id } } = await town('Keystone');
  const messageId = letter();
  assert.equal((await game.act('message/drop', { id: messageId })).state, 'dropped');
  open();
  assert.equal((await tell('send', { messageId, agentId: id, prompt: 'Too late' })).state, 'dropped');
  await paseo((p) => { p.offline = true; });
  await tell('send', { messageId: letter(), agentId: id, prompt: 'Never mind' });
  const [{ id: waiting }] = (await game.state()).messages;
  assert.equal((await game.act('message/drop', { id: waiting })).state, 'dropped');
  await paseo((p) => { p.offline = false; });
  await tell('send', { agentId: id, prompt: 'Hello' });
  // The last try for the one before may have found Paseo away, and then this one goes with the next.
  await until(async () => (await fate()) === 'delivered');
  assert.deepEqual(await said(id), ['Hello']);
  const [{ id: gone }] = (await game.state()).messages;
  assert.equal((await game.act('message/drop', { id: gone })).state, 'delivered', 'too late');
});

test('a question waits for Paseo too, and a plain no leaves no scout and no workspace behind', async () => {
  const { id } = await scoutOf();
  await paseo((p) => { p.offline = true; });
  await tell('unit/research', { id, question: 'Passkeys?' });
  assert.deepEqual([await fate(), (await scoutOf()).agent], ['waiting', null]);
  await paseo((p) => { p.offline = false; p.refuse = 'run'; });
  await until(async () => (await fate()) === 'refused');
  assert.deepEqual([(await scoutOf()).agent, (await calls('run')).length], [null, 3]);
  assert.ok((await read()).workspaces.every((w) => w.archived));
});

test('a disk that cannot be written stops no map, sends nothing, and is told', async (t) => {
  const { governor: { id } } = await town('Keystone');
  // A folder where the new file should go: what root can do and a full disk cannot.
  for (const name of ['messages.json.tmp', 'world.json.tmp']) await mkdir(join(root, 'home', name));
  assert.deepEqual(await game.act('turn', {}), { ok: true }, 'the game goes on');
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  const handle = createHandler({ game, port, log() {} });
  const messageId = letter();
  const send = () => fetch(origin + '/api/send', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ messageId, age: 0, agentId: id, prompt: 'Ship it' }),
  });
  const refused = await send();
  assert.deepEqual([refused.status, await refused.json()], [507, 'The app cannot write to its disk.']);
  let s = await (await fetch(origin + '/api/state')).json();
  assert.deepEqual([s.towns.length, s.unsaved, s.messages], [1, true, []]);
  for (const name of ['messages.json.tmp', 'world.json.tmp']) await rm(join(root, 'home', name), { recursive: true });
  assert.equal((await send()).status, 200);
  await game.settled();
  s = await game.state();
  assert.deepEqual([await said(id), s.unsaved], [['Ship it'], false]);
});

test('a disk that was full when a message was taken back is fine again as soon as it is', async () => {
  const { governor: { id } } = await town('Keystone');
  await paseo((p) => { p.offline = true; });
  await tell('send', { agentId: id, prompt: 'Later' });
  const [m] = (await game.state()).messages, unsaved = async () => (await game.state()).unsaved;
  await mkdir(join(root, 'home/messages.json.tmp'));
  await assert.rejects(game.act('message/drop', { id: m.id }), { disk: true });
  await sleep(200);
  assert.equal(await unsaved(), true, 'nothing has changed yet');
  await rm(join(root, 'home/messages.json.tmp'), { recursive: true });
  await until(async () => !(await unsaved()));
  assert.equal((await game.act('message/drop', { id: m.id })).state, 'dropped');
});

test('waiting messages stay out of world.json, which the version before still reads', async () => {
  const { governor: { id } } = await town('Keystone');
  await paseo((p) => { p.offline = true; });
  await tell('send', { agentId: id, prompt: 'Later' });
  await game.state();
  assert.equal(JSON.parse(await readFile(join(root, 'home/world.json'), 'utf8')).version, 1);
  assert.doesNotMatch(await readFile(join(root, 'home/world.json'), 'utf8'), /Later/);
  assert.ok((await readdir(join(root, 'home'))).every((name) => !name.endsWith('.tmp')));
});

/** Uploads a file the way the page does and returns how a message names it. */
async function upload(name, text, type = 'text/plain') {
  const id = letter(), data = Buffer.from(text);
  await game.act('upload/start', { id, name, size: data.length, type });
  await game.uploads.take(id, 0, Readable.from([data]));
  const { path } = await game.act('upload/finish', { id, sum: crc32(data) });
  return { id, path, type, size: data.length };
}

test('a file reaches the agent as a path it can open, and the player only sees its name', async () => {
  const { governor: { id }, id: townId } = await town('Keystone');
  const file = await upload('notes (1).txt', 'swordfish');
  await tell('send', { agentId: id, prompt: withFiles('Read this', [file]) });
  const { text } = (await read()).logs[id].at(-1);
  assert.equal(text.split('\n\n')[1], `[Map] Attached files, on this machine:\n- ${join(root, 'uploads', file.id, 'notes-1.txt')} (text/plain, 9 bytes)`);
  assert.match(text, /\n\n\[Map\] Message [a-z\d]+\.$/, 'signed, so a look at the conversation tells whether it arrived');
  assert.equal(await readFile(file.path, 'utf8'), 'swordfish');
  const [first] = await game.activity(id);
  assert.deepEqual([first.text, first.files], ['Read this', [{ id: file.id, name: 'notes-1.txt', type: 'text/plain', size: 9 }]]);

  // Files alone make a message too. Its building and the town's goal are named after them.
  await tell('order', { townId, prompt: withFiles('', [file]), kind: 'farm' });
  const s = await game.state();
  assert.equal(s.towns[0].improvements[0].title, 'notes-1.txt');
  assert.equal(goals.at(-1).goal, 'notes-1.txt');
  assert.doesNotMatch(JSON.stringify(s), /\/uploads\//);
});

/** The messages that took a file. */
const takers = async (f) => JSON.parse(await readFile(join(root, 'uploads', f.id + '.json'), 'utf8')).takers;

test('files stay with a message that waits, and go only when it is certain not to need them', async () => {
  const { governor: { id } } = await town('Keystone');
  await paseo((p) => { p.offline = true; });
  const files = [await upload('a.txt', 'a'), await upload('b.txt', 'b'), await upload('c.txt', 'c')];
  const taken = async () => Promise.all(files.map(async (f) => (await takers(f)).length > 0));
  await tell('send', { agentId: id, prompt: withFiles('One', files.slice(0, 1)) });
  await tell('send', { agentId: id, prompt: withFiles('Two', files.slice(1, 2)) });
  assert.deepEqual(await taken(), [true, true, false]);
  open();
  const [, two] = (await game.state()).messages;
  await game.act('message/drop', { id: two.id });
  assert.deepEqual(await taken(), [true, false, false]);
  await game.act('upload/drop', { id: files[0].id });
  await game.act('upload/drop', { id: files[1].id });
  assert.deepEqual([(await stat(files[0].path)).size, await stat(files[1].path).catch((e) => e.code)], [1, 'ENOENT']);

  await assert.rejects(game.act('send', { agentId: id, prompt: withFiles('Two', files.slice(1, 2)) }), refusal(409, 'The file b.txt is not on this machine any more. Attach it again'));
  await tell('send', { agentId: id, prompt: withFiles('Three', files.slice(2)) });
  await rm(files[2].path); // somebody tidied up by hand
  await paseo((p) => { p.offline = false; });
  await until(async () => (await fate()) === 'delivered,refused');
  assert.deepEqual((await said(id)).map((text) => text.split('\n')[0]), ['One'], 'never without its files');
  assert.doesNotMatch(await readFile(join(root, 'home/world.json'), 'utf8'), /uploads/);
});

test('a question for a scout brings files too, and the map names them', async () => {
  const file = await upload('export.zip', 'zip', 'application/zip');
  const { agent, study } = await research(withFiles('', [file]));
  assert.deepEqual([study.question, agent.title], ['export.zip', 'Scout: export.zip']);
  assert.ok((await read()).agents[0].prompt.includes(file.path));
  await writeNotes(study);
  await say(agent.id, reply('m1', 'Read it.'));
  assert.equal((await game.state()).finds[0].question, 'export.zip');
  // What the version before attachments takes is the limit: it would refuse a longer one that still waits.
  const { id } = await scoutOf(), words = 4000 - withFiles('x', [file]).length + 1;
  await assert.rejects(game.act('unit/research', { id, question: withFiles('x'.repeat(words + 1), [file]) }), { status: 400 });
  const longest = withFiles('x'.repeat(words), [file]);
  assert.equal(longest.length, 4000);
  await tell('unit/research', { id, question: longest });
  assert.ok((await read()).logs[agent.id].at(-1).text.startsWith(longest));
});

test('a file an agent may have stays, whatever becomes of later messages with it', async () => {
  const { governor: { id } } = await town('Keystone');
  const file = await upload('export.zip', 'zip'), prompt = withFiles('/compact', [file]);
  const gone = async () => {
    await game.act('upload/drop', { id: file.id });
    return !(await stat(file.path).catch(() => null));
  };
  // Nobody can say whether this one arrived. The player edits it, and sends it again while Paseo is away.
  await paseo((p) => { p.mute = ['send', 'after']; });
  await tell('send', { agentId: id, prompt });
  await until(async () => (await fate()) === 'unsure');
  const [first] = (await game.state()).messages;
  await game.act('message/drop', { id: first.id });
  await paseo((p) => { p.mute = null; p.offline = true; });
  await tell('send', { agentId: id, prompt: withFiles('Again', [file]) });
  const again = (await game.state()).messages.at(-1);
  assert.deepEqual(await takers(file), [first.id, again.id]);
  await game.act('message/drop', { id: again.id });
  assert.deepEqual([await takers(file), await gone()], [[first.id], false]);

  // The same with one that is sent again after nobody could say.
  const other = await upload('b.txt', 'b');
  await paseo((p) => { p.mute = ['send', 'after']; p.offline = false; });
  await tell('send', { agentId: id, prompt: withFiles('/compact', [other]) });
  await until(async () => (await fate()) === 'unsure');
  await paseo((p) => { p.mute = null; p.offline = true; });
  const [doubt] = (await game.state()).messages;
  assert.equal((await game.act('message/again', { id: doubt.id })).state, 'waiting');
  await game.settled();
  await game.act('message/drop', { id: doubt.id });
  assert.deepEqual(await takers(other), [doubt.id]);

  // A later message with the lines of a delivered one, for example copied from it.
  await paseo((p) => { p.offline = false; });
  const third = await upload('c.txt', 'c');
  await tell('send', { agentId: id, prompt: withFiles('Look', [third]) });
  await paseo((p) => { p.offline = true; });
  await tell('send', { agentId: id, prompt: withFiles('Look again', [third]) });
  await game.act('message/drop', { id: (await game.state()).messages.at(-1).id });
  await game.act('upload/drop', { id: third.id });
  assert.equal(await readFile(third.path, 'utf8'), 'c');
});

test('files of a message that the version before attachments took are kept too', async () => {
  const { governor: { id } } = await town('Keystone'), file = await upload('a.txt', 'a');
  await paseo((p) => { p.offline = true; });
  await tell('send', { agentId: id, prompt: withFiles('One', [file]) });
  const note = join(root, 'uploads', file.id + '.json');
  await writeFile(note, JSON.stringify({ ...JSON.parse(await readFile(note, 'utf8')), takers: [] }));
  open();
  assert.equal((await takers(file)).length, 1);
});

test('a message has ten files at most, whoever sends it', async () => {
  const { governor: { id } } = await town('Keystone'), file = await upload('a.txt', 'a');
  await tell('send', { agentId: id, prompt: withFiles('Ten', Array(10).fill(file)) });
  await assert.rejects(game.act('send', { agentId: id, prompt: withFiles('Eleven', Array(11).fill(file)) }), refusal(400, 'A message can have 10 files. Put the others in another one'));
  assert.equal((await said(id)).length, 1);
});

test('only a file that is really here is shown as one', async () => {
  const { governor: { id } } = await town('Keystone'), file = await upload('a.txt', 'a');
  const fake = { ...file, path: '/etc/' + file.id + '/a.txt' };
  const from = (body) => ({ type: 'user_message', messageId: randomUUID(), text: `From Harbor (${uuid().slice(0, 8)}), 12:00:01Z:\n${body}` });
  await say(id, from(withFiles('Look', [fake])), from(withFiles('And here', [file, fake])));
  const [first, second] = await game.activity(id);
  assert.deepEqual([first.text, first.files], [withFiles('Look', [fake]), undefined]);
  assert.deepEqual([second.text, second.files.map((f) => f.id)], [withFiles('And here', [fake]), [file.id]]);
});

const heard = async (townId) => {
  const { governor } = (await game.state()).towns.find((t) => t.id === townId);
  return [governor.unread, governor.more, governor.read];
};

test('what the player has read of a governor is kept, and calls off the map\'s call for it', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  await say(id, reply('m1', 'Surveying.'), reply('m2', 'The ground is good.'));
  assert.deepEqual(await heard(townId), [2, 1, null]);
  await game.act('read', { agentId: id, key: 'm1' });
  assert.deepEqual(await heard(townId), [1, 0, 'm1'], 'the report itself is still to come');
  assert.equal((await game.state()).attention.filter((a) => a.type === 'report').length, 1);
  await game.act('read', { agentId: id, key: 'm2' });
  assert.deepEqual(await heard(townId), [0, 0, 'm2']);
  assert.equal((await game.state()).attention.filter((a) => a.type === 'report').length, 0);

  await say(id, reply('m3', 'One more thing.'));
  await game.act('read', { agentId: id, key: 'm1' }); // an older page, or one that is slow
  await game.act('read', { agentId: id, key: 'nothing it said' });
  await game.act('read', { agentId: id, key: { odd: 1 } });
  open();
  assert.deepEqual(await heard(townId), [1, 0, 'm2']);
  // A screenshot is nothing to read.
  await say(id, reply('p1', '\n\n![Image](file:///home/x/.paseo/a.webp)\n\n'));
  assert.deepEqual(await heard(townId), [1, 1, 'm2']);
});

test('dismissing a call on the map or writing does not make anything read that was never shown', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  await say(id, reply('m1', '**Shall I delete the old table?**'), reply('m2', 'The last check is still running.'));
  await game.act('ack', { id: (await game.state()).attention.find((a) => a.type === 'report').id });
  assert.deepEqual(await heard(townId), [2, 1, null], 'the map showed the last one, and not the question before it');
  await tell('send', { agentId: id, prompt: 'Good', answers: null });
  await say(id, reply('m3', 'Going on.'));
  assert.deepEqual(await heard(townId), [3, 2, null]);
  await tell('send', { agentId: id, prompt: 'Fine', answers: 'm3' });
  assert.equal((await heard(townId))[0], 3);

  // What a message overtook is off the map's list once it is read, wherever that is.
  const calls = async () => (await game.state()).attention.filter((a) => a.type === 'report').map((a) => a.id.split(':').at(-1));
  await say(id, reply('m4', 'Look at this.'));
  await game.state();
  await tell('send', { agentId: id, prompt: 'Wait', answers: null });
  assert.deepEqual(await calls(), ['m4']);
  await game.act('read', { agentId: id, key: 'm3' });
  assert.deepEqual(await calls(), ['m4']);
  await game.act('read', { agentId: id, key: 'm4' });
  assert.deepEqual([await calls(), (await heard(townId))[0]], [[], 0]);
});

test('when more was said than a conversation keeps, all of it is new', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  await say(id, reply('m0', 'Surveying.'));
  await game.state();
  await game.act('read', { agentId: id, key: 'm0' });
  await say(id, ...Array.from({ length: 75 }, (_, n) => reply('n' + n, 'Step ' + n)));
  assert.deepEqual(await heard(townId), [60, 59, 'm0']);
});

test('towns from before the map knew what was read: old things count as read, an open report does not', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  await say(id, reply('m1', 'Surveying.'), reply('m2', 'The ground is good.'));
  await game.state();
  const file = join(root, 'home/world.json');
  const before = async (acks) => {
    game.close();
    await game.settled();
    const world = JSON.parse(await readFile(file, 'utf8'));
    for (const field of ['read', 'spoken']) delete world.towns[0].governor[field];
    await writeFile(file, JSON.stringify({ ...world, acks }) + '\n');
    open();
  };
  await before([]);
  assert.deepEqual(await heard(townId), [1, 0, 'm1']);
  await before(['report:' + id + ':m2']);
  assert.deepEqual(await heard(townId), [0, 0, 'm2']);
});

test('a report that is read while workers are busy does not call for the player later', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  const busy = await worker(id, 'Batched reads');
  await say(id, reply('m1', 'One worker is on it.'));
  await game.state();
  await game.act('read', { agentId: id, key: 'm1' });
  await game.act('read', { agentId: busy, key: 'x' }); // a worker's words are never news
  await change(busy, { status: 'idle' });
  const s = await game.state();
  assert.deepEqual([s.towns[0].governor.unread, s.attention.filter((a) => a.type === 'report')], [0, []]);
  assert.deepEqual(await heard(townId), [0, 0, 'm1']);
});

test('a conversation says when things were said, as far as anybody can know, and who else wrote', async () => {
  const { governor: { id } } = await town('Keystone'), harbor = await town('Harbor');
  await say(id, reply('m1', 'Surveying.'));
  await game.state();
  const first = clock;
  // Two things are said while nobody looks. Paseo tells when the last one was, and nothing about the other.
  clock += 5 * HOUR;
  await say(id, reply('m2', 'Halfway.'), reply('m3', 'Done.'));
  const last = clock;
  clock += HOUR;
  await game.state();
  await say(id, { type: 'user_message', messageId: 'u1', text: `From Harbor (${harbor.governor.id}), 12:00:00Z:\nCan you help?`.replace(harbor.governor.id, harbor.governor.id.slice(0, 8)) });
  await paseo((p) => { p.agents.find((a) => a.id === id).status = 'running'; });
  await tell('send', { agentId: id, prompt: 'Thanks', messageId: letter() });
  const sent = clock, said = await game.activity(id);
  assert.deepEqual(said.map((m) => [m.key, m.at]).slice(0, 3), [['m1', first], ['m2', undefined], ['m3', last]]);
  assert.deepEqual(said.find((m) => m.key === 'u1').from, { town: harbor.id, name: harbor.governor.name });
  assert.equal(said.at(-1).at, sent);
  await game.state();
  open();
  assert.deepEqual((await game.activity(id)).map((m) => m.at), said.map((m) => m.at), 'kept over a restart');
});

const governorOf = async (townId) => (await game.state()).towns.find((t) => t.id === townId).governor;
const naming = (text) => /\n\n\[Map\] Your name is ([^.]+)\./.exec(text)?.[1];

test('a governor has a name and a face from the start, and knows its name', async () => {
  const { id: townId, governor } = await town('Keystone'), other = await town('Harbor');
  assert.ok(governor.name && governor.face);
  assert.ok(other.governor.name !== governor.name && other.governor.face !== governor.face);
  const [{ prompt }] = (await read()).agents;
  assert.doesNotMatch(prompt, /care level/);
  assert.ok(prompt.startsWith(`You are ${governor.name}, the governor of Keystone, a town`));
  assert.match(prompt, /10 unarchived workers is a guideline to keep your context small\. Go up to about 15 only for small tasks that need little attention\. Prefer fewer; archive workers as soon as you accept their results\./);
  await tell('order', { townId, prompt: 'Build it' });
  assert.deepEqual(await said(governor.id), ['Build it\n\n[Map] Care: standard.'], 'the charter already told it');
  assert.match(await readFile(join(root, 'home/towns.md'), 'utf8'), new RegExp(`## Keystone\n- Governor: ${governor.name}, agent ID ${governor.id}\n`));
  open();
  assert.deepEqual([(await governorOf(townId)).name, (await governorOf(townId)).face], [governor.name, governor.face]);
});

test('a new name is unique, and its governor hears it with the next message that arrives', async () => {
  const { id: townId, governor: { id, name: first, face } } = await town('Keystone'), other = await town('Harbor');
  await assert.rejects(game.act('governor/rename', { townId, name: other.governor.name.toUpperCase() }), { status: 409 });
  for (const name of ['', '   ', '7', 'x'.repeat(25), 'A\nB: c', '# Ada']) await assert.rejects(game.act('governor/rename', { townId, name }), { status: 400 }, name);
  await assert.rejects(game.act('governor/rename', { townId, name: 'Ada', face: 'nobody' }), { status: 400 });
  await game.act('governor/rename', { townId, name: '  Ada   Lou ' });
  assert.deepEqual([(await governorOf(townId)).name, (await governorOf(townId)).face], ['Ada Lou', face]);
  assert.match(await readFile(join(root, 'home/towns.md'), 'utf8'), /Governor: Ada Lou, agent ID/);

  // A command stays as typed. The first real message tells, and one that is lost on the way does not count.
  await tell('send', { agentId: id, prompt: '/compact' });
  await paseo((p) => { p.refuse = 'send'; });
  await tell('send', { agentId: id, prompt: 'Lost' });
  await until(async () => (await fate()).endsWith('refused'));
  await paseo((p) => { p.refuse = null; });
  await tell('order', { townId, prompt: 'Build it' });
  await tell('order', { townId, prompt: 'And this' });
  assert.deepEqual((await said(id)).map(naming), [undefined, 'Ada Lou', undefined]);
  assert.match((await said(id))[1], /^Build it\n\n\[Map\] Care: standard\.\n\n\[Map\] Your name is Ada Lou\.[^\n]*$/);
  await game.act('governor/rename', { townId, name: first });
  await tell('send', { agentId: id, prompt: 'Hello' });
  assert.equal(naming((await said(id)).at(-1)), first);

  const busy = await worker(id, 'Batched reads');
  await game.state();
  await game.act('governor/rename', { townId, name: 'Ada' });
  await tell('send', { agentId: busy, prompt: 'Go on' });
  assert.equal(naming((await said(busy))[0]), undefined, 'a worker is somebody else');
});

test('a governor from before hears its name, its town’s and the rules in one passage, and each of them once', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  await game.act('town/rename', { townId, name: 'Harbor' });
  await game.act('governor/rename', { townId, name: 'Ada' });
  game.close();
  await game.settled();
  const file = join(root, 'home/world.json'), old = JSON.parse(await readFile(file, 'utf8'));
  for (const field of ['knows', 'knowsStaffing', 'knowsHands']) delete old.towns[0].governor[field];
  await writeFile(file, JSON.stringify(old) + '\n');
  open();
  await tell('order', { townId, prompt: 'Fix it' });
  await tell('send', { agentId: id, prompt: 'Thanks' });
  const [first, second] = await said(id), passages = first.split('\n\n');
  assert.deepEqual([passages.length, passages[0], passages[1], second], [3, 'Fix it', '[Map] Care: standard.', 'Thanks']);
  assert.match(passages[2], /^\[Map\] This town is called "Harbor" now\. Your name is Ada\. .* A message without a care level .* 10 unarchived workers is a guideline .* `node civ\.mjs help` in .* This needs no answer\.$/);
  assert.equal(first.split('[Map]').length, 3);
  // Later only what is new, and nothing about how to work.
  await game.act('town/rename', { townId, name: 'Ridge' });
  await game.act('governor/rename', { townId, name: 'Bea' });
  await tell('send', { agentId: id, prompt: 'And now?' });
  assert.match((await said(id)).at(-1), /^And now\?\n\n\[Map\] This town is called "Ridge" now\. Your name is Bea\. (?!.*(care level|guideline|civ\.mjs)).* This needs no answer\.$/);
});

test('towns from before names get them once, and an older version in between changes nothing', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  game.close();
  await game.settled();
  const file = join(root, 'home/world.json'), saved = async () => JSON.parse(await readFile(file, 'utf8'));
  const old = await saved();
  for (const field of ['name', 'face', 'knows']) delete old.towns[0].governor[field];
  await writeFile(file, JSON.stringify(old) + '\n');
  open();
  const { name, face } = await governorOf(townId);
  assert.ok(name && face);
  await tell('send', { agentId: id, prompt: 'Hello' });
  assert.equal(naming((await said(id))[0]), name, 'it runs already, so a message tells it');

  game.close();
  await game.settled();
  await writeFile(file, JSON.stringify(await saved())); // the version before writes back whatever it loaded
  open();
  assert.deepEqual([(await governorOf(townId)).name, (await governorOf(townId)).face], [name, face]);
  await tell('send', { agentId: id, prompt: 'Again' });
  assert.equal(naming((await said(id)).at(-1)), undefined);
});

test('an existing governor hears the worker guideline once, even when delivery is confirmed after a restart', async () => {
  const { id: townId, governor: { id } } = await town('Keystone');
  game.close();
  await game.settled();
  const file = join(root, 'home/world.json'), saved = async () => JSON.parse(await readFile(file, 'utf8'));
  const old = await saved();
  delete old.towns[0].governor.knowsStaffing;
  await writeFile(file, JSON.stringify(old) + '\n');
  open();

  await tell('send', { agentId: id, prompt: '/compact' });
  const busy = await worker(id, 'A small chore');
  await game.state();
  await tell('send', { agentId: busy, prompt: 'Go on' });
  assert.deepEqual(await said(busy), ['Go on']);

  await paseo((p) => { p.refuse = 'send'; });
  await tell('send', { agentId: id, prompt: 'Not delivered' });
  await until(async () => (await fate()).endsWith('refused'));
  await paseo((p) => { p.refuse = null; p.mute = ['send', 'after']; p.fail = 'logs ' + id; });
  await tell('order', { townId, prompt: 'Rename the example' });
  assert.ok((await fate()).endsWith('checking'));
  game.close();
  await game.settled();
  await paseo((p) => { p.mute = null; p.fail = null; });
  open();
  await until(async () => (await fate()).endsWith('delivered'));
  const first = (await said(id))[1].split('\n').filter(Boolean);
  assert.deepEqual(first, [
    'Rename the example',
    '[Map] Care: standard.',
    '[Map] A message without a care level belongs to the order you are on and keeps its level. If it is a new order, treat it as standard. 10 unarchived workers is a guideline to keep your context small. Go up to about 15 only for small tasks that need little attention. Prefer fewer; archive workers as soon as you accept their results. This needs no answer.',
  ]);

  game.close();
  await game.settled();
  await writeFile(file, JSON.stringify(await saved())); // older versions write back the whole world
  open();
  await tell('send', { agentId: id, prompt: 'Again' });
  assert.deepEqual((await said(id)).map((text) => text.split('\n')[0]), ['/compact', 'Rename the example', 'Again']);
  assert.equal((await said(id)).at(-1), 'Again');
});

test('HTTP: files, traversal, origins and errors', async (t) => {
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const handle = createHandler({ game, port, log() {} });
  const origin = 'http://127.0.0.1:' + port;
  // fetch() rewrites paths and forbids some headers, so ask in the raw.
  const ask = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path, method, headers, agent: false }, async (res) => {
      const parts = [];
      for await (const part of res) parts.push(part);
      resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) });
    });
    req.on('error', reject);
    req.end(body);
  });
  const post = (path, body, headers) => ask(path, {
    method: 'POST', body, headers: { origin, 'content-type': 'application/json', ...headers },
  });

  const file = await ask('/world.js', { headers: { 'accept-encoding': 'gzip' } });
  assert.match(file.headers['content-type'], /^text\/javascript/);
  assert.deepEqual(gunzipSync(file.body), await readFile(new URL('./public/world.js', import.meta.url)));
  assert.equal((await ask('/world.js', { headers: { 'if-none-match': file.headers.etag } })).status, 304);
  assert.equal((await ask('/')).headers['content-type'], 'text/html; charset=utf-8');
  for (const path of ['/../game.mjs', '/%2e%2e/game.mjs', '/..%2fpackage.json', '/vendor/..%2f..%2fpackage.json', '/%00.js', '/%', '/vendor'])
    assert.equal((await ask(path)).status, 404, path);

  assert.equal((await ask('/api/state', { headers: { origin: 'http://evil.example' } })).status, 403);
  assert.equal((await ask('/api/state', { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await ask('/api/state', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await post('/api/turn', '{}', { origin: 'http://evil.example' })).status, 403);
  assert.equal((await post('/api/turn', '{}', { 'content-type': 'text/plain' })).status, 403);
  assert.equal((await ask('/api/turn', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);

  const { turn, explored } = JSON.parse((await ask('/api/state')).body);
  const packed = JSON.parse((await ask('/api/state?packed')).body);
  assert.deepEqual(new Set(unpack(packed.explored)), new Set(explored));
  const part = async (since) => { const { at, since: from, now, ...parts } = JSON.parse((await ask('/api/state?packed&since=' + since)).body); return { from, parts }; };
  assert.deepEqual(await part(packed.at), { from: packed.at, parts: {} }, 'nothing is new');
  assert.equal((await part('older.1')).parts.explored, packed.explored, 'all of it, for a page from before a restart');
  assert.deepEqual(JSON.parse((await post('/api/turn', '{}')).body), { ok: true });
  assert.equal(JSON.parse((await ask('/api/state')).body).turn, turn + 1);
  assert.deepEqual((await part(packed.at)).parts, { turn: turn + 1 });
  const lost = await post('/api/order', JSON.stringify({ townId: 'x', prompt: 'Hi' }));
  assert.deepEqual([lost.status, JSON.parse(lost.body)], [404, 'That town no longer exists']);
  for (const body of ['', '[]', 'null', '{']) assert.equal((await post('/api/turn', body)).status, 400);
  assert.equal((await post('/api/constructor', '{}')).status, 404);
  assert.equal((await post('/api/send', JSON.stringify({ prompt: 'x'.repeat(200_000) }))).status, 413);
});

test('the longest message arrives whole, also in letters that take the most room', async () => {
  const { governor } = await town('Keystone'), prompt = '語'.repeat(MAX_LENGTH.prompt);
  await game.act('send', { agentId: governor.id, prompt });
  await until(async () => (await game.state()).messages.every((m) => m.state === 'delivered'));
  assert.ok(JSON.stringify((await read()).logs[governor.id]).includes(prompt));
});
