// Without a connection every page stands still: none asks again and again, or draws itself without end. And what could not be loaded comes by
// itself once there is a connection again. In the world of every-panel.test.mjs. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHandler } from '../app.mjs';
import { openStage } from '../testing.mjs';
import { OURS, answersOf, pagesOf, thingsOf, worldOf } from './every-world.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_BROWSERS } = process.env, BROWSERS = CIV_BROWSERS?.split(',') ?? ['webkit', 'chromium'];
const WATCH_MS = 500, MOST = 4; // so long each page is watched, and how often it may draw or ask in that time
const FROZEN_MS = 8000;

async function openWorld(t, name) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const stage = await openStage(), browser = await createRequire(tools + '/')('playwright-core')[name].launch();
  let handle, isCut = false;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await Promise.race([browser.close(), sleep(3000)]); server.closeAllConnections(); server.close(); await stage.close(); });
  const world = worldOf(true), { state } = world, answers = answersOf(world), context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }), faults = [];
  state.held = true;
  const said = { ...state.cities[0], messages: [{ id: 'm1', at: Date.now(), mine: false, towns: [], text: 'The harbour is open.' }], loaded: true, odd: 0, more: false };
  await context.route('**/api/**', (r) => {
    if (isCut) return r.abort();
    const url = r.request().url(), { pathname } = new URL(url);
    const json = pathname === '/api/cities/read' ? said : pathname === '/api/held/list' ? { state: 'ok', items: [{ id: 'h1', hold: '1', heldAt: Date.now(), why: [], kind: 'comment' }], odd: 0, to: null } : pathname === '/api/held/show' ? { state: 'failed' } : answers(url);
    return json ? r.fulfill({ json, headers: OURS }) : r.fallback();
  });
  /** A page that has the state and nothing else, and has lost the connection. */
  async function lonely() {
    isCut = false;
    const page = await context.newPage();
    page.on('pageerror', (e) => { if (faults.length < 5) faults.push(e.stack || String(e)); });
    await page.goto(origin + '/#governors', { waitUntil: 'commit' });
    await page.locator('.side .rows a').first().waitFor();
    await cut(page);
    await page.evaluate(async () => {
      window.count = { drawn: 0, asked: 0 };
      (await import('/hud/game.js')).onRender(() => { count.drawn++; });
      const real = window.fetch;
      window.fetch = (...all) => { count.asked++; return real(...all); };
    });
    return page;
  }
  async function cut(page) {
    isCut = true;
    await page.evaluate(async () => {
      const { isAway } = await import('/hud/link.js'), { game } = await import('/hud/game.js');
      dispatchEvent(new Event('online')); // so that it asks now
      while (!isAway() || !game.state) await new Promise((go) => setTimeout(go, 50));
    });
  }
  return { state, lonely, faults, join: () => { isCut = false; } };
}
const inTime = (promise, ms) => Promise.race([promise, new Promise((_, fail) => { const timer = setTimeout(() => fail(Error('frozen')), ms); promise.finally(() => clearTimeout(timer)).catch(() => {}); })]);

for (const name of BROWSERS) test(`${name}: every page stands still without a connection`, { timeout: 280_000 }, async (t) => {
  const { state, lonely, faults } = await openWorld(t, name), bad = [];
  const ways = [...Object.entries(thingsOf(state)).map(([what, selection]) => ['on the map: ' + what, { selection }]), ...pagesOf(state).map((where) => ['#governors/' + where, { where }]), ['the devices window', { button: 'Devices' }]];
  const page = await lonely();
  for (const [what, way] of ways) try {
    const seen = await inTime(page.evaluate(async ([{ selection, where, button }, ms]) => {
      if (selection) location.hash = 'map', await new Promise((go) => setTimeout(go, 60)), (await import('/hud/orders.js')).select(selection);
      else if (button) document.querySelector('.access-account').click();
      else location.hash = 'governors' + (where && '/' + where);
      await new Promise((go) => setTimeout(go, 250));
      for (const d of document.querySelectorAll('#panel details, #council details')) d.open = true; // what loads only when it is opened
      await new Promise((go) => setTimeout(go, 250));
      Object.assign(count, { drawn: 0, asked: 0 });
      await new Promise((go) => setTimeout(go, ms));
      return { ...count };
    }, [way, WATCH_MS]), FROZEN_MS);
    if (seen.drawn > MOST || seen.asked > MOST) bad.push(`${what}: draws ${seen.drawn} times and asks ${seen.asked} times in ${WATCH_MS} ms`);
  } catch (error) {
    bad.push(`${what}: ${error.message.split('\n')[0]}`);
    break; // the browser itself can stand still now
  }
  t.diagnostic(`${name}: ${ways.length} pages`);
  assert.deepEqual([bad, faults], [[], []]);
});

for (const name of BROWSERS) test(`${name}: what could not be loaded comes by itself with the connection`, { timeout: 280_000 }, async (t) => {
  const { state, lonely, faults, join } = await openWorld(t, name), advisor = state.advisors[0], find = state.finds[0], city = state.cities[0];
  const select = async (selection) => { location.hash = 'map'; await new Promise((go) => setTimeout(go, 60)); (await import('/hud/orders.js')).select(selection); };
  const PAGES = {
    'a city state': [select, { type: 'city', id: city.id }, '#panel', 'The harbour is open.'], 'the notes of a find': [select, { type: 'find', id: find.id }, '#panel', 'It found land.'],
    'research': ['research/passkeys', '#council', 'It works.'], 'a former governor': ['town-1/former/gov-1-before', '#council', 'Done. All is well.'], 'a worker': [`${state.towns[0].id}/worker/${state.towns[0].workers[0].id}`, '#council', 'Done. All is well.'],
    'the profile of the chancellor': ['chancellor/about', '#council', 'You are calm.'], 'directions': ['chancellor/directions', '#council', 'Hold the release.'],
    'an advisor': [advisor.id + '/about', '#council', null], 'a visit': [`${advisor.id}/visit/${advisor.visits.find((v) => v.state === 'reported').id}`, '#council', null],
  };
  const text = (page, box) => page.evaluate((box) => document.querySelector(box).innerText.replace(/\s+/g, ' '), box);
  for (const [what, way] of Object.entries(PAGES)) {
    const page = await lonely(), [box, words] = way.slice(-2);
    if (typeof way[0] === 'function') await page.evaluate(way[0], way[1]);
    else await page.evaluate((where) => { location.hash = 'governors/' + where; }, way[0]);
    await page.waitForTimeout(400);
    await page.evaluate(() => { for (const d of document.querySelectorAll('#panel details, #council details')) d.open = true; });
    await page.waitForTimeout(400);
    const before = await text(page, box);
    if (words) assert.ok(!before.includes(words), what + ' cannot be here yet');
    else assert.match(before, /needs a connection/, what);
    join();
    let now;
    for (let n = 0; n < 150; n++) {
      now = await text(page, box);
      if (words ? now.includes(words) : !/needs a connection/.test(now)) break;
      await page.waitForTimeout(100);
    }
    assert.ok(words ? now.includes(words) : !/needs a connection/.test(now), `${what} comes by itself, and not: ${now.slice(0, 600)}`);
    await page.close();
  }
  assert.deepEqual(faults, []);
});
