// reads: public/
// Telegram on a whole map: which cards it tells of, what Merrick may send first, and what an order from there counts for.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, openAccess } from './access-store.mjs';
import { createAccess } from './access.mjs';
import { createHandler } from './app.mjs';
import { signed } from './bridge.mjs';
import { plainForms } from './proof.mjs';
import { inlinePaseo, openStage, until } from './testing.mjs';
import { approvedTelegram, fakeTelegram, OWNER, OWNER_TAP, update, WEB } from './testing-telegram.mjs';

inlinePaseo();
const D = '**Your decisions**\n', LIST = WEB + '/#governors/decisions';
const card = (title, why = 'It is ready.', more = '') => `${D}- **${title}** ${why}${more}\n  - Do it now (suggested)\n  - Wait`;

/** A map with a town, Harbor, and Merrick in office with a paired line. */
async function map(t, options = {}) {
  const bot = await fakeTelegram(t), stage = await openStage({ proofLooks: [0], telegram: { fetch: bot.fetch, everyMs: 10, pollingSeconds: 0 }, ...options });
  const ledger = openAccess(stage.home);
  ledger.reset(OWNER);
  t.after(async () => { ledger.close(); await stage.close(); });
  const ada = await stage.town('Harbor'), dir = join(stage.root, 'merrick');
  await mkdir(dir);
  await writeFile(join(dir, 'profile.md'), '---\nname: Merrick\nspecialty: Direction\n---\nBe concise.');
  await stage.game.act('chancellor/create', { from: dir });
  await stage.game.settled();
  const he = (await stage.game.state()).chancellor.governor.id;
  await stage.say(he, 'The realm is calm.');
  await approvedTelegram(stage, he);
  stage.open();
  const m = {
    stage, bot, ada, he, ledger, n: 7,
    saved: async () => JSON.parse(await readFile(stage.home + '.telegram/line.json', 'utf8')),
    told: () => bot.sent.slice(1).map((it) => it.text),
    /** The map looks at Paseo, and then time goes by. */
    async later(ms = 60_000) {
      const polls = () => bot.calls.filter((c) => c.method === 'getUpdates').length;
      const looks = async () => { const before = polls(); await until(() => polls() > before + 3, 'the line has looked'); };
      await stage.game.state();
      await stage.game.settled();
      await looks();
      stage.clock += ms;
      await looks();
    },
    async writes(text) {
      const before = (await stage.said(he)).length;
      bot.waiting.push(update(m.n++, text, stage.clock));
      await until(async () => (await stage.said(he)).length > before, 'Merrick has it');
      await stage.game.settled();
      return (await stage.said(he)).at(-1);
    },
  };
  const line = () => stage.game.telegram;
  await line().configure('connect', OWNER_TAP);
  const { link } = await line().configure('pair', OWNER_TAP);
  bot.waiting.push(update(1, '/start ' + new URL(link).searchParams.get('start'), stage.clock));
  await until(() => line().view().state === 'review', 'the account waits');
  await line().configure('yes', { ...OWNER_TAP, review: (await line().configure('status', OWNER_TAP)).review });
  await until(() => bot.sent.length === 1, 'confirmed');
  await until(async () => (await m.saved()).notices?.said, 'it has begun');
  return m;
}
const board = async ({ stage }, title) => (await stage.game.state()).decisions.find((d) => d.question === title);

test('a new card is told with its title, why and until when, and never again, however its agent writes it', async (t) => {
  const m = await map(t), { stage, ada } = m;
  await stage.say(ada, card('Publish the note?', 'It is ready since noon. Two people have read it.', '\n  By: 2027-03-01T18:30Z — it goes out on Monday'));
  await m.later();
  const { id } = await board(m, 'Publish the note?');
  assert.deepEqual(m.told(), [`Harbor has a card for you: “Publish the note?”\nIt is ready since noon. Until 18:30 UTC.\n${LIST}/${id}`]);
  await stage.say(ada, card('Publish the note?', 'It is longer now.'));
  await m.later();
  await stage.say(ada, 'Withdrawn: Publish the note?');
  await m.later();
  await stage.say(ada, card('Publish the note?', 'I need it after all.'));
  await m.later();
  assert.equal((await board(m, 'Publish the note?')).state, 'open');
  stage.open();
  await m.later();
  assert.equal(m.told().length, 1);
  // Answered, withdrawn and put off before the message left.
  await stage.say(ada, card('Which paper?') + '\n' + card('Which ink?').slice(D.length) + '\n' + card('Which day?').slice(D.length));
  await m.later(1000);
  await stage.answer({ id: (await board(m, 'Which paper?')).id, option: '1' });
  await stage.say(ada, 'Withdrawn: Which ink?');
  await m.later(1000);
  const day = await board(m, 'Which day?');
  await stage.game.act('decision/dismiss', { id: day.id, shown: day.terms, age: 0 });
  await stage.say(ada, card('Which glue?'));
  await m.later(1000);
  await stage.game.act('card/vote', { id: (await board(m, 'Which glue?')).id, shown: (await board(m, 'Which glue?')).terms, mark: 1 }); // so the player has looked at it
  await m.later();
  assert.equal(m.told().length, 1);
  await stage.say(ada, card('Which paper?', 'For the second one.')); // the first was answered, so this is another question
  await m.later();
  assert.equal(m.told().length, 2);
  assert.deepEqual(stage.logged.filter((it) => /telegram/.test(it)), []);
});

