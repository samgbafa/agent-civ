// What the player notices when a model has no room: who goes on where, when they come back, and what is said about it.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';
import { REPORT_END } from './advising.mjs';
import { changeProgram as askPaseo } from './programs.mjs';
import { usualBackups } from './public/model-routes.js';

inlinePaseo();
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const opus = 'omp/anthropic/claude-opus-5-6', sol = 'omp/openai-codex/gpt-6.2-sol', neon = 'antigravity/gemini-4-neon';
let stage, room, reset, moves, reads, taken, id;

/** Two accounts: room says who has some, and reset when Claude has it again, if that is known. */
const accounts = async () => {
  reads++;
  return Object.entries(room).map(([pool, open]) => ({ pool: pool === 'antigravity' ? pool : 'omp/' + pool, readAt: stage.clock, open, full: !open, near: false, freeAt: !open && pool !== 'openai-codex' ? reset : null }));
};
const changeModel = async (agent, move) => {
  moves.push(move.to);
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === agent), { provider: move.to, status: 'idle', updatedAt: date }));
  return 'changed';
};
/** Paseo moves an agent to another program, with its first message there, and takes the same request once. */
const changeProgram = async (agent, { to, text, messageId }) => {
  if (taken.has(messageId)) return 'changed';
  taken.add(messageId);
  moves.push(to);
  await stage.say(agent, [{ type: 'provider_switch', toModel: to }, typed(text)], 'running', (p) => { p.agents.find((a) => a.id === agent).provider = to; });
  return 'changed';
};
const open = (more) => stage.open({ accounts, changeModel, changeProgram, ...more });
const look = async () => { await stage.game.state(); await stage.game.settled(); return (await stage.game.state()).towns[0]; };
/** Lets time pass, with a look every minute, as when nobody has the map open. step: less often, where that makes no difference. */
async function pass(minutes, step = 1) {
  for (let n = 0; n < minutes; n += step) {
    stage.clock += step * MINUTE;
    await stage.game.state();
    await stage.game.settled();
  }
  return (await stage.game.state()).towns[0];
}
const told = async () => (await stage.said(id)).filter((text) => text.startsWith('[Map] You stopped')).length;
const calls = async () => (await stage.game.state()).attention.filter((i) => i.type === 'error');

beforeEach(async () => {
  [room, moves, reads, taken] = [{ anthropic: false, 'openai-codex': true }, [], 0, new Set()];
  stage = await openStage({ accounts, changeModel, changeProgram });
  reset = stage.clock + 3 * HOUR;
  id = await stage.town();
});
afterEach(() => stage.close());

test('a new town has Sol as its backup from the start, and one that runs on Sol has none', async () => {
  assert.deepEqual((await look()).backupModels, [sol]);
  assert.deepEqual([usualBackups('antigravity/gemini-4-neon'), usualBackups(sol)], [[sol], []]);
});

test('comes back once, at the time when its main model has room again, and nobody looks at the accounts all the time before', async () => {
  await stage.limit(id, 3 * HOUR);
  await pass(3);
  assert.deepEqual([moves, await told()], [[sol], 1]);
  await stage.say(id, 'The gate is built.');
  await pass(10, 2);
  const before = reads, [{ away, switches: [first] }] = (await stage.game.state()).towns;
  assert.deepEqual([away.model, away.until, away.chosen, first.why, first.back], [sol, reset, false, 'limit', undefined]);
  await pass(160, 10);
  assert.ok(reads - before <= 6, 'looked ' + (reads - before) + ' times');
  assert.deepEqual(moves, [sol]);
  room.anthropic = true;
  const town = await pass(10, 2);
  assert.deepEqual([moves, town.governor.model, town.governor.id, await told()], [[sol, opus], opus, id, 1]);
  await pass(120, 40);
  assert.deepEqual([moves, await calls()], [[sol, opus], []]);
  const { away: now, switches } = await look();
  assert.deepEqual([now, switches.length, switches[0].back >= reset], [null, 1, true]);
});

test('does not come back in the middle of a turn, but as soon as that is over, also when the app was stopped meanwhile', async () => {
  await stage.limit(id, 3 * HOUR);
  await pass(175, 25); // it is still at work with the order
  room.anthropic = true;
  await pass(15, 5);
  assert.deepEqual(moves, [sol]);
  open();
  await stage.say(id, 'The gate is built.');
  await pass(2);
  assert.deepEqual(moves, [sol, opus]);
});

