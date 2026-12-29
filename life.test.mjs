// reads: public/
// Plays through the life of a card, and checks after every step what docs/life.md promises. A broken rule comes back as the steps
// that break it. CIV_WALKS and CIV_DEPTH look further than there is time for in every run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Life, DAY, HOUR, QUESTION, SECOND, asked, cards, game, lab, mail, outbox, sound } from './life-lab.mjs';
import { PHASES, asksPlayer, become, forLater, inInbox, isOver, letterLife, onDevice, onServer, reportLife, voiceLife } from './public/hud/life.js';

const { performance } = globalThis, NOW = 1_800_000_000_000;
const WALKS = Number(process.env.CIV_WALKS ?? 350), LENGTH = 14, DEPTH = Number(process.env.CIV_DEPTH ?? 2);

// ---- What each state means

const open = { kind: 'question', state: 'open', terms: 'now', options: [{ id: '1', label: 'Red' }, { id: '2', label: 'Blue' }], reason: null, answer: null };
const answered = (delivery, more) => ({ ...open, state: 'answered', answer: { option: '1', messageId: 'm1', delivery }, ...more });
/** The phase, whose turn it is, where it stands and what can be done, in one line. */
const line = (life) => [life.phase, asksPlayer(life) ? 'asks' : isOver(life) ? 'over' : '-', forLater(life) ? 'later-list' : inInbox(life) ? 'inbox' : 'history', ...life.can].join(' ');

test('what the server says of a card', () => {
  for (const [d, says, more] of [
    [open, 'open asks inbox answer comment aside'],
    [open, 'open asks inbox answer comment aside later', { now: NOW }],
    [{ ...open, laterUntil: NOW + 100 }, 'later - later-list bringNow', { now: NOW }],
    [{ ...open, laterUntil: NOW }, 'open asks inbox answer comment aside later', { now: NOW }],
    [{ ...open, deadline: { at: NOW + HOUR }, laterUntil: NOW + HOUR }, 'open asks inbox answer comment aside', { now: NOW }],
    [{ ...open, kind: 'permission', laterUntil: NOW + HOUR }, 'open asks inbox answer', { now: NOW }],
    [{ ...open, kind: 'permission' }, 'open asks inbox answer'],
    [answered('waiting'), 'waiting - history takeBack'],
    [answered('sending'), 'waiting - history'],
    [answered('checking'), 'waiting - history'],
    [answered('refused'), 'refused asks inbox send anew', { reason: 'Paseo did not take it' }],
    [answered('refused', { reason: 'It was asked anew', replacedBy: 'd2' }), 'refused asks inbox next understood'],
    [answered('refused', { kind: 'plan', former: 'Ada' }), 'refused asks inbox anew'],
    [answered('unsure'), 'unsure asks inbox send anew'],
    [answered('unsure', { moot: true, reason: 'It was answered in the conversation' }), 'unsure asks inbox understood'],
    [answered('old'), 'old asks inbox send anew'],
    [answered('refused', { moot: true, reason: 'It was answered in the conversation' }), 'late over history'],
    [{ ...open, state: 'withdrawn', earlier: { messageId: 'm1', text: 'Red' } }, 'late over history'],
    [{ ...open, state: 'withdrawn', earlier: { messageId: 'm1', text: 'Red', arrived: true } }, 'closed over history'],
    [answered('delivered'), 'settled over history change'],
    [answered('delivered', { fixed: true }), 'settled over history'],
    [answered('delivered', { kind: 'permission' }), 'settled over history'],
    [answered('delivered'), 'settled over history', { hears: false }],
    [answered(null), 'settled over history change'],
    [{ ...open, state: 'outdated', replacedBy: 'd2' }, 'closed over history next'],
  ]) assert.equal(line(onServer(d, more)), says);
});

