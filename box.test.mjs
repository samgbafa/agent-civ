// reads: public/
// The box that takes speech, with the page's own modules and a small stand-in for the browser. What is not about the box
// (the map, the server, the microphone) is replaced below.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

const real = setTimeout;
globalThis.setTimeout = (fn, ms, ...more) => real(fn, ms / 50, ...more);
const pause = (ms) => new Promise((done) => real(done, ms));

const CHECKS = /([.#]?[\w-]+)|\[([\w-]+)(?:="?([^"\]]*)"?)?\]|:not\(\[(\w+)\]\)/g;
class Element extends EventTarget {
  attributes = {}; kids = []; parentNode = null; value = ''; hidden = false; disabled = false; selectionStart = 0; selectionEnd = 0; scrollTop = 0;
  style = { setProperty() {} }; classList = { toggle() {}, add() {} };
  constructor(tag) { super(); this.tag = tag; }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'maxlength') this.maxLength = Number(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  get className() { return this.attributes.class ?? ''; }
  set className(value) { this.attributes.class = value; }
  append(...kids) { for (const kid of kids) { if (kid instanceof Element) { kid.remove(); kid.parentNode = this; } this.kids.push(kid); } }
  insertBefore(kid, next) { kid.remove(); kid.parentNode = this; this.kids.splice(next ? this.kids.indexOf(next) : this.kids.length, 0, kid); }
  prepend(...kids) { const rest = this.kids; this.kids = []; this.append(...kids); this.kids.push(...rest); }
  replaceChildren(...kids) { this.kids = []; this.append(...kids); }
  remove() { if (this.parentNode) this.parentNode.kids = this.parentNode.kids.filter((kid) => kid !== this); this.parentNode = null; }
  get firstChild() { return this.kids[0]; }
  get textContent() { return this.kids.map((kid) => kid.textContent ?? kid).join(''); }
  set textContent(text) { this.kids = [text]; }
  get isConnected() { return this === document.body || Boolean(this.parentNode?.isConnected); }
  checkVisibility() { return this.isConnected; }
  get dataset() { return { k: this.attributes['data-k'] }; }
  get childNodes() { return this.kids; }
  get children() { return this.kids.filter((kid) => kid instanceof Element); }
  get childElementCount() { return this.kids.filter((kid) => kid instanceof Element).length; }
  matches(selector) {
    return selector.split(',').some((one) => [...one.trim().matchAll(CHECKS)].every(([, name, attribute, value, not]) => name
      ? (name[0] === '.' ? this.className.split(' ').includes(name.slice(1)) : name[0] === '#' ? this.attributes.id === name.slice(1) : this.tag === name)
      : not ? !(not in this.attributes) : attribute in this.attributes && (value === undefined || this.attributes[attribute] === value)));
  }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector) ?? null; }
  querySelectorAll(selector) { return this.kids.filter((kid) => kid instanceof Element).flatMap((kid) => [...(kid.matches(selector) ? [kid] : []), ...kid.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  contains(other) { for (let at = other; at; at = at.parentNode) if (at === this) return true; return false; }
  get form() { return this.closest('form'); }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  setSelectionRange(from, to) { Object.assign(this, { selectionStart: from, selectionEnd: to }); }
  setRangeText(text, from, to, mode) {
    this.value = this.value.slice(0, from) + text + this.value.slice(to);
    const kept = (at) => (at > to ? at + text.length - (to - from) : Math.min(at, from));
    if (mode === 'end') this.setSelectionRange(from + text.length, from + text.length);
    else this.setSelectionRange(kept(this.selectionStart), kept(this.selectionEnd));
  }
  requestSubmit() {
    const event = new Event('submit', { cancelable: true });
    let stopped = false;
    Object.defineProperty(event, 'target', { value: this });
    event.stopImmediatePropagation = () => { stopped = true; };
    for (const hear of listeners.submit ?? []) if (!stopped) hear(event);
    if (!stopped) this.dispatchEvent(event);
  }
}
const disk = new Map(), listeners = {};
globalThis.localStorage = {
  getItem: (key) => disk.get(key) ?? null,
  removeItem(key) { disk.delete(key); delete this[key]; },
  setItem(key, text) { disk.set(key, text); Object.defineProperty(this, key, { value: text, enumerable: true, configurable: true }); },
};
globalThis.document = Object.assign(new Element('html'), { createElement: (tag) => new Element(tag), getElementById: () => new Element('div') });
globalThis.window = new EventTarget();
globalThis.innerHeight = 800;
globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
globalThis.location = { search: '', hash: '', pathname: '/' };
globalThis.history = { replaceState() { location.search = ''; } };
globalThis.matchMedia = () => ({ matches: true });
globalThis.getComputedStyle = () => ({});
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.SubmitEvent ??= Event;
globalThis.CSS = { escape: (name) => name };
globalThis.addEventListener = (type, hear) => { (listeners[type] ??= []).push(hear); };
Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia() {} } });

