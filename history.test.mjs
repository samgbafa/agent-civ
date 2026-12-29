import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyDays, historyTime } from './public/hud/history.js';

test('History interleaves saved answers and closed cards by actual time across local midnight', () => {
  const late = +new Date(2027, 2, 1, 23, 45), early = +new Date(2027, 2, 2, 0, 5), now = +new Date(2027, 2, 2, 18);
  const entries = [
    ['just answered', { askedAt: late, state: 'answered', answer: { at: now - 1 }, closedAt: now - 1 }],
    ['yesterday', { askedAt: late - 20_000, state: 'withdrawn', closedAt: late }],
    ['before dawn', { askedAt: late, state: 'answered', answer: { at: early }, closedAt: early }],
    ['waiting in the browser', { askedAt: late, state: 'open' }, now],
    ['changed later', { askedAt: late, state: 'answered', answer: { at: early + 10 }, closedAt: early }],
  ];
  const days = historyDays(entries.map(([id, d, local]) => ({ id, at: historyTime(d, local) })));
  assert.deepEqual([...days].map(([day, rows]) => [day, rows.map((d) => d.id)]), [
    [+new Date(2027, 2, 2), ['waiting in the browser', 'just answered', 'changed later', 'before dawn']],
    [+new Date(2027, 2, 1), ['yesterday']],
  ]);
});
