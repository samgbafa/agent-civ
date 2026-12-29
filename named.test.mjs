// Messages with an ID of their own: whatever breaks, and whenever the app stops, each arrives once, and without the wait for what
// may still come. Without the line for that, the command line does it as before.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { NOWHERE, standInDaemon, standInReceipts } from './testing-daemon.mjs';
import { inlinePaseo, openStage } from './testing.mjs';

inlinePaseo();
// Only now, or each of their calls would start a process.
const bridge = await import('./bridge.mjs'), { lookAgain } = await import('./paseo-send.mjs');
let stage, paseo, daemon, governor, town;
beforeEach(async () => {
  stage = await openStage();
  governor = await stage.town();
  [town] = (await stage.game.state()).towns;
  paseo = standInReceipts((id, text, as) => bridge.send(id, text, join(stage.root, 'daemon'), undefined, as));
  daemon = standInDaemon({}, { ...paseo, onPath: false });
  await stage.paseo((p) => { p.listen = NOWHERE; });
  lookAgain();
});
afterEach(async () => {
  daemon.stop();
  await stage.close();
});
const id = (n) => n.toString(16).padStart(32, '0');
const order = (prompt, n = 1) => stage.game.act('order', { townId: town.id, prompt, messageId: id(n) });
const saved = async () => JSON.parse(await readFile(join(stage.home, 'messages.json'), 'utf8')).messages.filter((m) => m.state !== 'dropped');
const said = async (words) => (await stage.said(governor)).filter((m) => m.startsWith(words)).length;
const sent = () => daemon.asked.filter((m) => m.type === 'send_agent_message_request');
/** The app stops dead and starts again, a moment later. */
async function restart() {
  stage.open();
  stage.clock += 5000;
  await settle();
}
async function settle() {
  for (let n = 0; n < 3; n++) {
    await stage.game.state();
    await stage.game.settled();
    await new Promise((done) => setTimeout(done, 30));
  }
}

test('a message goes out under its own ID, once, over a line that can do nothing else', async () => {
  await order('Build the bridge');
  await settle();
  assert.equal(await said('Build the bridge'), 1);
  assert.deepEqual(sent().map((m) => [m.agentId, m.messageId, m.activeTurnBehavior, m.sourceAgentId]), [[governor, sent()[0].messageId, 'steer', undefined]]);
  assert.match(sent()[0].messageId, new RegExp('^' + id(1) + '-[a-f0-9]{8}$'));
  assert.deepEqual(daemon.hello.at(-1).sessionPermissions, ['workspace.write']);
  const [m] = await saved();
  assert.deepEqual([m.state, m.wire, m.body], ['delivered', undefined, undefined], 'nothing of it stays');
});

for (const wrong of ['lost before', 'lost after']) test(`the line breaks (${wrong}): the same again at once, and it is there once`, async () => {
  paseo.next.push(wrong);
  await order('Build the bridge');
  await settle();
  assert.equal(await said('Build the bridge'), 1);
  assert.equal(new Set(sent().map((m) => m.messageId)).size, 1);
  assert.equal(new Set(sent().map((m) => m.text)).size, 1);
  assert.equal((await saved())[0].state, 'delivered');
});

test('the app stops dead while it sends, before or after Paseo has it: seconds later it is there, once', async () => {
  for (const [n, wrong] of ['lost before', 'lost after'].entries()) {
    const words = 'Order ' + n;
    paseo.next.push(wrong);
    const { take } = paseo, stops = new Promise((stop) => {
      paseo.take = async (message) => { await take(message); stop(); return new Promise(() => {}); };
    });
    daemon.stop();
    daemon = standInDaemon({}, { ...paseo, onPath: false });
    await order(words, n + 1);
    await stops;
    const [m] = (await saved()).filter((m) => m.id === id(n + 1));
    assert.deepEqual([m.state, m.wire.id], ['sending', sent().at(-1).messageId], 'on disk before it leaves');
    paseo.take = take;
    daemon.stop();
    daemon = standInDaemon({}, { ...paseo, onPath: false });
    stage.game.close();
    await restart();
    assert.equal(await said(words), 1);
    assert.equal((await saved()).find((m) => m.id === id(n + 1)).state, 'delivered');
  }
});

