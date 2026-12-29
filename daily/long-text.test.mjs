// A long link or a word that never ends, in every box that the player writes in and in every text that somebody else wrote: nothing
// is wider than a phone, and every button stands on it entirely. CIV_PLAYWRIGHT: see links.test.mjs. CIV_SHOTS: a folder for pictures
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHandler } from '../app.mjs';
import { inlinePaseo, openStage, png } from '../testing.mjs';
import { demoAdvisors } from '../public/demo-advisors.js';
import { demoTalk } from '../public/demo-city.js';
import { demoHeld } from '../public/demo-held.js';
import { demoState } from '../public/demo.js';
import { withFiles } from '../public/files.js';
import { generate } from '../public/world.js';
import { OURS } from './every-world.mjs';

inlinePaseo();

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, MINUTE = 60_000;
const LINK = 'https://social.example.test/reader/status/1000000000000000001?s=1', WORD = 'Unbreakable'.repeat(28).slice(0, 300);
const TYPED = [`Check this out ${LINK}\n\n`, WORD], SAID = `${LINK} ${WORD}`;
const PHONES = { 402: { height: 874, keyboard: 344 }, 375: { height: 667, keyboard: 260 } };
/** Every way in which a text can be written that is drawn differently. */
const WAYS = `${SAID}\n\n## ${SAID}\n\n**${WORD}** and _${WORD}_ and \`${WORD}\` and [${WORD}](${LINK})\n\n**${WORD}**\n\n- ${SAID}\n  1. ${WORD}\n\n- [ ] ${WORD}\n\n> ${SAID}\n\n| ${WORD} | Two |\n|---|---|\n| ${SAID} | \`${WORD}\` |\n\nCopy: ${WORD.slice(0, 190)}\n\n\`\`\`\n${SAID}\n\`\`\`\n\n[^1]: ${WORD}`;
const FILES = withFiles(SAID, [`${WORD.slice(0, 116)}.pdf`, `${WORD.slice(0, 116)}.png`].map((name, n) => ({ path: `/up/${String(n).repeat(20)}/${name}`, type: 'application/pdf', size: 1234 })));

// ---- A world in which everybody writes long words

const TEXTS = new Set(['title', 'detail', 'question', 'context', 'after', 'label', 'text', 'summary', 'purpose', 'gist', 'why', 'reason', 'what', 'asks', 'charter', 'specialty', 'when', 'notChecked', 'report', 'note', 'case', 'area', 'usedIn', 'where', 'description', 'topic', 'fallback', 'consequence', 'provider', 'order']);
/** Adds a long word to every text in it, and leaves names and IDs alone. */
function lengthen(it) {
  if (Array.isArray(it)) return it.map((x) => (typeof x === 'string' ? x : lengthen(x)));
  if (!it || typeof it !== 'object') return it;
  return Object.fromEntries(Object.entries(it).map(([key, x]) => [key, typeof x === 'string' && x && TEXTS.has(key) ? `${x} ${SAID}` : lengthen(x)]));
}

