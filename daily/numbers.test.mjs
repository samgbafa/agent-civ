// Draws every page of the demo world, on a phone and on a wide screen. None may break, and there is one number: what waits for
// the player's answer or approval. Wherever a number stands it is that one, or the share of a governor in the list. Everything else has a dot.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env;
const PAGES = ['reports', 'history', 'messages', 'recordings', 'prepared', 'compute', 'advisors', 'advisor-aster', 'advisor-aster/about', 'chancellor', 'chancellor/about', 'chancellor/directions'];
const SCREENS = { phone: { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }, wide: { viewport: { width: 1300, height: 850 } } };

for (const [screen, view] of Object.entries(SCREENS)) test(`every page draws, and all numbers agree, on a ${screen} screen`, { timeout: 120_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: {}, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const page = await (await browser.newContext(view)).newPage();
  page.on('pageerror', (e) => faults.push(e.stack));
  const open = async (place) => {
    await page.goto(`http://127.0.0.1:${port}/?demo#${place}`);
    await page.locator(place === 'map' ? 'body.ready' : '#council h1:visible').first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(400);
    if (shots) await page.screenshot({ path: `${shots}/${screen}-${place.replaceAll('/', '-')}.png` });
    assert.deepEqual(faults, [], place);
  };
  /** The numbers that can be seen: { of, n }. of: the town or advisor that one stands beside, or null. */
  const numbers = () => page.evaluate(() => [...document.querySelectorAll('.count, .badge.calls, .mark')].filter((e) => e.getClientRects().length && /^\d/.test(e.textContent)).map((e) => ({
    of: e.closest('.rows a, .pinned a, .strip button')?.dataset.k ?? (e.closest('.banner') ? 'banner' : null), n: parseInt(e.textContent, 10) })));

  await open('governors/decisions');
  const before = await page.locator('.asked article.decision').count();
  assert.ok(before > 5);
  const card = page.locator('article.decision[data-id="ask-quotes"]');
  const use = (el) => view.hasTouch ? el.tap() : el.click();
  await use(card.getByRole('button', { name: 'Later', exact: true }));
  await use(page.getByRole('dialog').getByRole('button', { name: /In an hour/ }));
  await card.waitFor({ state: 'detached', timeout: 5000 });
  const all = await page.locator('.asked article.decision').count();
  assert.equal(all, before - 1);
  await use(page.getByText('1 for later', { exact: true }));
  assert.equal(await page.getByRole('link', { name: /May I quote visitors\?/ }).isVisible(), true);
  const agree = async (place) => {
    const seen = await numbers();
    for (const { n } of seen.filter((s) => !s.of)) assert.equal(n, all, place);
    return seen;
  };
  await agree('the inbox');
  await open('governors');
  const share = Object.fromEntries((await agree('the list')).filter((s) => s.of).map((s) => [s.of, s.n]));
  assert.equal(Object.values(share).reduce((sum, n) => sum + n, 0), all, 'the shares make up the whole');
  for (const id of Object.keys(share)) {
    await open('governors/' + id);
    await agree(id);
    const said = (await page.locator('.talk > article.said').allTextContents()).join('\n');
    assert.doesNotMatch(said, /\(suggested\)|Your decisions/, id + ' says a card again');
  }
  for (const place of PAGES) {
    await open('governors/' + place);
    await agree(place);
  }
  await open('map');
  assert.equal((await agree('the map')).length, 1, 'the number stands once on the map');
  for (const [name, button] of [['Settler', 'Move'], ['Scout', 'Talk'], ['Keystone', /Talk to|more message/]]) {
    await page.locator('#labels button', { hasText: name === 'Scout' ? /Researching/ : name }).first().dispatchEvent('click');
    await page.locator('#panel').getByRole('button', { name: button }).first().waitFor({ timeout: 5000 });
    assert.deepEqual(faults, [], 'the panel of ' + name);
  }
});
