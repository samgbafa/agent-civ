// What the player and a governor notice when a model's automatic safety check stops a turn. The errors are the providers' fixed texts,
// and the conversations around them are made up and harmless.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { limitOf } from './limits.mjs';
import { isSafetyStop, stopOf } from './public/hud/said.js';
import { REPORT_END } from './advising.mjs';
import { inlinePaseo, openStage, typed } from './testing.mjs';

inlinePaseo();
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const opus = 'omp/anthropic/claude-opus-5-6', sol = 'omp/openai-codex/gpt-6.2-sol', astra = 'omp/openai-codex/gpt-6.2-astra', swe = 'omp/devin/swe-2', neon = 'antigravity/gemini-4-neon';
const CODEX = '[System Error] Codex error event: This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request. (code=cyber_policy) (stopReason=error, model=openai-codex/gpt-6.2-sol)';
const CLAUDE = '[System Error] Refusal (cyber): Cyber safeguards flagged this message. (stopReason=error, model=anthropic/claude-opus-5-6, responseId=msg_1, partial="The blue gate opens")';
const NOTE = '[Map] Your model\'s automatic safety check stopped your last turn.';
let stage, room, reset, moves, id;

const accounts = async () => Object.entries(room).map(([pool, open]) =>
  ({ pool: pool === 'antigravity' ? pool : 'omp/' + pool, readAt: stage.clock, open, full: !open, near: false, freeAt: !open && pool === 'anthropic' ? reset : null }));
/** Paseo changes the model of an agent that stands on an error, and it stays there. */
const changeModel = async (agent, move) => {
  moves.push(move.to);
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === agent), { provider: move.to, updatedAt: date }));
  return 'changed';
};
const changeProgram = async (agent, { to, text }) => {
  moves.push(to);
  await stage.say(agent, [{ type: 'provider_switch', toModel: to }, typed(text)], 'running', (p) => { p.agents.find((a) => a.id === agent).provider = to; });
  return 'changed';
};
/** Paseo takes a conversation back to before a message. It names the status "error" until the next turn, and gives the agent no new time. */
const goBack = async (agent, messageId) => {
  await stage.paseo((p) => { p.logs[agent] = p.logs[agent].slice(0, p.logs[agent].findIndex((i) => i.messageId === messageId)); });
  return 'done';
};
const open = (more) => stage.open({ accounts, changeModel, changeProgram, goBack, ...more });
const look = async () => { await stage.game.state(); await stage.game.settled(); return stage.game.state(); };
/** Lets time pass, with a look every minute, as when nobody has the map open. */
async function pass(minutes, step = 1) {
  for (let n = 0; n < minutes; n += step) {
    stage.clock += step * MINUTE;
    await look();
  }
  return (await stage.game.state()).towns[0];
}
const stop = (agent, error, order = 'Paint the gate blue') => stage.say(agent, [...(order ? [typed(order)] : []), error], 'error');
/** Paseo wakes an agent with a notice of its own. */
const notice = () => ({ type: 'tool_call', callId: 'paseo-agent-message:' + randomUUID(), name: 'agent_finished', status: 'completed' });
/** What another agent writes, which Paseo brings by itself. */
const letter = () => ({ type: 'tool_call', callId: 'paseo-agent-message:' + randomUUID(), name: 'agent_message', status: 'completed', agentMessage: { event: 'message', sender: { id: randomUUID() }, text: 'We have paint left.' } });
const notes = async (agent = id) => (await stage.said(agent)).filter((text) => text.startsWith(NOTE));
const calls = async () => (await stage.game.state()).attention.filter((i) => i.type === 'error');
const backups = async (...backupModels) => stage.game.act('governor/backups', { townId: (await stage.game.state()).towns[0].id, backupModels });

beforeEach(async () => {
  [room, moves] = [{ anthropic: true, 'openai-codex': true, devin: false }, []];
  stage = await openStage({ accounts, changeModel, changeProgram, goBack });
  reset = stage.clock + 3 * HOUR;
  id = await stage.town();
});
afterEach(() => stage.close());