test('without a known time it looks every ten minutes', async () => {
  reset = null;
  await stage.limit(id);
  await pass(3);
  await stage.say(id, 'The gate is built.');
  await pass(8);
  const before = reads;
  await pass(60, 4);
  assert.ok(reads - before >= 5 && reads - before <= 7, 'looked ' + (reads - before) + ' times');
  room.anthropic = true;
  await pass(10);
  assert.deepEqual(moves, [sol, opus]);
});

test('a new limit soon after the return sends it to the backup at once, and each time it stays there longer', async () => {
  /** Works for a while on the backup, and says how many minutes that lasts. */
  async function away() {
    const count = moves.length;
    room.anthropic = true; // it says so, and is full again at the first turn
    await stage.say(id, 'Done on the backup.');
    for (let n = 8; n <= 300; n += 8) {
      await pass(8, 8);
      if (moves.length > count) return n;
    }
    assert.fail('never came back');
  }
  const stop = async () => {
    room.anthropic = false;
    reset = null;
    await stage.limit(id);
    await pass(2);
    assert.equal(moves.at(-1), sol, 'it does not wait for its main model');
  };
  await stop();
  assert.ok(await away() <= 16);
  await stop();
  const second = await away();
  await stop();
  const third = await away();
  assert.ok(second >= 26 && second <= 48 && third >= 56 && third <= 80, `${second} and ${third} minutes`);
  await stage.say(id, 'A good while on the main model.');
  await pass(90, 15);
  await stop();
  assert.ok(await away() <= 16, 'after an hour without a limit, nothing before counts');
});

test('the app is killed while it switches back: afterwards it is done once', async () => {
  await stage.limit(id, 3 * HOUR);
  await pass(3);
  await stage.say(id, 'The gate is built.');
  room.anthropic = true;
  stage.clock = reset;
  let asked = 0;
  open({ changeModel: async (agent, move) => { asked++; await changeModel(agent, move); return new Promise(() => {}); } }); // Paseo has done it, nobody hears
  await stage.game.state();
  await stage.game.state();
  open();
  const town = await pass(5);
  assert.deepEqual([asked, moves, town.governor.model, town.modelMovingTo, await told()], [1, [sol, opus], opus, null, 1]);
});

test('when no listed model has room, the player hears it once for all governors, with the time, and no more when it is over', async () => {
  room['openai-codex'] = false;
  const other = await stage.town('Ironbridge'), first = id;
  await stage.limit(first, 3 * HOUR);
  await pass(4);
  assert.deepEqual(await calls(), [], 'a reading may just be missing');
  await pass(3);
  const [call] = await calls();
  assert.deepEqual([call.title, call.goesOn], ['No listed model has room for Keystone', reset]);
  assert.match(call.detail, /^Opus 5\.6 and GPT-6\.2 Sol are used up\./);
  await stage.limit(other, 3 * HOUR);
  await pass(10);
  assert.deepEqual((await calls()).map((c) => [c.id, c.title]), [[call.id, 'No listed model has room for 2 governors']]);
  await stage.game.act('ack', { id: call.id });
  await pass(30, 5);
  assert.deepEqual([await calls(), moves], [[], []], 'seen is seen');
  room['openai-codex'] = true;
  await pass(3);
  assert.deepEqual([moves, await told()], [[sol, sol], 1]);
});

test('with an empty list, which the player can choose, a governor waits for its own model and nobody is called', async () => {
  await stage.game.act('governor/backups', { townId: (await look()).id, backupModels: [] });
  await stage.limit(id, 3 * HOUR);
  await pass(20, 5);
  open(); // also after a restart
  const town = await pass(10, 5);
  assert.deepEqual([moves, town.governor.status, town.backupModels, await calls()], [[], 'held', [], []]);
});

test('an order that the player gives while a governor stands at its limit goes along to the backup', async () => {
  room['openai-codex'] = false;
  await stage.limit(id, 3 * HOUR);
  const town = await pass(2);
  await stage.game.act('order', { townId: town.id, prompt: 'Then paint the gate' });
  await stage.game.settled();
  await stage.limit(id, 3 * HOUR, 'nothing'); // it failed again with that, at once
  room['openai-codex'] = true;
  await pass(3);
  const said = await stage.said(id);
  assert.deepEqual([moves, said.filter((m) => m.startsWith('Then paint the gate')).length, said.filter((m) => m.startsWith('[Map] You stopped')).length], [[sol], 1, 1]);
  assert.match(said.at(-1), /go on where you left off/);
});

