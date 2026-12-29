// A post on a phone, by touch: swiping, looking closer, a spot on a picture, reloading in the middle, Undo and sending. And the same
// post on a second device. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { openDrafts } from '../drafts.mjs';
import { inlinePaseo, openStage, png, until } from '../testing.mjs';

inlinePaseo();

const { CIV_PLAYWRIGHT: tools } = process.env, OWNER = '0x' + 'a1'.repeat(20);
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }, DESK = { viewport: { width: 1300, height: 850 } };
const post = (at) => `**Your decisions**
- **Which harbor page should we build?** Both work on a phone.
  ![Map first](${at}/map.png)
  Question: What do you think of the map?
    - Build it (suggested)
    - Drop it
  ![The quay, wide](${at}/quay.png)
  Question: What goes on the sign?
    Answer: in words`;

async function open(t) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage();
  stage.open();
  const id = await stage.town(), town = (await stage.game.state()).towns.find((it) => it.governor.id === id), dir = stage.game.pictures.folder(town.id);
  await writeFile(join(dir, 'map.png'), png(600, 1300));
  await writeFile(join(dir, 'quay.png'), png(900, 400));
  await stage.say(id, post(dir));
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, access = createAccess(stage.home), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: stage.game, port, access, drafts: openDrafts({ dir: join(stage.root, 'drafts') }) });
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
    await page.goto(origin + '/#governors/decisions');
    await page.locator('.gallery .shot-frame button').first().waitFor();
    return page;
  };
  return { stage, id, faults, device };
}
/** Fingers on the picture that is open. */
const fingers = (page, type, points) => page.evaluate(([type, points]) => {
  const el = document.querySelector('.viewer .stage');
  const touches = document.createTouchList(...points.map(([x, y], n) => document.createTouch(window, el, n + 1, x, y, x, y, 10, 10, 0, 1)));
  el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches, targetTouches: touches, changedTouches: touches }));
}, [type, points]);
/** Taps on the picture that is open, x and y as parts of it. */
async function tapOn(page, x, y) {
  const box = await page.locator('.viewer .sheet').boundingBox();
  await page.touchscreen.tap(box.x + box.width * x, box.y + box.height * y);
}
const status = (page) => page.locator('.question-actions p').textContent();
const spots = (page) => page.locator('.said-spot > span').allInnerTexts();

test('swipe, look closer, mark a spot, reload in the middle, take it back, and send it', { timeout: 60_000 }, async (t) => {
  const { stage, id, faults, device } = await open(t), page = await device(PHONE);
  const room = () => page.evaluate(() => [...document.querySelectorAll('.slide .shot-frame')].map((el) => el.getBoundingClientRect().height));
  const [one, two] = await room();
  assert.ok(one > 300 && one === two, 'all pictures have the same room: ' + [one, two]);
  await page.locator('.slide').first().locator('.shot-frame button').tap();
  const width = () => page.locator('.viewer .sheet').evaluate((el) => el.getBoundingClientRect().width), before = await width();
  await fingers(page, 'touchstart', [[150, 400], [250, 400]]);
  await fingers(page, 'touchmove', [[100, 400], [300, 400]]);
  await fingers(page, 'touchend', []);
  assert.ok(Math.abs(await width() - 2 * before) < 2, 'two fingers make it twice as large');
  await fingers(page, 'touchstart', [[100, 400], [300, 400]]);
  await fingers(page, 'touchmove', [[190, 400], [210, 400]]);
  await fingers(page, 'touchend', []);
  await fingers(page, 'touchstart', [[300, 400]]);
  for (const x of [250, 180]) await fingers(page, 'touchmove', [[x, 402]]);
  await fingers(page, 'touchend', []);
  assert.match(await page.locator('.viewer header p').textContent(), /The quay, wide · 2 of 2/);
  await tapOn(page, 0.9, 0.1);
  await page.locator('.spot-box textarea').fill('This is crooked');
  await page.locator('.spot-box [type=submit]').tap();
  await tapOn(page, 0.2, 0.8); // nothing is said about this one
  await page.locator('.spot-box').waitFor();
  await page.locator('.viewer [data-k=shut]').tap();
  assert.deepEqual((await spots(page)).map((s) => s.trim()), ['top right This is crooked']);

  await page.locator('.slide').first().locator('.choice').nth(1).tap();
  await page.locator('.post-notes textarea').fill('Go on like this');
  await page.reload();
  await page.locator('.said-spot').waitFor();
  assert.equal(await status(page), '1 of 2 answered, 1 spot');
  const send = page.locator('.question-actions .main');
  const sendAnyway = async () => { await send.tap(); await page.waitForTimeout(700); assert.equal(await send.textContent(), 'Send anyway'); await send.tap(); };
  await sendAnyway();
  await page.locator('#dock button', { hasText: 'Undo' }).tap();
  await page.locator('article[data-phase="open"] .said-spot').waitFor();
  assert.deepEqual([await status(page), await page.locator('.post-notes textarea').inputValue(), await page.locator('.choice[aria-pressed="true"]').count()], ['1 of 2 answered, 1 spot', 'Go on like this', 1]);
  await sendAnyway();
  await until(async () => (await stage.said(id)).length === 1, 'the message');
  assert.equal((await stage.said(id))[0].split('\n\n[Map] What the player saw')[0].split(':\n\n').slice(1).join(':\n\n'), `**Picture 1, “Map first”** (map.png)

What do you think of the map?
- Drop it

**Picture 2, “The quay, wide”** (quay.png)

Spot at the top right (90% from the left, 10% from the top): This is crooked

**All of it**

Note: Go on like this

Not answered: “What goes on the sign?”`);
  assert.deepEqual(faults, []);
});

test('begun on the phone, gone on with on the computer, and gone from the phone once it is sent', { timeout: 60_000 }, async (t) => {
  const { stage, id, faults, device } = await open(t), phone = await device(PHONE), desk = await device(DESK);
  await phone.locator('.slide').first().locator('.choice').first().tap();
  await phone.locator('.slide').first().locator('.shot-frame button').tap();
  await tapOn(phone, 0.5, 0.5);
  await phone.locator('.spot-box textarea').fill('Larger');
  await phone.locator('.viewer [data-k=shut]').tap();
  await desk.locator('.said-spot', { hasText: 'middle Larger' }).waitFor({ timeout: 15_000 });
  assert.equal(await desk.locator('.choice[aria-pressed="true"]').count(), 1);
  await desk.locator('.said-spot').click();
  await desk.locator('.spot-box textarea').press('End');
  await desk.locator('.spot-box textarea').pressSequentially(', please');
  await desk.locator('.spot-box [type=submit]').click();
  await desk.locator('.viewer [data-k=shut]').click();
  await phone.locator('.said-spot', { hasText: 'Larger, please' }).waitFor({ timeout: 15_000 });
  await desk.locator('.slide').nth(1).locator('textarea').fill('East Harbor');
  await desk.locator('.question-actions .main').click();
  await until(async () => (await stage.said(id)).some((text) => text.includes('50% from the top): Larger, please') && text.includes('East Harbor')), 'the message');
  await phone.locator('.said-spot').waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual(faults, []);
});
