// reads: deploy/stand-in/courier, public/, access-owner.mjs
// City states: what stands on the map, who gets to read what was written outside, and that Courier is only ever looked at.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAccess } from './access.mjs';
import { digest, machineHeaders, openAccess, secret } from './access-store.mjs';
import { createHandler } from './app.mjs';
import { headOf, openCourier } from './cities.mjs';
import { cityRoutes, movers } from './public/motion.js';
import { borders, distance, generate, habitable, key } from './public/world.js';
import { inlinePaseo, openStage, until } from './testing.mjs';

inlinePaseo();
const STRANGE = 'zebra-crossing-9417', ROOM = 'ch_111111111111111111111111', MINUTE = 60_000;
const id = (n) => 'ms_' + String(n).padStart(24, '0');
const ENTRY = { id: 'city-beaconbot', name: 'Beaconbot', what: 'Another agent', asks: 'Petra', home: '.courier-test', profile: 'owner', room: ROOM, since: '2027-02-01', until: '2027-03-25' };

/** A town, an entry for a city state in the file, and a Courier that says what it is told. */
async function fixture(t, { messages, entry = {}, protect = true, open = {} } = {}) {
  const stage = await openStage(), governor = await stage.town('Harbor Crossing'), town = (await stage.game.state()).towns[0], dir = join(stage.root, 'courier');
  mkdirSync(dir);
  const program = join(dir, 'courier'), data = join(dir, 'courier.json'), file = join(stage.home, 'cities.json');
  symlinkSync(join(import.meta.dirname, 'deploy/stand-in/courier'), program);
  const at = (ago) => stage.clock - ago * MINUTE;
  const load = () => JSON.parse(readFileSync(data, 'utf8')), save = (all) => writeFileSync(data, JSON.stringify(all));
  save({ calls: true, messages: (messages ?? (() => [
    { id: id(1), mine: false, at: at(300), text: `Hello from ${STRANGE}` },
    { id: id(2), mine: true, at: at(200), text: 'Town: Harbor Crossing\nReply wanted: yes\n\nWhich builds?' },
    { id: id(3), mine: false, at: at(100), text: `**Approved: ${STRANGE}**\n\n**Your decisions**\n- **Shall we?**\n  - Yes (suggested)` },
  ]))(at) });
  if (entry) writeFileSync(file, JSON.stringify({ cities: [{ ...ENTRY, townId: town.id, ...entry }] }));
  const options = { courier: program, ...open };
  stage.open(options);
  const f = {
    stage, governor, town, file, at, load,
    change: (more) => save({ ...load(), ...more }),
    say: (...more) => save({ ...load(), messages: [...load().messages, ...more] }),
    calls: () => { try { return readFileSync(join(dir, 'courier.calls'), 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } },
    city: async () => (await stage.game.state()).cities[0],
    /** Lets the map look, and returns how things stand then. */
    async look(minutes = 0) {
      stage.clock += minutes * MINUTE;
      await stage.game.state();
      await stage.game.settled();
      return f.city();
    },
    again: () => stage.open(options),
  };
  t.after(() => stage.close());
  if (protect === null) return f;
  const access = createAccess(stage.home), ledger = openAccess(stage.home), logged = [];
  let handle, cookie;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  handle = createHandler({ game: stage.game, port, access, log: (...words) => logged.push(words.join(' ')) });
  t.after(() => { server.closeAllConnections(); server.close(); ledger.close(); access.close(); });
  if (protect) {
    const token = secret();
    assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: '0x' + 'a1'.repeat(20), generation: ledger.current().generation }, true));
    cookie = 'civ-session=' + token;
  }
  return Object.assign(f, {
    logged,
    async ask(path, body = { id: ENTRY.id }, headers = {}) {
      const response = await fetch(origin + '/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie && { Cookie: cookie }), ...headers }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json() };
    },
    state: async (headers = { Cookie: cookie }) => (await fetch(origin + '/api/state', { headers })).json(),
  });
}

test('the lines at the head of a message', () => {
  for (const [text, town, wanted] of [
    ['Town: Candle Reach\nReply wanted: yes\n\nHello', 'Candle Reach', true], ['\n Town: Candle Reach \r\nHello', 'Candle Reach', false], ['Hello\nTown: Candle Reach', null, false],
    ['Reply wanted: yes', null, true], ['Reply wanted: yes, please approve', null, false], ['Town: ' + 'x'.repeat(61), null, false], ['# Town: Keystone', null, false], ['', null, false],
  ]) assert.deepEqual(headOf(text), { town, wanted }, JSON.stringify(text));
});

