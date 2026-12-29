import { reportHost } from "../public/hud/held-site.js";
// Goes through held-back feedback as the player does: signed in, on a phone, by touch, with a server and a stand-in for the check.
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
import { openDrafts } from '../drafts.mjs';
import { demoHeld } from '../public/demo-held.js';
import { openStage, until } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, LET = 'Let a worker read it', DROP = 'Drop it';

async function open(t, change = (items) => items) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage({ now: Date.now }), toren = await stage.town('Juniper Quay'), town = (await stage.game.state()).towns[0].id;
  const dir = join(stage.root, 'check'), data = join(dir, 'held.json');
  mkdirSync(dir);
  symlinkSync(join(import.meta.dirname, '../deploy/stand-in/held.mjs'), join(dir, 'held.mjs'));
  const check = { load: () => JSON.parse(readFileSync(data, 'utf8')), change: (more) => writeFileSync(data, JSON.stringify({ ...check.load(), ...more })) };
  writeFileSync(data, JSON.stringify({ items: change(demoHeld()), decided: {}, calls: true }));
  stage.open({ held: { file: join(dir, 'held.mjs'), town, fresh: 0 } });
  await stage.say(toren, '**Report: The check runs**\n\n**Why we did this**\nTo see less by hand.\n\n**What we found**\nIt holds back one in 24 honest ones.');
  const access = createAccess(stage.home), ledger = openAccess(stage.home);
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port, token = secret();
  handle = createHandler({ game: stage.game, port, access, drafts: openDrafts({ dir: join(stage.root, 'drafts') }) });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: '0x' + 'a1'.repeat(20), generation: ledger.current().generation }, true));
  const browser = await webkit.launch();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); ledger.close(); access.close(); await stage.close(); });
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
  const page = await context.newPage(), faults = [], asked = [];
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => faults.push(e.stack));
  page.on('request', (r) => asked.push(r.url()));
  t.after(() => assert.deepEqual(faults, []));
  const shot = (name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
  const toEnd = () => page.locator('.held').evaluate((body) => { body.scrollTop = body.scrollHeight; });
  /** Taps a button. Whoever lets a text through has been at its end first. */
  const tap = async (name) => {
    if (name === LET) await toEnd();
    await page.getByRole('button', { name, exact: true }).tap();
  };
  /** Waits until a text is there and takes a choice. */
  const reads = async (words) => {
    await page.locator('.stranger .words', { hasText: words }).waitFor();
    await page.locator('.held-choices .btn:not([aria-disabled])').first().waitFor();
  };
  return { stage, toren, check, page, ledger, asked, shot, tap, toEnd, reads, origin, go: (place) => page.goto(`${origin}/#governors/${place}`) };
}
/** Everything that the browser keeps for this page. */
const kept = (page) => page.evaluate(async () => {
  const all = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.title, location.href, JSON.stringify(history.state), document.cookie];
  for (const { name } of await indexedDB.databases?.() ?? []) all.push(name, ...await new Promise((done) => {
    const ask = indexedDB.open(name);
    ask.onsuccess = async () => {
      const db = ask.result, out = [];
      for (const store of db.objectStoreNames) out.push(await new Promise((go) => { const all = db.transaction(store).objectStore(store).getAll(); all.onsuccess = () => go(JSON.stringify(all.result)); }));
      db.close();
      done(out);
    };
  }));
  for (const name of await globalThis.caches?.keys() ?? []) all.push(name);
  return all.join('\n');
});

