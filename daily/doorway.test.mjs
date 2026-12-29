// The way from a request to OpenKey or npm, with real touch on a phone: every tap has to do something the player sees, in Safari and
// in an app on the home screen, and a No can be taken back. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { Refusal } from '../refusal.mjs';
import { openStage, until } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, OWNER = '0x' + 'a1'.repeat(20);
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };
const LINK = { npm: 'https://www.npmjs.com/login?next=/login/cli/abc', courier: 'https://openkey.so/delegate?preset=courier-manager.1&did=x', access: 'https://openkey.so/a/abc#v=4&k=k&c=c', secret: 'https://openkey.so/a/def#v=4&k=k&c=c' };
const KINDS = { access: { space: 'applications', permissions: [{ path: 'a.b/', actions: ['tinycloud.kv/get'] }] }, secret: { name: 'A_KEY', scope: 'voices', steps: ['Sign in and copy it.'], link: 'https://voices.example.org/keys' }, courier: {}, npm: {} };

async function open(t) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let skew = 0;
  const requests = { owner: () => OWNER, now: () => Date.now() + skew, tickMs: 50, fetch: async () => { throw Error('away'); } }, stage = await openStage({ requests });
  stage.open({ requests });
  const by = await stage.town(), ids = {}, asked = [];
  for (const [kind, body] of Object.entries(KINDS)) {
    if (kind === 'npm') continue; // an agent has three open requests at most
    ids[kind] = (await stage.game.hands({ action: 'ask/' + kind, body, agent: by, why: 'To look' })).id;
  }
  /** Only the sign-in itself is a stand-in: it takes a while, as the real one does. */
  const approvals = stage.game.approvals, { view, deny } = approvals, out = new Map(); // out: request ID -> until when its link holds
  let fails = null, held = null;
  approvals.open = async (id) => {
    asked.push(id);
    await (held ?? new Promise((done) => setTimeout(done, 900)));
    if (fails) throw new Refusal(502, fails);
    const until = Date.now() + 600_000;
    out.set(id, until);
    return { url: LINK[view().find((r) => r.id === id).kind], until };
  };
  approvals.view = () => view().map((r) => (r.state === 'waiting' && out.has(r.id) ? { ...r, state: 'open', until: out.get(r.id) } : r));
  approvals.deny = (id) => { out.delete(id); return deny(id); };
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, access = createAccess(stage.home), browser = await webkit.launch(), faults = [];
  handle = createHandler({ game: stage.game, port, access });
  const ledger = openAccess(stage.home), token = secret();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); access.close(); ledger.close(); await stage.close(); });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: OWNER, generation: ledger.current().generation }, true));
  return { stage, by, ids, asked, faults, fail: (why) => { fails = why; }, later: (ms) => { skew += ms; },
    /** The sign-in takes until the answer is called. */
    hold() { const { promise, resolve } = Promise.withResolvers(); held = promise; return resolve; },
    state: (id) => view().find((r) => r.id === id).state,
    /** app: opened from the home screen. blocked: the browser opens no page. */
    async phone({ app = false, blocked = false } = {}) {
      const context = await browser.newContext(PHONE);
      await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
      await context.route(/^https:\/\/(openkey\.so|www\.npmjs\.com)\//, (r) => r.fulfill({ contentType: 'text/html', body: '<h1>There</h1>' }));
      if (app) await context.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
      if (blocked) await context.addInitScript(() => { window.open = () => null; });
      const page = await context.newPage();
      page.on('pageerror', (e) => faults.push(e.stack));
      const card = (id) => page.locator(`article[data-id="approval:${id}"]`);
      /** A finger on the middle of something, as it is on the screen. */
      const tap = async (it) => {
        await it.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
        const { x, y, width, height } = await it.boundingBox();
        await page.touchscreen.tap(x + width / 2, y + height / 2);
      };
      await page.goto(`${origin}/#governors/decisions`);
      return { context, page, card, tap, shot: (name) => shots && page.screenshot({ path: join(shots, name + '.png') }) };
    } };
}

