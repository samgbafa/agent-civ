// reads: skills/
// The map asks an agent, once for each card, to complete one that has no options or hardly any background.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, lstat, mkdir, readFile, readlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { lacks } from './cards.mjs';
import { readDecisions } from './decisions.mjs';
import { previewOf } from './public/hud/pyramid.js';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';

inlinePaseo();

let stage, id;
beforeEach(async () => {
  stage = await openStage({ completes: true });
  id = await stage.town();
});
afterEach(() => stage.close());

const D = '**Your decisions**\n', WHY = 'It matters because the paper runs out on Friday, and then nothing can be printed. I counted the sheets twice and am sure of it. I suggest the thick paper, which held in every test. Against it: it costs twice as much as the thin one.';
const TWO = '\n  - Thick paper; twice the price (suggested)\n  - Thin paper; it can tear';
const card = (question, more = '') => `- **${question}** ${more}`;
const BARE = D + card('Which paper?', 'I would take the thick one.'), WHOLE = D + card('Which paper?', WHY + TWO);
const NOTICE = { type: 'notification', level: 'info', message: 'Agent finished' };
const NOTE = /^\[Map\] This note is from the map, not from the player\./;
const notes = async (agent = id) => (await stage.said(agent)).filter((t) => NOTE.test(t));
/** Looks a few times, as an open page does. */
const look = async (times = 3) => {
  for (let n = 0; n < times; n++) {
    await stage.game.state();
    await stage.game.settled();
  }
};
const asksFor = (note) => [...note.matchAll(/^- "(.+)": (.+)$/gm)].map((m) => m.slice(1));
const governor = async () => (await stage.game.state()).towns.find((t) => t.governor.id === id).governor;
const reports = async () => (await stage.game.state()).attention.filter((a) => a.type === 'report').map((a) => a.detail);
/** Changes the saved world while the app is not running. */
async function edit(change) {
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  change(saved);
  await writeFile(file, JSON.stringify(saved) + '\n');
}

test('what a card lacks is a matter of structure, in any language', () => {
  const of = (text) => lacks(readDecisions(D + text).questions[0]);
  assert.deepEqual(of(card('Which paper?', WHY + TWO)), []);
  assert.deepEqual(of(card('Which paper?', WHY)), ['no options that the map can show']);
  assert.deepEqual(of(card('Which paper?', WHY + TWO.replace(' (suggested)', ''))), ['no options that the map can show'], 'nor can the map show these');
  assert.deepEqual(of(card('Which paper?', 'The thick one.' + TWO)), ['hardly any background']);
  assert.deepEqual(of(card('Which paper?', `[Look](https://example.org/${'x'.repeat(300)})` + TWO)), ['hardly any background'], 'an address says nothing');
  assert.deepEqual(of(card('Welches Papier?', '纸张将在星期五用完，之后就无法再打印任何东西。我数了两遍，对此很有把握。我建议使用厚纸，因为它在每次测试中都没有撕裂。缺点是它的价格是薄纸的两倍。' + TWO)), []);
  assert.deepEqual(of(card('Which paper?', 'The thick one.' + TWO + '\n\n  **Details**\n\n  ' + WHY)), [], 'the details count');
  assert.deepEqual(of(card('Shall I print the invitations on the thick paper from the cupboard?', 'It costs twice as much, and it held in every test.\n  - Yes, on the thick one; 40 euros (suggested)\n  - No, on the thin one; 20 euros, and it can tear')), [], 'short, and all is there');
  assert.deepEqual(of(card('What is it called?', 'I cannot guess.\n  Topic: Names\n  Answer: in words')), [], 'its agent says that it needs words');
  const [free] = readDecisions(D + card('What is it called?', 'I cannot guess.\n  Answer: in words')).questions;
  assert.deepEqual([free.free, free.context], [true, 'I cannot guess.'], 'the player does not see that line');
  assert.equal(readDecisions(D + card('What is it called?', 'x\n\n  **Details**\n  Answer: in words')).questions[0].free, undefined, 'only at the top');
});