test('what this device knows of a card comes first, until the server confirms it', () => {
  const mine = (more, given) => ({ id: 'm2', state: 'waiting', body: { decisions: [{ id: 'd1', option: '2', shown: 'now', ...given }] }, ...more });
  for (const [d, m, says, more] of [
    [open, mine({ until: NOW + 1 }), 'resting - inbox undo'],
    [answered('delivered'), mine({ until: NOW + 1 }, { change: true }), 'resting - inbox undo'],
    [open, mine({ until: NOW }), 'leaving - history takeBack'],
    [open, mine({ tried: true, until: NOW }), 'held asks inbox takeBack', { held: true }],
    [{ ...open, kind: 'permission' }, mine({ tried: true }), 'leaving - history'],
    [open, mine({ tried: true, dropping: true }), 'returning - inbox'],
    [answered('waiting'), mine({ id: 'm1', tried: true }), 'waiting - history takeBack'], // only the reply has not come yet
    [open, mine({ state: 'old', confirm: true }), 'confirm asks inbox send putBack'],
    [open, mine({ state: 'old', confirm: true }, { shown: 'before' }), 'confirm asks inbox putBack'],
    [answered('delivered'), mine({ state: 'old', confirm: true }), 'late over history insist'],
    [open, mine({ state: 'refused', reason: 'No' }), 'refused asks inbox send anew'],
    [open, mine({ state: 'refused', reason: 'It has changed since you read it' }), 'refused asks inbox anew'],
    [answered('delivered'), mine({ state: 'refused' }), 'late over history insist'],
    [answered('delivered', { options: [{ id: '2', label: 'Green' }] }), { ...mine({ state: 'refused' }), choice: { id: '2', label: 'Blue' } }, 'late over history'], // the ID means something else now
    [{ ...open, state: 'withdrawn' }, mine({ state: 'refused' }), 'late over history'],
    [answered('refused'), mine({ state: 'refused' }), 'refused asks inbox send anew'], // nor did the other one arrive
    [answered('delivered'), mine({ state: 'refused' }, { change: true }), 'refused asks inbox insist leave'],
  ]) assert.equal(line(onDevice(d, onServer(d), m, { now: NOW, ...more })), says);
});

test('reports are news, not decisions: read or unread, they can expire without a tap', () => {
  const cutoff = NOW + 100, base = { news: NOW, readTo: 0, doneTo: 0, until: cutoff };
  for (const [r, at, phase, can, archivedAt] of [
    [base, cutoff - 1, 'new', ['read', 'done']],
    [{ ...base, readTo: NOW }, cutoff - 1, 'read', ['done']],
    [base, cutoff, 'expired', [], cutoff],
    [{ ...base, readTo: NOW }, cutoff + 1, 'expired', [], cutoff],
    [{ ...base, until: null }, cutoff + 1, 'new', ['read', 'done']],
    [{ ...base, doneTo: NOW, doneAt: NOW }, cutoff - 1, 'done', ['bringBack'], NOW],
    [{ ...base, doneTo: NOW, doneAt: NOW }, cutoff, 'done', [], NOW],
  ]) {
    const life = reportLife(r, at);
    assert.deepEqual([life.phase, life.can, life.archivedAt, asksPlayer(life)], [phase, can, archivedAt, false]);
  }
});

test('how a recording stands: what became of its message counts, and "not sent" is only said of words that nobody has', () => {
  const r = { live: false, elsewhere: false, here: false, safe: true, trouble: null, sent: null, partly: null, done: true, text: 'Go ahead' };
  const waiting = { phase: 'waiting' }, stuck = { phase: 'refused' }, arrived = { phase: 'settled' };
  for (const [more, says, options] of [
    [{ live: true, here: true, done: false }, 'coming - history'], [{ elsewhere: true, done: false }, 'coming - history'],
    [{ here: true, done: false, away: true }, 'coming - history'], // safe on this device, and goes on by itself
    [{ here: true, done: false, safe: false }, 'held asks inbox'], [{ here: true, done: false, trouble: 'The disk is full' }, 'held asks inbox'],
    [{ done: false }, 'coming - history'], [{ done: false, trouble: 'It could not be read' }, 'refused asks inbox retry'],
    [{ text: '' }, 'closed over history anew'], // nobody can be heard
    [{}, 'unsent asks inbox use anew'], [{}, 'boxed - inbox anew', { boxed: true }],
    [{}, 'leaving - history', { letters: [waiting] }], [{}, 'refused asks inbox', { letters: [stuck] }],
    [{ sent: 1 }, 'settled over history anew'], [{ partly: 'Ada' }, 'settled over history use anew'], [{ partly: 'Ada' }, 'boxed - inbox anew', { boxed: true }],
    [{}, 'unsent asks inbox use anew', { letters: [arrived] }], // the server has compared: none of its words were in it
  ]) assert.equal(line(voiceLife({ ...r, ...more }, options)), says);
});

