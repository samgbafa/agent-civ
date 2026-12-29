import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerIn, arrange, awayText, byLast, dayOf, firstNew, isNote, lastAt, lastly, oneLine, readUpTo, stamp, stopOf, when } from './public/hud/said.js';
import { opening } from './text.mjs';

const at = (text) => new Date(text).getTime();
const NOW = at('2027-03-10T15:00:00');
let serial = 0;
const from = (role) => (text, more) => ({ key: 'k' + ++serial, role, text, ...more });
const gov = from('assistant'), you = from('user');
const REPORT = '**Batched reads work.** They are ten times as fast.\n\n- One\n- Two';
const shape = (items) => items.map((i) => (i.type === 'notes' ? 'notes ' + i.notes.length : i.type));

/** What a player who has read all but the last few sees. */
const folded = (said, options) => arrange(said, { readKey: said.at(-1).key, ...options });

test('only what is certain to be a word on the way is folded away', () => {
  for (const text of ['Both reviews are still running.', 'The builder is on it. I will continue when it reports.']) assert.ok(isNote(text), text);
  for (const text of ['Shall I delete the branch?', '**Files are live.** Reload the page.', 'Done.\n\nIt took a day.', '- One\n- Two', 'x'.repeat(500), '1. First',
    'I cannot go on: GitHub refused my key. Everything else is built.', 'The review found three serious faults, so nothing goes live today.', 'One check failed. I run it again.',
    'Nothing will be written to your feed until you approve it.', 'The disk is full and two files are lost.', 'I’m stuck on the login.'])
    assert.ok(!isNote(text), text);
});

test('several notes in a row become one line, and nothing else is ever hidden', () => {
  const said = [you('Build it'), gov('Reading.'), gov('One worker is on it.'), gov('A reviewer checks it.'), gov(REPORT), gov('The release is running.'), gov('Still running.'), gov('Nearly there.'), you('Good'), gov('Six.'), gov('Seven.'), gov('Eight.')];
  const items = folded(said);
  assert.deepEqual(shape(items), ['you', 'notes 3', 'report', 'notes 2', 'note', 'you', 'note', 'note', 'note'], 'the last note stands, unless a report says it all');
  const shown = items.flatMap((i) => (i.notes ? i.notes.map((n) => n.text) : i.text));
  assert.deepEqual(shown, said.map((m) => m.text));
  assert.deepEqual(shape(folded([gov('Reading.'), gov(REPORT), gov('A.'), gov('B.'), gov('C.')])).slice(0, 2), ['note', 'report'], 'one line is not hidden behind another');
});

test('nothing the player has not read is ever folded away, nor any of the latest messages', () => {
  const said = [gov('Reading.'), gov('One worker is on it.'), gov('A reviewer checks it.'), gov('Building.'), gov('Measuring.'), gov('Two left.'), gov('One left.'), gov('Nearly there.')];
  assert.deepEqual(shape(arrange(said)), said.map(() => 'note'), 'nobody has read any of it');
  assert.deepEqual(shape(arrange(said, { newKey: said[3].key, readKey: said[2].key })), ['notes 2', 'note', 'new', 'note', 'note', 'note', 'note', 'note']);
  assert.deepEqual(shape(folded(said)), ['notes 4', 'note', 'note', 'note', 'note'], 'read, but the last three are what matters now');
});

test('a message with a card stays without keeping old updates open, also when it says nothing else, and counts as read', () => {
  const card = [{ kind: 'question', title: 'Which gate?', id: 'c1' }];
  const said = [gov('Reading.'), gov('Measuring.'), gov('', { cards: card }), gov('One moment.', { cards: card }), gov('Writing it down.'), gov('## Report\n\n1. Build it'), gov('More tomorrow.'), gov('Done.'), gov('Waiting.')];
  const items = folded(said);
  assert.deepEqual(items.filter((m) => m.cards).map((m) => [m.key, m.text]), [[said[2].key, ''], [said[3].key, 'One moment.']]);
  assert.ok(items.some((m) => m.notes?.some((n) => n.text === 'Measuring.')));
  assert.equal(firstNew(said, { read: said[1].key, unread: 1 }), 2);
});