/** What the server and the microphone do. */
const world = globalThis.world = { tapes: [], final: '', sent: [], answers: [], pumps: 0, mic: null, begun: 0, handed: null, refuse: null, selected: [] };
const STAND_INS = {
  'icons.js': 'export const icon = () => "", building = icon, crest = icon, unit = icon;',
  'faces.js': 'export const face = () => "", medallion = face, moodOf = face;',
  'town.js': 'export const doing = () => null, officeOf = () => "", needs = doing, troubleOf = doing;',
  'advisors.js': 'export const portrait = () => "", specialtyOf = portrait;',
  'chancellor.js': 'export const OFFICE = "chancellor", chiefArt = () => "", chiefOffice = chiefArt;',
  'ui.js': `export const isBusy = () => false, dare = async (key, fn) => fn(), toast = (text) => world.toasts?.push(text), sendsOnEnter = null, fault = () => null, run = async (key, fn) => world.post && fn();
    export function cmd(key, label, fn, { cls = "", submit } = {}) { const b = document.createElement("button"); b.className = "btn " + cls; b.setAttribute("type", submit ? "submit" : "button"); b.setAttribute("data-k", key); if (fn && !submit) b.addEventListener("click", fn); return b; }`,
  'link.js': `export const post = async (path, body) => world.post?.(path, body) ?? null, outbox = { all: () => world.answers, behind: () => null, safe: () => true, drop: (id) => { world.answers = world.answers.filter((m) => m.id !== id); },
      write: (path, body, to, files, rest) => { world.answers.push({ id: "m" + world.answers.length, path, body, ...to, state: "waiting", until: Date.now() + rest }); } };
    export const secureAddress = async () => null, onProgress = () => {}, pictureAt = () => "", shownAt = pictureAt, handOver = async () => "", collect = async () => { if (world.refuse) throw world.refuse; return world.handed; };
    export const isAway = () => false, isThin = () => false, lost = (error) => error, mustBeSignedIn = () => {}, read = (response) => response.json(), transcribe = () => {};
    export const uploads = { pump: () => { world.pumps++; }, look: () => null, signature: () => 0, stuck: () => [], fragile: () => [], busy: () => false, share: () => 1 };`,
  'microphone.js': `export const prepare = () => {};
    export async function listen({ opened, heard, lost }) { world.mic = { heard, lost }; opened(async () => {}); return true; }`,
  'tapelist.js': 'export const tapeList = () => {};',
  'tapes.js': `export const kept = () => true, unsent = () => [], ownerOf = (box) => world.ownerOf?.(box) ?? ({ name: "Ada", place: world.noPlace ? null : {} });
    export const tapes = { all: () => world.tapes, begin: () => ({ ids: ["r" + ++world.begun], add() {}, end() {}, flush() {} }), words: async (id) => (world.words ? world.words(id) : { done: true, text: world.final }), write: async (_, again) => { await world.slow; return { done: true, text: again ? world.anew ?? world.final : world.final }; } };`,
  'recordings.js': 'export const createRecordings = () => ({ hear() {} });',
  'orders.js': 'export const select = (sel) => { world.selected.push(sel.id); };',
  'messages.js': 'export const send = (path, body) => { world.sent.push(body.prompt); }, letters = () => [];',
  'dialogs.js': 'export const askToFound = () => {};',
};
registerHooks({
  resolve(name, context, next) {
    const page = /page=\d+/.exec(context.parentURL ?? '')?.[0], file = name.split('/').at(-1);
    if (!page) return next(name, context);
    if (file in STAND_INS && name.startsWith('./')) return { url: 'stand-in:' + file, shortCircuit: true, format: 'module' };
    const { url } = next(name.startsWith('/') ? new URL('./public' + name, import.meta.url).href : name, context);
    return { url: url.split('?')[0] + '?' + page, shortCircuit: true, format: 'module' };
  },
  load: (url, context, next) => url.startsWith('stand-in:') ? { source: STAND_INS[url.slice(9)], shortCircuit: true, format: 'module' } : next(url, context),
});

let pages = 0;
/** Loads the page anew: everything it held in memory is gone. */
async function load() {
  const page = '?page=' + ++pages, part = (name) => import(`./public/hud/${name}.js${page}`);
  for (const type in listeners) delete listeners[type];
  document.activeElement = document.body = new Element('body');
  document.replaceChildren(document.body);
  world.tapes = [];
  const [{ game, render }, { drafts }, { use, again }, { sayDesk, writingDesk }, { arrive }, { decisionCard }] = await Promise.all(['game', 'drafts', 'voice', 'desk', 'carry', 'decision'].map(part));
  const governor = { id: 'ada', name: 'Ada', status: 'idle' };
  game.state = { towns: [{ id: 'keystone', governor, workers: [], improvements: [] }], units: [], finds: [], uploads: { dir: '/up', count: 10 }, advisors: [], decisions: [] };
  world.ownerOf = null;
  const show = (d, others, whole) => {
    game.state.decisions = [d, ...others];
    game.state.messages = [];
    const card = decisionCard(d.id, { whole });
    const tap = (key) => card.el.querySelector(`[data-k="${key}"]`)?.dispatchEvent(new Event('click'));
    const body = Object.assign(new Element('div'), { className: 'body' }); // a card stands in what scrolls
    body.append(card.el);
    document.body.append(body);
    card.update();
    return { card, tap };
  };
  return {
    drafts, arrive, render, game, use: (id = world.begun) => use({ id: 'r' + id, box: 'say:ada' }),
    again: (id) => again({ id: 'r' + id, box: 'say:ada' }, drafts.get('say:ada')),
    limited: (most) => writingDesk('say:ada', { label: () => 'Write to Ada', most, go: () => world.sent.push(drafts.get('say:ada').text) }).form,
    feed: (d) => show(d, [], false),
    async comment(d) {
      game.state.comments = true;
      const { ownerOf } = await part('tapes');
      world.ownerOf = ownerOf;
      const { card, tap } = show(d, [], true);
      tap('speak');
      return this.open(card.el.querySelector('form'));
    },
    /** The box of a report. part: the one that it is about. */
    async report(r, name) {
      game.state.reports = [r];
      const { ownerOf } = await part('tapes'), { reportCard } = await part('report'), { el } = reportCard(r.id);
      world.ownerOf = ownerOf;
      document.body.append(el);
      el.querySelector(`[data-k="about:${name}"]`).dispatchEvent(new Event('click'));
      return this.open(el.querySelector('form'));
    },
    /** The box of a decision, on a page of its own. choose: taps a choice. */
    card(d, ...others) {
      const { card, tap } = show(d, others, true);
      tap('own');
      return { ...this.open(card.el.querySelector('form')), card, choose: (id) => { card.update(); tap('option:' + id); } };
    },
    open(form = sayDesk('ada', () => {}).form) {
      const text = form.querySelector('textarea'), of = (selector) => form.querySelector(selector);
      if (!form.isConnected) document.body.append(form);
      text.setSelectionRange(text.value.length, text.value.length); // as a browser does
      return {
        text, note: () => of('.problem').textContent, live: () => of('.live')?.textContent ?? '', close: () => form.remove(),
        async write(old, now) {
          const at = text.value.indexOf(old);
          assert.ok(at >= 0, `"${old}" is in "${text.value}"`);
          text.setSelectionRange(at, at + old.length);
          text.dispatchEvent(new Event('beforeinput'));
          text.setRangeText(now, at, at + old.length, 'end');
          text.dispatchEvent(new Event('input'));
        },
        async stop() {
          world.mic = null;
          of('.mic').dispatchEvent(new Event('click'));
          await pause(5);
        },
        async speak(seconds, loud = 1000) {
          if (!world.mic) of('.mic').dispatchEvent(new Event('click'));
          await pause(5);
          for (let n = 0; n < seconds; n += 0.1) world.mic.heard(new Int16Array(1600).fill(loud));
        },
        async understand(words) {
          world.tapes = [{ id: 'r' + world.begun, words, text: '', here: true, device: true, server: true, safe: true, live: true }];
          render();
          await pause(5);
        },
        async send() {
          world.mic = null;
          form.requestSubmit();
          await pause(80);
        },
      };
    },
  };
}
const clean = () => { for (const key of [...disk.keys()]) localStorage.removeItem(key); Object.assign(world, { sent: [], answers: [], toasts: [], mic: null, final: '', anew: null, words: null, slow: null, pumps: 0 }); };

