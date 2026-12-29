// Cards that live: their agent writes them anew, the player says something about them, and pictures and details belong to them.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { readDecisions } from './decisions.mjs';
import { previewOf, pyramid } from './public/hud/pyramid.js';
import { inlinePaseo, openStage, png as raster, typed, until } from './testing.mjs';

inlinePaseo();

let stage, id;
beforeEach(async () => {
  stage = await openStage();
  id = await stage.town();
});
afterEach(() => stage.close());

const D = '**Your decisions**\n', ask = (question, more = '') => `${D}- **${question}** ${more}`;
const SIZE = (cost) => ask('Which size?', `Large costs ${cost} euros.\n  - Pocket (suggested)\n  - Large`);
const open = () => stage.decisions('open'), here = async () => (await stage.game.state()).messages.filter((m) => m.state !== 'delivered');
const newId = () => randomUUID().replaceAll('-', '');
const comment = async (d, text, messageId = newId()) => {
  const answer = await stage.game.act('decision/comment', { id: d.id, text, messageId });
  await stage.game.settled();
  return { ...answer, messageId };
};
const png = (n) => raster(40, 30, String(n));
/** Changes a file of the world while the app is not running. */
async function edit(name, change) {
  await stage.stop();
  const file = join(stage.home, name), saved = JSON.parse(await readFile(file, 'utf8'));
  change(saved);
  await writeFile(file, JSON.stringify(saved) + (name === 'world.json' ? '\n' : ''));
  stage.open();
}

// ---- A card that its agent writes anew

test('a queued answer cannot come back to life when the same terms return', async () => {
  await stage.say(id, SIZE(5));
  const [first] = await open(), messageId = newId();
  await stage.paseo(p => { p.offline = true; });
  await stage.game.act('decision/answer', { messageId, decisions: [{ id: first.id, shown: first.terms, option: '2', text: 'Large please' }] });
  await stage.game.settled();
  await stage.say(id, [SIZE(500), SIZE(5)]);
  await stage.paseo(p => { p.offline = false; });
  await stage.game.state();
  await stage.game.settled();
  await until(async () => !(await here()).some(m => m.id === messageId && m.state === 'waiting'));
  assert.deepEqual(await stage.said(id), []);
  const [restored] = await open();
  assert.equal(restored.earlier.text, 'Large please');
  await stage.stop();
  stage.open();
  assert.equal((await stage.game.act('message/again', { id: messageId })).state, 'dropped');
  await stage.game.act('decision/answer', { messageId, decisions: [{ id: first.id, shown: restored.terms, option: '2', text: 'Large please' }] });
  await stage.game.settled();
  assert.deepEqual(await stage.said(id), []);
  await stage.answer({ id: first.id, option: '1' });
  assert.equal((await stage.said(id)).length, 1);
});

for (const repeat of [true, false]) test(`same filename with new bytes returns a waiting answer ${repeat ? 'after a repeat' : 'on the last look alone'}`, async () => {
  const town = JSON.parse(await readFile(join(stage.home, 'world.json'), 'utf8')).towns[0], shot = join(town.dir, 'shot.png');
  const card = ask('Ship it?', `![After](${shot})`);
  await writeFile(shot, png(3));
  await stage.say(id, card);
  const [first] = await open();
  await stage.paseo(p => { p.offline = true; });
  await stage.answer({ id: first.id, text: 'Ship it' });
  await writeFile(shot, png(4));
  if (repeat) await stage.say(id, card);
  if (!repeat) await stage.stop();
  await stage.paseo(p => { p.offline = false; });
  if (repeat) await stage.game.state();
  else stage.open();
  const saved = (name) => readFile(join(stage.home, name), 'utf8').then(JSON.parse);
  await until(async () => (await saved('messages.json')).messages.some(m => m.state === 'dropped' && m.returned));
  await stage.game.settled(); // no state poll to save for the last look
  const onDisk = (await saved('world.json')).decisions.find((d) => d.id === first.id);
  assert.equal(onDisk.edition, 1, 'the new terms are durable before the next poll');
  assert.notEqual(onDisk.pictures[0].id, first.pictures[0].id);
  assert.deepEqual(await stage.said(id), []);
  const [changed] = await open();
  assert.equal(changed.id, first.id);
  assert.notEqual(changed.pictures[0].id, first.pictures[0].id);
  assert.equal(changed.earlier.text, 'Ship it');
});

