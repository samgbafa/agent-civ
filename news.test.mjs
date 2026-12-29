// reads: public/hud/news.js
// The line on which the server says that something has changed. Both ends are real here. The network between them loses, delays
// and breaks things, in every order, and the page still has to end up with what the server has, without asking for nothing.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { openNews } from './news.mjs';
import { catchUp, createNews, isNewer } from './public/hud/news.js';

const DEPTH = Number(process.env.CIV_DEPTH ?? 3), WALKS = Number(process.env.CIV_WALKS ?? 300), LENGTH = 25;
const settle = async () => { for (let n = 0; n < 25; n++) await null; };

const upToDate = (road) => road.shown?.loud === road.loud;
/** One server and one page. `loud` is worth a word on the line, `soft` is not. */
class Road {
  clock = 0; loud = 1; soft = 1;
  net = 'up';            // or 'down': nobody answers
  thin = false;
  signedIn = true; asked = true; // whether the session lives, and whether the page believes so
  seen = true; busy = false;
  late = [];             // what is still on its way
  slow = null;           // 'pushes' or 'replies' take long now
  loses = false;         // whether the next push gets lost
  missed = false;        // whether one got lost, and none came after it
  calm = 0;              // for how long everything has worked and nothing has changed
  lines = []; requests = 0; flying = 0;
  shown = null; wrong = [];

  constructor() {
    this.boot();
    this.page = createNews({
      ask: (signal) => this.ask(signal), listen: (told, signal) => this.listen(told, signal),
      visible: () => this.seen, busy: () => this.busy, allowed: () => this.asked, now: () => this.clock, thin: () => this.thin,
    });
  }
  boot() {
    this.server = openNews({ state: async () => this.state(), log: (...all) => this.wrong.push(all.join(' ')), now: () => this.clock });
  }
  state() { return { now: this.clock, loud: this.loud, same: 'x', agent: { updatedAt: 'T' + this.soft, line: 'a "b", c' } }; }

  async ask(signal) {
    this.requests++;
    if (++this.flying > 1) this.wrong.push('One request at a time');
    if (!this.seen && !this.busy) this.wrong.push('A page that nobody sees asks for nothing');
    signal.addEventListener('abort', () => { this.flying--; });
    try {
      const had = this.shown, answer = this.net === 'up' && (this.signedIn ? this.server.answer(this.state(), had?.at) : 401);
      if (this.slow === 'replies') await new Promise((go) => this.late.push(go));
      else await null;
      if (signal.aborted) return;
      if (answer === 401) this.asked = false;
      if (typeof answer !== 'string') return;
      const state = catchUp(had, JSON.parse(answer));
      if (state.loud < (had?.loud ?? 0)) this.wrong.push('The page never goes back in time');
      if (state.same !== 'x' || !state.agent) this.wrong.push('The page has all of the state');
      this.shown = state;
      return state.at;
    } finally {
      if (!signal.aborted) this.flying--;
    }
  }
  listen(told, signal) {
    if (this.lines.some((l) => l.open && !l.signal.aborted)) this.wrong.push('One line at a time');
    if (!this.seen) this.wrong.push('A page that nobody sees has no line');
    return new Promise((ended, failed) => {
      if (this.net !== 'up' || !this.signedIn) return failed(Error('no'));
      const { server } = this, line = { signal, open: true, stops: [], end: () => { if (line.open) { line.open = false; for (const stop of line.stops) stop(); ended(); } } };
      this.lines.push(line);
      signal.addEventListener('abort', () => line.end());
      const send = (text) => {
        const arrive = () => { // also when the page has given up the line meanwhile
          if (line.dead) return;
          this.missed = false;
          for (const l of text.trim().split('\n')) told(JSON.parse(l)[1]);
        };
        if (line.dead) return;
        if (this.loses) [this.loses, this.missed] = [false, true];
        else if (this.slow === 'pushes') this.late.push(arrive);
        else queueMicrotask(arrive);
      };
      const watching = {};
      server.open({ writeHead() {}, flushHeaders() {}, write: send, end: () => line.end(), once: (what, stop) => line.stops.push(stop) },
        { alive: () => this.signedIn, watch: (stop) => { watching.stop = stop; return () => { delete watching.stop; }; } });
      line.watching = watching;
    });
  }
  arrive() { for (const go of this.late.splice(0).reverse()) go(); } // the latest first, which is the worst
  async pass(ms) {
    for (let left = ms; left > 0; left -= 1000) {
      this.clock += 1000;
      mock.timers.tick(1000);
      await settle();
      const works = this.net === 'up' && this.signedIn && this.asked && this.seen && !this.slow && !this.late.length && !this.missed && this.lines.some((l) => l.open && !l.dead);
      this.calm = works ? this.calm + 1000 : 0;
      if (this.calm >= 2000 && !upToDate(this)) this.wrong.push('With a line that works, the page hears of everything at once');
      if (!this.signedIn && this.lines.some((l) => l.open && !l.dead)) this.wrong.push('A line ends with the session');
    }
  }
}