for (const kind of ['access', 'secret', 'courier']) test(`one tap leads from ${kind} to OpenKey, in a page of its own`, { timeout: 60_000 }, async (t) => {
  const f = await open(t), { context, page, card, tap, shot } = await f.phone(), it = card(f.ids[kind]), door = it.locator('[data-k^="doorway:"]').first();
  await door.waitFor();
  const [opened] = await Promise.all([context.waitForEvent('page', { timeout: 3000 }), tap(door)]);
  assert.match(await door.innerText(), /Preparing OpenKey/, 'it answers the finger at once');
  await opened.waitForURL(LINK[kind]);
  assert.equal(await opened.evaluate(() => window.opener), null);
  await shot('doorway-' + kind);
  // Back on the map: the link is there to tap again, to open here, or to copy.
  assert.equal(await it.locator('a.choice[data-k^="doorway:"]').getAttribute('href'), LINK[kind]);
  const [again] = await Promise.all([context.waitForEvent('page', { timeout: 3000 }), tap(it.locator('a.choice[data-k^="doorway:"]'))]);
  assert.equal(again.url(), LINK[kind]);
  assert.deepEqual([f.asked, f.faults], [[f.ids[kind]], []]);
});

test('npm: the same way', { timeout: 60_000 }, async (t) => {
  const f = await open(t), { id } = await f.stage.game.hands({ action: 'ask/withdraw', body: { id: f.ids.access }, agent: f.by }).then(() => f.stage.game.hands({ action: 'ask/npm', body: {}, agent: f.by, why: 'To publish' }));
  const { context, card, tap } = await f.phone(), door = card(id).locator('[data-k^="doorway:"]').first();
  await door.waitFor();
  const [opened] = await Promise.all([context.waitForEvent('page', { timeout: 3000 }), tap(door)]);
  assert.match(await door.innerText(), /Preparing npm/);
  await opened.waitForURL(LINK.npm);
});

for (const how of [{ app: true }, { blocked: true }]) test(`where no page opens (${Object.keys(how)}), this one goes there and comes back to the card`, { timeout: 60_000 }, async (t) => {
  const f = await open(t), { context, page, card, tap } = await f.phone(how), it = card(f.ids.courier);
  await it.waitFor();
  const ready = f.hold();
  await tap(it.locator('[data-k^="doorway:"]').first());
  await it.locator('[data-k^="doorway:"]', { hasText: 'Preparing OpenKey' }).waitFor({ timeout: 5000 });
  ready();
  await page.waitForURL(LINK.courier);
  assert.equal(context.pages().length, 1);
  await page.goBack();
  await it.waitFor();
  await page.waitForTimeout(600);
  const { y } = await it.boundingBox();
  assert.ok(y > -5 && y < 600, 'the card is in sight, at ' + y);
  assert.deepEqual(f.faults, []);
});