test('how other words stand, on the device and on the server', () => {
  for (const [m, says, more] of [
    [{ state: 'waiting', until: NOW + 1 }, 'resting - inbox undo', { here: true }], [{ state: 'waiting' }, 'leaving - history takeBack', { here: true }],
    [{ state: 'waiting' }, 'held asks inbox takeBack', { here: true, held: true }], [{ state: 'waiting', dropping: true }, 'returning - inbox', { here: true }],
    [{ state: 'waiting' }, 'waiting - history takeBack'], [{ state: 'checking' }, 'waiting - history'], [{ state: 'delivered' }, 'settled over history'],
    [{ state: 'unsure' }, 'unsure asks inbox send anew leave'],
  ]) assert.equal(line(letterLife(m, { now: NOW, ...more })), says);
  assert.throws(() => become('carried', 'delivered', 'waiting'), /cannot go/, 'what has arrived never leaves again');
});

// ---- What can happen

const NEWS = {
  'the governor asks it anew': (life) => { life.pause(); life.say(asked(`The door has aged ${life.talk.length} years.`)); },
  'the governor adds something below it': (life) => { if (life.talk.at(-1).role === 'assistant') life.say('One more thing: the paint is wet.'); },
  'the governor withdraws it': (life) => { life.pause(); life.say(`Withdrawn: ${QUESTION}`); },
  'the governor requests access': (life) => { if (life.requests.length < 2) life.ask(); },
  'a worker requests access': (life) => { if (life.requests.length < 2) life.ask('worker'); },
  'the governor withdraws the request': (life) => { const r = life.requests.findLast((r) => cards.isOpenApproval(r)); if (r) life.settle(r, 'withdrawn'); },
  'the governor calls it settled': (life) => { life.pause(); life.say(`Settled: ${QUESTION} Red`); },
};
const TROUBLE = {
  'Paseo goes away': (life) => { life.paseo = 'down'; },
  'Paseo is back': (life) => { life.paseo = 'well'; },
  'Paseo says no': (life) => { if (life.paseo === 'well') life.paseo = 'refuses'; },
  'Paseo takes one and does not say so': (life) => { if (life.paseo === 'well') life.paseo = 'swallows'; },
  'Paseo loses one': (life) => { if (life.paseo === 'well') life.paseo = 'drops'; },
  'Paseo takes one, and nobody can tell': (life) => { if (life.paseo === 'well') Object.assign(life, { paseo: 'swallows', readable: false }); },
  'Paseo loses one, and nobody can tell': (life) => { if (life.paseo === 'well') Object.assign(life, { paseo: 'drops', readable: false }); },
  'the conversation can be read again': (life) => { life.readable = true; },
  'the line breaks': (life) => { life.line = 'down'; game.line = 'down'; },
  'the page says that there is no connection': (life) => { life.line = game.line = 'down'; if (!lab.away) { lab.away = true; outbox.strand(); } },
  'the line is back': (life) => { life.line = 'up'; game.line = 'up'; lab.away = false; },
  'the next reply gets lost': (life) => { if (life.line === 'up') life.line = 'deaf'; },
  'the server starts again': (life) => life.boot(),
  'the server dies before it has saved the card': (life) => { life.dies = true; },
};
const TIME = {
  'the page looks': (life) => life.look(),
  'six seconds pass': (life) => { lab.clock += 6 * SECOND; outbox.pump(); },
  'the page is left': () => { outbox.release(); },
  'eleven minutes pass': () => { lab.clock += 660 * SECOND; outbox.pump(); },
  'more than an hour passes': () => { lab.clock += HOUR + 60 * SECOND; outbox.pump(); },
  'ten hours pass': () => { lab.clock += 10 * HOUR; outbox.pump(); },
  'more than a day passes': () => { lab.clock += DAY + 60 * SECOND; outbox.pump(); },
};
const elsewhere = {
  // What came back to a card stands in the box there too, and goes along.
  'another device answers': async (life) => {
    const d = life.s.decisions.findLast((d) => d.state === 'open'), text = d && [life.other.shift(), d.earlier?.text].filter(Boolean)?.join('\n') || null;
    text?.split('\n').forEach((t) => life.sentAgain.add(t)); // it can stand in the box of this device as well
    if (d) await life.act('decision/answer', { decisions: [{ id: d.id, option: '2', text, shown: life.desk.terms(d.id) }], voices: life.tape && text?.includes(life.tape.text) ? [life.tape.id] : [] }).catch(() => {});
  },
  'the player allows it at OpenKey': (life) => { const r = life.requests.find((r) => cards.isOpenApproval(r)); if (r) life.settle(r, 'granted'); },
  'another device takes the answer back': async (life) => {
    const d = life.s.decisions.findLast((d) => d.answer?.messageId && !d.answer.delivered), text = d?.answer.text;
    if (d && (await life.act('message/drop', { id: d.answer.messageId })).state === 'dropped' && text) life.other.push(text);
  },
};
/** What the player can do right now, by what life.js says of each card, comment and message. */
function offers(life) {
  const all = {};
  for (const [n, d] of cards.decisions().entries()) {
    const at = `card ${n + 1}: `, { can, phase } = cards.lifeOf(d), kept = (kind) => cards.draftOf(d).text ||= life.words(kind);
    const again = () => { if (phase === 'unsure') life.sentAgain.add(cards.saidOn(d)?.text); };
    const does = {
      answer: { ...(!life.tape && { 'say the answer': () => life.dictate(d, { all: true }), 'say more than goes out': () => life.dictate(d) }), 'tap Red': () => cards.answer(d, '1'), 'answer in words': () => { kept('Answer'); cards.answer(d); } },
      change: { 'change it to Blue': () => cards.answer(d, '2'), 'change it in words': () => { kept('Change'); cards.answer(d); } },
      comment: { ...(!life.tape && { 'say a comment': () => life.dictate(d, { comment: true }) }), comment: () => { cards.commentDraft(d).text ||= life.words('Comment'); cards.comment(d); } },
      aside: { 'put it aside': () => cards.putAside(d) },
      later: { 'put it off for an hour': async () => { await lab.post('decision/later', { id: d.id, shown: d.terms, delay: HOUR }).catch(() => {}); life.look(); } },
      bringNow: { 'bring it back now': async () => { await lab.post('decision/now', { id: d.id }).catch(() => {}); life.look(); } },
      send: { 'send it again': () => { again(); return cards.sendAgain(d); } }, insist: { insist: () => cards.insist(d) },
      leave: { 'leave it': () => { life.giveUp(cards.saidOn(d)?.text); return cards.forget(d); } },
      understood: { understood: () => { if (d.replacedBy && cards.decisionOf(d.replacedBy)) return cards.takeBack(d); life.giveUp(cards.saidOn(d)?.text); return cards.forget(d); } },
      next: {},
    };
    for (const what of can) for (const [name, go] of Object.entries(does[what] ?? { [what]: () => cards.takeBack(d) })) all[at + name] = go;
    for (const t of [...(d.talk ?? []).filter((t) => t.mine), ...cards.commentsOf(d)]) {
      const { can, phase } = cards.lifeOfComment(t), text = t.body?.text ?? t.text;
      if (can.includes('undo') || can.includes('anew')) all[at + 'take the comment back'] = () => cards.uncomment(d, t);
      if (can.includes('send')) all[at + 'send the comment again'] = () => { if (phase === 'unsure') life.sentAgain.add(text); return cards.sendCommentAgain(t); };
    }
  }
  for (const r of game.state.approvals) if (r.life.can.includes('deny')) all[`say no to ${r.id}`] = () => lab.post('approvals/deny', { id: r.id }).catch(() => {});
  for (const m of mail.messages()) if (cards.lifeOfLetter(m).can.includes('anew')) {
    all['edit the message'] = () => (m.here ? outbox.drop(m.id, 'say:' + life.agent) : outbox.reclaim(m, 'say:' + life.agent));
    all['send the message again'] = () => { if (m.state === 'unsure') life.sentAgain.add(m.body.prompt); return m.here ? outbox.again(m.id) : lab.post('message/again', { id: m.id }).catch(() => {}); };
  }
  all['write a message'] = () => mail.send('send', { agentId: life.agent, prompt: life.words('Message') }, []);
  return all;
}
const world = { ...NEWS, ...TROUBLE, ...TIME, ...elsewhere };

