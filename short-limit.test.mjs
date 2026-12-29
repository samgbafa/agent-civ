// What a town notices when workers share a short model limit that no account report measures.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inlinePaseo, openStage, typed } from './testing.mjs';

inlinePaseo();
const MINUTE = 60_000, swe = 'omp/devin/swe-2';
const error = '[System Error] Devin stream error resource_exhausted: Reached free model rate limit. Upgrade to Max for higher limits, or switch to a different model. Your limit will reset in 19 seconds (at 16:20 UTC). (stopReason=error, model=devin/swe-2)';
let stage;
beforeEach(async () => {
  stage = await openStage({ accounts: async () => [{ pool: 'omp/devin', readAt: stage.clock, full: true, open: false, freeAt: stage.clock + 24 * 60 * MINUTE }] });
});
afterEach(() => stage.close());
const look = async () => { await stage.game.state(); await stage.game.settled(); return stage.game.state(); };
const pass = async (minutes) => { stage.clock += minutes * MINUTE; return look(); };
const notes = async (governor) => (await stage.said(governor)).filter((text) => text.startsWith('[Map] About your workers:'));
const told = async (worker) => (await stage.said(worker)).filter((text) => text.startsWith('[Map] You stopped')).length;
async function worker(governor, title) {
  const id = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id, name: title, provider: swe, status: 'error', labels: { 'paseo.parent-agent-id': governor }, createdAt: date, updatedAt: date });
    p.logs[id] = [typed('Check the work.'), { type: 'assistant_message', messageId: randomUUID(), text: error }];
  });
  return id;
}

test('already held until tomorrow, workers go on by themselves at the short reset, not all at once', async () => {
  const governor = await stage.town(), a = await worker(governor, 'Check the release'), b = await worker(governor, 'Check the server');
  await look();
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  for (const id of [a, b]) Object.assign(saved.agents[id].limit, { pool: 'omp/devin', until: stage.clock + 24 * 60 * MINUTE });
  await writeFile(file, JSON.stringify(saved));
  stage.open();
  const state = await pass(2), [town] = state.towns;
  assert.deepEqual([await told(a), await told(b), town.workers.find((w) => w.id === b).status], [1, 0, 'held']);
  assert.ok(town.workers.find((w) => w.id === b).continues < stage.clock + MINUTE);
  await pass(5);
  assert.deepEqual([await told(a), await told(b), await notes(governor)], [1, 1, []]);
  assert.deepEqual((await look()).attention.filter((a) => a.type === 'error'), []);
});

test('a town hears once about all its workers on a shared full model, survives a restart, and keeps the player out', async () => {
  const governor = await stage.town(), a = await worker(governor, 'Check the release'), b = await worker(governor, 'Check the server');
  const before = (await look()).towns[0].governor.report;
  await pass(2);
  assert.deepEqual([await told(a), await told(b), await notes(governor)], [1, 0, []]);
  await stage.say(a, error, 'error'); // the continuation ended without a completed turn
  await look();
  const [note, ...more] = await notes(governor);
  for (const text of ['Check the release', a, 'Check the server', b, 'SWE-2', 'shares it', 'full since', 'UTC', 'goes on trying', 'new worker on another model', 'Archive the one that waits first']) assert.ok(note.includes(text), text);
  assert.deepEqual(more, []);
  await stage.say(governor, 'I will give the release check to another worker.');
  let state = await look();
  assert.deepEqual([state.towns[0].governor.report, state.attention.filter((i) => i.type === 'error'), state.messages], [before, [], []], 'this is a note for the governor, not a report or message for the player');
  await stage.stop();
  stage.open();
  await pass(5);
  assert.deepEqual([await told(a), await told(b)], [1, 0], 'the failed attempt holds its peers back too');
  await pass(5);
  assert.equal(await told(b), 1);
  await stage.say(b, error, 'error');
  state = await look();
  assert.equal((await notes(governor)).length, 1, 'a peer stopping again adds no new message');
  assert.deepEqual(state.attention.filter((i) => i.type === 'error'), []);
});

test('two towns with workers on the same model get one note each, naming only their own workers', async () => {
  const first = await stage.town(), second = await stage.town('Harbor');
  const a = await worker(first, 'Check the release'), b = await worker(second, 'Check the share');
  await look();
  await pass(2);
  await pass(5);
  await stage.say(a, error, 'error');
  await stage.say(b, error, 'error');
  await look();
  const [one] = await notes(first), [two] = await notes(second);
  assert.match(one, /Check the release/);
  assert.doesNotMatch(one, /Check the share/);
  assert.match(two, /Check the share/);
  assert.doesNotMatch(two, /Check the release/);
  assert.deepEqual([(await notes(first)).length, (await notes(second)).length], [1, 1]);
});

test('a governor at its own limit hears about its workers later, once it can receive the note', async () => {
  const governor = await stage.town(), a = await worker(governor, 'Check the release');
  await look();
  await pass(2);
  await stage.limit(governor, 24 * 60 * MINUTE);
  await stage.game.act('governor/backups', { townId: (await stage.game.state()).towns[0].id, backupModels: [] });
  await stage.say(a, error, 'error');
  await look();
  assert.deepEqual(await notes(governor), []);
  await stage.say(governor, 'I am back.');
  await look();
  assert.equal((await notes(governor)).length, 1);
});
