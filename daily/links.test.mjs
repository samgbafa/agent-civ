// Every link of the page, tapped on a phone. Run it independently of the quick tests.
// CIV_PLAYWRIGHT names a folder from which playwright-core with its WebKit can be loaded. The app itself needs neither.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { openStage } from '../testing.mjs';
import { createHandler } from '../app.mjs';
import { demoState } from '../public/demo.js';
import { demoAdvisors } from '../public/demo-advisors.js';
import { generate } from '../public/world.js';
import { OURS } from './every-world.mjs';
import { BROWSERS, openMap } from './offline-stage.mjs';

const PLAYERS = `https://openkey.so/a/${'figure'.repeat(2)}#v=4&k=${'a_7-'.repeat(11)}&c=${'word'.repeat(3)}`;
const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, minute = 60_000;
const mark = (place) => `https://links.example/${place}?a=1&b=~2%20c#v=4&k=a_b-c__d`;
/** Many ways to write the same kind of thing. The names are what every one of them has to lead to. */
const ways = (p) => `A bare one:\n\n${mark(p + '-bare')}\n\nA [name for it](${mark(p + '-named')}), **${mark(p + '-bold')}**, (${mark(p + '-brackets')}).\n\n`
  + `- In a list: ${mark(p + '-list')}.\n  - Deeper: \`${mark(p + '-code')}\`\n\n| Where | Address |\n|---|---|\n| Table | ${mark(p + '-table')} |\n\n> Quoted: ${mark(p + '-quote')}\n\n\`\`\`\ncurl ${mark(p + '-block')}\n\`\`\`\n\n[No link](javascript:alert(1)) and [a file](/home/me/x.md)`;
const WAYS = ['bare', 'named', 'bold', 'brackets', 'list', 'code', 'table', 'quote', 'block'];

for (const name of BROWSERS) test(`${name}: chat and card links open on return with the offline worker`, { timeout: 90_000 }, async (t) => {
  const { stage, by, town, phone, faults } = await openMap(t, name), { open, context } = await phone();
  const destination = http.createServer((req, res) => res.end('There'));
  await new Promise((done) => destination.listen(0, '127.0.0.1', done));
  t.after(() => { destination.closeAllConnections(); destination.close(); });
  const base = `http://127.0.0.1:${destination.address().port}`, chat = base + '/chat?one=1&two=2#end', card = base + '/card?one=1&two=2#end';
  await stage.say(by, [`Look at ${chat}.`, `**Your decisions**
- **Which gate?** Choose which gate to paint.
  Link: [Open the page](${card})
  - North (suggested)
  - South`]);

  const first = await open();
  await first.ready();
  await first.close();
  for (let visit = 2; visit <= 3; visit++) {
    const page = await open('/#governors/' + town.id);
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/worker.js'));
    for (const [hash, selector, wanted] of [
      ['#governors/' + town.id, '#council', chat],
      ['#governors/decisions', 'article.decision', card],
    ]) {
      await page.goto(hash);
      const before = page.url();
      const [opened] = await Promise.all([
        context.waitForEvent('page', { timeout: 10_000 }),
        page.locator(`${selector} a[target][href="${wanted}"]`).first().tap(),
      ]);
      await opened.waitForURL(wanted);
      assert.equal(await opened.locator('body').innerText(), 'There');
      assert.equal(page.url(), before);
      await opened.close();
    }
    await page.close();
  }
  assert.deepEqual(faults, []);
});