test('what the player answered is short, also when its card is gone', () => {
  assert.deepEqual(answerIn('My answer to your question "Shall "all" go?": "Yes, but not today — As above, and more"'), { option: 'Yes, but not today', text: '' });
  assert.deepEqual(answerIn('My answer to your question "Go?" (context: "It is "late": so"): "Yes". Take care.'), { option: 'Yes', text: 'Take care.' });
  assert.deepEqual(answerIn('I changed my answer to your question "Go?". It was "Yes". Now it is: "No"\n\nNot now.\n\nReally.'), { option: 'No', text: 'Not now.\n\nReally.' });
  assert.deepEqual(answerIn('My answer to your question "What name?": Harbor'), { option: null, text: 'Harbor' });
  assert.deepEqual(answerIn('I approve your plan "Plan for approval: reads". Go ahead with it.'), { option: 'Approve', text: '' });
  for (const text of ['My answer is no.', 'My answer to your question "A?": "Yes"\n\nMy answer to your question "B?": "No"']) assert.equal(answerIn(text), null);
});

test('the line for new things stands before the first word the player has not read', () => {
  const said = [you('Build it'), gov('One worker is on it.'), gov(REPORT), you('Thanks'), gov('Next one.'), gov('Still on it.'), gov('Nearly there.')];
  const lead = (read, unread = 1) => ({ read: said[read]?.key ?? null, unread });
  assert.equal(firstNew(said, lead(2)), 4, 'not before what the player wrote');
  assert.equal(firstNew(said, lead(6, 0)), -1);
  assert.deepEqual(shape(arrange(said, { newKey: said[4].key, readKey: said[2].key })), ['you', 'note', 'report', 'you', 'new', 'note', 'note', 'note']);
});

test('when the place where the player stopped is gone, everything here is new', () => {
  const said = [you('And?'), ...Array.from({ length: 59 }, (_, n) => gov(n ? 'Step ' + n + ' is done.' : '**Shall I delete the old table?**'))];
  const newKey = said[firstNew(said, { read: 'long ago', unread: 75 })].key;
  assert.equal(newKey, said[1].key);
  assert.deepEqual(shape(arrange(said, { newKey })).slice(0, 3), ['you', 'new', 'report']);
});

test('screenshots an agent looked at are nothing to read, and never the new part', () => {
  const picture = gov('\n\n![Image](file:///home/x/.paseo/a.webp)\n\n'), said = [gov('Reading.'), picture, gov('It looks right.')];
  assert.deepEqual(shape(arrange(said)), ['note', 'note']);
  assert.equal(firstNew(said, { read: said[0].key, unread: 1 }), 2);
});

test('what the map adds to the player\'s words is told apart, and what they wrote is never cut', () => {
  const [plain, order, question] = arrange([
    you('Ship it.\n\n[Map] Care: standard.'),
    you('Ship it.\n\nToday.\n\n[Map] Care: careful. Begin every plan that waits for approval with the line "Plan for approval". The player wants a workshop (features): label the main worker civ.kind=workshop. The player chose tile 3,4: label the main worker civ.tile="3,4".'),
    you('And passkeys?\n\n[Map] This is a new question. Leave your earlier notes as they are.\n\nNOTES\nWrite'),
  ]);
  assert.deepEqual([plain.text, plain.how], ['Ship it.', 'Standard care']);
  assert.deepEqual([order.text, order.how], ['Ship it.\n\nToday.', 'Careful, workshop, on a tile you chose']);
  assert.equal(question.text, 'And passkeys?');
  const [brief, letter] = arrange([
    you('You are a scout in Agent Civ, a map.\n\nThe player\'s question:\nWhat would\npasskeys take?\n\nThere are no repositories to read yet.\n\nHOW'),
    you('Can you help?', { from: { town: 'town-2', name: 'Harbor' } }),
  ]);
  assert.deepEqual([brief.type, brief.question, letter.type], ['brief', 'What would\npasskeys take?', 'letter']);
  const told = arrange([you('You are the governor of Harbor, a town'), you('You are Ada, the governor of Harbor, a town'), you('Go on\n\n[Map] Your name is Ada. The player chose it.')]);
  assert.deepEqual(told.map((i) => [i.type, i.type === 'you' && i.text]), [['brief', false], ['brief', false], ['you', 'Go on']]);
});

