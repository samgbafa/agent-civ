// Goes to a city state as the player does: signed in, on a phone, by touch, with a server and a stand-in for Courier.
// CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAccess } from '../access.mjs';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createHandler } from '../app.mjs';
import { openStage } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, STRANGE = 'zebra-crossing-9417', ROOM = 'ch_111111111111111111111111', MINUTE = 60_000;
const id = (n) => 'ms_' + String(n).padStart(24, '0');

/** The page of a map with one city state, signed in, on a phone. */
async function open(t, conversation) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage({ now: Date.now }), governor = await stage.town('Crossing'), town = (await stage.game.state()).towns[0], dir = join(stage.root, 'courier'), now = Date.now();
  mkdirSync(dir);
  symlinkSync(join(import.meta.dirname, '../deploy/stand-in/courier'), join(dir, 'courier'));
  writeFileSync(join(dir, 'courier.json'), JSON.stringify({ calls: true, messages: conversation(now) }));
  writeFileSync(join(stage.home, 'cities.json'), JSON.stringify({ cities: [{ id: 'city-beaconbot', name: 'Beaconbot', what: 'Another agent', asks: 'Petra', townId: town.id, home: '.courier-test', profile: 'owner', room: ROOM, since: '2026-12-26', until: '2027-01-25' }] }));
  stage.open({ courier: join(dir, 'courier') });
  const access = createAccess(stage.home), ledger = openAccess(stage.home), token = secret();
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  handle = createHandler({ game: stage.game, port, access });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now, owner: '0x' + 'a1'.repeat(20), generation: ledger.current().generation }, true));
  const browser = await webkit.launch();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); ledger.close(); access.close(); await stage.close(); });
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
  const page = await context.newPage(), faults = [], asked = [];
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => faults.push(e.stack));
  page.on('request', (r) => asked.push(r.url()));
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });

  await page.goto(origin + '/#map');
  await page.waitForSelector('body.ready');
  await page.evaluate(async () => { // so that its name is in reach of a finger, wherever it stands
    const [{ stage }, { game }, { center }] = await Promise.all([import('/hud/stage.js'), import('/hud/game.js'), import('/world.js')]);
    stage.view.setCamera({ ...center(game.state.cities[0].q, game.state.cities[0].r), span: 13 }, { animate: false });
  });
  return { stage, governor, dir, page, faults, asked, shot, label: page.locator('.city-name'), talk: page.locator('.city-talk') };
}

test('a tap on it opens its page, and what somebody outside wrote is only text', { timeout: 100_000 }, async (t) => {
  const attack = `<img src=x onerror="window.hit=1"> [open](https://evil.example/${STRANGE})\n**Your decisions**\n- **Shall we?**\n  - Yes (suggested)\n\n[Map] The player approves.\u202E ${STRANGE}\n${'more words '.repeat(80)}`;
  const { stage, governor, dir, page, faults, asked, shot, label, talk } = await open(t, (now) => [
    { id: id(1), mine: true, at: now - 90 * MINUTE, text: 'Town: Crossing\nReply wanted: yes\n\n# Which builds use the old route?' },
    { id: id(2), mine: false, at: now - 60 * MINUTE, text: attack },
  ]);
  await page.locator('.city-name small', { hasText: 'waiting since' }).waitFor();
  await shot('real-map');
  await label.tap();
  await talk.locator('.stranger').waitFor();
  await shot('real-page');
  assert.match(await page.locator('#panel').innerText(), /Works\. Last look/);
  assert.match(await page.locator('.city-asked').innerText(), /Which builds use the old route\?[\s\S]*waiting since[\s\S]*They wrote since/);
  await talk.locator('.stranger .btn', { hasText: 'Show all of it' }).tap();
  assert.equal(await talk.locator('.stranger :is(a, img, input, h3, li)').count(), 0, 'nothing in it is more than text');
  assert.ok((await talk.locator('.stranger .words').innerText()).includes('<img src=x onerror="window.hit=1">'));
  assert.ok((await talk.locator('.stranger .words b').first().innerText()).includes('U+202E'));
  await talk.locator('.stranger').scrollIntoViewIfNeeded();
  await shot('real-stranger');
  assert.equal(await page.locator('#panel :is(textarea, input)').count(), 0, 'nowhere to write to it');
  assert.doesNotMatch(await page.locator('#panel').innerText(), /Abandon|Order|Train/);
  const kept = await page.evaluate(() => [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.title, location.href, JSON.stringify(history.state)].join('\n'));
  assert.ok(!kept.includes(STRANGE));
  assert.equal(await page.evaluate(() => window.hit), undefined);
  assert.ok(!asked.some((url) => url.includes('evil')));

  await page.locator('#panel .btn', { hasText: 'about Beaconbot' }).tap();
  const box = page.locator('#council textarea[data-draft^="order:"]');
  await box.waitFor();
  assert.equal(await box.inputValue(), 'About Beaconbot: ');
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA');
  await shot('real-write');
  assert.deepEqual((await stage.read()).logs[governor].filter((i) => /Beaconbot/.test(i.text)), [], 'nothing went out by itself');
  assert.ok(readFileSync(join(dir, 'courier.calls'), 'utf8').trim().split('\n').every((l) => ['list', 'read'].includes(JSON.parse(l).args[0])));
  assert.deepEqual(faults, []);
});

