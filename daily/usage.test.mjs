// What a phone with real touch notes while somebody uses it: all of it is on the list, it answers what the report asks, and no word
// that was read, written or picked is in it. Then the player turns it off. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { demoHeld } from '../public/demo-held.js';
import { fits } from '../public/usage-list.js';
import { openStage, until } from '../testing.mjs';
import { report } from '../usage-report.mjs';
import { openUsage } from '../usage.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots, CIV_SAY: say } = process.env, OWNER = '0x' + 'a1'.repeat(20);
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };
const CARDS = `All is well at the harbour.

**Your decisions**
- **Which gate shall we paint?** The rain has taken the colour off both.
  - North (suggested)
  - South

  **Details**
  The northern gate faces the sea and needs two coats.
- **What shall the tower be called?** It needs a name.
  Answer: in words`;
const SECRETS = /gate|paint|rain|North|South|tower|harbour|coats|Zanzibar|Keystone|holiday|elephant|Core platform|127\.0\.0\.1|Mozilla|iPhone/i;

/** The app on a phone whose owner is signed in. prepare: what is there before the page is opened */
async function open(t, prepare) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit, devices } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage(), dir = join(stage.root, 'usage'), usage = openUsage({ dir }), access = createAccess(stage.home);
  await prepare(stage, await stage.town());
  let handle;
  const beacons = [], faults = [], server = http.createServer((req, res) => { if (req.url === '/api/usage') beacons.push(req.headers['content-length']); return handle(req, res); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, ledger = openAccess(stage.home), token = secret(), browser = await webkit.launch();
  handle = createHandler({ game: stage.game, port, access, usage, version: { commit: 'abc1234', at: Date.now(), what: 'A test' } });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); access.close(); ledger.close(); await stage.close(); });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: OWNER, generation: ledger.current().generation }, true));
  const context = await browser.newContext({ ...PHONE, userAgent: devices['iPhone 15'].userAgent });
  await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => faults.push(e.stack));
  const raw = () => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.jsonl')).map((n) => readFileSync(join(dir, n), 'utf8')).join('') : '');
  const notes = () => raw().trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const tap = async (it) => {
    await it.scrollIntoViewIfNeeded();
    await sleep(350); // cards that have just moved take no answer
    const { x, y, width, height } = await it.boundingBox();
    await page.touchscreen.tap(x + width / 2, y + height / 2);
  };
  const shot = (name) => shots && page.screenshot({ path: join(shots, name + '.png') });
  /** Goes away and comes back, which sends what was noted. */
  const reopen = async (place) => { await page.goto('about:blank'); await sleep(300); await page.goto(`${origin}/#${place}`); };
  return { stage, dir, server, context, page, origin, beacons, faults, raw, notes, tap, shot, reopen };
}

test('of what was held back, only that its page was opened, and which button', { timeout: 60_000 }, async (t) => {
  const { page, origin, notes, tap, reopen, faults } = await open(t, async (stage) => {
    const check = join(stage.root, 'check'), file = join(check, 'held.mjs');
    mkdirSync(check);
    symlinkSync(join(import.meta.dirname, '../deploy/stand-in/held.mjs'), file);
    writeFileSync(join(check, 'held.json'), JSON.stringify({ items: demoHeld(), decided: {}, calls: true }));
    stage.open({ held: { file, town: (await stage.game.state()).towns[0].id, fresh: 0 } });
  });
  await page.goto(`${origin}/#governors/decisions`);
  await tap(page.locator('[data-k="tab:held"]'));
  await page.locator('.stranger .words').waitFor();
  for (let n = 0; n < 3; n++) await tap(page.locator('.stranger .begins')); // where nothing is
  await tap(page.getByRole('button', { name: /^Add words for/ }));
  await page.locator('.screen textarea').pressSequentially('elephant');
  await tap(page.getByRole('button', { name: 'Drop it', exact: true }));
  await sleep(800);
  await tap(page.locator('[data-k="tab:decisions"]'));
  await sleep(500);
  await reopen('governors');
  await until(() => notes().length > 3);
  const all = notes(), from = all.findIndex((n) => n.what === 'screen' && n.screen === 'held'), to = all.findIndex((n, at) => at > from && n.what === 'screen');
  assert.ok(from > 0 && to > from, JSON.stringify(all));
  const strip = ({ t: when, v, ...rest }) => rest;
  assert.deepEqual(all.slice(from, to).map(strip), [{ what: 'screen', screen: 'held' }, { what: 'held', how: 'drop' }]);
  assert.deepEqual(all.filter((n, at) => (at < from || at >= to) && JSON.stringify(n).includes('held')), []);
  assert.ok(!all.some((n) => ['wrote', 'warning', 'error'].includes(n.what)), JSON.stringify(all));
  assert.deepEqual(faults, []);
});

