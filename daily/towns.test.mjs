// The towns on a phone: one round button, a row that opens beside it, and what closes it again. CIV_PLAYWRIGHT: see links.test.mjs.
// CIV_LOOK: see every-panel.test.mjs. CIV_SHOTS: a folder for pictures.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { OURS, answersOf, worldOf } from './every-world.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots, CIV_LOOK: chosen = 'today' } = process.env, [id, mode = 'light'] = chosen.split('/');

const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };
async function openMap(t, view, look = { id, mode }, answers) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: {}, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const context = await browser.newContext(view);
  await context.addInitScript((kept) => localStorage.setItem('look', kept), JSON.stringify(look));
  if (answers) await context.route('**/api/**', (route) => {
    const json = answers(route.request().url());
    return json ? route.fulfill({ json, headers: OURS }) : route.fallback();
  });
  const page = await context.newPage(), faults = [], button = page.locator('.towns-toggle'), row = page.locator('.strip');
  page.on('pageerror', (e) => faults.push(e.stack || String(e)));
  await page.goto(`http://127.0.0.1:${port}/${answers ? '' : '?demo'}#map`);
  await page.locator('body.ready').waitFor({ timeout: 60_000 });
  return { page, faults, button, row };
}

test('the towns open beside their button, scroll under a finger, and close when it lets go, at a town and at the map', { timeout: 120_000 }, async (t) => {
  const { page, faults, button, row } = await openMap(t, PHONE);
  const shot = (name) => shots && page.screenshot({ path: `${shots}/towns-${chosen.replace('/', '-')}-${name}.png` });
  const box = (sel) => page.locator(sel).first().boundingBox();
  const opened = async () => {
    await button.tap();
    await page.waitForFunction(() => { const el = document.querySelector('.strip'); return el.classList.contains('open') && !el.getAnimations().length; });
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
  };
  const closed = (timeout) => row.waitFor({ state: 'hidden', timeout });

  assert.equal(await row.isVisible(), false);
  await opened();
  await shot('open');
  const at = await box('.towns-toggle'), sign = await box('.research-sign'), strip = await box('.strip'), town = await box('.strip li button');
  assert.deepEqual([at.x, at.width, at.height], [sign.x, sign.width, sign.height]);
  assert.ok(at.y >= sign.y + sign.height, 'below the sign of research');
  assert.ok(strip.x >= at.x + at.width && strip.x + strip.width <= 402, JSON.stringify(strip));
  assert.ok(Math.abs(town.y + town.height / 2 - at.y - at.height / 2) < 1.5, 'on one line with the button');
  for (const zoom of await page.locator('#corner .btn').all()) {
    const z = await zoom.boundingBox();
    assert.ok(z.x >= strip.x + strip.width || z.y >= strip.y + strip.height || z.y + z.height <= strip.y, 'the row lies over zoom');
  }

  // WebKit's Playwright driver exposes taps, not swipes. Send touch events during a native smooth scroll.
  const moved = await page.evaluate(async () => {
    const list = document.querySelector('.strip ul'), entry = list.querySelector('li button');
    const finger = (type) => entry.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { changedTouches: [{ identifier: 7 }] }));
    const { receive, game } = await import('/hud/game.js'), { state } = game;
    finger('touchstart');
    const end = list.scrollLeft + 140;
    list.scrollTo({ left: end, behavior: 'smooth' });
    for (let i = 0; i < 90 && list.scrollLeft !== end; i++) await new Promise(requestAnimationFrame);
    const far = list.scrollLeft, count = list.children.length;
    const town = { ...state.towns[1], id: 'town-new', name: 'New Harbor', governor: { ...state.towns[1].governor, id: 'gov-new' }, workers: [] };
    receive({ ...state, towns: [...state.towns, town], attention: [{ id: 'error:gov-new', type: 'error', title: 'Something new', townId: town.id, agentId: town.governor.id, at: Date.now() }] });
    await Promise.resolve(); // see what this update did, before the next demo tick
    const update = { added: list.children.length - count, news: !!list.querySelector('[data-k="town-new"] .dot'), marked: !!document.querySelector('.towns-toggle .dot') };
    await new Promise((done) => setTimeout(done, 2700));
    const open = list.closest('.strip').classList.contains('open');
    finger('touchend');
    return { far, still: list.scrollLeft, same: entry.isConnected, open, ...update };
  });
  assert.ok(moved.far > 60, 'nothing to scroll');
  assert.deepEqual([moved.still, moved.same, moved.open], [moved.far, true, true], 'another town left the row alone');
  assert.deepEqual([moved.added, moved.news, moved.marked], [1, true, true], 'its news is on both the entry and the button');
  await shot('scrolled');
  await page.waitForTimeout(1500);
  assert.equal(await row.isVisible(), true);
  await closed(2500);
  await shot('closed');

  await opened();
  await page.locator('.strip li button[data-k="town-0"]').tap();
  await closed(1000);
  await page.locator('#panel h2', { hasText: 'Keystone' }).waitFor();
  const inSight = () => page.evaluate(async () => {
    const [{ stage }, { placeOf }, { game }] = await Promise.all(['stage', 'orders', 'game'].map((name) => import(`/hud/${name}.js`)));
    const { q, r } = placeOf(game.sel), p = stage.view.project(q, r);
    return p.x > 100 && p.x < 302 && p.y > document.getElementById('bar').offsetHeight && p.y < document.getElementById('panel').getBoundingClientRect().top;
  });
  for (let i = 0; i < 40 && !(await inSight()); i++) await page.waitForTimeout(50);
  assert.ok(await inSight(), 'the map went there');
  await shot('picked');

  await opened(); // also beside the sheet of a town
  assert.equal(await row.locator('[aria-current]').getAttribute('data-k'), 'town-0');
  await shot('picked-open');
  await page.touchscreen.tap(300, 330);
  await closed(1000);
  await opened();
  await page.setViewportSize({ width: 874, height: 402 });
  await button.waitFor({ state: 'hidden' });
  await row.waitFor();
  await page.setViewportSize({ width: 402, height: 874 });
  await closed(1000);
  assert.equal(await row.evaluate((el) => el.getAnimations().length), 0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button.focus();
  await page.keyboard.press('Enter');
  await row.waitFor();
  assert.ok(await row.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration) < 0.001));
  await page.waitForFunction(() => {
    const entry = document.querySelector('.strip li button');
    entry.focus({ preventScroll: true });
    return entry === document.activeElement;
  }, undefined, { timeout: 1000 });
  await page.keyboard.press('Escape');
  await closed(1000);
  assert.equal(await button.evaluate((el) => el === document.activeElement), true);
  assert.deepEqual(faults, []);
});

