import assert from 'node:assert/strict';
import { test } from 'node:test';
import { protectChoices } from './public/hud/choice-gesture.js';

function surface() {
  const events = new EventTarget(), timers = new Map(), inside = {};
  const control = (k, id = 'decision', terms = 'edition', textContent = k) => ({ dataset: { k, terms }, textContent,
    closest(selector) { return selector === '.decision' ? { dataset: { id } } : selector === '.decision, .inbox, #dock' ? inside : this; },
    getBoundingClientRect() { return { x: 20, y: 354, width: 362, height: 54 }; },
  });
  const second = control('option:2'), first = control('option:1'), undo = control('undo'), box = {};
  let tick = 0, moved = 0;
  const view = Object.assign(events, { visualViewport: new EventTarget(), elementFromPoint: () => second });
  const tracker = protectChoices(events, view, () => {}, () => moved++, {
    now: () => tick, later(fn, ms) { const id = Symbol(); timers.set(id, [tick + ms, fn]); return id; }, cancel: (id) => timers.delete(id),
  });
  const fire = (name, target = second, fields = {}) => {
    const event = Object.assign(new Event(name, { cancelable: true }), { detail: 1, isPrimary: true, button: 0,
      pointerType: 'touch', clientX: 120, clientY: 375, pointerId: 2, ...fields });
    Object.defineProperty(event, 'target', { value: target });
    return events.dispatchEvent(event);
  };
  return { second, first, undo, box, control, tracker, fire, get moved() { return moved; },
    up() { return fire('pointerup'); },
    click(target = second, fields = {}) { return fire('click', target, { pointerId: 1, pointerType: 'mouse', ...fields }); },
    tick(ms) { tick += ms; for (const [id, [at, fn]] of [...timers]) if (at <= tick) { timers.delete(id); fn(); } },
  };
}

test('a native-style touch followed by a mouse-identified click cannot select a different option', () => {
  const s = surface();
  s.fire('pointerdown');
  s.up();
  assert.equal(s.click(s.first), false);
  assert.equal(s.moved, 1);
  s.tick(400);
  assert.equal(s.moved, 1, 'one notice, not another after the click');
});

test('a slide within the same option counts even across a redraw; a different card or terms does not', () => {
  const s = surface();
  s.fire('pointerdown');
  s.fire('pointerup', s.second, { clientY: 390 });
  assert.equal(s.click(s.control('option:2'), { clientY: 390 }), true);
  for (const other of [s.control('option:2', 'other'), s.control('option:2', 'decision', 'new'), s.control('write')]) {
    s.fire('pointerdown');
    s.up();
    assert.equal(s.click(other), false);
  }
  assert.equal(s.moved, 3);
});

test('a secondary pointer cannot end or replace the primary press', () => {
  const s = surface();
  s.fire('pointerdown');
  for (const phase of ['pointerdown', 'pointerup', 'pointercancel']) s.fire(phase, s.first, { pointerId: 3, isPrimary: false });
  assert.equal(s.tracker.held(), true);
  s.up();
  assert.equal(s.click(s.first), false);
  assert.equal(s.moved, 1);
});

test('release rendering on the tick after up; a missing click warns only if the page did not scroll', () => {
  for (const scroll of [false, true]) {
    const s = surface();
    s.fire('pointerdown');
    if (scroll) s.fire('scroll', s.box);
    s.up();
    s.tick(0);
    assert.equal(s.tracker.held(), false);
    s.tick(400);
    assert.equal(s.moved, scroll ? 0 : 1);
  }
});

test('scroll then Undo counts, and keyboard and VoiceOver clicks need no pointer press', () => {
  const s = surface();
  s.fire('scroll', s.box);
  s.fire('pointerdown', s.undo);
  s.fire('pointerup', s.undo);
  assert.equal(s.click(s.control('undo')), true);
  s.fire('pointerdown');
  s.fire('pointercancel');
  assert.equal(s.click(s.first), true);
  s.fire('pointerdown');
  s.up();
  assert.equal(s.click(s.first, { detail: 0, pointerId: -1 }), true);
  s.tick(400);
  assert.equal(s.moved, 0);
});

test('a touch on Details or Write cannot land on a choice or submit a comment', () => {
  const s = surface(), details = s.control('details'), words = s.control('own');
  const reply = s.control('send:comment:d', 'decision', '', ''), answer = s.control('send:answer:d', 'decision', '', '');
  for (const [from, to] of [[details, s.second], [words, reply], [reply, s.second], [reply, answer]]) {
    s.fire('pointerdown', from);
    s.up();
    assert.equal(s.click(to), false);
  }
  for (const target of [details, words, reply, answer, s.second]) {
    s.fire('pointerdown', target);
    s.up();
    assert.equal(s.click(target), true);
  }
  assert.equal(s.moved, 4);
});

test('after moving to the next card, a quick second tap cannot answer it; Undo still works', () => {
  const s = surface(), next = s.control('option:2', 'next');
  s.fire('pointerdown'); s.up(); assert.equal(s.click(), true);
  s.tracker.pauseAnswers('next');
  assert.equal(s.click(next), false, 'a compatibility click with no press is blocked too');
  s.fire('pointerdown'); s.up(); assert.equal(s.click(), true, 'returning to the previous card after Undo does not lock its options');
  s.fire('pointerdown', next); s.up();
  s.tick(500);
  assert.equal(s.click(next), false, 'a tap started too early is still blocked if its click arrives late');
  s.fire('pointerdown', s.undo); s.up(); assert.equal(s.click(s.undo), true);
  s.fire('pointerdown', next); s.up(); assert.equal(s.click(next), true);
});

test('only cards that moved are locked, and only until the player has seen where they are', () => {
  const s = surface(), above = s.control('option:2', 'above'), next = s.control('option:2', 'next'), last = s.control('option:2', 'last');
  const tap = (target) => { s.fire('pointerdown', target); s.up(); return s.click(target); };
  s.tracker.pauseAnswers(['next', 'last'], 220);
  assert.equal(tap(above), true, 'what stands above stays where it is');
  assert.deepEqual([tap(next), tap(last)], [false, false]);
  s.tick(500);
  assert.equal(tap(next), false, 'they still move for the first 220 ms');
  s.tick(20);
  assert.deepEqual([tap(next), tap(last)], [true, true]);
});

test('nothing may move while the player goes from card to card, by tapping or scrolling', () => {
  const s = surface(), inbox = { closest: () => inbox };
  assert.equal(s.tracker.calm(1000), true);
  s.fire('pointerdown'); s.up(); s.click();
  s.tick(900);
  assert.equal(s.tracker.calm(1000), false);
  s.fire('scroll', inbox);
  s.tick(900);
  assert.equal(s.tracker.calm(1000), false);
  s.tick(100);
  assert.equal(s.tracker.calm(1000), true);
});