test('when something was said and nothing of it was heard, nothing goes out until the player sends again', async () => {
  for (const [what, speak, final] of [
    ['a microphone that is mute', (box) => box.speak(2, 0), ''],
    ['less than a word', (box) => box.speak(0.2), 'You'],
    ['a microphone that went mute later', async (box) => { await box.speak(2); await box.speak(4, 0); }, 'Now.'],
    ['a microphone that is not on yet', async (box) => { box.text.form.querySelector('.mic').dispatchEvent(new Event('click')); }, ''],
  ]) {
    clean();
    world.final = final;
    const page = await load();
    page.drafts.get('say:ada').text = 'Delete the old database.';
    const box = page.open();
    await speak(box);
    await box.send();
    assert.deepEqual(world.sent, [], what);
    assert.match(box.text.value, /^Delete the old database\./, what);
    assert.match(box.note(), /Nothing has gone out/, what);
    await box.send();
    assert.equal(world.sent.length, 1, 'the second tap means it');
  }
  // It has been spoken, but its final text does not come.
  const late = Promise.withResolvers();
  for (const [what, words] of [
    ['a recording that was deleted elsewhere, or that the server does not know', () => null],
    ['one that the engine cannot read', () => ({ done: false, trouble: 'The recording could not be turned into text' })],
    ['one that the page trips over', () => { throw new Error('This is part of the test'); }],
    ['one that takes longer than anybody waits', () => late.promise],
  ]) {
    clean();
    world.words = words;
    const page = await load(), error = console.error;
    console.error = () => {};
    page.drafts.get('say:ada').text = 'Delete the old database.';
    const box = page.open();
    await box.speak(2);
    await box.send();
    for (let n = 0; n < 100 && !box.note(); n++) await pause(10);
    console.error = error;
    assert.deepEqual(world.sent, [], what);
    assert.match(box.note(), /Nothing has gone out/, what);
    assert.equal(box.text.value, 'Delete the old database.', what);
    await box.send();
    assert.equal(world.sent.length, 1, 'the second tap means it: ' + what);
    if (!what.includes('longer')) continue;
    late.resolve({ done: true, text: 'Too late.' });
    await pause(20);
    assert.equal(box.text.value, '', 'and what comes after that does not get into the next message');
  }
  // The words stand below the box, so there may be nothing in it.
  clean();
  world.words = () => ({ done: false, trouble: 'The recording could not be turned into text' });
  const empty = (await load()).open();
  await empty.speak(2);
  await empty.send();
  for (let n = 0; n < 100 && !empty.note(); n++) await pause(10);
  assert.match(empty.note(), /Nothing has gone out\.$/, 'it says so with an empty box too');
  clean();
  world.final = 'Wait, do not.';
  const page = await load();
  page.drafts.get('say:ada').text = 'Delete the old database.';
  const box = page.open();
  await box.speak(2);
  await box.send();
  assert.deepEqual(world.sent, ['Delete the old database. Wait, do not.'], 'what was heard goes in one tap');
});

test('Stop and send after switching reports why a message stayed in its box', async () => {
  for (const [most, noPlace, toast] of [[100, false, null], [8, false, 'Too long by 15 letters.'], [100, true, 'The form was closed before the words were ready.']]) {
    clean();
    const page = await load(), box = page.open(page.limited(most)), final = Promise.withResolvers();
    world.words = () => final.promise;
    await box.speak(2);
    const sent = box.send();
    box.close();
    world.noPlace = noPlace;
    page.drafts.get('say:other').text = 'Unrelated.';
    final.resolve({ done: true, text: 'Keep the earlier reply.' });
    await sent;
    world.noPlace = false;
    assert.deepEqual(world.sent, toast ? [] : ['Keep the earlier reply.']);
    assert.deepEqual(world.toasts, toast ? ['Not sent. ' + toast] : []);
    assert.equal(page.drafts.get('say:ada').text, toast ? 'Keep the earlier reply.' : '');
    assert.equal(page.drafts.get('say:other').text, 'Unrelated.');
  }
});

