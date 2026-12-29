// "Save everything now" in a test world: every governor, the chancellor and an advisor with long conversations, reports, and pictures on
// cards and in chats. All of it is there without a connection, and none of it that must not be. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join as path } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { withFiles } from '../public/files.js';
import { longTalk, standInDaemon } from '../testing-daemon.mjs';
import { BROWSERS, openMap } from './offline-stage.mjs';

const TOWNS = ['Riverton', 'Hillgate', 'Marshfield', 'Oakhurst', 'Pinewood', 'Quarry', 'Redcliff', 'Saltmere', 'Thornby', 'Underhill', 'Westbrook'];
/** A picture that cannot be made much smaller, as a photo cannot. */
function photo(width, height, seed = 1) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0, at = 0; y < height; y++) { rows[at++] = 0; for (let x = 0; x < width * 3; x++) rows[at++] = (seed = (seed * 48271) % 2147483647) & 63; }
  const chunk = (kind, data) => { const body = Buffer.concat([Buffer.from(kind), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4); size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, sum]); };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
const PLACE = 'https://example.org/plan?for=quay';

for (const name of BROWSERS) test(`${name}: everything is saved, and is there without a connection`, { timeout: 200_000 }, async (t) => {
  const { stage, by, town, cut, phone, faults } = await openMap(t, name), { context, open } = await phone(), { game } = stage;
  const talk = longTalk(700), daemon = standInDaemon({ [by]: talk });
  t.after(() => daemon.stop());
  for (const it of TOWNS) await stage.town(it);
  await mkdir(path(stage.root, 'profiles/merrick'), { recursive: true });
  await writeFile(path(stage.root, 'profiles/merrick/profile.md'), '---\nname: Merrick\nspecialty: Direction\nsummary: Sorts it.\n---\nYou are Merrick.');
  await game.act('chancellor/create', { from: path(stage.root, 'profiles/merrick') });
  await game.act('advisor/create', { job: '---\nname: Quill\nspecialty: numbers\nwhen: After larger changes.\n---\nLook after the numbers.' });
  await game.settled();
  const { towns, chancellor, advisors } = await game.state(), agents = [...towns.map((it) => it.governor.id), chancellor.governor.id, advisors[0].agent.id];
  for (const [n, id] of agents.entries()) if (id !== by) await stage.say(id, Array.from({ length: 45 }, (_, m) => `Number ${m} of agent ${n}. ` + 'This is how it went, and why. '.repeat(40)));
  // Pictures: on a card that is open, beside a key, and in a chat.
  const shownIn = game.pictures.folder(town.id), secret = 'hunter' + '2299';
  await writeFile(path(shownIn, 'quay.png'), photo(1400, 700));
  await writeFile(path(shownIn, 'keys.png'), photo(300, 200, 5));
  const data = photo(2400, 1800, 9), file = 'f'.repeat(20);
  await game.act('upload/start', { id: file, name: 'harbour.png', size: data.length, type: 'image/png' });
  await game.uploads.take(file, 0, Readable.from([data]));
  const { path: at } = await game.act('upload/finish', { id: file, sum: crc32(data) });
  await stage.say(by, [...talk.entries.slice(-400).map((it) => it.item), { type: 'user_message', messageId: 'photo-1', text: withFiles('Look at the harbour', [{ path: at, type: 'image/png', size: data.length }]) }, `All is well.\n\n**Your decisions**\n- **Build the quay?** It is time.\n  Link: [The plan](${PLACE})\n  ![The quay](${path(shownIn, 'quay.png')})\n  - Yes (suggested)\n  - No\n- **Which keys?** They are new. DB_PASSWORD=${secret}\n  ![The keys](${path(shownIn, 'keys.png')})\n  - These\n  - Others`]);
  const reports = path(stage.root, 'pictures', town.id, 'research');
  await mkdir(reports, { recursive: true });
  await writeFile(path(reports, 'flow.png'), photo(500, 300, 3));
  await writeFile(path(reports, 'boards.md'), `---\ntitle: Agent boards\narea: Talking\nstate: researched\n---\n\nA board would help.\n\n![Flow](flow.png)\n\n## What there is\n\n${'Many of them exist. '.repeat(30)}`);
  const { researchId } = await game.hands({ action: 'research/add', body: { from: path(reports, 'boards.md') }, by });

  let page = await open();
  await page.locator('.side .rows a').first().waitFor();
  await page.getByRole('button', { name: 'Menu' }).tap();
  await page.getByRole('button', { name: 'Devices' }).tap();
  const from = Date.now();
  await page.getByRole('button', { name: 'Save everything now' }).tap();
  await page.getByText(/^Saving… \d+ of \d+/).waitFor();
  await page.locator('progress').waitFor();
  await page.getByText('That is everything.').waitFor({ timeout: 120_000 });
  const took = Date.now() - from, says = await page.locator('[aria-labelledby=offline-title] [role=status]').innerText();
  t.diagnostic(`${name}: ${took} ms. ${says}`);
  await page.shot('all-saved');
  assert.match(says, new RegExp(`${agents.length} chats, \\d+ reports and 4 pictures`)); // the quay twice, the flow and the harbour
  const kept = await page.evaluate(async () => {
    const { keptState, keptChat, chatIds, pageNames, keptPage, pictureList } = await import('/hud/offline.js');
    return { text: JSON.stringify([await keptState(), ...await Promise.all((await chatIds()).map((id) => keptChat(id))), ...await Promise.all((await pageNames()).map(keptPage))]), pictures: await pictureList(), names: await pageNames() };
  });
  assert.ok(!kept.text.includes(secret));
  assert.ok(kept.names.includes('research/' + researchId) && kept.names.includes('advisor/' + advisors[0].id) && kept.names.includes('chancellor/'));
  assert.ok(kept.pictures['file/' + file].size < data.length / 3, JSON.stringify(kept.pictures));
  await page.close();
  await cut();

  page = await open('/#governors/' + towns.find((it) => it.name === 'Thornby').id); // he never opened it
  await page.locator('.talk').getByText(/^Number 44 of agent/).waitFor();
  await page.goto('#governors/' + town.id);
  await page.getByRole('button', { name: 'Enlarge harbour.png' }).waitFor();
  const seen = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    for (let n = 0; n < 60 && !(await locator.evaluate((it) => it.complete && it.naturalWidth > 0)); n++) await page.waitForTimeout(100);
    return locator.evaluate((it) => [it.naturalWidth, it.src.startsWith('blob:')]);
  };
  assert.deepEqual(await seen(page.locator('button.thumb img')), [1600, true]);
  assert.ok(await page.locator('.talk').getByText('Looking at part 351').count() > 0, 'what was said long ago');
  await page.goto('#governors/decisions');
  const card = page.locator('article.decision', { hasText: 'Build the quay?' });
  assert.ok((await seen(card.locator('.shot-frame img')))[0] > 0); // from here, or from the browser's own store
  await card.getByRole('button', { name: 'Enlarge The quay' }).tap();
  for (let n = 0; n < 40 && (await seen(page.locator('.viewer .sheet > img')))[0] !== 1400; n++) await page.waitForTimeout(100);
  assert.equal((await seen(page.locator('.viewer .sheet > img')))[0], 1400, 'the large one');
  await page.keyboard.press('Escape');
  // The link of the card: there to read and to copy, and a tap says why it leads nowhere.
  const link = card.locator('.card-link');
  assert.deepEqual([await link.getAttribute('href'), await link.innerText()], [PLACE, 'The plan\nexample.org']);
  await link.tap();
  await page.getByText('That page needs a connection, and there is none right now').waitFor();
  assert.equal(context.pages().filter((it) => /example/.test(it.url())).length, 0);
  await card.getByTitle('Copy the link to example.org').tap();
  await page.getByText('The link is copied').waitFor();
  await page.shot('card-link');
  await page.goto('#governors/research/' + researchId);
  await page.getByText('A board would help.').waitFor();
  assert.equal((await seen(page.locator('.main-point .shot img')))[0], 500);
  assert.deepEqual(faults, []);
});
