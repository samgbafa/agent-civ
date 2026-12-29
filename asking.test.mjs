// What a governor may want from the player without the agreed form, and questions that agents ask with a tool.
import assert from 'node:assert/strict';
import { after, before, beforeEach, afterEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { requestsIn } from './asking.mjs';
import { askedWith } from './permission.mjs';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';

inlinePaseo();

// The end of a real report. The player saw it, and the button said "Next Turn".
const BRIGHTWATER = `**The Disconnect fix I recommended would have cut off working agents, so I'm changing it.**

This is a medium-sized job now, not the small one I described. Being able to cancel old access after a key change would need a separate change to the TinyCloud server, so I'd leave that out for now.

**Shall I build this once the "Answered" fix is finished?** A separate reviewer would check it, and I'd ask you before releasing it.

The Messages app is still being built, and the "Answered" fix is with its second reviewer.`;
const SHALL = 'Shall I build this once the "Answered" fix is finished?';

test('a sentence that wants something from the player is found, wherever it stands', () => {
  for (const [text, found] of [
    [BRIGHTWATER, SHALL],
    ['Three projects, best first.\n\nI would start with the first one, because the others need it. Which one should I build?', 'I would start with the first one, because the others need it. Which one should I build?'],
    ['- **Name:** should the governor be called Loamara, as you first asked?\n- It can wait.', 'Name: should the governor be called Loamara, as you first asked?'],
    ['Say "go" and I\'ll start.', 'Say "go" and I\'ll start.'],
    ['Nothing is running here until you say.', 'Nothing is running here until you say.'],
    ['The clean-up is still waiting for your go-ahead.', 'The clean-up is still waiting for your go-ahead.'],
    ['Once the `.zip` is here, tell me and I\'ll begin.', 'Once the .zip is here, tell me and I\'ll begin.'],
    ['I need your OK before anyone opens it. I changed nothing.', 'I need your OK before anyone opens it.'],
    ['Please keep the page open.', 'Please keep the page open.'],
    ['Both are going again.\n\n**Waiting for you**\n- **Before I remove it:** whether anyone uses it.\n- Whether to build the fix.', 'Waiting for you. Before I remove it: whether anyone uses it. Whether to build the fix.'],
  ]) assert.deepEqual(requestsIn(text), [found], text);
  assert.deepEqual(requestsIn('May I start?\n\nIt takes a day. Which of the two names do you like best? Please say so.'), ['May I start?', 'Which of the two names do you like best?']);
  assert.deepEqual(requestsIn('Guard both forms with const value = input ?? fallback. Or input ??\n\nWithdrawn: How should we guard the forms?\n\nWhich of the two defaults should win?'), ['Which of the two defaults should win?']);
});

test('reports that want nothing stay quiet, and so do code, quotes and what Paseo says', () => {
  for (const text of [
    'Both workers are still busy. I\'ll continue when either one reports.',
    'The fix is built, and a reviewer is trying to break it; I\'ll ask you before anything is released.',
    'No decision is needed from you.', 'Nothing is needed from you yet.',
    'It relaxed two of the "is someone signed in?" checks of the SDK, and I put them back.',
    'Done.\n\n```js\nconst ok = wait ? 1 : 0; // please check?\n```', '> Shall I delete it?\n\nThat is what Harbor wrote.',
    '[System Error] 429 {"message":"This request would exceed your limit. Please try again later."}',
  ]) assert.deepEqual(requestsIn(text), [], text);
});

let stage, id, townId;
before(async () => { stage = await openStage(); });
after(() => stage.close());
beforeEach(async () => { id = await stage.town('T' + randomUUID().slice(0, 6)); townId = (await stage.game.state()).towns.at(-1).id; });
afterEach(async () => { await stage.game.settled(); });
const maybe = async () => (await stage.game.state()).attention.filter((a) => a.type === 'maybe' && a.agentId === id).map((a) => a.detail);
const ERROR = '[System Error] 429 {"message":"Please try again later."}', notice = () => ({ type: 'notification', level: 'info', message: 'Background job ended' });
const town = () => ({ type: 'tool_call', callId: 'paseo-agent-message:' + randomUUID(), name: 'agent_message', agentMessage: { event: 'message', sender: { id: randomUUID() }, text: 'Two more observations.' } });

test('it calls although another town prompted the report and errors came after it, also at the first look after a restart', async () => {
  await stage.say(id, [typed('Try again'), 'Both are going again.', town(), 'I am checking them.', BRIGHTWATER, notice(), ERROR, notice(), ERROR]);
  const { attention } = await stage.game.state(), call = attention.find((a) => a.type === 'maybe');
  assert.deepEqual([call.detail, call.townId, call.agentId], [SHALL, townId, id]);
  assert.match(call.title, /may be asking you something$/);
  assert.equal((await stage.decisions()).filter((d) => d.agentId === id).length, 0, 'it is no decision, so there is nothing to approve and no card');
  // An older version has read all of it and noted nothing.
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  for (const t of saved.towns) delete t.governor.wish;
  await writeFile(file, JSON.stringify(saved) + '\n');
  stage.open();
  assert.deepEqual(await maybe(), [SHALL]);
});

test('it is over when the player writes, in the map or in Paseo, or says that it is no question', async () => {
  await stage.say(id, BRIGHTWATER);
  assert.deepEqual(await maybe(), [SHALL]);
  await stage.paseo((p) => { p.offline = true; });
  await stage.game.act('send', { agentId: id, prompt: '/compact' });
  assert.deepEqual(await maybe(), [SHALL], 'a command is no answer');
  await stage.game.act('send', { agentId: id, prompt: 'Yes, build it' });
  assert.deepEqual(await maybe(), [], 'while the message waits');
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => (await stage.said(id)).some((t) => t.startsWith('Yes, build it')));
  await stage.game.settled();
  assert.deepEqual(await maybe(), []);

  await stage.say(id, ['On it.', 'Done. Shall I release it as well?']);
  assert.deepEqual(await maybe(), ['Done. Shall I release it as well?']);
  await stage.say(id, [typed('Yes'), 'Releasing it now.']);
  assert.deepEqual(await maybe(), []);

  await stage.say(id, 'It is out. Isn\'t that a fine thing to have finished today?');
  const call = (await stage.game.state()).attention.find((a) => a.type === 'maybe' && a.agentId === id);
  await stage.game.act('ack', { id: call.id });
  assert.deepEqual(await maybe(), []);
  await stage.stop();
  stage.open();
  assert.deepEqual(await maybe(), [], 'also after a restart');
});

