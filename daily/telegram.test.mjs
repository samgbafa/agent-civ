// Real map routes and rendering with a signed-in test session, loopback Bot API, and a stand-in Paseo.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAccess } from '../access.mjs';
import { digest, openAccess } from '../access-store.mjs';
import { createHandler } from '../app.mjs';
import { inlinePaseo, openStage, until } from '../testing.mjs';
import { approvedTelegram, fakeTelegram, OWNER, update } from '../testing-telegram.mjs';

inlinePaseo();
const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env;

for (const mode of ['waiting code', 'one-time link']) test(`Pair Merrick by ${mode} on touch WebKit at 402×874`, { timeout: 40000 }, async (t) => {
  assert.ok(tools);
  const bot = await fakeTelegram(t), stage = await openStage({ telegram: { fetch: bot.fetch, everyMs: 25, pollingSeconds: 0 } });
  const root = join(stage.root, 'merrick');
  await mkdir(root);
  await writeFile(join(root, 'profile.md'), '---\nname: Merrick\nspecialty: Direction\n---\nPlain words.');
  const ledger = openAccess(stage.home); ledger.reset(OWNER);
  const access = createAccess(stage.home, { now: () => stage.clock });
  t.after(async () => { access.close(); ledger.close(); await stage.close(); });
  await stage.game.act('chancellor/create', { from: root });
  await stage.game.settled();
  const { id } = (await stage.game.state()).chancellor.governor;
  await stage.say(id, 'The realm is in good order.');
  await approvedTelegram(stage, id);
  stage.open();
  const server = http.createServer((...args) => handle(...args));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  const handle = createHandler({ game: stage.game, port, access });
  const { webkit } = createRequire(tools + '/')('playwright-core'), browser = await webkit.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
  const token = 'b'.repeat(43);
  assert.ok(ledger.issue({ hash: digest(token), id: 'test-safari', origin, now: stage.clock, device: 'Safari', ...ledger.current() }, false));
  await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(7500);
  page.on('pageerror', (error) => errors.push(error.message));
  const snap = async (name) => { if (shots && mode === 'waiting code') await page.screenshot({ path: join(shots, name + '.png') }); };
  await page.goto(origin + '/#governors/chancellor/about');
  const fold = page.locator('details.drawer').filter({ has: page.getByRole('heading', { name: 'Telegram', exact: true }) });
  await fold.locator('summary').first().tap();
  const code = fold.getByLabel('Did you already send a code to the bot? Type it here');
  await code.waitFor();
  assert.match(await fold.innerText(), /Merrick · @FakeMerrick_bot/);
  assert.deepEqual(bot.calls.map((c) => c.method), ['getMe', 'getWebhookInfo']);
  await snap('00-connect');
  if (mode === 'waiting code') {
    await code.fill(' Ex Am-Ple ');
    bot.waiting.push(update(1, 'example', stage.clock));
  }
  await fold.getByRole('button', { name: 'Connect', exact: true }).tap();
  if (mode === 'one-time link') {
    await fold.getByRole('button', { name: 'Make pairing link', exact: true }).tap();
    const link = fold.getByRole('link', { name: 'Open Telegram' });
    await link.waitFor();
    const start = new URL(await link.getAttribute('href')).searchParams.get('start');
    bot.waiting.push(update(1, `/start ${start}`, stage.clock));
  }
  const yes = fold.getByRole('button', { name: 'Yes, that’s me' });
  await yes.waitFor();
  assert.equal(bot.sent.length, 0, 'the bot stands by until the map confirms');
  assert.match(await fold.innerText(), /Linden Example\s+@linden_example · ID 111\s+Code sent/);
  await yes.scrollIntoViewIfNeeded();
  await snap('01-confirm-account');
  await yes.tap();
  await fold.getByText('On since', { exact: false }).waitFor();
  await until(() => bot.sent.length === 1, 'confirmation sent');
  const tells = fold.getByRole('checkbox', { name: 'Tell me about new cards' });
  assert.equal(await tells.isChecked(), true, 'on from the start');
  await snap('02-telegram-on');
  for (const on of [false, true]) {
    await tells.tap();
    await until(async () => (await stage.game.telegram.view().notices) === on && await tells.isEnabled(), 'switched');
    assert.equal(await tells.isChecked(), on);
  }
  await stage.paseo(() => {});
  bot.waiting.push(update(2, 'Is the harbor open?\n**Plain text from Telegram.**', stage.clock));
  await until(async () => (await stage.said(id)).some((line) => line.includes('harbor')), 'Merrick received Telegram text');
  await stage.say(id, 'The harbor is open.');
  await stage.game.state();
  await until(() => bot.sent.length === 2, 'Merrick replied to Telegram');
  await page.goto(origin + '/#governors/chancellor');
  const mine = page.locator('.telegram-words');
  await mine.waitFor();
  assert.match(await mine.innerText(), /\*\*Plain text from Telegram\.\*\*/);
  assert.equal(await mine.locator('strong, a').count(), 0);
  await page.getByText('Via Telegram', { exact: true }).waitFor();
  await page.getByText('The harbor is open.', { exact: true }).waitFor();
  await mine.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await snap('03-merrick-chat');
  await page.goto(origin + '/#governors/chancellor/about');
  await fold.locator('summary').first().tap();
  await fold.getByRole('button', { name: 'Switch off', exact: true }).tap();
  await fold.getByRole('button', { name: 'Switch off and delete token' }).tap();
  await fold.getByRole('button', { name: 'Open token request' }).waitFor();
  assert.deepEqual(errors, []);
});
