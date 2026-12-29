// The app without a connection, with the real gate, the real server and a connection that is really cut: the server stops listening.
// What decides who may read what is on the device, and that no worker ever keeps the player out, is in offline-worker.test.mjs.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BROWSERS, openMap } from './offline-stage.mjs';

const CARD = `**Your decisions**
- **Shall the gate be blue?** It fades in the sun. Blue lasts longer, so I suggest that.
  Link: [Open the page](https://openkey.so/delegate?x=1) Type WDJB-MJHT there
  **Details**
  The paint shop has three kinds of blue, and the second one is the cheapest.
  - Blue (suggested)
  - Green`;

for (const name of BROWSERS) test(`${name}: it opens and can be read without a connection`, { timeout: 90_000 }, async (t) => {
  const { stage, by, town, cut, join, phone, faults } = await openMap(t, name), { context, open } = await phone();
  await stage.say(by, [...Array.from({ length: 30 }, (_, n) => `Report ${n}. The wall has grown by a row of stones.`), CARD]);
  let page = await open();
  await page.goto('#governors/decisions');
  await page.getByRole('heading', { name: 'Shall the gate be blue?' }).waitFor();
  await page.goto('#governors/' + town.id); // so it belongs to the chats that were opened last
  await page.getByText('Report 29.').waitFor();
  const { bytes, app } = await page.ready();
  t.diagnostic(`${bytes} bytes of text, ${app.files} files of the app with ${app.bytes} bytes`);
  await page.close();

  await cut();
  page = await open();
  await page.locator('.side .trouble').getByText(/^No connection\. This is from \d/).waitFor();
  await page.shot('list');
  await page.goto('#governors/decisions');
  const card = page.locator('article.decision');
  await card.getByRole('heading', { name: 'Shall the gate be blue?' }).waitFor();
  assert.match(await card.innerText(), /This card has a link\. It is not kept on this device/);
  await card.getByRole('button', { name: /^Details/ }).tap();
  await card.getByText('The paint shop has three kinds of blue').waitFor();
  await page.shot('card');
  const all = await page.locator('body').innerText();
  assert.ok(!/openkey\.so|WDJB|MJHT/.test(all), 'neither the link nor its code');
  await page.goto('#governors/' + town.id);
  await page.getByText('Report 29.').waitFor();
  await page.getByText(/^This is from \d.* There is no connection\.$/).waitFor();
  await page.shot('chat');
  await page.goto('#map');
  await page.locator('#labels button').first().waitFor({ state: 'attached' });
  await page.locator('#map .view canvas').first().waitFor();
  await page.shot('map');

  await stage.say(by, 'The gate is painted.');
  await join();
  await page.goto('#governors/' + town.id);
  await page.locator('.talk').getByText('The gate is painted.').waitFor({ timeout: 20_000 });
  assert.equal(await page.locator('.heading .trouble').isVisible(), false);
  await page.goto('#governors/decisions');
  await card.getByText('Open the page').waitFor(); // with a connection, all of the card is there again
  assert.equal(await page.getByText('This card has a link').count(), 0);
  assert.deepEqual(faults, []);
  await context.close();
});

for (const name of BROWSERS) test(`${name}: what is not on the device says so, and nothing is loaded for ever`, { timeout: 90_000 }, async (t) => {
  const { stage, by, second, other, cut, hang, phone, faults } = await openMap(t, name), { open } = await phone();
  await stage.say(by, 'All is well.');
  let page = await open();
  await page.ready((page) => page.evaluate(async (id) => Boolean(await (await import('/hud/offline.js')).chatIs(id)), second));
  await page.evaluate(async (id) => (await import('/hud/copy-store.js')).texts.drop(['chat:' + id]), second); // as if it had never come
  await page.close();
  await cut();
  page = await open('/#governors/' + other.id);
  await page.getByText('This is not on this device. It needs a connection.').waitFor();
  await page.goto('#governors/' + other.id + '/about');
  await page.shot('about');
  await page.close();

  await hang(); // the line is there and nobody answers, as with a VPN on a plane
  const began = Date.now();
  page = await open('/#governors/' + other.id);
  await page.getByText('This is not on this device. It needs a connection.').waitFor({ timeout: 20_000 });
  t.diagnostic(`opened after ${Date.now() - began} ms on a line that hangs`);
  assert.deepEqual(faults, []);
});