const PRICE = (sum) => `**Your decisions**\n- **Shall I order the stones?** They cost ${sum}.\n  - Order them (suggested)\n  - Wait`;
/** The player answers the card for $10, and the app stops dead before (or after) Paseo has it. meanwhile: what happens until it runs again. */
async function answersAndStops(wrong, meanwhile) {
  await stage.say(governor, PRICE('$10'));
  await stage.game.state();
  const [d] = await stage.decisions('open'), { take } = paseo;
  paseo.next.push(wrong);
  const stops = new Promise((stop) => {
    paseo.take = async (message) => { await take(message); stop(); return new Promise(() => {}); };
  });
  daemon.stop();
  daemon = standInDaemon({}, { ...paseo, onPath: false });
  await stage.game.act('decision/answer', { decisions: [{ id: d.id, option: d.options[0].id, shown: d.terms }], messageId: id(1) });
  await stops;
  assert.deepEqual((await saved()).map((m) => [m.state, m.wire?.id]), [['sending', sent().at(-1).messageId]]);
  paseo.take = take;
  daemon.stop();
  daemon = standInDaemon({}, { ...paseo, onPath: false });
  stage.game.close();
  await meanwhile(d);
  await restart();
  return d;
}
const answers = async () => (await stage.said(governor)).filter((m) => m.includes('Shall I order the stones?')).length;

test('an answer does not go out again when its card has changed while the app was down: the player is asked anew', async () => {
  const { id: card } = await answersAndStops('lost before', () => stage.say(governor, PRICE('$10,000')));
  for (let n = 0; n < 3; n++, stage.clock += 181_000) await settle();
  assert.deepEqual([await answers(), sent().length], [0, 0]);
  const [now, ...more] = await stage.decisions('open');
  assert.deepEqual([now.id, more.length], [card, 0]);
  assert.match(JSON.stringify(now), /10,000/);
  assert.equal(now.earlier.uncertain, true, 'the page says that it may have arrived');
});

test('an answer whose card is the same goes out again at once, and one that the agent has already is not sent twice', async () => {
  await answersAndStops('lost before', () => {});
  assert.deepEqual([await answers(), (await saved())[0].state], [1, 'delivered']);
  stage.clock += 400_000;
  await settle();
  assert.equal(await answers(), 1);
});

test('an answer that the agent has already counts, also when the app stops before it knows', async () => {
  await answersAndStops('lost after', () => {});
  assert.deepEqual([await answers(), (await saved())[0].state, (await stage.decisions('open')).length], [1, 'delivered', 0]);
});

test('the line breaks and the card changes before the next try: the answer stays here', async () => {
  await stage.say(governor, PRICE('$10'));
  await stage.game.state();
  const [d] = await stage.decisions('open'), { take } = paseo;
  paseo.next.push('lost before');
  paseo.take = async (message) => {
    const got = await take(message);
    if (!got) await stage.say(governor, PRICE('$10,000'));
    return got;
  };
  daemon.stop();
  daemon = standInDaemon({}, { ...paseo, onPath: false });
  await stage.game.act('decision/answer', { decisions: [{ id: d.id, option: d.options[0].id, shown: d.terms }], messageId: id(1) });
  for (let n = 0; n < 3; n++, stage.clock += 181_000) await settle();
  assert.equal(await answers(), 0);
  assert.equal((await stage.decisions('open'))[0].id, d.id);
});

for (const what of ['an answer', 'an order']) test(`after a backup was put back the player is asked before ${what} goes out again`, async () => {
  const putBack = async () => {
    const file = join(stage.home, 'world.json');
    await writeFile(file, (await readFile(file, 'utf8')).trimEnd());
    stage.clock += 60_000;
  };
  if (what === 'an answer') await answersAndStops('lost before', putBack);
  else {
    const { take } = paseo, stops = new Promise((stop) => { paseo.take = async () => { stop(); return new Promise(() => {}); }; });
    daemon.stop();
    daemon = standInDaemon({}, { ...paseo, onPath: false });
    await order('Build the bridge');
    await stops;
    paseo.take = take;
    daemon.stop();
    daemon = standInDaemon({}, { ...paseo, onPath: false });
    stage.game.close();
    await putBack();
    await restart();
  }
  const heard = async () => (await answers()) + (await said('Build the bridge'));
  for (let n = 0; n < 3; n++, stage.clock += 181_000) await settle();
  const [m] = (await stage.game.state()).messages;
  assert.deepEqual([await heard(), m.state, m.reason], [0, 'old', 'The app went back to an older version meanwhile']);
  await stage.game.act('message/again', { id: m.id });
  await settle();
  assert.equal(await heard(), 1);
});