test('only the provider\'s own error is a safety stop, and never a limit, another error or what a model writes', () => {
  const end = ' (stopReason=error, model=x/y)';
  for (const text of [CODEX, CLAUDE, '[System Error] This content was flagged for possible cybersecurity risk.',
    '[System Error] Codex error event: This request was blocked by our safety systems. Reason: Potentially unintended activity. (code=misalignment_policy_violation)' + end,
    '[System Error] Refusal: The request was declined.' + end, '[System Error] Refusal (no details provided)' + end, '[System Error] Content flagged by safety filters' + end,
    '[System Error] Provider finish_reason: content_filter' + end, '[System Error] Request blocked by Google (SAFETY)' + end,
    '[System Error] Generation failed with finish reason: PROHIBITED_CONTENT' + end]) {
    assert.ok(isSafetyStop(text), text);
    assert.equal(limitOf(text), null);
    assert.equal(stopOf(text), 'Stopped by the model\'s safety check');
  }
  const quota = `429 {"type":"error","error":{"type":"rate_limit_error"}}${end.slice(0, -1)}, partial="Codex error event: (code=cyber_policy)")`;
  for (const text of [CODEX.slice('[System Error] '.length), 'Refusal (cyber): the reviewer was stopped by its safety check.', 'It said: ' + CODEX, '[System Error] ' + quota,
    '[System Error] Codex error event: Slow down (code=turn_rate_limit_exceeded)' + end, '[System Error] Codex error event: Busy (code=server_is_overloaded, partial="(code=cyber_policy)")',
    '[System Error] overloaded_error' + end, '[System Error] 401 Unauthorized', '[System Error] Interrupted by user', '[System Error] Generation failed with finish reason: MALFORMED_FUNCTION_CALL' + end,
    '[System Error] OMP RPC process exited with code 1']) assert.ok(!isSafetyStop(text), text);
  assert.ok(limitOf('[System Error] ' + quota));
});

test('the 26th of December: a limit, then the backup\'s safety check at every turn, and she goes on with her main model as soon as it has room', async () => {
  room.anthropic = false;
  await stage.limit(id, 3 * HOUR);
  await pass(3);
  assert.deepEqual(moves, [sol]);
  await stop(id, CODEX, null); // at the very first turn there
  let town = await pass(2);
  assert.deepEqual([town.governor.status, town.governor.safetyStop, town.governor.continues, await calls()], ['held', true, reset, []]);
  for (let n = 0; n < 2; n++) { // workers report, Paseo delivers that itself, and the check stops her again
    await stage.say(id, [notice(), CODEX], 'error');
    await pass(2);
  }
  await stage.game.act('send', { agentId: id, prompt: 'Then plant a tree' });
  await stage.game.settled();
  const [waiting] = (await stage.game.state()).messages;
  assert.deepEqual([waiting.state, /safety check/.test(waiting.reason)], ['waiting', true]);
  open(); // a restart changes nothing
  await pass(4);
  assert.deepEqual([moves, await notes(), (await calls()).map((c) => [c.title, c.goesOn])], [[sol], [], [['No listed model has room for Keystone', reset]]]);

  room.anthropic = true;
  stage.clock = reset;
  town = await pass(3);
  assert.deepEqual([moves, town.governor.model, town.governor.id, town.away, await calls()], [[sol, opus], opus, id, null, []]);
  const said = await stage.said(id), n = said.findIndex((text) => text.startsWith(NOTE));
  assert.equal((await notes()).length, 1);
  assert.match(said[n], /the check of GPT-6\.2 Sol.*nothing about whether your work is right.*You are on Opus 5\.6 now.*news of your workers.*approves nothing/);
  assert.match(said[n + 1], /^Then plant a tree/, 'what waited comes after the note');
  assert.equal((await stage.read()).logs[id].filter((i) => i.text === CODEX).length, 3, 'nothing of the conversation is lost');
  await stage.say(id, 'The gate is blue.');
  town = await pass(30, 5);
  assert.deepEqual([moves, town.governor.status, town.governor.report, await calls(), (await notes()).length], [[sol, opus], 'idle', 'The gate is blue.', [], 1]);
});