// ---- What has to hold

const texts = (value) => JSON.stringify(value ?? null);
/** How often a text has reached the governor. */
const arrivals = (life, text) => life.talk.filter((m) => m.words?.split('\n').includes(text)).length;
/** Rules that hold at every moment, also when the page has not looked for a while. */
function always(life) {
  const wrong = [], drafts = Object.keys(localStorage).filter((k) => k.startsWith('draft:') || k.startsWith('unsent:')).map((k) => localStorage[k]).join();
  const held = texts(life.other) + texts(outbox.all()) + drafts + texts(life.s.decisions) + texts(life.messages.view()) + texts(life.talk);
  for (const [text, fate] of life.written) {
    if (fate === 'kept' && !held.includes(text)) wrong.push(`Nothing the player wrote vanishes: "${text}" is nowhere`);
    if (arrivals(life, text) > 1 && !life.sentAgain.has(text)) wrong.push(`An answer arrives once: "${text}" came ${arrivals(life, text)} times`);
  }
  for (const d of cards.decisions()) if (!(cards.lifeOf(d).phase in PHASES)) wrong.push('An unknown phase: ' + cards.lifeOf(d).phase);
  return wrong;
}
/** Whether the question itself is closed, by what stands in the conversation and in the saved world. Nothing of life.js is used here. */
const isClosed = (life, d) => {
  const saved = life.s.decisions.find((o) => o.id === d.id);
  return ['withdrawn', 'outdated'].includes(saved.state) || saved.state === 'answered' && (!saved.answer.messageId || life.talk.some((m) => m.mark === saved.answer.messageId));
};
/** Rules for a page that has just looked. */
function upToDate(life) {
  const requests = game.state.approvals.filter((r) => ['waiting', 'open', 'missing'].includes(r.state)).map((r) => r.id);
  const wrong = [], waiting = cards.waiting().map((d) => d.id).sort(), all = [...requests, ...waiting].sort(), calls = cards.calls();
  const same = (name, ids) => { if (texts([...ids].sort()) !== texts(all)) wrong.push(`There is one number: ${name} has ${ids.length}, and ${all.length} wait`); };
  if (cards.waitingCount() !== all.length) wrong.push(`There is one number: the count is ${cards.waitingCount()}, and ${all.length} wait`);
  same('the list', [...requests, ...cards.orderedWaiting().map((d) => d.id)]);
  same('the conversation', cards.asked(cards.inTalkWith(life.agent)).map((it) => it.id));
  same('the town', cards.asked((it) => it.townId === 'town').map((it) => it.id));
  same('the big button', calls.filter(cards.isAsked).map((a) => a.approval ?? a.decision));
  if (calls.some((a) => !cards.isAsked(a) && a.type !== 'error')) wrong.push('Only what needs an answer is in the number');
  for (const d of cards.decisions()) {
    const m = cards.mineOf(d), { phase } = cards.lifeOf(d);
    if (waiting.includes(d.id) && !cards.needsCard(d)) wrong.push('What waits stands in the list');
    // Two exceptions, because the player still wants something: a change of their answer, and one that may have arrived.
    if (isClosed(life, d) && waiting.includes(d.id) && !m?.body.decisions?.[0].change && phase !== 'unsure') wrong.push(`A settled question never asks: it is ${phase}`);
  }
  // What is said of a recording is true: whether its words are in the conversation.
  if (life.tape) {
    const [r] = sound.tapes.all().filter((r) => r.id === life.tape.id), arrived = arrivals(life, life.tape.text) > 0, phase = r && sound.lifeOfTape(r).phase;
    if (!r && !arrived) wrong.push('What was said is true: the recording is gone, and its words are nowhere');
    if (arrived && ['unsent', 'held'].includes(phase)) wrong.push(`What is said of a recording is true: it is ${phase}, and its words have arrived`);
    if (!arrived && phase === 'settled') wrong.push('What is said of a recording is true: it is settled, and its words have not arrived');
    if (phase === 'leaving' && !mail.letters().length) wrong.push('What is said of a recording is true: it is leaving, and there is no message');
  }
  // Something that did not arrive is said in one place.
  const said = [...calls.flatMap((a) => a.messageId ?? []), ...cards.waiting().flatMap((d) => cards.mineOf(d)?.id ?? d.answer?.messageId ?? [])];
  if (new Set(said).size < said.length) wrong.push('What did not arrive is called for once');
  const drafts = Object.keys(localStorage).filter((k) => k.startsWith('draft:') || k.startsWith('unsent:')).map((k) => localStorage[k]).join();
  const shown = texts(life.other) + texts(outbox.all()) + drafts + texts(game.state.decisions) + texts(game.state.messages) + texts(life.talk);
  for (const [text, fate] of life.written) if (fate === 'kept' && !shown.includes(text)) wrong.push(`Nothing the player wrote vanishes: "${text}" is not on the page`);
  return wrong;
}
/** Everything works again and time passes. Whatever was under way has to end: it has arrived, or it is the player's turn. */
async function heal(life) {
  Object.assign(life, { line: 'up', paseo: 'well', readable: true, dies: false });
  game.line = 'up';
  lab.away = false;
  for (let n = 0; n < 5; n++) {
    lab.clock += 200 * SECOND;
    outbox.release();
    life.messages.start();
    await life.rest();
    await life.look();
    await life.rest();
  }
  await life.look();
  const wrong = [];
  for (const d of cards.decisions()) {
    const { phase } = cards.lifeOf(d);
    if (!asksPlayer({ phase }) && !isOver({ phase }) && !forLater({ phase })) wrong.push(`An answer arrives or comes back: it is ${phase} for good`);
    for (const t of d.talk ?? []) if (t.mine && !asksPlayer(cards.lifeOfComment(t)) && !isOver(cards.lifeOfComment(t))) wrong.push(`A comment arrives or comes back: it is ${t.state} for good`);
  }
  for (const m of mail.messages()) if (!asksPlayer(cards.lifeOfLetter(m)) && !isOver(cards.lifeOfLetter(m))) wrong.push(`A message arrives or comes back: it is ${m.state} for good`);
  if (outbox.waiting()) wrong.push('Nothing waits on the device for ever');
  return [...wrong, ...always(life), ...upToDate(life)];
}

