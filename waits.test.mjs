// Agents whose turn is over although nobody can call them done: they left something running, or nobody can look at them.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, test } from 'node:test';
import { standInDaemon } from './testing-daemon.mjs';
import { inlinePaseo, openStage } from './testing.mjs';
import { openWaits } from './waits.mjs';

inlinePaseo();
let stage;
beforeEach(async () => { stage = await openStage(); });
afterEach(() => stage.close());

const MODEL = 'antigravity/gemini-4-neon';
const town = async () => (await stage.game.state()).towns[0];
/** A worker of this governor, whose turn is over, and what Paseo says that it waits for. */
async function worker(governor, more = {}, words = 'The mill stands.') {
  const id = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id, name: 'Build the mill', provider: MODEL, status: 'running', labels: { 'paseo.parent-agent-id': governor }, workspaceId: 'wks_1', createdAt: date, updatedAt: date });
    p.logs[id] = [{ type: 'user_message', messageId: randomUUID(), text: 'Build the mill' }];
  });
  await stage.game.state();
  await stage.say(id, words);
  await stage.paseo((p) => Object.assign(p.agents.find((a) => a.id === id), more));
  return id;
}
const shell = { waitingOn: 1, backgroundWork: { count: 1, runningCount: 1 } };
const replace = (t, more = {}) => stage.game.act('governor/replace', { townId: t.id, agentId: t.governor.id, name: 'Loamara', face: 'scarf', model: MODEL, ...more });
/** Lets the change go on until it has ended. */
async function through() {
  for (let n = 0; n < 40; n++) {
    await stage.game.settled();
    const t = await town();
    if (!t.handover) return t;
  }
  assert.fail('the change does not end');
}

test('a worker that left something running does not count as working, and a change of governor asks about it', async () => {
  const old = await stage.town(), id = await worker(old, shell);
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  let t = await town();
  assert.deepEqual([t.workers[0].status, t.workers[0].waits.count, t.improvements[0].status, t.improvements[0].rests], ['idle', 1, 'building', true], 'not done either');
  assert.equal(t.handoverBlock, null);
  assert.deepEqual(t.handoverAsks.about.map((a) => [a.id, a.waits.count]), [[id, 1]]);
  await assert.rejects(replace(t), { status: 409, message: /still runs/ });
  await assert.rejects(replace(t, { despite: 'something else' }), { status: 409 });
  assert.equal((await town()).handover, null);
  await replace(t, { despite: t.handoverAsks.mark });
  t = await through();
  assert.equal(t.handoverError, null);
  assert.notEqual(t.governor.id, old);
  assert.deepEqual(t.workers.map((w) => w.id), [id], 'the worker stays');
  assert.equal((await stage.read()).agents.find((a) => a.id === id).archivedAt, undefined);
});

test('a yes counts for what was shown, not for what runs since then', async () => {
  const old = await stage.town();
  await worker(old, shell);
  const { handoverAsks: { mark }, ...t } = await town();
  await worker(old, shell);
  await town();
  await assert.rejects(replace(t, { despite: mark }), { status: 409, message: /decide again/ });
});

test('a worker that is at it still holds up the change, also when another one only left something running', async () => {
  const old = await stage.town();
  await worker(old, shell);
  await worker(old, { status: 'running' });
  const t = await town();
  assert.match(t.handoverBlock, /workers to finish/);
  assert.equal(t.handoverAsks, null);
  await assert.rejects(replace(t), { status: 409, message: /workers to finish/ });
});

test('when it starts to work again during the change, the governor stays', async () => {
  const old = await stage.town(), id = await worker(old, shell);
  const t = await town();
  await replace(t, { despite: t.handoverAsks.mark });
  await stage.game.settled();
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date }));
  await town();
  stage.clock += 200_000;
  const after = await through();
  assert.equal(after.governor.id, old);
  assert.match(after.handoverError, /worker is still running/);
});

test('what the governor itself left running ends with the change, once the player has said so', async () => {
  const old = await stage.town();
  await stage.paseo((p) => { p.ready = 'I have read it.'; Object.assign(p.agents[0], shell); });
  const t = await town();
  assert.deepEqual(t.handoverAsks.about.map((a) => [a.id, a.governs]), [[old, true]]);
  await replace(t, { despite: t.handoverAsks.mark });
  const after = await through();
  assert.notEqual(after.governor.id, old);
});