test('comments across a handover carry no answer footer', async () => {
  await stage.say(id, SIZE(5));
  const [first] = await open(), [town] = (await stage.game.state()).towns;
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, name: 'Olga', model: 'omp/openai-codex/gpt-6.2-sol' });
  const tag = async () => (await stage.read()).logs[id].findLast(m => m.type === 'user_message' && /CIV HANDOVER [a-f\d]+/.test(m.text))?.text.match(/CIV HANDOVER [a-f\d]+/)[0];
  await until(async () => { await stage.game.state(); return tag(); });
  const handover = await tag();
  const pending = await comment(first, 'Yes, go ahead (remark from the old desk).');
  assert.equal((await here()).find(m => m.id === pending.messageId).to, id, 'accepted before retargeting');
  await stage.paseo(p => { p.ready = 'Ready.'; });
  await stage.say(id, handover + '\nThe size is still open.');
  await until(async () => { const [t] = (await stage.game.state()).towns; return !t.handover && t.governor.id !== id; });
  const [carried] = await open(), [now] = (await stage.game.state()).towns;
  await comment(carried, 'Yes, go ahead (remark for the new governor).');
  await until(async () => (await stage.said(now.governor.id)).filter(m => /remark (?:from|for)/.test(m)).length === 2);
  const comments = (await stage.said(now.governor.id)).filter(m => /remark (?:from|for)/.test(m));
  for (const m of comments) {
    assert.match(m, /no answer and no approval/);
    assert.doesNotMatch(m, /This answers what is quoted here/);
  }
  assert.equal((await open())[0].id, first.id);
});

test('a remark about a replaced plan names the replacement; the old thread is not changed by replies on the new card', async () => {
  const title = 'Plan for approval: prints', plan = ask(title, 'Print five.'), rewrite = ask(title, 'Print ten.');
  await stage.say(id, plan);
  const [first] = await open(), [town] = (await stage.game.state()).towns;
  await comment(first, 'What size?');
  await stage.say(id, 'A4.');
  await open();
  await stage.paseo(p => { p.ready = 'Ready.'; });
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, name: 'Olga', model: 'omp/openai-codex/gpt-6.2-sol' });
  await until(async () => { const [t] = (await stage.game.state()).towns; return !t.handover && t.governor.id !== id; });
  const [{ governor: { id: heir } }] = (await stage.game.state()).towns;
  await stage.say(heir, rewrite);
  const [now] = await open();
  assert.notEqual(now.id, first.id);
  const saved = () => stage.decisions().then(ds => ds.find(d => d.id === first.id));
  const history = (await saved()).talk;
  await comment(now, 'Which paper?');
  await stage.say(heir, 'Brown paper.');
  assert.deepEqual((await saved()).talk, history);
  await comment(first, 'Is that old plan still on the table?');
  const sent = (await stage.said(heir)).at(-1);
  assert.match(sent, /It has been replaced by “Plan for approval: prints”/);
  assert.doesNotMatch(sent, /This answers what is quoted here|card stays open/);
});

test('a comment on an old settled card describes the answer without changing it', async () => {
  await stage.say(id, SIZE(5));
  const [first] = await open();
  await stage.answer({ id: first.id, option: '1', text: 'In blue' });
  await comment(first, 'That is my remark.');
  const said = (await stage.said(id)).find(m => m.includes('That is my remark.'));
  assert.match(said, /settled[^]*Pocket[^]*In blue/i);
  assert.doesNotMatch(said, /stays open|This answers what is quoted here/);
  assert.equal((await stage.decisions('answered'))[0].answer.text, 'In blue');
});