test('a microphone that went away just before the tap on Send holds the message back too', async () => {
  for (const [what, end] of [
    ['a call takes the microphone, and the final text is there already', async (box) => { await box.speak(1); world.mic.lost(); world.mic = null; }],
    ['less than a word, and a stop', async (box) => { await box.speak(0.2); await box.stop(); }],
  ]) {
    clean();
    world.final = 'Wait, do';
    const page = await load();
    page.drafts.get('say:ada').text = 'Delete the old database.';
    const box = page.open();
    await end(box);
    await pause(20);
    await box.send();
    assert.deepEqual(world.sent, [], what);
    assert.match(box.note(), /Nothing has gone out/, what);
    await box.send();
    assert.equal(world.sent.length, 1, 'the second tap means it: ' + what);
  }
});

test('an empty message never goes, also when the button has not heard of it yet', async () => {
  clean();
  world.final = 'Hello world.';
  const page = await load(), box = page.open();
  await box.speak(2);
  await box.understand('hello world');
  if (box.text.value) await box.write('hello world', '');
  await box.send();
  await box.write(box.text.value, 'More');
  page.drafts.get('say:ada').text = '';
  await box.send();
  assert.deepEqual(world.sent.filter((said) => !said), []);
});

const QUESTION = { id: 'q1', agentId: 'ada', townId: 'keystone', from: 'Ada, Governor of Keystone', kind: 'question', state: 'open', question: 'Which size?', context: '', options: [{ id: 'small', label: 'Small' }, { id: 'large', label: 'Large' }], words: true, terms: 't1', askedAt: 1, late: [] };
const answered = () => world.answers.map(({ body: { decisions: [{ option, text, shown }], voices } }) => [option, text, shown, voices]);

test('an answer from the feed quotes the full card once Details are open', async () => {
  for (const expanded of [false, true]) {
    clean();
    const page = await load(), { tap } = page.feed({ ...QUESTION, context: 'I suggest large.\n\n**Details**\n\nIt costs ten more.' });
    if (expanded) tap('details');
    tap('option:large');
    const [message] = world.answers;
    assert.equal(message.body.decisions[0].shown, QUESTION.terms);
    assert.equal(Boolean(message.body.decisions[0].summary), !expanded);
  }
});

test('Stop and send still sends a dictated comment after leaving its card', async () => {
  clean();
  const page = await load(), box = await page.comment(QUESTION), final = Promise.withResolvers();
  world.words = () => final.promise;
  await box.speak(2);
  const tried = box.send();
  box.close();
  final.resolve({ done: true, text: 'Is the large one in stock?' });
  await tried;
  assert.deepEqual(world.answers.map(({ path, body }) => [path, body]),
    [['decision/comment', { id: QUESTION.id, text: 'Is the large one in stock?', voices: ['r' + world.begun] }]]);
  assert.deepEqual(world.ownerOf(`comment:${QUESTION.id}`), { name: 'Ada', place: { type: 'decision', id: QUESTION.id } });
});

test('a dictated comment on a part of a report goes out after leaving its card, with its recording', async () => {
  clean();
  const r = { id: 'r1', kind: 'report', state: 'new', news: 1, agentId: 'ada', to: 'ada', townId: 'keystone', from: 'Ada, Governor of Keystone', title: 'The shop', parts: [{ key: 'found', text: 'The disk.' }, { key: 'next', text: 'Move it.' }], pictures: [], talk: [], asks: [], at: 1, edition: 0 };
  const page = await load(), box = await page.report(r, 'next'), final = Promise.withResolvers();
  world.words = () => final.promise;
  await box.speak(2);
  const tried = box.send();
  box.close();
  final.resolve({ done: true, text: 'Do that.' });
  await tried;
  assert.deepEqual(world.answers.map(({ path, body }) => [path, body]), [['decision/comment', { id: 'r1', text: 'Do that.', part: 'next', voices: ['r' + world.begun] }]]);
  assert.deepEqual(world.ownerOf('comment:r1'), { name: 'Ada', place: { type: 'report', id: 'r1' } });
});

test('on a decision, stop and send answers in words, once, and rests like every answer', async () => {
  clean();
  world.final = 'The large one.';
  const page = await load(), box = page.card(QUESTION);
  await box.speak(2);
  box.choose('small');
  assert.deepEqual(answered(), [], 'a choice does not leave out what is being said');
  await box.send();
  assert.deepEqual(answered(), [[null, 'The large one.', 't1', ['r' + world.begun]]]);
  assert.ok(world.answers[0].until > Date.now(), 'it can be undone');
  assert.equal(page.drafts.get('answer:q1').text, '');
  await box.send();
  assert.equal(answered().length, 1);
});

test('Allow and Deny rest like every answer: they can be undone before the agent hears of them', async () => {
  for (const option of ['allow', 'deny']) {
    clean();
    const page = await load(), { tap } = page.feed({ ...QUESTION, kind: 'permission', words: false, question: 'Allow Bash?', options: [{ id: 'allow', label: 'Allow' }, { id: 'deny', label: 'Deny' }] });
    tap('option:' + option);
    assert.deepEqual(answered().map(([id]) => id), [option]);
    assert.ok(world.answers[0].until > Date.now() + 5000, option);
  }
});

test('replacing a dictation does not attach it to the new answer, even when some of the same words recur', async () => {
  for (const [said, replace, withText, remains] of [
    ['you', 'you', 'Can you check this?', false],
    ['Yes, go ahead.', 'Yes, go ahead.', 'The old note said yes, go ahead.', false],
    ['Please use the red folder.', 'red', 'blue', true],
    ['Please use the red folder.', 'Please use the red folder.', '', false],
  ]) {
    clean();
    world.final = said;
    const page = await load(), box = page.card(QUESTION);
    await box.speak(2);
    await box.stop();
    await box.write(replace, withText);
    if (!withText) await box.write('', 'Please use the red folder.');
    await box.send();
    const expected = withText ? said.replace(replace, withText) : said;
    assert.deepEqual(answered(), [[null, expected, 't1', remains ? ['r' + world.begun] : undefined]]);
  }
});