test('a card that plainly hands the player a job has to say what was tried, and no other card', () => {
  const options = (suggested) => `\n  - ${suggested} (suggested)\n  - Leave the display empty until the school opens`;
  const of = (question, suggested, more = '') => lacks(readDecisions(D + card(question, WHY + options(suggested) + more)).questions[0]);
  const JOB = ['a job for the player, and not a word on what you tried'], TRIED = '\n\n  **Details**\n\n  **Tried:** the key in TinyCloud Secrets; it was refused.';
  for (const [question, suggested] of [
    ['Will you stop the spare kiln timer yourself?', "I've paused it"], ['Can you check two calendar entries before the tour?', 'Both are fine'],
    ['How do you want to take down the spare sign?', "I've paused it myself"], ['Add the teacher to the roster?', 'I’ve added it; the test can begin'],
  ]) {
    assert.deepEqual(of(question, suggested), JOB, question);
    assert.deepEqual(of(question, suggested, TRIED), [], question);
  }
  for (const [question, suggested] of [
    ['Will you let me read your calendar?', 'Yes, for a week'], ['Spend 44 euros a month on the server?', 'Yes, from today'], ['Will you pay for the domain?', 'Yes, 12 euros a year'],
    ['Sign me in to check the settings?', "I've signed in"], ['May I open the lock for a second?', 'Yes, you run it'], ['Can you live with one minute of downtime?', 'Yes, tonight'],
    ['Will you look at the new design?', "I like it"], ['Can you check the wording?', "It's fine"], ['Shall I pause the old check?', 'Yes, pause it'], ['Close the old account?', "I've decided: close it"],
  ]) assert.deepEqual(of(question, suggested), [], question);
  assert.deepEqual(lacks(readDecisions(D + card('Will you send me the name?', WHY + '\n  Answer: in words')).questions[0]), []);
});

test('a job goes back once: the agent tries, and what it did itself is no card any more', async () => {
  const CHORE = D + card('Will you stop the spare kiln timer yourself?', WHY + "\n  - I've paused it (suggested)\n  - Leave it on");
  await stage.say(id, CHORE);
  assert.equal((await stage.decisions('open')).length, 1, 'the player sees it at once');
  await look();
  const [note, ...more] = await notes();
  assert.deepEqual([asksFor(note), more], [[['Will you stop the spare kiln timer yourself?', 'a job for the player, and not a word on what you tried']], []]);
  assert.match(note, /try it yourself first, as far as you may/);
  await stage.say(id, [NOTICE, CHORE]);
  await look();
  assert.deepEqual([(await stage.decisions('open')).length, (await notes()).length], [1, 1], 'written again without a word on it, it stays');
  await stage.say(id, 'Withdrawn: Will you stop the spare kiln timer yourself? I paused it with the key.');
  await look();
  const [d] = await stage.decisions();
  assert.deepEqual([d.state, d.note], ['withdrawn', 'I paused it with the key.']);
});

test('a further card on a topic that the player has answered is asked about once, and stays in sight', async () => {
  const on = (question, topic, more = WHY) => D + card(question, more + `\n  Topic: ${topic}` + TWO);
  await stage.say(id, on('Repair the press?', 'The press'));
  const [first] = await stage.decisions('open');
  await stage.answer({ id: first.id, option: '1', text: 'And be quick' });
  await stage.say(id, on('Which ink?', 'Ink'));
  await look();
  assert.deepEqual(await notes(), [], 'another topic');
  await stage.say(id, [NOTICE, on('May I put the press back to work?', 'the press')]);
  assert.equal((await stage.decisions('open')).length, 2, 'the player sees it at once');
  await look();
  const [note, ...more] = await notes(), report = (await governor()).reportKey;
  assert.deepEqual([asksFor(note), more], [[['May I put the press back to work?', 'to "Repair the press?" the player already said "Thick paper; twice the price. And be quick". Is this new?']], []]);
  assert.doesNotMatch(note, /lack something/);
  await stage.say(id, 'Still needed: May I put the press back to work? The belt could tear.');
  await look();
  assert.deepEqual([(await stage.decisions('open')).length, (await notes()).length, (await governor()).reportKey], [2, 1, report], 'it stays, and that is no news');
  await stage.say(id, [NOTICE, on('May I put the press back to work?', 'The press', 'New: it costs 40 euros. ' + WHY)]);
  await look();
  assert.equal((await notes()).length, 1, 'once for each card');
});

