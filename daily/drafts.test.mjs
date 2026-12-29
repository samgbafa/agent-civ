// One player with two devices, both signed in: a phone and a computer. What is begun on one is gone on with on the other.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { openDrafts } from '../drafts.mjs';
import { openStage, until } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools } = process.env, OWNER = '0x' + 'a1'.repeat(20);
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' };
const DESK = { viewport: { width: 1300, height: 850 } };
const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function open(t) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage();
  stage.open();
  const id = await stage.town(), town = (await stage.game.state()).towns.find((it) => it.governor.id === id);
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, access = createAccess(stage.home), drafts = openDrafts({ dir: join(stage.root, 'drafts') }), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: stage.game, port, access, drafts });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); access.close(); await stage.close(); });
  const ledger = openAccess(stage.home);
  t.after(() => ledger.close());
  let first = true;
  const device = async (kind) => {
    const context = await browser.newContext(kind), token = secret();
    assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: OWNER, generation: ledger.current().generation }, first));
    first = false;
    await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
    const page = await context.newPage();
    page.on('pageerror', (e) => faults.push(e.stack));
    await page.goto(`${origin}/#governors/${town.id}`);
    const box = page.locator(`[data-draft="order:${town.id}"]`);
    await box.waitFor();
    return { context, page, box, has: (text) => page.waitForFunction(([name, text]) => document.querySelector(`[data-draft="${name}"]`)?.value === text, ['order:' + town.id, text], { timeout: 15_000 }) };
  };
  return { stage, id, town, faults, phone: await device(PHONE), desk: await device(DESK) };
}

test('from the phone to the computer and back, and sent from there', { timeout: 60_000 }, async (t) => {
  const { stage, id, faults, phone, desk } = await open(t);
  await phone.box.pressSequentially('Please look at the gate');
  await desk.has('Please look at the gate');
  await desk.page.reload();
  await desk.has('Please look at the gate');
  await desk.box.click();
  await desk.box.press('End');
  await desk.box.pressSequentially(', soon');
  await phone.has('Please look at the gate, soon');
  // The caret stays with the words around it, also when something changes before it.
  await desk.box.evaluate((box) => box.setSelectionRange(box.value.length - 4, box.value.length - 4));
  await sleep(1600);
  await phone.box.press('Home');
  await phone.box.pressSequentially('Ilyen: ');
  await desk.has('Ilyen: Please look at the gate, soon');
  assert.equal(await desk.box.evaluate((box) => box.value.slice(box.selectionStart)), 'soon');
  await desk.box.press('Enter');
  await phone.has('');
  await until(async () => (await stage.said(id)).some((text) => text.startsWith('Ilyen: Please look at the gate, soon')), 'the message');
  await sleep(2500);
  assert.deepEqual([await phone.box.inputValue(), await desk.box.inputValue()], ['', '']);
  assert.deepEqual(faults, []);
});

test('written on both without a line: both texts stand in both boxes, and the page says so', { timeout: 60_000 }, async (t) => {
  const { faults, phone, desk } = await open(t);
  await Promise.all([phone, desk].map((it) => it.context.setOffline(true)));
  await phone.box.pressSequentially('From the phone');
  await desk.box.fill('From the desk');
  await sleep(2000);
  await phone.context.setOffline(false);
  await sleep(3000);
  await desk.context.setOffline(false);
  await Promise.any([desk, phone].map(({ page }) => page.getByText('Both texts are in the box now').waitFor({ timeout: 30_000 })));
  await until(async () => (await phone.box.inputValue()) === (await desk.box.inputValue()), 'both the same');
  assert.deepEqual((await phone.box.inputValue()).split('\n').sort(), ['From the desk', 'From the phone']);
  assert.deepEqual(faults, []);
});

test('several questions on one card: what is written on both devices stays, also while one of them goes on writing', { timeout: 60_000 }, async (t) => {
  const { stage, id, faults, phone, desk } = await open(t);
  await stage.say(id, '**Your decisions**\n- **How should we open the harbor?** The quay is ready for its first boats.\n  Without an answer: The harbor stays closed.\n  Question: What goes on the sign?\n    Answer: in words\n  Question: Who opens it?\n    Answer: in words\n\n  **Details**\n\n  The fishing fleet has two boats.');
  const box = ({ page }) => page.locator('.question-group textarea[data-k="text:What goes on the sign?"]');
  for (const { page } of [phone, desk]) {
    await page.evaluate(() => { location.hash = '#governors/decisions'; });
    await box({ page }).waitFor();
  }
  await Promise.all([phone, desk].map((it) => it.context.setOffline(true)));
  await box(phone).pressSequentially('East Harbor');
  await box(desk).pressSequentially('In white'); // and the caret stays there
  await sleep(2000);
  await phone.context.setOffline(false);
  await sleep(3000);
  await desk.context.setOffline(false);
  await desk.page.waitForFunction(() => document.activeElement.value.includes('East Harbor'), null, { timeout: 20_000 });
  await box(desk).pressSequentially(', please');
  const all = async (it) => { const text = await box(it).inputValue(); return ['East Harbor', 'In white, please'].every((words) => text.split('\n').includes(words)); };
  await until(async () => await all(phone) && await all(desk), 'both texts on both');
  // Both write at once: nothing changes under the hands of either, and in the end both have everything.
  await box(phone).press('End');
  await Promise.all([box(desk).pressSequentially(' and large', { delay: 250 }), box(phone).pressSequentially(' and blue', { delay: 250 })]);
  await until(async () => (await box(phone).inputValue()) === (await box(desk).inputValue()), 'both the same');
  const text = await box(desk).inputValue();
  for (const words of ['East Harbor', 'In white, please', ' and large', ' and blue']) assert.ok(text.includes(words), `${words} is not in: ${text}`);
  assert.deepEqual(faults, []);
});

test('a picture that is still on the phone: the computer says so, and its message waits for it', { timeout: 60_000 }, async (t) => {
  const { stage, id, faults, phone, desk } = await open(t);
  let blocked = true;
  await phone.page.route(/\/api\/upload(\?|\/)/, (route) => (blocked ? route.abort() : route.continue()));
  await phone.box.pressSequentially('What is this?');
  const [chooser] = await Promise.all([phone.page.waitForEvent('filechooser'), phone.page.getByRole('button', { name: /attach/i }).first().tap()]);
  await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: PICTURE });
  await desk.has('What is this?');
  await desk.page.getByText('1 picture is on your phone').waitFor();
  await desk.box.press('Enter');
  await phone.has('');
  await sleep(1500);
  assert.equal((await stage.said(id)).length, 0, 'it waits for the picture');
  blocked = false;
  await until(async () => (await stage.said(id)).some((text) => text.includes('What is this?') && text.includes('photo.png')), 'the message with its picture');
  assert.deepEqual(faults, []);
});