test('a comment already queued says what happened to the card just before sending', async () => {
  await stage.say(id, SIZE(5));
  const [first] = await open();
  await stage.paseo(p => { p.offline = true; });
  await comment(first, 'Why so much?');
  await stage.say(id, 'Withdrawn: Which size? It is decided elsewhere.');
  await stage.paseo(p => { p.offline = false; });
  await until(async () => (await stage.said(id)).some(m => m.includes('Why so much?')));
  const [said] = await stage.said(id);
  assert.match(said, /The card was withdrawn/);
  assert.doesNotMatch(said, /card stays open/);
  assert.equal((await stage.decisions())[0].state, 'withdrawn');
});

test('all later words are quoted through the sending path, in any language', async () => {
  const late = `${'Routine housekeeping is under way. '.repeat(8).trim()}\n\nNicht ausführen, das ist zu gefährlich.\n\nIt is much more expensive now.`;
  await stage.say(id, [SIZE(5), late]);
  const [first] = await open();
  await stage.answer({ id: first.id, option: '1' });
  const [sent] = await stage.said(id);
  assert.match(sent, /Nicht ausführen, das ist zu gefährlich\./);
  assert.match(sent, /It is much more expensive now\./);
});

test('a card written anew is the same card: its place, its comments and what it said before stay', async () => {
  await stage.say(id, [SIZE(5), ask('Which paper?')]);
  const [size, paper] = await open();
  await comment(size, 'Is that with tax?');
  await stage.say(id, 'No, without.\n\n' + SIZE(6));
  const [now, other, ...more] = await open();
  assert.deepEqual([now.id, now.edition, now.context, now.askedAt, other.id, more.length], [size.id, 1, 'Large costs 6 euros.', size.askedAt, paper.id, 0]);
  assert.ok(now.changedAt > size.askedAt && now.terms !== size.terms);
  assert.deepEqual(now.versions.map((v) => [v.edition, v.context]), [[0, 'Large costs 5 euros.']]);
  assert.deepEqual(now.talk.map((t) => [t.mine, t.text]), [[true, 'Is that with tax?'], [false, 'No, without.']]);
  await assert.rejects(stage.answer({ id: size.id, option: '1', shown: size.terms }), { status: 409, message: /^It has changed since you read it/ });
  await stage.answer({ id: now.id, option: '2' });
  assert.match((await stage.said(id)).at(-1), /"Large"[^]*> Large costs 6 euros\./);
});