test('an answer from more than three days ago, or to another town, is no reason to ask', async () => {
  const on = (question) => D + card(question, WHY + '\n  Topic: The press' + TWO), other = await stage.town('Harbor');
  await stage.say(id, on('Repair the press?'));
  const [first] = await stage.decisions('open');
  await stage.answer({ id: first.id, option: '1' });
  await stage.say(other, on('Buy a second press?'));
  await look();
  assert.deepEqual(await notes(other), []);
  stage.clock += 3 * 86_400_000;
  await stage.say(id, on('Paint the press?'));
  await look();
  assert.deepEqual(await notes(), []);
});

const HOUR = 3_600_000, on = (name, more = '') => card(`Which ${name}?`, WHY + more + TWO);

test('a card that has waited for six hours is asked about once, all of an agent in one note, and the map changes nothing itself', async () => {
  await stage.say(id, [D + on('paper'), D + on('ink')]);
  stage.clock += 5 * HOUR;
  await look();
  assert.deepEqual(await notes(), []);
  await stage.say(id, [NOTICE, D + on('glue')]);
  stage.clock += HOUR;
  await look();
  const [note, ...more] = await notes();
  assert.deepEqual([asksFor(note).map(([q]) => q), more], [['Which paper?', 'Which ink?'], []]);
  assert.doesNotMatch(note, /cards open/, 'three are not too many');
  const before = await stage.decisions('open'), report = (await governor()).reportKey;
  await stage.say(id, 'Still needed: Which paper?\nWithdrawn: Which ink? We have some.');
  await look();
  const paper = (all) => all.find((d) => d.question === 'Which paper?'), after = await stage.decisions('open');
  assert.deepEqual([after.map((d) => d.question).sort(), paper(after).edition, paper(after).reportedAt, (await governor()).reportKey], [['Which glue?', 'Which paper?'], paper(before).edition, paper(before).reportedAt, report]);
  stage.clock += 5 * HOUR;
  await look();
  assert.equal((await notes()).length, 1, 'the third is old by now, but nobody is asked more than once in six hours');
  stage.clock += HOUR;
  stage.game.opened(); // it is midnight
  await look();
  assert.deepEqual([(await notes()).length, asksFor((await notes())[1]).map(([q]) => q)], [2, ['Which glue?']]);
  await stage.say(id, 'Still needed: Which glue?');
  stage.clock += 9 * HOUR;
  await look();
  stage.game.opened();
  stage.clock += 8 * HOUR;
  await look();
  assert.equal((await notes()).length, 2, 'once for each card');
});

test('at night nobody is asked about age, until the player opens the map or it is morning', async () => {
  const at = (hour) => { stage.clock = Date.parse(`2027-03-02T${hour}:00Z`); };
  stage.clock = Date.parse('2027-03-01T18:30:00Z');
  await stage.say(id, D + on('paper'));
  stage.game.opened(); // in the evening, before it was old
  at('01:00');
  await look();
  assert.deepEqual(await notes(), []);
  at('06:00');
  await look();
  assert.equal((await notes()).length, 1, 'in the morning, before the player comes');
  await stage.say(id, 'Still needed: Which paper?');
  at('19:00');
  await stage.say(id, [NOTICE, D + on('ink')]);
  stage.clock = Date.parse('2027-03-03T02:00:00Z');
  await look();
  assert.equal((await notes()).length, 1);
  stage.game.opened();
  await look();
  assert.equal((await notes()).length, 2, 'the player is there');
});

test('with more than four open, the same note asks to combine some', async () => {
  await stage.say(id, [D + ['paper', 'ink', 'glue', 'size', 'day'].map((name) => on(name)).join('\n')]);
  await look();
  assert.deepEqual(await notes(), [], 'not for their number alone');
  stage.clock += 6 * HOUR;
  await look();
  const [note, ...more] = await notes();
  assert.deepEqual([asksFor(note).length, more], [5, []]);
  assert.match(note, /You have 5 cards open, and 4 are as many as/);
  assert.equal((await stage.decisions('open')).length, 5, 'the player still sees all of them');
});