test('when the main model stops a governor, it goes on with its backup and stays there', async () => {
  await stop(id, CLAUDE);
  await pass(2);
  assert.deepEqual([moves, (await notes()).length], [[sol], 1]);
  await stage.say(id, 'The gate is blue.');
  const town = await pass(120, 10);
  assert.deepEqual([moves, town.governor.model, town.switches[0].why, await calls()], [[sol], sol, 'safety', []]);
  assert.doesNotMatch(JSON.stringify(await stage.game.state()), /The blue gate opens|flagged/, 'what the error quotes is shown nowhere');
});

test('the second model\'s check ends it: one call, no third model, however often Paseo wakes the governor', async () => {
  await backups(sol, astra, swe);
  room.devin = true;
  await stop(id, CLAUDE);
  await pass(2);
  await stop(id, CODEX, null);
  await pass(2);
  const [call, ...more] = await calls();
  assert.deepEqual([moves, call.title, more], [[sol], 'The safety checks of 2 models stopped Tamsin', []]);
  assert.match(call.detail, /First Opus 5\.6's.*then GPT-6\.2 Sol's.*nothing about whether the work is right.*no further model/);
  open();
  for (let n = 0; n < 3; n++) {
    await stage.say(id, [notice(), CODEX], 'error');
    await pass(3);
  }
  assert.deepEqual([moves, (await calls()).map((c) => c.id), (await notes()).length], [[sol], [call.id], 1]);
  await stage.game.act('ack', { id: call.id });
  await stage.say(id, [notice(), CODEX], 'error');
  await pass(3);
  assert.deepEqual(await calls(), [], 'seen is seen');
  // The player chooses. That is the only way to a third one.
  const { towns: [{ id: townId }] } = await stage.game.state();
  await stage.game.act('governor/replace', { townId, agentId: id, model: swe, temporary: true });
  await pass(2);
  assert.deepEqual([moves, (await notes()).length], [[sol, swe], 2]);
  await stage.say(id, 'The gate is blue.');
  assert.deepEqual([(await pass(3)).governor.status, await calls()], ['idle', []]);
});

test('when both models stopped, the player can take the governor back to before the last message, and is told first what is lost', async () => {
  await stage.say(id, 'The shed is done.');
  await look();
  await stage.game.act('send', { agentId: id, prompt: 'Paint the gate blue' });
  await stage.game.settled();
  await stage.say(id, ['I begin.', letter(), CLAUDE], 'error');
  await assert.rejects(stage.game.act('rewind/look', { agentId: id }), /No safety check holds it up/, 'the map is still at it');
  await pass(2);
  await stop(id, CODEX, null);
  await pass(2);
  const [call] = await calls();
  assert.deepEqual(call.stopped, { name: 'Tamsin', models: true, back: true });
  assert.match(call.detail, /You can choose another one, or go back to before the last message\.$/);
  const { ok, mark, at, ...lost } = await stage.game.act('rewind/look', { agentId: id });
  assert.deepEqual(lost, { by: 'you', yours: 1, map: 1, others: 1, running: false });
  await stage.say(id, [notice(), CODEX], 'error');
  await stage.say(id, [letter(), CODEX], 'error');
  await look();
  await assert.rejects(stage.game.act('rewind', { agentId: id, mark }), /Something has come since you looked/);
  const again = await stage.game.act('rewind/look', { agentId: id });
  await stage.game.act('rewind', { agentId: id, mark: again.mark });
  let town = await pass(3);
  assert.deepEqual([town.governor.status, town.governor.model, await calls(), moves], ['idle', sol, [], [sol]]);
  assert.equal((await stage.read()).logs[id].at(-1).text, 'The shed is done.');
  open();
  // From here it goes on like anybody else, also with another model.
  const seen = [];
  open({ changeModel: async (agent, move) => { seen.push([move.stop, move.stands]); return changeModel(agent, move); } });
  await look();
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, model: opus, temporary: true });
  town = await pass(2);
  assert.deepEqual([seen, town.governor.model, town.governor.status, (await notes()).length], [[[null, true]], opus, 'idle', 0]);
  await stage.game.act('send', { agentId: id, prompt: 'Paint the gate green' });
  await stage.game.settled();
  await stage.say(id, 'The gate is green.');
  town = await pass(2);
  assert.deepEqual([town.governor.report, await calls()], ['The gate is green.', []]);
});