test('a decision takes its place, and an answer to a decision does not settle anything else', async () => {
  const FORM = '**Your decisions**\n- **Release it?** It is ready.\n  - Yes (suggested)\n  - No';
  await stage.say(id, BRIGHTWATER + '\n\n' + FORM);
  assert.deepEqual(await maybe(), ['Shall I build this once the "Answered" fix is finished?'], 'the form does not hide what stands beside it');
  await stage.say(id, [notice(), 'I am still waiting for your answers.']);
  assert.deepEqual(await maybe(), [], 'that is about the open decision');
  await stage.say(id, [notice(), 'One more thing came up. Shall I also rename the old folder?']);
  assert.deepEqual(await maybe(), ['Shall I also rename the old folder?']);
  const d = (await stage.decisions('open')).find((d) => d.agentId === id);
  await stage.answer({ id: d.id, option: '1' });
  await stage.say(id, 'Thanks, it goes out.');
  assert.deepEqual(await maybe(), ['Shall I also rename the old folder?']);
});

test('of several questions, the first that is no decision yet is quoted, with how many follow', async () => {
  const call = async () => (await stage.game.state()).attention.filter((a) => a.type === 'maybe' && a.agentId === id).map((a) => [a.detail, a.more]);
  await stage.say(id, 'All green.\n\n1. Shall I release the first version today?\n2. Who writes the announcement for the site?\n3. May I archive the old branch afterwards?');
  assert.deepEqual(await call(), [['Shall I release the first version today?', 2]]);
  await stage.say(id, [typed('Later'), '**Your decisions**\n- **Shall I release the first version today?** It is ready.']);
  await stage.say(id, [notice(), 'Still open: Shall I release the first version today? And who writes the announcement for the site?']);
  assert.deepEqual(await call(), [['And who writes the announcement for the site?', 0]]);
});