async function openRailMap(t, viewport, reducedMotion = 'reduce') {
  const world = worldOf(false), { state } = world, trouble = state.towns[2].id;
  state.attention = state.towns.slice(0, 4).map(({ id: townId, name }, n) => ({
    id: `rail-${n}`, type: townId === trouble ? 'error' : 'report', townId,
    title: townId === trouble ? `${name} needs help` : `News from ${name}`, detail: 'Look at the town.', at: state.now,
  }));
  const map = await openMap(t, { ...PHONE, viewport, reducedMotion }, undefined, answersOf(world));
  const { page, button, row } = map;
  await page.locator('.research-sign').waitFor();
  const flame = page.locator('#next .chips button').filter({ has: page.locator('.mark.error') });
  const open = async () => {
    await button.tap();
    await row.waitFor();
    await page.waitForFunction(() => !document.querySelector('.strip').getAnimations().length);
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
  };
  return { ...map, flame, open, first: state.towns[0].id, trouble };
}

test('open Towns in short landscape clears arriving shortcuts and both taps work', { timeout: 25_000 }, async (t) => {
  const { page, faults, button, row, flame, open, first, trouble } = await openRailMap(t, { width: 667, height: 375 }, 'no-preference');
  const selection = (id) => page.waitForFunction(async (id) => {
    const { game } = await import('/hud/game.js');
    return game.sel?.type === 'town' && game.sel.id === id;
  }, id, { timeout: 2000 });
  const tap = async (control) => {
    const [x, y] = await control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    await page.touchscreen.tap(x, y);
  };
  await open();
  const arrival = await page.evaluate(async (trouble) => {
    const { game, receive } = await import('/hud/game.js');
    const strip = document.querySelector('#towns'), chips = document.querySelector('#next .chips');
    receive({ ...game.state, attention: game.state.attention.map((call) => call.townId === trouble ? { ...call, id: 'rail-arriving' } : call) });
    await Promise.resolve(); // render the fixture's update before the frame that fits the rail
    const chip = chips.querySelector('[data-k="rail-arriving"]'), slot = chip.parentElement;
    const animations = chips.getAnimations({ subtree: true }).filter((animation) => animation.animationName === 'chip');
    // Hold the real entrance animation at its translated start while layout is measured.
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 0;
    }
    const measure = () => ({
      stripRight: strip.getBoundingClientRect().right,
      slotLeft: slot.getBoundingClientRect().left,
      chipLeft: chip.getBoundingClientRect().left,
      open: strip.classList.contains('open'),
    });
    const frame = () => new Promise(requestAnimationFrame);
    await frame();
    await frame();
    const before = measure();
    for (const animation of animations) animation.play();
    await Promise.all(animations.map((animation) => animation.finished));
    return { before, after: measure() };
  }, trouble);
  t.diagnostic(`chip entrance: ${JSON.stringify(arrival)}`);
  const { before, after } = arrival;
  assert.ok(before.chipLeft > before.slotLeft + 8, 'sampled while the chip was still translated');
  assert.equal(after.chipLeft, after.slotLeft, 'the chip settled at its slot');
  assert.ok(before.open && after.open, 'Towns stayed open through the update');
  assert.deepEqual([before.slotLeft - before.stripRight, after.slotLeft - after.stripRight], [8, 8], 'clearance before and after the animation');
  const strip = await row.boundingBox(), fire = await flame.boundingBox();
  assert.ok(fire.y < strip.y + strip.height && fire.y + fire.height > strip.y, JSON.stringify({ strip, fire }));
  const crossing = await page.locator('#next button').evaluateAll((buttons, { top, bottom }) => buttons.flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.top < bottom && r.bottom > top ? [{ label: el.getAttribute('aria-label') || el.textContent, left: r.left }] : [];
  }), { top: strip.y, bottom: strip.y + strip.height });
  assert.ok(crossing.every(({ left }) => strip.x + strip.width < left), JSON.stringify({ strip, crossing }));
  assert.ok(await row.locator('ul').evaluate((el) => el.scrollWidth > el.clientWidth), 'the town chips still scroll');
  if (shots) await page.screenshot({ path: `${shots}/towns-rail-${chosen.replace('/', '-')}-667.png` });
  await tap(flame);
  await selection(trouble);
  assert.equal(await button.getAttribute('aria-expanded'), 'false');

  await open();
  const town = row.locator(`li button[data-k="${first}"]`);
  await town.scrollIntoViewIfNeeded();
  await tap(town);
  await selection(first);
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(faults, []);
  t.diagnostic(`strip right ${strip.x + strip.width}; crossing controls ${JSON.stringify(crossing)}; flame and town selected by touch`);
});