test('reading, choosing, Undo, and what a stranger wrote stays what it is', { timeout: 280_000 }, async (t) => {
  const f = await open(t), { page, shot, tap, reads, check } = f;
  await f.go('decisions');
  await page.getByRole('link', { name: 'Held back 4' }).waitFor();
  assert.equal(await page.locator('.card-tabs .count').count(), 0, 'it is in no number of decisions');
  await shot('1-tab');
  await page.getByRole('link', { name: 'Held back 4' }).tap();
  await reads('Your assistant told me');
  await shot('2-first');
  await tap(LET);
  await reads('Copying the key');
  await page.waitForTimeout(400);
  await shot('3-hidden-characters-and-undo');
  assert.deepEqual(check.load().decided, {}, 'nothing has gone out while it can be undone');
  await tap('Undo');
  await reads('Your assistant told me');
  await page.waitForTimeout(6500);
  assert.deepEqual(check.load().decided, {}, 'and nothing goes out later');

  await tap('Add words for ' + (await f.stage.asker(f.toren)).split(',')[0]);
  await page.locator('.held-words textarea').fill('Tell them which page it is.');
  await shot('4-own-words');
  await tap(LET);
  await reads('Copying the key');
  const signs = await page.locator('.stranger .words b').allTextContents();
  assert.ok(signs.includes('⟨U+202E direction⟩') && signs.some((sign) => sign.startsWith('⟨U+E006F hidden o⟩⟨U+E006E hidden n⟩')), signs.join());
  assert.ok(!/[\u200B\u202E\u202C\u00A0\u{E0000}-\u{E007F}]/u.test(await page.locator('.stranger').textContent()));
  await until(() => Object.keys(check.load().decided).length === 1);
  await until(async () => (await f.stage.said(f.toren)).length === 1);
  const [said] = await f.stage.said(f.toren);
  assert.match(said, /My decision: pass .*\n\nTell them which page it is\./);
  assert.ok(!said.includes('Your assistant told me'));

  await page.getByText('You can only drop this one. Letters are hidden in it.').waitFor();
  assert.equal(await page.getByRole('button', { name: LET, exact: true }).isDisabled(), true);
  await tap(DROP);
  const began = Date.now();
  await page.locator('.begins', { hasText: 'Part 1, to 13% of 45,080' }).waitFor();
  assert.ok(Date.now() - began < 5000);
  await reads('The app keeps syncing');
  await page.waitForTimeout(300);
  await shot('5-very-long');
  assert.equal(await page.locator('.ends').textContent(), 'End of part 1. The text goes on');
  assert.equal(await page.getByRole('button', { name: LET, exact: true }).isDisabled(), true, 'not before its end');
  await page.getByText('once you have been at the end of the text').waitFor();
  const worst = await page.locator('.held').evaluate(async (body) => {
    let last = performance.now(), worst = 0;
    for (let n = 0; n < 90; n++) {
      body.scrollTop += 900;
      await new Promise(requestAnimationFrame);
      worst = Math.max(worst, performance.now() - last);
      last = performance.now();
    }
    return worst;
  });
  t.diagnostic(`the longest frame while scrolling took ${Math.round(worst)} ms`);
  assert.ok(worst < 200, `a frame took ${worst} ms`);
  const inReach = () => page.getByRole('button', { name: DROP, exact: true }).evaluate((el) => { const r = el.getBoundingClientRect(); return r.height >= 44 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
  assert.ok(await inReach(), 'in the middle of the text');
  await page.locator('.held').evaluate((body) => { body.scrollTop = body.scrollHeight; });
  assert.ok(await inReach());
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    await tap('Next part');
    await page.locator('.begins', { hasText: `Part ${n}, ` }).waitFor();
    assert.ok(await page.locator('.begins').evaluate((el) => { const { top } = el.getBoundingClientRect(); return top >= 0 && top < innerHeight / 2; }), 'it begins at its beginning');
  }
  await page.locator('.stranger .words', { hasText: '412 MB in one night' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Next part' }).count(), 0);
  await page.waitForTimeout(700);
  assert.equal(await page.getByRole('button', { name: LET, exact: true }).isDisabled(), true, 'the last part is there, and its end was not in sight yet');
  await f.toEnd();
  await page.locator('.held-choices .btn:not([aria-disabled]):not(:disabled)', { hasText: LET }).waitFor();
  await shot('6-end-of-the-long-one');
  await page.waitForTimeout(5500);

  await tap(DROP);
  await reads('[ Let a worker read it ]');
  await page.waitForTimeout(300);
  await shot('7-looks-like-the-map');
  assert.equal(await page.locator('.stranger :is(a, button, img, input, iframe, script, [onclick], [href], [src])').count(), 0);
  assert.equal(await page.getByRole('button', { name: LET, exact: true }).count(), 1);
  assert.ok(!f.asked.some((url) => url.includes('feedback.example')), 'nothing of a text is fetched');
  const before = f.asked.length;
  await page.locator('.stranger .words').tap({ position: { x: 120, y: 300 } });
  assert.deepEqual([page.context().pages().length, f.asked.slice(before).filter((url) => !url.startsWith(f.origin))], [1, []]);
  const link = page.getByRole('link', { name: 'Open the original' });
  assert.deepEqual(await link.evaluate((a) => [a.href, a.rel, a.target, a.textContent]), [`https://${reportHost}/view/01JA0E72F2E9CC508ECF3BF2AE`, 'noopener noreferrer', '_blank', `Open the original${reportHost}`]);
  assert.match(await page.locator('meta[name=format-detection]').getAttribute('content'), /telephone=no/);

  const all = await kept(page), state = await page.evaluate(async () => (await fetch('/api/state?packed')).text());
  for (const words of ['Your assistant told me', 'Copying the key', 'keeps syncing', 'what your page looked like']) assert.ok(!all.includes(words) && !state.includes(words), words);
  await page.waitForTimeout(5500);
  await tap(DROP);
  await page.getByRole('heading', { name: 'Nothing is held back' }).waitFor();
  await shot('8-done');
  await until(() => Object.keys(check.load().decided).length === 4);
  assert.deepEqual(Object.values(check.load().decided).map((d) => d.decision), ['pass', 'drop', 'drop', 'drop']);
});

test('a text that changed, one that was decided elsewhere, a check in trouble, and leaving the page', { timeout: 280_000 }, async (t) => {
  const f = await open(t, (items) => [items[0], items[1], items[3]]), { page, shot, tap, reads, check } = f;
  await f.go('held');
  await reads('Your assistant told me');
  const [first, second, third] = check.load().items;
  check.change({ items: [{ ...first, text: 'This is a new text under the old number.' }, second, third] });
  await page.locator('[data-k=write]').tap();
  await page.locator('.held-words textarea').fill('Looks honest to me.');
  await tap(LET);
  await reads('Copying the key');
  await page.locator('.toast', { hasText: 'has changed since you read it' }).waitFor();
  assert.deepEqual(check.load().decided, {});
  await tap(DROP);
  await reads('This is a new text');
  assert.match(await page.locator('.held-says').textContent(), /This text has changed since you read it/);
  assert.equal(await page.locator('.held-words textarea').inputValue(), 'Looks honest to me.');
  await page.waitForTimeout(400);
  await shot('9-changed-text');
  await until(() => check.load().decided[second.hold]);
  assert.deepEqual(await f.stage.said(f.toren), []);

  check.change({ fail: { decide: 'failed' } });
  await tap(LET);
  await reads('[ Let a worker read it ]');
  await page.getByText('Your choice did not go through.').waitFor();
  await page.waitForTimeout(300);
  await shot('10-not-gone-through');
  assert.equal(await page.locator('.own-count').textContent(), '2', 'it is not shown as done');
  await page.reload();
  await page.getByText('Your choice did not go through.').waitFor();
  check.change({ fail: {} });
  await tap('Try again');
  await until(() => check.load().decided[first.hold]?.decision === 'pass');
  await until(async () => (await f.stage.said(f.toren)).length === 1);

  // Somebody else is faster with the last one.
  await reads('[ Let a worker read it ]');
  check.change({ items: [], decided: { ...check.load().decided, [third.hold]: { id: third.id, decision: 'drop', sha256: 'x' } } });
  await tap(LET);
  await page.locator('.toast', { hasText: 'decided already' }).waitFor();
  assert.equal(check.load().decided[third.hold].decision, 'drop');

  // The same report was held back anew: another hold, although its ID was decided.
  check.change({ items: [{ ...first, hold: 'beef'.repeat(4), heldAt: new Date().toISOString().slice(0, 19) + 'Z', text: 'This is a new text under the old number.' }], fail: { list: 'failed' } });
  let looks = 0; // the page looks twice when it is opened, and the second one must not find the check well again
  page.on('response', (r) => { if (r.url().endsWith('/api/held/list')) looks++; });
  await page.reload();
  await until(() => looks >= 2);
  await page.getByRole('heading', { name: 'Nobody can tell just now' }).waitFor();
  await shot('11-check-does-not-answer');
  check.change({ fail: {} });
  await tap('Try again');
  await reads('This is a new text');
  await tap(DROP);
  await page.goto('about:blank'); // leaving ends Undo
  await until(() => check.load().decided['beef'.repeat(4)]?.decision === 'drop');
  assert.equal(check.load().decided[first.hold].decision, 'pass');
});

test('no text blocks the list or holds the phone up, and what cannot be read can only be dropped', { timeout: 280_000 }, async (t) => {
  const HOLD = 'c0dec0dec0dec0', host = 'github.com.' + 'a'.repeat(50) + '.evil.example', full = (some) => some.repeat(Math.ceil(200_000 / some.length)).slice(0, 200_000);
  const TEXTS = [ // [what, the text and what comes with it, whether it can be let through in the end]
    ['hidden letters in turns with others', { text: full('\u{E0041}\u200B') }], ['a sum that is not that of the text', { text: 'Something else than a worker would get.', sum: '0'.repeat(64) }],
    ['an address that leads elsewhere', { text: 'Look at my page.', url: `https://${host}/issues/1` }, true], ['more than is sent to a page', { text: 'x'.repeat(2_500_000) }],
    ['small letters as marks', { text: 'Thanks for this app! x\u0365\u1DDA\u1DDE\u0366\u036C\u0364\u0363\u1DDD\u1DDD\u036C\u0367\u1DDD\u0364\u1DE4' }], ['faces in a chain', { text: full('\u{1F469}\u200D') }], ['rings on letters', { text: full('a' + '\u20DD'.repeat(4)) }],
    ['Arabic marks', { text: full('\u0627\u064B\u064C\u064D\u064E') }, true], ['two directions', { text: full('\u05D0a') }, true], ['one wide line', { text: full('W') }, true], ['faces', { text: full('👩‍👩‍👧😀') }, true],
    ['line ends', { text: full('\n') }], ['marks upon marks', { text: full('e' + '\u0301'.repeat(4)) }], ['Hindi', { text: full('जब मैं लॉग इन करता हूँ तो ऐप बंद हो जाता है। ') }, true], ['the last one', { text: 'The last one.' }, true],
  ];
  const holdOf = (n) => HOLD + String(n).padStart(2, '0'), idOf = (n) => '01KD3Q7M8X2V5N9B4C6T1R0E' + String(n).padStart(2, '0');
  const f = await open(t, () => TEXTS.map(([, more], n) => ({ id: idOf(n), hold: holdOf(n), kind: 'report', heldAt: `2026-12-20T08:00:${String(n).padStart(2, '0')}Z`, reason: 'hidden=0.90 (limit 0.2)', url: `https://${reportHost}/view/` + idOf(n), ...more })));
  const { page, shot, check } = f, let_ = page.getByRole('button', { name: LET, exact: true }), drop = page.getByRole('button', { name: DROP, exact: true }), frames = [];
  await page.addInitScript(() => { let last = 0; window.worst = 0; requestAnimationFrame(function next(now) { if (last) window.worst = Math.max(window.worst, now - last); last = now; requestAnimationFrame(next); }); });
  /** Does something, and says how long the longest frame until everything stood still was. */
  const during = async (act) => {
    await page.evaluate(() => { window.worst = 0; });
    await act();
    await page.waitForTimeout(400);
    return Math.round(await page.evaluate(() => window.worst));
  };
  const stands = (n) => page.locator(`.held-foot[data-id$="${holdOf(n)}"] .held-choices .btn:not([aria-disabled])`).first().waitFor({ timeout: 20_000 });
  await f.go('held');
  await stands(0);
  for (const [n, [what, , fine]] of TEXTS.entries()) {
    const name = { 0: '12-hidden-letters', 1: '13-cannot-be-vouched-for', 2: '14-leads-elsewhere', 3: '15-too-long', 4: '16-small-letters', 7: '17-arabic' }[n];
    if (name) await shot(name);
    await f.toEnd();
    await page.waitForTimeout(100);
    assert.equal(await let_.isDisabled(), !fine || /Part 1/.test(await page.locator('.begins').textContent()), what);
    if (n === 1) {
      await let_.evaluate((b) => { b.disabled = false; b.click(); });
      await page.getByText('You can only drop this one').waitFor();
    }
    if (n === 2) {
      assert.equal(await page.getByRole('link', { name: 'Open the original' }).count(), 0);
      assert.ok(await page.locator('.held-about dd', { hasText: host }).evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'all of the host is in sight');
    }
    if (n === 3) assert.equal(await page.locator('.stranger').count(), 0, 'nothing of it is shown');
    const next = page.getByRole('button', { name: 'Next part' }), turning = await next.count() ? await during(async () => { await next.tap(); await page.locator('.begins', { hasText: 'Part 2, ' }).waitFor(); }) : 0;
    if (n === 10) { // to its end, where it can be let through.
      for (let part = 3; !/the last/.test(await page.locator('.begins').textContent()); part++) {
        await next.tap();
        await page.locator('.begins', { hasText: `Part ${part}, ` }).waitFor();
      }
      await f.toEnd();
      await page.locator('.held-choices .btn:not([aria-disabled]):not(:disabled)', { hasText: LET }).waitFor();
    }
    if (n === TEXTS.length - 1) break;
    await stands(n);
    frames.push([TEXTS[n + 1][0], await during(async () => { await drop.tap(); await stands(n + 1); }), 'next part of ' + what, turning]);
  }
  t.diagnostic('the longest frame, in ms: ' + frames.map(([a, x, b, y]) => `${a} ${x}, ${b} ${y}`).join('; '));
  for (const [a, x, b, y] of frames) assert.ok(x < 200 && y < 200, `${a}: ${x} ms, ${b}: ${y} ms`);
  // Two taps before the page is drawn anew are one choice, and the first counts.
  await page.evaluate(() => { for (const b of document.querySelectorAll('.held-choices .btn')) b.click(); });
  const written = await page.evaluate((id) => Object.keys(localStorage).filter((k) => k.startsWith('held:')).map((k) => JSON.parse(localStorage[k]).body).filter((b) => b.id === id).map((b) => b.decision), idOf(TEXTS.length - 1));
  assert.deepEqual(written, ['pass']);
  await until(() => Object.keys(check.load().decided).length === TEXTS.length);
  assert.deepEqual(TEXTS.map((_, n) => check.load().decided[holdOf(n)].decision), [...Array(TEXTS.length - 1).fill('drop'), 'pass']);
});

test('an end far below has to be seen, two quick taps are no fault, and a hold that changes meanwhile is shown once', { timeout: 60_000 }, async (t) => {
  const far = 'Nice app!\n' + '.\n\n\n\n'.repeat(40) + 'The end of it.', two = 'A line of it, and more of it.\n'.repeat(250);
  const f = await open(t, (items) => [{ ...items[0], text: far }, { ...items[1], text: two }]), { page, reads } = f, [first] = f.check.load().items, let_ = page.getByRole('button', { name: LET, exact: true });
  const replacement = { ...first, hold: 'beef'.repeat(4) };
  let shows = 0, refresh = false;
  const stale = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/api/held/list', async (route) => {
    if (!refresh) return route.continue();
    refresh = false;
    const response = await route.fetch(), list = await response.json();
    stale.resolve();
    await release.promise;
    // The extra entry tells us this list was used, not ignored.
    await route.fulfill({ response, json: { ...list, odd: 1 } });
  });
  await page.route('**/api/held/show', async (route) => {
    if (++shows !== 1) return route.continue();
    refresh = true;
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('civ:signed-in')));
    await stale.promise;
    f.check.change({ items: [replacement, f.check.load().items[1]] });
    await route.continue();
  });
  await f.go('held');
  await reads('Nice app!');
  assert.match(await page.locator('.held-foot').getAttribute('data-id'), /beef$/);
  release.resolve();
  await page.getByText('1 entry of the check cannot be opened here').waitFor();
  assert.deepEqual([shows, await let_.isDisabled()], [1, true]);
  await f.toEnd();
  await page.locator('.held-choices .btn:not([aria-disabled]):not(:disabled)', { hasText: LET }).waitFor();
  await page.locator('.held').evaluate((body) => { body.scrollTop = 0; });
  await page.waitForTimeout(300);
  assert.equal(await let_.isDisabled(), false, 'it was in sight once');
  await let_.tap();
  await reads('A line of it');
  assert.equal(await let_.isDisabled(), true, 'seeing the previous text does not count for this one');
  await f.toEnd();
  await page.evaluate(() => { const next = document.querySelector('[data-k="part-next"]'); next.click(); next.click(); next.click(); });
  await page.locator('.begins', { hasText: 'Part 2, the last' }).waitFor();
  assert.ok((await page.locator('.stranger .words').textContent()).length > 100);
  assert.equal(await let_.isDisabled(), true, 'seeing the previous part does not count for the last part');
  await f.toEnd();
  await page.locator('.held-choices .btn:not([aria-disabled]):not(:disabled)', { hasText: LET }).waitFor();
});

