// Selects every kind of thing on the map and opens every page, in a world where all goes well and in one where everything
// needs something. An error in the page fails it: most of them are names that a change left behind.
// In Mist it also fails when something still has the colours or letters of the old look, see leftovers.mjs.
// CIV_PLAYWRIGHT: see links.test.mjs. CIV_LOOK: the look to open it in, as in public/look.js: mist, mist/dark. Without it, today's.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { openStage } from '../testing.mjs';
import { OURS, answersOf, pagesOf, thingsOf, worldOf } from './every-world.mjs';
import { leftovers } from './leftovers.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots, CIV_LOOK: chosen = 'today' } = process.env, [id, mode = 'light'] = chosen.split('/');
const SCREENS = { phone: { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true }, wide: { viewport: { width: 1512, height: 945 } } };

for (const [mood, busy] of [['well', false], ['in need', true]]) for (const [screen, view] of Object.entries(SCREENS)) test(`everything on the map and every page opens, ${mood}, on a ${screen} screen`, { timeout: 170_000 }, async (t) => {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  const stage = await openStage();
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); await stage.close(); });
  const context = await browser.newContext(view);
  await context.addInitScript((kept) => localStorage.setItem('look', kept), JSON.stringify({ id, mode }));
  const page = await context.newPage(), faults = [], bad = [];
  page.on('pageerror', (e) => faults.push(e.stack || String(e)));
  const world = worldOf(busy), { state } = world, answers = answersOf(world), advisor = state.advisors[0];
  advisor.wideReading = false;
  advisor.openedCredentials = ['/fixture/.ssh/advisor-key'];
  advisor.visits[0].openedCredentials = ['/fixture/.ssh/visit-key'];
  const switches = [], toolsChanged = [];
  const readyTool = { id: 'tool-1', name: 'recovery-patterns', why: 'Review whether somebody can recover from a mistake.', source: 'https://example.com/recovery', at: Date.now(), state: 'ready' };
  const failedTool = { ...readyTool, id: 'tool-2', name: 'keyboard-navigation', why: 'Check the order of controls when tabbing.', source: `https://example.com/${'designnotes'.repeat(12)}`, state: 'failed', trouble: 'the collector could not read the source' };
  const failedRenewal = { ...readyTool, id: 'tool-3', why: 'Compare the newer recovery examples.', state: 'failed', trouble: 'the collector stopped without a confirmed answer' };
  advisor.tools = [readyTool, failedTool, failedRenewal];
  await context.route('**/api/**', (r) => {
    if (r.request().method() === 'POST' && new URL(r.request().url()).pathname === '/api/advisor/reading') {
      const body = r.request().postDataJSON();
      switches.push(body);
      advisor.wideReading = body.on;
      return r.fulfill({ json: { ok: true, wideReading: body.on }, headers: OURS });
    }
    if (new URL(r.request().url()).pathname === '/api/advisor/tool') {
      if (r.request().method() === 'GET') return r.fulfill({ json: { text: 'Keep an Undo action within reach.' }, headers: OURS });
      const body = r.request().postDataJSON();
      toolsChanged.push(body);
      advisor.tools[0].state = body.undo ? 'ready' : 'removed';
      return r.fulfill({ json: { ok: true }, headers: OURS });
    }
    const answer = answers(r.request().url());
    return answer ? r.fulfill({ json: answer, headers: OURS }) : r.fallback();
  });
  /** Does one thing and reads what the page shows then. Every fault is told with what caused it. */
  async function look(name, act, given, box, enough) {
    await page.evaluate(act, given);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))); // not what stood there before
    const seen = () => page.evaluate(([box, enough]) => { const el = document.querySelector(box); return Boolean(el && !el.hidden && el.innerText.trim().length > 12 && el.querySelectorAll('button, a, textarea').length >= enough); }, [box, enough]);
    for (let i = 0; i < 60 && !faults.length && !(await seen()); i++) await page.waitForTimeout(50);
    if (!faults.length && !(await seen())) bad.push(name + ': nothing to see');
    await page.evaluate((box) => { for (const d of document.querySelectorAll(box + ' details')) d.open = true; }, box); // what is folded away draws, too
    await page.waitForTimeout(60);
    for (const fault of faults.splice(0)) bad.push(name + ': ' + fault);
    if (id === 'mist') for (const it of await leftovers(page)) bad.push(name + ': ' + it);
  }

  await page.goto(`http://127.0.0.1:${port}/#map`);
  await page.locator('#labels button').first().waitFor({ state: 'attached', timeout: 20_000 });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.look), id);
  const { towns } = state, things = thingsOf(state);
  const select = async (sel) => (await import('/hud/orders.js')).select(sel);
  for (const [name, sel] of Object.entries(things)) await look(name, select, sel, '#panel', 1);
  await look('settlers beside the place for a town', async (id) => { (await import('/hud/orders.js')).select({ type: 'unit', id }); (await import('/hud/orders.js')).aimAt(null); }, 'settler-1', '#panel', 3);
  if (shots) await page.screenshot({ path: `${shots}/every-${busy ? 'need' : 'well'}-${screen}.png` });
  for (let i = 0; i < await page.locator('#labels .looker').count(); i++) await look('visits ' + i, (i) => document.querySelectorAll('#labels .looker')[i].click(), i, '#panel', 1);
  await look('an advisor', select, { type: 'advisor', id: advisor.id }, '#council', 3);

  await look('the chancellor', select, { type: 'chancellor', id: 'chancellor' }, '#council', 3);
  if (busy) { // his agent never came, then it was archived
    const { governor } = state.chancellor, { id } = governor;
    for (const [name, change] of [['the chancellor who could not start', { id: null }], ['the chancellor who is gone', { id }]]) {
      Object.assign(governor, change, { status: 'gone' });
      await page.reload();
      await page.locator('#council').waitFor({ state: 'attached' });
      await look(name, () => { location.hash = 'governors/chancellor/about'; }, null, '#council', 3);
      await look(name + ', talking', () => { location.hash = 'governors/chancellor'; }, null, '#council', 3);
      await look(name + ', in the capital', async () => { location.hash = 'map'; await new Promise((done) => setTimeout(done, 100)); (await import('/hud/orders.js')).select({ type: 'town', id: 'chancellor' }); }, null, '#panel', 3);
    }
    Object.assign(governor, { id, status: 'waiting' });
    await page.reload();
    await page.locator('#council').waitFor({ state: 'attached' });
  }

  for (const where of pagesOf(state)) {
    await look('#governors/' + where, (where) => { location.hash = 'governors' + (where && '/' + where); }, where, '#council', 2);
    const at = await page.evaluate(() => location.hash);
    if (where && at !== '#governors/' + where) bad.push(`#governors/${where}: led to ${at}`);
  }
  await look('the advisor’s reading rule', (id) => { location.hash = 'governors/' + id + '/about'; }, advisor.id, '#council', 2);
  const reading = page.getByRole('switch', { name: 'Allow wider reading' });
  assert.equal(await reading.isChecked(), false);
  assert.match(await page.locator('#advisor-reading-help').innerText(), /public web pages.*Credential files stay off limits when a tool asks; reads that don't ask are not stopped/);
  assert.equal(await page.getByText('Opened a place where keys are kept: /fixture/.ssh/advisor-key', { exact: true }).count(), 1);
  for (const on of [true, false]) {
    const accepted = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/advisor/reading' && response.request().method() === 'POST');
    await reading.click();
    assert.equal((await accepted).status(), 200);
    await page.waitForFunction((on) => {
      const input = document.querySelector('[aria-describedby="advisor-reading-help"]');
      return input?.checked === on && input.getAttribute('aria-disabled') === 'false';
    }, on);
  }
  assert.deepEqual(switches, [true, false].map((on) => ({ advisorId: advisor.id, on })));
  if (shots) await page.screenshot({ path: `${shots}/advisor-reading-${busy ? 'need' : 'well'}-${screen}.png` });
  const tool = page.locator('.tool-row').filter({ hasText: readyTool.why });
  const recovery = 'In the advisor’s conversation, try another link or attach a file.';
  await page.getByText(`No tool was added. The source couldn’t be read. ${recovery}`, { exact: true }).waitFor();
  await page.getByText(`Renewal failed. The previous tool stays active. The collector stopped without a confirmed answer. ${recovery}`, { exact: true }).waitFor();
  if (screen === 'phone') {
    await page.setViewportSize({ width: 320, height: 693 });
    const wrapping = await page.locator('.tool-row .problem').evaluateAll((notes) => ({
      width: innerWidth,
      fits: notes.map((note) => {
        const row = note.closest('.tool-row'), range = document.createRange();
        range.selectNodeContents(note);
        return range.getClientRects().length > 1 && row.scrollWidth <= row.clientWidth + 1;
      }),
    }));
    assert.deepEqual(wrapping, { width: 320, fits: [true, true] });
    await page.setViewportSize(view.viewport);
  }
  if (await tool.locator('details[open]').count() === 0) await tool.locator('summary').click();
  assert.equal(await tool.locator('pre').innerText(), 'Keep an Undo action within reach.');
  await tool.getByRole('button', { name: 'Remove', exact: true }).click();
  await tool.getByText('Removed. New visits no longer get it.').waitFor();
  await tool.getByRole('button', { name: 'Undo', exact: true }).click();
  await tool.getByRole('button', { name: 'Remove', exact: true }).waitFor();
  assert.deepEqual(toolsChanged, [false, true].map((undo) => ({ advisorId: advisor.id, name: 'recovery-patterns', version: 'tool-1', undo })));
  await look('the visit’s reading record', (path) => { location.hash = 'governors/' + path; }, `${advisor.id}/visit/${advisor.visits[0].id}`, '#council', 2);
  assert.equal(await page.getByText('Opened a place where keys are kept: /fixture/.ssh/visit-key', { exact: true }).count(), 1);
  for (const id of [towns[0].id, 'chancellor', advisor.id]) {
    await look('choosing a model for ' + id, async (id) => { location.hash = 'governors/' + id; await new Promise((done) => setTimeout(done, 100)); document.querySelector('.model-chip').click(); }, id, '.model-sheet[open]', 1);
    await page.evaluate(() => document.querySelector('.model-sheet').close());
  }
  assert.deepEqual(bad, []);
});