test('a card that was put off is left alone until it comes back, and at a limit an agent hears nothing of age', async () => {
  await stage.say(id, D + on('paper'));
  const [d] = await stage.decisions('open');
  stage.clock += 2 * HOUR;
  await stage.game.act('decision/later', { id: d.id, shown: d.terms, delay: 5 * HOUR });
  stage.clock += 4.5 * HOUR;
  await look();
  assert.deepEqual(await notes(), []);
  await stage.say(id, [NOTICE, '[System Error] Codex error event: The usage limit has been reached (code=usage_limit_reached)'], 'error');
  stage.clock += HOUR;
  await look();
  assert.deepEqual(await notes(), []);
  await stage.say(id, [typed('Go on, please'), 'I am back.']);
  await look();
  assert.equal((await notes()).length, 1);
});

test('a bare card is shown at once, and its agent is asked once to complete it, in the name of the map', async () => {
  await stage.say(id, 'The press works again.\n\n' + BARE);
  const [d] = await stage.decisions('open');
  assert.equal(d.question, 'Which paper?', 'it is there before anybody is asked');
  await look();
  const [note, ...more] = await notes();
  assert.deepEqual([asksFor(note), more], [[['Which paper?', 'no options that the map can show, hardly any background']], []]);
  assert.match(note, /skills\/cards\/SKILL\.md/);
  const state = await stage.game.state();
  assert.deepEqual(state.messages, [], 'the player wrote nothing');
  assert.deepEqual(state.decisions.map((o) => [o.id, o.state, o.wroteAt, o.reportedAt]), [[d.id, 'open', null, null]]);
  const shown = (await stage.game.activity(id)).at(-1);
  assert.equal(shown.from.name, 'The map');

  await stage.say(id, WHOLE);
  await look();
  const [after] = await stage.decisions('open');
  assert.deepEqual([after.id, after.options.length, after.edition], [d.id, 2, 1], 'the same card, written anew');
  assert.equal((await notes()).length, 1);
});

test('the answer to the note is no news, and the report before stays the one to read', async () => {
  const REPORT = 'The press works again. It was the belt, and I have put in a new one.';
  await stage.say(id, REPORT + '\n\n' + BARE + '\n- **Which ink?** ' + WHY + TWO);
  const before = await governor(), calls = await reports();
  assert.deepEqual([before.unread, before.news, before.more, calls], [1, 1, 0, [REPORT]]);
  await look();
  await stage.say(id, 'I have completed the card.\n\n' + WHOLE);
  await look();
  const after = await governor();
  assert.deepEqual([after.unread, after.news, after.more, after.reportKey, after.report], [1, 1, 0, before.reportKey, before.report]);
  assert.deepEqual(await reports(), calls);
  assert.deepEqual((await stage.decisions('open')).map((d) => [d.question, d.options.length, d.reportedAt]).sort(), [['Which ink?', 2, null], ['Which paper?', 2, null]], 'the other card does not look forgotten');
  await stage.game.act('read', { agentId: id, key: before.reportKey });
  assert.deepEqual([(await governor()).unread, await reports()], [0, []]);
  await stage.say(id, [NOTICE, 'The ink has arrived too. ' + WHY]);
  assert.deepEqual([(await governor()).unread, (await reports()).length], [1, 1], 'the next report counts again');
});

test('an answer to the note that says something else is a report', async () => {
  await stage.say(id, BARE);
  await look();
  await stage.say(id, 'I cannot complete it. The shelf broke, and all of the paper got wet. ' + WHY);
  await look();
  const { unread, report } = await governor();
  assert.deepEqual([unread > 0, report.startsWith('I cannot complete it'), (await reports()).length], [true, true, 1]);
  assert.equal((await notes()).length, 1);
});

test('one note for all cards of a message, and none for those that lack nothing or need words', async () => {
  await stage.say(id, [D + card('Which paper?', WHY), card('Which ink?', WHY + TWO), card('What is it called?', 'I cannot guess.\n  Answer: in words'), card('Which size?', 'Large.' + TWO)].join('\n'));
  await look();
  const all = await notes();
  assert.equal(all.length, 1);
  assert.deepEqual(asksFor(all[0]), [['Which paper?', 'no options that the map can show'], ['Which size?', 'hardly any background']]);
});

