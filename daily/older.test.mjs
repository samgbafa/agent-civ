// Reads a conversation of 6,000 entries back to its first word, on a phone screen: the place stays while older messages come in
// above it, nothing stands there twice, and the way back to the latest works. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHandler } from '../app.mjs';
import { longTalk, standInDaemon } from '../testing-daemon.mjs';
import { openStage } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SAY: say, CIV_SHOTS: shots } = process.env;

/** A phone, and a governor who has said so many things. */
async function open(t, talk) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage();
  stage.open();
  const id = await stage.town(), town = (await stage.game.state()).towns.find((it) => it.governor.id === id);
  const daemon = standInDaemon({ [id]: talk });
  const put = (text, n) => {
    const item = { type: 'assistant_message', messageId: 'new-' + n, text };
    talk.entries.push({ item, seqStart: talk.entries.length + 1, timestamp: new Date(stage.clock).toISOString() });
    return stage.say(id, item);
  };
  await stage.game.state();
  await stage.say(id, talk.entries.slice(-400).map((e) => e.item));
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); daemon.stop(); await stage.close(); });
  const page = await (await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true })).newPage();
  page.on('pageerror', (e) => faults.push(e.stack));
  return { page, faults, daemon, put, id, town, address: `http://127.0.0.1:${port}/#governors` };
}

test('back to the first word, with the place held', { timeout: 110_000 }, async (t) => {
  const talk = longTalk(1500), { page, faults, daemon, put, town, address } = await open(t, talk);
  assert.ok(talk.entries.length > 6000, String(talk.entries.length));
  await page.goto(address + '/' + town.id);
  await page.locator('.talk > *').nth(5).waitFor();
  await sleep(600);
  const asks = () => daemon.asked.length, first = asks();
  assert.equal(first, 0, 'nothing older is asked for until the player goes up');
  await page.evaluate(() => {
    const body = document.querySelector('.talk').parentElement;
    window.at = { body, talk: body.querySelector('.talk'), start: () => body.querySelector('.start').textContent,
      keys: () => [...at.talk.children].map((el) => el.dataset.key), end: () => Math.round(body.scrollHeight - body.scrollTop - body.clientHeight),
      top: (el) => Math.round(el.getBoundingClientRect().top - body.getBoundingClientRect().top),
      seen: () => [...at.talk.children].find((el) => at.top(el) >= 0 && !/^(new$|day:)/.test(el.dataset.key)) };
  });
  // A line that breaks costs nothing, and a slow one leaves the page usable.
  let way = 'broken';
  await page.route('**/api/activity?*before=*', async (route) => {
    if (way === 'broken') return route.abort();
    if (way === 'slow') await sleep(1200);
    await route.continue();
  });
  await page.evaluate(async () => { at.body.scrollTop = 900; await new Promise((go) => setTimeout(go, 100)); at.body.scrollTop = 300; });
  await page.getByText('No answer from the server').waitFor();
  way = 'slow';
  await page.getByRole('button', { name: 'Try again' }).tap();
  await page.getByText('Loading earlier messages').waitFor();
  if (shots) await page.evaluate(() => { at.body.scrollTop = 0; }), await page.screenshot({ path: shots + '/older-loading.png' });
  await page.waitForFunction((n) => at.keys().length > n, await page.evaluate(() => at.keys().length));
  way = 'fine';
  await sleep(1500);
  const { length } = daemon.asked;
  await sleep(1500);
  assert.ok(daemon.asked.length === length && length < 9, `${daemon.asked.length} requests, and nobody scrolled`);
  // Up in strides, as with a thumb. After each one, whatever is in sight must stay there, also when something comes in above.
  let strides = 0, moved = 0;
  for (let start = ''; !/begins/.test(start) && strides < 900; strides++) {
    const off = await page.evaluate(async () => {
      at.body.scrollTop -= 700;
      const el = at.seen(), was = at.top(el);
      await new Promise((go) => setTimeout(go, at.body.scrollTop < 1800 ? 260 : 20));
      const now = at.talk.contains(el) ? el : [...at.talk.children].find((other) => other.dataset.key === el.dataset.key);
      return now ? Math.abs(at.top(now) - was) : 0;
    });
    moved = Math.max(moved, off);
    if (strides % 5 === 0 || off) start = await page.evaluate(() => (at.body.scrollTop < 5 ? at.start() : ''));
  }
  assert.ok(moved <= 1, `the place moved by ${moved}px`);
  assert.ok(strides > 200, `${strides} strides are too few for all of it`);
  const whole = await page.evaluate(() => ({ start: at.start(), keys: at.keys(), first: at.talk.children[1].textContent }));
  assert.match(whole.start, /The conversation begins here/);
  if (shots) await page.screenshot({ path: shots + '/older-begins.png' });
  assert.match(whole.first, /Question 0:/);
  assert.equal(new Set(whole.keys).size, whole.keys.length, 'nothing stands there twice');
  for (let n = 0; n < 1500; n += 5) assert.ok(whole.keys.includes('you-' + n), 'question ' + n);
  const cost = await page.evaluate(async () => {
    const { render, game } = await import('/hud/game.js'), t0 = performance.now();
    for (let n = 0; n < 10; n++) { game.rev++; render(); await new Promise((go) => setTimeout(go)); }
    return (performance.now() - t0) / 10;
  });
  if (say) t.diagnostic(`${strides} strides, ${asks()} requests to Paseo, ${whole.keys.length} rows, drawing it again takes ${cost.toFixed(1)} ms`);
  // Something new comes while the player is up there.
  const before = await page.evaluate(() => at.top(at.seen()));
  await put('Something new, said while you were reading further up.', 1);
  await sleep(6000);
  assert.equal(await page.evaluate(() => at.top(at.seen())), before);
  await page.locator('.jump').tap();
  await page.locator('.talk').getByText('Something new, said while you were reading').waitFor();
  await page.waitForFunction(() => at.end() < 3);
  assert.deepEqual(faults, []);
});