test('dates stand where a day or a long while has passed, and nowhere when the time is not known', () => {
  const said = [gov('One.'), gov('Two.', { at: at('2027-03-09T23:50:00') }), gov('Three.', { at: at('2027-03-10T00:10:00') }), gov('Four.'), gov('Five.', { at: at('2027-03-10T00:40:00') }), gov(REPORT, { at: at('2027-03-10T09:00:00') })];
  assert.deepEqual(shape(arrange(said)), ['note', 'day', 'note', 'day', 'note', 'note', 'note', 'day', 'report'].flatMap((x) => x));
  assert.match(when(at('2027-03-10T09:05:00'), NOW), /9:05/);
  assert.deepEqual(['2027-03-09T23:59:00', '2027-03-05T12:00:00', '2027-02-03T12:00:00', '2026-12-31T12:00:00'].map((t) => when(at(t), NOW)), ['Yesterday', 'Fri', '3 Feb', '31 Dec 2026']);
  assert.match(dayOf(at('2027-03-09T23:59:00'), NOW), /^Yesterday (23|11):59/);
  assert.match(dayOf(at('2027-02-03T12:00:00'), NOW), /^3 Feb, 12:00/);
});

test('how far the player has read ends with the messages, also when an older server gives them no keys', () => {
  const all = () => true;
  assert.equal(readUpTo(['a', 'b', 'c'], 'a', all), 'c');
  assert.equal(readUpTo(['a', 'b', 'c', 'd'], 'a', (key) => key !== 'c'), 'b', 'only with every one before it');
  assert.equal(readUpTo(['b', 'c'], 'a', (key) => key === 'b'), 'b', 'the last one read is not here any more');
  assert.equal(readUpTo(['a', 'b'], 'b', all), null);
  assert.equal(readUpTo([], null, all), null);
  assert.equal(readUpTo([undefined, undefined], undefined, all), undefined);
});

test('a turn that failed is one plain word in every short line, and what an agent says about errors stays as it is', () => {
  const limit = '[System Error] 429 {"type":"error","error":{"type":"rate_limit_error"}} retry-after-ms=8629000', other = '[System Error] connection lost';
  for (const short of [oneLine, opening]) assert.deepEqual([limit, other].map(short), ['Stopped at a usage limit', 'Stopped by an error']);
  for (const own of ['The log says [System Error] 429 twice.', 'I got a 429 and tried again.']) assert.deepEqual([stopOf(own), oneLine(own)], [null, own]);
});

test('one line for the list, without markup', () => {
  const lines = [
    ['\n## What I `found`\nMore', 'More'], ['## Plan', 'Plan'], ['**What is there**\n\n- *Two* files', 'Two files'], ['**It works.**\nMore', 'It works.'], ['**It works.** See [the page](https://a.b/c_d) and snake_case_name.', 'It works. See the page and snake_case_name.'],
    ['1. *First* of all', 'First of all'], ['```\ncode\n```\nThen words', 'Then words'], ['![Image](file:///a.webp)\n\nIt fits.', 'It fits.'], ['---\n> Quoted', 'Quoted'], ['', ''], [null, ''],
  ];
  for (const [text, line] of lines) assert.equal(oneLine(text), line);
});

