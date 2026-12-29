import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { isCommand } from './bridge.mjs';
import { openMessages } from './messages.mjs';
import { refuse } from './refusal.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const SECRET = 'swordfish';
let clock, disk, full, paseo, box, logs, looked, swept, happened;

/** A Paseo in memory. `reply` is how a send ends: 'ok', 'no' (it says so), 'lost' (nobody knows) or 'lost after' (it has it). */
function newPaseo() {
  const p = {
    agents: ['a', 'b'], offline: false, reply: 'ok', unreadable: false, gates: new Map(), sends: [], said: [], starts: 0, made: [], most: 0,
    isCommand, unreachable: (error) => error.code === 'DAEMON_UNREACHABLE',
    async list() {
      if (p.offline) throw Object.assign(new Error('paseo ls failed'), { code: 'DAEMON_UNREACHABLE' });
      return p.agents.map((id) => ({ id }));
    },
    async arrived(to, id) {
      if (p.unreadable) throw new Error('paseo logs failed');
      return p.said.some((m) => m.to === to && m.id === id);
    },
    async send(to, { text, id }) {
      p.sends.push(text);
      const under = p.sending.get(to) ?? 0;
      p.sending.set(to, under + 1);
      p.most = Math.max(p.most, under + 1);
      await null;
      await p.gates.get(to);
      p.sending.set(to, p.sending.get(to) - 1);
      p.end(() => p.said.push({ to, id, text }));
    },
    end(take) {
      if (p.reply === 'ok' || p.reply === 'lost after') take();
      if (p.reply !== 'ok') throw Object.assign(new Error('paseo failed (exit 1)'), { sure: p.reply === 'no' });
    },
    sending: new Map(),
  };
  return p;
}
const store = {
  load: (name) => disk.has(name) ? JSON.parse(disk.get(name)) : undefined,
  write(name, text) {
    if (full) throw Object.assign(new Error('cannot write ' + name + ': ENOSPC'), { disk: true });
    disk.set(name, text);
  },
  setAside(name) {
    disk.set('aside', disk.get(name));
    disk.delete(name);
    return 'aside';
  },
};
function open(more = {}) {
  box?.close();
  box = openMessages({
    store, paseo, now: () => clock, retryMs: 1, log: (...words) => logs.push(words.join(' ')),
    plan(path, body, id) {
      if (path === 'start') return { to: 'scout', name: 'Scout', town: null, body, start: async () => { paseo.starts++; await null; paseo.end(() => paseo.made.push(id)); } };
      if (body.prompt === 'impossible') refuse('That town no longer exists', 404);
      return { to: body.to, name: 'Keystone', town: null, body, agentId: body.to, text: { text: body.prompt, id } };
    },
    look: async (id, agent) => void looked.push([id, agent?.id, paseo.sends.length]),
    started: async (m) => paseo.made.includes(m.id),
    undo: async (m, keep) => void happened.push(keep ? 'undone, workspace kept' : 'undone'),
    sweep: async () => void swept++,
    delivered: (m) => happened.push(m.body.prompt),
    ...more,
  });
  box.start();
  return box;
}
let serial = 0;
const newId = () => String(++serial).padStart(20, 'm');
const say = (prompt, to = 'a', more = {}) => box.accept('send', { messageId: newId(), to, prompt, ...more });
const texts = (to) => paseo.said.filter((m) => m.to === to).map((m) => m.text);
const states = () => box.view().map((m) => m.state).join();
const kept = () => JSON.parse(disk.get('messages.json'));
async function until(check) {
  for (const end = Date.now() + 60_000; !check(); await sleep(1)) assert.ok(Date.now() < end, 'took too long: ' + check);
}
/** Long enough for many retries, so that what has not happened by now is not going to. */
const quiet = () => sleep(30);
function gate(to) {
  let open;
  paseo.gates.set(to, new Promise((resolve) => { open = resolve; }));
  return () => (paseo.gates.delete(to), open());
}

