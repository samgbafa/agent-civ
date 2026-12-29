// The device goes to sleep, work grows old, or another tab signs out while storage is clearing. Only made-up text and pictures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { png } from '../testing.mjs';
import { BROWSERS, openMap } from './offline-stage.mjs';

const DAY = 86_400_000, ROW = '.side .rows a[data-k]';
const WORDS = ['Which gate?', 'Which wall?', 'Which roof?'];
const ASK = '**Your decisions**\n' + WORDS.map((words) => `- **${words}** It is time.\n  - Blue (suggested)\n  - Green`).join('\n');

for (const name of BROWSERS) test(`${name}: a map that went to sleep online cannot be read after four days offline`, { timeout: 65_000 }, async (t) => {
  const { cut, phone, faults } = await openMap(t, name), page = await (await phone()).open();
  await page.ready();
  await page.locator(ROW).first().waitFor();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await cut();
  await page.evaluate((elapsed) => {
    const now = Date.now;
    Date.now = () => now() + elapsed;
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, 4 * DAY);
  await page.locator('.side .trouble').getByText('No connection, and nothing is kept on this device', { exact: true }).waitFor({ timeout: 20_000 });
  assert.equal(await page.locator(ROW).count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('offline')), null);
  assert.deepEqual(faults, []);
});

for (const name of BROWSERS) test(`${name}: only the recent choice to put a card aside can go out`, { timeout: 70_000 }, async (t) => {
  const { stage, by, cut, join, phone, asked } = await openMap(t, name), { open } = await phone();
  await stage.say(by, ASK);
  let page = await open('/#governors/decisions');
  await page.ready();
  await page.close();
  await cut();
  page = await open('/#governors/decisions');
  await page.getByRole('heading', { name: WORDS[0] }).waitFor();
  const ids = await page.evaluate(async ([questions, ages]) => {
    const { game } = await import('/hud/game.js'), { outbox } = await import('/hud/link.js');
    return questions.map((question, n) => {
      const { id, terms, agentId, townId } = game.state.decisions.find((d) => d.question === question);
      const created = outbox.write('decision/dismiss', { id, shown: terms }, { to: agentId, town: townId, question });
      const key = 'answer:' + created.id;
      localStorage.setItem(key, JSON.stringify({ ...created, at: Date.now() - ages[n] }));
      return id;
    });
  }, [WORDS, [2 * DAY, 4 * DAY, 10 * 3_600_000]]);
  await page.close();
  const from = asked.length;
  await join();
  page = await open('/#governors/decisions');
  const states = async () => {
    const list = await stage.decisions();
    return ids.map((id) => list.find((it) => it.id === id)?.state);
  };
  for (let n = 0; n < 60 && (await states())[2] !== 'withdrawn'; n++) await page.waitForTimeout(200);
  assert.deepEqual(await states(), ['open', 'open', 'withdrawn']);
  assert.equal(asked.slice(from).filter(({ url, method }) => url === '/api/decision/dismiss' && method === 'POST').length, 1);
  const old = await page.evaluate(async () => (await import('/hud/link.js')).outbox.all().map(({ state, reason }) => [state, reason]));
  assert.equal(old.filter(([state, reason]) => state === 'old' && /more than a day/.test(reason)).length, 2);
});

for (const name of BROWSERS) test(`${name}: sign-out wins over a pending admission and retires picture URLs`, { timeout: 60_000 }, async (t) => {
  const { origin, front, phone } = await openMap(t, name), { context } = await phone();
  // Run the real copy modules without a map or status polling in the fixture.
  front((req, res) => req.url === '/offline-fixture' && Boolean(res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Offline fixture</title>')));
  const page = await context.newPage();
  await page.goto(origin + '/offline-fixture');
  const got = await page.evaluate(async (png) => {
    const c = await import('/copy.js'), o = await import('/hud/offline.js'), bytes = Uint8Array.from(png);
    async function picture(mark) {
      if (!await c.admit({ mark, app: 'fixture' }, c.lastGone())) throw Error('Could not admit fixture owner');
      await o.cleanAgain();
      await o.keepPicture('file/fixture', bytes, 'image/png', mark);
      const url = await o.keptPicture('/api/picture?id=fixture');
      if (!url || !await opens(url)) throw Error('The saved picture did not open');
      return url;
    }
    async function opens(url) {
      const image = new Image();
      image.src = url;
      return image.decode().then(() => true, () => false);
    }
    const old = await picture('owner-one'), next = await picture('owner-two');
    const afterRotation = await opens(old);
    await c.forget();
    const afterSignOut = await opens(next);

    let race;
    const pending = [], original = indexedDB.deleteDatabase;
    indexedDB.deleteDatabase = () => { const request = {}; pending.push(request); return request; };
    try {
      const admitting = c.admit({ mark: 'owner-three', app: 'fixture' }, c.lastGone());
      const signedOut = c.forget();
      pending[1].onsuccess();
      await signedOut;
      pending[0].onsuccess();
      race = { admitted: await admitting, ticket: Boolean(c.ticket()), owner: c.whose() };
    } finally { indexedDB.deleteDatabase = original; }
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'offline-gone') throw new DOMException('No room', 'QuotaExceededError');
      return write.call(this, key, value);
    };
    try {
      const sessionWorks = await c.admit({ mark: 'owner-four', app: 'fixture' }, c.lastGone());
      return { afterRotation, afterSignOut, race, withoutStorage: [sessionWorks, Boolean(c.ticket())] };
    } finally { Storage.prototype.setItem = write; }
  }, [...png(12, 9)]);
  assert.deepEqual(got, { afterRotation: false, afterSignOut: false, race: { admitted: false, ticket: false, owner: null }, withoutStorage: [true, false] });
});
