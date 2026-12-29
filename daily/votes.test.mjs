// Up and down on every kind of card, with real touch on a phone: nothing moves, nothing else happens, and it is the same on another
// device, after a lost line and after a restart. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { openStage, png, until } from '../testing.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, OWNER = '0x' + 'a1'.repeat(20);
const PHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, WIDE = { viewport: { width: 1300, height: 850 } };
const REPORT = '**Report: The harbor is open**\n\n**Why we did this**\nIt was closed.\n\n**What we found**\nThe first boats are in.\n\n**Details**\n\nEleven of them.';
const cards = (dir) => `The harbor is ready.

${REPORT}

**Your decisions**
- **Which boats go first?** The quay is ready for its first boats.
  Without an answer: The harbor stays closed.
  - Fishing boats — They are small (suggested)
  - Ferries

  **Details**

  Both have waited since May.
- **Which sign goes on top?** Two are painted.
  ![Anchor](${dir}/anchor.png)
  Question: Is the anchor clear?
    - Yes (suggested)
    - No
  ![Wave](${dir}/wave.png)
  Question: Is the wave clear?
    - Yes (suggested)
    - No
- **How should we open the harbor?** It is about the day.
  Question: When?
    - At dawn (suggested)
    - After lunch
  Question: Who comes?
    Answer: in words`;

