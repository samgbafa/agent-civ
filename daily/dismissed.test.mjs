// Puts reports away by touch, on two devices at once, without a line, over a reload, and back again.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { openStage } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env;
const FOUND = 'The backup ran at the same time as the sale, and the disk was full.';
const report = (title, found = FOUND) => `**Report: ${title}**\n\n**Why we did this**\nCustomers complained.\n\n**What we found**\n${found}\n\n**What we suggest**\nRun the backup at night.`;

test('a report that is put away is gone at once, everywhere, and stays gone until something in it is new', { timeout: 240_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage({ now: Date.now });
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); await stage.close(); });
  const id = await stage.town(), faults = [];
  await stage.say(id, ['Shop', 'Lamp', 'Door', 'Clock'].map((name) => report('Why the ' + name + ' was slow')).join('\n\n'));
  await stage.game.state();
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on('pageerror', (e) => faults.push(e.stack));
    await page.goto(`http://127.0.0.1:${port}/#governors/reports`);
    const card = (name) => page.locator('.asked article.report', { hasText: 'Why the ' + name + ' was slow' });
    return { context, page, card, done: async (name) => {
      await page.waitForTimeout(700); // nobody taps while things still move
      await card(name).getByRole('button', { name: 'Done', exact: true }).tap();
    }, shot: async (name) => shots && page.screenshot({ path: `${shots}/${name}.png` }) };
  };
  const phone = await open(), other = await open();
  for (const { card } of [phone, other]) await card('Clock').waitFor();
  assert.equal(await phone.page.locator('.asked article.report').count(), 4);
  await phone.shot('3-reports');

  await t.test('gone at once here, and on the other device', async () => {
    await phone.done('Lamp');
    await phone.card('Lamp').waitFor({ state: 'detached', timeout: 3000 });
    await phone.page.locator('#dock').getByText('Report put away').waitFor();
    await phone.shot('3-put-away');
    await other.card('Lamp').waitFor({ state: 'detached' });
    assert.equal(await other.page.locator('.asked article.report').count(), 3);
  });

  await t.test('Undo brings it back on both', async () => {
    await phone.done('Door');
    await phone.card('Door').waitFor({ state: 'detached', timeout: 3000 });
    await phone.page.locator('#dock').getByRole('button', { name: 'Undo' }).tap();
    await phone.card('Door').waitFor();
    await phone.page.waitForTimeout(3500);
    assert.deepEqual([await phone.card('Door').count(), await other.card('Door').count()], [1, 1]);
  });

  await t.test('without a line it goes too, also over a reload, and the server hears of it later', async () => {
    let cut = true;
    await phone.page.route('**/api/report/mark', (route) => (cut ? route.abort() : route.fallback()));
    await phone.done('Shop');
    await phone.card('Shop').waitFor({ state: 'detached', timeout: 3000 });
    await phone.page.reload();
    await phone.card('Clock').waitFor();
    assert.equal(await phone.card('Shop').count(), 0, 'after a reload');
    assert.equal(await other.card('Shop').count(), 1, 'nobody else can know');
    cut = false;
    await phone.page.reload();
    await other.card('Shop').waitFor({ state: 'detached' });
  });

  await t.test('the same in other words does not bring it back, and a fact does', async () => {
    await phone.page.unrouteAll();
    await stage.say(id, report('Why the Lamp was slow', 'The backup was running at the same time as the sale. The disk was full, too.'));
    await stage.game.state();
    await phone.page.reload();
    await phone.card('Clock').waitFor();
    assert.equal(await phone.card('Lamp').count(), 0);
    await phone.page.getByRole('link', { name: 'History' }).tap();
    await phone.page.getByText('Written again since, with nothing new').waitFor();
    assert.equal(await phone.page.locator('.decision-history .came', { hasText: 'Report, done' }).count(), 2);
    await phone.shot('3-history');
    await phone.page.goto(`http://127.0.0.1:${port}/#governors/reports`);
    await stage.say(id, report('Why the Lamp was slow', FOUND + ' It runs at 3 am now.'));
    await stage.game.state();
    await phone.card('Lamp').waitFor();
    await other.card('Lamp').waitFor();
    assert.match(await phone.card('Lamp').locator('.card-routing').textContent(), /Updated\. New: What we found/);
    await phone.shot('3-news');
  });
  assert.deepEqual(faults, []);
});
