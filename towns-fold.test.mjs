import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foldTowns } from './public/hud/towns-fold.js';

/** The button, the row with one town, and the map, on a page with a clock that the test turns. */
function page() {
  const timers = new Map(), doc = { on: [], activeElement: null };
  let time = 0, made = 0;
  function el(parent, name) {
    const node = { name, parent, on: [], attrs: {}, open: false, sights: 0, visible: true,
      classList: { add() {}, remove() {}, toggle: (_, on) => { node.open = on; } },
      checkVisibility: () => node.visible,
      setAttribute: (key, value) => { node.attrs[key] = value; },
      contains: (x) => { for (; x; x = x.parent) if (x === node) return true; return false; },
      closest: (selector) => (selector === 'li button' && name === 'town' ? node : null),
      scrollIntoView: () => { node.sights++; },
      focus: () => {
        const was = doc.activeElement;
        doc.activeElement = node;
        if (was) fire(was, 'focusout', { relatedTarget: node });
        fire(node, 'focusin');
      } };
    return listens(node);
  }
  const listens = (node) => Object.assign(node, { addEventListener(type, fn, how) {
    if (!node.on.some((l) => l.type === type && l.fn === fn)) node.on.push({ type, fn, capture: how === true });
  } });
  listens(doc);
  /** Down to what it happened to, and up again if it bubbles. Gives what the window heard of it. */
  function fire(target, type, fields = {}) {
    const above = [], e = { target, detail: 1, preventDefault() {}, stopPropagation() { e.stopped = true; }, ...fields };
    for (let p = target.parent; p; p = p.parent) above.push(p);
    const tell = (node, capture) => node.on.filter((l) => l.type === type && (capture === undefined || l.capture === capture)).forEach((l) => l.fn(e));
    for (const p of above.toReversed()) tell(p, true);
    tell(target);
    if (type !== 'scroll') for (const p of above) if (!e.stopped) tell(p, false);
    return !e.stopped;
  }
  const button = el(doc, 'button'), row = el(doc, 'row'), list = el(row, 'list'), town = el(list, 'town'), map = el(doc, 'map'), notices = el(doc, 'notices');
  const phone = listens({ matches: true, on: [] });
  foldTowns(button, row, () => town, phone, { notices, doc, cancel: (id) => timers.delete(id), later(fn, ms) { timers.set(++made, [time + ms, fn]); return made; } });
  const touch = (type, target, ...ids) => fire(target, type, { changedTouches: ids.map((identifier) => ({ identifier })) });
  return { doc, button, row, list, town, map, notices, fire, touch, tap: () => fire(button, 'click'), press: () => fire(button, 'click', { detail: 0 }),
    rotate(matches) { phone.matches = matches; fire(phone, 'change'); },
    pass(ms) {
      const end = time + ms;
      while (timers.size) {
        const [id, [at, fn]] = timers.entries().next().value;
        if (at > end) break;
        time = at;
        timers.delete(id);
        fn();
      }
      time = end;
    } };
}

test('a tap opens the row with the town in sight, and it closes 2.5 seconds later', () => {
  const s = page();
  s.tap();
  assert.deepEqual([s.row.open, s.button.attrs['aria-expanded'], s.town.sights], [true, 'true', 1]);
  s.pass(2499);
  assert.equal(s.row.open, true);
  s.pass(1);
  assert.deepEqual([s.row.open, s.button.attrs['aria-expanded']], [false, 'false']);
});

test('a tapped button that keeps the focus does not keep the row open', () => {
  const s = page();
  s.button.focus();
  s.tap();
  s.pass(2500);
  assert.equal(s.row.open, false);
});