test('going back is not offered where it cannot be, and a Paseo that refuses it changes nothing', async () => {
  await backups(); // so nothing else is left
  await stop(id, CLAUDE, null); // the charter was the only message
  await pass(2);
  await assert.rejects(stage.game.act('rewind/look', { agentId: id }), /The last message is the first one/);
  await stage.say(id, [typed('Paint the gate'), CLAUDE], 'error');
  open({ goBack: async () => 'rejected' });
  await pass(2);
  const { mark } = await stage.game.act('rewind/look', { agentId: id });
  await assert.rejects(stage.game.act('rewind', { agentId: id, mark }), /Nothing was changed/);
  assert.equal((await calls()).length, 1);
  await stage.paseo((p) => { p.agents.find((a) => a.id === id).provider = neon; });
  await stage.say(id, [typed('Paint the gate'), CLAUDE], 'error');
  await pass(2);
  assert.deepEqual((await calls()).map((c) => c.stopped?.back ?? false), [false]);
});

test('at the next limit a governor does not go back to the backup that stopped it: it waits, and the player hears that once', async () => {
  const limit = async (order) => {
    [room.anthropic, reset] = [false, stage.clock + 3 * HOUR];
    await stage.limit(id, 3 * HOUR, order);
  };
  await limit('Paint the gate blue');
  await pass(2);
  await stop(id, CODEX, null);
  room.anthropic = true;
  await pass(2);
  await stage.say(id, 'The gate is blue.');
  await pass(2);
  assert.deepEqual(moves, [sol, opus]);

  await limit('Paint the fence');
  await pass(8);
  const [call, ...more] = await calls();
  assert.deepEqual([moves, call.title, call.goesOn, more], [[sol, opus], 'Keystone waits for Opus 5.6', reset, []]);
  assert.match(call.detail, /leaves GPT-6\.2 Sol out, because its safety check stopped Tamsin/);
  await stage.game.act('ack', { id: call.id });
  open();
  await pass(3);
  [room.anthropic, stage.clock] = [true, reset];
  await pass(3);
  assert.deepEqual([moves, (await stage.said(id)).at(-1).startsWith('[Map] You stopped')], [[sol, opus], true], 'it goes on with its own model');
  await stage.say(id, 'The fence is painted.');
  await pass(2);
  await limit('Paint the door');
  await pass(8);
  assert.deepEqual(await calls(), [], 'heard once');

  // Another one on the list comes first, and the player can choose the old one again.
  await backups(sol, swe);
  room.devin = true;
  await pass(2);
  assert.deepEqual(moves, [sol, opus, swe]);
  await stage.say(id, 'The door is painted.');
  await pass(2);
  const { towns: [{ id: townId }] } = await stage.game.state();
  await stage.game.act('governor/replace', { townId, agentId: id, model: sol, temporary: true });
  await pass(2);
  await stage.game.act('governor/replace', { townId, agentId: id, model: opus, temporary: true });
  await pass(2);
  await limit('Paint the roof');
  await pass(3);
  assert.deepEqual(moves, [sol, opus, swe, sol, opus, sol]);
});

test('a governor whom its main model stopped does not go back there at a limit of the backup, and a new governor starts afresh', async () => {
  await stop(id, CLAUDE);
  await pass(2);
  await stage.say(id, 'The gate is blue.');
  await pass(2);
  room['openai-codex'] = false;
  await stage.limit(id, 3 * HOUR);
  await pass(8);
  assert.deepEqual([moves, (await calls()).map((c) => c.title)], [[sol], ['Keystone waits for GPT-6.2 Sol']]);
  room['openai-codex'] = true;
  await pass(3);
  await stage.say(id, 'The fence is painted.');
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  const [town] = (await look()).towns;
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, name: 'Odalys', model: sol, backupModels: [opus], despite: town.handoverAsks?.mark });
  for (let n = 0; n < 40 && (await look()).towns[0].governor.id === id; n++) await new Promise((done) => setTimeout(done, 25));
  const next = (await look()).towns[0].governor.id;
  assert.notEqual(next, id);
  room['openai-codex'] = false;
  await stage.limit(next, 3 * HOUR);
  await pass(3);
  assert.deepEqual(moves, [sol, opus]);
});

