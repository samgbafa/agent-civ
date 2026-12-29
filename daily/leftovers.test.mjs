// Mist where only a real installation has something to show: an owner who is signed in, devices, terminals, recordings, Telegram, a new version, no
// connection, an ended session. The demo and every-panel.test.mjs have none of that. It fails when something still looks like the browser or the old look.
// CIV_PLAYWRIGHT: see links.test.mjs. CIV_SHOTS: a folder for a picture of each.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAccess } from '../access.mjs';
import { digest, openAccess } from '../access-store.mjs';
import { createHandler } from '../app.mjs';
import { openDrafts } from '../drafts.mjs';
import { inlinePaseo, openStage } from '../testing.mjs';
import { OWNER } from '../testing-telegram.mjs';
import { OURS, answersOf, thingsOf, worldOf } from './every-world.mjs';
import { leftovers } from './leftovers.mjs';

inlinePaseo();
const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env;
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }, WIDE = { viewport: { width: 1440, height: 900 } };
const BOT = { name: 'Merrick', username: 'merrick_fixture_bot' };
const DRAFT = 'Please compare the numbers with last week.', BOX = 'order:town-1';

for (const [name, view, mode] of [['light on a phone', PHONE, 'light'], ['dark on a phone', PHONE, 'dark'], ['light on a wide screen', WIDE, 'light']]) test(`nothing of the old look is left in Mist, ${name}`, { timeout: 170_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage();
  const ledger = openAccess(stage.home);
  ledger.reset(OWNER);
  const access = createAccess(stage.home, { now: () => stage.clock });
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, browser = await webkit.launch();
  const drafts = openDrafts({ dir: join(stage.root, 'drafts') });
  drafts.sync(OWNER, { store: null, since: 0, changes: [{ id: BOX, base: 0, op: 'a'.repeat(24), after: [], value: { text: DRAFT } }] });
  handle = createHandler({ game: stage.game, port, access, drafts, version: { commit: 'abc1234', at: Date.now(), what: 'The current one' } });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); access.close(); ledger.close(); await stage.close(); });
  const token = 'b'.repeat(43), context = await browser.newContext({ ...view, reducedMotion: 'reduce' });
  assert.ok(ledger.issue({ hash: digest(token), id: 'test-safari', origin, now: stage.clock, device: 'Safari on iPhone', ...ledger.current() }, false));
  await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
  await context.addInitScript((look) => localStorage.setItem('look', look), JSON.stringify({ id: 'mist', mode }));

  const world = worldOf(true), { state } = world, answers = answersOf(world), now = Date.now();
  const tape = (id, more) => ({ id, at: now - 90_000, box: 'order:town-1', name: '', size: 960_000, done: true, text: 'Please look at the numbers of last week once more.', trouble: null, sent: null, ...more });
  Object.assign(state, {
    recordings: [tape('tape-1'), tape('tape-2', { trouble: 'The words could not be written down', text: '' }), tape('tape-3', { sent: now - 60_000, box: 'answer:' + state.decisions[0].id })],
    telegram: { state: 'on', bot: BOT, since: now - 9e7, canSetUp: true, hasToken: true, notices: true, problem: 'Telegram did not answer', problemAt: now - 60_000, protected: true },
    version: { commit: 'fffffff', at: now, what: 'A newer one' },
    drafts: drafts.mark(OWNER),
  });
  let away = false;
  await context.route('**/api/**', (r) => {
    if (away) return r.fulfill({ status: 503, headers: OURS, json: 'The map cannot be reached.' });
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/terminals') return r.fulfill({ headers: OURS, json: { rows: [{ id: 'a', name: 'npm test', cwd: '/home/player/keystone' }, { id: 'b', name: 'preview', cwd: '/home/player/lantern' }], cwd: '/home/player', canCreate: true } });
    const answer = answers(r.request().url());
    return answer ? r.fulfill({ json: answer, headers: OURS }) : r.fallback();
  });
  const bad = [];
  const newPage = async () => {
    const p = await context.newPage();
    p.setDefaultTimeout(20_000);
    p.on('pageerror', (e) => bad.push(e.stack || String(e)));
    return p;
  };
  let page = await newPage();
  async function look(what, act, given) {
    try {
      if (typeof act === 'string') await page.locator(act).filter({ visible: true }).first().click({ timeout: 5000 });
      else if (act) await page.evaluate(act, given);
    } catch (e) { bad.push(`${what}: ${e.message.split('\n')[0]}`); }
    await page.waitForTimeout(350);
    for (const it of await leftovers(page)) bad.push(`${what}: ${it}`);
    if (shots) await page.screenshot({ path: `${shots}/${name.replaceAll(' ', '-')}-${what.replaceAll(' ', '-')}.png` });
  }
  const select = async (sel) => (await import('/hud/orders.js')).select(sel), goTo = (hash) => { location.hash = hash; };
  const close = () => page.evaluate(() => { for (const el of document.querySelectorAll('dialog[open]')) el.close(); });
  const unfold = () => page.evaluate(() => { for (const el of document.querySelectorAll('details')) el.open = true; });

  await page.goto(origin + '/#map');
  await page.locator('#labels button').first().waitFor({ state: 'attached' });
  await page.locator('#news').getByText('A newer one', { exact: false }).waitFor();
  await page.locator('#bar [data-k="recordings"]').waitFor({ state: 'attached' });
  await look('the map');
  await look('notices', async () => { const { toast } = await import('/hud/ui.js'); toast('11 pieces of news from your towns'); toast('That did not work', { bad: true }); });
  await look('the menu on the map', '.map-menu');
  await look('the devices', '.menu .devices');
  await page.locator('.access-devices li').first().waitFor();
  await look('the list of devices');
  await close();
  const things = thingsOf(state);
  for (const thing of ['a building', 'a city state', 'messages', 'recordings', ...Object.keys(things).filter((it) => it.startsWith('the town '))]) await look(thing, select, things[thing]);
  await page.evaluate(select, null);
  await look('founding a town', async () => { const { game } = await import('/hud/game.js'), { askToFound } = await import('/hud/dialogs.js'), u = game.state.units.find((u) => u.type === 'settler' && !u.founding); askToFound(u.id, u); });
  await close();
  await look('giving up a town', async () => (await import('/hud/dialogs.js')).askToAbandon({ id: 'town-0', name: 'Keystone' }));
  await close();

  for (const place of ['', 'town-1', 'town-1/about', 'recordings', 'messages', 'decisions', 'chancellor/about', 'held', 'compute', 'advisors']) {
    await look('governors ' + place.replace('/', ' '), goTo, 'governors/' + place);
    if (place === 'town-1') {
      await page.waitForFunction(([id, text]) => document.querySelector(`[data-draft="${id}"]`)?.value === text, [BOX, DRAFT]);
      await look('a shared draft');
    }
    await unfold();
    await look('unfolded ' + place.replace('/', ' '));
  }
  for (const [line, change] of Object.entries({ pairing: { state: 'pairing' }, off: { state: 'off', hasToken: false }, blocked: { state: 'blocked' } })) {
    Object.assign(state.telegram, change);
    await page.evaluate(goTo, 'governors/chancellor/about');
    await page.reload();
    const telegram = page.locator('.screen details').filter({ has: page.getByRole('heading', { name: 'Telegram', exact: true }) });
    await telegram.locator('summary').first().click();
    await look('Telegram ' + line);
  }
  await page.evaluate(goTo, 'governors');
  await look('the menu', '.menu-button');
  await close();

  await page.goto(origin + '/terminal.html');
  await page.locator('#directory button').first().waitFor();
  await look('the terminals');
  await look('a new terminal', '#actions button:has-text("New terminal")');
  await page.getByRole('dialog', { name: 'New terminal' }).waitFor();
  await page.goto(origin + '/upload-test.html');
  await look('the upload speed');
  await page.goto(origin + '/signin?repair');
  await page.locator('.access-panel button').first().waitFor();
  await look('the repair page');

  await page.goto(origin + '/#map');
  await page.locator('#labels button').first().waitFor({ state: 'attached' });
  away = true;
  await page.locator('.link.down, .link.wait').filter({ hasText: /No connection|Connection lost/ }).first().waitFor({ state: 'attached', timeout: 40_000 });
  await look('no connection on the map');
  await look('no connection', goTo, 'governors');
  await page.close();
  away = false;
  ledger.reset(OWNER); // every session is over
  page = await newPage();
  await page.goto(origin + '/');
  await page.locator('.access-panel button').first().waitFor();
  await look('signing in');
  assert.deepEqual([...new Set(bad)], []);
});