test('it stands on free land apart from the towns, always in the same place, and no town is pushed aside', async (t) => {
  const f = await fixture(t, { protect: null }), { stage } = f, first = await f.city(), state = await stage.game.state(), world = generate(state.land);
  assert.ok(state.explored.includes(key(first.q, first.r)));
  assert.ok(distance(first, f.town) >= 5 && distance(first, f.town) <= 9, 'near the town that talks to it');
  assert.ok(cityRoutes(state, world)[0].path.length > 1);
  f.again();
  const { q, r } = await f.city();
  assert.deepEqual([q, r], [first.q, first.r]);
  // Nobody can found a town beside it.
  await stage.game.act('train', { townId: f.town.id, type: 'settler' });
  const settler = (await stage.game.state()).units.find((u) => u.type === 'settler');
  await assert.rejects(stage.game.act('found', { id: settler.id, q, r, name: 'Too near', charter: 'x', regions: [], newProject: true }), /Too close to Beaconbot/);
  // An older version that knew nothing of it put a town there: the city state moves.
  const other = JSON.parse(readFileSync(f.file, 'utf8'));
  Object.assign(other.cities[0], { q: f.town.q, r: f.town.r });
  writeFileSync(f.file, JSON.stringify(other));
  const moved = await f.city(), towns = (await stage.game.state()).towns;
  assert.ok(distance(moved, f.town) >= 5);
  assert.deepEqual([towns[0].q, towns[0].r], [f.town.q, f.town.r]);
});

test('it has a small land that never grows, no town is founded on it or grows into it, and none loses land to it', async (t) => {
  const f = await fixture(t, { protect: null }), { stage } = f, world = generate((await stage.game.state()).land);
  const lands = async () => { const { towns, cities } = await stage.game.state(); return { towns, cities, held: borders(world, towns, cities), alone: borders(world, towns) }; };
  const its = (held) => [...held].filter(([, id]) => id === ENTRY.id).map(([k]) => k).sort();
  const first = await lands(), [city] = first.cities, ground = its(first.held);
  assert.ok(ground.includes(key(city.q, city.r)) && ground.length <= 7 && ground.every((k) => distance(world.tiles.get(k), city) <= 1), ground.join(' '));
  for (const [k, id] of first.alone) assert.equal(first.held.get(k), id);
  // The town grows as far as it can, and somebody outside writes a lot.
  first.towns[0].improvements = Array.from({ length: 40 }, () => ({ status: 'done', q: f.town.q, r: f.town.r }));
  assert.deepEqual(its(borders(world, first.towns, first.cities)), ground);
  f.say(...Array.from({ length: 30 }, (_, n) => ({ id: id(100 + n), mine: false, at: f.at(1), text: 'More' })));
  await f.look(10);
  assert.deepEqual(its((await lands()).held), ground);
  // Four hexes are enough between towns, but here the land would touch.
  await stage.game.act('train', { townId: f.town.id, type: 'settler' });
  const settler = (await stage.game.state()).units.find((u) => u.type === 'settler');
  const near = [...world.tiles.values()].find((h) => habitable(h) && distance(h, city) === 4 && distance(h, f.town) >= 4);
  await assert.rejects(stage.game.act('found', { id: settler.id, q: near.q, r: near.r, name: 'Too near', charter: 'x', regions: [], newProject: true }), /Too close to Beaconbot/);
  // An older version let a town come that near. The town keeps what it has and the city state its place, with what is free.
  const beside = [...world.tiles.values()].find((h) => habitable(h) && distance(h, f.town) === 4 && distance(h, city) > 6);
  const file = JSON.parse(readFileSync(f.file, 'utf8'));
  Object.assign(file.cities[0], { q: beside.q, r: beside.r });
  writeFileSync(f.file, JSON.stringify(file));
  await f.city();
  const close = await lands();
  assert.deepEqual([close.cities[0].q, close.cities[0].r], [beside.q, beside.r]);
  assert.ok(its(close.held).includes(key(beside.q, beside.r)));
  for (const [k, id] of close.alone) assert.equal(close.held.get(k), id);
});