test('a governor who only waits for a finished worker is not named, and a heartbeat still has to end first', async () => {
  const old = await stage.town(), id = await worker(old, shell);
  await stage.paseo((p) => { p.agents[0].waitingOn = 1; });
  assert.deepEqual((await town()).handoverAsks.about.map((a) => a.id), [id]);
  await stage.paseo((p) => { Object.assign(p.agents[0], { waitingOn: 0, backgroundWork: { count: 1, runningCount: 0, heartbeatCount: 1 } }); });
  const t = await town();
  assert.match(t.handoverBlock, /heartbeat/);
  await assert.rejects(replace(t), { status: 409, message: /heartbeat/ });
});

test('a worker with a heartbeat of its own is done when its turn is', async () => {
  await worker(await stage.town(), { waitingOn: 0, backgroundWork: { count: 1, runningCount: 0, heartbeatCount: 1 } });
  const t = await town();
  assert.deepEqual([t.workers[0].waits, t.improvements[0].status, t.handoverAsks], [undefined, 'done', null]);
});

test('nobody knows how a worker ended that Paseo has unloaded and cannot read, and that holds up nothing for ever', async () => {
  const old = await stage.town(), id = await worker(old, { status: 'running' });
  await town();
  await stage.paseo((p, date) => { p.noTail = true; Object.assign(p.agents.find((a) => a.id === id), { status: 'closed', updatedAt: date }); });
  let t = await town();
  assert.equal(t.workers[0].lost, undefined, 'it may be readable in a moment');
  assert.match(t.handoverBlock, /workers to finish/);
  stage.clock += 11 * 60_000;
  t = await town();
  assert.equal(t.workers[0].lost, true);
  assert.deepEqual([t.handoverBlock, t.handoverAsks.about.map((a) => [a.id, a.lost])], [null, [[id, true]]]);
  await stage.paseo((p) => { delete p.noTail; });
  t = await town();
  assert.deepEqual([t.workers.length, t.improvements[0].status, t.handoverAsks], [0, 'done', null], 'once it can be read, the map knows');
});

const asked = async (id) => (await stage.read()).logs[id].filter((i) => i.type === 'user_message' && i.text.includes('CIV HANDOVER '));
/** Lets this much time go by, a little at a time. */
async function pass(ms) {
  for (let n = 0; n < 4; n++) {
    stage.clock += ms / 4;
    await town();
    await stage.game.settled();
  }
}

test('a governor who cannot write a report is not replaced without the player knowing', async () => {
  const old = await stage.town();
  await stage.say(old, 'The wall stands.', 'error');
  let t = await town();
  assert.match(t.handoverAsks.about[0].mute, /stopped with an error/);
  await assert.rejects(replace(t), { status: 409, message: /cannot write a report for its successor/ });
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  await replace(t, { despite: t.handoverAsks.mark });
  t = await through();
  assert.notEqual(t.governor.id, old);
  assert.deepEqual(await asked(old), []);
});

test('a yes to a change without a report is none to what the governor starts afterwards', async () => {
  const old = await stage.town();
  await stage.say(old, 'The wall stands.', 'error');
  const t = await town();
  assert.deepEqual(t.handoverAsks.about.map((a) => [a.id, a.waits]), [[old, undefined]]);
  await replace(t, { despite: t.handoverAsks.mark });
  await stage.paseo((p) => { Object.assign(p.agents.find((a) => a.id === old), shell); });
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  const now = await through();
  assert.equal(now.governor.id, old, 'it stays');
  assert.match(now.handoverError, /background|still/i);
  assert.equal((await stage.read()).agents.find((a) => a.id === old).archivedAt, undefined);
});