test('deleting one of two matching passages after reload leaves the recording on its own', async () => {
  clean();
  const said = 'Check the build logs', id = 'a'.repeat(20);
  const old = await load();
  Object.assign(old.drafts.get('answer:q1'), { text: `${said}. ${said}`, voices: [id] });
  const page = await load();
  world.tapes = [{ id, text: said, done: true }];
  const box = page.card(QUESTION);
  for (let n = said.length; n > 0; n--) {
    const end = box.text.value.length;
    box.text.setSelectionRange(end, end);
    box.text.dispatchEvent(new Event('beforeinput'));
    box.text.setRangeText('', end - 1, end, 'end');
    box.text.dispatchEvent(new Event('input'));
  }
  await box.send();
  assert.deepEqual(answered(), [[null, said + '.', 't1', undefined]]);
});

test('when a decision changes or closes while the player speaks, nothing goes out and the words stay', async () => {
  for (const [what, change, again] of [
    ['its terms are others', { context: 'It costs more.', terms: 't2' }, [[null, 'The large one.', 't2']]],
    ['it was answered elsewhere', { state: 'answered', answer: { option: 'small', text: null, via: 'feed', at: 2, delivery: 'delivered' } }, []],
    ['nobody needs it any more', { state: 'withdrawn', reason: 'Ada withdrew it', closedAt: 2 }, []],
    ['it is gone', null, []],
  ]) for (const when of ['before Send', 'after Send', 'with the page closed']) {
    clean();
    const page = await load(), box = page.card(QUESTION), final = Promise.withResolvers();
    world.words = () => final.promise;
    await box.speak(2);
    const turn = () => {
      page.game.state.decisions = change ? [{ ...QUESTION, ...change }] : [];
      page.render();
      box.card.update();
    };
    if (when === 'before Send') turn();
    const sent = box.send();
    if (when === 'with the page closed') box.card.el.remove();
    await pause(5);
    if (when !== 'before Send') turn();
    final.resolve({ done: true, text: 'The large one.' });
    await sent;
    await pause(40);
    assert.deepEqual(answered(), [], `${what}, ${when}`);
    assert.equal(page.drafts.get('answer:q1').text, 'The large one.', `${what}, ${when}`);
    if (when === 'with the page closed') continue;
    assert.match(box.note(), /Nothing has gone out/, `${what}, ${when}`);
    await box.send();
    assert.deepEqual(answered().map((a) => a.slice(0, 3)), again, `${what}, ${when}: the second tap`);
  }
});

test('a choice waits for what was said before it, and takes it along', async () => {
  clean();
  const page = await load(), box = page.card(QUESTION), final = Promise.withResolvers();
  world.words = () => final.promise;
  await box.speak(2);
  await box.stop();
  box.choose('large');
  assert.deepEqual(answered(), []);
  assert.equal(box.card.el.querySelector('[data-k="option:large"]').getAttribute('aria-disabled'), 'true', 'no choice goes while words are on their way');
  assert.match(box.card.el.textContent, /Writing the last words/);
  final.resolve({ done: true, text: 'But not today.' });
  await pause(5);
  box.choose('large');
  assert.deepEqual(answered().map((a) => a.slice(0, 2)), [['large', 'But not today.']]);
});

test('a replaced card brings its words to the focused new box without losing what is being typed', async () => {
  clean();
  world.final = 'The large one.';
  const page = await load(), box = page.card(QUESTION), anew = { ...QUESTION, id: 'q2', terms: 't9' };
  await box.speak(2);
  const old = { ...QUESTION, state: 'outdated', reason: 'It was asked anew', replacedBy: 'q2', closedAt: 2 }, next = page.card(anew, old);
  next.text.focus();
  await next.write('', 'But not today.');
  next.text.setSelectionRange(4, 7);
  await box.send();
  assert.deepEqual(answered(), []);
  next.card.update();
  assert.deepEqual([next.text.value, page.drafts.get('answer:q1').text], ['The large one.\nBut not today.', '']);
  assert.equal(next.text.value.slice(next.text.selectionStart, next.text.selectionEnd), 'not', 'the selection stays with the words he was editing');
  await next.write('today', 'this week');
  await next.send();
  assert.deepEqual(answered().map((a) => a.slice(0, 3)), [[null, 'The large one.\nBut not this week.', 't9']]);
});

/** Numbers that are the same each time. */
function dice(seed) {
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  return { chance: (p) => next() < p, below: (n) => Math.floor(next() * n) };
}
/** Whether `now` is `was` with something put between two of its words, once, and nothing else. */
function isPut(was, said, now) {
  const at = now.indexOf(said), before = now.slice(0, at), behind = now.slice(at + said.length);
  return at >= 0 && !behind.includes(said) && !/\S$/.test(before) && !/^\S/.test(behind)
    && [before, before.replace(/ $/, '')].some((a) => [behind, behind.replace(/^ /, '')].some((b) => a + b === was));
}