test('every address opens with a tap on a phone, looks like a link, and the map stays where it was', { timeout: 280_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage();
  t.after(() => stage.close());
  const governor = await stage.town();
  await stage.say(governor, `The request is ready.\n\n${PLAYERS}\n\nIt asks for one signature.`);
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  handle = createHandler({ game: stage.game, port });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const browser = await webkit.launch();
  t.after(() => browser.close());
  // These routes describe a made-up world; the real worker is exercised above without routes.
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.route(/^https:\/\/(links\.example|openkey\.so)\//, (r) => r.fulfill({ contentType: 'text/html', body: 'There' }));
  const page = await context.newPage(), faults = [];
  page.on('pageerror', (e) => faults.push(e.stack));

  /** Taps every link that leaves the map, and compares where they lead with what has to be there. */
  async function tapAll(where, expected) {
    await page.locator(':is(#council, #panel) a[target]').first().waitFor({ state: 'attached', timeout: 15_000 }).catch(async () => { if (shots) await page.screenshot({ path: `${shots}/failed-${where}.png` }); assert.fail('no link in ' + where); });
    await page.evaluate(() => { for (const d of document.querySelectorAll('#council details, #panel details')) d.open = true; });
    for (const wanted of expected) await page.locator(`a[target][href="${wanted}"]:visible`).first().waitFor({ timeout: 8000 }).catch(() => assert.fail(`${where}: ${wanted} is no link`));
    if (shots) await page.screenshot({ path: `${shots}/${where}.png` });
    for (const wanted of expected) {
      const link = page.locator(`a[target][href="${wanted}"]:visible`).first();
      await link.scrollIntoViewIfNeeded();
      const at = await link.evaluate((el) => {
        const own = getComputedStyle(el), around = getComputedStyle(el.parentElement), box = el.getClientRects()[0];
        return { x: box.x + Math.min(box.width / 2, 30), y: box.y + box.height / 2, tall: box.height, own: own.color, around: around.color, line: own.textDecorationLine };
      });
      assert.notEqual(at.own, at.around, `${where}: ${wanted} has the colour of the text`);
      assert.equal(at.line, 'underline', where);
      assert.ok(at.tall >= 32, `${where}: ${wanted} is ${at.tall} high`);
      const before = [page.url(), await page.evaluate(() => [...document.querySelectorAll('.body, .scroll')].map((el) => el.scrollTop))];
      const [opened] = await Promise.all([context.waitForEvent('page', { timeout: 8000 }).catch(() => assert.fail(`${where}: a tap on ${wanted} opens nothing`)), page.touchscreen.tap(at.x, at.y)]);
      assert.equal(opened.url(), wanted, where);
      await opened.close();
      assert.deepEqual([page.url(), await page.evaluate(() => [...document.querySelectorAll('.body, .scroll')].map((el) => el.scrollTop))], before, `${where} moved after opening ${wanted}`);
    }
    assert.equal(await page.locator('a[target]:not([href^="http"])').count(), 0);
  }
  const go = async (hash) => { await page.goto('about:blank'); await page.goto(`http://127.0.0.1:${port}/${hash}`); };

  await t.test("the player's message, all the way from Paseo", async () => {
    const [town] = (await stage.game.state()).towns;
    await go('#governors/' + town.id);
    await tapAll('player', [PLAYERS]);
    const copied = await page.locator('#council a[target]').first().evaluate((el) => { getSelection().selectAllChildren(el); return String(getSelection()); });
    assert.equal(copied, PLAYERS, 'a shortened address is copied whole');
  });

  // Everything else comes from the demo world, with an address in every text.
  const world = generate(), now = Date.now(), state = { ...demoState(now, world), land: world.land, advisors: [] };
  const papers = demoAdvisors({ s: state, talks: new Map(), says() {}, fail() {}, call() {}, calm() {}, id: () => 'id' + Math.random() }, false);
  const [advisor] = state.advisors, visit = advisor.visits.find((v) => v.state === 'reported');
  const governorOf = (n) => state.towns[n].governor;
  Object.assign(governorOf(0), { report: ways('report'), reportAt: now - minute, status: 'idle', unread: 0 });
  state.towns[0].laws = ['Look at ' + mark('law')];
  const ask = state.decisions.find((d) => d.kind === 'question' && d.state === 'open');
  Object.assign(ask, { question: `Shall we use ${mark('question')}?`, context: ways('card'), after: 'Also ' + mark('after'), late: [{ text: 'Not ' + mark('late'), at: now }] });
  state.decisions = [ask];
  state.attention = [
    { id: 'maybe:1', type: 'maybe', townId: 'town-3', agentId: 'gov-3', key: 'k', title: 'Fernhollow may be asking you something', detail: `Did you see ${mark('guess')}?`, at: now },
    { id: 'n1', type: 'error', notice: true, title: 'Look at this', detail: 'It is at ' + mark('notice'), at: now },
  ];
  state.hands = [{ at: now, summary: 'A town moved', order: 'Do as in ' + mark('order') }];
  state.messages = [{ id: 'm1', path: 'send', to: 'gov-1', name: 'x', town: 'town-1', at: now, state: 'refused', reason: 'It was too late', body: { agentId: 'gov-1', prompt: ways('message') } }];
  state.feed = { state: 'ok', stray: [{ id: 's1', at: now, text: 'Look at ' + mark('stray'), why: 'It answers nothing' }] };
  Object.assign(advisor, { summary: 'Reads ' + mark('summary') });
  advisor.lessons[0].text = 'Know ' + mark('lesson');
  Object.assign(visit, { notChecked: 'Not ' + mark('unchecked'), summary: 'Short' });
  const find = state.finds[0];
  Object.assign(find, { purpose: 'As in ' + mark('purpose'), question: `What is ${mark('asked')}?` });
  const records = { ...papers.records(advisor.id), reports: [{ id: visit.id, text: ways('visit') }] };
  const said = (role, text, more) => ({ key: 'k' + Math.random(), role, text, ...more });
  const talks = {
    'gov-0': [said('user', 'You are the governor of Keystone\n\n' + mark('brief')), said('user', ways('you')), said('user', 'Look: ' + mark('letter'), { from: { town: 'town-2', name: 'Someone' } }),
      said('assistant', 'Reading ' + mark('note')), said('assistant', '[System Error] Look at ' + mark('stopped')), said('assistant', ways('conversation'))],
    [advisor.agent.id]: [said('assistant', `I send this.\n\n\`\`\`letter\nto: Keystone\n${ways('deed').replace(/```\n.*\n```\n/, '')}\n\`\`\``)],
  };
  await context.route('**/api/**', (r) => {
    const { pathname, searchParams } = new URL(r.request().url()), id = searchParams.get('id');
    const answer = { '/api/state': { ...state, now: Date.now() }, '/api/activity': talks[id] ?? [], '/api/notes': { text: ways('notes') }, '/api/advisor': records }[pathname];
    return answer ? r.fulfill({ headers: OURS, json: answer }) : r.fallback();
  });
  const all = (p, without = []) => WAYS.filter((w) => !without.includes(w)).map((w) => mark(`${p}-${w}`));

  const places = {
    conversation: ['#governors/town-0', [...all('conversation'), ...all('you'), ...['brief', 'letter', 'note', 'stopped'].map(mark)]],
    decision: ['#governors/decisions/' + ask.id, [...all('card'), ...['question', 'after', 'late'].map(mark)]],
    inbox: ['#governors/decisions', ['question', 'guess', 'stray'].map(mark)],
    messages: ['#governors/messages', [...all('message'), ...['notice', 'order'].map(mark)]],
    town: ['#governors/town-0/about', [mark('law')]],
    advisor: [`#governors/${advisor.id}/about`, ['summary', 'lesson'].map(mark)],
    'advisor talk': ['#governors/' + advisor.id, all('deed', ['block'])],
    visit: [`#governors/${advisor.id}/visit/${visit.id}`, [...all('visit'), mark('unchecked')]],
  };
  for (const [name, [hash, expected]] of Object.entries(places)) await t.test(name, async () => {
    await go(hash);
    await tapAll(name.replace(' ', '-'), expected);
  });
  const select = async (text) => {
    await go('#map');
    await page.locator('#labels button', { hasText: text }).first().dispatchEvent('click');
  };
  await t.test('panel of a town', async () => {
    await select('Keystone');
    await page.locator('#panel').getByRole('button', { name: 'Read all' }).tap();
    await tapAll('panel', [...all('report'), mark('law')]);
  });
  await t.test("a scout's notes", async () => {
    await select(find.name);
    await page.locator('#panel').getByRole('button', { name: 'Read all' }).tap();
    await tapAll('notes', [...all('notes'), mark('purpose'), mark('asked')]);
  });
  assert.deepEqual(faults, []);
});
