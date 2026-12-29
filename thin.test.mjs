// When the connection counts as a thin one, by what is measured, see public/hud/thin.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createThin, LASTS } from './public/hud/thin.js';

function line(kept = null) {
  let clock = 1_800_000_000_000;
  const memory = { get: () => kept, set: (at) => { kept = at; } }, told = [], thin = createThin({ memory, changed: (is) => told.push(is), now: () => clock });
  return { thin, told, kept: () => kept, again: () => line(kept), pass: (ms) => { clock += ms; }, get clock() { return clock; } };
}
test('one slow answer of the server is no thin line, and a slow line is one at once', () => {
  const { thin, told } = line();
  thin.began(2000);
  thin.began(100);
  thin.began(2000);
  thin.ended(500, 4000); // too little to say anything
  assert.equal(thin.is(), false);
  thin.began(1600);
  assert.equal(thin.is(), true, 'two in a row');
  for (const slow of [(it) => it.began(5000), (it) => it.ended(20_000, 2000), (it) => it.silent()]) {
    const { thin } = line();
    slow(thin);
    assert.equal(thin.is(), true);
  }
  assert.deepEqual(told, [true]);
});
test('it ends when answers come soon again, or a big one comes fast', () => {
  const { thin, told } = line();
  thin.silent();
  for (const ms of [200, 200, 900, 1800, 200, 200]) thin.began(ms);
  thin.ended(100_000, 2500); // neither slow nor fast
  assert.equal(thin.is(), true);
  thin.began(200);
  assert.equal(thin.is(), false);
  thin.silent();
  thin.ended(50_000, 300);
  assert.deepEqual([thin.is(), told], [false, [true, false, true, false]]);
});
test('a page that is opened anew begins as the last one ended, for some hours', () => {
  const at = 1_800_000_000_000;
  assert.equal(line(at - LASTS + 1).thin.is(), true);
  assert.equal(line(at - LASTS).thin.is(), false);
  const one = line();
  one.thin.silent();
  assert.equal(one.kept(), one.clock);
  one.thin.ended(50_000, 100);
  assert.equal(one.kept(), null);
});
