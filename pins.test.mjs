import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { MAX_PINS, repin } from './public/pins.js';
import { inlinePaseo, openStage, until } from './testing.mjs';

inlinePaseo();
let stage;
before(async () => { stage = await openStage(); stage.open(); });
after(() => stage.close());

const state = () => stage.game.state(), pins = async () => (await state()).pins;
const pin = (id, more) => stage.game.act('pin', { id, ...more });
const archive = (id) => stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { archivedAt: date, updatedAt: date }));
/** A worker of the town of a governor. */
const hire = (governor, id) => stage.paseo((p, date) => {
  const g = p.agents.find((a) => a.id === governor);
  p.agents.push({ ...g, id, name: 'Clock maker', provider: 'omp/x', status: 'running', createdAt: date, updatedAt: date, labels: { 'civ.town': g.labels['civ.town'], 'civ.kind': 'workshop', 'paseo.parent-agent-id': governor } });
  p.logs[id] = [];
});

test('pins come last, before somebody, or down, and nobody stands there twice', () => {
  assert.deepEqual(repin(['a', 'b'], { id: 'c' }), ['a', 'b', 'c']);
  assert.deepEqual(repin(['a', 'b', 'c'], { id: 'c', before: 'a' }), ['c', 'a', 'b']);
  assert.deepEqual(repin(['a', 'b', 'c'], { id: 'a', before: 'c' }), ['b', 'a', 'c']);
  assert.deepEqual(repin(['a', 'b', 'c'], { id: 'a' }), ['b', 'c', 'a']);
  assert.deepEqual(repin(['a', 'b'], { id: 'a', before: 'gone' }), ['b', 'a']);
  assert.deepEqual(repin(['a', 'b'], { id: 'a', on: false }), ['b']);
});

test('a pin outlives a restart and a change of governor, and goes with a worker that is gone', async () => {
  const governor = await stage.town('Keystone'), town = (await state()).towns[0].id, worker = 'a2f5c1de-0b7c-4a55-9d3e-6f1b2c3d4e5f';
  assert.deepEqual(await pins(), []);
  await hire(governor, worker);
  await state();
  await pin(worker);
  await pin(town, { before: worker });
  assert.deepEqual(await pins(), [town, worker]);

  await stage.stop();
  stage.open();
  assert.deepEqual(await pins(), [town, worker]);

  await archive(worker);
  await state();
  assert.deepEqual(await pins(), [town]);

  await stage.paseo((p) => { p.ready = 'I have read the handover.'; });
  await stage.game.act('governor/replace', { townId: town, agentId: governor, name: 'Brann', face: 'portrait12', model: 'omp/anthropic/claude-opus-5-6', backupModels: [] });
  await until(async () => (await state()).towns[0].governor.id !== governor, 'the governor changes');
  assert.deepEqual(await pins(), [town]);
  await pin(town, { on: false });
  assert.deepEqual(await pins(), []);
});

test('nobody who is not there is pinned, and no more than the page has room for', async () => {
  const governor = await stage.town('Harbor'), ids = Array.from({ length: MAX_PINS + 1 }, (_, n) => `a2f5c1de-0b7c-4a55-9d3e-6f1b2c3d4e6${n}`);
  for (const id of [undefined, 7, 'nobody', 'constructor']) await assert.rejects(pin(id), { status: 404 });
  for (const id of ids) await hire(governor, id);
  await state();
  for (const id of ids.slice(0, MAX_PINS)) await pin(id);
  await assert.rejects(pin(ids.at(-1)), { status: 409 });
  await pin(ids[7], { before: ids[0] }); // moving one is no more than before
  assert.deepEqual(await pins(), [ids[7], ...ids.slice(0, 7)]);
});

test('the chancellor stands in front without being pinned, takes no place, and stays down over a restart and a change of name', async () => {
  const chief = async () => (await state()).chancellor?.pinned, full = await pins();
  assert.equal(full.length, MAX_PINS);
  await assert.rejects(pin('chancellor'), { status: 404 }); // nobody holds the office yet
  await writeFile(join(stage.root, 'profile.md'), '---\nname: Merrick\n---\nYou are Merrick.');
  await stage.game.act('chancellor/create', { from: stage.root });
  await stage.game.settled();
  assert.equal(await chief(), true);
  await pin('chancellor', { on: false });
  assert.equal(await chief(), false);

  await stage.stop();
  stage.open();
  await stage.game.act('chancellor/rename', { name: 'Orla' });
  assert.equal(await chief(), false);
  await pin('chancellor');
  assert.equal(await chief(), true);
  assert.deepEqual(await pins(), full);
});
