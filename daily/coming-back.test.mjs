// A link and the way back, on a phone screen in WebKit, with the real gate. After a way back from another site the browser leaves the
// session cookie out of the first request. Nobody who is signed in may see the sign-in for it, and the place is the one they left.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { inlinePaseo, openStage } from '../testing.mjs';

inlinePaseo();
const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, OWNER = '0x' + 'a1'.repeat(20), SIGN_IN = /OpenKey|sign in/i;

const listen = async (server) => { await new Promise((done) => server.listen(0, '127.0.0.1', done)); return server.address().port; };

async function open(t) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage();
  const by = await stage.town(), town = (await stage.game.state()).towns.find((it) => it.governor.id === by);
  let handle;
  const asked = []; // each time the map's page was asked for: whether the cookie came along
  const server = http.createServer((req, res) => {
    if (req.url === '/') asked.push(/civ-session/.test(req.headers.cookie ?? ''));
    handle(req, res);
  });
  const port = await listen(server), origin = `http://127.0.0.1:${port}`;
  const other = http.createServer((_, res) => res.setHeader('Content-Type', 'text/html').end(`<h1>There</h1><a href="${origin}/#governors/${town.id}">The map</a>`));
  const there = `http://localhost:${await listen(other)}/`; // another site for the browser, as OpenKey is
  await stage.say(by, Array.from({ length: 60 }, (_, n) => `Report ${n}. ${'It goes on for a few lines, so that there is a way to scroll. '.repeat(4)}` + (n === 30 ? `See ${there} and ${origin}/#governors/reports` : '')));
  const access = createAccess(stage.home), browser = await webkit.launch(), ledger = openAccess(stage.home), token = secret(), faults = [];
  handle = createHandler({ game: stage.game, port, access });
  t.after(async () => {
    await browser.close();
    for (const s of [server, other]) { s.closeAllConnections(); s.close(); }
    access.close();
    ledger.close();
    await stage.close();
  });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: OWNER, generation: ledger.current().generation }, true));
  return { stage, by, town, origin, there, asked, faults, async phone({ app = false, signedIn = true } = {}) {
    const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }), said = [];
    if (signedIn) await context.addCookies([{ name: 'civ-session', value: token, url: origin, sameSite: 'Strict', httpOnly: true }]);
    if (app) await context.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
    // Every word that the page in place of the map shows, however short.
    await context.exposeBinding('heard', (_, text) => { said.push(text); });
    await context.addInitScript(() => new MutationObserver(() => {
      const el = document.querySelector('#signin');
      if (el && !el.hidden && el.textContent.trim()) heard(el.textContent);
    }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true }));
    const page = await context.newPage();
    page.on('pageerror', (e) => faults.push(e.stack));
    return { context, page, said, shot: (name) => shots && page.screenshot({ path: join(shots, name + '.png') }) };
  } };
}
const talkIsHere = (page) => page.locator('.talk > *').nth(20).waitFor();
/** Which message stands where. */
const spot = (page) => page.evaluate(() => {
  const body = document.querySelector('.talk').parentElement, edge = body.getBoundingClientRect().top;
  const el = [...body.querySelectorAll('article')].find((it) => it.getBoundingClientRect().bottom > edge + 60);
  return [/Report \d+/.exec(el.textContent)[0], Math.round(el.getBoundingClientRect().top - edge)];
});
async function same(page, was, what) {
  await page.waitForTimeout(1500);
  const [name, at] = await spot(page);
  assert.equal(name, was[0], what);
  assert.ok(Math.abs(at - was[1]) <= 3, `${what}: ${at} and not ${was[1]}`);
}

