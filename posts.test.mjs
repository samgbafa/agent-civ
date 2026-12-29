// Posts: a card with pictures to swipe through, and questions that stand with them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lacks } from './cards.mjs';
import { readDecisions } from './decisions.mjs';
import { groupAnswer, placeOf, spotsText } from './public/hud/grouped.js';
import { inlinePaseo, openStage, png, typed } from './testing.mjs';

inlinePaseo();
let stage;
before(async () => { stage = await openStage(); });
after(() => stage.close());

const HEAD = '**Your decisions**\n- **Which harbor page should we build?** All three work on a phone.\n  Without an answer: The old page stays.\n';
const post = (at = '/p') => `${HEAD}  ![Map first](${at}/map.png)
  Question: What do you think of the map?
    - Build it (suggested)
    - Drop it
  ![List first](${at}/list.png)
  Question: What do you like here?
    Answer: several
    - The large times
    - The colors
  ![Dark](${at}/dark.png)
  Question for all: Which sign goes on top?
    - ![Anchor](${at}/anchor.png) Anchor — As before (suggested)
    - ![Boat](${at}/boat.png) Boat — New

  **Details**

  The map takes two seconds.`;
const read = (text) => readDecisions(text).questions[0];
const about = (text) => read(text).questions?.map((q) => [q.title, q.about ?? null]);