const ask = (...cards) => '**Your decisions**\n' + cards.map(([question, why = 'It is time.', more = '']) => `- **${question}** ${why}${more}\n  - Blue (suggested)\n  - Green`).join('\n');
/** Moves what is on the device into the past, as if so much time had gone by. */
const age = (page, ms) => page.evaluate((ms) => {
  for (const key of Object.keys(localStorage)) {
    const it = JSON.parse(localStorage.getItem(key));
    if (/^(message|answer|comment):/.test(key)) localStorage.setItem(key, JSON.stringify({ ...it, at: it.at - ms, ...(it.until && { until: it.until - ms }) }));
    if (key === 'offline') localStorage.setItem(key, JSON.stringify({ ...it, at: it.at - ms }));
  }
}, ms);

for (const name of BROWSERS) test(`${name}: what is written on a flight goes out by itself, also after ten hours and a new start`, { timeout: 90_000 }, async (t) => {
  const { stage, by, town, cut, join, phone, faults } = await openMap(t, name), { open } = await phone(), HOUR = 3_600_000;
  await stage.say(by, ask(['Which gate?'], ['Which wall?'], ['Which roof?']));
  let page = await open('/#governors/decisions');
  await page.getByRole('heading', { name: 'Which roof?' }).waitFor();
  await page.ready();
  await page.close();
  await cut();
  page = await open('/#governors/decisions');
  const card = (question) => page.locator('article.decision', { hasText: question });
  await page.locator('.heading .trouble').waitFor();
  for (const [question, option] of [['Which gate?', 'Blue'], ['Which wall?', 'Green'], ['Which roof?', 'Blue']]) {
    await card(question).locator('.choice', { hasText: option }).tap();
    await card(question).waitFor({ state: 'detached', timeout: 15_000 });
    await page.waitForTimeout(700); // the next one has just moved up, and a tap in that moment would not count
  }
  await page.goto('#governors/' + town.id);
  const box = page.locator(`[data-draft="order:${town.id}"]`);
  await box.fill('Please rest a day');
  await page.getByRole('button', { name: 'Send' }).tap();
  await page.locator('.heading .trouble').getByText('4 wait to go out').tap();
  await page.getByText('Your answer: Green').waitFor();
  await page.getByText('Please rest a day').waitFor();
  await page.shot('going-out');
  await age(page, 10 * HOUR);
  await page.close();

  page = await open('/#governors/messages'); // started anew, still without a connection
  await page.locator('.heading .trouble').getByText('4 wait to go out').waitFor();
  await page.close();
  await stage.say(by, ask(['Which wall?', 'It has fallen down since.'])); // that card is another one by now
  await join();
  const rejoined = Date.now();
  page = await open('/#governors/decisions');
  await page.getByRole('heading', { name: 'One answer did not go out by itself' }).waitFor({ timeout: 20_000 });
  assert.match(await page.locator('.left-behind').innerText(), /Which wall\?\s+You said: Green\s+The card has changed since\./);
  await page.shot('left-behind');
  await stage.game.settled();
  const checked = Date.now(), message = 'Please rest a day';
  let said = await stage.said(by);
  while (!said.some((it) => it.includes(message)) && Date.now() - checked < 10_000) {
    await page.waitForTimeout(100);
    said = await stage.said(by);
  }
  t.diagnostic(`Message observed ${Date.now() - rejoined} ms after reconnect, ${Date.now() - checked} ms after the first delivery check.`);
  assert.deepEqual([said.filter((it) => it.includes(message)).length, said.filter((it) => /Which gate/.test(it.split('[Map]')[0])).length, said.filter((it) => /Which roof/.test(it.split('[Map]')[0])).length, said.filter((it) => /Which wall/.test(it.split('[Map]')[0])).length], [1, 1, 1, 0]);
  assert.equal(await page.getByText('Send it now?').count(), 0);
  await card('Which wall?').locator('.choice', { hasText: 'Green' }).tap();
  await page.locator('.left-behind').waitFor({ state: 'detached' });
  assert.deepEqual(faults, []);
});