test('a no from Paseo to something else than the message is no answer about the message', async () => {
  const { take } = paseo;
  paseo.busy.add(governor); // Paseo has it, and no conversation shows it
  paseo.next.push('lost after');
  paseo.take = async (message) => {
    const got = await take(message);
    if (!got) await stage.paseo((p) => { p.refuse = 'ls'; });
    return got;
  };
  daemon.stop();
  daemon = standInDaemon({}, { ...paseo, onPath: false });
  await order('Build the bridge');
  await settle();
  await stage.paseo((p) => { delete p.refuse; });
  await settle();
  assert.equal(paseo.queue.length, 1);
  await paseo.flush();
  await settle();
  assert.equal(await said('Build the bridge'), 1);
});

test('while its agent is busy the message waits inside Paseo, where nobody sees it, and still it does not come twice', async () => {
  paseo.busy.add(governor);
  paseo.next.push('lost after');
  await order('Build the bridge');
  await settle();
  assert.deepEqual([await said('Build the bridge'), paseo.queue.length], [0, 1]);
  stage.game.close();
  await restart();
  stage.clock += 400_000; // far longer than a message without an ID would have been waited for
  await settle();
  assert.equal(paseo.queue.length, 1);
  await paseo.flush();
  await settle();
  assert.equal(await said('Build the bridge'), 1);
  assert.equal((await saved())[0].state, 'delivered');
});

test('a command is not lost and not given twice either, though no conversation tells whether it arrived', async () => {
  paseo.next.push('lost after');
  await stage.game.act('send', { agentId: governor, prompt: '/compact', messageId: id(1) });
  await settle();
  assert.equal((await stage.read()).logs[governor].filter((i) => i.text === '/compact').length, 1);
  assert.equal((await saved())[0].state, 'delivered');
});

test('after a plain no it is tried anew, under another ID, and refused after the third', async () => {
  paseo.next.push('no');
  await order('Build the bridge');
  await settle();
  assert.equal(await said('Build the bridge'), 1);
  assert.equal(new Set(sent().map((m) => m.messageId)).size, 2);
  paseo.next.push('no', 'no', 'no');
  await order('And a mill', 2);
  await settle();
  assert.equal(await said('And a mill'), 0);
  assert.deepEqual([(await saved())[1].state, (await stage.game.state()).messages.at(-1).state], ['refused', 'refused'], 'the player hears of it');
});

test('when Paseo itself does not know, the conversation decides, as for a message without an ID', async () => {
  paseo.next.push('unknown');
  await order('Build the bridge');
  await settle();
  assert.equal((await saved())[0].state, 'checking');
  assert.equal(await said('Build the bridge'), 0);
  stage.clock += 181_000;
  await settle();
  assert.equal(await said('Build the bridge'), 1);
});

test('"Send again" works once Paseo is well, though it never found out what became of the first three', async () => {
  paseo.next.push(...Array(50).fill('unknown'));
  await order('Build the bridge');
  for (let n = 0; n < 9 && (await saved())[0].state !== 'refused'; n++, stage.clock += 181_000) await settle();
  assert.deepEqual([(await saved())[0].state, await said('Build the bridge')], ['refused', 0]);
  paseo.next.length = 0;
  await stage.game.act('message/again', { id: id(1) });
  await settle();
  assert.deepEqual([(await saved())[0].state, await said('Build the bridge')], ['delivered', 1]);
});

