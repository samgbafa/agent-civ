// The start page on a phone: pins, the menu, the search, the way back to the same place, and nothing that moves under a finger.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { hold } from './holding.mjs';

const { CIV_PLAYWRIGHT: tools } = process.env;
async function open(t) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: {}, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const page = await (await browser.newContext({ viewport: { width: 402, height: 600 }, isMobile: true, hasTouch: true })).newPage();
  page.on('pageerror', (e) => faults.push(e.stack));
  await page.goto(`http://127.0.0.1:${port}/?demo#governors`);
  await page.locator('.pinned a').first().waitFor();
  return { page, faults, ids: (where) => page.$$eval(where + ' a[data-k]', (all) => all.map((a) => a.dataset.k)) };
}

test('hold to pin, drag to another place, and unpin on the page of a governor', { timeout: 60_000 }, async (t) => {
  const { page, faults, ids } = await open(t), [he, first] = await ids('.pinned'), [next] = await ids('.rows');
  await hold(page, page.locator(`.rows a[data-k="${next}"]`));
  await page.getByRole('button', { name: 'Pin to the top' }).tap();
  await page.locator('.pinned a').nth(2).waitFor();
  assert.deepEqual(await ids('.pinned'), [he, first, next]);
  assert.ok(!(await ids('.rows')).includes(next), 'whoever is pinned is not in the list again');
  await page.waitForTimeout(500);
  const { x, y } = await page.locator('.pinned a').first().boundingBox();
  await hold(page, page.locator('.pinned a').nth(2), [[x + 60, y + 40], [x + 40, y + 40]]); // onto the chancellor
  await page.waitForTimeout(500);
  assert.deepEqual(await ids('.pinned'), [he, next, first], 'nobody comes to stand in front of him');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.locator(`.pinned a[data-k="${next}"]`).tap();
  await page.locator('.who').first().tap();
  await page.getByRole('button', { name: 'Unpin' }).tap();
  await page.getByRole('button', { name: 'Pin to the top' }).waitFor();
  assert.deepEqual(faults, []);
});

test('the chancellor is the first pin, a tap talks to him, and taken down he is the first in the list', { timeout: 60_000 }, async (t) => {
  const { page, faults, ids } = await open(t), him = page.locator('[data-k=chancellor]:visible'), up = await ids('.pinned'), rows = await ids('.rows');
  assert.equal(up[0], 'chancellor');
  await page.getByRole('list', { name: 'Pinned' }).getByRole('link', { name: /Merrick.*Chancellor/ }).tap();
  await page.waitForFunction(() => location.hash === '#governors/chancellor');
  await page.locator('.heading .back').tap();
  await hold(page, him, [[300, 300]]); // he does not follow the finger
  await page.getByRole('button', { name: 'Unpin' }).tap();
  await page.locator('.rows [data-k=chancellor]').waitFor();
  assert.deepEqual([await ids('.pinned'), await ids('.rows')], [up.slice(1), ['chancellor', ...rows]]);
  await hold(page, him);
  await page.getByRole('button', { name: 'Pin to the top' }).tap();
  await page.locator('.pinned [data-k=chancellor]').waitFor();
  assert.deepEqual([await ids('.pinned'), await ids('.rows')], [up, rows]);
  assert.deepEqual(faults, []);
});

test('the way back leads to the same place in the list, or in what was found', { timeout: 60_000 }, async (t) => {
  const { page, faults, ids } = await open(t), scroll = page.locator('.side .scroll'), down = () => scroll.evaluate((el) => Math.round(el.scrollTop));
  await scroll.evaluate((el) => { el.scrollTop = 180; });
  const was = await down();
  assert.ok(was > 100);
  await page.locator('.waits').tap();
  await page.locator('.screen h1').waitFor();
  await page.locator('.heading .back').tap();
  await page.locator('.waits').waitFor();
  assert.equal(await down(), was);
  await page.locator('.menu-button').tap();
  await page.getByRole('link', { name: 'Account usage' }).tap();
  await page.locator('.compute').waitFor();
  await page.locator('.heading .back').tap();
  await page.locator('.waits').waitFor();
  assert.equal(await down(), was);

  const field = page.locator('.search input');
  await field.fill('harbor');
  assert.deepEqual((await ids('.found .rows'))[0], 'town-2');
  await page.locator('.found a').first().tap();
  await page.locator('.screen h1').waitFor();
  await page.locator('.heading .back').tap();
  await page.locator('.found').waitFor();
  assert.equal(await field.inputValue(), 'harbor');
  await page.locator('.clear').tap();
  assert.equal(await down(), was);
  assert.deepEqual(faults, []);
});

test('the bar at the bottom covers neither the last row nor what the menu says', { timeout: 60_000 }, async (t) => {
  const { page } = await open(t);
  await page.locator('.side .scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const last = await page.locator('.side .rows a').last().boundingBox(), button = await page.locator('.menu-button').boundingBox();
  assert.ok(last.y + last.height <= button.y);
  const n = parseInt(await page.locator('.waits .count').textContent(), 10);
  await page.locator('.menu-button').tap();
  await page.waitForTimeout(400);
  assert.equal(parseInt(await page.locator('dialog[open] .count').textContent(), 10), n);
  const close = await page.locator('dialog[open]').getByRole('button', { name: 'Close' }).boundingBox();
  assert.deepEqual([Math.round(close.x), Math.round(close.y)], [Math.round(button.x), Math.round(button.y)]);
});
