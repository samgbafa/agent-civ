// Agents that stop at a usage limit while something waits for the player.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';

inlinePaseo();

const MINUTE = 60_000, FORM = '**Your decisions**\n- **Which size?** Large costs 9 euros.\n  - Pocket (suggested)\n  - Large';
const PLAN = 'We print 10 copies.\n\n**Your decisions**\n- **Plan for approval: print run** I would do it.';
const limit = () => ({ type: 'assistant_message', messageId: 'l-' + randomUUID(), text: `[System Error] 429 {"type":"error","error":{"type":"rate_limit_error"},"request_id":"req_${randomUUID()}"} retry-after-ms=7200000 (stopReason=error)` });
const steps = (n) => Array.from({ length: n }, () => ({ type: 'tool_call', callId: 'step-' + randomUUID(), name: 'bash', status: 'completed' }));

let stage, room, id;
beforeEach(async () => {
  room = false;
  stage = await openStage({ accounts: async () => [{ pool: 'omp/anthropic', readAt: stage.clock, open: room, freeAt: room ? null : stage.clock + 60 * MINUTE }] });
  id = await stage.town();
});
afterEach(() => stage.close());

const governor = async () => (await stage.game.state()).towns[0].governor;
const open = async () => (await stage.decisions('open')).map((d) => [d.id, d.question, d.after, d.terms, d.reportedAt ?? null, d.wroteAt ?? null]);
const goOns = async (agent = id) => (await stage.said(agent)).filter((t) => t.startsWith('[Map] You stopped'));
/** Time passes, and the map looks at Paseo. */
async function pass(minutes) {
  stage.clock += minutes * MINUTE;
  await stage.game.state();
  await stage.game.settled();
}
/** There is room again, and the agent is told. */
async function resumed(agent = id) {
  room = true;
  const before = (await goOns(agent)).length;
  await until(async () => { await pass(6); return (await goOns(agent)).length > before; }, 'it is told to go on');
}

test('a question and a plan stay as they are while their agent stops at its limit and is told to go on', async () => {
  await stage.say(id, [typed('Go'), FORM, typed('And the plan?'), PLAN]);
  const before = await open();
  assert.equal(before.length, 2);
  await stage.say(id, limit(), 'error');
  assert.equal((await governor()).status, 'held');
  assert.deepEqual(await open(), before);
  await resumed();
  assert.deepEqual(await open(), before);
  const [text] = await goOns();
  assert.doesNotMatch(text, /What the player saw|This answers what is quoted|Questions for the player|Which size|print run/);
  assert.deepEqual((await stage.game.state()).messages, [], 'the player wrote nothing');

  // It stops again at once, and then it goes on with something else.
  await stage.say(id, limit(), 'error');
  await resumed();
  await stage.say(id, [...steps(300), 'The rest is done.']);
  assert.deepEqual((await open()).map((d) => d.slice(0, 2)), before.map((d) => d.slice(0, 2)));
  await stage.stop();
  stage.open();
  assert.deepEqual((await open()).map((d) => d.slice(0, 2)), before.map((d) => d.slice(0, 2)));
});

test('what an agent adds to its plan after it was told to go on stands on the card, and an approval from before does not count', async () => {
  await stage.say(id, [typed('Go'), PLAN]);
  const [plan] = await stage.decisions('open');
  await stage.say(id, limit(), 'error');
  await resumed();
  await stage.say(id, 'Correction: 1,000 copies, not 10.');
  const [now] = await stage.decisions('open');
  assert.deepEqual([now.id, now.after], [plan.id, 'Correction: 1,000 copies, not 10.']);
  await assert.rejects(stage.answer({ id: plan.id, option: 'approve', shown: plan.terms }), /It has changed since you read it/);
});

test('an agent that is told to go on is not taken for one that the player has written to', async () => {
  // A worker's question stays its governor's business.
  const worker = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id: worker, name: 'Printer', provider: 'omp/anthropic/x', status: 'error', labels: { 'paseo.parent-agent-id': id }, workspaceId: 'wks_1', createdAt: date, updatedAt: date });
    p.logs[worker] = [{ type: 'user_message', messageId: 'p1', text: 'Print it.' }, limit()];
  });
  await stage.game.state();
  await resumed(worker);
  await stage.say(worker, FORM);
  assert.deepEqual(await stage.decisions(), []);
  await stage.say(worker, [typed('How is the paper?'), FORM]);
  assert.deepEqual((await stage.decisions('open')).map((d) => d.agentId), [worker]);

  // What a governor may be asking outside the form stays too, and so does the report that nobody has read.
  await stage.say(id, [typed('Go'), 'The glossary is ready. Should I put it in the appendix?']);
  const maybe = async () => (await stage.game.state()).attention.filter((a) => a.agentId === id && a.type === 'maybe').map((a) => a.detail), before = await maybe();
  assert.equal(before.length, 1);
  await stage.say(id, [{ type: 'notification', level: 'info', message: 'A worker is done' }, limit()], 'error');
  await resumed();
  assert.deepEqual([await maybe(), (await governor()).answered], [before, false]);
  assert.deepEqual((await stage.game.activity(id)).filter((m) => m.text.startsWith('You stopped')).map((m) => m.from), [{ town: null, name: 'The map' }]);
});

test('an answer to an agent that is paused goes out at once, and the agent goes on with it and nothing else', async () => {
  await stage.say(id, [typed('Go'), FORM]);
  const [size] = await stage.decisions('open');
  await stage.say(id, limit(), 'error');
  for (const pause of [false, true]) {
    if (pause) {
      await stage.say(id, limit(), 'error');
      await stage.game.state();
      await stage.game.act('cancel', { agentId: id, pause });
    }
    const state = await stage.game.state();
    assert.equal(state.towns[0].governor.status, pause ? 'paused' : 'held');
    assert.deepEqual(state.attention.filter((a) => a.type === 'error'), [], 'the pause is no call');
    await stage.answer({ id: size.id, option: pause ? '2' : '1', change: pause });
    const said = await stage.said(id);
    assert.equal(said.length, pause ? 2 : 1);
    assert.match(said.at(-1), /"Which size\?"[^]*What the player saw[^]*This answers what is quoted here/);
  }
  room = true;
  for (let n = 0; n < 4; n++) await pass(6);
  assert.deepEqual(await goOns(), []);
});

test('an answer that has to wait for its question does not keep the agent from going on', async () => {
  await stage.say(id, [typed('Go'), FORM]);
  const [size] = await stage.decisions('open');
  await stage.paseo((p, date) => {
    p.logs[id] = [typed('Another conversation'), limit()];
    Object.assign(p.agents.find((a) => a.id === id), { status: 'error', updatedAt: date });
  });
  await stage.answer({ id: size.id, option: '1' });
  await until(async () => /does not show this question/.test((await stage.game.state()).messages[0]?.reason));
  await resumed();
  assert.deepEqual([(await stage.said(id)).length, (await stage.game.state()).messages.map((m) => m.state)], [1, ['waiting']]);
});
