// The research view with a thumb: from the menu into a report, its parts and sources, a comment, the way to a neighbour and back.
// The report tries to be more than text. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { inlinePaseo, openStage, png } from '../testing.mjs';

inlinePaseo();
const { CIV_PLAYWRIGHT: tools } = process.env;
const EVIL = `<img src=x onerror="window.hit=1"><script>window.hit=1</script> [tap](javascript:window.hit=1) ![<b onclick=1>](https://example.org/track.png) ![x](data:text/html,<script>window.hit=1</script>)`;
const REPORT = `---
title: Boards <script>window.hit=1</script>
question: ${EVIL}
area: Talking
leads-to: <img src=x onerror=window.hit=1>, One rulebook
---
A board would help. ${EVIL} [1]

![A flow](flow.png)

## What we found ${EVIL}
| Approach | What it is good at, in a few words | What is known to be weak about it |
|---|---|---|
| Boards | Nobody is woken for what can wait [1] | Nobody may look, and then a hold is missed ${EVIL} |

${'A thread costs little to keep, and little to read. '.repeat(60)}

## What we suggest
${'Begin with the small one. '.repeat(20)}

## Sources
1. [The code](https://example.org/code)
`;

for (const [screen, view] of Object.entries({ phone: { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }, wide: { viewport: { width: 1512, height: 945 } } })) test('a report is read and commented, on a ' + screen + ' screen', { timeout: 90_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage();
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); await stage.close(); });
  const by = await stage.town(), [{ id: townId }] = (await stage.game.state()).towns, dir = join(stage.root, 'pictures', townId, 'research');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'flow.png'), png(400, 200));
  await writeFile(join(dir, 'boards.md'), REPORT);
  const { researchId } = await stage.game.hands({ action: 'research/add', body: { from: join(dir, 'boards.md') }, by });
  await stage.game.hands({ action: 'research/add', body: { title: 'One rulebook', area: 'Rules', state: 'idea' }, by });

  const page = await (await browser.newContext(view)).newPage(), faults = [], outside = [];
  page.on('pageerror', (e) => faults.push(e.stack));
  page.on('request', (r) => { if (!/^(?:http:\/\/127\.0\.0\.1:|data:image\/|blob:)/.test(r.url())) outside.push(r.url()); });
  const press = (l) => (screen === 'phone' ? l.tap() : l.click()), harmless = async () => assert.deepEqual(await page.evaluate(() => [window.hit, document.querySelectorAll('.screen script, .screen img[src="x"], .screen a[href^="javascript"], .screen [onerror], .screen [onclick]').length]), [undefined, 0]);
  await page.goto(`http://127.0.0.1:${port}/#governors`);
  await press(page.locator('.menu-button'));
  const entry = page.locator('.items a', { hasText: 'Research' });
  assert.equal(await entry.locator('.dot').count(), 1);
  await press(entry);
  const first = page.locator(`[data-k="node:${researchId}"]`);
  await first.waitFor();
  assert.equal(await page.locator('.finding').count(), 3, 'the report, its idea and the rulebook, which stands under its own subject');
  assert.equal(await page.locator('.eras').count(), screen === 'phone' ? 0 : 1);
  await harmless();
  await press(first);
  await page.locator('.main-point .shot img').waitFor();
  assert.match(await page.locator('.main-point').innerText(), /A board would help\. <img src=x onerror=/);
  await press(page.locator('.part-title').first());
  await press(page.locator('.folds-up .cite').first());
  assert.equal(await page.locator('.cited a').getAttribute('href'), 'https://example.org/code');
  await harmless();
  assert.equal(await page.evaluate(() => document.querySelector('.screen .body').scrollWidth - document.querySelector('.screen .body').clientWidth), 0, 'nothing is out of sight at the side');
  await press(page.getByRole('button', { name: 'Comment or ask' }));
  await page.locator('.finding-page textarea').fill('Begin with the small one.');
  await press(page.locator('.finding-page .send'));
  await page.locator('.finding-page .said.user', { hasText: 'Begin with the small one.' }).waitFor();
  await page.evaluate(() => dispatchEvent(new Event('pagehide'))); // it does not have to rest any longer
  for (let i = 0; i < 100 && !(await stage.said(by)).length; i++) await page.waitForTimeout(50);
  assert.match((await stage.said(by))[0], /^About the research "Boards/);
  await press(page.locator('.ties a', { hasText: 'One rulebook' }));
  await page.getByText('Nobody has looked into this yet.').waitFor();
  // One that nobody was asked about can be asked for right there.
  await page.locator('.heading .back').waitFor();
  await page.evaluate(() => { location.hash = '#governors/research/img-src-x-onerror-window-hit-1'; });
  await press(page.getByRole('link', { name: 'Ask to find this out' }));
  const box = page.locator('textarea[data-draft="research:new"]');
  assert.equal(await box.inputValue(), '<img src=x onerror=window.hit=1>');
  assert.match(await page.locator('.to-whom select').evaluate((el) => el.selectedOptions[0].textContent), /, Keystone$/);
  await box.fill('What does a board cost?');
  await press(page.locator('.screen > .desk .send'));
  await page.locator('.finding', { hasText: 'What does a board cost?' }).waitFor();
  for (let i = 0; i < 100 && (await stage.said(by)).length < 2; i++) await page.waitForTimeout(50);
  assert.match((await stage.said(by))[1], /^What does a board cost\?/);
  await harmless();

  // Give Boards fresh news so its first visit cannot do the reading for this one.
  const revised = 'The board needs 12 slots.';
  await writeFile(join(dir, 'boards.md'), REPORT.replace('A board would help.', revised));
  await stage.game.hands({ action: 'research/add', body: { from: join(dir, 'boards.md') }, by });
  const { news } = (await stage.game.state()).research.find((r) => r.id === researchId);
  await first.locator('.point', { hasText: revised }).waitFor();
  await first.locator('.dot').waitFor();
  await press(page.locator('.finding', { hasText: 'One rulebook' }));
  const [read] = await Promise.all([
    page.waitForResponse((response) => {
      if (!response.url().endsWith('/api/research/read')) return false;
      const { id, seen } = response.request().postDataJSON();
      return id === researchId && seen === news;
    }),
    press(page.locator('.ties a', { hasText: 'Boards' })),
  ]);
  assert.equal(read.status(), 200);
  await page.locator('.main-point figure').waitFor();
  await press(page.locator('.heading .back'));
  await first.waitFor();
  await page.waitForFunction((id) => !document.querySelector(`[data-k="node:${id}"] .dot`), researchId);
  assert.deepEqual([faults, outside], [[], []]);
});