test('the list goes by the last thing that happened, and whoever works now comes first and says so', () => {
  const lead = (name, agent) => ({ name, agent: { status: 'idle', ...agent }, at: lastAt(agent, 5) });
  const bram = lead('bram', { status: 'working', reportAt: NOW - 3_600_000, lastAt: NOW - 9000, saidAt: NOW - 30_000 });
  const mara = lead('mara', { status: 'working', lastAt: NOW - 1000, saidAt: NOW - 60_000 });
  const quiet = lead('quiet', { reportAt: NOW - 7_200_000, lastAt: NOW - 60_000 }), older = lead('older', { reportAt: NOW - 600_000 }), fresh = lead('fresh', {});
  assert.deepEqual([fresh, older, mara, quiet, bram].sort(byLast).map((l) => l.name), ['bram', 'mara', 'quiet', 'older', 'fresh']);
  assert.equal(lastly(bram.agent, bram.at, NOW), 'working now');
  assert.equal(lastly(quiet.agent, quiet.at, NOW), when(NOW - 60_000, NOW));
  assert.match(stamp(at('2027-03-10T09:05:00'), NOW), /9:05.*, 10 Mar$/);
});

test('the line about a backup says since when, and when the main model is back as far as anybody knows', () => {
  const at = (day, hour, minute = 0) => new Date(2027, 2, day, hour, minute).getTime(), now = at(2, 10), names = { o: 'Opus 5.6', s: 'GPT-6.2 Sol' };
  const line = (away, more) => awayText({ model: 'o', away: away && { model: 's', since: at(2, 9, 7), until: null, chosen: false, held: false, ...away }, ...more }, (id) => names[id], now);
  const clock = (text) => text?.replace(/0?9:07(?: am)?/i, '9:07').replace(/12:00(?: pm)?/i, '12:00');
  assert.equal(clock(line({ until: at(2, 12) })), 'On GPT-6.2 Sol since 9:07, back to Opus 5.6 at about 12:00');
  assert.equal(clock(line({ until: at(4, 12) })), 'On GPT-6.2 Sol since 9:07, back to Opus 5.6 at about Thursday 12:00');
  assert.match(line({ since: at(1, 23) }), /since Monday \S+.*, back to Opus 5\.6 when it has room$/);
  assert.match(line({ until: at(2, 9, 58) }), /back to Opus 5\.6 soon$/);
  assert.match(line({ chosen: true }), /until you change it$/);
  assert.match(line({ held: true, until: at(2, 12) }), /when what it left running has ended$/);
  const checked = (model, more) => ({ stoppedBy: { model, since: at(2, 9, 7) }, ...more });
  assert.equal(clock(line(null, checked('s'))), 'On Opus 5.6 since 9:07, because GPT-6.2 Sol\'s safety check stopped the work');
  assert.equal(line(null, { stoppedBy: { model: 's', since: at(1, 9) } }), null, 'on the main model it is news for a day');
  assert.equal(clock(line({ chosen: true }, checked('o'))), 'On GPT-6.2 Sol since 9:07, because Opus 5.6\'s safety check stopped the work');
  assert.equal(clock(line({ until: at(2, 12) }, checked('x'))), 'On GPT-6.2 Sol since 9:07, because undefined\'s safety check stopped the work, back to Opus 5.6 at about 12:00');
  assert.equal(line(null, { modelMovingTo: 's' }), 'Moving to GPT-6.2 Sol. Messages wait.');
  assert.equal(line(null), null);
  const wish = (status, more) => line(null, { modelWish: { model: 's', error: null }, agent: { status }, ...more });
  assert.deepEqual([wish('working'), wish('idle'), line(null, { modelWish: { model: 's', error: 'No.' }, agent: { status: 'idle' } })], ['Changes to GPT-6.2 Sol when this turn is over', 'Changes to GPT-6.2 Sol in a moment', null]);
  assert.match(line({ model: 'o', until: at(2, 12) }, { choice: 's' }), /^On Opus 5\.6 since .*back to GPT-6\.2 Sol at about/, 'the model that the player chose is the one to go back to');
});