/** A town whose governor's main model is Neon, which has no room any more. */
async function onNeon(backupModels = [sol]) {
  room.antigravity = true;
  const { id: townId } = await look();
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { provider: neon, updatedAt: date }));
  await stage.stop();
  const file = stage.home + '/world.json', world = JSON.parse(await readFile(file, 'utf8')), town = world.towns.find((t) => t.id === townId);
  Object.assign(town, { model: neon, backupModels, away: undefined, switches: [] });
  Object.assign(town.governor, { model: neon });
  await writeFile(file, JSON.stringify(world) + '\n');
  open();
  await look();
  room.antigravity = false;
  return townId;
}
const NEON_LIMIT = '[System Error] resource_exhausted: Reached your usage limit. It will reset in 3 hours.';
/** What was written down for a governor that lost its memory. */
async function memory() {
  const files = (await readdir(stage.home)).filter((name) => name.startsWith('handover-'));
  return Promise.all(files.map((name) => readFile(stage.home + '/' + name, 'utf8')));
}
const report = () => stage.game.state().then((s) => s.towns[0].governor.report);

test('from Neon to Sol by itself, with the conversation written down, and back with a report, always the same agent with its workers', async () => {
  await onNeon();
  await stage.say(id, 'The bridge plan is ready.');
  await look();
  await stage.paseo((p, date) => { p.agents.push({ id: 'a1b2c3d4-0000-4000-8000-000000000001', name: 'Bridge pillars', provider: sol, status: 'running', labels: { 'paseo.parent-agent-id': id }, workspaceId: 'wks_1', createdAt: date, updatedAt: date }); p.logs['a1b2c3d4-0000-4000-8000-000000000001'] = [typed('Build')]; });
  await stage.say(id, [typed('Paint the gate blue'), NEON_LIMIT], 'error');
  let town = await pass(3);
  assert.deepEqual([moves, town.governor.model, town.governor.id, town.workers.length], [[sol], sol, id, 1]);
  const [first, ...more] = (await stage.said(id)).filter((text) => text.startsWith('[Map] You stopped'));
  assert.deepEqual(more, []);
  const [notes] = await memory();
  assert.match(first, /go on where you left off.*First read \S+handover-[a-f\d]{32}\.md/s);
  for (const part of [/Paint the gate blue/, /Bridge pillars/, /## Your charter\n\nYou are Tamsin, the governor of Keystone/]) assert.match(notes, part);
  assert.doesNotMatch(notes.split('## Your charter')[1], /Survey your region/, 'it did that long ago');
  await stage.say(id, 'The gate is blue.');
  town = await pass(20, 5);
  assert.deepEqual([moves, town.governor.report, await calls()], [[sol], 'The gate is blue.', []]);
  const { unread } = town.governor;

  room.antigravity = true;
  stage.clock = reset;
  await pass(1);
  const asked = (await stage.read()).logs[id].at(-1).text;
  assert.match(asked, /^\[Map\] Change of model\. The map moves you to Gemini 4 Neon/);
  await stage.say(id, /CIV HANDOVER [a-f\d]{32}/.exec(asked)[0] + '\nOpen: the bridge. Promised: a lantern.');
  town = await pass(3);
  assert.deepEqual([moves, town.governor.model], [[sol, neon], neon]);
  const arrival = (await stage.read()).logs[id].at(-1).text;
  assert.match(arrival, /You are on Gemini 4 Neon now.*start and send nothing/s);
  assert.deepEqual((await memory()).map((text) => /Promised: a lantern/.test(text)), [true], 'only the latest is kept');
  await stage.say(id, /CIV HANDOVER [a-f\d]{32}/.exec(arrival)[0]);
  town = await pass(5);
  assert.deepEqual([town.governor.report, town.governor.unread, town.governor.id, town.workers.length, await calls()], ['The gate is blue.', unread, id, 1, []], 'the player hears nothing of the notes');
  assert.equal((await stage.read()).agents.filter((a) => a.labels['civ.role'] === 'governor').length, 1);
});

test('Neon is taken when it stands first in the list, and Sol when the move to Neon fails', async () => {
  room.antigravity = true;
  await stage.game.act('governor/backups', { townId: (await look()).id, backupModels: [neon, sol] });
  let refuses = true;
  open({ changeProgram: async (...given) => (refuses ? 'rejected' : changeProgram(...given)) });
  await stage.limit(id, 3 * HOUR);
  await pass(4);
  assert.deepEqual([moves, await calls()], [[sol], []]);
  refuses = false;
  await stage.say(id, 'Done.');
  room.anthropic = true;
  stage.clock = reset;
  await pass(3);
  room.anthropic = false;
  stage.clock += 2 * HOUR;
  reset = stage.clock + 3 * HOUR;
  await stage.limit(id, 3 * HOUR);
  const town = await pass(4);
  assert.deepEqual([moves, town.governor.id], [[sol, opus, neon], id]);
});

test('what a governor left running holds up the move to another program: first the map waits, then it offers the change', async () => {
  await onNeon();
  await stage.say(id, [typed('Paint the gate'), NEON_LIMIT], 'error', (p) => { p.agents.find((a) => a.id === id).backgroundWork = { count: 1, runningCount: 1 }; });
  await pass(12);
  assert.deepEqual([moves, await calls()], [[], []]);
  await pass(6);
  assert.deepEqual([moves, (await calls()).map((c) => c.title)], [[], ['GPT-6.2 Sol has room for Keystone']]);
  await stage.paseo((p, date) => { const a = p.agents.find((a) => a.id === id); delete a.backgroundWork; a.updatedAt = date; });
  await pass(3);
  assert.deepEqual([moves, await calls(), await told()], [[sol], [], 1]);
});

test('killed while Paseo moves it: afterwards it is on the new program once, and has its message once', async () => {
  await onNeon();
  await stage.say(id, [typed('Paint the gate'), NEON_LIMIT], 'error');
  open({ changeProgram: async (...given) => { await changeProgram(...given); return new Promise(() => {}); } });
  await stage.game.state();
  await until(() => moves.length);
  open();
  const town = await pass(4);
  assert.deepEqual([moves, town.governor.model, town.modelMovingTo, await told()], [[sol], sol, null, 1]);
});

test('when Paseo moves a governor without its first message, the map tells it, once', async () => {
  await onNeon();
  open({ changeProgram: async (agent, { to }) => {
    moves.push(to);
    await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === agent), { provider: to, status: 'idle', updatedAt: date }));
    return 'rejected';
  } });
  await stage.say(id, [typed('Paint the gate'), NEON_LIMIT], 'error');
  await pass(5);
  assert.deepEqual([moves, await told()], [[sol], 1]);
  assert.match((await stage.said(id)).at(-1), /First read \S+handover-/);
});

