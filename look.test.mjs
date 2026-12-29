// reads: nothing
// The look of the app on one device: what is kept there, and who hears of a change.
import assert from 'node:assert/strict';
import { test } from 'node:test';

/** Opens the page anew, with what the device keeps. */
async function open(kept, isDark = false) {
  const on = {}, bar = {}, root = { dataset: {} }, device = { matches: isDark, addEventListener: (_, fn) => { device.changed = fn; } };
  Object.assign(globalThis, {
    document: { documentElement: root, querySelector: () => ({ setAttribute: (_, color) => { bar.color = color; } }) },
    matchMedia: () => device, addEventListener: (name, fn) => { on[name] = fn; },
  });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => kept, setItem: (_, text) => { kept = text; } } });
  delete globalThis.civLook;
  await import('./public/look-first.js?' + Math.random());
  return { ...globalThis.civLook, root, bar, device, on, keeps: (text) => { kept = text; }, kept: () => JSON.parse(kept) };
}

test('what a device keeps is the look from the start, and anything unknown is that of today', async () => {
  for (const nothing of [null, 'mist', '{', '[]', '7', '{"id":"pebble","mode":"light"}', '{"mode":"dark"}']) {
    const it = await open(nothing);
    assert.deepEqual([it.look(), { ...it.root.dataset }, it.bar.color], [{ id: 'today', mode: 'dark' }, { look: 'today', mode: 'dark' }, '#10263b'], String(nothing));
  }
  const mist = async (mode, isDark) => (await open(JSON.stringify({ id: 'mist', mode }), isDark)).look().mode;
  assert.deepEqual([await mist('light', true), await mist('dark'), await mist('device', true), await mist('device', false), await mist('sepia', true)], ['light', 'dark', 'dark', 'light', 'light']);
});

test('a change shows at once, is kept, and is told to whoever listens until he stops', async () => {
  const it = await open(null), told = [], stop = it.onLook((now) => told.push(now.id + ' ' + now.mode));
  it.setLook({ id: 'mist' });
  it.setLook({ mode: 'device' }); // the device is light: nothing changes
  it.device.matches = true;
  it.device.changed();
  assert.deepEqual([{ ...it.root.dataset }, it.bar.color, it.kept()], [{ look: 'mist', mode: 'dark' }, '#0f1413', { id: 'mist', mode: 'device' }]);
  it.setLook({ id: 'today' });
  assert.deepEqual(it.chosenLook(), { id: 'today', mode: 'device' }, 'the mode is there again when Mist is');
  it.keeps('{"id":"mist","mode":"light"}');
  it.on.storage({ key: 'look' });
  stop();
  it.setLook({ mode: 'dark' });
  assert.deepEqual(told, ['mist light', 'mist dark', 'today dark', 'mist light']);
});