beforeEach(() => {
  [clock, disk, full, logs, looked, swept, happened, box] = [1_800_000_000_000, new Map(), false, [], [], 0, [], null];
  paseo = newPaseo();
  open();
});
afterEach(() => {
  box.close();
  for (const [to] of paseo.gates) paseo.gates.delete(to);
});

test('retarget refuses an already waiting approval instead of delivering it to the successor', async () => {
  let paused = true;
  const opts = {
    paused: () => paused,
    plan(path, body, id) {
      return { to: body.agentId, agentId: body.agentId, name: 'Governor', town: 'keystone', body, text: { text: body.prompt, id } };
    },
  };
  open(opts);
  const approval = newId(), order = newId();
  box.accept('send', { messageId: approval, agentId: 'a', prompt: 'Approve the old plan', approves: true });
  box.accept('send', { messageId: order, agentId: 'a', prompt: 'A new order' });
  assert.deepEqual(box.view().map(m => m.state), ['waiting', 'waiting']);
  open(opts);
  box.retarget('keystone', 'a', { id: 'b', name: 'Successor' });
  paused = false;
  box.start();
  await box.settled();
  const refused = box.view().find(m => m.id === approval);
  assert.match(refused.reason, /written by the departing governor/);
  assert.equal(refused.state, 'refused');
  assert.deepEqual(texts('a'), []);
  assert.deepEqual(texts('b'), ['A new order']);
});

test('an agent gets one message at a time, in order, and agents do not wait for each other', async () => {
  const release = gate('a');
  for (const prompt of ['One', 'Two', 'Three']) say(prompt);
  say('Other', 'b');
  await until(() => texts('b').length);
  await quiet();
  assert.deepEqual([paseo.sends, states()], [['One', 'Other'], 'sending,waiting,waiting,delivered']);
  release();
  await until(() => texts('a').length === 3);
  assert.deepEqual([texts('a'), paseo.most], [['One', 'Two', 'Three'], 1]);
});

test('while a send is under way nobody settles it or sends the next one', async () => {
  const release = gate('a'), id = newId();
  say('One', 'a', { messageId: id });
  await until(() => paseo.sends.length);
  paseo.said.push({ to: 'a', id, text: 'One' }); // it is in the conversation, but the CLI has not come back
  say('Two');
  box.start();
  await quiet();
  assert.deepEqual([paseo.sends, states()], [['One'], 'sending,waiting']);
  release();
  await until(() => states() === 'delivered,delivered');
  assert.equal(paseo.most, 1);
});

test('the report a message answers is the one the device names, or else the latest', async () => {
  const answered = [];
  open({
    plan: (path, body, id) => ({ to: 'a', name: 'Keystone', town: null, body, agentId: 'a', answers: 'latest', text: { text: body.prompt, id } }),
    delivered: (m) => answered.push(m.answers),
  });
  say('One', 'a', { answers: 'r1' });
  say('Two', 'a', { answers: null });
  say('Three');
  await until(() => answered.length === 3);
  assert.deepEqual(answered, ['r1', null, 'latest']);
  assert.throws(() => say('Four', 'a', { answers: 7 }), { status: 400 });
});

test('what the agent has said is read right before a message reaches it', async () => {
  say('One');
  await until(() => states() === 'delivered');
  assert.deepEqual(looked, [['a', 'a', 0]]);
});

test('a plain no is tried three times without waiting, and later messages follow at once', async () => {
  paseo.reply = 'no';
  say('Refused');
  await until(() => states() === 'refused');
  paseo.reply = 'ok';
  say('Next');
  await until(() => texts('a').length);
  assert.deepEqual([paseo.sends, texts('a')], [['Refused', 'Refused', 'Refused', 'Next'], ['Next']]);
  assert.deepEqual([box.view()[0].reason, box.view()[0].body.prompt], ['Paseo did not take it, 3 times in a row', 'Refused']);
  // The clock never moved.
  paseo.reply = 'no';
  say('/compact');
  await until(() => states().endsWith('refused'));
});