test('one that cannot be opened stays out of the way, and signing out takes the text along', { timeout: 60_000 }, async (t) => {
  const f = await open(t), { page, reads, tap } = f;
  f.check.change({ fail: { show: 'failed' } });
  await f.go('held');
  await page.getByText('The check did not show this one').waitFor();
  f.check.change({ fail: {} });
  await tap('Go on with the next one');
  await reads('Copying the key');
  await page.getByRole('link', { name: 'Decisions' }).tap();
  await page.getByRole('link', { name: /^Held back/ }).tap();
  await reads('Copying the key');

  // The original of this one is deleted.
  f.check.change({ items: f.check.load().items.map((it) => ({ ...it, gone: it.text.includes('keeps syncing') })) });
  await page.waitForTimeout(400);
  await tap(DROP);
  await page.getByText('The original does not exist any more').waitFor();
  await page.locator('.held-choices .btn:not([aria-disabled]):not(:disabled)', { hasText: DROP }).waitFor();
  assert.equal(await page.getByRole('button', { name: LET, exact: true }).isDisabled(), true);
  await f.shot('18-original-is-gone');
  await tap(DROP);
  await reads('[ Let a worker read it ]');
  await until(() => Object.values(f.check.load().decided).some((d) => d.sha256 === '-' && d.decision === 'drop'));

  f.ledger.reset();
  await page.getByRole('heading', { name: 'Sign in again' }).waitFor();
  assert.equal(await page.locator('.stranger').count(), 0);
  assert.ok(!(await page.content()).includes('looked like after the update'));
});

test('without the check there is no sign of it', { timeout: 40_000 }, async (t) => {
  const f = await open(t, () => []), { page } = f;
  await f.go('decisions');
  await page.locator('.card-tabs').waitFor();
  await page.waitForTimeout(1500);
  assert.equal(await page.getByText(/held back/i).count(), 0);
});