test('a phone is used, the notes say how and nothing else, and the player ends them', { timeout: 110_000 }, async (t) => {
  const { stage, dir, server, context, page, origin, beacons, faults, raw, notes, tap, shot, reopen } = await open(t, async (stage, by) => {
    await stage.say(by, CARDS);
    await until(async () => (await stage.decisions('open')).length === 2);
  });

  await page.goto(`${origin}/#governors/decisions`);
  const card = page.locator('article.decision', { hasText: 'Which gate' }), named = page.locator('article.decision', { hasText: 'tower' }), undo = page.locator('#dock button', { hasText: 'Undo' });
  await card.waitFor();
  await sleep(1300);
  await tap(card.locator('[data-k="details"]'));
  await card.getByText('two coats').waitFor();
  await tap(card.locator('h2')); // where nothing is
  await tap(card.locator('.choice[data-k^="option:"]').first());
  await undo.waitFor();
  await tap(undo);
  await card.locator('.choice[data-k^="option:"]:not([aria-disabled])').first().waitFor();
  await tap(named.locator('[data-k="own"]'));
  await named.locator('textarea').pressSequentially('Zanzibar');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap(named.locator('.clip'))]);
  await chooser.setFiles({ name: 'holiday-elephant.png', mimeType: 'image/png', buffer: Buffer.alloc(300_000, 7) });
  await named.getByText('holiday-elephant.png').first().waitFor();
  await sleep(1000);
  await sleep(700);
  await tap(page.locator('.heading .back'));
  await page.locator('#council h1', { hasText: 'Governors' }).waitFor();
  await tap(page.locator('.menu-button'));
  const version = page.locator('.menu button.version');
  await version.scrollIntoViewIfNeeded();
  const at = await version.boundingBox();
  for (let n = 0; n < 5; n++) { await page.touchscreen.tap(at.x + 60, at.y + at.height / 2); await sleep(150); }
  await tap(page.locator('dialog.menu').getByRole('button', { name: 'Close' }));
  await tap(page.locator('.rows a').first());
  await page.locator('.talk').waitFor();
  await sleep(500);
  await context.setOffline(true);
  await page.route('**/api/**', (route) => route.abort());
  server.closeAllConnections(); // the page asks again, and nobody is there
  await page.locator('.trouble:visible').first().waitFor({ timeout: 10_000 });
  await sleep(1000);
  await page.unroute('**/api/**');
  await context.setOffline(false);
  await page.waitForFunction(() => ![...document.querySelectorAll('.trouble')].some((el) => el.checkVisibility()), null, { timeout: 15_000 });
  await tap(page.locator('.heading a.map'));
  await page.locator('body.ready').waitFor({ timeout: 15_000 });
  await sleep(800);
  await reopen('governors');
  await until(() => notes().some((n) => n.screen === 'map-town'));
  if (say) t.diagnostic(`${beacons.length} requests, bytes: ${beacons.join()}`);

  const all = notes(), of = (what, fields = {}) => all.filter((n) => n.what === what && Object.entries(fields).every(([key, value]) => n[key] === value));
  if (say) t.diagnostic(report(all).join('\n'));
  assert.doesNotMatch(raw(), SECRETS);
  for (const { t: when, v, what, ...fields } of all) assert.ok(when > 0 && v >= 0 && fits(what, fields), what);
  assert.ok(beacons.every((bytes) => bytes < 5000), 'an answer that leaves with the page still fits beside them');
  const [asked] = (await stage.decisions()).filter((d) => d.question.includes('gate')), id = asked.id, kind = 'question';
  assert.deepEqual([of('open').length, of('open')[0].device, of('open')[0].screen], [1, 'phone', 'decisions']);
  assert.ok(of('open')[0].ms > 20 && of('open')[0].ms < 20_000);
  assert.equal(of('first')[0].on, 'details');
  assert.deepEqual(of('screen').map((n) => [n.screen, n.way]), [['decisions', 'start'], ['list', 'back'], ['talk', 'governor'], ['map-town', 'go']]);
  for (const screen of ['decisions', 'list', 'talk', 'map-town']) assert.ok(of('stay', { screen }).some((n) => n.ms > 300), screen);
  assert.ok(of('card', { kind, card: id }).some((n) => n.ms >= 1000));
  assert.deepEqual([of('details').length, of('chose').map((n) => [n.card, n.how, n.details]), of('undo').map((n) => n.card)], [1, [[id, 'choice', 1]], [id]]);
  assert.ok(of('tap', { how: 'nothing', screen: 'decisions' }).length >= 1);
  assert.deepEqual(of('tap', { how: 'lost' }), []);
  assert.deepEqual(of('again').map((n) => [n.on, n.n]), [['version', 5]]);
  assert.deepEqual(of('wrote').map((n) => [n.box, n.how]), [['answer', 'left']]);
  assert.deepEqual(of('upload').map((n) => [n.how, n.kb]), [['begun', 300], ['done', 300]]);
  assert.ok(of('line').some((n) => n.ms > 500));

  // The player looks at them, ends them and deletes them.
  await tap(page.locator('.menu-button'));
  await tap(page.locator('.menu .access-account'));
  const box = page.getByRole('region', { name: /^Usage notes:/ });
  await box.getByText('on this machine only').waitFor();
  await box.scrollIntoViewIfNeeded();
  await shot('devices-on');
  await tap(box.getByRole('button', { name: 'Turn off' }));
  await box.getByText('Usage notes: off').waitFor();
  await shot('devices-off');
  const before = raw(), sentSoFar = beacons.length;
  await tap(page.locator('.access-panel').getByRole('button', { name: 'Cancel' }));
  await tap(page.locator('.rows a').first());
  await sleep(600);
  await reopen('governors/decisions');
  await card.waitFor();
  await sleep(500);
  assert.equal(raw(), before, 'nothing is written while they are off');
  assert.equal(beacons.length, sentSoFar, 'and nothing is sent');
  await tap(page.locator('.heading .back'));
  await tap(page.locator('.menu-button'));
  await tap(page.locator('.menu .access-account'));
  await tap(box.getByRole('button', { name: 'Delete all' }));
  await box.getByText('All notes are deleted').waitFor();
  await shot('devices-deleted');
  assert.deepEqual(readdirSync(dir), ['off']);
  assert.deepEqual(faults, []);
});