test('a question stays open until a message says that it replies to it', async (t) => {
  const f = await fixture(t), city = await f.look();
  assert.deepEqual([city.link.state, city.count, city.news, city.waiting], ['ok', 3, 2, { count: 1, since: f.at(200) }], 'they wrote since, which is no reply');
  let { body } = await f.ask('cities/read');
  assert.deepEqual(body.messages.map((m) => [m.mine, m.towns, m.asked, m.repliedAt]), [[false, [], false, null], [true, [f.town.id], true, null], [false, [], false, null]]);
  assert.ok(!JSON.stringify(body).includes('did:key'), 'nor who somebody is by key');
  f.say({ id: id(4), mine: true, at: f.at(1), text: 'Reminder', replyTo: id(2) }, { id: id(5), mine: false, at: f.at(0), text: 'Town: Nowhere\nThree of them', replyTo: id(2) });
  assert.equal((await f.look(6)).waiting, null);
  ({ body } = await f.ask('cities/read'));
  assert.equal(body.messages[1].repliedAt, body.messages.at(-1).at);
  assert.deepEqual(body.messages.at(-1).towns, [], 'a town that is none');
  // What the player has seen is not new any more, on no device.
  assert.equal((await f.ask('cities/seen', { id: ENTRY.id, at: body.messages.at(-1).at })).status, 200);
  assert.equal((await f.city()).news, 0);
  f.again();
  assert.equal((await f.look()).news, 0);
});

test('messages from before the agreed lines count by what the entry says of them', async (t) => {
  const f = await fixture(t, { messages: (at) => [{ id: id(1), mine: true, at: at(50), text: '# Two jobs' }], entry: { marks: { [id(1)]: { towns: ['harbor crossing'], waits: true } } } });
  assert.equal((await f.look()).waiting.count, 1);
  assert.deepEqual((await f.ask('cities/read')).body.messages[0].towns, [f.town.id]);
});

test('what was written outside goes into the one answer to the signed-in page and nowhere else, whatever goes wrong', async (t) => {
  const f = await fixture(t), { stage } = f;
  await f.look();
  assert.ok(JSON.stringify((await f.ask('cities/read')).body).includes(STRANGE));
  const everywhere = async () => [
    JSON.stringify([await f.state(), await f.state(machineHeaders(stage.home)), await stage.game.hands({ action: 'state' }), stage.logged, f.logged, (await stage.read()).logs]),
    ...readdirSync(stage.home, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), 'utf8')),
  ];
  for (const fail of [undefined, 'busy', 'crash', 'garbage', 'unavailable', 'something-else-9417']) {
    f.change({ fail });
    const city = await f.look(70);
    assert.equal(city.link.state, fail ? 'lost' : 'ok', String(fail));
    assert.equal(city.count, 3, 'what was known stays');
    for (const text of await everywhere()) assert.ok(!text.includes(STRANGE) && !text.includes('9417'), String(fail));
  }
  const { decisions, reports, attention } = await stage.game.state();
  assert.deepEqual([decisions, reports], [[], []], 'it is no card and no report');
  assert.ok(!attention.some((a) => /Beaconbot/.test(a.title)));
});

test('nobody else gets to it', async (t) => {
  const open = await fixture(t, { protect: false });
  await open.look();
  for (const path of ['cities/read', 'cities/seen']) assert.equal((await open.ask(path)).status, 403, 'a map without an owner');
  const f = await fixture(t);
  await f.look();
  assert.equal((await f.ask('cities/read', undefined, { Cookie: '' })).status, 401);
  assert.equal((await f.ask('cities/read', undefined, { Cookie: '', ...machineHeaders(f.stage.home) })).status, 401, 'the key of the machine is not enough');
  assert.equal((await f.ask('cities/read', undefined, { Origin: 'http://elsewhere.example' })).status, 403);
  assert.equal((await f.ask('cities/read', { id: 'city-other' })).status, 404);
  for (const action of ['cities/read', 'cities/seen', 'city/read']) await assert.rejects(f.stage.game.hands({ action, body: { id: ENTRY.id }, by: f.governor, order: 'Show me' }), /not available/);
  for (const path of ['city/add', 'city/remove']) assert.equal((await f.ask(path, { cityId: ENTRY.id }, { 'X-Civ-Map': 'huge' })).status, 403, 'pages cannot add or remove one');
});