test('after a turn that went through, a stop counts anew, but no model that stopped this governor before is tried again', async () => {
  await stop(id, CLAUDE);
  await pass(2);
  await stage.say(id, 'The gate is blue.');
  await pass(2);
  await stop(id, CODEX, 'Paint the fence');
  await pass(3);
  assert.deepEqual([moves, (await calls()).map((c) => c.title)], [[sol], ['A safety check stopped Tamsin']]);
  await backups(sol, swe); // the player adds one
  room.devin = true;
  await pass(2);
  assert.deepEqual([moves, await calls(), (await notes()).length], [[sol, swe], [], 2]);
});

test('to a model in another program it goes with its conversation written down, without what the provider\'s error quotes', async () => {
  await backups(neon);
  room.antigravity = true;
  await stop(id, CLAUDE);
  const town = await pass(3);
  assert.deepEqual([moves, town.governor.id, (await notes()).length], [[neon], id, 1]);
  assert.match((await notes())[0], /You are on Gemini 4 Neon now\..*First read \S+handover-/s);
  const [file] = (await readdir(stage.home)).filter((name) => name.startsWith('handover-')), text = await readFile(stage.home + '/' + file, 'utf8');
  assert.match(text, /Paint the gate blue/);
  assert.doesNotMatch(text, /The blue gate opens|System Error/);
});

test('a change of model that Paseo refuses is tried three times, and then the player hears of it', async () => {
  open({ changeModel: async () => 'rejected' });
  await stop(id, CLAUDE);
  await pass(16);
  assert.deepEqual([(await calls()).map((c) => /could not switch/.test(c.detail)), await notes()], [[true], []]);
});

