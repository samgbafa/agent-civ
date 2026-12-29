import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { LIST, MAP, address, createRouter, historyAt, inboxAt, parse, reportsAt, researchAt, up, visitAt } from './public/hud/route.js';

/** A browser's history: entries with an address and what the page left there. Going back takes a moment, as in a real one. */
function browser(hash = '', keep = new Map()) {
  let entries = [{ hash, state: null }], at = 0, router = null;
  const seen = [];
  const url = (to) => (to.includes('#') ? to.slice(to.indexOf('#')) : '');
  const location = { pathname: '/', search: '?demo', get hash() { return entries[at].hash; } };
  const history = {
    get state() { return entries[at].state; },
    pushState(state, _, to) { entries = [...entries.slice(0, at + 1), { hash: url(to), state }]; at++; },
    replaceState(state, _, to) { entries[at] = { hash: url(to), state }; },
    go(steps) { queueMicrotask(() => { if (at + steps >= 0) { at += steps; router.moved(); } }); },
  };
  const load = (left, cameFromMap) => {
    router = createRouter({ history, location, keep: { get: (k) => keep.get(k), set: (k, v) => keep.set(k, v) }, changed: (place) => seen.push(address(place)) });
    router.start(left, cameFromMap);
    return router;
  };
  return { load, back: async () => { history.go(-1); await null; }, trail: () => entries.map((e) => e.hash), at: () => at, here: () => entries[at].hash, seen, keep };
}
const talk = { ...LIST, id: 'town-1' }, about = { ...talk, page: 'about' }, worker = { ...talk, page: 'worker', agent: 'a/b' };
let phone;
beforeEach(() => { phone = browser(); });

test('every place has an address that leads back to it, and a broken one leads to the map', () => {
  for (const place of [MAP, LIST, talk, about, { ...talk, page: 'directions' }, worker, { ...LIST, page: 'messages' }, { ...LIST, page: 'recordings' }, { ...LIST, page: 'advisors' }, visitAt('advisor-1', 'visit-1'), inboxAt(), inboxAt('a/b')]) assert.deepEqual(parse(address(place)), place);
  assert.deepEqual([parse('#map'), parse('#nonsense'), parse('#governors/%E0%A4%A')], [MAP, MAP, MAP]);
  assert.deepEqual([parse('#governors/'), parse('#governors/town-1/worker'), parse('#governors/town-1/else')], [LIST, talk, talk]);
  assert.deepEqual(up({ ...talk, page: 'directions' }), about);
  assert.deepEqual([worker, about, talk, { ...LIST, page: 'messages' }, inboxAt('a'), inboxAt()].map(up), [about, talk, LIST, LIST, inboxAt(), LIST]);
});

test('History and its details have direct links and lead back to the inbox', () => {
  assert.deepEqual(parse(address(historyAt())), historyAt());
  assert.deepEqual(parse(address(historyAt('a/b'))), historyAt('a/b'));
  assert.deepEqual(up(historyAt('a/b')), historyAt());
  assert.deepEqual(up(historyAt()), inboxAt());
});

test('started anew while a link was open, the page begins where the player was, and a reload stays where it is', () => {
  const anew = browser('', new Map([['place', 'decisions']]));
  anew.load().start('#governors/town-1');
  assert.equal(anew.here(), '#governors/decisions', 'only the first start decides');
  const other = browser('#governors/decisions');
  const router = other.load(address(talk));
  assert.deepEqual([other.here(), other.trail().length], [address(talk), 1]);
  router.up();
  assert.equal(other.here(), '#governors');
});

test('Back retraces the way, and the arrow and the switch do not pile up entries', async () => {
  const router = phone.load();
  router.go(LIST);
  router.go(talk);
  router.go(about);
  assert.deepEqual(phone.trail(), ['', '#governors', '#governors/town-1', '#governors/town-1/about']);
  router.up();
  await null;
  await phone.back();
  assert.equal(phone.here(), '#governors');
  router.go(MAP); // where the player came from
  await null;
  assert.deepEqual([phone.here(), phone.at()], ['', 0]);
  for (let n = 0; n < 5; n++) {
    router.go(LIST);
    router.go(MAP);
    await null;
  }
  assert.deepEqual([phone.at(), phone.trail().length], [0, 2]);
});

test('from a visit, the arrow leads back to the town or the advisor that led there', async () => {
  const router = phone.load(), visit = visitAt('advisor-1', 'visit-1');
  router.go(about);
  router.go(visit);
  router.up();
  await null;
  assert.equal(phone.here(), '#governors/town-1/about');
  phone = browser('#governors/advisor-1/visit/visit-1');
  phone.load().up();
  assert.equal(phone.here(), '#governors/advisor-1/about');
});

test('from an address that was opened directly, the arrow leads up without a loop', async () => {
  phone = browser('#governors/town-1');
  const router = phone.load();
  router.up();
  assert.deepEqual(phone.trail(), ['#governors']);
});

const EVERY = { talk, about, worker, visit: visitAt('advisor-1', 'visit-1'), 'an advisor': { ...LIST, id: 'advisor-1' }, 'the chancellor': { ...LIST, id: 'chancellor' }, 'waiting for you': inboxAt(), 'a card': inboxAt('d1'), reports: reportsAt(), 'a report': reportsAt('r1'), research: researchAt(), 'one question': researchAt('q1'), history: historyAt(), 'an old card': historyAt('d1'),
  ...Object.fromEntries(['held', 'messages', 'recordings', 'compute', 'prepared', 'advisors'].map((page) => [page, { ...LIST, page }])) };