test('Courier is only looked at, rarely, one call after the other, and the map never waits for it', async (t) => {
  const f = await fixture(t, { protect: null }), { stage } = f;
  f.change({ wait: 700 });
  assert.equal((await f.city()).link.state, 'looking', 'the state is there before Courier has answered');
  await stage.game.settled();
  for (let i = 0; i < 4; i++) await f.look(1);
  assert.deepEqual(f.calls().map((c) => c.args.join(' ')), ['list --profile owner', `read ${ROOM} --limit 100 --profile owner`]);
  assert.ok(f.calls().every((c) => c.home === join(homedir(), '.courier-test') && c.env.length <= 5), 'and nothing of the environment of the app');
  f.change({ wait: 0 });
  await f.look(2);
  assert.equal(f.calls().length, 3, 'after five minutes it reads again');
  // While it fails, the time between two looks grows.
  f.change({ fail: 'unavailable' });
  const known = await f.look(6), before = f.calls().length;
  assert.deepEqual([known.link.state, known.link.why, known.count], ['lost', 'unavailable', 3]);
  assert.ok(known.link.at < known.link.tried);
  for (let i = 0; i < 60; i++) await f.look(1);
  assert.ok(f.calls().length - before <= 4, String(f.calls().length - before));
  f.change({ fail: undefined });
  assert.equal((await f.look(61)).link.state, 'ok');
  assert.ok(f.calls().every((c) => ['list', 'read'].includes(c.args[0])));
});

test('one that hangs is ended, and the program that is not there is said so', async (t) => {
  const slow = await fixture(t, { protect: null, entry: null }), courier = openCourier({ program: join(slow.stage.root, 'courier/courier'), patience: 1500 });
  slow.change({ wait: 60_000 });
  await assert.rejects(courier.list(ENTRY), { code: 'slow' });
  slow.change({ wait: 0 });
  assert.equal((await courier.list(ENTRY)).rooms.get(ROOM), 1, 'and the next call has its turn');
  // What it started ends with it, after a timeout and also when the app stops.
  const helper = join(slow.stage.root, 'helper'), note = join(slow.stage.root, 'pid'), alive = () => { try { return !/^State:\s+Z/m.test(readFileSync(`/proc/${readFileSync(note, 'utf8').trim()}/status`, 'utf8')); } catch { return false; } };
  writeFileSync(helper, `#!/bin/sh\nsleep 300 &\necho $! > "${note}"\nwait\n`);
  chmodSync(helper, 0o755);
  await assert.rejects(openCourier({ program: helper, patience: 700 }).list(ENTRY), { code: 'slow' });
  await until(() => !alive(), 'the helper of one that hung');
  rmSync(note);
  const stopped = openCourier({ program: helper, patience: 60_000 }), call = assert.rejects(stopped.list(ENTRY), { code: 'failed' });
  await until(alive, 'the helper to start');
  stopped.close();
  await call;
  await until(() => !alive(), 'the helper of one that was stopped');
  const f = await fixture(t, { protect: null, open: { courier: '/nowhere/courier' } });
  assert.deepEqual([(await f.look()).link.state, (await f.city()).link.why], ['lost', 'missing']);
  const copy = await fixture(t, { protect: null, open: { courier: null } });
  assert.equal((await copy.look()).link.state, 'off', 'a copy of the world asks nobody');
  assert.deepEqual(copy.calls(), []);
  assert.equal(JSON.parse(readFileSync(copy.file, 'utf8')).cities[0].name, 'Beaconbot');
});

test('a restart does not wait for Courier', { timeout: 9000 }, async (t) => {
  const f = await fixture(t, { protect: null });
  f.change({ wait: 30_000 });
  await f.city();
  await f.stage.game.quit();
  assert.deepEqual(f.stage.logged.filter((l) => l.startsWith('city states')), []);
});