test('a Paseo that cannot move an agent to another program: the change is offered, as before, and nobody has to write a report', async () => {
  await onNeon();
  open({ changeProgram: async () => 'unavailable' });
  await stage.say(id, [typed('Paint the gate'), NEON_LIMIT], 'error');
  const town = await pass(4);
  assert.deepEqual([town.modelMovingTo, town.modelMoveError, (await calls()).map((c) => c.title)], [null, null, ['GPT-6.2 Sol has room for Keystone']]);
});

test('what Paseo says to a move to another program, and that it is not even asked while the agent is at work', async (t) => {
  const Saved = globalThis.WebSocket, asked = [];
  let features = { providerSwitching: true }, agent, answer, hello;
  t.after(() => { globalThis.WebSocket = Saved; });
  globalThis.WebSocket = class extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor() { super(); queueMicrotask(() => this.onopen()); }
    close() { this.readyState = 3; }
    send(data) {
      const { type, message, ...more } = JSON.parse(data), say = (type, payload) => queueMicrotask(() => this.onmessage({ data: JSON.stringify({ message: { type, payload } }) }));
      if (type === 'hello') return (hello = more), say('status', { status: 'server_info', features });
      const { requestId } = message;
      if (message.type === 'fetch_agent_request') return say('fetch_agent_response', { requestId, agent });
      asked.push(message);
      if (answer) return say('agent.provider.switch.response', { requestId, agentId: id, ...answer });
      this.dispatchEvent(new Event('close'));
    }
  };
  await stage.paseo((p) => { p.listen = '127.0.0.1:9'; });
  const move = { to: sol, text: 'Go on', messageId: 'm-0', mode: 'full', thinking: 'high' }, idle = { id, status: 'idle', waitingOn: 2 };
  for (const [state, said, expected] of [
    [{ activeTurn: {} }, null, 'busy'], [{ status: 'running' }, null, 'busy'], [{ pendingPermissions: [{}] }, null, 'busy'], [{ backgroundWork: { count: 1, runningCount: 1 } }, null, 'busy'],
    [{ archivedAt: '2027-01-01' }, null, 'rejected'], [{}, { accepted: false, error: 'Model not found' }, 'rejected'], [{}, { accepted: false, error: 'Cannot switch provider while agent x is running' }, 'busy'],
    [{}, { accepted: false, error: 'agent_request_outcome_unknown' }, 'unknown'], [{}, null, 'unknown'], [{ backgroundWork: { count: 1, runningCount: 0 } }, { accepted: true, error: null }, 'changed'],
  ]) {
    [agent, answer] = [{ ...idle, ...state }, said];
    const before = asked.length;
    assert.equal(await askPaseo(id, move), expected, JSON.stringify([state, said]));
    assert.equal(asked.length - before, said || expected === 'unknown' ? 1 : 0);
  }
  assert.deepEqual(hello.capabilities, { all_providers: true }, 'without this, Paseo does not name an agent on Neon');
  const { requestId, ...last } = asked.at(-1);
  assert.deepEqual(last, { type: 'agent.provider.switch.request', agentId: id, provider: 'omp', model: 'openai-codex/gpt-6.2-sol', modeId: 'full', thinkingOptionId: 'high', text: 'Go on', messageId: 'm-0' });
  features = {};
  assert.equal(await askPaseo(id, move), 'unavailable');
});