test('whatever the engine delivers, early, late, twice or never: what the player writes stays, and the final text comes once', async () => {
  clean();
  const page = await load(), looks = ['build a', 'build a cash', 'Build a cache server', 'build', ''];
  for (let round = 1; round <= 150; round++) {
    const { chance, below } = dice(round), answers = new Map(), history = [], says = `FINAL${round}.`;
    clean();
    page.drafts.get('say:ada').text = chance(0.5) ? 'Typed before.' : '';
    const box = page.open();
    world.words = (id) => {
      const answer = Promise.withResolvers();
      answers.set(id, answer);
      return answer.promise;
    };
    let mine = box.text.value, put = false;
    const check = (what) => {
      history.push(`${what}: ${box.text.value}`);
      assert.equal(box.text.value, mine, history.join('\n'));
    };
    const write = async () => {
      const at = below(mine.length + 1), to = Math.min(mine.length, at + (chance(0.5) ? 0 : below(8))), fresh = chance(0.3) ? '' : ['x', ' word', ' two words', 'ing ', '\n', 'build a'][below(6)];
      if (mine.slice(at, to) + fresh && !(put && (at < mine.indexOf(says) + says.length && to > mine.indexOf(says)))) {
        box.text.setRangeText(fresh, at, to, 'end');
        box.text.dispatchEvent(new Event('input'));
        mine = mine.slice(0, at) + fresh + mine.slice(to);
      }
      check('player');
    };
    box.text.setSelectionRange(below(mine.length + 1), mine.length);
    await box.speak(1);
    for (let n = below(6); n > 0; n--) {
      if (chance(0.5)) await write();
      else {
        await box.understand(looks[below(looks.length)]);
        check('look');
      }
    }
    await box.stop();
    check('stop');
    const [answer] = answers.values(), never = chance(0.2);
    for (let n = below(3); n > 0; n--) await write();
    if (chance(0.3)) await box.understand(looks[below(looks.length)]); // a late one
    check('late look');
    if (!never) {
      world.final = says;
      const later = chance(0.5) ? pause(1) : null, both = chance(0.3) && (world.slow = later, page.use()); // the player asks for it at the same moment
      const caret = below(mine.length + 1), behind = mine.slice(caret);
      box.text.setSelectionRange(caret, caret);
      answer.resolve({ done: true, text: says });
      await both;
      await pause(2);
      history.push(`final: ${box.text.value}`);
      assert.ok(isPut(mine, says, box.text.value), `once, and nothing else has changed\n${history.join('\n')}`);
      assert.equal(box.live(), '', 'what was shown meanwhile is gone');
      const rest = box.text.value.slice(box.text.selectionEnd);
      assert.ok([behind, behind.replace(/^ /, '')].includes(rest.replace(says, '').replace(/^ /, '')) || isPut(behind, says, rest), `the caret stays where it was: ${JSON.stringify([mine, behind, rest])}`);
      [mine, put] = [box.text.value, true];
      answer.resolve({ done: true, text: says });
    }
    for (let n = below(3); n > 0; n--) await write();
    if (put) await box.understand('Build a cache server now');
    check('afterwards');
    if (never) answer.resolve({ done: false });
    await pause(1);
    box.close();
  }
});

test('the final text goes where the dictation began, and behind everything when that place is gone', async () => {
  for (const [what, before, caret, change, wanted] of [
    ['an empty box', '', 0, null, 'FINAL.'],
    ['at the end', 'Typed before.', 13, null, 'Typed before. FINAL.'],
    ['what is written meanwhile right there comes behind it', 'Typed before.', 13, ['before.', 'before. And more.'], 'Typed before. FINAL. And more.'],
    ['and what is written in front stays in front', 'Typed before.', 13, ['Typed', 'I have typed'], 'I have typed before. FINAL.'],
    ['between two words', 'Fix the login, please.', 7, null, 'Fix the FINAL. login, please.'],
    ['never into a word', 'Fix the login', 10, null, 'Fix the login FINAL.'],
    ['the text around it was replaced', 'Fix the login, please.', 8, ['the login', 'a page'], 'Fix a page, please. FINAL.'],
    ['everything was replaced', 'Fix the login', 7, ['Fix the login', 'Leave it'], 'Leave it FINAL.'],
  ]) for (const closed of [false, true]) {
    clean();
    world.final = 'FINAL.';
    const page = await load();
    page.drafts.get('say:ada').text = before;
    const box = page.open();
    box.text.setSelectionRange(caret, caret);
    await box.speak(1);
    if (change) await box.write(...change);
    if (closed) box.close();
    await box.stop();
    await pause(5);
    assert.equal(page.drafts.get('say:ada').text, wanted, `${what}${closed ? ', with the box closed' : ''}`);
  }
  // Two in a row, and the first one takes longer than the second one is spoken.
  clean();
  const page = await load(), box = page.open(), slow = Promise.withResolvers();
  world.words = (id) => (id === 'r' + first ? slow.promise : { done: true, text: 'Second.' });
  await box.speak(1);
  const first = world.begun;
  await box.stop();
  await box.speak(1);
  await box.stop();
  await box.write('', 'Typed. ');
  slow.resolve({ done: true, text: 'First.' });
  await pause(5);
  assert.equal(box.text.value, 'First. Second. Typed. ');
});

test('a second dictation does not wipe the first recording’s failure', async () => {
  for (const [result, reason] of [[null, /recording was deleted/], [{ done: false }, /could not be written down/], [{ done: true, text: '' }, /No words to write/]]) {
    for (const how of ['Stop and send', 'Stop, then Send', 'recover the first recording']) {
      clean();
      const page = await load(), box = page.open(), first = Promise.withResolvers();
      world.words = (id) => id === 'r' + firstId ? first.promise : { done: true, text: 'Second.' };
      await box.speak(1);
      const firstId = world.begun;
      await box.stop();
      await box.speak(1);
      first.resolve(result);
      await pause(5);
      if (how !== 'Stop and send') await box.stop();
      if (how === 'recover the first recording') {
        world.final = 'Recovered.';
        await page.use(firstId);
        await box.send();
        assert.deepEqual(world.sent, ['Second. Recovered.']);
      } else {
        await box.send();
        assert.deepEqual(world.sent, [], how);
        assert.equal(box.text.value, 'Second.');
        assert.match(box.note(), reason);
        assert.match(box.note(), /Nothing has gone out/);
        await box.send();
        assert.deepEqual(world.sent, ['Second.']);
      }
    }
  }
});