test('back to the list and in again: the same words are in sight, also when they were folded away meanwhile', { timeout: 60_000 }, async (t) => {
  const { page, faults, town, address } = await open(t, longTalk(750, { tools: 0 })), row = page.locator(`#council a[href$="${town.id}"]`).first();
  await page.goto(address);
  await row.tap();
  await page.locator('.talk > *').nth(5).waitFor();
  await sleep(800);
  /** The messages in sight and how high they stand. A row of folded ones counts for each of them. */
  const seen = () => page.evaluate(() => {
    const talk = document.querySelector('.talk'), box = talk.parentElement.getBoundingClientRect();
    return Object.fromEntries([...talk.children].filter((el) => { const r = el.getBoundingClientRect(); return r.height && r.bottom > box.top && r.top < box.bottom; })
      .flatMap((el) => (el.dataset.holds?.split(' ') ?? [el.dataset.key]).map((key) => [key, Math.round(el.getBoundingClientRect().top - box.top)])));
  });
  for (let n = 0; n < 25; n++) {
    await page.evaluate(() => { document.querySelector('.talk').parentElement.scrollTop -= 500; });
    await sleep(160);
  }
  await page.evaluate(() => { // a short word on the way stands first. Those are folded once they have been read
    const talk = document.querySelector('.talk'), box = talk.parentElement, note = [...talk.children].find((el) => /^say-\d+[27]$/.test(el.dataset.key) && el.getBoundingClientRect().top > 200);
    box.scrollTop += note.getBoundingClientRect().top - box.getBoundingClientRect().top + 9;
  });
  await sleep(700);
  const was = await seen();
  await page.goBack();
  await row.tap();
  await page.locator('.talk > *').nth(5).waitFor();
  await sleep(1200);
  const now = await seen(), both = Object.keys(was).filter((key) => key in now && /^say|^you/.test(key));
  assert.ok(both.length > 2, JSON.stringify([was, now]));
  assert.ok(both.some((key) => Math.abs(was[key] - now[key]) <= 1), JSON.stringify([was, now]));
  assert.deepEqual(faults, []);
});