test('a backup that the player chose themselves stays, although the main model has room', async () => {
  room.anthropic = true;
  const town = await look();
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, model: sol, temporary: true });
  await pass(60, 10);
  assert.deepEqual(moves, [sol]);
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, model: opus, temporary: true });
  assert.equal((await pass(2)).governor.model, opus);
});

const choose = (model, agentId = id) => stage.game.act('model/choose', { agentId, model });
const swe = 'omp/devin/swe-2';

test('what the player chooses holds: no reset of the main model takes it back, and after a limit of its own the map returns to it', async () => {
  await stage.limit(id, 3 * HOUR);
  await pass(3);
  await stage.say(id, 'Done on the backup.');
  await choose(swe); // not on the list, so it goes last there. The main model is still used up
  let town = await pass(2);
  assert.deepEqual([moves, town.governor.id, town.backupModels, town.choice, town.away.chosen, town.modelWish], [[sol, swe], id, [sol, swe], swe, true, null]);
  room.anthropic = true;
  stage.clock = reset;
  open();
  await pass(180, 20);
  assert.deepEqual(moves, [sol, swe]);
  room.devin = false;
  reset = stage.clock + 3 * HOUR;
  await stage.limit(id, 3 * HOUR);
  town = await pass(3);
  assert.deepEqual([moves, town.governor.model, town.away.model, town.away.until, town.away.chosen], [[sol, swe, opus], opus, opus, reset, false], 'a full one does not stop the work');
  await stage.say(id, 'Done.');
  room.devin = true;
  stage.clock = reset;
  town = await pass(10, 2);
  assert.deepEqual([moves, town.away.chosen], [[sol, swe, opus, swe], true]);
  assert.deepEqual(town.switches.map((one) => [one.to, one.why, Boolean(one.back)]), [[sol, 'limit', true], [swe, 'player', false], [opus, 'limit', true]]);
  await stage.game.act('governor/backups', { townId: town.id, backupModels: [sol] }); // the choice goes with its place on the list
  town = await pass(3);
  assert.deepEqual([moves.at(-1), town.choice, town.away], [opus, null, null]);
});

test('a backup that is already at work stays once the player chooses it', async () => {
  await stage.limit(id, 3 * HOUR);
  await pass(3);
  await choose(sol);
  await stage.say(id, 'Done.');
  room.anthropic = true;
  stage.clock = reset;
  const town = await pass(120, 20);
  assert.deepEqual([moves, town.governor.model, town.choice], [[sol], sol, sol]);
});