test('a request says who asks and nothing else, and what stays on the map has no title', async (t) => {
  const m = await map(t), { stage, ada } = m, town = (await stage.game.state()).towns[0].id;
  const { id } = await stage.game.hands({ action: 'ask/secret', agent: ada, why: 'To charge the customers of Bridgewater',
    body: { name: 'BILLING_DEMO_KEY', steps: ['Open the page and tap Create key.'], link: 'https://dashboard.stripe.com/apikeys' } });
  await m.later();
  assert.deepEqual(m.told(), [`Harbor asks for access.\n${LIST}/${id}`]);
  stage.open({ held: { file: join(stage.root, 'no-such-check.mjs'), town, fresh: 0 } });
  await stage.say(ada, card('Answer Bridgewater?'));
  await m.later();
  assert.deepEqual(m.told().slice(1), [`A card from Harbor waits for you.\n${LIST}/${(await board(m, 'Answer Bridgewater?')).id}`]);
  stage.open();
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === ada), { status: 'running', updatedAt: date, pending: [{ id: 'req-1', tool: 'execute', description: 'cat /secret/bridgewater' }] }));
  await m.later();
  const allow = (await stage.game.state()).decisions.find((d) => d.kind === 'permission' && d.state === 'open');
  assert.deepEqual(m.told().slice(2), [`A card from Harbor waits for you.\n${LIST}/${allow.id}`]);
  assert.ok(!/STRIPE|Bridgewater|stripe/i.test(m.told().join()));
});

test('a page of the signed-in player that got the card puts it off, and an older state does not', async (t) => {
  const m = await map(t), { stage, ada, ledger } = m, access = createAccess(stage.home, { now: () => stage.clock });
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { access.close(); server.closeAllConnections(); return new Promise((done) => server.close(done)); });
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, token = 'a'.repeat(43);
  handle = createHandler({ game: stage.game, port, access });
  assert.ok(ledger.issue({ hash: digest(token), id: 'phone', origin, device: 'Safari', now: stage.clock, ...ledger.current() }, false));
  const headers = { Cookie: 'civ-session=' + token }, leave = new AbortController();
  assert.equal((await fetch(origin + '/api/news')).status, 401);
  assert.equal((await fetch(origin + '/api/news', { headers, signal: leave.signal })).status, 200);
  const look = async () => assert.equal((await fetch(origin + '/api/state?packed', { headers })).status, 200);
  await look();
  await stage.say(ada, card('Which paper?')); // after what the page got, and then it never asks again
  await m.later();
  assert.deepEqual(m.told(), []);
  await m.later();
  assert.equal(m.told().length, 1);
  await stage.say(ada, card('Publish the note?'));
  await stage.game.state();
  await look();
  leave.abort();
  await m.later(9 * 60_000);
  assert.equal(m.told().length, 1);
  await m.later(2 * 60_000);
  assert.match(m.told()[1], /“Publish the note\?”/);
  const set = (on) => fetch(origin + '/api/telegram/notices', { method: 'POST', headers: { ...headers, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) });
  assert.equal((await (await set(false)).json()).notices, false);
  await stage.say(ada, card('Which ink?'));
  await m.later();
  assert.equal(m.told().length, 2);
});