const met = new Set(); // phases
/** One event, and what is wrong after it. */
async function happen(life, name) {
  const fresh = life.fresh, own = offers(life)[name], go = own ?? (() => world[name](life));
  life.refused = [];
  await go(life);
  await life.rest();
  life.messages.start(); // the server tries by itself every few seconds
  await life.rest();
  life.fresh = name === 'the page looks' && life.line === 'up';
  const wrong = always(life);
  // What a page offers that has just looked, the server accepts.
  if (own && fresh) for (const [path, status, message] of life.refused) wrong.push(`What is offered is accepted: "${name}" got ${status} from ${path}, ${message}`);
  if (life.fresh) wrong.push(...upToDate(life));
  for (const life of [...cards.decisions().map(cards.lifeOf), ...sound.tapes.all().map((r) => sound.lifeOfTape(r))]) met.add(life.phase);
  return wrong;
}
/** Plays these steps on a new world: { life, wrong }. at: the step after which something was wrong. */
async function play(steps, { to = steps.length } = {}) {
  const life = await new Life().open();
  life.fresh = true;
  for (const [n, name] of steps.slice(0, to).entries()) {
    if (!(name in world) && !(name in offers(life))) return { life, wrong: [], skipped: true };
    const wrong = await happen(life, name);
    if (wrong.length) return { life, wrong, at: n + 1 };
  }
  return { life, wrong: [] };
}
/** The fewest of these steps that still break the same rule. */
async function shortest(steps, rule) {
  const breaks = async (some) => {
    const { life, wrong, skipped } = await play(some), all = wrong.length || skipped ? wrong : await heal(life);
    life.close();
    return all.some((w) => w.split(':')[0] === rule);
  };
  for (let n = 0; n < steps.length;) {
    const fewer = steps.toSpliced(n, 1);
    if (await breaks(fewer)) steps = fewer;
    else n++;
  }
  return steps;
}
const found = new Map(); // rule -> the steps and what was wrong
async function judge(steps, wrong) {
  const rule = wrong[0].split(':')[0];
  if (found.has(rule)) return;
  found.set(rule, null);
  found.set(rule, `${wrong[0]}\n${(await shortest(steps, rule)).map((s, n) => `  ${n + 1}. ${s}`).join('\n')}`);
}
const report = () => assert.equal([...found.values()].join('\n\n'), '');