function worldOf() {
  const world = generate(), now = Date.now(), state = { ...demoState(now, world), demo: undefined, land: world.land, advisors: [] };
  const papers = demoAdvisors({ s: state, talks: new Map(), says() {}, fail() {}, call() {}, calm() {}, id: (kind) => kind + '-' + Math.random().toString(36).slice(2) }, false);
  const [town] = state.towns, by = { agentId: town.governor.id, townId: town.id, unitId: null }, [advisor] = state.advisors;
  const picture = { src: 'a.png', alt: WORD, id: 'a'.repeat(20), width: 300, height: 400 }, gone = { src: 'b.png', alt: WORD, id: null, why: 'it is not there' };
  const base = { ...state.decisions.find((d) => d.kind === 'question' && d.state === 'open'), ...by, context: WAYS, after: WAYS, late: [{ text: SAID, at: now }], versions: [], talk: [], pictures: [picture, gone] };
  const options = [{ id: '1', label: `${WORD.slice(0, 40)} – ${WORD}`, suggested: true }, { id: '2', label: SAID, picture: 'a.png' }, { id: '3', label: WORD, picture: 'b.png' }];
  state.decisions = state.decisions.filter((d) => d.id === 'ask-plan' || d.kind === 'permission' || d.state !== 'open');
  state.decisions.unshift(
    { ...base, id: 'ask-long', question: SAID, topic: WORD, fallback: SAID, deadline: { at: now + 90 * MINUTE, consequence: SAID }, background: { id: null, title: SAID }, options, changedAt: now, edition: 1,
      versions: [{ edition: 0, at: now - MINUTE, question: WORD, context: WAYS, options: options.slice(1), after: null, pictures: [] }],
      talk: [{ id: 't1', mine: true, text: FILES, at: now, state: 'delivered' }, { id: 't2', mine: false, text: WAYS, at: now }, { id: 't3', mine: true, text: SAID, at: now, state: 'refused', reason: SAID }] },
    { ...base, id: 'ask-group', question: 'Several', context: `![${WORD}](a.png)`, after: null, options: [], pictures: [picture], gallery: [{ src: 'a.png', alt: WORD }], questions: [{ title: SAID, options: options.slice(0, 2), about: 'a.png' }, { title: WORD, options: [], multi: false }] },
    { ...base, id: 'ask-questions', question: 'Without a picture', context: 'Two things.', after: null, options: [], pictures: [], questions: [{ title: WORD, options, multi: true }, { title: SAID, options: [] }] },
    { ...base, id: 'ask-old', state: 'answered', question: SAID, options, closedAt: now, answer: { option: '2', text: FILES, via: 'map', at: now, changed: false, messageId: null, delivery: 'delivered' } });
  state.grouped = true;
  const part = (key) => ({ key, text: `${WAYS}\n\n**Details**\n\n${WAYS}` });
  state.reports = [{ id: 'report-1', kind: 'report', state: 'new', news: now, ...by, from: town.governor.name, former: null, to: { type: 'town', id: town.id }, title: SAID, parts: [part('why'), part('found')], before: [{ key: 'why', text: 'Before' }], source: 'r1', at: now, changedAt: now, edition: 1, doneAt: null, talk: [{ id: 't4', mine: false, text: WAYS, at: now }], asks: [{ id: 'ask-long', question: SAID }], pictures: [picture] }];
  town.formerGovernors = [{ ...town.governor, id: 'gov-before', name: WORD.slice(0, 24) }];
  town.laws = [SAID, WORD];
  Object.assign(town, { name: WORD.slice(0, 32), regions: [state.regions[0].id] });
  Object.assign(town.governor, { name: WORD.slice(0, 24), report: WAYS, reportAt: now });
  town.workers[0].status = 'waiting';
  town.workers[0].permissions = [{ id: 'p9', tool: 'Bash', description: SAID }];
  Object.assign(state.finds[0], { name: WORD.slice(0, 48) });
  const secret = state.approvals.find((r) => r.kind === 'secret');
  Object.assign(secret, { name: WORD.slice(0, 64).toUpperCase(), scope: WORD.slice(0, 48).toLowerCase(), found: { is: null, folders: [] } });
  state.approvals.push({ ...secret, id: 'secret-absent', name: 'ANOTHER_KEY', found: { is: 'absent', folders: [] } });
  state.messages = [{ id: 'm1', path: 'send', to: by.agentId, name: WORD.slice(0, 24), town: town.id, at: now, state: 'refused', reason: SAID, body: { agentId: by.agentId, prompt: FILES } }];
  state.attention.push({ id: 'maybe:long', type: 'maybe', townId: town.id, agentId: by.agentId, key: 'k', title: SAID, detail: SAID, at: now }, { id: 'n1', type: 'error', notice: true, title: SAID, detail: SAID, at: now });
  state.hands = [{ at: now, summary: SAID, order: SAID }];
  state.feed = { state: 'ok', stray: [{ id: 's1', at: now, text: SAID, why: SAID }] };
  Object.assign(state.cities[0], { name: WORD.slice(0, 48) });
  Object.assign(advisor, { name: WORD.slice(0, 24), trouble: SAID, accessWarning: SAID });
  for (const v of advisor.visits) Object.assign(v, { ran: [WORD], refused: [SAID], outside: [WORD] });
  const records = { ...papers.records(advisor.id), job: `---\nspecialty: ${WORD}\n---\n${WAYS}\n`, skills: [{ name: WORD, path: '/' + WORD }] };
  records.reports = advisor.visits.map((v) => ({ id: v.id, text: WAYS }));
  const { decisions, reports, messages, approvals, ...others } = state;
  const long = { ...lengthen(others), decisions, reports, messages, approvals: approvals.map((r) => ({ ...r, why: SAID })) };
  const scout = long.units.find((u) => u.id === 'scout-1');
  scout.study.done = false;
  scout.agent.status = 'idle';
  const talk = [{ role: 'user', text: FILES }, { role: 'user', text: WAYS, from: { town: 'town-2', name: WORD.slice(0, 24) } }, { role: 'assistant', text: WAYS }, { role: 'assistant', text: `[System Error] ${SAID}` }, { role: 'user', text: SAID }, { role: 'assistant', text: SAID }]
    .map((m, n) => ({ key: 'k' + n, at: now - (9 - n) * MINUTE, ...m }));
  const held = demoHeld(now).slice(0, 1).map((it) => ({ ...it, heldAt: now, text: WAYS, reason: SAID }));
  return { state: long, records, talk, held, towns: state.towns };
}