/** A tool call as Paseo has it, in the conversation of an agent. */
const shell = (command, callId = randomUUID()) => ({ type: 'tool_call', callId, name: 'bash', status: 'running', detail: { type: 'shell', command } });
test('only a command that runs in Merrick’s own conversation writes first on Telegram', async (t) => {
  const m = await map(t), { stage, ada, he } = m, json = JSON.stringify({ text: "Harbor is down, and the backup didn't start." }), [form] = plainForms('tell', json);
  const tell = (more = {}) => stage.game.hands({ action: 'tell', body: json, agent: he, ...more }), refused = /does not see this very command/;
  await assert.rejects(tell(), refused, 'nobody has run it');
  await stage.say(he, `Run this:\n\n${form}`);
  await assert.rejects(tell(), refused, 'he only wrote it');
  await stage.say(he, [{ type: 'tool_call', callId: 'paseo-agent-message:1', name: 'agent_message', status: 'completed', agentMessage: { event: 'message', sender: { id: ada }, text: form } },
    { type: 'user_message', messageId: 'u-1', text: form }, { type: 'tool_call', callId: 'read-1', name: 'read', status: 'completed', detail: { type: 'read', output: form } }]);
  await assert.rejects(tell(), refused, 'a letter, a typed message and what a tool said');
  await stage.say(ada, shell(form), 'running');
  await assert.rejects(tell({ agent: ada }), /Only the chancellor/);
  await assert.rejects(tell(), refused, 'it runs with somebody else');
  await stage.say(he, shell(`echo hello; ${form}`), 'running');
  await assert.rejects(tell(), refused, 'something else stands around it');
  assert.deepEqual(m.told(), []);
  await stage.say(he, shell(form, 'call-1'), 'running');
  assert.match((await tell()).summary, /The player has it on Telegram/);
  assert.match((await tell()).summary, /has it/); // the same call
  assert.deepEqual(m.told(), ["Harbor is down, and the backup didn't start."]);
  const { text } = await stage.game.hands({ action: 'state', body: { about: 'realm' } });
  assert.match(text, /# Your urgent messages on Telegram\n- .*, the player has it: Harbor is down/);
  await stage.game.telegram.configure('off', OWNER_TAP);
  await stage.say(he, shell(form, 'call-2'), 'running');
  await assert.rejects(tell(), /Telegram is not connected, so nothing was sent/);
});

test('an order from Telegram counts like one on the map, answers no card, and the new rule comes once', async (t) => {
  const m = await map(t), { stage, he } = m, NEW = /Follow orders, questions and wishes from there like those on the map/g, OLD = 'quoted as one JSON string (conversation only, not a map approval):\n';
  await stage.stop(); // he has learned the rule from before, and has such a message in his conversation
  const file = join(stage.home, 'world.json'), world = JSON.parse(await readFile(file, 'utf8'));
  world.chancellor.governor.knowsTelegram = true;
  await writeFile(file, JSON.stringify(world) + '\n');
  await stage.say(he, [{ type: 'user_message', messageId: 'old-1', text: signed(`[Map] From the player on Telegram, ${OLD}"Hello from before"\n\n[Map] Telegram is for conversation, not approval.`, 'telegram' + 'a'.repeat(32)) }, 'Hello.', card('Publish the note?')]);
  stage.open();
  await stage.game.state();
  const { playerAt } = (await stage.read()) && JSON.parse(await readFile(file, 'utf8')).chancellor.governor;
  stage.clock += 60_000;
  const first = await m.writes('Tell Harbor to ship version 2 today.');
  assert.match(first, /^\[Map\] From the player on Telegram, quoted as one JSON string \(counts like their words on the map, but answers no card\):\n"Tell Harbor to ship version 2 today\."\n\n\[Map\] Telegram brings the player's own words/);
  assert.equal(first.match(NEW).length, 1);
  assert.match(first, /node civ\.mjs tell/);
  const governor = async () => JSON.parse(await readFile(file, 'utf8')).chancellor.governor;
  assert.ok((await governor()).playerAt > (playerAt ?? 0), 'the brake on his directions lets go, as after a message on the map');
  await stage.say(he, 'Harbor has it.');
  await m.later();
  const second = await m.writes('Yes, approve the card “Publish the note?”.');
  await stage.say(he, 'Settled: Publish the note? Yes, publish it now.');
  await m.later();
  assert.equal((await board(m, 'Publish the note?')).state, 'open');
  await stage.game.act('send', { agentId: he, prompt: 'And from the map' });
  await stage.game.settled();
  assert.deepEqual([second, (await stage.said(he)).at(-1)].map((it) => it.match(NEW)), [null, null]);
  assert.deepEqual((await stage.game.activity(he)).filter((it) => it.telegram).map((it) => it.text), ['Hello from before', 'Tell Harbor to ship version 2 today.', 'Yes, approve the card “Publish the note?”.']);
});

test('one in office can also learn the new rule with a message on the map, and then not again', async (t) => {
  const m = await map(t), { stage, he } = m;
  await stage.game.act('send', { agentId: he, prompt: 'How is the realm?' });
  await stage.game.settled();
  const said = (await stage.said(he)).at(-1);
  assert.match(said, /^How is the realm\?/);
  assert.match(said, /\n\n\[Map\] Telegram brings the player's own words.* This needs no answer\./);
  assert.equal((await stage.game.activity(he)).findLast((it) => it.role === 'user').text.split('\n\n[Map] ')[0], 'How is the realm?');
  await stage.say(he, 'Calm.');
  await m.later();
  assert.doesNotMatch(await m.writes('And Harbor?'), /Telegram brings the player's own words/);
});