test('a vote is one tap that moves and does nothing else, on every kind of card and on two devices', { timeout: 110_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), requests = { owner: () => OWNER, tickMs: 50, fetch: async () => { throw Error('away'); } };
  const stage = await openStage({ requests }), by = await stage.town(), dir = (await stage.game.state()).towns[0].id, folder = join(stage.root, 'pictures', dir);
  await writeFile(join(folder, 'anchor.png'), png(400, 300, 'anchor'));
  await writeFile(join(folder, 'wave.png'), png(300, 400, 'wave'));
  await stage.game.hands({ action: 'ask/access', body: { space: 'applications', permissions: [{ path: 'a.b/', actions: ['tinycloud.kv/get'] }] }, agent: by, why: 'To look' });
  await stage.say(by, cards(folder));
  await stage.game.state();
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, access = createAccess(stage.home), browser = await webkit.launch(), faults = [];
  const serve = () => { handle = createHandler({ game: stage.game, port, access }); };
  serve();
  const ledger = openAccess(stage.home), token = secret();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); access.close(); ledger.close(); await stage.close(); });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: OWNER, generation: ledger.current().generation }, true));
  const device = async (kind) => {
    const context = await browser.newContext(kind);
    await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
    const page = await context.newPage();
    page.on('pageerror', (e) => faults.push(e.stack));
    const go = async (place) => {
      await page.goto(`${origin}/?at=${Math.random()}#governors/${place}`);
      await page.locator('article.decision .votes').first().waitFor();
      await page.waitForTimeout(500);
    };
    return { context, page, go, card: (title) => page.locator('article.decision', { has: page.getByRole('heading', { name: title, level: 2 }) }) };
  };
  const up = (card) => card.getByRole('button', { name: 'Good card', exact: true }), down = (card) => card.getByRole('button', { name: 'Not a good card' });
  const pressed = async (card) => [await up(card).getAttribute('aria-pressed'), await down(card).getAttribute('aria-pressed')].join();
  /** Everything that is drawn, with its place and words, but not the arrows. */
  const drawn = (page) => page.evaluate(() => JSON.stringify([...document.querySelectorAll('#council *, #dock *, #toasts *')].filter((e) => e.getClientRects().length && !e.closest('.votes, time')).map((e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return [e.tagName, ...[x, y, width, height].map(Math.round), e.childElementCount ? '' : e.textContent];
  })));
  const phone = await device(PHONE), wide = await device(WIDE);
  const asked = ['Which boats go first?', 'Which sign goes on top?', 'How should we open the harbor?', /TinyCloud/];
  await phone.go('decisions');
  for (const title of asked) {
    const card = phone.card(title);
    await up(card).scrollIntoViewIfNeeded();
    await phone.page.waitForTimeout(300);
    const near = await card.evaluate((el) => {
      const [first, last] = [...el.querySelectorAll('.vote')].map((v) => v.getBoundingClientRect());
      const others = [...el.querySelectorAll('.choice, .question-actions button, textarea, .slides, .decision-later button, .unfold')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect());
      return { size: [first.width, first.height, last.width, last.height], inside: last.right <= innerWidth, space: Math.min(...others.map((o) => Math.hypot(Math.max(o.left - last.right, first.left - o.right, 0), Math.max(o.top - first.bottom, first.top - o.bottom, 0)))) };
    });
    assert.deepEqual([near.size, near.inside], [[44, 44, 44, 44], true], String(title));
    assert.ok(near.space >= 10, `${title}: ${near.space} px to the next button`);
    const before = await drawn(phone.page);
    for (const [arrow, now] of [[down, 'false,true'], [down, 'false,false'], [up, 'true,false'], [down, 'false,true']]) {
      await arrow(card).tap();
      assert.equal(await pressed(card), now);
      await phone.page.waitForTimeout(250);
      assert.equal(await drawn(phone.page), before, `${title}: nothing else has changed`);
    }
    if (shots) await phone.page.screenshot({ path: join(shots, `kind-${asked.indexOf(title)}.png`) });
  }
  await until(async () => (await stage.game.state()).approvals[0].vote?.mark === -1);
  const state = await stage.game.state();
  assert.deepEqual([state.decisions.map((d) => [d.state, d.vote.mark, d.talk.length]), state.messages, await stage.said(by)], [Array(3).fill(['open', -1, 0]), [], []], 'nothing was answered, and nobody has heard of it');

  // Why, for whoever wants to say it.
  const boats = phone.card(asked[0]);
  await up(boats).tap();
  await boats.getByRole('button', { name: 'Why?' }).tap();
  await phone.page.getByRole('dialog').getByLabel('In your own words').fill('Short and clear');
  await phone.page.getByRole('dialog').getByRole('button', { name: 'Easy to decide' }).tap();
  await until(async () => (await stage.decisions()).some((d) => d.vote.words === 'Short and clear' && d.vote.why === 'easy'));
  await phone.page.waitForTimeout(400);
  assert.equal(await boats.getByRole('button', { name: 'Why?' }).isVisible(), false);

  // The same on the other device, and back.
  await wide.go('decisions');
  assert.equal(await pressed(wide.card(asked[0])), 'true,false');
  await down(wide.card(asked[0])).click();
  await phone.page.waitForFunction((title) => [...document.querySelectorAll('article.decision')].find((a) => a.textContent.includes(title)).querySelectorAll('.vote')[1].getAttribute('aria-pressed') === 'true', asked[0]);

  // Without a line it waits on the device, and goes out by itself. The page is closed meanwhile.
  await phone.context.route('**/api/card/vote', (r) => r.abort());
  await up(boats).tap();
  assert.equal(await pressed(boats), 'true,false', 'at once');
  await phone.page.waitForTimeout(300);
  await phone.context.unroute('**/api/card/vote');
  await phone.go('reports');
  await until(async () => (await stage.decisions()).find((d) => d.question === asked[0]).vote.mark === 1);

  // A report is not read by it, and has its arrows after "Done" too.
  const report = phone.card('The harbor is open');
  await up(report).tap();
  await until(async () => (await stage.game.state()).reports[0].vote?.mark === 1);
  if (shots) await phone.page.screenshot({ path: join(shots, 'report.png') });

  // Answered, and the app was restarted: History has it, and a vote still counts.
  const d = (await stage.decisions('open')).find((d) => d.question === asked[0]);
  await stage.answer({ id: d.id, option: '1' });
  await stage.stop();
  stage.open();
  serve();
  await phone.go('history/' + d.id);
  assert.equal(await pressed(phone.card(asked[0])), 'true,false');
  await down(phone.card(asked[0])).tap();
  await until(async () => (await stage.decisions()).find((o) => o.id === d.id).vote.mark === -1);
  if (shots) await phone.page.screenshot({ path: join(shots, 'answered-page.png') });
  assert.equal((await stage.decisions()).find((o) => o.id === d.id).answer.option, '1');

  // A request has no page of its own. Its arrows stand in its row, which is drawn anew by the vote and still offers "Why?".
  await stage.game.approvals.deny((await stage.game.state()).approvals[0].id);
  await phone.page.goto(`${origin}/?at=past#governors/history`);
  const row = phone.page.locator('.past-approval');
  await up(row).tap();
  await until(async () => (await stage.game.state()).approvals[0].vote.mark === 1);
  await phone.page.waitForTimeout(400);
  assert.equal(await pressed(row), 'true,false');
  assert.ok(await row.getByRole('button', { name: 'Why?' }).isVisible());
  assert.ok((await row.locator('.grow').boundingBox()).width > 200, 'its words keep their room');
  if (shots) await phone.page.screenshot({ path: join(shots, 'history.png') });
  assert.deepEqual(faults, []);
});
