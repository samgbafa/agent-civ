// A slow line, as on a plane: long delays and few bytes. What the player wrote goes first, then the cards come, then the rest. Pictures wait for
// a tap, nothing is asked for without need, and all of it goes by itself again on a good line. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join as path } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { png } from '../testing.mjs';
import { BROWSERS, openMap } from './offline-stage.mjs';

const DELAY = 1700, RATE = 12; // ms, and bytes in each of them
/** Lets an answer through as slowly as such a line does. */
function slowly(res, delay = DELAY) {
  const { write, end } = res;
  let turn = sleep(delay);
  const pass = (data) => { for (let at = 0; at < data.length; at += 1200) turn = turn.then(async () => { await sleep(1200 / RATE); if (!res.destroyed) write.call(res, data.subarray(at, at + 1200)); }); };
  res.write = (data, ...more) => { pass(Buffer.from(data)); more.findLast((it) => typeof it === 'function')?.(); return true; };
  res.end = (data, ...more) => { if (data && typeof data !== 'function') pass(Buffer.from(data)); turn = turn.then(() => end.call(res)); more.findLast((it) => typeof it === 'function')?.(); return res; };
}
const ask = (question, more = '') => `**Your decisions**\n- **${question}** It is time.${more}\n  - Blue (suggested)\n  - Green`;

for (const name of BROWSERS) test(`${name}: on a slow line his words go first, then come the cards, then the rest`, { timeout: 170_000 }, async (t) => {
  const { stage, by, second, town, other, front, cut, join, asked, phone, faults } = await openMap(t, name), { open } = await phone();
  await stage.say(by, ask('Which gate?'));
  await stage.say(second, 'All is well. '.repeat(400));
  let page = await open('/#governors/decisions');
  await page.getByRole('heading', { name: 'Which gate?' }).waitFor();
  await page.ready();
  await page.close();
  await cut();
  page = await open('/#governors/decisions');
  await page.locator('.heading .trouble').waitFor();
  await page.locator('article.decision .choice', { hasText: 'Green' }).tap();
  await page.locator('article.decision').waitFor({ state: 'detached', timeout: 15_000 });
  await page.goto('#governors/' + town.id);
  await page.locator(`[data-draft="order:${town.id}"]`).fill('Please rest a day');
  await page.getByRole('button', { name: 'Send' }).tap();
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith('message:') && JSON.parse(localStorage.getItem(key)).state === 'waiting'));
  await page.evaluate(() => localStorage.setItem('thin-line', Date.now())); // as this line was the last time
  await page.close();

  // Meanwhile there is a new card with a picture, and much else.
  const quay = path(stage.game.pictures.folder(other.id), 'quay.png');
  await writeFile(quay, png(900, 400));
  await stage.say(second, ask('Build the quay?', `\n  ![The quay](${quay})`));
  front((req, res) => { slowly(res); return false; });
  await join();
  const from = asked.length, began = Date.now();
  page = await open('/#governors/decisions');
  await page.getByRole('heading', { name: 'Build the quay?' }).waitFor({ timeout: 40_000 });
  t.diagnostic(`${name}: the new card after ${Date.now() - began} ms`);
  for (let n = 0; n < 150 && asked.slice(from).filter(({ url }) => url.startsWith('/api/state')).length < 3; n++) await page.waitForTimeout(100);
  const api = () => asked.slice(from).filter(({ url }) => url.startsWith('/api/') && !/news|compute|drafts/.test(url)).map(({ method, url }) => method + ' ' + url.replace(/since=[^&]+/, 'since').replace(/cards=[a-z0-9.-]+$/, 'cards').replace(/id=[^&]+/, 'id'));
  const [brief, one, two, cards, rest, ...more] = api();
  assert.deepEqual([brief, ...[one, two].sort()], ['GET /api/state?brief', 'POST /api/decision/answer', 'POST /api/send']);
  assert.match(cards, /^GET \/api\/state\?packed&.*only=cards$/);
  assert.match(rest, /^GET \/api\/state\?packed&since.*&cards$/);
  assert.deepEqual(more.filter((it) => /shown|activity|picture|research|advisor/.test(it)), [], 'nothing that he did not ask for');
  await stage.game.settled();
  const said = await stage.said(by);
  assert.deepEqual([said.filter((it) => it.includes('Please rest a day')).length, said.filter((it) => it.split('[Map]')[0].includes('Which gate?')).length], [1, 1]);

  // The picture waits for a tap, and only the small one comes.
  const frame = page.locator('article.decision .shot-frame');
  await frame.getByRole('button', { name: 'Show the picture' }).waitFor();
  await page.shot('thin');
  await frame.getByRole('button', { name: 'Show the picture' }).tap();
  await page.waitForFunction(() => document.querySelector('.shot-frame img')?.naturalWidth > 0, null, { timeout: 30_000 });
  assert.deepEqual(api().filter((it) => /shown/.test(it)), ['GET /api/shown?small&id']);
  // While nothing happens, nothing is asked for.
  const quiet = api().length;
  await page.waitForTimeout(12_000);
  assert.ok(api().length - quiet <= 2, api().slice(quiet).join('\n'));

  // On a good line it is as always, and nobody has to say so.
  front(null);
  for (let n = 0; n < 3; n++) {
    const [response] = await Promise.all([
      page.waitForResponse((it) => it.url().includes('/api/state?packed')),
      page.evaluate(() => window.dispatchEvent(new Event('online'))),
    ]);
    await response.finished();
  }
  await page.waitForFunction(() => localStorage.getItem('thin-line') === null, null, { timeout: 60_000 });
  await page.ready();
  assert.deepEqual(faults, []);
});

for (const name of BROWSERS) test(`${name}: a line that is slow for the first time is noticed, and all of it arrives`, { timeout: 120_000 }, async (t) => {
  const { stage, by, town, front, phone, asked, faults } = await openMap(t, name), { open } = await phone();
  await stage.say(by, 'All is well.');
  const page = await open('/#governors/' + town.id);
  await page.ready();
  front((req, res) => {
    if (req.url.startsWith('/api/state?packed')) slowly(res, 4300);
    else if (req.url.startsWith('/api/activity?')) slowly(res);
    return false;
  });
  await stage.say(by, 'The gate is painted.');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => localStorage.getItem('thin-line') > 0, null, { timeout: 40_000 });
  await page.locator('.talk').getByText('The gate is painted.').first().waitFor({ timeout: 40_000 });
  const from = asked.length;
  await page.waitForTimeout(10_000);
  const background = asked.slice(from).map(({ url }) => url).filter((url) => /^\/api\/(?:state|activity|shown|picture|research|advisor)\b/.test(url));
  assert.ok(background.length <= 2 && background.every((url) => /^\/api\/(?:state|activity)\b/.test(url)), background.join('\n'));
  assert.deepEqual(faults, []);
});