test('while somebody speaks, the words stand below the box, and a new page offers the recording again', async () => {
  clean();
  disk.set('draft:say:ada', JSON.stringify({ text: 'Typed.', files: [], care: 'standard', heard: { whole: 'Typed.', words: [] } }));
  let page = await load(), box = page.open();
  assert.deepEqual([box.text.value, page.drafts.get('say:ada').heard], ['Typed.', undefined], 'a draft of a test version is plain text');
  await box.speak(1);
  assert.equal(box.live(), 'Listening…');
  await box.understand('build a cash');
  await box.understand('');
  assert.equal(box.live(), 'Listening…', 'a revised preview can have no words');
  await box.understand('Build a cache server');
  assert.deepEqual([box.live(), box.text.value], ['Build a cache server', 'Typed.']);
  world.words = () => new Promise(() => {});
  await box.stop();
  world.tapes = []; // the page is done with the sound
  page.render();
  await pause(5);
  assert.equal(box.live(), 'Build a cache server', 'they stay until the final text is there');
  world.words = null;
  world.final = 'Build a cache server.';
  page = await load();
  box = page.open();
  assert.deepEqual([box.text.value, box.live()], ['Typed.', '']);
  await page.use();
  assert.equal(box.text.value, 'Typed. Build a cache server.');
});

test('reading an older recording anew replaces its words once without offering another insertion', async () => {
  clean();
  const page = await load(), box = page.open(), draft = page.drafts.get('say:ada');
  world.final = 'Um, close the gate, uh.';
  await page.use(1);
  await page.use(1);
  assert.equal(box.text.value, world.final);
  world.anew = 'Close the gate.';
  await page.again(1);
  assert.deepEqual([box.text.value, draft.voices], [world.anew, ['r1']]);

  world.final = 'Um, ring the bell, uh.';
  world.anew = 'Ring the bell.';
  await page.use(2);
  await box.write('Um, r', 'R');
  await box.write(', uh.', '.');
  await page.again(2);
  assert.match(box.text.value, /Close the gate\. Ring the bell\.$/);
  assert.deepEqual(draft.voices, ['r1', 'r2']);

  world.final = 'Um, uh.';
  world.anew = '';
  await page.use(3);
  await page.again(3);
  assert.equal(box.text.value.trimEnd(), 'Close the gate. Ring the bell.');
  assert.deepEqual(draft.voices, ['r1', 'r2']);
});

test('the box takes as much as a message can have, however it got there', async () => {
  clean();
  const { MAX_LENGTH } = await import('./public/files.js'), page = await load(), box = page.open();
  world.final = 'word '.repeat(2000).trim();
  await box.speak(2);
  await box.stop();
  await pause(5);
  assert.ok(box.text.value.length > 9000);
  assert.ok(box.text.maxLength >= MAX_LENGTH.prompt, `the browser stops the player at ${box.text.maxLength}`);
});

test('the way to the secure address keeps words and files, and files go on', async () => {
  const file = { id: 'f1', name: 'plan.pdf', size: 5, type: 'application/pdf' }, from = { text: 'Fix the invoices', files: [file] };
  const bring = async (page, draft) => {
    location.search = '?carry=1';
    world.handed = { name: 'order:keystone', draft: { ...draft }, field: 'text', sel: null, found: null };
    await page.arrive();
    location.search = '';
    const { text, files } = page.drafts.get('order:keystone');
    return { text, files };
  };
  clean();
  assert.deepEqual(await bring(await load(), from), from);
  assert.ok(world.pumps > 0);
  assert.deepEqual(await bring(await load(), from), from, 'also when it comes twice');
  clean();
  const page = await load();
  page.drafts.get('order:keystone').text = 'Written there';
  assert.deepEqual(await bring(page, from), { ...from, text: 'Written there\nFix the invoices' });
});

test('what the player chose for a new town wins over what is only proposed at the secure address, and never the other way round', async () => {
  const defaults = { name: 'Brightwater', charter: 'What the scout found', regions: ['a'], fresh: false, model: 'opus', governor: { name: 'Ada', face: 'x' }, backupModels: [] };
  const chosen = { name: 'Penny Hill', charter: 'Payments', regions: ['b'], fresh: true, model: 'sonnet', governor: { name: 'Zora', face: 'y' }, backupModels: ['sol'] };
  const bring = async (here, there) => {
    clean();
    if (here) disk.set('draft:found:u1:1,2', JSON.stringify({ ...here, care: 'standard' }));
    const page = await load();
    world.handed = { name: 'found:u1:1,2', draft: there, field: 'charter', sel: null, found: null };
    location.search = '?carry=1';
    await page.arrive();
    const draft = page.drafts.get('found:u1:1,2');
    return Object.fromEntries(Object.keys(defaults).map((key) => [key, draft[key]]));
  };
  const proposed = { ...defaults, governor: { name: 'Elvi', face: 'z' } }; // each address proposes a governor of its own
  assert.deepEqual(await bring({ ...proposed, proposed }, { ...chosen, proposed: defaults }), chosen);
  assert.deepEqual(await bring(null, { ...chosen, proposed: defaults }), chosen);
  assert.deepEqual(await bring({ ...chosen, proposed }, { ...defaults, proposed: defaults }), chosen);
  assert.deepEqual(await bring({ ...proposed, name: 'Marrowdale', proposed }, { ...defaults, charter: 'Payments', proposed: defaults }), { ...proposed, name: 'Marrowdale', charter: 'Payments' }, 'each has something');
  assert.equal((await bring({ ...chosen, charter: 'Old text' }, { ...chosen, proposed: defaults })).charter, 'Old text\nPayments', 'a draft from before this keeps all of it');
});

test('what is handed over waits for whoever has to sign in first, and nothing is opened that is gone', async () => {
  clean();
  const page = await load(), text = () => page.drafts.get('say:ada').text;
  world.handed = { name: 'say:ada', draft: { text: 'Hello', files: [] }, field: 'text', sel: { type: 'agent', id: 'gone' }, found: null };
  world.refuse = Object.assign(new Error('Sign in'), { status: 401 });
  location.search = '?carry=1';
  await page.arrive();
  assert.deepEqual([text(), location.search], ['', '?carry=1'], 'a reload can still ask for it');
  world.refuse = null;
  page.render();
  await pause(5);
  assert.deepEqual([text(), location.search], ['Hello', ''], 'and so does the page itself after that');
  for (const sel of [{ type: 'find', id: 'gone' }, { type: 'agent', id: 'ada' }]) {
    location.search = '?carry=1';
    world.handed.sel = sel;
    await page.arrive();
  }
  assert.deepEqual(world.selected, ['ada']);
});