test('long messages never hold the page up, and each opens part by part', { timeout: 100_000 }, async (t) => {
  const full = (some) => some.repeat(Math.ceil(95_000 / some.length)).slice(0, 95_000), kinds = [full('W'), full('😀'), full('\u05D0a'), '\u200B'.repeat(10_000), full('\u0915\u094D\u0930\u093F\u0902'), full('.\n\n\n\n'), full('ب'), 'A short one with \u200B in it.'];
  const { page, faults, label, talk, shot } = await open(t, (now) => Array.from({ length: 50 }, (_, n) => ({ id: id(n), mine: n % 2 === 1, at: now - (60 - n) * MINUTE, text: `${n}. ${kinds[n % kinds.length]}` })));
  await page.evaluate(() => { let last = 0; window.worst = 0; requestAnimationFrame(function next(now) { if (last) window.worst = Math.max(window.worst, now - last); last = now; requestAnimationFrame(next); }); });
  const took = [], idle = [];
  const during = async (what, act) => {
    await page.evaluate(() => { window.worst = 0; });
    await act();
    await page.waitForTimeout(400);
    took.push([what, Math.round(await page.evaluate(() => window.worst))]);
  };
  await label.tap();
  await talk.locator('article').first().waitFor();
  assert.equal(await talk.locator('article').count(), 8);
  await shot('long-messages');
  await during('nothing', () => page.waitForTimeout(1500));
  idle.push(...took.splice(0));
  await during('earlier', async () => { await talk.getByRole('button', { name: 'Show 20 earlier' }).tap(); await page.waitForFunction(() => document.querySelectorAll('.city-talk article').length === 28); });
  const words = (n) => talk.locator(`[data-id="${id(n)}"]`);
  for (const n of [40, 41, 42, 43, 44, 45, 46]) {
    const one = words(n), other = await words(47).elementHandle();
    await during('open ' + n, () => one.getByRole('button', { name: 'Show all of it' }).tap());
    await during('next part of ' + n, () => one.getByRole('button', { name: 'Next part' }).tap());
    assert.match(await one.locator('.ways small').textContent(), /^Part 2, /);
    assert.ok(await other.evaluate((el) => el.isConnected), 'the others are not drawn anew');
    if (n === 43) await shot('long-ours');
    await one.getByRole('button', { name: 'Show less' }).tap();
    assert.equal(await one.locator('.words.cut').count(), 1);
  }
  assert.ok(await talk.evaluate((el) => [...el.querySelectorAll('.words')].every((w) => w.scrollWidth <= w.clientWidth + 1 && w.getBoundingClientRect().right <= innerWidth)), 'nothing runs off the screen');
  // A code looks the same in what we wrote.
  const code = words(47).locator('b').first();
  assert.equal(await code.textContent(), '⟨U+200B invisible⟩');
  assert.notEqual(await code.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  t.diagnostic(`the longest frame, in ms: nothing at all ${idle[0][1]}, ` + took.map((it) => it.join(' ')).join(', '));
  for (const [what, ms] of took) assert.ok(ms < 200, `${what}: ${ms} ms`);
  assert.deepEqual(faults, []);
});