test('a send that ended in doubt goes out again only once it can no longer arrive', async () => {
  paseo.reply = 'lost';
  say('Doubtful');
  say('Behind it');
  await until(() => states() === 'checking,waiting');
  paseo.reply = 'ok';
  clock += 3 * MINUTE - 1;
  await quiet();
  assert.equal(paseo.sends.length, 1);
  clock += 1;
  await until(() => texts('a').length === 2);
  assert.deepEqual(texts('a'), ['Doubtful', 'Behind it']);

  paseo.reply = 'lost';
  const id = newId();
  say('Slow', 'a', { messageId: id });
  await until(() => states().endsWith('checking'));
  paseo.said.push({ to: 'a', id, text: 'Slow' }); // Paseo took its time to write it down
  await until(() => states().endsWith('delivered'));
  paseo.reply = 'lost after';
  say('Arrived');
  await until(() => states() === 'delivered,delivered,delivered,delivered');
  assert.deepEqual(paseo.sends, ['Doubtful', 'Doubtful', 'Behind it', 'Slow', 'Arrived']);
});

test('a restart in the middle of a send looks before it sends', async () => {
  for (const arrived of [true, false]) {
    const id = newId(), release = gate('a');
    say('Halfway', 'a', { messageId: id });
    await until(() => states().endsWith('sending'));
    assert.equal(kept().messages.at(-1).state, 'sending');
    if (arrived) paseo.said.push({ to: 'a', id, text: 'Halfway' });
    const before = paseo.sends.length;
    open();
    paseo.reply = 'no'; // the old one ends without a trace
    release();
    await quiet();
    paseo.reply = 'ok';
    assert.equal(states().endsWith(arrived ? 'delivered' : 'checking'), true, states());
    clock += 3 * MINUTE;
    await until(() => states().endsWith('delivered'));
    assert.equal(paseo.sends.length, arrived ? before : before + 1);
  }
});

test('what nobody can know is for the player to decide, and holds nobody up', async () => {
  paseo.reply = 'lost after';
  const { state } = box.accept('send', { messageId: 'c'.repeat(20), to: 'a', prompt: '/compact' });
  assert.equal(state, 'waiting');
  await until(() => states() === 'unsure');
  paseo.reply = 'ok';
  say('Next');
  await until(() => texts('a').length === 2);
  assert.equal(box.again('c'.repeat(20)).state, 'waiting');
  await until(() => states() === 'delivered,delivered');
  assert.equal(box.again('c'.repeat(20)).state, 'delivered');
  assert.equal(paseo.sends.length, 3);

  paseo.reply = 'lost';
  say('Read me');
  await until(() => states().endsWith('checking'));
  paseo.unreadable = true;
  clock += 9 * MINUTE;
  await quiet();
  assert.ok(states().endsWith('checking'));
  clock += MINUTE;
  await until(() => states().endsWith('unsure'));
});

test('while Paseo is away nothing counts as a try, and it is said once', async () => {
  paseo.offline = true;
  say('One');
  say('Two');
  await quiet();
  assert.deepEqual([states(), logs], ['waiting,waiting', ['message paseo ls failed']]);
  open();
  paseo.offline = false;
  await until(() => states() === 'delivered,delivered');
  assert.deepEqual(paseo.sends, ['One', 'Two']);
});

test('nobody writes to an archived agent, because Paseo would bring it back', async () => {
  paseo.offline = true;
  say('Hello');
  paseo.agents = ['b'];
  paseo.offline = false;
  await until(() => states() === 'refused');
  assert.deepEqual([box.view()[0].reason, paseo.sends], ['Its agent was archived in Paseo', []]);
  assert.equal(box.drop(box.view()[0].id).state, 'dropped');
  assert.deepEqual([states(), kept().messages.map((m) => Object.keys(m).sort().join())], ['', ['at,id,name,path,state,to,town']]);
});