test('a card that is withdrawn stays until the field in it is left, so that nothing is pasted into the one below', async () => {
  const page = await load(), { approvalList } = await import(`./public/hud/approvals.js?page=${pages}`), { game } = await import(`./public/hud/game.js?page=${pages}`);
  globalThis.isSecureContext = true;
  const request = (id, name) => ({ id, kind: 'secret', name, scope: null, agent: { id: 'ada', name: 'Ada', now: 'ada', nowName: 'Ada' }, sure: true, townId: 'keystone', why: 'To try it.', at: Date.now(), state: 'waiting',
    hours: 24, shared: [], addUrl: 'https://secrets.tinycloud.xyz/request', life: { phase: 'open', can: ['allow', 'paste', 'deny'] } });
  Object.assign(game.state, { pasting: { state: 'granted', key: 'ok', expiresAt: Date.now() + 1e6, renews: false, added: [] }, approvals: [request('one', 'A_KEY'), request('two', 'B_KEY')] });
  const list = approvalList(), names = () => list.el.querySelectorAll('input').map((i) => i.getAttribute('aria-label'));
  document.body.append(list.el);
  list.update();
  assert.deepEqual(names(), ['The value of A_KEY', 'The value of B_KEY']);
  const [field] = list.el.querySelectorAll('input');
  field.focus();
  Object.assign(game.state.approvals[0], { state: 'withdrawn', life: { phase: 'closed', can: [] } });
  list.update();
  assert.deepEqual(names(), ['The value of A_KEY', 'The value of B_KEY']);
  document.activeElement = document.body;
  list.update();
  assert.deepEqual(names(), ['The value of B_KEY']);
  void page;
});

test('once a request waits again, the way to OpenKey is a new link and never the one from before', async (t) => {
  await load();
  const { approvalList } = await import(`./public/hud/approvals.js?page=${pages}`), { game } = await import(`./public/hud/game.js?page=${pages}`);
  const list = approvalList(), went = [], card = () => list.el.querySelector('article'), door = () => card().querySelector('[data-k="doorway:one"]');
  t.after(() => { delete world.post; delete location.assign; });
  location.assign = (url) => went.push(url);
  const life = (...can) => ({ phase: 'open', can }), request = { id: 'one', kind: 'secret', name: 'A_KEY', scope: null, agent: { id: 'ada', name: 'Ada', now: 'ada', nowName: 'Ada' }, sure: true, townId: 'keystone', why: 'To try it.', at: Date.now(),
    state: 'waiting', until: null, hours: 24, shared: [], addUrl: 'https://secrets.tinycloud.xyz/request', life: life('allow', 'deny') };
  Object.assign(game.state, { pasting: { state: 'none', key: 'ok', added: [] }, approvals: [request] });
  let links = 0;
  // As the server does it: the state says until when the link holds that is out.
  world.post = async (path, { id }) => {
    assert.equal(path, 'approvals/open');
    const until = Date.now() + 1e6 + ++links;
    Object.assign(request, { state: 'open', until });
    return { url: 'https://openkey.so/a/' + links, until };
  };
  document.body.append(list.el);
  const draw = async () => { await pause(5); game.rev++; list.update(); };
  const tapped = async (key) => {
    const el = card().querySelector(`[data-k="${key}"]`);
    assert.equal(el.tag, 'button', 'no link from before');
    el.dispatchEvent(new Event('click'));
    await draw();
    assert.equal(card().querySelector(`[data-k="${key}"]`).getAttribute('href'), went.at(-1), 'the link stays while it holds');
  };
  await draw();
  await tapped('doorway:one');
  // No and Undo, "Ask me again", a link that has ended: the map has deleted the sign-in that the link was for
  Object.assign(request, { state: 'declined', until: null, by: 'map', settledAt: Date.now(), life: { phase: 'settled', can: ['again'] } });
  await draw();
  Object.assign(request, { state: 'waiting', by: null, settledAt: null, life: life('allow', 'deny') });
  await draw();
  await tapped('doorway:one');
  // Another device has got a new link meanwhile
  request.until += 5000;
  await draw();
  assert.equal(door().tag, 'button');
  assert.deepEqual(went, [1, 2].map((n) => 'https://openkey.so/a/' + n));
});

test('a request that is done stays for a moment and then folds away, once', async () => {
  await load();
  const { approvalList } = await import(`./public/hud/approvals.js?page=${pages}`), { game } = await import(`./public/hud/game.js?page=${pages}`);
  const list = approvalList(), cards = () => list.el.querySelectorAll('article').length;
  const request = { id: 'one', kind: 'npm', agent: { id: 'ada', name: 'Ada', now: 'ada', nowName: 'Ada' }, sure: true, townId: 'keystone', why: 'To try it.', at: Date.now(), state: 'open', until: Date.now() + 1e6, hours: 2, life: { phase: 'open', can: ['allow', 'deny'] } };
  game.state.approvals = [request];
  document.body.append(list.el);
  list.update();
  Object.assign(request, { state: 'granted', settledAt: Date.now(), expiresAt: Date.now() + 1e6, life: { phase: 'settled', can: [] } });
  document.hidden = true; // the player is still at npm
  list.update();
  await pause(60);
  list.update();
  assert.equal(cards(), 1, 'nobody has seen it yet');
  document.hidden = false;
  list.update();
  assert.match(list.el.textContent, /Done\. Ada has it/);
  await pause(60); // two seconds, on this test's clock
  list.update();
  assert.equal(cards(), 0);
  assert.equal(list.el.hidden, true);
  const again = approvalList();
  again.update();
  assert.equal(again.el.querySelectorAll('article').length, 0, 'and it does not come back when the list is opened again');
});
