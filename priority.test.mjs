import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderCards, deadlineLabel } from './public/hud/priority.js';
import { agenda, createRound } from './public/hud/round.js';

const now = Date.parse('2027-03-01T22:30Z'), min = 60_000;
const due = (inMinutes) => ({ at: now + inMinutes * min, consequence: 'The window closes' });
const card = (id, age, more, phase = 'open') => ({ decision: { id, kind: 'question', state: 'open', question: `${id}?`, askedAt: now - age * min, ...more }, phase });
const state = { towns: [
  { id: 'iona', governor: { id: 'gov', status: 'idle', reportPlan: 'plan' }, workers: [{ id: 'oak', status: 'waiting' }], improvements: [{ id: 'work-one', status: 'planned' }] },
  { id: 'rose', governor: { id: 'other', status: 'working', reportPlan: 'not-stopped' }, workers: [], improvements: [] },
] };
const ordered = (entries, at = now) => orderCards(state, entries, at);
const ids = (entries) => entries.map(({ id }) => id);

test('priority table: blocks, soon, waiting work, failed, age, ties; expired and mere words do not promote', () => {
  const cases = [
    ['permission', 3, { kind: 'permission' }, 'open', 0, 'Permission needed'],
    ['worker', 2, { kind: 'request', townId: 'iona', agentId: 'oak' }, 'open', 0, 'Worker stopped'],
    ['ten', 1, { deadline: due(10) }, 'open', 1, ''],
    ['night', 50, { deadline: due(120) }, 'open', 1, ''],
    ['plan', 5, { townId: 'iona', agentId: 'gov', kind: 'plan' }, 'open', 2, 'Town waiting'],
    ['site', 4, { townId: 'iona', agentId: 'gov', order: { id: 'one', label: 'Plant a tree' } }, 'open', 2, 'Town waiting'],
    ['held', 3, {}, 'confirm', 3, 'Confirm to send'],
    ['offline', 2, {}, 'held', 3, 'Answer not delivered'],
    ['failed', 1, { state: 'answered' }, 'refused', 3, 'Answer not delivered'],
    ['old', 1440, {}, 'open', 4, 'Open 1 day'],
    ['past', 30, { deadline: due(-5) }, 'open', 5, ''],
    ['now', 20, { deadline: due(0) }, 'open', 5, ''],
    ['far', 15, { deadline: due(121) }, 'open', 5, ''],
    ['not-stopped', 10, { townId: 'rose', agentId: 'other', kind: 'plan' }, 'open', 5, ''],
    ['tie-a', 1, {}, 'open', 5, ''],
    ['tie-b', 1, { question: 'URGENT! Go on?' }, 'open', 5, ''],
  ];
  assert.deepEqual(ordered(cases.map(([id, age, more, phase]) => card(id, age, more, phase)).reverse()).map(({ id, band, reason }) => [id, band, reason]),
    cases.map(([id, , , , band, reason]) => [id, band, reason]));
  assert.deepEqual([deadlineLabel(due(-5), now), deadlineLabel(due(10), now), deadlineLabel(due(120), now)],
    ['Deadline passed', 'Until 22:40 UTC', 'Until 2027-03-02 00:30 UTC']);
  const closing = card('closing', 1, { deadline: due(10) }), earlier = card('earlier', 2);
  assert.deepEqual(ids(ordered([earlier, closing])), ['closing', 'earlier']);
  assert.deepEqual(ids(ordered([earlier, closing], due(10).at)), ['earlier', 'closing']);
});

test('groups use exact topics across towns, then order, then plan; no priority spillover', () => {
  const topic = 'Market roof', order = { id: 'roof', label: 'Fix the roof' }, planGroup = { id: 'paint', label: 'Paint' };
  const cards = [card('stop', 5, { kind: 'permission', topic }), card('other-stop', 4, { kind: 'request' }),
    card('soon', 3, { topic, deadline: due(10) }), card('next', 4, { deadline: due(20) }), card('soon-later', 30, { topic, deadline: due(30) }),
    card('first', 10, { topic, townId: 'iona', order }), card('near-by', 9, { topic: 'market roof' }), card('across-town', 8, { topic, townId: 'rose' }),
    card('order', 7, { order, planGroup }), card('plan', 6, { planGroup }), card('same-order', 5, { order }), card('same-plan', 4, { planGroup })];
  const deck = ordered(cards);
  assert.deepEqual(ids(deck), ['stop', 'other-stop', 'soon', 'next', 'soon-later', 'first', 'across-town', 'near-by', 'order', 'same-order', 'plan', 'same-plan']);
  assert.deepEqual(deck.map(({ group }) => group?.label), [undefined, undefined, undefined, undefined, undefined, topic, topic, undefined, order.label, order.label, planGroup.label, planGroup.label]);
});

test('Next Turn uses the queue even across turns, then keeps the founding error and one prepared call', () => {
  const entries = [card('normal', 30), card('urgent', 2, { kind: 'permission' }), card('soon', 1, { deadline: due(10) })], decisions = entries.map((e) => e.decision);
  const attention = [{ id: 'opening:failed:1', type: 'error', findId: 'failed' }, { id: 'prepared:3', type: 'report', prepared: true }];
  const rank = new Map(decisions.map((d) => [d.id, d])), sorted = ids(ordered(entries)).map((id) => rank.get(id));
  const queue = agenda({ decisions, attention }, sorted), round = createRound();
  round.putOff('decide:urgent', 1);
  assert.equal(round.plan(queue, 1).next.id, 'decide:soon');
  const { next, rest } = round.plan(queue, 2);
  assert.deepEqual(ids([next, ...rest]), ['decide:urgent', 'decide:soon', 'decide:normal', 'opening:failed:1', 'prepared:3']);
});
