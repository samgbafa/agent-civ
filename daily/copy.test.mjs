// Copying a text from a card, a report and a conversation, on a phone with touch. Run it independently of the quick tests.
// CIV_PLAYWRIGHT names a folder from which playwright-core with its WebKit can be loaded. The app itself needs neither.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openStage } from '../testing.mjs';
import { createHandler } from '../app.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env;
const LINK = 'https://example.org/list/' + 'a1B2-_~'.repeat(30) + '?for=petra&x=%20y#k=a_b-c**d__e';
const MESSAGE = ['Hi Petra,', '', 'the list for Saturday is ready:', LINK, '', ...Array.from({ length: 12 }, (_, n) => `${n + 1}. Bring *${n + 1}* chairs`), '\tand a tent', '  See you,', 'Toren'].join('\n');
const indented = MESSAGE.split('\n').map((l) => (l ? '  ' + l : l)).join('\n');

test('a tap copies exactly the text, nothing moves, and ordinary words can still be selected', { timeout: 100_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage();
  t.after(() => stage.close());
  const governor = await stage.town();
  await stage.say(governor, `**Report: The list is ready**\n\n**Why we did this**\nJulie asked.\n\n**What we found**\nIt has twelve names.\n\n**Details**\n\n\`\`\`\n${MESSAGE}\n\`\`\`\n\n**Your decisions**\n- **Send Petra the list yourself?** She only reads WhatsApp, and only you have it.\n  Without an answer: Petra waits.\n  - I sent it (suggested)\n  - Leave it\n\n  **Details**\n\n  **Tried:** I have no access to WhatsApp.\n\n  Copy: the message to Petra [Open WhatsApp](https://wa.me/)\n  \`\`\`\n${indented}\n  \`\`\``);
  const paste = `Paste this:\n\n\`\`\`sh\n${MESSAGE}\n\`\`\``, other = await stage.town('Second');
  await stage.say(other, paste);
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  handle = createHandler({ game: stage.game, port });
  const browser = await webkit.launch();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage(), faults = [];
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => faults.push(e.stack));
  await page.addInitScript(() => {
    window.got = [];
    window.lets = true;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { if (!window.lets) throw Error('no'); window.got.push(text); } } });
    document.execCommand = () => false;
  });
  const go = async (place) => { await page.goto('about:blank'); await page.goto(`http://127.0.0.1:${port}/#governors/${place}`); };
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  const layout = () => page.evaluate(() => JSON.stringify([...document.querySelectorAll('#council button, #council p, #council pre, #council a')].filter((el) => el.offsetParent).map((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height]; })));
  async function copies(button, name) {
    await button.scrollIntoViewIfNeeded();
    const size = await button.boundingBox(), before = await layout();
    assert.ok(size.height >= 44 && size.x >= 0 && size.x + size.width <= 402, `${name}: ${JSON.stringify(size)}`);
    await button.tap();
    await page.locator('.copy.copied').waitFor();
    await shot(name);
    assert.deepEqual([await page.evaluate(() => window.got.splice(0)), await layout()], [[MESSAGE], before], name);
    await page.locator('.copy.copied').waitFor({ state: 'detached' });
  }

  await go('decisions');
  const card = page.locator('article.decision'), named = card.locator('.to-copy .copy');
  await named.waitFor();
  assert.equal(await named.getAttribute('aria-label'), 'Copy the message to Petra');
  assert.equal(await card.locator('pre').count(), 0, 'without opening the details');
  assert.equal(await card.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href'), 'https://wa.me/');
  await copies(named, '1-short-view');
  assert.equal(await card.getAttribute('data-phase'), 'open');
  await card.getByRole('button', { name: /^Details/ }).tap();
  await copies(card.locator('pre').locator('xpath=..').locator('.copy'), '2-details');

  // A long press is the browser's own. Nothing of ours may stand in its way, and what is selected stays so when news comes in.
  const lead = card.locator('.lead p');
  const ways = await lead.evaluate((el) => {
    const out = [];
    for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); out.push(s.webkitUserSelect, s.webkitTouchCallout ?? 'default'); }
    const { x, y } = el.getBoundingClientRect(), stopped = [];
    for (const type of ['pointerdown', 'touchstart', 'selectstart', 'contextmenu']) {
      const e = ['touchstart', 'selectstart'].includes(type) ? new Event(type, { bubbles: true, cancelable: true }) : new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x + 5, clientY: y + 5 });
      if (!el.dispatchEvent(e)) stopped.push(type);
    }
    getSelection().selectAllChildren(el);
    return { none: out.includes('none'), stopped };
  });
  assert.deepEqual(ways, { none: false, stopped: [] });
  await stage.say(other, 'Something new.');
  await page.waitForTimeout(2500);
  assert.equal(await page.evaluate(() => String(getSelection())), await lead.textContent());

  await page.evaluate(() => { window.lets = false; });
  await named.tap();
  const field = card.locator('.to-copy textarea');
  await field.waitFor();
  assert.deepEqual(await field.evaluate((el) => [el.value, el.selectionStart, el.selectionEnd, el === document.activeElement]), [MESSAGE, 0, MESSAGE.length, true]);
  await shot('3-by-hand');

  await go('reports');
  await page.locator('article.report [data-k="details"]').tap();
  await copies(page.locator('article.report .copy'), '4-report');
  await stage.say(other, paste);
  await go((await stage.game.state()).towns.find((x) => x.name === 'Second').id);
  await copies(page.locator('.code-block .copy').last(), '5-conversation');
  assert.deepEqual(faults, []);
});