test('a governor who writes no report stays, and then the player can change without one', async () => {
  const old = await stage.town();
  let t = await town();
  assert.equal(t.handoverAsks, null);
  await replace(t);
  await stage.game.settled();
  await pass(10_000);
  assert.equal((await asked(old)).length, 1);
  await stage.paseo((p, date) => Object.assign(p.agents[0], { status: 'idle', updatedAt: date })); // its turn ends without a word
  await pass(200_000);
  t = await through();
  assert.equal(t.governor.id, old);
  assert.match(t.handoverError, /did not write a report.*change without it/);
  assert.equal((await asked(old)).length, 1, 'it had the request, so it does not get another');
  assert.match(t.handoverAsks.about[0].mute, /wrote none/);
  await replace(t, { despite: t.handoverAsks.mark });
  await stage.game.settled();
  await pass(10_000);
  assert.equal((await asked(old)).length, 2, 'it is asked once more all the same');
  await stage.paseo((p, date) => { p.ready = 'I have read it.'; Object.assign(p.agents[0], { status: 'idle', updatedAt: date }); });
  await pass(200_000);
  assert.notEqual((await through()).governor.id, old);
});

test('a report without the agreed first line is one too', async () => {
  const old = await stage.town();
  await replace(await town());
  await stage.game.settled();
  await pass(10_000);
  await stage.say(old, 'Open orders: only the bridge.');
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  await pass(200_000);
  const t = await through(), heir = (await stage.read()).logs[t.governor.id][0].text;
  assert.notEqual(t.governor.id, old);
  const notes = await readFile(/\/\S+\/handover-[a-f\d]{32}\.md/.exec(heir)[0], 'utf8');
  assert.match(notes, /## Departing governor's report\nIt came without the agreed first line[^]*Open orders: only the bridge\./);
});

test('a request that never arrived is sent again', async () => {
  const old = await stage.town();
  await replace(await town());
  await stage.game.settled();
  await pass(10_000);
  await stage.paseo((p, date) => { p.ready = 'I have read it.'; p.logs[old] = p.logs[old].filter((i) => !i.text?.includes('CIV HANDOVER ')); Object.assign(p.agents[0], { status: 'idle', updatedAt: date }); });
  await pass(200_000);
  assert.equal((await asked(old)).length, 1);
  assert.notEqual((await through()).governor.id, old);
});

test('the daemon says what still runs, by name and since when', async () => {
  const id = randomUUID(), other = randomUUID(), at = '2027-03-01T11:00:00.000Z', logged = [];
  const item = (more) => ({ id: 'i', kind: 'shell', description: null, startedAt: at, ...more });
  const daemon = standInDaemon({}, { work: {
    [id]: [item({ id: 'a', description: 'Start the  page' }), item({ id: 'b', command: 'npm test' }), item({ id: 'c', kind: 'heartbeat', description: 'Patrol' })],
  } });
  try {
    let clock = Date.parse(at);
    const waits = openWaits({ now: () => clock, log: (...all) => logged.push(all) });
    const row = { id, updatedAt: at, waitingOn: 3, running: 2 }, second = { id: other, updatedAt: at, waitingOn: 1, running: 1 };
    await waits.see([row, second]);
    assert.deepEqual(waits.of(row), { at: clock, count: 3, agents: 1, things: [
      { id: 'a', kind: 'shell', what: 'Start the page', since: clock }, { id: 'b', kind: 'shell', what: 'npm test', since: clock }] });
    assert.equal(waits.of(row, { at: 7 }).at, 7, 'since when it waits does not change');
    const asked = daemon.asked.length;
    await waits.see([row, second]);
    assert.equal(daemon.asked.length, asked, 'nothing new, so nobody is asked');
    clock += 61_000;
    await waits.see([row]);
    assert.equal(daemon.asked.length, asked + 1);
    assert.deepEqual(daemon.hello[0].sessionPermissions, ['workspace.read'], 'this line can only read');
    assert.deepEqual(logged, []);
  } finally {
    daemon.stop();
  }
});

test('without an answer from the daemon the number is still known, and it is said once', async () => {
  const logged = [], waits = openWaits({ now: () => 5, log: (...all) => logged.push(all), ask: async () => { throw Error('gone'); } });
  await waits.see([{ id: 'a', updatedAt: 'x', waitingOn: 2 }]);
  await waits.see([{ id: 'a', updatedAt: 'y', waitingOn: 2 }]);
  assert.deepEqual(waits.of({ id: 'a', updatedAt: '2027-03-01T11:00:00.000Z', waitingOn: 2, running: 2 }), { at: Date.parse('2027-03-01T11:00:00.000Z'), count: 2, things: [], agents: 0 });
  assert.equal(logged.length, 1);
});