test('no loop: an answer with other bare cards, or with the same one again, is left as it is', async () => {
  await stage.say(id, BARE);
  await look();
  await stage.say(id, D + card('Which paper, then?', 'Thick.') + '\n' + card('Which paper?', 'Really the thick one.'));
  await look();
  assert.equal((await stage.decisions('open')).length, 2);
  assert.equal((await notes()).length, 1);
  await stage.say(id, [NOTICE, D + card('Which paper?', 'As I said.')]);
  await look();
  assert.equal((await notes()).length, 1, 'once for each card, however often it is written');
  await stage.say(id, [NOTICE, D + card('Which glue?', 'The strong one.')]);
  await look();
  assert.deepEqual(asksFor((await notes())[1]).map(([q]) => q), ['Which glue?'], 'another card in another message is another matter');
});

test('the turn that answers the note can be longer than what is read of it', async () => {
  await stage.say(id, BARE);
  await look();
  const work = (n) => Array.from({ length: n }, (_, i) => ({ type: 'tool_call', callId: 'c' + n + i, name: 'read', status: 'completed', detail: { type: 'read' } }));
  await stage.say(id, [...work(20), 'I look at the shelf first.'], 'running');
  await stage.say(id, [...work(5), 'And at the box.'], 'running');
  stage.clock += 60_000;
  await look();
  await stage.say(id, [...work(260), D + card('Which paper, then?', 'Thick.')]);
  await look();
  assert.equal((await stage.decisions('open')).length, 2);
  assert.equal((await notes()).length, 1);
});

test('an agent hears nothing while it works, after the player stopped it, at its limit, or with mail on its way', async () => {
  stage.clock += 60_000;
  await stage.say(id, [BARE, 'I go on with the ink.'], 'running');
  await look();
  assert.deepEqual([(await stage.decisions('open')).length, (await notes()).length], [1, 0]);
  await stage.game.act('cancel', { agentId: id });
  await look();
  assert.deepEqual(await notes(), [], 'the player stopped it');
  await stage.game.act('send', { agentId: id, prompt: 'Go on' });
  await stage.game.settled();
  await look();
  assert.deepEqual(await notes(), []);
  await stage.say(id, '[System Error] Codex error event: The usage limit has been reached (code=usage_limit_reached)', 'error');
  await look();
  assert.deepEqual(await notes(), [], 'it stands at its limit');
  await stage.say(id, [typed('Go on, please'), 'I am back.'], 'idle', (p) => { p.offline = 'send'; });
  await stage.game.act('send', { agentId: id, prompt: 'Which paper is thicker?' });
  await look();
  await stage.paseo((p) => { delete p.offline; });
  await until(async () => (await stage.said(id)).some((t) => t.startsWith('Which paper is thicker?')));
  assert.deepEqual(await notes(), [], 'the player comes first');
  await stage.say(id, 'The first.');
  await look();
  assert.equal((await notes()).length, 1, 'then it is asked');
});

test('nobody is asked who hands over, and the next governor is not asked for the cards of the one before', async () => {
  const { towns: [town], models } = await stage.game.state();
  await stage.paseo((p) => { p.offline = 'send'; });
  await stage.say(id, BARE);
  await look(1);
  await stage.game.act('governor/replace', { townId: town.id, agentId: id, name: 'Olga', model: models[1].id });
  await stage.paseo((p) => {
    delete p.offline;
    p.ready = 'I have read it.';
  });
  await until(async () => (await stage.game.state()).towns[0].governor.id !== id, 'the new governor takes office');
  await look();
  assert.deepEqual([...await notes(), ...await notes((await stage.game.state()).towns[0].governor.id)], []);
  assert.equal((await stage.decisions('open')).length, 1);
});

test('cards from before the update are left alone, also when they are written again', async () => {
  await stage.paseo((p) => { p.offline = 'send'; });
  await stage.say(id, BARE);
  await look(1);
  await edit((saved) => { for (const d of saved.decisions) delete d.mayAsk; });
  await stage.paseo((p) => { delete p.offline; });
  stage.open();
  await look();
  await stage.say(id, [NOTICE, D + card('Which paper?', 'The thick one, I think.')]);
  await look();
  assert.deepEqual(await notes(), []);
});