test('a choice in the middle of a turn waits until that is over, also through a restart, and can be called off', async () => {
  room.anthropic = true;
  await stage.game.act('send', { agentId: id, prompt: 'Paint the gate' });
  await stage.game.settled();
  await stage.say(id, 'I begin.', 'running');
  assert.equal((await look()).governor.status, 'working');
  await choose(sol);
  let town = await pass(3);
  assert.deepEqual([moves, town.modelWish.model, town.modelWish.error, town.governor.model], [[], sol, null, opus]);
  await choose(opus);
  assert.equal((await look()).modelWish, null);
  await choose(sol);
  open();
  assert.equal((await pass(2)).modelWish.model, sol);
  await stage.say(id, 'The gate is blue.');
  town = await pass(4);
  assert.deepEqual([moves, town.governor.model, town.governor.id, town.modelWish], [[sol], sol, id, null]);
});

test('killed while Paseo carries out a choice: afterwards it is done once, and still holds', async () => {
  room.anthropic = true;
  await stage.say(id, 'Ready.');
  await look();
  open({ changeModel: async (...given) => { await changeModel(...given); return new Promise(() => {}); } });
  await stage.game.state();
  choose(sol).catch(() => {});
  await until(() => moves.length);
  open();
  const town = await pass(60, 10);
  assert.deepEqual([moves, town.governor.model, town.choice, town.modelWish, town.modelMovingTo], [[sol], sol, sol, null, null]);
});

test('a choice that Paseo does not carry out says so, changes nothing and is not tried again', async () => {
  room.anthropic = true;
  let asked = 0;
  open({ changeModel: async () => { asked++; return 'rejected'; } });
  await stage.say(id, 'Ready.');
  await look();
  await choose(sol);
  let town = await pass(10);
  assert.deepEqual([asked, town.governor.model, town.choice, town.modelWish.model], [1, opus, null, sol]);
  assert.equal(town.modelWish.error, 'Paseo did not confirm the change. Tamsin is still on Opus 5.6.');
  await choose(opus);
  town = await look();
  assert.equal(town.modelWish, null, 'staying puts it away');
  await assert.rejects(choose('omp/anthropic/made-up'), /Choose a model from the list/);
});

test('chosen in another program, it is the same agent with its report, and what it left running is not cut off', async () => {
  room.anthropic = room.antigravity = true;
  await stage.say(id, 'Ready.', 'idle', (p) => { p.agents.find((a) => a.id === id).backgroundWork = { count: 1, runningCount: 1 }; });
  await look();
  await choose(neon);
  assert.deepEqual([(await pass(5)).modelWish.model, moves], [neon, []]);
  await stage.paseo((p, date) => { const a = p.agents.find((a) => a.id === id); delete a.backgroundWork; a.updatedAt = date; });
  await pass(2);
  const asked = (await stage.read()).logs[id].at(-1).text;
  assert.match(asked, /^\[Map\] Change of model\. The map moves you to Gemini 4 Neon/);
  await stage.say(id, /CIV HANDOVER [a-f\d]{32}/.exec(asked)[0] + '\nOpen: the bridge.');
  await pass(3);
  await stage.say(id, /CIV HANDOVER [a-f\d]{32}/.exec((await stage.read()).logs[id].at(-1).text)[0]);
  const town = await pass(60, 10);
  assert.deepEqual([moves, town.governor.id, town.governor.model, town.choice, town.modelWish], [[neon], id, neon, neon, null]);
});

test('an advisor changes only between models on which its limits are proven, and the choice holds', async () => {
  room.anthropic = true;
  await stage.game.act('advisor/create', { job: 'Look for duplicated logic.', name: 'Quill', specialty: 'code smells', model: opus });
  await idle();
  const advisor = async () => (await stage.game.state()).advisors[0], own = (await advisor()).agent.id;
  assert.deepEqual((await advisor()).modelChoices, [opus, sol]);
  await stage.game.act('advisor/reading', { advisorId: (await advisor()).id, on: true });
  await idle();
  await assert.rejects(choose(swe, own), /cannot run on that model/);
  await stage.say(own, 'I am ready.');
  await idle();
  await choose(sol, own);
  await pass(90, 15);
  const now = await advisor();
  assert.deepEqual([moves, await runsOn(own), now.model, now.choice, now.agent.id, now.wideReading, now.accessWarning], [[sol], [sol], opus, sol, own, true, null]);
  await choose(opus, own);
  await pass(2);
  assert.deepEqual([moves, (await advisor()).away], [[sol, opus], null]);
});