test('a question in the form does not hide another one beside it, and is not called for twice', async () => {
  const form = '**Your decisions**\n- **Which size should I print?** Would pocket do?\n  - Pocket (suggested)\n  - Large', call = async () => (await stage.game.state()).attention.filter((a) => a.type === 'maybe' && a.agentId === id).map((a) => [a.detail, a.more]);
  await stage.say(id, [typed('Go on'), 'Should I mail the originals back to you?\n\n' + form]);
  assert.deepEqual(await call(), [['Should I mail the originals back to you?', 0]]);
  await stage.say(id, [typed('Go on then'), 'Which size should I print? I am not sure.\n\n' + form]);
  assert.deepEqual(await call(), [], 'the same question in both places');
  await stage.say(id, [typed('Go on again'), 'All is well.\n\n' + form + '\n\nAnd who writes the announcement for the site?']);
  assert.deepEqual(await call(), [['And who writes the announcement for the site?', 0]]);
});

test('each request keeps the text of its own tool call, and nobody guesses', () => {
  const call = (callId, label, status = 'running') => ({ type: 'tool_call', callId, name: 'ask', status, detail: { type: 'plain_text', label } });
  const got = (...given) => Object.fromEntries([...askedWith(...given)].map(([request, { asks }]) => [request, asks]));
  const two = [call('c1', 'Which key?'), call('c2', 'Which table?')];
  assert.deepEqual(got([two[0]], ['r1']), { r1: 'Which key?' });
  assert.deepEqual(got(two, ['r2'], ['c1']), { r2: 'Which table?' }, 'the other one is taken');
  assert.deepEqual(got(two, ['r1', 'r2']), {}, 'both at once');
  assert.deepEqual(got([two[0]], ['r1', 'r2']), {}, 'two requests, one call');
  assert.deepEqual(got([two[0]], ['r3'], ['c1']), {}, 'the next question of the same call, whose text Paseo does not pass on');
  assert.deepEqual(got([call('c1', 'Which key?'), call('c1', 'Which key?', 'completed'), two[1]], ['r2']), { r2: 'Which table?' });
  assert.deepEqual(got(two, ['permission-c2', 'permission-c1']), { 'permission-c1': 'Which key?', 'permission-c2': 'Which table?' }, 'Codex names them');
});

test('two questions of one agent, asked with a tool: each answer goes to its own, and two at once are left to Paseo', async () => {
  const label = { a: 'Which key may I use?', b: 'Which table may go?' };
  const pend = (...keys) => stage.paseo((p, date) => {
    for (const k of keys) if (!p.logs[id].some((i) => i.callId === 'c-' + k + id)) p.logs[id].push({ type: 'tool_call', callId: 'c-' + k + id, name: 'ask', status: 'running', detail: { type: 'plain_text', label: label[k] ?? 'What about ' + k + '?' } });
    Object.assign(p.agents.find((x) => x.id === id), { status: 'running', updatedAt: date, pending: keys.map((k) => ({ id: 'req-' + k + id, tool: 'OMP ask' })) });
  });
  const mine = async () => (await stage.decisions('open')).filter((d) => d.agentId === id);
  await pend('a');
  await mine();
  await pend('b', 'a');
  const by = Object.fromEntries((await mine()).map((d) => [d.question, d]));
  assert.deepEqual(Object.keys(by).sort(), [label.a, label.b].sort());
  await stage.answer({ id: by[label.b].id, text: 'The old one' });
  await until(async () => (await stage.said(id)).length);
  assert.ok((await stage.said(id))[0].startsWith('My answer to your question "Which table may go?": The old one'));
  assert.deepEqual((await stage.read()).permits.at(-1), ['req-b' + id, 'denied'], 'and that request is closed, not the other');
  assert.deepEqual((await mine()).map((d) => d.question), [label.a]);

  await pend('x', 'y');
  const unknown = await mine();
  assert.deepEqual(unknown.map((d) => [d.question, d.words]), Array(2).fill(['A question that only Paseo can show', false]));
  assert.match(unknown[0].context, /answer it there/);
  await assert.rejects(stage.answer({ id: unknown[0].id, text: 'Blue' }), /Answer it in Paseo/);
  assert.equal((await stage.said(id)).length, 1);
});