test('a message is accepted, sent and taken back only when that is on disk', async () => {
  full = true;
  const id = newId();
  assert.throws(() => say('Unsaved', 'a', { messageId: id }), { disk: true });
  assert.throws(() => box.drop(newId()), { disk: true });
  await quiet();
  assert.deepEqual([box.view(), paseo.sends, box.full()], [[], [], true]);
  full = false;
  assert.equal(say('Unsaved', 'a', { messageId: id }).state, 'waiting', 'it was not known yet');
  await until(() => states() === 'delivered');
  assert.equal(box.full(), false);

  paseo.offline = true;
  say('Waits', 'b');
  await quiet();
  full = true;
  const later = box.view().at(-1).id;
  assert.throws(() => box.drop(later), { disk: true });
  paseo.offline = false;
  await quiet();
  assert.deepEqual(box.view().slice(-1).map((m) => [m.state, m.reason, m.body.prompt]), [['waiting', 'The app cannot write to its disk', 'Waits']]);
  assert.deepEqual(texts('b'), [], 'it was never noted as leaving, so it never left');
  full = false;
  await until(() => texts('b').length);
  await until(() => states() === 'delivered,delivered');
  assert.equal(logs.filter((l) => /ENOSPC/.test(l)).length, 2, 'said once each time');
});

test('a start in doubt gets the same time as a message, and an agent that comes in that time is the one', async () => {
  paseo.reply = 'lost';
  const id = newId();
  box.accept('start', { messageId: id, prompt: 'Why?' });
  await until(() => states() === 'checking');
  clock += 3 * MINUTE - 1;
  await quiet();
  assert.deepEqual([paseo.starts, happened, box.starting('scout'), box.late(id)], [1, [], true, false]);
  paseo.made.push(id);
  await until(() => states() === 'delivered');
  assert.deepEqual([paseo.starts, happened, box.late(id)], [1, ['Why?'], false]);
});

test('after a restart a start in doubt gets its time again', async () => {
  const release = gate('scout');
  const id = newId();
  open({ plan: (path, body) => ({ to: 'scout', name: 'Scout', town: null, body, start: () => { paseo.starts++; return paseo.gates.get('scout') ?? Promise.resolve(); } }) });
  box.accept('start', { messageId: id, prompt: 'Why?' });
  await until(() => states() === 'sending');
  clock += HOUR;
  open();
  await quiet();
  assert.deepEqual([states(), paseo.starts], ['checking', 1]);
  release();
  clock += 3 * MINUTE;
  await until(() => states() === 'delivered');
  assert.equal(paseo.starts, 2);
});

test('a start that was given up is watched for a late agent, a plain no is not', async () => {
  paseo.reply = 'no';
  box.accept('start', { messageId: newId(), prompt: 'No' });
  await until(() => states() === 'refused');
  assert.deepEqual([paseo.starts, swept, happened], [3, 0, ['undone', 'undone', 'undone']]);

  paseo.reply = 'lost';
  const id = newId();
  box.accept('start', { messageId: id, prompt: 'Late' });
  await until(() => states() === 'refused,checking');
  paseo.reply = 'ok';
  clock += 3 * MINUTE;
  await until(() => states() === 'refused,delivered');
  const { cut } = kept().messages.at(-1);
  assert.ok(cut && box.late(id));
  const before = swept;
  await until(() => swept > before + 2);
  open();
  await until(() => swept > before + 5);
  clock += 11 * MINUTE;
  await sleep(5);
  const last = swept;
  await quiet();
  assert.equal(swept, last);
  assert.ok(box.late(id), 'the map still knows it');
});

test('a start that Paseo was never asked for is undone and tried when it is back', async () => {
  let line = false;
  open({
    plan: (path, body) => ({
      to: 'scout', name: 'Scout', town: null, body,
      start: async () => { if (!line) throw Object.assign(new Error('away'), { code: 'DAEMON_UNREACHABLE' }); },
    }),
  });
  box.accept('start', { messageId: newId(), prompt: 'Why?' });
  await until(() => happened.length > 3);
  assert.deepEqual([new Set(happened), box.late(box.view()[0].id)], [new Set(['undone, workspace kept']), false]);
  line = true;
  await until(() => states() === 'delivered');
});