test('from the home screen, an upload is not cut off, and once it is done the same choice goes there in this page', { timeout: 60_000 }, async (t) => {
  const f = await open(t), { context, page, card, tap } = await f.phone({ app: true }), it = card(f.ids.access), door = it.locator('[data-k^="doorway:"]').first();
  const busy = (is) => page.evaluate(async (is) => { const { uploads } = await import('/hud/link.js'); window.real ??= uploads.busy; uploads.busy = is ? () => true : window.real; }, is);
  await door.waitFor();
  await busy(true);
  await tap(door);
  await it.getByText('Open it here').waitFor();
  assert.match(page.url(), /#governors\/decisions/);
  await busy(false);
  await tap(it.locator('a.choice[data-k^="doorway:"]'));
  await page.waitForURL(LINK.access);
  assert.deepEqual([context.pages().length, f.faults], [1, []]);
});

test('when it does not work, the card says why, and the empty page goes away', { timeout: 60_000 }, async (t) => {
  const f = await open(t), { context, card, tap } = await f.phone(), it = card(f.ids.access);
  await it.waitFor();
  f.fail('The sign-in could not be started. Look at the card');
  const [opened] = await Promise.all([context.waitForEvent('page', { timeout: 3000 }), tap(it.locator('[data-k^="doorway:"]').first())]);
  await it.locator('.problem', { hasText: 'could not be started' }).waitFor();
  assert.ok(opened.isClosed());
  f.fail(null);
  const [next] = await Promise.all([context.waitForEvent('page', { timeout: 3000 }), tap(it.locator('[data-k^="doorway:"]').first())]);
  await next.waitForURL(LINK.access);
});

test('a No can be taken back in the bar before anybody hears of it, and from History later', { timeout: 90_000 }, async (t) => {
  const f = await open(t), { context, page, card, tap, shot } = await f.phone(), it = card(f.ids.courier), no = it.locator('button.choice', { hasText: 'No' });
  const told = async () => { await f.stage.game.settled(); return (await f.stage.read()).logs[f.by].filter((i) => i.type === 'user_message' && i.text.includes(f.ids.courier)).map((i) => i.text); };
  await no.waitFor();
  const [first] = await Promise.all([context.waitForEvent('page', { timeout: 3000 }), tap(it.locator('[data-k^="doorway:"]').first())]);
  await first.waitForURL(LINK.courier);
  await it.locator('a.choice[data-k^="doorway:"]').waitFor();
  await tap(no);
  await until(() => f.state(f.ids.courier) === 'declined');
  await it.waitFor({ state: 'detached' });
  const undo = page.locator('#dock button', { hasText: 'Undo' });
  await undo.waitFor({ timeout: 2000 });
  await shot('no-undo');
  await tap(undo);
  await it.waitFor();
  assert.equal(f.state(f.ids.courier), 'waiting');
  assert.equal(await it.locator('a.choice[data-k^="doorway:"]').count(), 0, 'the link from before leads nowhere now');
  await page.waitForTimeout(500);
  assert.ok((await it.boundingBox()).y < 600, 'and it is in sight');
  f.later(10_000);
  await page.waitForTimeout(500);
  assert.deepEqual(await told(), [], 'the agent never heard of it');

  await tap(no);
  await until(() => f.state(f.ids.courier) === 'declined');
  f.later(10_000);
  await until(async () => (await told()).length === 1, 'the agent hears the No');
  await tap(page.locator('.history-link'));
  const again = page.locator('.past-approval', { hasText: 'Courier' }).locator('button', { hasText: 'Ask me again' });
  await again.waitFor();
  await shot('history');
  await tap(again);
  await it.waitFor();
  assert.equal(f.state(f.ids.courier), 'waiting');
  await until(async () => /took their No back/.test((await told())[1]), 'and that it is asked again');
  assert.deepEqual(f.faults, []);
});

test('a No and an ordinary answer right after it: Undo takes back the answer first, then the No, and both cards are where they were', { timeout: 90_000 }, async (t) => {
  const f = await open(t);
  await f.stage.say(f.by, '**Your decisions**\n- **Which gate shall we paint?** The rain has taken the colour off both, and there is enough of it for one of them.\n  - North (suggested)\n  - South');
  await until(async () => (await f.stage.decisions('open')).length === 1);
  const { page, card, tap } = await f.phone(), it = card(f.ids.secret), order = () => page.$$eval('.inbox article.decision', (all) => all.map((el) => el.dataset.id));
  const question = page.locator('.inbox article.decision:not(.approval)'), undo = page.locator('#dock button', { hasText: 'Undo' }), bar = () => page.locator('#dock').innerText();
  await question.waitFor();
  const was = await order(), id = was.at(-1);
  assert.equal(was.length, 4);
  await tap(it.locator('button.choice', { hasText: 'No' })); // the card in the middle
  await undo.waitFor({ timeout: 1500 });
  assert.match(await bar(), /No/);
  await tap(question.locator('.choice[data-k^="option:"]').first());
  await page.locator('#dock', { hasText: 'North' }).waitFor({ timeout: 1500 });
  await tap(undo);
  await page.locator(`article[data-id="${id}"][data-phase="open"]`).waitFor();
  await page.waitForFunction(() => /\bNo\b/.test(document.querySelector('#dock').innerText) && !/North/.test(document.querySelector('#dock').innerText), null, { timeout: 1500 });
  await tap(undo);
  await it.waitFor();
  await until(() => f.state(f.ids.secret) === 'waiting');
  await page.waitForTimeout(600);
  assert.deepEqual(await order(), was);
  const { y } = await it.boundingBox();
  assert.ok(y > -5 && y < 600, 'the card is in sight, at ' + y);
  assert.deepEqual([f.faults, (await f.stage.decisions('open')).length], [[], 1]);
});
