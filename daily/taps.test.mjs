// Answers one card after the other, as fast as a person can: every tap has to count, for the card that was aimed at, and Undo has
// to bring a card back to its place in the feed. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHandler } from '../app.mjs';

const { CIV_PLAYWRIGHT: tools } = process.env, REACTS = 250; // ms from the look to the tap
async function open(t, { place = 'governors/decisions', css = (text) => text } = {}) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: {}, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true })).newPage();
  let styled = false;
  await page.route(/\.css(\?|$)/, async (route) => { const answer = await route.fetch(); styled = true; await route.fulfill({ response: answer, body: css(await answer.text()) }); });
  await page.goto(`http://127.0.0.1:${port}/?demo#${place}`);
  await page.locator('article.decision .choice').first().waitFor();
  assert.ok(styled, 'the styles were not seen');
  await page.evaluate(() => {
    window.answered = [];
    document.addEventListener('card-answered', (e) => answered.push(e.detail.id));
    /** The first open choice in sight, once nothing moves any more: { id, x, y }. Scrolls when there is none, and null when all are answered. */
    window.look = async () => {
      const free = () => [...document.querySelectorAll('article.decision[data-phase="open"] .choice[data-k^="option:"]:not([aria-disabled])')];
      const place = () => free().map((el) => Math.round(el.getBoundingClientRect().top)).join();
      for (let was = null; was !== place();) { was = place(); await new Promise((go) => setTimeout(go, 100)); }
      const seen = (el) => { const { top, bottom } = el.getBoundingClientRect(); return top > 130 && bottom < innerHeight - 90; }, el = free().find(seen);
      if (!el) return free()[0]?.scrollIntoView({ block: 'center' }), free().length ? 'scrolled' : null;
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.closest('article').dataset.id, x: x + width / 2, y: y + height / 2 };
    };
  });
  return page;
}

for (const pace of [400, 1000]) test(`one answer every ${pace} ms`, { timeout: 60_000 }, async (t) => {
  const page = await open(t), aimed = [];
  for (let at; (at = await page.evaluate(() => look()));) {
    if (at === 'scrolled') continue;
    await sleep(REACTS);
    await page.touchscreen.tap(at.x, at.y);
    aimed.push(at.id);
    assert.ok(aimed.length < 20, 'taps were not taken: ' + aimed.join());
    await sleep(pace - REACTS);
  }
  assert.ok(aimed.length > 5);
  assert.deepEqual(await page.evaluate(() => answered), aimed);
});

test('Undo stays in the feed, and the card goes back to its place', { timeout: 60_000 }, async (t) => {
  const page = await open(t), order = () => page.$$eval('.asked:not(.approvals) article.decision', (all) => all.map((el) => el.dataset.id)), was = await order();
  const card = page.locator('.asked:not(.approvals) article.decision:not(:has(> .permission-note))').nth(1), id = await card.getAttribute('data-id');
  await card.locator('.choice[data-k^="option:"]').first().tap();
  await page.waitForFunction((id) => !document.querySelector(`article[data-id="${id}"]`), id);
  await page.locator('#dock button', { hasText: 'Undo' }).tap();
  await page.locator(`article[data-id="${id}"][data-phase="open"]`).waitFor();
  assert.deepEqual([await order(), new URL(page.url()).hash], [was, '#governors/decisions']);
  await sleep(500);
  assert.ok(await page.evaluate((id) => { const { top } = document.querySelector(`article[data-id="${id}"]`).getBoundingClientRect(); return top > 0 && top < innerHeight / 2; }, id), 'and it is in sight');
});

// An app opened from the home screen of an iPhone: 34 pixels at the bottom belong to the system.
const HOME = (text) => text.replaceAll('env(safe-area-inset-bottom)', '34px').replaceAll('env(safe-area-inset-top)', '59px');
for (const [what, option] of [['a choice', '.choice[data-k^="option:"]'], ['Allow', '[data-k="option:allow"]'], ['Deny', '[data-k="option:deny"]'], ['own words', null]])
  test(`Undo is in reach for as long as it counts, after ${what}, in the feed and on a page of its own`, { timeout: 60_000 }, async (t) => {
    const feed = await open(t, { css: HOME }), kind = what === 'a choice' || !option ? ':not(:has(> .permission-note))' : ':has(> .permission-note)';
    const id = await feed.locator(`.asked:not(.approvals) article.decision${kind}`).first().getAttribute('data-id');
    for (const page of [feed, await open(t, { css: HOME, place: 'governors/decisions/' + id })]) {
      const card = page.locator(`article.decision[data-id="${id}"]`), undo = page.locator('#dock button', { hasText: 'Undo' });
      if (option) await card.locator(option).first().tap();
      else {
        await card.locator('[data-k="own"]').tap();
        await card.locator('textarea').fill('My own words');
        await card.locator('.send').tap();
      }
      const start = Date.now();
      await undo.waitFor({ timeout: 2000 });
      const inReach = () => undo.evaluate((el) => { const r = el.getBoundingClientRect(), on = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.height >= 44 && r.bottom <= innerHeight - 34 && el.contains(on); });
      while (Date.now() - start < 4800) {
        assert.ok(await inReach(), `after ${Date.now() - start} ms`);
        await sleep(300);
      }
      await undo.tap();
      await page.locator(`article.decision[data-id="${id}"][data-phase="open"]`).waitFor();
      await undo.waitFor({ state: 'hidden' });
      if (!option) assert.equal(await card.locator('textarea').inputValue(), 'My own words');
    }
  });