// ---- What the page is asked

/** Everything on the page that is cut off, sticks out or can be pushed sideways. It runs in the page. */
function wide(W) {
  const MAY = '.slides, .strip ul, .prose .table, .code-block pre, .viewer .stage'; // made to be moved sideways
  const out = new Set(), nameOf = (el) => { const one = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].map((c) => '.' + c).join(''); return [el.parentElement?.parentElement, el.parentElement, el].filter(Boolean).map(one).join(' > '); };
  const styles = new Map(), styleOf = (el) => styles.get(el) ?? styles.set(el, getComputedStyle(el)).get(el);
  const on = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('#labels, #map, #corner, .sr, .offstage, option') && !styleOf(el).clipPath.startsWith('inset');
  function look(el, box, kind) {
    let { left, right } = box, block = kind !== 'text';
    for (let a = kind === 'text' ? el : el.parentElement; a && a !== document.body; a = a.parentElement) {
      const style = styleOf(a), at = a.getBoundingClientRect();
      const beyond = right > at.right + 1.5 || left < at.left - 1.5;
      if (a.matches(MAY)) ({ left, right } = at);
      else if (style.overflowX !== 'visible' && beyond) {
        if ((kind !== 'text' && !el.matches('svg')) || style.textOverflow !== 'ellipsis') return out.add(`${kind} cut off by ${nameOf(a)}, ${[left, right].map(Math.round)} in ${[at.left, at.right].map(Math.round)}: ${nameOf(el)}`);
        ({ left, right } = at);
      } else if (!block && beyond && !style.display.startsWith('inline')) return out.add(`text sticks out by ${Math.round(Math.max(right - at.right, at.left - left))}: ${nameOf(el)}`);
      if (!style.display.startsWith('inline')) block = true;
    }
    if (left < -1 || right > W + 1) out.add(`${kind} beyond the screen (${Math.round(left)} to ${Math.round(right)}): ${nameOf(el)}`);
  }
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('svg') !== (el.matches('svg') ? el : null) || !on(el)) continue;
    const { backgroundColor, backgroundImage, borderRightWidth, borderRightColor } = styleOf(el), drawn = backgroundImage !== 'none' || ![backgroundColor, parseFloat(borderRightWidth) ? borderRightColor : 'transparent'].every((c) => c === 'transparent' || c.endsWith(', 0)'));
    // A transparent hit target can extend past its slot, but no button can extend past the screen.
    if (el.matches('button, input, textarea, select, summary') && !el.closest(MAY)) {
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.right > W + 1) out.add(`button or field beyond the screen: ${nameOf(el)}`);
    }
    if (el.matches('svg, img, input, textarea, select, .field-of') || (drawn && el.matches('button, a, summary, .btn'))) look(el, el.getBoundingClientRect(), 'control');
    if (el.matches('svg, textarea, script, style')) continue;
    if (!el.matches(MAY) && !el.matches('input') && ['auto', 'scroll'].includes(styleOf(el).overflowX) && el.scrollWidth > el.clientWidth + 1) out.add(`moves sideways by ${el.scrollWidth - el.clientWidth}: ${nameOf(el)}`);
    for (const node of el.childNodes) if (node.nodeType === 3 && node.data.trim()) {
      const range = document.createRange();
      // Pre-wrapped spaces may hang beyond each line. Measure the words, not those invisible spaces.
      const boxes = [];
      for (const word of node.data.matchAll(/\S+/g)) {
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        boxes.push(...[...range.getClientRects()].filter((r) => r.width > 0));
      }
      if (boxes.length) look(el, { left: Math.min(...boxes.map((r) => r.left)), right: Math.max(...boxes.map((r) => r.right)) }, 'text');
    }
  }
  return [...out];
}
/** Whether a finger can hit all of the buttons that send what stands in the box. */
const reached = (selector) => [...document.querySelectorAll(selector)].filter((b) => b.checkVisibility({ visibilityProperty: true })).flatMap((b) => {
  const { left, right, top, bottom, width } = b.getBoundingClientRect(), hits = [[left + 5, top + 5], [right - 5, bottom - 5]].every(([x, y]) => b.contains(document.elementFromPoint(x, y)));
  return width > 20 && bottom <= visualViewport.height && hits ? [] : [`${b.className} is not in sight: ${[left, right, top, bottom].map(Math.round)}`];
});