test('there and back without a sign-in, at the same place, with the words in the box', { timeout: 60_000 }, async (t) => {
  const { town, origin, there, asked, faults, phone } = await open(t), { page, said, shot } = await phone();
  await page.goto(`${origin}/#governors/${town.id}`);
  await talkIsHere(page);
  await page.locator('#council textarea').first().fill('Half a thought');
  const link = page.locator(`.talk a[href="${there}"]`);
  await link.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const was = await spot(page);
  await shot('before');

  // A link in a conversation has a page of its own. The map does not move.
  const [opened] = await Promise.all([page.context().waitForEvent('page'), link.tap()]);
  await opened.close();
  await same(page, was, 'behind a link');
  assert.equal(asked.length, 1, 'the map was not loaded again');

  // As the way to OpenKey does in an app on the home screen: this page itself goes there.
  for (const [what, back] of [['Back', () => page.goBack()], ['a new start', () => page.reload()]]) {
    if (what === 'Back') await page.evaluate((url) => { location.assign(url); }, there), await page.waitForURL(there);
    await back();
    await talkIsHere(page);
    await same(page, was, what);
    assert.equal(await page.locator('#council textarea').first().inputValue(), 'Half a thought');
  }
  await shot('after');
  assert.ok(asked.includes(false), 'the browser left the cookie out, or this proves nothing');
  await page.goto(there);
  await page.evaluate(() => document.querySelector('a').click());
  await talkIsHere(page);
  assert.deepEqual(said, [], 'the sign-in was seen');

  await page.locator(`.talk a[href="${origin}/#governors/reports"]`).tap(); // a place on this map
  await page.waitForFunction(() => location.hash === '#governors/reports');
  assert.equal(page.context().pages().length, 1);
  assert.deepEqual(faults, []);
});

test('an app that was closed behind a link begins where the player was', { timeout: 60_000 }, async (t) => {
  const { town, origin, phone } = await open(t), { context, page, said } = await phone({ app: true });
  await page.goto(`${origin}/#governors/${town.id}`);
  await talkIsHere(page);
  await page.locator('.talk article', { hasText: 'Report 30.' }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const was = await spot(page);
  await page.goto('about:blank'); // put away
  const anew = await context.newPage();
  await anew.goto(origin + '/');
  await talkIsHere(anew);
  await same(anew, was, 'started anew');
  assert.deepEqual(said, []);
});

test('from a card far down in the feed, and back to it', { timeout: 60_000 }, async (t) => {
  const { stage, by, origin, there, phone } = await open(t), { page, said } = await phone();
  await stage.say(by, '**Your decisions**\n' + ['north', 'south', 'east', 'west', 'upper', 'lower'].map((gate) => `- **How shall we paint the ${gate} gate?** The rain has taken the colour off it, see ${there}\n  - Red (suggested)\n  - Blue`).join('\n'));
  await page.goto(origin + '/#governors/decisions');
  const cards = page.locator('.inbox article.decision'), place = () => page.evaluate(() => [...document.querySelectorAll('.inbox article.decision')].map((el) => [el.dataset.id, Math.round(el.getBoundingClientRect().top)]));
  await cards.nth(4).waitFor();
  await cards.nth(4).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const was = await place();
  assert.ok(was[0][1] < 0, 'far down');
  await page.evaluate((url) => { location.assign(url); }, there);
  await page.waitForURL(there);
  await page.goBack();
  await cards.nth(4).waitFor();
  await page.waitForTimeout(1500);
  const now = new Map(await place()), [id, at] = was.find(([, y]) => y > 0);
  assert.ok(Math.abs(now.get(id) - at) <= 3, `${now.get(id)} and not ${at}`);
  assert.deepEqual(said, []);
});

test('without a session the sign-in comes, and nothing goes round in circles', { timeout: 60_000 }, async (t) => {
  const { origin, phone } = await open(t), guest = await phone({ signedIn: false });
  await guest.page.goto(origin + '/');
  await guest.page.getByRole('heading', { name: 'Sign in to Agent Civ' }).waitFor();
  assert.match(guest.said.join(), SIGN_IN);
  await guest.shot('sign-in');

  // The line is slow, then away.
  const slow = await phone();
  let answer;
  await slow.page.route('**/auth/status', async (route) => { await new Promise((go) => { answer = go; }); await route.abort(); }, { times: 1 });
  await slow.page.goto(origin + '/signin');
  await slow.page.waitForTimeout(1600);
  await slow.shot('waiting');
  assert.deepEqual(slow.said, []);
  answer();
  await slow.page.getByRole('heading', { name: 'Agent Civ did not answer' }).waitFor();
  await slow.shot('away');
  await slow.page.getByRole('button', { name: 'Try again' }).tap();
  await slow.page.locator('#bar').waitFor({ state: 'attached' });

  // A browser that never sends the cookie with a page.
  const odd = await phone();
  const html = await (await fetch(origin + '/signin')).text();
  let times = 0;
  await odd.page.route((url) => url.pathname === '/', (route) => { times++; return route.fulfill({ status: 401, contentType: 'text/html', body: html }); });
  await odd.page.goto(origin + '/');
  await odd.page.getByRole('heading', { name: 'You are signed in' }).waitFor();
  assert.equal(times, 2, 'one try, then it stops by itself');
});
