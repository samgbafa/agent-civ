import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeOf, trailOf } from './reading.mjs';

const said = (...texts) => texts.map((text, n) => ({ key: 'k' + n, role: 'assistant', from: null, text }));
const named = (messages, by) => messages.map((m) => ({ ...m, key: by + m.key }));

test('the place where reading stopped is found by what was said, also under other names', () => {
  const old = said('a', 'b', 'c', 'd', 'e', 'f', 'g'), more = [...old, ...named(said('h', 'i'), 'x')], renamed = [];
  assert.equal(placeOf(more, trailOf(old, 8)), 6);
  assert.equal(placeOf(named(more, 'new-'), trailOf(old, 8), renamed), 6);
  assert.deepEqual(renamed[0], ['k6', 'new-k6']);
  assert.equal(renamed.length, 7);
  assert.equal(placeOf(more.slice(3), trailOf(old, 8)), 3, 'a window that begins later');
  assert.equal(placeOf(named(more.slice(5), 'new-'), trailOf(old, 8)), null, 'too little of it to be sure');
  assert.equal(placeOf(said('u', 'v', 'w', 'x', 'y', 'z'), trailOf(old, 8)), null);
});

test('IDs that Paseo gives out again for other words lead nowhere', () => {
  const old = said('a', 'b', 'c', 'd', 'e', 'f');
  assert.equal(placeOf(said('1', '2', '3', '4', '5', '6', '7'), trailOf(old, 8)), null);
});

test('the same words twice do not send reading to the wrong one', () => {
  const old = said('Plan', 'Done.', 'Next', 'Good.', 'Done.'), more = [...old, ...said('Question?', 'x', 'y', 'z', 'Done.').map((m) => ({ ...m, key: 'n' + m.key }))];
  assert.equal(placeOf(named(more, 'new-'), trailOf(old, 8)), 4);
});

test('a last message that went on growing is read again', () => {
  const old = said('a', 'b', 'c'), grown = old.map((m, n) => (n === 2 ? { ...m, text: 'c and more' } : m));
  assert.equal(placeOf(grown, trailOf(old, 8)), 1);
});

test('what other agents wrote does not count, as the longest reach does not bring it', () => {
  const old = said('a', 'b', 'c', 'd', 'e', 'f'), between = [...old.slice(0, 3), { key: 'o', role: 'user', from: 'other', text: 'Hello' }, ...old.slice(3)];
  assert.equal(placeOf(old, trailOf(between, 8)), 5);
});