test('reading again makes no doubles: after a restart, new IDs from Paseo and a place that is lost', async () => {
  await stage.say(id, [SIZE(5), SIZE(6)]);
  await stage.say(id, [typed('Hm'), SIZE(7)]);
  const [first] = await open(), same = async (what) => assert.deepEqual((await stage.decisions()).map((d) => [d.id, d.context, d.edition]), [[first.id, 'Large costs 7 euros.', 2]], what);
  await same('three times the same card');
  await edit('world.json', () => {});
  await same('after a restart');
  await stage.paseo((p, date) => {
    for (const item of p.logs[id]) if (item.messageId) item.messageId = 'r-' + randomUUID();
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  await same('renamed');
  await edit('world.json', (s) => {
    s.towns[0].governor.trail = [['nowhere', 'nothing']];
    delete s.reads[id];
  });
  await same('from the beginning');
});

test('an answer to the version before never goes out as one to this one, also over a restart, and is on the card', async () => {
  await stage.say(id, SIZE(5));
  const [size] = await open();
  await stage.paseo((p) => { p.offline = true; });
  const { id: cardId, messageId } = (await stage.answer({ id: size.id, option: '2', text: 'And quickly' })).decisions[0];
  assert.equal((await stage.decisions('answered')).length, 1);
  const world = join(stage.home, 'world.json'), before = JSON.parse(await readFile(world, 'utf8'));
  await edit('world.json', () => {});
  await stage.paseo((p, date) => {
    p.offline = false;
    p.logs[id].push({ type: 'assistant_message', messageId: 'n1', text: SIZE(500) });
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  // Let the outbox look again without requesting map state (which would save the world).
  const read = async (name) => JSON.parse(await readFile(join(stage.home, name), 'utf8'));
  await until(async () => (await read('messages.json')).messages.find((m) => m.id === messageId)?.state === 'dropped');
  const receipt = (await read('messages.json')).messages.find((m) => m.id === messageId);
  assert.equal(receipt.body, undefined, 'an older server cannot retry a dropped envelope');
  await edit('world.json', (saved) => Object.assign(saved, before)); // cut power between writing the receipt and saving the world
  assert.equal((await read('world.json')).decisions.find((d) => d.id === cardId).earlier.text, 'And quickly');
  const [now] = await open();
  assert.deepEqual([now.id, now.context, now.earlier.option, now.earlier.text, now.earlier.arrived, await stage.said(id)], [size.id, 'Large costs 500 euros.', 'Large', 'And quickly', undefined, []]);
  await stage.answer({ id: now.id, option: '1' });
  const said = await stage.said(id);
  assert.deepEqual([said.length, /"Pocket"/.test(said[0])], [1, true]);
  assert.equal((await stage.decisions('answered'))[0].earlier, null);
});

test('a card with another title stays the same one when it says what it was called', async () => {
  await stage.say(id, SIZE(5));
  const [size] = await open();
  await comment(size, 'Say what it is for');
  await stage.say(id, ask('Which size for the atlas?', 'Large costs 5 euros.\n  Was: Which size?\n  - Pocket (suggested)\n  - Large'));
  let [now, ...more] = await open();
  assert.deepEqual([now.id, now.question, now.context, now.options.length, now.talk.length, more.length], [size.id, 'Which size for the atlas?', 'Large costs 5 euros.', 2, 1, 0]);
  await stage.say(id, SIZE(7));
  [now, ...more] = await open();
  assert.deepEqual([now.id, now.question, more.length], [size.id, 'Which size?', 0], 'the old title still means it');
  await stage.say(id, ask('Which colour?', 'Was: Which taste?'));
  assert.equal((await open()).length, 2, 'a title that nobody knows makes a new card');
  assert.equal(readDecisions(ask('Buy it?', 'Was: 5 euros, is: 6')).questions[0].context, 'Was: 5 euros, is: 6', 'only a title is one');
  assert.equal(readDecisions(ask('Buy it?', '\n  ```\n  Was: Which size?\n  ```')).questions[0].was, undefined);
});

test('a card that its agent closes says why', async () => {
  await stage.say(id, SIZE(5));
  await stage.say(id, 'Withdrawn: Which size? The printer has only one.');
  const [gone] = await stage.decisions();
  assert.deepEqual([gone.state, gone.reason, gone.note], ['withdrawn', 'The agent does not need it any more', 'The printer has only one.']);
});

// ---- Comments

test('a comment is never an answer, whatever it says and whatever the agent makes of it', async () => {
  await stage.say(id, 'We print it.\n\n' + D + '- **Plan for approval: print run** I would do it.');
  const [plan] = await open(), { state } = await comment(plan, 'Yes, approve it. Go ahead!');
  assert.equal(state, 'waiting');
  const [said] = await stage.said(id);
  assert.match(said, /^About your plan "Plan for approval: print run"\. This is a comment on its card\. It is no answer and no approval, whatever it says\. The card stays open\.\n\nYes, approve it\. Go ahead!\n/);
  assert.doesNotMatch(said, /What the player saw|close it in your reply/);
  stage.clock += 60_000; // one that is at work is looked at less often
  await stage.say(id, [], 'running');
  let [now] = await open();
  assert.deepEqual([now.id, now.terms, now.answer, now.wroteAt], [plan.id, plan.terms, null, null]);
  assert.deepEqual(now.talk.map((t) => [t.text, t.state, t.reading]), [['Yes, approve it. Go ahead!', 'delivered', true]]);
  await stage.say(id, 'Settled: Plan for approval: print run: yes, go');
  [now] = await open();
  assert.equal(now?.id, plan.id, 'a reply to a comment cannot say that the player has answered');
  await stage.say(id, [typed('I said yes'), 'Settled: Plan for approval: print run: yes']);
  assert.equal((await open()).length, 0, 'after the player\'s own words it can');
});

test('the reply to a comment stands on its card, and calls for nobody a second time', async () => {
  await stage.say(id, [SIZE(5), 'That is all.']);
  const [size] = await open();
  await comment(size, 'Is that with tax?');
  await stage.say(id, 'Let me look.', 'running');
  assert.equal((await open())[0].talk.length, 1, 'a word on the way is no reply');
  await stage.say(id, 'No, without. **With tax** it is 6.');
  const [now] = await open(), { attention, towns: [town] } = await stage.game.state();
  assert.deepEqual(now.talk.map((t) => [t.mine, t.text]), [[true, 'Is that with tax?'], [false, 'No, without. **With tax** it is 6.']]);
  assert.deepEqual([now.terms, now.reportedAt, attention.filter((a) => a.agentId === id && !a.earlier), town.governor.unread > 0], [size.terms, null, [], true]);
  await stage.say(id, 'The cover is being drawn. I go on with the next page.');
  assert.equal((await open())[0].talk[1].text, now.talk[1].text, 'once it had come to rest, what it says when a worker wakes it is no reply');
  // The quote says what they had talked about, when that was on the screen.
  await stage.answer({ id: now.id, option: '1', heard: now.talk[1].id });
  assert.match((await stage.said(id)).at(-1), /> Said on the card before:\n> The player: Is that with tax\?\n> You: No, without\. \*\*With tax\*\* it is 6\./);
  await stage.say(id, 'Printed.');
  assert.equal((await stage.decisions())[0].talk.length, 2, 'what is said later belongs to the answer');
});

test('the same comment twice is one, also over a crash, and one that has not left can be taken back', async () => {
  await stage.say(id, SIZE(5));
  const [size] = await open(), messageId = newId();
  await comment(size, 'Hm', messageId);
  await comment(size, 'Hm', messageId);
  assert.deepEqual([(await open())[0].talk.length, (await stage.said(id)).length], [1, 1]);

  await stage.paseo((p) => { p.offline = true; });
  const { messageId: second } = await comment(size, 'And the paper?'), { talk } = (await open())[0];
  assert.deepEqual(talk.map((t) => t.state), ['delivered', 'waiting']);
  await edit('world.json', (s) => s.decisions[0].talk.pop()); // the app died before the world was saved
  assert.deepEqual((await open())[0].talk.map((t) => t.text), ['Hm', 'And the paper?']);
  await stage.game.act('message/drop', { id: second });
  await stage.paseo((p) => { p.offline = false; });
  await stage.game.settled();
  assert.deepEqual([(await open())[0].talk.length, (await stage.said(id)).length], [1, 1]);
});

test('a comment says which card it is about when two have the same title, and is refused where nobody can read it', async () => {
  await stage.say(id, D + '- **Delete it?** `a.log`\n- **Delete it?** `b.log`');
  const [, b] = await open();
  await comment(b, 'Why?');
  assert.match((await stage.said(id))[0], /^About your question "Delete it\?" \(context: "`b\.log`"\)\. This is a comment/);
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { pending: [{ id: 'r1', name: 'bash', description: 'git push' }], updatedAt: date, status: 'running' }));
  const permission = (await open()).find((d) => d.kind === 'permission');
  assert.ok(permission);
  await assert.rejects(comment(permission, 'Why?'), { status: 409, message: /stands still until you answer/ });
  await assert.rejects(comment(b, '  '), { status: 400 });
  await assert.rejects(comment({ id: 'nobody' }, 'Why?'), { status: 404 });
});

test('an older version passes a waiting comment on as it is, and this one finds it again', async () => {
  await stage.say(id, SIZE(5));
  const [size] = await open();
  await stage.paseo((p) => { p.offline = true; });
  await comment(size, 'Why so much?');
  let m;
  await stage.stop();
  const file = join(stage.home, 'messages.json'), mail = JSON.parse(await readFile(file, 'utf8'));
  [m] = mail.messages;
  assert.deepEqual([m.path, m.body.agentId, 'decisions' in m.body], ['send', id, false]);
  assert.match(m.body.prompt, /It is no answer and no approval[^]*Why so much\?/);
  await stage.paseo((p) => { p.offline = false; });
  await stage.say(id, [typed(m.body.prompt + `\n\n[Map] Message ${m.id}.`), 'Paper is dear.']);
  await writeFile(file, JSON.stringify({ ...mail, messages: [{ id: m.id, path: m.path, to: m.to, name: m.name, town: m.town, state: 'delivered', at: stage.clock }] }));
  stage.open();
  assert.deepEqual((await open()).map((d) => [d.id, d.talk.map((t) => t.text)]), [[size.id, ['Why so much?', 'Paper is dear.']]]);
});

// ---- Details and pictures

test('the lead, the details and what decides which is which', () => {
  const card = (context, kind = 'question', question = 'Q?') => pyramid({ kind, question, context });
  assert.deepEqual(card('Why.\n\n  **Details**\n\n  | a |\n  |---|'), { lead: 'Why.', details: '| a |\n|---|', parted: true });
  assert.equal(card('Why.\n```\n**Details**\n```').parted, false);
  assert.deepEqual(card('Short.'), { lead: 'Short.', details: '', parted: false });
  const long = 'First.\n\n' + 'More of it. '.repeat(100).trim();
  assert.deepEqual(card(long), { lead: 'First.', details: long, parted: false, excerpt: true });
  const plan = '## Steps\n\n1. One\n\n' + D + '- **Plan for approval: x** I would start today.\n  It takes a day.';
  assert.deepEqual(card(plan, 'plan', 'Plan for approval: x'), { lead: 'I would start today.\nIt takes a day.', details: '## Steps\n\n1. One', parted: false });
  assert.deepEqual(card('git push', 'permission'), { lead: 'git push', details: '', parted: false });
  assert.deepEqual(readDecisions(ask('Q?', 'Why.\n  - A (suggested)\n  - B\n\n  **Details**\n\n  - one\n  - two')).questions[0].options.map((o) => o.label), ['A', 'B'], 'a list in the details is none of options');
});

test('the short view keeps its first sentences, puts links and tables in Details, and shows pictures large', () => {
  const see = (context) => previewOf({ kind: 'question', question: 'Q?', context });
  assert.deepEqual(see('Two days.'), { lead: 'Two days.', details: '' });
  assert.deepEqual(see('Two days. The west gate is open. There is also a second path.\n\n| A | B |\n|---|---|\n![Gate](gate.png)'),
    { lead: 'Two days. The west gate is open.', details: 'There is also a second path.\n\n| A | B |\n|---|---|', gallery: [{ src: 'gate.png', alt: 'Gate' }] });
  assert.deepEqual(see('Look.\n![A](a.png)\n- ![B](<b c.png>)\nIt ![C](c.png) stays.\n\n**Details**\n\n![D](d.png)'),
    { lead: 'Look.', details: 'It ![C](c.png) stays.\n\n![D](d.png)', gallery: [{ src: 'a.png', alt: 'A' }, { src: 'b c.png', alt: 'B' }] }, 'only pictures on lines of their own above the details are large');
  const link = 'I need this before the change ([#1417](https://example.test/1417)) can go out.';
  assert.deepEqual(see(link), { lead: '', details: link });
  assert.deepEqual(see('It is ready. ' + link), { lead: 'It is ready.', details: link });
  assert.deepEqual(see('Two days. Then run `npm test`.'), { lead: 'Two days.', details: 'Then run `npm test`.' });
  assert.deepEqual(see('One day.\n\n**Details**\n\n```sh\nprintf hello\n```'), { lead: 'One day.', details: '```sh\nprintf hello\n```' });
});

test('the agent hears that the details stood folded, and a change in them is another version', async () => {
  const card = (city) => ask('Buy it?', `It costs 5 euros.\n  - Yes (suggested)\n  - No\n\n  **Details**\n\n  The seller is in ${city}.`);
  await stage.say(id, card('Ghent'));
  const [buy] = await open();
  await stage.answer({ id: buy.id, option: '1', folded: true });
  const [said] = await stage.said(id);
  assert.match(said, /> It costs 5 euros\.\n>\n> \(Below stood details of 23 letters\. The player did not open them\.\)/);
  assert.doesNotMatch(said, /Ghent/);
  await stage.answer({ id: buy.id, option: '2', change: true });
  assert.match((await stage.said(id)).at(-1), /Ghent/, 'opened, they are quoted');
  await stage.say(id, [typed('Again'), card('Ghent')]);
  const [again] = await open();
  await stage.say(id, card('Lagos'));
  const [moved] = await open();
  assert.deepEqual([moved.id, moved.edition], [again.id, 1]);
  await assert.rejects(stage.answer({ id: again.id, option: '1', folded: true, shown: again.terms }), { status: 409 });
});

test('pictures are part of what the player decides on', async () => {
  await stage.game.state();
  const { dir, id: townId } = JSON.parse(await readFile(join(stage.home, 'world.json'), 'utf8')).towns[0], shot = join(dir, 'shot.png');
  const before = join(stage.game.pictures.folder(townId), 'old view.png');
  const card = ask('Ship it?', `![Before](file://${encodeURI(before)}) ![After](${shot}) ![Host](/etc/hostname)`);
  await writeFile(before, png(0));
  await writeFile(shot, png(1));
  await stage.say(id, card);
  const [first] = await open();
  assert.deepEqual(first.pictures.map((p) => [p.alt, Boolean(p.id), p.why]), [['Before', true, undefined], ['After', true, undefined], ['Host', false, 'it is in a folder that this town may not show']]);
  await writeFile(shot, png(2));
  assert.equal((await open())[0].terms, first.terms, 'the card shows the copy');
  await stage.say(id, [typed('Well?'), card]);
  const [now, ...more] = await open();
  assert.deepEqual([now.id, now.edition, more.length, now.pictures[0].id === first.pictures[0].id, now.pictures[1].id === first.pictures[1].id],
    [first.id, 1, 0, true, false], 'the same words with another picture are news');
  await assert.rejects(stage.answer({ id: first.id, text: 'Yes', shown: first.terms }), { status: 409 });
  await stage.answer({ id: now.id, text: 'Yes' });
  const [said] = await stage.said(id);
  assert.ok(said.includes(`"After" (${shot}, its SHA-256 began with ${now.pictures[1].id.slice(0, 16)})\n> Not shown: /etc/hostname (it is in a folder that this town may not show)`), said);
});

// ---- What was said after it

test('later text remains part of the terms and resets at the newest writing of the same card', async () => {
  const late = 'Still at work. '.repeat(60).trim(), firstText = SIZE(5);
  await stage.say(id, [firstText, late]);
  const [first] = await open();
  await stage.say(id, [firstText, 'That is the new wording.']);
  const [now] = await open();
  assert.deepEqual([now.id, now.after, now.versions[0].after], [first.id, 'That is the new wording.', late]);
  await assert.rejects(stage.answer({ id: now.id, option: '1', shown: first.terms }), { status: 409 });
  await stage.answer({ id: now.id, option: '1' });
  const [said] = await stage.said(id);
  assert.match(said, /That is the new wording/);
  assert.doesNotMatch(said, /Still at work/);
});

test('the short view can answer directly; neither a late correction nor unseen details count as agreed to', async () => {
  const request = ask('Choose the west gate?', 'It opens earlier.\n  - Use it (suggested)\n  - Wait\n\n  **Details**\n\n  The east gate is quieter.');
  await stage.say(id, [request, 'Nicht ausführen']);
  const [first] = await open();
  await stage.say(id, [request, 'It is much more expensive now']);
  const [now] = await open();
  assert.equal(first.id, now.id);
  assert.notEqual(first.source, now.source);
  assert.equal(now.origin, first.source, 'the original message can still link to the current card');
  await assert.rejects(stage.answer({ id: first.id, option: '1', summary: true, shown: first.terms }), { status: 409 });
  await stage.answer({ id: now.id, option: '1', summary: true });
  const [said] = await stage.said(id);
  assert.match(said, /It opens earlier\./);
  assert.match(said, /those words were in Details/);
  assert.match(said, /Do not act on terms that were only in Details/);
  assert.doesNotMatch(said, /Nicht ausführen|much more expensive|east gate/);
});