test('a message that waited for more than a day asks first', async () => {
  assert.throws(() => say('Old', 'a', { age: 25 * HOUR }), { status: 410 });
  say('Last night', 'a', { age: 23 * HOUR });
  await until(() => texts('a').length);
  paseo.offline = true;
  say('Weekend');
  await quiet();
  clock += 25 * HOUR;
  paseo.offline = false;
  await until(() => states() === 'old');
  assert.equal(box.view()[0].reason, 'It waited for more than a day');
  box.again(box.view()[0].id);
  await until(() => texts('a').length === 2);
});

test('after an older version ran, everything written before asks first, and nothing goes out twice', async () => {
  paseo.offline = true;
  say('Cut release 1.3');
  await quiet();
  clock += HOUR;
  open({ moved: true });
  paseo.offline = false;
  await until(() => states() === 'old');
  const why = 'The app went back to an older version meanwhile';
  assert.equal(box.view()[0].reason, why);
  assert.throws(() => say('From a page left open', 'a', { age: 1 }), { status: 410, message: why });
  open(); // it stays so after another restart
  assert.throws(() => say('From a page left open', 'a', { age: 1 }), { status: 410 });
  say('New', 'a');
  await until(() => texts('a').length);
  await quiet();
  assert.deepEqual([paseo.sends, states()], [['New'], 'old,delivered']);
});

test('a list that cannot be read is set aside and never logged, and older messages ask first', async () => {
  const cutOff = `{"version":1,"messages":[{"prompt":"${SECRET}`, garbled = `{"version":1,"messages":[${SECRET}]}`;
  assert.throws(() => JSON.parse(garbled), new RegExp(SECRET), 'the parser quotes what it reads');
  const wrong = ['null', '{}', '[]', '7', '"text"', '{"messages":[]}', '{"version":1}', '{"version":1,"messages":{}}', '{"version":1,"messages":[null]}'];
  for (const text of ['', cutOff, garbled, ...wrong, '{"version":2,"messages":[]}', '{"version":2,"queues":{"a":[]}}',
    JSON.stringify({ version: 1, messages: [{ id: 'x', body: SECRET }] }), JSON.stringify({ version: 1, messages: [{ id: 'y'.repeat(20), at: 1, state: 'waiting' }] })]) {
    disk = new Map([['messages.json', text]]);
    logs = [];
    open();
    assert.deepEqual([disk.get('aside'), box.view(), box.damaged().name], [text, [], 'aside'], text);
    assert.doesNotMatch(logs.join(), new RegExp(SECRET));
    assert.throws(() => say('Perhaps delivered before', 'a', { age: 1 }), { status: 410 });
    open();
    assert.equal(box.damaged().name, 'aside', 'until the player has seen it');
    box.understood();
    open();
    assert.equal(box.damaged(), null);
  }
  say('Hello');
  await until(() => texts('a').length);
});

test('a message that is taken back while it is about to leave does not leave', async () => {
  const id = newId();
  open({ look: async () => void box.drop(id) });
  say('Never mind', 'a', { messageId: id });
  await until(() => !box.view().length);
  await quiet();
  assert.deepEqual([paseo.sends, kept().messages.map((m) => m.state), logs], [[], ['dropped'], []]);
});

test('a send that never reached Paseo is not a try, however often that happens', async () => {
  let line = false;
  const { send } = paseo;
  paseo.send = async (...all) => {
    if (!line) throw Object.assign(new Error('away'), { code: 'DAEMON_UNREACHABLE' });
    return send(...all);
  };
  say('Patient');
  await until(() => logs.length);
  await quiet();
  assert.equal(kept().messages[0].tries, 0);
  paseo.reply = 'no';
  line = true;
  await until(() => states() === 'refused');
  assert.equal(paseo.sends.length, 3, 'it still has all its tries');
});