test('never under a finger, though the pointer is called off when the row scrolls, and not while it glides', () => {
  const s = page();
  s.tap();
  s.touch('touchstart', s.town, 1);
  s.fire(s.town, 'pointercancel');
  s.pass(20_000);
  assert.equal(s.row.open, true, 'a finger rests on it');
  s.touch('touchend', s.town, 1);
  for (let i = 0; i < 40; i++) { s.pass(100); s.fire(s.list, 'scroll'); }
  s.pass(2499);
  assert.equal(s.row.open, true, 'it glided until just now');
  s.pass(1);
  assert.equal(s.row.open, false);
});

test('two fingers: the row waits for the last one, and one on the map does not close it', () => {
  const s = page();
  s.tap();
  s.touch('touchstart', s.town, 1);
  s.touch('touchstart', s.list, 2);
  s.touch('touchend', s.town, 1);
  s.fire(s.map, 'pointerdown');
  s.pass(9000);
  assert.equal(s.row.open, true);
  s.touch('touchcancel', s.list, 2);
  s.pass(2500);
  assert.equal(s.row.open, false);
});

test('a town that goes while a finger is on it does not leave the row open for ever', () => {
  const s = page();
  s.tap();
  s.touch('touchstart', s.town, 1);
  s.town.parent = null;
  s.touch('touchend', s.town, 1);
  s.pass(2500);
  assert.equal(s.row.open, false);
});

test('a town, the map, the button again and Escape close it at once', () => {
  const s = page();
  for (const close of [() => s.fire(s.town, 'click'), () => s.fire(s.map, 'pointerdown'), s.tap]) {
    s.tap();
    assert.equal(s.row.open, true);
    close();
    assert.equal(s.row.open, false);
  }
  s.tap();
  assert.equal(s.fire(s.map, 'keydown', { key: 'Escape' }), false, 'this Escape is used up');
  assert.equal(s.row.open, false);
  assert.equal(s.fire(s.map, 'keydown', { key: 'Escape' }), true, 'the next one is for the map');
});

test('opened without a finger it stays, until the focus has gone elsewhere', () => {
  const s = page();
  s.button.focus();
  s.press();
  s.pass(20_000);
  s.town.focus();
  s.pass(20_000);
  assert.equal(s.row.open, true);
  s.map.focus();
  s.pass(2500);
  assert.equal(s.row.open, false);
});

test('focus in the row holds it also after a tap, and closing gives the focus to the button', () => {
  const s = page();
  s.tap();
  s.town.focus();
  s.pass(20_000);
  assert.equal(s.row.open, true);
  s.fire(s.town, 'keydown', { key: 'Escape' });
  assert.deepEqual([s.row.open, s.doc.activeElement.name], [false, 'button']);
});

test('Escape reaches the map if the controls hid before the fold synchronized', () => {
  const s = page();
  s.press();
  s.town.focus();
  s.button.visible = false;
  assert.equal(s.fire(s.town, 'keydown', { key: 'Escape' }), true);
  assert.equal(s.button.attrs['aria-expanded'], 'false');
  assert.equal(s.row.inert, true);
  assert.equal(s.doc.activeElement, s.town, 'focus was not sent to the hidden toggle');
});

test('turning the phone leaves the wide row usable and brings back the folded button', () => {
  const s = page();
  s.tap();
  s.town.focus();
  s.rotate(false);
  assert.deepEqual([s.row.inert, s.doc.activeElement], [false, s.town]);
  s.rotate(true);
  assert.deepEqual([s.row.inert, s.button.attrs['aria-expanded'], s.doc.activeElement], [true, 'false', s.button]);
});

test('scrolling the notice lane keeps the towns row open while it glides', () => {
  const s = page();
  s.tap();
  s.touch('touchstart', s.notices, 1);
  s.pass(5000);
  assert.equal(s.row.open, true);
  s.touch('touchend', s.notices, 1);
  for (let i = 0; i < 30; i++) { s.pass(100); s.fire(s.notices, 'scroll'); }
  s.pass(2499);
  assert.equal(s.row.open, true);
  s.pass(1);
  assert.equal(s.row.open, false);
});