const EVENTS = {
  'something changes': (r) => { r.loud++; r.calm = 0; },
  'only a time changes': (r) => { r.soft++; },
  'a second passes': (r) => r.pass(1000),
  'half a minute passes': (r) => r.pass(31_000),
  'the next push gets lost': (r) => { r.loses = true; },
  'pushes take long': (r) => { r.slow = 'pushes'; },
  'replies take long': (r) => { r.slow = 'replies'; },
  'what is late arrives': (r) => { r.slow = null; r.arrive(); },
  'the network dies without a word': (r) => { r.net = 'down'; for (const line of r.lines) line.dead = true; }, // and nobody hears of its end
  'the network is back': (r) => { r.net = 'up'; },
  'the device says that it is on another network': (r) => { Object.assign(r, { net: 'up', late: [], slow: null }); r.page.renew(); }, // what was under way never arrives
  'the lines break': (r) => { for (const line of r.lines) line.end(); },
  'the server starts again': (r) => { r.boot(); for (const line of r.lines) line.end(); },
  'nobody looks any more': (r) => { if (r.seen) { r.seen = false; r.page.sleep(); } },
  'the player is back': (r) => { if (!r.seen) { r.seen = true; for (let n = 0; n < 3; n++) r.page.wake(); } }, // visibilitychange, pageshow, focus
  'the window gets the focus': (r) => { if (r.seen) r.page.wake(); },
  'the session ends': (r) => { r.signedIn = false; for (const line of r.lines) line.watching?.stop?.(); },
  'the session ends in another program': (r) => { r.signedIn = false; },
  'the player signs in': (r) => { if (!r.asked) { r.signedIn = r.asked = true; if (r.seen) r.page.poll(); } }, // the page has noticed by then
  'something of the player is on its way': (r) => { r.busy = true; r.page.plan(); },
  'it has arrived': (r) => { r.busy = false; r.page.plan(); },
};
async function begin() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const road = new Road();
  road.page.poll();
  await settle();
  return road;
}
async function happen(road, name) {
  const was = road.seen;
  await EVENTS[name](road);
  await settle();
  if (!road.seen && road.lines.some((l) => l.open)) road.wrong.push('A page that nobody sees has no line');
  if (name === 'the session ends' && road.lines.some((l) => l.open && !l.dead)) road.wrong.push('A line ends with the session');
  if (name === 'the player is back' && was === false && road.net === 'up' && road.signedIn && road.asked && road.slow !== 'replies' && !upToDate(road)) road.wrong.push('The page is up to date as soon as it is back');
  return road.wrong;
}
/** Everything works again. The page has to catch up by itself, then be quiet, and then hear of the next change at once. */
async function heal(road) {
  road.loses = false;
  Object.assign(road, { net: 'up', slow: null });
  road.arrive();
  for (const name of ['it has arrived', 'the player is back']) await happen(road, name);
  await road.pass(61_000); // by then the page knows whether it has to sign in, also when nobody had answered for long and nothing says that the network is back
  await happen(road, 'the player signs in');
  await road.pass(100_000); // a line that has died is given up after half a minute, and another one tried a minute later at most
  if (!upToDate(road)) road.wrong.push('The page catches up');
  if (road.shown?.agent.updatedAt !== 'T' + road.soft) road.wrong.push('Times catch up as well');
  if (road.lines.filter((l) => l.open).length !== 1) road.wrong.push('There is a line again');
  const { requests } = road;
  await road.pass(25_000);
  if (road.requests > requests) road.wrong.push(`Nobody asks while nothing is new: ${road.requests - requests} requests`);
  road.loud++;
  await road.pass(1000);
  if (!upToDate(road)) road.wrong.push('The page hears of a change at once');
  if (road.requests !== requests + 1) road.wrong.push(`One change is asked for once: ${road.requests - requests} requests`);
  return road.wrong;
}
async function breaks(steps) {
  const road = await begin();
  for (const name of steps) if ((await happen(road, name)).length) return road.wrong;
  return heal(road);
}
async function check(steps, wrong) {
  if (!wrong.length) return;
  const rule = wrong[0].split(':')[0];
  for (let n = 0; n < steps.length;) {
    const fewer = steps.toSpliced(n, 1);
    if ((await breaks(fewer)).some((w) => w.split(':')[0] === rule)) steps = fewer;
    else n++;
  }
  assert.fail(`${wrong[0]}\n${steps.map((s, n) => `  ${n + 1}. ${s}`).join('\n')}`);
}
test.afterEach(() => mock.timers.reset());