test('an advisor goes on with its backup and still only reads, and one for security never goes to Claude', async () => {
  const create = async (name, specialty, model) => {
    await stage.game.act('advisor/create', { job: 'Look for doubled lines.', name, specialty, model });
    await look();
    return (await look()).advisors.find((a) => a.name === name).agent.id;
  };
  const quill = await create('Quill', 'code smells', opus), ward = await create('Ward', 'security', sol);
  await stage.say(quill, [typed('Check the named work, please.'), '```visit\ntown: Keystone\nwork: the parser\nLook at src/parser.js.\n```']);
  for (let n = 0; n < 3; n++) await look();
  const visit = (await stage.read()).agents.find((a) => a.name.endsWith('the parser')).id;
  await stop(quill, CLAUDE);
  await stop(visit, CLAUDE, null);
  await stop(ward, CODEX);
  await pass(3);
  const { agents } = await stage.read(), of = (one) => agents.find((a) => a.id === one);
  assert.deepEqual([moves, of(quill).provider, of(visit).provider, of(ward).provider], [[sol, sol], sol, sol, sol]);
  assert.match((await notes(quill))[0], /You are on GPT-6\.2 Sol now.*were carried out, so don't write them again/);
  assert.match((await notes(visit))[0], /You are on GPT-6\.2 Sol now.*You still only look and report/);
  assert.deepEqual([(await notes(ward)).length, (await calls()).map((c) => c.title)], [0, ['A safety check stopped Ward']]);
  await stage.say(visit, 'Nothing found.\n\n' + REPORT_END);
  await look();
  assert.equal((await look()).advisors.find((a) => a.name === 'Quill').visits[0].state, 'reported');
});

test('a governor hears at once about each worker that a check stopped, once, with its worktree, and the map leaves the worker alone', async () => {
  const worker = async (title, ...items) => {
    const own = randomUUID();
    await stage.paseo((p, date) => {
      p.agents.push({ id: own, name: title, provider: sol, status: 'error', cwd: stage.root, labels: { 'paseo.parent-agent-id': id }, createdAt: date, updatedAt: date });
      p.logs[own] = [typed('Paint the fence.'), ...items, { type: 'assistant_message', messageId: randomUUID(), text: CODEX }];
    });
    return own;
  };
  const tree = stage.root + '/fence';
  await mkdir(tree + '/src', { recursive: true });
  await writeFile(tree + '/.git', 'gitdir: elsewhere');
  const about = async () => (await stage.said(id)).filter((text) => text.startsWith('[Map] About your workers:'));
  const fence = await worker('Paint the fence', { type: 'tool_call', callId: 'c1', name: 'edit', status: 'completed', detail: { type: 'edit', filePath: tree + '/src/fence.js' } });
  await pass(1);
  const [first, ...none] = await about();
  for (const part of ['GPT-6.2 Sol', '"Paint the fence" (' + fence + ')', `Its worktree: ${tree}.`, 'fresh one on another model', 'uncommitted work, then archive it', 'try no third one']) assert.ok(first.includes(part), part);
  assert.deepEqual(none, []);
  await stage.say(fence, [notice(), CODEX], 'error'); // something it had left running wakes it
  open();
  await pass(3);
  const door = await worker('Paint the door');
  await pass(2);
  const all = await about();
  assert.deepEqual([all.length, all[1].includes(door), /does not know its worktree/.test(all[1])], [2, true, true]);
  assert.deepEqual([moves, await calls(), await stage.said(fence)], [[], [], []]);
  // To a governor that stands at such a stop itself, it comes after the change of model.
  room = { anthropic: true, 'openai-codex': false };
  await stop(id, CLAUDE);
  await pass(2);
  await worker('Paint the roof');
  await pass(3);
  assert.deepEqual([(await about()).length, (await stage.game.state()).messages], [2, []]);
  room['openai-codex'] = true;
  await pass(3);
  assert.deepEqual((await stage.said(id)).slice(-2).map((text) => /Paint the roof/.test(text)), [false, true]);
});

test('a new governor has the rules for such stops in its charter, one that runs already hears them once, and an advisor does not', async () => {
  const rules = /two models stop the same work, try no third model and no new wording: tell the player\..*say truthfully what the work is.*Never hide or change the purpose\./s;
  assert.match((await stage.read()).logs[id][0].text, rules);
  await stage.game.act('advisor/create', { job: 'Look for doubled lines.', name: 'Quill', specialty: 'code smells', model: opus });
  await look();
  const quill = (await look()).advisors[0].agent.id;
  await stage.say(id, 'Ready.');
  await stage.stop();
  const file = stage.home + '/world.json', world = JSON.parse(await readFile(file, 'utf8'));
  world.towns[0].governor.told = world.advisors[0].agent.told = 15;
  await writeFile(file, JSON.stringify(world) + '\n');
  open();
  for (const [to, prompt] of [[id, 'Paint the gate'], [quill, 'Look at the gate'], [id, 'Paint the fence']]) {
    await stage.game.act('send', { agentId: to, prompt });
    await stage.game.settled();
    await stage.say(to, 'Done.');
    await look();
  }
  assert.deepEqual([(await stage.said(id)).map((text) => rules.test(text)), (await stage.said(quill)).map((text) => rules.test(text))], [[true, false], [false]]);
});

test('the chancellor goes on like a governor', async () => {
  const from = stage.home + '/../merrick';
  await mkdir(from);
  await writeFile(from + '/profile.md', '---\nname: Merrick\n---\nPlain words.');
  await stage.game.act('chancellor/create', { from });
  await look();
  const own = (await look()).chancellor.governor.id;
  await stop(own, CLAUDE);
  await pass(3);
  const { chancellor } = await look();
  assert.deepEqual([moves, chancellor.governor.id, chancellor.governor.model, (await notes(own)).length, await calls()], [[sol], own, sol, 1, []]);
  assert.doesNotMatch((await notes(own))[0], /workers/);
});