async function open(t, width) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core'), stage = await openStage(), { height, keyboard } = PHONES[width];
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), browser = await webkit.launch();
  handle = createHandler({ game: stage.game, port });
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); await stage.close(); });
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }), page = await context.newPage(), faults = [], bad = [];
  await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (r) => r.abort());
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => faults.push(e.stack || String(e)));
  const world = worldOf(), { state, records, talk, held } = world;
  state.held = true;
  await context.route('**/api/**', (r) => {
    const { pathname } = new URL(r.request().url()), [first] = held;
    if (pathname === '/api/shown') return r.fulfill({ contentType: 'image/png', body: png(300, 400) });
    if (pathname.startsWith('/api/upload') || pathname === '/api/card/vote') return r.abort(); // it waits, and is shown meanwhile
    const answer = { '/api/state': { ...state, now: Date.now() }, '/api/activity': talk, '/api/notes': { text: WAYS }, '/api/advisor': records, '/api/research': { text: `${WAYS}\n\n## ${WORD}\n\n${WAYS}[1]\n\n## Sources\n\n1. [${WORD}](${LINK})`, pictures: [] },
      '/api/held/list': { state: 'ok', items: held.map(({ id, hold, kind, heldAt }) => ({ id, hold, kind, heldAt })), odd: 0, to: { id: 'gov-0', name: WORD.slice(0, 24), town: 'town-0' } }, '/api/held/show': { state: 'ok', ...first, sha256: 'a'.repeat(64), codes: 3, why: null },
      '/api/cities/read': { ...demoTalk(world.towns, Date.now()), messages: demoTalk(world.towns, Date.now()).messages.map((m) => ({ ...m, text: `${m.text}\n${SAID}` })) }, '/api/cities/seen': {} }[pathname];
    return answer ? r.fulfill({ headers: OURS, json: answer }) : r.fallback();
  });
  await page.goto(`http://127.0.0.1:${port}/#governors`);
  await page.locator('#council .rows a').first().waitFor().catch(() => assert.fail(faults.join('\n') || 'the page did not open'));
  const still = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  /** The keyboard of a phone lies over the page, which only hears that less of it can be seen. */
  const cover = async (tall) => {
    await page.evaluate((tall) => { window.covered = tall; visualViewport.dispatchEvent(new Event('resize')); }, tall);
    await page.waitForTimeout(80);
  };
  await page.evaluate(() => Object.defineProperty(visualViewport, 'height', { get: () => innerHeight - (window.covered ?? 0) }));
  let last = '';
  const f = { state, page, bad, faults, still,
    async check(where) {
      await still();
      for (const fault of [...new Set(await page.evaluate(wide, width))]) bad.push(`${where}: ${fault}`);
      if (shots && where !== last) await page.screenshot({ path: join(shots, `${width}-${(last = where).replace(/\W+/g, '-')}.png`) });
    },
    async go(where, box = '#council') {
      await page.evaluate((where) => { location.hash = 'governors' + (where && '/' + where); }, where);
      await still();
      await page.locator(box).filter({ visible: true }).first().waitFor().catch(() => assert.fail(`no ${box} at ${where}. ${faults.join('\n')}`));
      await page.waitForTimeout(120);
    },
    /** Unfolds what is folded away. */
    unfold: () => page.evaluate(async () => {
      for (const d of document.querySelectorAll(':is(#council, #panel) details')) d.open = true;
      for (let n = 0; n < 3; n++) {
        for (const b of document.querySelectorAll('.unfold[aria-expanded="false"], .part-title[aria-expanded="false"], .before-toggle[aria-expanded="false"]')) b.click();
        await new Promise(requestAnimationFrame);
      }
    }),
    /** Writes into every box that is open, looks after each, and leaves the last text in it. sends: the buttons that go with it */
    async write(where, least, sends = null) {
      const boxes = page.locator(':is(#council, #panel, dialog[open]) :is(textarea, input:not([type]), input[type=text], input[type=search], input[type=password]):not([readonly], :disabled):visible'), count = await boxes.count();
      if (count < least) bad.push(`${where}: only ${count} boxes`);
      for (const text of TYPED) {
        for (let n = 0; n < await boxes.count(); n++) await boxes.nth(n).fill(text);
        await f.check(`${where}, ${text === WORD ? 'a word' : 'a link'} in ${count}`);
        if (!sends) continue;
        await cover(keyboard);
        await f.check(`${where}, with the keyboard and ${text === WORD ? 'a word' : 'a link'}`);
        if (shots) await page.screenshot({ path: join(shots, `${width}-${where.replace(/\W+/g, '-')}-keyboard.png`) });
        for (const fault of await page.evaluate(reached, sends)) bad.push(`${where}, with the keyboard: ${fault}`);
        await cover(0);
      }
    },
    end() { assert.deepEqual([faults, [...new Set(bad)]], [[], []]); } };
  return f;
}
const tap = (page, selector) => page.locator(selector).filter({ visible: true }).first().evaluate((el) => el.click());
const DESK = '.desk :is(.send, .mic, .clip)';