// ---- Looking for steps that break a rule

/** Two worlds are the same when nothing that matters differs: how each thing stands, and how old it is, roughly. */
function sign(life) {
  const names = new Map(), name = (id) => names.get(id) ?? names.set(id, 'n' + names.size).get(id), age = (at) => [6 * SECOND, 600 * SECOND, HOUR, DAY].findIndex((most) => lab.clock - at <= most);
  const d = (d) => [name(d.id), d.state, d.laterUntil > lab.clock, d.reason, d.moot?.state, d.after, d.edition, d.answer && [name(d.answer.messageId), d.answer.option, Boolean(d.answer.text), d.answer.delivered, Boolean(d.answer.before)],
    d.earlier && [d.earlier.arrived, d.earlier.uncertain], d.talk?.map((t) => [name(t.id), t.arrived, Boolean(t.reply)])];
  return texts([game.state.recordings.map((r) => [Boolean(r.sent), Boolean(r.partly)]), life.tape && cards.decisions().some((d) => cards.draftOf(d).voices?.length || cards.commentDraft(d).voices?.length), life.requests.map((r) => r.state), life.line, lab.away, life.paseo, life.readable, life.dies, life.fresh, life.s.decisions.map(d), game.state.decisions.map(d),
    outbox.all().map((m) => [name(m.id), m.path, m.state, m.confirm, m.away, m.tried, m.dropping, Boolean(m.receipt), Boolean(m.trouble), m.until > lab.clock, age(m.at), m.body.decisions?.[0].change, m.body.decisions?.[0].option]),
    JSON.parse(life.disk['messages.json'] ?? '{"messages":[]}').messages.map((m) => [name(m.id), m.state, m.reason, m.tries, age(m.at)]),
    Object.keys(localStorage).filter((k) => k.startsWith('draft:')).length, life.talk.map((m) => [m.role, m.mark && name(m.mark), m.turn])]);
}