test('"Send again" sends a command again when the player says so, and does not just call it delivered', async () => {
  const commands = async () => (await stage.read()).logs[governor].filter((i) => i.text === '/compact').length, { take } = paseo;
  paseo.next.push('lost after');
  paseo.take = async (message) => {
    const got = await take(message);
    if (!got) globalThis.WebSocket = class { constructor() { throw Error('nobody there'); } };
    return got;
  };
  daemon.stop();
  daemon = standInDaemon({}, { ...paseo, onPath: false });
  const Line = globalThis.WebSocket;
  await stage.game.act('send', { agentId: governor, prompt: '/compact', messageId: id(1) });
  for (let n = 0; n < 4; n++, stage.clock += 181_000) await settle();
  assert.deepEqual([(await saved())[0].state, await commands()], ['unsure', 1], 'the player is asked');
  globalThis.WebSocket = Line;
  lookAgain();
  await stage.game.act('message/again', { id: id(1) });
  await settle();
  assert.deepEqual([(await saved())[0].state, await commands()], ['delivered', 2]);
});

// An original-format entry can lack its `wire`; recover it from the command-line send.
for (const [what, tries, at] of [['its next attempt', 2, true], ['"Send again", which counts from one', 1, true], ['an attempt from before the wire had a time', 2, false]])
test(`back to an older version, forward again: what that one has sent does not come twice (${what})`, async () => {
  await stage.stop();
  const body = { townId: town.id, prompt: 'Build the bridge', care: 'standard', kind: null, q: null, r: null }, text = bridge.signed('Build the bridge', id(1)), began = stage.clock;
  stage.clock += 200_000;
  const m = { id: id(1), path: 'order', body, to: governor, name: town.governor.name, town: town.id, at: began, state: 'sending', reason: null, tries, answers: null, voices: [], agentId: governor,
    sentAt: stage.clock, sure: false, wire: { id: id(1) + '-1', text, as: null, behavior: 'steer', ...(at && { at: began }) } };
  await writeFile(join(stage.home, 'messages.json'), JSON.stringify({ version: 1, messages: [m], askBefore: 0, why: null, damaged: null }));
  await bridge.send(governor, text, join(stage.root, 'daemon'));
  await restart();
  stage.clock += 400_000;
  await settle();
  assert.deepEqual([await said('Build the bridge'), sent().length, (await saved())[0].state], [1, 0, 'delivered']);
});

test('without the line, or with a Paseo that keeps no receipts, the command line does it', async () => {
  daemon.stop();
  daemon = standInDaemon({}, { ...paseo, features: {}, onPath: false });
  await order('Build the bridge');
  await settle();
  assert.deepEqual([await said('Build the bridge'), sent().length], [1, 0]);
  await stage.paseo((p) => { delete p.listen; });
  daemon.stop();
  globalThis.WebSocket = class { constructor() { throw Error('nobody there'); } };
  lookAgain();
  await order('And a mill', 2);
  await settle();
  assert.equal(await said('And a mill'), 1);
});

test('a message without an ID, from an older version, is still waited for', async () => {
  await stage.stop();
  const m = { id: id(1), path: 'order', body: { townId: town.id, prompt: 'Build the bridge' }, to: governor, name: town.governor.name, town: town.id, at: stage.clock,
    state: 'sending', reason: null, tries: 1, answers: null, voices: [], agentId: governor, sentAt: stage.clock, sure: false };
  await writeFile(join(stage.home, 'messages.json'), JSON.stringify({ version: 1, messages: [m], askBefore: 0, why: null, damaged: null }));
  await restart();
  assert.deepEqual([(await stage.game.state()).messages[0].state, await said('Build the bridge')], ['checking', 0]);
  stage.clock += 181_000;
  await settle();
  assert.equal(await said('Build the bridge'), 1);
});

test('the request for a report goes the same way', async () => {
  paseo.next.push('lost before');
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  await stage.game.act('governor/replace', { townId: town.id, agentId: governor, name: 'Loamara', face: 'scarf', model: 'antigravity/gemini-4-neon' });
  for (let n = 0; n < 6; n++) {
    await settle();
    await new Promise((done) => setTimeout(done, 100));
  }
  const now = (await stage.game.state()).towns[0], asked = (await stage.read()).logs[governor].filter((i) => i.type === 'user_message' && i.text.includes('CIV HANDOVER '));
  assert.deepEqual([asked.length, now.handover, now.handoverError], [1, null, null]);
  assert.notEqual(now.governor.id, governor);
});