test('open Towns portrait geometry at 320 and 390', { timeout: 25_000 }, async (t) => {
  const { page, faults, button, row, flame, open } = await openRailMap(t, { width: 320, height: 693 });
  for (const [width, height] of [[320, 693], [390, 844]]) {
    if (width !== 320) await page.setViewportSize({ width, height });
    await open();
    const [toggle, strip, fire] = await Promise.all([button, row, flame].map((el) => el.boundingBox()));
    assert.ok(strip.x >= toggle.x + toggle.width && strip.x + strip.width <= width, JSON.stringify(strip));
    assert.ok(strip.y + strip.height < fire.y, 'the portrait shortcuts are below the strip');
    if (shots) await page.screenshot({ path: `${shots}/towns-rail-${chosen.replace('/', '-')}-${width}.png` });
    t.diagnostic(`${width}x${height}: ${JSON.stringify({ toggle, strip, fire })}`);
    await button.tap();
    await row.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(faults, []);
});

async function openLabelMap(t, theme) {
  const world = worldOf(false), { state } = world, [home, neighbor] = state.towns;
  if (theme === 'mist') home.name = 'Keystone on the Far Side of the Silver River and the Northern Mountains';
  Object.assign(neighbor, { q: home.q + 2, r: home.r - 1 });
  for (const advisor of state.advisors) advisor.visits = [];
  Object.assign(state, { towns: [home, neighbor], chancellor: null, units: [], finds: [], cities: [], trades: [] });
  const towns = state.towns.map(({ id, name, q, r }) => ({ id, name, q, r }));
  const { page, faults } = await openMap(t, { ...PHONE, viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' }, { id: theme, mode: 'light' }, answersOf(world));
  await page.evaluate(async ({ id, q, r }) => {
    const { select } = await import('/hud/orders.js');
    const { stage } = await import('/hud/stage.js');
    const { center } = await import('/world.js');
    select({ type: 'town', id });
    await document.fonts.ready;
    await new Promise(requestAnimationFrame); // let selection's camera reveal and font layout finish
    const eye = center(q, r);
    stage.view.setCamera({ x: eye.x, y: eye.y - 0.6, span: 10 }, { animate: false });
  }, towns[0]);
  const label = (name) => page.locator(`#labels .banner[aria-label^="${name}."]`);
  const marks = await Promise.all(towns.map(({ name }) => label(name).elementHandle()));
  assert.equal(await marks[0].getAttribute('aria-pressed'), 'true');
  return { page, faults, home: towns[0], marks };
}

for (const theme of ['mist', 'today']) test(`town label layout on resize in ${theme}`, { timeout: 25_000 }, async (t) => {
  const { page, faults, home, marks } = await openLabelMap(t, theme);
  let fit;
  for (const [orientation, narrowHeight, wideHeight] of [['portrait', 640, 640], ['landscape', 300, 430]]) {
    const widths = [];
    for (const width of [320, 500, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? narrowHeight : wideHeight });
      const at = await page.evaluate(async ({ marks, home, width, theme }) => {
        const { stage } = await import('/hud/stage.js');
        let result;
        for (let i = 0; i < 30; i++) {
          await new Promise(requestAnimationFrame);
          const boxes = marks.map((el) => el.getBoundingClientRect());
          const [a, b] = boxes;
          const error = a.x + a.width / 2 - stage.view.project(home.q, home.r, 0.72).x;
          const visible = marks.every((el) => el.isConnected && !el.hidden);
          const overlap = a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top;
          const placed = innerWidth === width && visible && (theme === 'today' || (!overlap && Math.abs(error) <= 1));
          result = { width: a.width, fit: marks.map((el) => el.className), band: innerWidth / stage.view.getCamera().span, error, visible, overlap, placed };
          if (placed) break;
        }
        return result;
      }, { marks, home, width, theme });
      assert.ok(at.placed, `${orientation} at ${width}px: ${JSON.stringify(at)}`);
      assert.ok(at.band >= 30, `${orientation} at ${width}px left the zoom band (${at.band})`);
      fit ??= at.fit;
      assert.deepEqual(at.fit, fit, 'the same labels keep their fit classes');
      widths.push(at.width);
      if (shots) await page.screenshot({ path: `${shots}/labels-${theme}-${orientation}-${widths.length}-${width}.png` });
    }
    assert.equal(widths[2], widths[0], 'restoring the viewport restores the label width');
    if (theme === 'mist') assert.ok(widths[1] > widths[0], 'the long label grows when given more room');
    else assert.equal(widths[1], widths[0], 'Today leaves the label width alone');
    t.diagnostic(`${orientation}: ${widths.join(' → ')} px${theme === 'mist' ? ', centered and separate' : ', unchanged'}`);
  }
  assert.deepEqual(faults, []);
});

test('a trailing Mist resize waits two frames for the final label width', { timeout: 25_000 }, async (t) => {
  const { page, faults, home, marks: [label] } = await openLabelMap(t, 'mist');
  const result = await page.evaluate(async ({ label, home }) => {
    const { place } = await import('/hud/labels.js');
    const { stage } = await import('/hud/stage.js');
    const { game } = await import('/hud/game.js');
    const { setLook } = await import('/look.js');
    place(); // Keep a measurement in the cache from before the resizes.
    const view = stage.view, fit = label.className, away = game.away;
    const nativeWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    const pending = new Map(), measured = [];
    let frame = 0, id = 0, width = innerWidth, layoutWidth = label.offsetWidth;
    const advance = () => {
      frame++;
      for (const id of [...pending.keys()]) {
        const callback = pending.get(id);
        pending.delete(id);
        callback?.(performance.now());
      }
    };
    const resize = (next) => {
      width = next;
      window.dispatchEvent(new Event('resize'));
    };
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => width });
      Object.defineProperty(label, 'offsetWidth', { configurable: true, get() {
        measured.push([frame, layoutWidth]);
        return layoutWidth;
      } });
      window.requestAnimationFrame = (callback) => (pending.set(++id, callback), id);
      window.cancelAnimationFrame = (id) => pending.delete(id);

      resize(400);
      advance();
      resize(500); // After the first resize's first frame, before its second.
      advance();
      resize(500); // A resize event at the same width must not restart the wait.
      layoutWidth = 260; // The final CSS layout catches up on the second frame.
      stage.view = { ...view, project(...args) {
        const p = view.project(...args);
        return { ...p, x: p.x + 12 };
      } };
      advance();
      const left = new DOMMatrixReadOnly(label.style.transform).m41;
      const error = left + layoutWidth / 2 - stage.view.project(home.q, home.r, 0.72).x;
      place(); // A normal draw at the same width should reuse the new measurement.
      const settled = measured.splice(0), sameFit = label.className === fit;

      game.away = true;
      resize(350);
      advance();
      layoutWidth = 210;
      advance();
      const whileAway = measured.splice(0);
      game.away = false;
      place(); // On return the first draw must measure, not reuse 260 px.
      const onReturn = measured.splice(0);

      resize(400);
      advance();
      setLook({ id: 'today' });
      advance();
      const inToday = measured.splice(0);
      return { settled, error, sameFit, whileAway, onReturn, inToday };
    } finally {
      stage.view = view;
      game.away = away;
      delete label.offsetWidth;
      if (nativeWidth) Object.defineProperty(window, 'innerWidth', nativeWidth);
      else delete window.innerWidth;
      window.requestAnimationFrame = request;
      window.cancelAnimationFrame = cancel;
    }
  }, { label, home });
  assert.deepEqual(result.settled, [[3, 260]], 'only the second frame of the final resize measures');
  assert.ok(result.sameFit && Math.abs(result.error) <= 1, JSON.stringify(result));
  assert.deepEqual(result.whileAway, [], 'do not measure the hidden map');
  assert.deepEqual(result.onReturn, [[5, 210]], 'measure on the first frame back');
  assert.deepEqual(result.inToday, [], 'a pending Mist resize does not measure in Today');
  assert.deepEqual(faults, []);
  t.diagnostic('260 px measured once on frame 3 (second frame of the final resize), on the current view; hidden map and Today were not measured');
});