/** Steps that broke a rule once, and what went wrong then. */
const BROKE = [
  ['the words of an answer that had come back were nowhere once the governor closed the card',
    'card 1: answer in words', 'the governor asks it anew', 'card 1: undo', 'card 1: answer in words', 'the governor calls it settled'],
  ['the same, when they were on their way', 'Paseo goes away', 'card 1: answer in words', 'six seconds pass', 'the page looks', 'the governor calls it settled', 'Paseo is back', 'the page looks'],
  ['an answer that was taken back on another device stayed on its way for ever', 'Paseo goes away', 'card 1: answer in words', 'six seconds pass', 'another device takes the answer back'],
  ['a card was put aside here and stayed open there', 'card 1: put it aside', 'Paseo goes away', 'another device answers', 'six seconds pass', 'another device takes the answer back'],
  ['an answer had arrived, and its words stood in the box again', 'card 1: answer in words', 'the next reply gets lost', 'six seconds pass', 'card 1: takeBack', 'the page looks', 'card 1: change it to Blue'],
  ['its words were lost with the reply that said it was taken back', 'Paseo goes away', 'card 1: answer in words', 'six seconds pass', 'the page looks', 'the next reply gets lost', 'card 1: takeBack'],
  ['a spoken answer came back without its recording, which was called unsent for ever',
    'card 1: say more than goes out', 'card 1: tap Red', 'Paseo goes away', 'six seconds pass', 'the page looks', 'the governor adds something below it', 'the page looks', 'Paseo is back', 'card 1: tap Red', 'six seconds pass', 'the page looks'],
  ['the same for a spoken comment', 'Paseo goes away', 'card 1: say a comment', 'card 1: comment', 'six seconds pass', 'the page looks', 'more than a day passes', 'Paseo is back', 'the page looks',
    'card 1: take the comment back', 'the page looks', 'card 1: comment', 'six seconds pass', 'the page looks'],
  ['the same for a comment', 'Paseo goes away', 'card 1: comment', 'six seconds pass', 'more than a day passes', 'Paseo is back', 'the page looks', 'the next reply gets lost', 'card 1: take the comment back'],
];
for (const [what, ...steps] of BROKE) test(what, async () => {
  const { life, wrong, skipped } = await play(steps), later = wrong.length || skipped ? wrong : await heal(life);
  life.close();
  assert.ok(!skipped, 'the player could do all of this');
  assert.deepEqual(later, []);
});

