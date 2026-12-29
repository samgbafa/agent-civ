// What stands high on a card, on a phone with touch: the link that the player needs, Details that open in place, and the full card. Whatever
// they open, they come back to where they were. CIV_PLAYWRIGHT: see copy.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { inlinePaseo, openStage } from '../testing.mjs';

inlinePaseo();
const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, ADDRESS = 'https://openkey.example/a/Xy12#v=4&k=a_b-c';
const DETAILS = Array.from({ length: 40 }, (_, n) => `  ${n + 1}. A line of the details that goes on for long enough to need a second one on a phone.`).join('\n');
const CARD = (question, link = '') => `**Your decisions**\n- **${question}** Two wrong settings could stop it.\n  Without an answer: I hold the release.\n${link}  - I approved it — Read settings for up to 8 hours (suggested)\n  - Send a fresh link — This one doesn't work\n  - Not now — The release waits\n\n  **Details**\n\n${DETAILS}`;

async function open(t, app) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage();
  await stage.say(await stage.town(), CARD('Delete the old copies?'));
  await stage.say(await stage.town('Second'), CARD('Sign me in to the shop?', `  Link: [Open OpenKey and approve](${ADDRESS}) — enter the code \`WXYZ-1234\`\n`));
  await stage.say(await stage.town('Third'), CARD('Open the harbor?'));
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); await stage.close(); });
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (app) await context.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
  await context.route('https://openkey.example/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>There</h1>' }));
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => faults.push(e.stack));
  await page.goto(`http://127.0.0.1:${port}/#governors/decisions`);
  const card = page.locator('article.decision', { hasText: 'Sign me in' });
  await card.waitFor();
  await page.waitForTimeout(400);
  /** Where something of the card is, below the edge of what scrolls. */
  const at = (what) => card.locator(what).first().evaluate((el) => { const { top, bottom, height } = el.getBoundingClientRect(), edge = el.closest('.body').getBoundingClientRect().top; return { top: Math.round(top - edge), end: Math.round(bottom), height }; });
  const scroll = (by) => page.evaluate((by) => { document.querySelector('.screen .body').scrollTop += by; }, by).then(() => page.waitForTimeout(150));
  await scroll((await at('.asker')).top - 12);
  return { context, page, card, faults, at, scroll, shot: (name) => shots && page.screenshot({ path: `${shots}/${name}.png` }) };
}

for (const app of [false, true]) test(`a link on the card, its details and the full card, ${app ? 'in the app on the home screen' : 'in the browser'}`, { timeout: 60_000 }, async (t) => {
  const { context, page, card, faults, at, scroll, shot } = await open(t, app);
  const details = card.locator('[data-k="details"]'), link = card.locator('.card-link'), PLACES = ['.asks', '[data-k="details"]', '.card-link', '.choice'];
  const layout = async () => { const all = []; for (const what of PLACES) all.push((await at(what)).top); return all; };
  const was = await layout();
  await shot('card-1-short');
  assert.deepEqual(was, was.toSorted((a, b) => a - b), 'the question, the line with Details, the link, the choices');
  assert.ok((await at('.choice.own')).end < 874, 'all of the choices are in sight');
  assert.deepEqual([await link.getAttribute('href'), await link.locator('small').textContent(), await card.locator('.card-links code').textContent()], [ADDRESS, 'openkey.example', 'WXYZ-1234']);
  for (const what of [details, link, card.locator('[data-k="full"]')]) assert.ok((await what.boundingBox()).height >= 44);

  const [there] = await Promise.all([context.waitForEvent('page'), link.tap()]);
  await there.waitForLoadState();
  assert.equal(there.url(), ADDRESS);
  await there.close();
  assert.deepEqual([await layout(), await card.getAttribute('data-phase')], [was, 'open'], 'the map stays where it was, and nothing is answered');

  await details.tap();
  assert.deepEqual((await layout()).slice(0, 2), was.slice(0, 2), 'nothing moves above what opens');
  await scroll(900);
  await shot('card-2-far-down');
  const line = await at('[data-k="details"]'), above = await at('.asked-above');
  assert.ok(above.top === 0 && above.height > 20 && line.top === Math.round(above.height), JSON.stringify([above, line]));
  assert.equal(await card.locator('.asked-above').textContent(), 'Sign me in to the shop?');
  await details.tap();
  assert.deepEqual(await layout(), was, 'closed from far down, the card stands as before');

  await details.tap();
  await scroll(900);
  const deep = (await at('.asks')).top;
  await card.locator('[data-k="full"]').tap();
  await page.locator('article.decision.whole .choice').first().waitFor();
  assert.equal(await page.locator('article.decision.whole .details li').count(), 40);
  assert.equal(await page.locator('article.decision.whole .card-link').count(), 1);
  await page.locator('button.back').tap();
  await card.locator('.card-top.open').waitFor();
  await page.waitForTimeout(300);
  assert.equal((await at('.asks')).top, deep, 'back from the full card');
  await page.reload(); // as when the phone has thrown the page away behind another one
  await card.locator('.card-top.open').waitFor();
  await page.waitForTimeout(500);
  assert.ok(Math.abs((await at('.asks')).top - deep) <= 1, 'back after a new start');

  await card.locator('[data-k="jump"]').tap();
  const answer = await at('.card-link');
  assert.ok(answer.top >= 0 && answer.top < 40 && (await at('.choice.own')).end < 874, 'the link and all choices are in sight');
  await shot('card-3-answer');
  assert.deepEqual(faults, []);
});