test('what is newer, also after a restart', () => {
  assert.ok(isNewer('a.10', 'a.9') && isNewer('b.1', 'a.9') && isNewer('a.1', null));
  assert.ok(!isNewer('a.9', 'a.9') && !isNewer('a.8', 'a.9'));
});

test('a page gets only the parts that are new to it', () => {
  const news = openNews({ state: async () => ({}) }), state = { now: 1, towns: [1], cards: [{ id: 'a', updatedAt: 'x', line: 'says "no", twice' }], gone: undefined };
  const all = JSON.parse(news.answer(state));
  assert.deepEqual(all, { at: all.at, now: 1, towns: [1], cards: state.cards });
  assert.deepEqual(JSON.parse(news.answer({ ...state, now: 2 }, all.at)), { at: all.at, now: 2, since: all.at }, 'the time alone is no news');
  const some = JSON.parse(news.answer({ ...state, now: 3, towns: [1, 2] }, all.at));
  assert.deepEqual(some, { at: some.at, now: 3, since: all.at, towns: [1, 2] });
  assert.deepEqual(catchUp(all, some), { at: some.at, now: 3, since: all.at, towns: [1, 2], cards: state.cards });
  for (const odd of ['other.1', all.at.replace('.1', '.99'), '"', '__proto__', all.at + '"']) assert.equal(JSON.parse(news.answer(state, odd)).since, undefined, odd);
});

test('Governors can skip trades, then Map gets them without dropping other news or replaying history', () => {
  const news = openNews({ state: async () => ({}) });
  const state = { now: 1, towns: [1], trades: [{ id: 'a' }], decisions: [{ id: 'keep', text: 'Settled decision' }] };
  const full = JSON.parse(news.answer(state));
  const first = JSON.parse(news.answer(state, null, 'omit'));
  assert.deepEqual(first, { at: full.at, now: 1, towns: state.towns, decisions: state.decisions });
  const changed = { ...state, now: 2, trades: [{ id: 'a' }, { id: 'b' }] };
  const lean = JSON.parse(news.answer(changed, first.at, 'omit'));
  assert.equal(lean.trades, undefined);
  const map = JSON.parse(news.answer(changed, lean.at, 'all'));
  assert.deepEqual(map, { at: lean.at, since: lean.at, now: 2, trades: changed.trades });
  assert.deepEqual(JSON.parse(news.answer(changed, full.at)).trades, changed.trades, 'the other tab still gets its update');
  assert.equal(JSON.parse(news.answer(changed, map.at)).trades, undefined, 'ordinary deltas resume');
  assert.deepEqual(JSON.parse(openNews({ state: async () => ({}) }).answer(changed, map.at, 'all')).trades, changed.trades);
});

