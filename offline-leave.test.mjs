// Who may have an offline copy and until when, in public/copy.js, with several tabs and a clock that is put back.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const kept = new Map(), DAY = 86_400_000, HOUR = 3_600_000, T0 = Date.parse('2026-10-06T14:00Z');
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
globalThis.document = new EventTarget();
globalThis.isSecureContext = true;
globalThis.caches = { delete: async () => true };
globalThis.indexedDB = { deleteDatabase() { const request = {}; queueMicrotask(() => request.onsuccess()); return request; } };
Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: { addEventListener() {}, getRegistration: async () => undefined } }, configurable: true });
const { admit, forget, lastGone, ticket, whose } = await import('./public/copy.js');
const A = { mark: 'a', app: '1' }, B = { mark: 'b', app: '1' };
beforeEach(() => kept.clear());

test('an answer about the session from before the player signed out brings nothing back', async () => {
  for (const had of [true, false]) {
    if (had) await admit(A, lastGone(), T0);
    const since = lastGone(); // another tab asks the server now,
    await forget(); // the player signs out,
    assert.equal(await admit(A, since, T0), false); // and the answer to the other tab comes
    assert.deepEqual([ticket(T0), whose()], [null, null]);
    assert.equal(await admit(A, lastGone(), T0), true, 'signing in again counts');
    assert.ok(ticket(T0));
    await forget();
  }
});

test('another owner gets another key, and a page knows whose map it shows', async () => {
  await admit(A, lastGone(), T0);
  const { key } = ticket(T0);
  await admit(A, lastGone(), T0 + HOUR);
  assert.equal(ticket(T0 + HOUR).key, key, 'the same one goes on');
  await admit(B, lastGone(), T0 + HOUR);
  assert.notEqual(ticket(T0 + HOUR).key, key);
  assert.equal(whose(), 'b');
});

test('the copy lasts for three days, and putting the clock back does not make it longer', async () => {
  const at = async (...times) => { await admit(A, lastGone(), T0); const seen = times.map((it) => Boolean(ticket(T0 + it))); await forget(); return seen; };
  assert.deepEqual(await at(3 * DAY, 3 * DAY + 1), [true, false]);
  assert.deepEqual(await at(3 * DAY - HOUR, DAY), [true, false], 'put back after it was looked at');
  assert.deepEqual(await at(-11 * 60_000), [false]);
  assert.deepEqual(await at(HOUR, HOUR - 5 * 60_000, 2 * HOUR), [true, true, true], 'a clock that is set right by a few minutes');
});