test('a start that took long before it failed gets its three minutes from then', async () => {
  let fail;
  open({ plan: (path, body) => ({ to: 'scout', name: 'Scout', town: null, body, start: () => (paseo.starts++, new Promise((_, no) => { fail = () => no(new Error('timed out')); })) }) });
  box.accept('start', { messageId: newId(), prompt: 'Why?' });
  await until(() => fail);
  clock += 2.5 * MINUTE; // the app waits this long for Paseo
  fail();
  await until(() => states() === 'checking');
  clock += 3 * MINUTE - 1;
  await quiet();
  assert.deepEqual([states(), paseo.starts], ['checking', 1]);
  clock += 1;
  await until(() => paseo.starts === 2);
});

test('an agent of a start that is under way is never late, also when an earlier one was given up', async () => {
  paseo.reply = 'lost';
  const id = newId();
  box.accept('start', { messageId: id, prompt: 'Why?' });
  await until(() => states() === 'checking');
  const release = gate('scout');
  let begun = 0;
  open({ plan: (path, body) => ({ to: 'scout', name: 'Scout', town: null, body, start: async () => { begun++; await paseo.gates.get('scout'); throw new Error('timed out'); } }) });
  clock += 3 * MINUTE;
  await until(() => begun);
  assert.deepEqual([states(), box.late(id)], ['sending', false]);
  release();
  await until(() => states() === 'checking');
  assert.equal(box.late(id), false, 'it may be the one that comes any moment');
  await until(() => (clock += 3 * MINUTE, ['refused', 'old'].includes(states())));
  assert.equal(box.late(id), true);
});

const goOn = (more = {}) => box.accept('send', { messageId: newId(), to: 'a', prompt: 'Go on', resumes: 'x', ...more });
test('what the map itself says leaves whatever its age and whichever version came before, and the player is never asked', async () => {
  open({ moved: true }); // what a page sends now is refused as too old, or asks first
  assert.throws(() => say('mine', 'a', { age: 1000 }), { status: 410 });
  goOn();
  await until(() => texts('a').length);
  assert.deepEqual([texts('a'), box.asks(), box.view()], [['Go on'], [], []]);
});

test('what the map itself says is on disk only while it leaves, gets one attempt and comes back with a reason', async () => {
  const why = [];
  open({ returned: (m, reason) => why.push(reason) });
  const mine = () => kept().messages.filter((m) => m.state !== 'delivered').length;
  say('first'); // so that there is a file
  await until(() => texts('a').length);
  paseo.offline = true;
  goOn();
  assert.equal(mine(), 0);
  await until(() => why.length);
  paseo.offline = false;
  paseo.reply = 'no';
  const open1 = gate('a');
  goOn();
  await until(() => paseo.sends.length === 2);
  assert.deepEqual(kept().messages.filter((m) => m.body?.resumes).map((m) => [m.state, m.at < clock - 24 * HOUR]), [['sending', true]]);
  open1();
  await until(() => why.length === 2);
  assert.equal(mine(), 0);
  await quiet();
  assert.deepEqual([why, paseo.sends.length], [['away', 'refused'], 2]);
});

test('a last look that fails, a word of the player and a no from the player hold back what the map wanted to say', async () => {
  const why = [];
  let look = async () => false;
  open({ returned: (m, reason) => why.push(reason), look: (...all) => look(...all) });
  goOn();
  await until(() => why.length);
  let release;
  look = () => new Promise((resolve) => { release = resolve; });
  goOn();
  await until(() => release);
  say('mine');
  release();
  await until(() => why.length === 2);
  look = async () => {};
  release();
  await until(() => texts('a').length);
  look = () => new Promise((resolve) => { release = resolve; });
  release = null;
  goOn();
  await until(() => release);
  box.withhold('a');
  release();
  await quiet();
  assert.deepEqual([why, texts('a')], [['unseen', 'changed', 'changed'], ['mine']]);
});