test('a page on a thin line gets the cards first, then the rest, and whole what its copy lacks', () => {
  const news = openNews({ state: async () => ({}) }), state = { now: 1, land: 'coast', towns: [1], decisions: [1], messages: [1], usage: true }, get = (state, since, how) => JSON.parse(news.answer(state, since, undefined, how));
  const { at } = get(state), now = { ...state, now: 2, towns: [1, 2], decisions: [1, 2] };
  const cards = get(now, at, { only: 'cards' });
  assert.deepEqual(cards, { at: cards.at, now: 2, since: at, partial: true, land: 'coast', decisions: [1, 2] });
  assert.deepEqual(get(now, at, { cards: cards.at }), { at: cards.at, now: 2, since: at, towns: [1, 2] }, 'the cards do not come twice');
  const later = get({ ...now, messages: [1, 2] }, at, { cards: cards.at, whole: ['usage', ''] });
  assert.deepEqual([later.towns, later.messages, later.decisions, later.usage], [[1, 2], [1, 2], undefined, true]);
  const fresh = get(now, 'other.3', { only: 'cards' });
  assert.deepEqual([fresh.since, fresh.partial, fresh.decisions, fresh.messages, fresh.towns], [undefined, true, [1, 2], [1], undefined], 'after a restart all of the cards');
});

test('while nobody answers it is asked less and less often, and at once when there is a reason', async () => {
  const road = await begin();
  await happen(road, 'something of the player is on its way');
  await happen(road, 'the network dies without a word');
  const { requests } = road;
  for (let n = 0; n < 20; n++) await road.pass(30_000);
  assert.ok(road.requests - requests <= 20, `${road.requests - requests} requests in ten minutes`);
  road.net = 'up';
  road.page.nudge(); // he touches the page
  await settle();
  await road.pass(1);
  assert.ok(road.shown.at);
  assert.equal((await heal(road)).length, 0);
});

test('on a thin line many changes are asked for together', async () => {
  const road = await begin();
  await road.pass(40_000);
  road.thin = true;
  const { requests } = road;
  for (let n = 0; n < 60; n++) {
    road.loud++;
    await road.pass(2000);
  }
  assert.ok(road.requests - requests <= 5, `${road.requests - requests} requests in two minutes`);
  await road.pass(31_000);
  assert.ok(upToDate(road));
});

/** Orders of things that chance seldom finds. */
const TRICKY = [
  ['something changes while the page is still being answered', 'replies take long', 'something changes', 'a second passes', 'something changes', 'a second passes', 'what is late arrives'],
  ['a word from the line before comes after the next one is open', 'pushes take long', 'something changes', 'a second passes', 'nobody looks any more', 'the player is back', 'what is late arrives', 'the network dies without a word'],
  ['the player leaves and comes back while an answer is on its way', 'replies take long', 'something changes', 'a second passes', 'nobody looks any more', 'something changes', 'the player is back', 'what is late arrives'],
];
for (const [what, ...steps] of TRICKY) test(what, async () => assert.deepEqual(await breaks(steps), []));

test(`no ${DEPTH} things in a row leave a page behind, or make it ask in vain`, async (t) => {
  const seen = new Set(), names = Object.keys(EVENTS);
  let front = [[]], played = 0;
  for (let depth = 1; depth <= DEPTH; depth++) {
    const next = [];
    for (const steps of front) for (const name of names) {
      const now = [...steps, name], road = await begin();
      for (const step of now) await happen(road, step);
      played++;
      await check(now, road.wrong);
      const open = road.lines.filter((l) => l.open).length;
      const sign = JSON.stringify([road.net, road.signedIn, road.asked, road.seen, road.busy, road.slow, road.loses, road.late.length, open, road.lines.at(-1)?.dead, road.missed, road.flying, road.loud - (road.shown?.loud ?? 0), road.soft - Number(road.shown?.agent.updatedAt.slice(1) ?? 0), road.clock > 0]);
      if (seen.has(sign)) continue;
      seen.add(sign);
      next.push(now);
      await check(now, await heal(road));
    }
    front = next;
  }
  t.diagnostic(`${played} plays, ${seen.size} different worlds`);
});

test(`nor do ${WALKS} long walks`, async () => {
  let seed = 5;
  const names = Object.keys(EVENTS), pick = () => { seed = (seed * 48271) % 2147483647; return names[seed % names.length]; };
  for (let n = 0; n < WALKS; n++) {
    const road = await begin(), steps = [];
    while (steps.length < LENGTH && !road.wrong.length) {
      steps.push(pick());
      await happen(road, steps.at(-1));
    }
    await check(steps, road.wrong.length ? road.wrong : await heal(road));
  }
});