test('a question asked with a tool shows up, is answered in words, and its agent goes on, for a governor and a worker', async () => {
  const worker = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id: worker, name: 'Parser', provider: 'omp/x', status: 'running', labels: { 'paseo.parent-agent-id': id }, workspaceId: 'wks_1', createdAt: date, updatedAt: date });
    p.logs[worker] = [];
  });
  await stage.game.state();
  for (const [agent, label] of [[id, 'Which key may I use?'], [worker, 'Delete the old table?']]) {
    await stage.paseo((p, date) => {
      p.logs[agent].push({ type: 'assistant_message', messageId: randomUUID(), text: 'I have to ask.' }, { type: 'tool_call', callId: 'c-' + agent, name: 'ask', status: 'running', detail: { type: 'plain_text', label } });
      Object.assign(p.agents.find((a) => a.id === agent), { status: 'running', updatedAt: date, pending: [{ id: 'req-' + agent, tool: 'OMP ask' }] });
    });
    const d = (await stage.decisions('open')).find((d) => d.agentId === agent);
    assert.deepEqual([d.kind, d.question, d.options, d.words, d.card], ['request', label, [], true, null]);
    await assert.rejects(stage.game.act('decision/dismiss', { id: d.id }), /Write an answer/);
    await stage.answer({ id: d.id, text: 'The blue one' });
    await until(async () => (await stage.said(agent)).length);
    const { permits, logs, agents } = await stage.read();
    assert.deepEqual([permits.at(-1), agents.find((a) => a.id === agent).pending], [['req-' + agent, 'denied'], []], 'the tool is closed first');
    assert.ok(logs[agent].at(-1).text.startsWith(`My answer to your question "${label}": The blue one`));
  }
});

test('an answer to a question from a tool that was settled elsewhere meanwhile does not go out, and the card says so', async () => {
  const pend = (pending) => stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending }));
  await stage.say(id, [{ type: 'tool_call', callId: 'blue' + id, name: 'ask', status: 'running', detail: { type: 'plain_text', label: 'Which blue should I print?' } }], 'running');
  await pend([{ id: 'req-blue' + id, tool: 'OMP ask' }]);
  const d = (await stage.decisions('open')).find((o) => o.agentId === id), before = (await stage.said(id)).length;
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer({ id: d.id, text: 'Navy' });
  await pend([]); // answered in Paseo
  await stage.paseo((p) => { p.offline = false; });
  const now = async () => (await stage.decisions()).find((o) => o.id === d.id);
  await until(async () => (await now()).answer?.delivery === 'refused');
  assert.deepEqual([(await now()).reason, (await stage.said(id)).length], ['It was settled in Paseo before your answer got there', before]);
  await stage.game.act('message/drop', { id: (await now()).answer.messageId });
  assert.deepEqual([(await now()).state, (await now()).answer], ['outdated', null]);
});

test('an answer is not lost when the app stops between closing the question and sending it', async () => {
  await stage.paseo((p, date) => {
    p.logs[id].push({ type: 'tool_call', callId: 'red' + id, name: 'ask', status: 'running', detail: { type: 'plain_text', label: 'Which red?' } });
    Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending: [{ id: 'req-red' + id, tool: 'OMP ask' }] });
    p.mute = 'permit deny'; // Paseo closes it, and the app never hears that
  });
  const d = (await stage.decisions('open')).find((o) => o.agentId === id);
  await stage.answer({ id: d.id, text: 'Crimson' });
  await stage.stop();
  await stage.paseo((p) => { p.mute = null; });
  stage.open();
  await until(async () => (await stage.said(id)).some((t) => t.includes('Crimson')));
  assert.equal((await stage.decisions()).find((o) => o.id === d.id).answer.delivery, 'delivered');
});

test('when a question from a tool was answered in Paseo, or its text cannot be read, the map says so', async () => {
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending: [{ id: 'req-1', tool: 'AskUserQuestion' }] }));
  const [d] = (await stage.decisions('open')).filter((d) => d.agentId === id);
  assert.deepEqual([d.question, d.words], ['A question that only Paseo can show', false]);
  await stage.paseo((p) => { p.agents.find((a) => a.id === id).pending = []; });
  assert.deepEqual((await stage.decisions('outdated')).filter((o) => o.agentId === id).map((o) => o.reason), ['Paseo does not wait for it any more']);
});