test('a continuation paused during its last look is returned, not sent after the transition', async () => {
  const why = [], reading = Promise.withResolvers(), release = Promise.withResolvers();
  let paused = false;
  open({
    paused: () => paused,
    look: async () => { reading.resolve(); await release.promise; },
    returned: (_, reason) => why.push(reason),
  });
  goOn();
  await reading.promise;
  paused = true;
  release.resolve();
  await quiet();
  paused = false;
  box.start();
  await quiet();
  assert.deepEqual([why, paseo.sends], [['changed'], []]);
});

test('after a crash, what the map was just saying is settled and never sent again', async () => {
  const why = [];
  open();
  const release = gate('a');
  goOn();
  await until(() => paseo.sends.length);
  box.close();
  const { messages: [m] } = kept();
  open({ returned: (x, reason) => why.push(reason) });
  clock += 4 * MINUTE;
  await until(() => why.length);
  assert.deepEqual([why, kept().messages], [['refused'], []]);
  // An older version may have put it back into the queue, or asked the player.
  for (const state of ['waiting', 'old']) {
    disk.set('messages.json', JSON.stringify({ version: 1, messages: [{ ...m, state }] }));
    open();
    await quiet();
    assert.deepEqual([box.view(), box.asks(), paseo.sends.length], [[], [], 1]);
  }
  release();
});

test('files are held before the message that names them is on disk, and let go only when it never left', async () => {
  const held = [];
  const files = { hold: ({ id }) => held.push(['hold', id, disk.get('messages.json')?.includes(id) ?? false]), release: ({ id }) => held.push(['release', id]) };
  const first = newId(), second = newId(), third = newId();
  open(files);
  paseo.offline = true;
  say('Waits', 'a', { messageId: first });
  assert.deepEqual(held, [['hold', first, false]]);
  await quiet();
  box.drop(first);
  assert.deepEqual(held.at(-1), ['release', first]);

  // One that Paseo was asked for, but never heard of, did not leave either.
  paseo.offline = false;
  const { send } = paseo;
  paseo.send = async () => { throw Object.assign(new Error('away'), { code: 'DAEMON_UNREACHABLE' }); };
  say('Unheard', 'a', { messageId: second });
  await until(() => logs.some((l) => /away/.test(l)));
  await until(() => states() === 'waiting');
  box.drop(second);
  assert.deepEqual(held.at(-1), ['release', second]);
  paseo.send = send;

  // Nobody knows about this one, so it keeps its files, also after another round.
  paseo.reply = 'lost after';
  say('/compact', 'a', { messageId: third });
  await until(() => states() === 'unsure');
  paseo.offline = true;
  box.again(third);
  await quiet();
  assert.equal(box.drop(third).state, 'dropped');
  assert.deepEqual(held.at(-1), ['hold', third, false]);
});

test('that the disk cannot be written is over when it can, whatever failed', async () => {
  paseo.reply = 'no';
  say('Refused');
  await until(() => states() === 'refused');
  const [{ id }] = box.view();
  for (const failing of [() => box.drop(id), () => box.again(id)]) {
    full = true;
    assert.throws(failing, { disk: true });
    await quiet();
    assert.deepEqual([box.full(), states()], [true, 'refused']);
    full = false;
    await until(() => !box.full());
  }
  assert.equal(logs.filter((l) => /ENOSPC/.test(l)).length, 2, 'said once each time');
});

test('no words of the player are ever logged', async () => {
  for (const reply of ['no', 'lost', 'lost after']) {
    paseo.reply = reply;
    say(SECRET);
    await until(() => /(refused|checking|delivered)$/.test(states()));
    box.close();
    disk.clear();
    open();
  }
  say(SECRET, 'a', { prompt: 'impossible ' + SECRET });
  open({ look: async () => { throw new Error('look failed'); } });
  say(SECRET);
  await until(() => logs.some((l) => /look failed/.test(l)));
  assert.ok(logs.length >= 4);
  assert.doesNotMatch(logs.join('\n'), new RegExp(SECRET));
});