test('a copy of the world asks nobody, because it reaches the same agents', async () => {
  await stage.stop();
  stage.open({ completes: undefined, continues: false });
  await stage.say(id, BARE);
  await look();
  assert.deepEqual([(await stage.decisions('open')).length, await notes()], [1, []]);
});

test('the note never goes out twice, whatever becomes of it', async () => {
  await stage.paseo((p) => { p.mute = 'send'; }); // Paseo has it, but its answer is lost
  await stage.say(id, BARE);
  await look();
  await until(async () => (await notes()).length === 1);
  await stage.stop();
  await stage.paseo((p) => { delete p.mute; });
  stage.open();
  await look(5);
  assert.equal((await notes()).length, 1);
  await stage.say(id, [typed('Thanks'), D + card('Which glue?', 'The strong one.')], 'running');
  await stage.paseo((p) => { p.refuse = 'send'; });
  await stage.say(id, []);
  await look(5);
  await stage.paseo((p) => { delete p.refuse; });
  await look(5);
  assert.equal((await notes()).length, 1, 'Paseo did not take the second one, and the map lets it be');
  assert.deepEqual((await stage.game.state()).attention.filter((a) => a.type === 'error'), [], 'the player hears nothing of that');
});

test('an answer that the player gives first makes the note needless', async () => {
  await stage.paseo((p) => { p.offline = 'send'; });
  await stage.say(id, BARE);
  const [d] = await stage.decisions('open');
  await stage.answer({ id: d.id, text: 'The thick one' });
  await stage.paseo((p) => { delete p.offline; });
  await until(async () => (await stage.said(id)).length === 1);
  await stage.say(id, 'Good.');
  await look();
  assert.deepEqual(await notes(), []);
});

test('the skill: its good cards are whole for the map, and its bad one is not', async () => {
  const read = async (name) => [...(await readFile(join(import.meta.dirname, 'skills/cards', name), 'utf8')).matchAll(/```\n(\*\*Your decisions[^]*?)\n```/g)].map(([, text]) => readDecisions(text));
  const [[own], [bad, good, words, , access, job, tried]] = [await read('SKILL.md'), await read('examples.md')];
  assert.deepEqual(lacks(job.questions[0]), ['a job for the player, and not a word on what you tried']);
  for (const { questions: [d], rest } of [own, good, access, tried]) assert.deepEqual([lacks(d), d.options.length, Boolean(d.topic), rest.replace(D.trim(), '').trim()], [[], 3, true, '']);
  assert.ok(own.questions[0].deadline);
  for (const { questions: [d] } of [own, good, words, access]) assert.equal(previewOf(d).lead, d.context.split('\n')[0], 'the feed shows its short text whole');
  assert.deepEqual([lacks(words.questions[0]), words.questions[0].free, lacks(bad.questions[0])], [[], true, ['no options that the map can show']]);
});

test('the skills are linked where agents look, and only links of this folder are taken away', async () => {
  const home = join(stage.root, 'home'), app = join(stage.root, 'app/skills'), dirs = ['test-skills/primary', 'test-skills/secondary'], links = dirs.map((path) => join(home, path, 'cards'));
  await cp(join(import.meta.dirname, 'skills'), app, { recursive: true });
  await cp(join(import.meta.dirname, 'installation.mjs'), join(app, '..', 'installation.mjs'));
  const run = (...args) => new Promise((resolve) => execFile(process.execPath, [join(app, 'install.mjs'), ...args], { env: { ...process.env, HOME: home, CIV_SKILL_DIRS: dirs.join(':') } }, (error) => resolve(error?.code ?? 0)));
  assert.equal(await run(), 0);
  await assert.rejects(lstat(links[0]), 'without a word it changes nothing');
  await mkdir(links[1], { recursive: true }); // somebody else's
  assert.equal(await run('install'), 1);
  assert.equal(await readlink(links[0]), join(app, 'cards'));
  assert.equal(await run('remove'), 1);
  await assert.rejects(lstat(links[0]));
  assert.ok((await lstat(links[1])).isDirectory());
});