for (const [screen, view] of [['phone', PHONE], ['desktop', { viewport: { width: 1440, height: 900 } }]]) {
  test(`one Escape cancels the scout's Move on ${screen}, not a hidden town fold`, { timeout: 25_000 }, async (t) => {
    const { page, faults, button, row } = await openMap(t, { ...view, reducedMotion: 'reduce' });
    const phone = screen === 'phone', scout = { type: 'unit', id: 'scout-1' };
    const selection = () => page.evaluate(async () => (await import('/hud/game.js')).game.sel);
    await page.evaluate(async (scout) => (await import('/hud/orders.js')).select(scout), scout);
    await page.locator('#panel h2', { hasText: 'Scout' }).waitFor();
    assert.deepEqual(await selection(), scout);

    const aim = page.locator('#prompt', { hasText: 'Choose where to go.' });
    const openWithKeyboard = async () => {
      await button.waitFor({ timeout: 2000 });
      await button.focus();
      assert.equal(await button.evaluate((el) => document.activeElement === el), true);
      await page.keyboard.press('Enter');
      await row.waitFor({ timeout: 2000 });
      assert.equal(await button.getAttribute('aria-expanded'), 'true');
    };
    if (phone) await openWithKeyboard();
    else {
      assert.equal(await button.isVisible(), false);
      await row.locator('li button').first().focus();
    }
    await page.keyboard.press('m');
    await aim.waitFor({ timeout: 2000 });
    if (phone) {
      assert.equal(await button.getAttribute('aria-expanded'), 'false', 'entering Move folds the row');
      assert.equal(await row.evaluate((el) => el.inert), true);
      await button.waitFor({ state: 'hidden', timeout: 1000 });
    }
    await page.keyboard.press('Escape');
    await aim.waitFor({ state: 'hidden', timeout: 1000 });
    assert.deepEqual(await selection(), scout, 'Escape canceled Move, not the selection');
    assert.equal(await page.locator('#map').evaluate((el) => document.activeElement === el), true);

    if (phone) {
      assert.equal(await button.getAttribute('aria-expanded'), 'false', 'the row does not reopen with the map');
      await openWithKeyboard();
      await page.waitForFunction(() => {
        const town = document.querySelector('.strip li button');
        town.focus({ preventScroll: true });
        return document.activeElement === town;
      }, undefined, { timeout: 2000 });
      await page.keyboard.press('Escape');
      await row.waitFor({ state: 'hidden', timeout: 2000 });
      assert.equal(await button.evaluate((el) => document.activeElement === el), true, 'visible fold restores focus');
      assert.deepEqual(await selection(), scout, 'ordinary Escape only closes the town row');
    } else {
      assert.equal(await row.isVisible(), true);
      assert.equal(await row.evaluate((el) => el.inert), false);
      await page.keyboard.press('Escape');
      assert.equal(await selection(), null, 'the next Escape clears the desktop selection');
    }
    assert.deepEqual(faults, []);
  });
}