/** A flight: everything is written while the page says that there is no connection, and hours pass. before: what happens to the card meanwhile. */
async function flight(write, meanwhile = [], hours = ['ten hours pass']) {
  const { life, wrong, skipped } = await play(['the page says that there is no connection', ...write, 'six seconds pass', ...meanwhile, ...hours, 'the line is back', 'the page looks']);
  await life.rest();
  life.look();
  const later = wrong.length || skipped ? wrong : [...always(life), ...upToDate(life)];
  assert.ok(!skipped, 'the player could do all of this');
  assert.deepEqual(later, []);
  return life;
}
test('what was written on a flight goes out by itself and once, however long it was', async () => {
  const life = await flight(['card 1: answer in words', 'write a message', 'card 1: comment'].slice(0, 2));
  assert.deepEqual([...life.written.keys()].map((text) => arrivals(life, text)), [1, 1]);
  assert.deepEqual([outbox.all(), cards.waitingCount(), cards.leftBehind()], [[], 0, []], 'and nobody is asked');
  life.close();
  // Taken back in the air, for certain: nothing had been tried.
  const other = await flight(['card 1: answer in words', 'six seconds pass', 'card 1: takeBack', 'card 1: tap Red']);
  assert.equal(other.s.decisions[0].answer.option, '1');
  other.close();
});
test('an answer from a flight whose card has changed or is closed comes back, in one place', async () => {
  const changed = await flight(['card 1: tap Red'], ['the governor asks it anew']);
  assert.deepEqual(cards.leftBehind().map(({ said, why, send }) => [said, why, send]), [['Red', 'The card has changed since', false]]);
  assert.equal(changed.talk.filter((m) => m.words !== undefined).length, 0, 'nothing went out');
  assert.equal(cards.waitingCount(), 1);
  cards.answer(cards.decisions()[0], '2');
  assert.deepEqual(cards.leftBehind(), []);
  changed.close();
  const closed = await flight(['card 1: answer in words'], ['another device answers']);
  assert.deepEqual(cards.leftBehind().map(({ over, send }) => [over, send]), [[true, false]]);
  cards.noteLeft(cards.leftBehind().map(({ d }) => d.id));
  assert.deepEqual([cards.leftBehind(), cards.waitingCount()], [[], 0]);
  assert.ok(cards.saidOn(cards.decisions()[0]), 'History has his words');
  closed.close();
  const old = await flight(['card 1: tap Red'], [], ['more than a day passes']);
  const [{ why, send }] = cards.leftBehind();
  assert.ok(send && /day/.test(why), 'after a day he is asked');
  old.close();
});
test('an answer from before the line broke is still asked about after an hour', async () => {
  const { life } = await play(['the line breaks', 'card 1: tap Red', 'six seconds pass', 'ten hours pass', 'the line is back', 'the page looks']);
  assert.equal(cards.lifeOf(cards.decisions()[0]).phase, 'confirm');
  life.close();
});

test(`no ${DEPTH} steps in a row break a rule`, async (t) => {
  const seen = new Set(), began = performance.now();
  let front = [[]], played = 0;
  for (let depth = 1; depth <= DEPTH; depth++) {
    const next = [];
    for (const steps of front) {
      const { life } = await play(steps), names = [...Object.keys(offers(life)), ...Object.keys(world)];
      life.close();
      for (const name of names) {
        const now = [...steps, name], { life, wrong } = await play(now), s = wrong.length ? '' : sign(life);
        played++;
        if (wrong.length) await judge(now, wrong);
        else if (!seen.has(s)) {
          seen.add(s);
          next.push(now);
          const later = await heal(life);
          if (later.length) await judge(now, later);
        }
        life.close();
      }
    }
    front = next;
  }
  t.diagnostic(`${played} plays, ${seen.size} different worlds, ${Math.round(performance.now() - began)} ms`);
  report();
});

/** Walks seldom get to these states by themselves. */
const BEGIN = [['Paseo loses one, and nobody can tell', 'card 1: tap Red'], ['Paseo goes away', 'card 1: tap Red', 'six seconds pass', 'more than a day passes']];
for (const first of [7, 11]) test(`nor do ${WALKS} long walks from ${first}`, async (t) => {
  const began = performance.now();
  let seed = first;
  const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
  for (let n = 0; n < WALKS; n++) {
    const life = await new Life().open(), steps = [];
    life.fresh = true;
    let wrong = [];
    while (steps.length < LENGTH && !wrong.length) {
      const own = Object.keys(offers(life));
      steps.push(BEGIN[n % 10]?.[steps.length] ?? pick(pick([own, own, Object.keys(TIME), Object.keys({ ...NEWS, ...elsewhere }), Object.keys(TROUBLE)])));
      wrong = await happen(life, steps.at(-1));
    }
    if (!wrong.length) wrong = await heal(life);
    life.close();
    if (wrong.length) await judge(steps, wrong);
  }
  t.diagnostic(`${Math.round(performance.now() - began)} ms`);
  report();
  assert.deepEqual(Object.keys(PHASES).filter((phase) => phase !== 'coming' && !met.has(phase)), [], 'every phase was reached, or these walks prove little');
});
