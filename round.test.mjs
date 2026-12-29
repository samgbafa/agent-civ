import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agenda, createRound } from './public/hud/round.js';

const d = (id, kind = 'question', more) => ({ id, kind, question: id + '?', askedAt: 1, townId: 'town-1', unitId: null, agentId: 'gov-1', answer: null, ...more });
const call = (id, type, more) => ({ id, type, title: id, detail: '', at: 1, ...more });
const ids = (items) => items.map((i) => i.id);

test('everything that waits is one list, decisions first, and nothing is in it twice', () => {
  const open = [d('allow', 'permission'), d('name')], late = d('late', 'question', { state: 'answered', answer: { messageId: 'm1' } });
  const state = { decisions: [...open, late], attention: [
    call('permission:gov-1:r1', 'permission'), call('error:m2', 'error', { messageId: 'm2' }), call('maybe:gov-2:k', 'maybe'), call('report:gov-3:k', 'report'), call('unit:u', 'unit'),
  ] };
  assert.deepEqual(ids(agenda(state, [late, ...open])), ['decide:late', 'decide:allow', 'decide:name', 'error:m2', 'maybe:gov-2:k', 'report:gov-3:k', 'unit:u']);
});

test('advisors are on the same list, and what they have reported is not', () => {
  const state = { decisions: [], attention: [call('error:gov-1:1', 'error'), call('error:stray:x', 'error', { advisorId: 'quill' }), call('maybe:q:k', 'maybe', { advisorId: 'quill' }), call('report:q:k', 'report', { advisorId: 'quill' }), call('report:gov-1:k', 'report')] };
  const all = agenda(state, [d('name'), d('job', 'question', { townId: null, advisorId: 'quill' })]);
  assert.deepEqual(ids(all), ['decide:name', 'decide:job', 'error:gov-1:1', 'advisor:quill', 'maybe:q:k', 'report:gov-1:k']);
  assert.equal(all[1].advisorId, 'quill');
});

test('the button stays with a thing until it is settled, however often the player has looked at it', () => {
  const round = createRound(), all = [call('a', 'error'), call('b', 'report'), call('c', 'unit')];
  for (let n = 0; n < 3; n++) assert.equal(round.plan(all, 1).next.id, 'a');
  const { next, rest, later } = round.plan(all.slice(1), 1);
  assert.deepEqual([next.id, ids(rest), later], ['b', ['c'], 0]);
  assert.deepEqual(round.plan([], 1), { next: null, rest: [], later: 0 });
});

test('what is put off comes back with the next turn, behind what the player has not seen yet, and is still counted', () => {
  const round = createRound(), all = [call('a', 'error'), call('b', 'report'), call('c', 'unit')];
  round.putOff('a', 1);
  let { next, rest, later } = round.plan(all, 1);
  assert.deepEqual([next.id, ids(rest), later], ['b', ['c'], 1]);
  round.putOff('b', 1);
  round.putOff('c', 1);
  assert.deepEqual(round.plan(all, 1), { next: null, rest: [], later: 3 }, 'the turn can end, and the button can say that three wait');
  ({ next, rest, later } = round.plan([...all, call('d', 'unit')], 2));
  assert.deepEqual([next.id, ids(rest), later], ['d', ['a', 'b', 'c'], 0]);
  // A turn can end by itself while a wagon travels. That must not lead in circles.
  round.putOff('d', 2);
  round.putOff('a', 2);
  ({ next, rest } = round.plan([...all, call('d', 'unit')], 3));
  assert.deepEqual([next.id, ids(rest)], ['b', ['c', 'a', 'd']]);
});

test('something that was settled and comes back is new, and a reload keeps what was put off until the next turn', () => {
  const store = new Map(), keep = { get: (k) => JSON.parse(store.get(k) ?? 'null'), set: (k, v) => store.set(k, JSON.stringify(v)) };
  const round = createRound(keep), a = call('a', 'error'), b = call('b', 'unit');
  round.putOff('a', 1);
  round.plan([b], 1);
  assert.equal(round.plan([a, b], 1).next.id, 'a');
  round.putOff('a', 1);
  const later = createRound(keep);
  assert.deepEqual([later.plan([a, b], 1).next.id, later.plan([a, b], 1).later, later.plan([a, b], 2).later], ['b', 1, 0]);
  later.plan([b], 2);
  assert.equal(createRound(keep).plan([a], 2).next.id, 'a', 'settled, and here again');
  // Two pages of one device do not undo each other.
  const other = createRound(keep);
  round.putOff('a', 3);
  other.putOff('b', 3);
  assert.equal(createRound(keep).plan([a, b], 3).later, 2);
});

test('a comment that is stuck is told with its card', () => {
  const stuck = d('name', 'question', { state: 'open', talk: [{ id: 'm1', mine: true, state: 'refused' }] });
  assert.equal(agenda({ decisions: [stuck], attention: [] }, [stuck])[0].stuck, true);
});
