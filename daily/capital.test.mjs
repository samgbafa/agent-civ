// The chancellor's city with a finger on a phone: it is the first of the towns, opens like them, one can talk there and rename it, and a long press on
// his face finds it.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { hold } from './holding.mjs';

const { CIV_PLAYWRIGHT: tools } = process.env;

async function open(t, more) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: {}, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, ...more }), page = await context.newPage(), faults = [];
  page.on('pageerror', (e) => faults.push(e.stack || String(e)));
  await page.goto(`http://127.0.0.1:${port}/?demo#governors`);
  await page.locator('.pinned [data-k=chancellor]').waitFor({ timeout: 25_000 });
  const selected = () => page.evaluate(async () => (await import('/hud/game.js')).game.sel);
  /** Waits until the camera rests. */
  const rests = async () => {
    const at = () => page.evaluate(async () => JSON.stringify((await import('/hud/stage.js')).stage.view.getCamera()));
    for (let last = null, n = 0; n < 40; n++) {
      const now = await at();
      if (now === last) return;
      last = now;
      await page.waitForTimeout(400);
    }
  };
  return { page, faults, selected, rests };
}

test('a long press on his face finds the capital, it opens like a town, one talks there and renames it', { timeout: 120_000 }, async (t) => {
  const { page, faults, selected, rests } = await open(t);
  await hold(page, page.locator('.pinned [data-k=chancellor]'));
  await page.getByRole('button', { name: 'Show on the map' }).tap();
  await page.locator('body.ready').waitFor({ timeout: 60_000 });
  assert.deepEqual(await selected(), { type: 'town', id: 'chancellor' });
  await rests();
  const label = page.locator('#labels .banner', { hasText: 'The Capital' }), first = page.locator('.strip li').first();
  const box = await label.boundingBox(), sheet = await page.locator('#panel').boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 402 && box.y > 60 && box.y + box.height < sheet.y, JSON.stringify({ box, sheet }));
  await page.locator('#panel [data-k=close]').tap();
  await page.waitForFunction(() => document.getElementById('panel').hidden);
  await rests();
  assert.equal(await page.locator('.strip li').count(), Number(await page.locator('.stat[title=Towns] b').textContent()));
  assert.match(await first.textContent(), /The Capital/);
  await label.tap();
  const panel = page.locator('#panel');
  await panel.locator('h2', { hasText: 'The Capital' }).waitFor();
  const parts = () => panel.locator('.folds > details:not([hidden]) h3').allTextContents(), his = await parts();
  await panel.locator('textarea[name=message]').fill('Is the launch on track?');
  await panel.locator('button[type=submit].send').tap();
  await panel.getByText('Is the launch on track?').first().waitFor();
  await panel.locator('[data-k=talk]').tap();
  await page.waitForFunction(() => location.hash === '#governors/chancellor');
  await page.locator('#council').getByText('Is the launch on track?').first().waitFor();
  await page.locator('#council .heading .map').first().tap();
  await page.waitForFunction(() => !location.hash || location.hash === '#map');
  assert.deepEqual(await selected(), { type: 'town', id: 'chancellor' });
  await page.locator('.towns-toggle').tap();
  await page.locator('.strip li').nth(1).tap();
  await panel.locator('h2', { hasText: 'Keystone' }).waitFor();
  const theirs = await parts();
  assert.deepEqual(his.filter((name) => theirs.includes(name)), theirs.filter((name) => his.includes(name)), 'in the same order');
  assert.deepEqual(his.filter((name) => !theirs.includes(name)), ['Directions', 'End the office']);

  await page.evaluate(() => { location.hash = 'governors/chancellor/about'; });
  await page.locator('#council [data-k=rename-town]').tap();
  await page.locator('#new-town-name').fill('High Gate');
  await page.locator('#council .renaming [type=submit]').tap();
  await page.locator('#council .arms .office', { hasText: 'High Gate' }).waitFor();
  await page.evaluate(() => { location.hash = 'map'; });
  await page.waitForFunction(() => /High Gate/.test(document.querySelector('.strip li').textContent));
  assert.deepEqual(faults, []);
});