const idle = async (n = 2) => { for (let i = 0; i < n; i++) await look(); };
const goOns = async (agent) => (await stage.said(agent)).filter((text) => text.startsWith('[Map] You stopped'));
const runsOn = async (...ids) => { const { agents } = await stage.read(); return ids.map((one) => agents.find((a) => a.id === one).provider); };

test('an advisor and its visits go on at the backup too, keep to reading, and the advisor comes back', async () => {
  room.anthropic = true;
  await stage.game.act('advisor/create', { job: 'Look for duplicated logic.', name: 'Quill', specialty: 'code smells', model: opus });
  await idle();
  const advisor = async () => (await stage.game.state()).advisors[0], own = (await advisor()).agent.id;
  const send = async (work) => {
    await stage.say(own, [typed('Check the named work, please.'), '```visit\ntown: Keystone\nwork: ' + work + '\nLook at src/parser.js.\n```']);
    await idle(3);
    return (await stage.read()).agents.find((a) => a.name.endsWith(work)).id;
  };
  const visit = await send('the parser');
  room.anthropic = false;
  await stage.limit(own, 3 * HOUR);
  await stage.limit(visit, 3 * HOUR);
  await pass(3);
  assert.deepEqual([moves, await runsOn(own, visit)], [[sol, sol], [sol, sol]]);
  const [[mine, ...more], [its, ...others]] = [await goOns(own), await goOns(visit)];
  assert.match(mine, /changed to a backup with room.*were carried out, so don't write them again/);
  assert.match(its, /changed to a backup with room.*You still only look and report/);
  assert.deepEqual([more, others], [[], []]);
  await stage.say(own, 'All read.');
  await stage.say(visit, 'Nothing found.\n\n' + REPORT_END);
  const next = await send('the lexer');
  assert.deepEqual(await runsOn(next), [sol], 'a new visit does not run into the limit first');
  [room.anthropic, stage.clock] = [true, reset];
  await idle(); // the report reaches it
  await stage.say(own, 'Waiting for the lexer.');
  await pass(6, 2);
  assert.deepEqual([moves, await runsOn(own, next)], [[sol, sol, opus], [opus, sol]]);
  assert.equal((await advisor()).agent.id, own);
  assert.deepEqual((await stage.game.state()).attention.filter((i) => i.advisorId && /stopped it|does not count/.test(i.detail)), []);
});

test('an advisor for security waits at its limit, and never goes to another program or to Claude', async () => {
  room = { anthropic: true, 'openai-codex': true, antigravity: true };
  await stage.game.act('advisor/create', { job: 'Look for holes.', name: 'Ward', specialty: 'security', model: neon });
  await idle();
  const own = (await stage.game.state()).advisors[0].agent.id;
  room.antigravity = false;
  await stage.limit(own, 3 * HOUR);
  await pass(30, 5);
  assert.deepEqual([moves, await runsOn(own), await goOns(own)], [[], [neon], []]);
});

test('the chancellor goes to his backup and back like a governor, and has one from the start', async () => {
  const from = join(stage.home, '..', 'merrick');
  await mkdir(from);
  await writeFile(join(from, 'profile.md'), '---\nname: Merrick\n---\nPlain words.');
  await stage.game.act('chancellor/create', { from });
  await idle();
  const seat = async () => (await stage.game.state()).chancellor, own = (await seat()).governor.id;
  assert.deepEqual((await seat()).backupModels, [sol]);
  await stage.limit(own, 3 * HOUR);
  await pass(3);
  assert.deepEqual([moves, (await goOns(own)).length], [[sol], 1]);
  await stage.say(own, 'The realm is quiet.');
  [room.anthropic, stage.clock] = [true, reset];
  await pass(6);
  assert.deepEqual([moves, (await seat()).governor.id], [[sol, opus], own]);
  // Another program starts without his memory, so he gets his charter with the report.
  [room.anthropic, room.antigravity] = [false, true];
  await stage.game.act('chancellor/backups', { backupModels: [neon] });
  await stage.limit(own, 3 * HOUR);
  await pass(4);
  assert.deepEqual([moves, (await seat()).governor.id], [[sol, opus, neon], own]);
  const [notes] = await memory();
  assert.match(notes, /chancellor as before.*## Your charter\n\nYou are Merrick, the chancellor in Agent Civ.*You are in office, and your first look at the realm is long done/s);
});