test('whatever is opened from the map leads back to the map, and what is opened from the list to the list', async () => {
  for (const [name, place] of Object.entries(EVERY)) {
    phone = browser();
    let router = phone.load();
    router.go(place);
    router = phone.load(); // a reload changes nothing
    router.go(MAP);
    await null;
    assert.deepEqual([phone.here(), phone.at()], ['', 0], name + ': the map is one step back');
    router.go(place);
    const again = phone.load();
    again.up();
    await null;
    assert.deepEqual([phone.here(), phone.at()], ['', 0], name + ', from the map');
    again.go(LIST);
    again.go(place);
    for (let n = 0; n < 4 && phone.here() !== '#governors'; n++) again.up(), await null;
    assert.equal(phone.here(), '#governors', name + ', from the list');
  }
});

test('after several steps inside, the way up still ends on the map, and Back goes there step by step', async () => {
  for (const way of [[inboxAt(), inboxAt('d1'), talk, about], [researchAt(), researchAt('q1'), researchAt('q2'), researchAt('q3')], [talk, worker, visitAt('advisor-1', 'visit-1'), reportsAt('r1')], [historyAt('d1'), { ...LIST, id: 'town-2' }]]) {
    phone = browser();
    let router = phone.load();
    for (const place of way) router.go(place);
    for (let n = 0; n < 9 && phone.here(); n++) {
      router.up();
      await null;
      assert.notEqual(phone.here(), '#governors', address(way.at(-1)));
      router = phone.load();
    }
    assert.deepEqual([phone.here(), phone.at()], ['', 0], address(way.at(-1)));
    for (const place of way) router.go(place);
    for (let n = 0; n < way.length; n++) await phone.back();
    assert.equal(phone.here(), '');
  }
});

test('one thing after the other in place of the last leads back to where the player began', async () => {
  const router = phone.load();
  router.go(inboxAt('d1'));
  router.replace(inboxAt('d2'));
  router.replace(talk);
  router.up();
  await null;
  assert.deepEqual([phone.here(), phone.at()], ['', 0]);
});

test('from the map to the list and on, the way up ends at the list', async () => {
  const router = phone.load();
  for (const place of [inboxAt('d1'), LIST, talk, about]) router.go(place);
  for (const place of [talk, LIST]) {
    router.up();
    await null;
    assert.equal(phone.here(), address(place));
  }
});

test('an app that was started anew still knows that the player had come from the map', async () => {
  for (const [cameFromMap, home] of [[true, ''], [false, '#governors']]) {
    phone = browser();
    const router = phone.load(address(researchAt('q1')), cameFromMap);
    router.go(talk);
    for (let n = 0; n < 4 && phone.here() !== home; n++) router.up(), await null;
    assert.equal(phone.here(), home);
  }
});

test('from the inbox into a conversation, and from there to a plan, the arrow leads back the same way', async () => {
  const router = phone.load();
  for (const place of [LIST, inboxAt(), talk, inboxAt('d1')]) router.go(place);
  for (const place of [talk, inboxAt(), LIST]) {
    router.up();
    await null;
    assert.equal(phone.here(), address(place));
  }
  assert.equal(phone.at(), 1);
});

test('Back from a conversation opened from a History card returns to that card', async () => {
  const router = phone.load(), card = historyAt('d1');
  for (const place of [LIST, inboxAt(), historyAt(), card, talk]) router.go(place);
  router.up();
  await null;
  assert.equal(phone.here(), address(card));
});

test('Back from a report opened in History returns through History to the reports feed', async () => {
  const router = phone.load();
  for (const place of [LIST, reportsAt(), historyAt(), reportsAt('read')]) router.go(place);
  for (const place of [historyAt(), reportsAt()]) {
    router.up();
    await null;
    assert.equal(phone.here(), address(place));
  }
});

test('Back from a conversation opened from a report returns to the report', async () => {
  const router = phone.load(), detail = reportsAt('read');
  for (const place of [LIST, reportsAt(), detail, talk]) router.go(place);
  router.up();
  await null;
  assert.equal(phone.here(), address(detail));
});

test('a fresh launch resumes the last feed without opening an old card', () => {
  const router = phone.load();
  for (const feed of [inboxAt(), reportsAt()]) {
    router.go(feed);
    const fresh = browser('', phone.keep);
    fresh.load();
    assert.equal(fresh.here(), address(feed));
    fresh.load().up();
    assert.equal(fresh.here(), address(LIST));
    const deepLink = browser(address(talk), phone.keep);
    deepLink.load();
    assert.equal(deepLink.here(), address(talk));
  }
  router.go(inboxAt('answered-or-old'));
  const fresh = browser('', phone.keep);
  fresh.load();
  assert.equal(fresh.here(), address(LIST));
});

test('what waits for the arrival runs there, also when the way is a step back that ends elsewhere', async () => {
  const router = phone.load(), told = [];
  router.go(LIST);
  router.replace(talk); // a wide screen never shows the list alone
  router.go(about);
  router.go(MAP, () => told.push(address(router.place)));
  assert.deepEqual(told, ['']);
  await phone.back();
  router.replace(worker); // the entry that `about` thinks it came from is another one now
  router.go(about, () => told.push(address(router.place)));
  router.go(worker, () => told.push(address(router.place)));
  assert.equal(told.length, 2, 'not before the browser is there');
  await null;
  assert.equal(told.at(-1), address(worker));
});

test('the device remembers which half was open, a reload stays, and an address wins', () => {
  phone.load().go(LIST);
  const again = browser('', phone.keep); // opened anew, without an address
  again.load();
  assert.equal(again.here(), '#governors');
  again.load().go(talk);
  again.load(); // a reload
  assert.equal(again.here(), '#governors/town-1');

  const linked = browser('#map', phone.keep);
  linked.load();
  assert.deepEqual([linked.here(), phone.keep.get('place')], ['', 'map']);
  const later = browser('', phone.keep);
  later.load();
  assert.equal(later.here(), '');
});