for (const width of Object.keys(PHONES).map(Number)) {
  test(`every box takes a long link and a word without an end, ${width} px wide`, { timeout: 100_000 }, async (t) => {
    const f = await open(t, width), { page, state } = f, [town] = state.towns, [advisor] = state.advisors;
    for (const [name, where] of [['a governor', town.id], ['a worker', `${town.id}/worker/${town.workers[0].id}`], ['a scout', 'scout-1'], ['an advisor', advisor.id], ['research', 'research']]) {
      await f.go(where, '.screen > .desk');
      const [chooser] = name === 'a governor' ? await Promise.all([page.waitForEvent('filechooser'), tap(page, '.desk .clip')]) : [];
      await chooser?.setFiles({ name: WORD.slice(0, 200) + '.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
      await f.write('writing to ' + name, 1, DESK);
    }
    for (const [name, id, least] of [['a card', 'ask-long', 2], ['questions with a picture', 'ask-group', 3], ['questions', 'ask-questions', 2], ['a plan', 'ask-plan', 2]]) {
      await f.go('decisions/' + id, 'article.decision');
      for (const k of ['own', 'speak']) if (await page.locator(`[data-k="${k}"]`).count()) await tap(page, `[data-k="${k}"]`);
      await f.write('answering ' + name, least);
    }
    await f.go('decisions/ask-group', '.mark-spot');
    await tap(page, '.mark-spot');
    await page.locator('.viewer .sheet img').tap();
    await page.locator('.spot-box textarea').waitFor();
    await f.write('a spot on a picture', 1, '.spot-box button');
    await tap(page, '[data-k="set"]');
    await f.check('a spot that was set');
    await tap(page, '[data-k="shut"]');
    await f.check('a spot on the card');
    await tap(page, '[data-k="vote"][aria-label="Good card"]');
    await tap(page, '.vote-why');
    await f.write('why a card is good', 1, '.vote-sheet form button');
    await tap(page, '.vote-sheet > .btn');

    await f.go('reports/report-1', 'article.decision');
    await tap(page, '[data-k="speak"]');
    await f.write('on a report', 1);
    await f.go('decisions', '.approval');
    const unknown = page.locator('[data-id="approval:demo-secret"]'), absent = page.locator('[data-id="approval:secret-absent"]');
    const paste = 'input.paste[type=password]';
    await absent.getByText(/^It is not in your TinyCloud\./).waitFor();
    await absent.locator(paste).waitFor();
    await unknown.locator(paste).waitFor({ state: 'attached' });
    assert.equal(await unknown.locator(paste).isVisible(), false);
    await unknown.getByText('Not stored yet? Paste it now', { exact: true }).tap();
    await unknown.locator(paste).waitFor();
    await f.write('secrets, one known to be absent and one not known', 2);
    await f.go('research/' + state.research[0].id, '.finding-page');
    await tap(page, '[data-k="speak"]');
    await f.write('on research', 1);
    await f.go('held', '.stranger .words');
    await tap(page, '[data-k="write"]');
    await f.write('beside what was held back', 1, '.held-choices .btn, .held-words .mic');
    await f.go(`${town.id}/about`, '.about');
    for (const k of ['rename', 'rename-town', 'replace']) {
      await tap(page, `[data-k="${k}"]`);
      await f.write('the form ' + k, 1);
      await tap(page, '.renaming [data-k="keep"]');
    }
    await f.go(`${advisor.id}/about`, '.about');
    await f.unfold();
    await page.locator('.job [data-k="write"]').waitFor();
    await tap(page, '.job [data-k="write"]');
    await f.write('the job of an advisor', 3);
    await f.go('advisors', '.about, .renaming');
    await f.unfold();
    await f.write('a profile', 1);
    await tap(page, 'input[value="hand"]');
    await f.unfold();
    await f.write('a new advisor', 3);
    await f.go('scout-1/about', '#question-text');
    await f.write('a question for a scout', 1);
    await f.go('');
    await f.write('the search', 1);

    await page.evaluate(async (hex) => { (await import('/hud/dialogs.js')).askToFound('settler-1', hex); }, { q: state.units[0].q, r: state.units[0].r });
    await page.locator('#found[open] textarea').waitFor();
    await f.write('a new town', 2);
    await page.evaluate(() => document.getElementById('found').close());
    await f.go('decisions/ask-long', '.code-block .copy');
    // Force the supported manual-copy path too: this read-only box shares textarea sizing.
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', { value: async () => { throw Error('not available'); } });
      document.execCommand = () => false;
    });
    await tap(page, '.code-block .copy');
    await page.locator('.by-hand textarea').waitFor();
    await f.check('a long text to copy by hand');
    await page.evaluate(async ([id, name]) => { (await import('/hud/dialogs.js')).askToAbandon({ id, name }); }, [town.id, town.name]);
    await f.write('giving a town up', 1);
    await page.evaluate(() => document.getElementById('abandon').close());
    f.end();
  });

  test(`every text with a long link and a word without an end stays on the screen, ${width} px wide`, { timeout: 100_000 }, async (t) => {
    const f = await open(t, width), { page, state } = f, [town] = state.towns, [advisor] = state.advisors;
    const pages = ['', 'decisions', 'reports', 'history', 'messages', 'recordings', 'compute', 'research', 'advisors', 'prepared', 'held', town.id, `${town.id}/about`, `${town.id}/worker/${town.workers[0].id}`, `${town.id}/former/gov-before`, 'scout-1', 'scout-1/about', advisor.id, `${advisor.id}/about`,
      ...advisor.visits.slice(0, 2).map((v) => `${advisor.id}/visit/${v.id}`), ...state.decisions.map((d) => (d.state === 'open' ? 'decisions/' : 'history/') + d.id), 'reports/report-1', ...state.research.slice(0, 2).map((r) => 'research/' + r.id)];
    for (const where of pages) {
      await f.go(where);
      await f.check('the page ' + (where || 'of all'));
      await f.unfold();
      await f.check('the page ' + (where || 'of all') + ', unfolded');
    }
    await page.evaluate(() => { location.hash = 'map'; });
    await page.waitForFunction(() => document.body.classList.contains('ready'));
    const things = { 'a town': { type: 'town', id: town.id }, 'a worker': { type: 'agent', id: town.workers[0].id }, 'a scout': { type: 'unit', id: 'scout-1' }, settlers: { type: 'unit', id: 'settler-1' }, 'a building': { type: 'tile', q: town.improvements[0].q, r: town.improvements[0].r },
      'a find': { type: 'find', id: state.finds[0].id }, 'a city state': { type: 'city', id: state.cities[0].id }, trade: { type: 'trades' }, messages: { type: 'messages' } };
    for (const [name, sel] of Object.entries(things)) {
      await page.evaluate(async (sel) => (await import('/hud/orders.js')).select(sel), sel);
      await page.locator('#panel').waitFor();
      await page.waitForTimeout(150);
      await f.unfold();
      await f.write('the panel of ' + name, 0);
    }
    f.end();
  });
}