test('a question belongs to the picture above it, or to all of them', () => {
  const d = read(post());
  assert.deepEqual(d.gallery, [{ src: '/p/map.png', alt: 'Map first' }, { src: '/p/list.png', alt: 'List first' }, { src: '/p/dark.png', alt: 'Dark' }]);
  assert.deepEqual(d.questions, [
    { title: 'What do you think of the map?', options: [{ id: '1', label: 'Build it', suggested: true }, { id: '2', label: 'Drop it' }], about: '/p/map.png' },
    { title: 'What do you like here?', options: [{ id: '1', label: 'The large times' }, { id: '2', label: 'The colors' }], multi: true, about: '/p/list.png' },
    { title: 'Which sign goes on top?', options: [{ id: '1', label: 'Anchor — As before', suggested: true, picture: '/p/anchor.png' }, { id: '2', label: 'Boat — New', picture: '/p/boat.png' }] }]);
  assert.equal(d.fallback, 'The old page stays.');
  assert.doesNotMatch(d.context.slice(0, d.groupRange[0]) + d.context.slice(d.groupRange[1]), /Question|!\[/);
  assert.deepEqual(lacks({ ...d, context: d.context.replace(/\*\*Details[^]*/, '') }), [], 'its pictures are the background');
});

test('other ways to write a post count too', () => {
  const words = '\n    Answer: in words\n';
  for (const [text, expected] of [
    ['  ![A](/a.png)\n  Question: Good?' + words, [['Good?', '/a.png']]],
    ['  ![A](/a.png)\n\n  **Question:** Good?\n\n  ![B](/b.png)\n\n  Question: Bad?', [['Good?', '/a.png'], ['Bad?', '/b.png']]],
    ['  Question: All?' + words + '  ![A](/a.png)\n  Question: One?' + words, [['All?', null], ['One?', '/a.png']]],
    ['  ![A](/a.png) ![B](/b.png)\n  Question: Which?' + words, [['Which?', null]]],
    ['  Question: Good?\n    ![A](/a.png)\n    - Yes\n    - No', [['Good?', '/a.png']]],
    ['  ![A](/a.png)\n  Question: Good?' + words + '  ![B](/b.png)\n  Question: Good?' + words, [['Good? (A)', '/a.png'], ['Good? (B)', '/b.png']]],
    ['  ![A](/a.png)\n  Topic: Harbor\n  It is blue.\n  Question: Good?\n  Question: Loud?', [['Good?', '/a.png'], ['Loud?', '/a.png']]],
  ]) assert.deepEqual(about(HEAD + text), expected, text);
  const d = read(HEAD + '  ![A](/a.png)\n  Topic: Harbor\n  It is blue.\n  Question: Good?');
  assert.deepEqual([d.gallery, d.topic], [[{ src: '/a.png', alt: 'A. It is blue.' }], 'Harbor']);
  for (const text of ['  Question: Alone?' + words, '  ![A](/a.png)\n  Question: One?\n    - Only this', '  ![A](/a.png)\n  Question: Good?' + words + '  By the way.\n  Question: Lost?' + words])
    assert.equal(about(HEAD + text), undefined, 'never a part of the questions: ' + text);
});

test('an option of an ordinary card can have a picture', () => {
  const d = read(HEAD + '  - ![Anchor](/a.png) Anchor (suggested)\n  - Boat — New ![](/b.png)\n  - ![Neither](/c.png)');
  assert.deepEqual(d.options, [{ id: '1', label: 'Anchor', suggested: true, picture: '/a.png' }, { id: '2', label: 'Boat — New', picture: '/b.png' }, { id: '3', label: 'Neither', picture: '/c.png' }]);
});

test('a spot is named by its picture, its place in words and in per cent', () => {
  assert.deepEqual([[0, 0], [50, 0], [100, 50], [50, 50], [20, 90]].map(([x, y]) => placeOf({ x, y })), ['top left', 'top', 'right', 'middle', 'bottom left']);
  const d = read(post()), none = d.questions.map(({ title }) => ({ title, selected: [], text: '' })), spot = { id: 'a1', src: '/p/list.png', x: 90, y: 5 };
  const say = (more) => groupAnswer(d, [...none, { title: '', selected: [], text: 'Too small', spot: { ...spot, ...more } }], { partial: true });
  assert.match(say().text, /^\*\*Picture 2, “List first”\*\* \(list\.png\)\n\nSpot at the top right \(90% from the left, 5% from the top\): Too small\n\nNot answered: /);
  assert.deepEqual(say().group.at(-1).spot, spot);
  for (const wrong of [{ src: '/etc/hostname' }, { src: '/p/boat.png' }, { x: 101 }, { y: '5' }, { id: '../x' }]) assert.equal(say(wrong), null, JSON.stringify(wrong));
  const all = [{ ...spot, text: 'One' }, { ...spot, src: '/p/gone.png', text: 'Two' }];
  assert.equal(spotsText(all, d.gallery, true), '**Picture 2, “List first”** (list.png)\n\nSpot at the top right (90% from the left, 5% from the top): One\n\n**Picture** (gone.png)\n\nSpot at the top right (90% from the left, 5% from the top): Two');
});

test('the answer names the picture with each question, says what was left out, and comes back when a picture changes', async () => {
  const id = await stage.town(), dir = stage.game.pictures.folder((await stage.game.state()).towns.find((t) => t.governor.id === id).id);
  for (const name of ['map', 'list', 'dark', 'anchor', 'boat']) await writeFile(join(dir, name + '.png'), png(40, 30, name));
  await stage.say(id, post(dir));
  const [d] = await stage.decisions('open');
  assert.deepEqual(d.pictures.map((p) => [p.alt, Boolean(p.id)]), [['Map first', true], ['List first', true], ['Dark', true], ['Anchor', true], ['Boat', true]]);
  const group = [{ title: d.questions[0].title, selected: ['Drop it'], text: 'Too slow' }, { title: d.questions[1].title, selected: [], text: '' }, { title: d.questions[2].title, selected: ['Boat — New'], text: '' }, { title: '', selected: [], text: 'Good work' }];
  await assert.rejects(stage.answer({ id: d.id, group }), { status: 400, message: 'Answer each question before sending' });
  await assert.rejects(stage.answer({ id: d.id, group: group.map((g) => ({ ...g, selected: [], text: '' })), partial: true }), { status: 400 });
  await stage.answer({ id: d.id, group, partial: true, summary: true });
  const [letter] = await stage.said(id), [words, quote] = letter.split('[Map] What the player saw');
  assert.equal(words.split(':\n\n').slice(1).join(':\n\n').trim(), `**Picture 1, “Map first”** (map.png)

What do you think of the map?
- Drop it

Note: Too slow

**All of it**

Which sign goes on top?
- Boat — New

Note: Good work

Not answered: “What do you like here?”`);
  assert.doesNotMatch(quote, /In Details, not quoted as seen/, 'he saw all of these pictures');

  await stage.say(id, [typed('And again'), post(dir).replace('Which harbor page', 'Which quay page')]);
  const [next] = await stage.decisions('open');
  await rm(join(dir, 'boat.png'));
  await stage.answer({ id: next.id, group, partial: true });
  const [back] = await stage.decisions('open');
  assert.deepEqual([back.id, back.earlier?.group.at(-1).text, back.pictures.at(-1).id], [next.id, 'Good work', null]);
});