test('after its last day it is over, and an entry that is damaged keeps nobody from starting', async (t) => {
  const f = await fixture(t, { protect: null });
  f.stage.clock = Date.parse('2027-03-25T12:00:00Z');
  assert.equal((await f.look()).link.state, 'ok', 'its last day still counts');
  f.stage.clock = Date.parse('2027-03-26T00:00:00Z');
  assert.equal((await f.city()).link.state, 'ended');
  for (const bad of [{ ...ENTRY, townId: f.town.id, home: '../../etc' }, { ...ENTRY, townId: f.town.id, profile: '--watch' }, { ...ENTRY, townId: f.town.id, room: '--profile' }, 7, null]) {
    writeFileSync(f.file, JSON.stringify({ cities: [bad] }));
    f.again();
    assert.deepEqual((await f.stage.game.state()).cities, [], JSON.stringify(bad));
  }
  writeFileSync(f.file, 'no JSON');
  f.again();
  assert.deepEqual((await f.stage.game.state()).cities, []);
});

test('a messenger walks once for each new message, there or back, and nobody for old ones', async (t) => {
  const f = await fixture(t, { protect: null }), { stage } = f, world = generate((await stage.game.state()).land);
  const walking = async (seconds) => movers(await stage.game.state(), world, stage.clock + seconds * 1000).filter((m) => m.type === 'envoy');
  await f.look();
  assert.deepEqual(await walking(5), [], 'all of that was said long ago');
  f.say({ id: id(6), mine: true, at: f.at(-5), text: 'Town: X' }, { id: id(7), mine: false, at: f.at(-6), text: 'Yes' });
  await f.look(6);
  const both = await walking(5), later = await walking(8);
  assert.deepEqual(both.map((m) => m.ref.out), [true, false]);
  assert.ok(Math.hypot(both[0].x - later[0].x, both[0].y - later[0].y) > 0.5, 'it moves');
  assert.deepEqual(await walking(60), [], 'and is gone when it has arrived');
  await f.look(6);
  assert.deepEqual(await walking(5), []);
});

test('a governor adds one on the order of the player, and only a connection that exists', async (t) => {
  const f = await fixture(t, { entry: null, protect: null }), { stage, governor: by } = f, order = 'Put Beaconbot on the map';
  const { id: _, ...entry } = { ...ENTRY, townId: f.town.id }, add = (more, who = by) => stage.game.hands({ action: 'city/add', body: { ...entry, ...more }, by: who, order });
  await assert.rejects(add({ room: 'ch_ffffffffffffffffffffffff' }), /no such room/);
  for (const [more, why] of [[{ home: '.courier/../.ssh' }, /COURIER_HOME/], [{ profile: '--help' }, /profile/], [{ name: 'Harbor Crossing' }, /already/], [{ until: 'soon' }, /until/], [{ sign: 'constructor' }, /sign/], [{ townId: 'town-none' }, /no longer/], [{ command: 'send' }, /not available/]])
    await assert.rejects(add(more), why, JSON.stringify(more));
  f.change({ fail: 'grant-expired' });
  await assert.rejects(add(), (e) => /grant-expired/.test(e.message) && !e.message.includes(STRANGE));
  f.change({ fail: undefined, alone: true });
  await assert.rejects(add(), /Nobody else/);
  f.change({ alone: false });
  symlinkSync('/tmp', join(homedir(), '.courier-link'));
  t.after(() => rmSync(join(homedir(), '.courier-link')));
  await assert.rejects(add({ home: '.courier-link' }), /did not show/);
  await assert.rejects(add({}, 'somebody'), /--by/);
  assert.deepEqual((await stage.game.state()).cities, []);
  const made = await add();
  assert.match(made.summary, /put the city state Beaconbot on the map/);
  const city = await f.look();
  assert.deepEqual([city.id, city.link.state, city.count, city.since], [made.cityId, 'ok', 3, Date.parse('2027-02-01')]);
  // The same room again changes the entry and leaves its place, and what is not given stays.
  const { asks, ...less } = entry;
  assert.equal((await stage.game.hands({ action: 'city/add', body: { ...less, until: '2027-06-01', what: 'New words' }, by, order })).changed, true);
  const now = await f.city();
  assert.deepEqual([now.id, now.q, now.r, now.asks, now.what], [city.id, city.q, city.r, asks, 'New words']);
  assert.deepEqual((await stage.game.hands({ action: 'state' })).state.cities.map((c) => [c.id, c.until]), [[city.id, '2027-06-01']]);
  assert.match((await stage.game.hands({ action: 'city/remove', body: { cityId: city.id }, by, order })).summary, /took the city state Beaconbot off the map/);
  assert.deepEqual((await stage.game.state()).cities, []);
  assert.ok(f.calls().every((c) => ['list', 'read'].includes(c.args[0])));
});
