import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accessWarning, errandText, forbidden, jobText, letterText, readBlocks, readFields, readJob, readLessons, reportText } from './advising.mjs';
import { deedsIn, isApart, jobOf, lessonChanges, lessonsIn, letterOf, noteOf, posts, profileOf, quieter, reportOnly, strayed, visitsTo, withoutCaveat } from './public/hud/advice.js';
import { arrange } from './public/hud/said.js';

const visit = (id, more) => ({ id, townId: 'a', q: null, r: null, state: 'looking', askedAt: 1, startedAt: 2, endedAt: null, outside: [], ...more });
const TOWNS = [{ id: 'a', q: 5, r: 5 }, { id: 'b', q: 9, r: 9 }];

test('a visit stands on the map only while it runs, on its tile or at its town, and those at one place stand together', () => {
  const advisors = [
    { id: 'x', visits: [visit('1'), visit('2', { q: 6, r: 5 }), visit('3', { state: 'waiting' }), visit('4', { state: 'reported' })] },
    { id: 'y', visits: [visit('5', { state: 'starting' }), visit('6', { townId: 'gone' }), visit('7', { q: 0, r: 0 })] },
  ];
  assert.deepEqual(posts(advisors, TOWNS).map((p) => [p.id, p.q, p.r, p.all.map((x) => x.visit.id)]), [['a', 5, 5, ['1', '5']], ['6,5', 6, 5, ['2']], ['0,0', 0, 0, ['7']]]);
  assert.deepEqual(posts([], TOWNS), []);
});

test('a town lists the visits of all advisors, running ones first and then the newest', () => {
  const advisors = [{ visits: [visit('old', { state: 'reported', endedAt: 10 }), visit('now')] }, { visits: [visit('new', { state: 'failed', endedAt: 20 }), visit('else', { townId: 'b' })] }];
  assert.deepEqual(visitsTo('a', advisors).map((x) => x.visit.id), ['now', 'new', 'old']);
});

test('an advisor calls once, whatever is wrong, for what it may be asking, and not for a report', () => {
  const calls = [{ id: 'a', type: 'error', advisorId: 'x' }, { id: 'b', type: 'report', townId: 't' }, { id: 'c', type: 'error', advisorId: 'x' }, { id: 'm', type: 'maybe', advisorId: 'x' }, { id: 'd', type: 'report', advisorId: 'x' }, { id: 'e', type: 'error', advisorId: 'y' }];
  assert.deepEqual(quieter(calls), [{ ...calls[0], id: 'advisor:x', about: ['a', 'c'] }, calls[1], calls[3], { ...calls[5], id: 'advisor:y', about: ['e'] }]);
  assert.equal(quieter(calls.slice(1))[1].id, 'advisor:x', 'it stays the same call until all of it is dealt with');
  assert.equal(calls[0].about, undefined, 'the state stays as it was');
});

test('a visit that went outside its bounds always says so, also when the server has other words for it', () => {
  for (const [outside, words] of [
    [undefined, null], [[], null], [['web_search: network'], 'used the network'], [['read: path outside the allowed files or folders'], 'read outside its folders'],
    [['fetch: network', 'grep: path outside the allowed files or folders'], 'used the network and read outside its folders'], [['something new'], 'went outside its bounds'],
  ]) assert.equal(strayed({ outside }), words);
});

test('what the app adds to a report is not part of it, and nothing else is taken away', () => {
  const caveat = accessWarning('omp/anthropic/claude-opus-5-6'), seen = '\n\nObserved outside access: web_search: network.';
  assert.ok(caveat);
  for (const added of ['', seen, '\n\n' + caveat, seen + '\n\n' + caveat]) assert.equal(reportOnly('One finding.' + added + '\n', caveat), 'One finding.');
  assert.equal(reportOnly('One finding.' + seen, null), 'One finding.');
  assert.equal(withoutCaveat('One finding.' + seen + '\n\n' + caveat, caveat), 'One finding.' + seen);
  for (const own of [`It says "${caveat}" and that is true.`, 'It writes:\n\nObserved outside access: none\n\nBut there was some.']) assert.equal(reportOnly(own, caveat), own);
});

test('the history of lessons says what each version changed, and one that was refused changes nothing', () => {
  const file = (...lessons) => '# Lessons of Quill\n\n' + lessons.map((l) => `- 2027-03-01: ${l} Case: It was missed.\n`).join('');
  const history = [[5, true, file('B.', 'C.')], [4, false, 'nonsense'], [3, true, file('A.', 'B.')], [2, true, file('A.', 'B.')], [1, true, file('A.')]].map(([at, used, text]) => ({ at, used, text }));
  assert.deepEqual(lessonChanges(history).map(({ at, used, first, added, gone }) => [at, used, first, added, gone]), [
    [5, true, false, ['C.'], ['A.']], [4, false, false, [], []], [2, true, false, ['B.'], []], [1, true, true, ['A.'], []],
  ]);
  const { lessons } = readLessons(file('Look twice: once is luck.'));
  assert.deepEqual(lessonsIn(file('Look twice: once is luck.')), lessons.map(({ id, ...l }) => l), 'read as the server reads it');
});

test('a profile, a job and the rule about Claude mean the same here and on the server', () => {
  const text = '---\nname: Quill\nspecialty: "code smells"\nwhen: After work.\nmodel: antigravity/gemini-4-neon\nnever-on-claude: true\n---\nLook for copies.\n\n---\nAnd more.';
  const { kinds, ...job } = readJob(text);
  assert.deepEqual(profileOf(text), job);
  for (const line of ['when:', 'when:   ', 'when: ""', 'model:', 'specialty: ']) assert.deepEqual(profileOf(`---\n${line}\n---\nLook.`), readJob(`---\n${line}\n---\nLook.`), line);
  assert.deepEqual(profileOf('Look for copies.'), readJob('Look for copies.'));
  const written = jobOf({ specialty: 'Code\nsmells', when: '', instructions: '---\nLook for copies.' });
  assert.deepEqual(readJob(written), { specialty: 'Code smells', when: '', instructions: '---\nLook for copies.' });
  assert.equal(profileOf(jobText({ specialty: 'x', instructions: 'Look.' })).instructions, 'Look.');
  for (const model of ['omp/anthropic/claude-opus-5-6', 'omp/openai-codex/gpt-6.2-sol', 'omp/devin/swe-2', 'antigravity/gemini-4-neon', 'antigravity/mythos', 'omp-two/openai-codex/gpt-6'])
    assert.equal(isApart(model), !forbidden({ neverOnClaude: true }, model), model);
});

test('the blocks an advisor writes are found as the server finds them, and the rest stays as it was', () => {
  const letter = '````letter\nto: Keystone\nvisit: visit-1\nOne finding:\n```js\nif (!x)\n```\n````', go = '```visit\ntown: Keystone\ntile: 3,4\nwork: the parser\nLook at it.\n```';
  for (const message of ['I go.\n\n' + go + '\n\nMore later.', letter + '\n' + go, '```js\n```visit\nno\n```', 'Text\n```lessons\n- One', '```visit\n```', '~~~job\nno\n~~~', ' ```visit\nno\n```', '```job\nYes\n  ```\nstill\n```\nend']) {
    const { words, deeds } = deedsIn(message), { rest, blocks } = readBlocks(message);
    assert.equal(words, rest);
    assert.deepEqual(deeds.map((d) => d.kind), blocks.map((b) => b.kind));
    assert.deepEqual(deeds.map((d) => d.text === null), blocks.map((b) => b.text === null));
  }
  assert.deepEqual(deedsIn(go).deeds, [{ kind: 'visit', ...readFields(readBlocks(go).blocks[0].text, ['town', 'tile', 'work']) }]);
  assert.equal(deedsIn(letter).deeds[0].to, 'Keystone');
});

test('a governor sees the letter of an advisor, and which words of the player came along', () => {
  const said = { name: 'Quill', id: 'agent-1', text: 'One finding.\n\nWhat do you repair?' };
  assert.deepEqual(letterOf(letterText(said)), { text: said.text, player: null });
  const note = (prompt) => noteOf({ id: 'advisornote1a', body: { prompt } });
  assert.deepEqual(note(letterText(said)), { who: 'Quill, your advisor', text: said.text });
  assert.deepEqual(note(letterText({ ...said, id: null })), { who: 'Quill, your advisor', text: said.text });
  assert.deepEqual(note(reportText({ v: { id: 'visit-1', title: 'x', town: 'Keystone', q: null }, text: 'One.\n\nTwo.' })), { who: 'A visit', text: 'One.\n\nTwo.' });
  assert.deepEqual(note('[Map] Your visit did not happen.'), { who: 'The app', text: 'Your visit did not happen.' });
  assert.equal(noteOf({ id: '1a2b', body: { prompt: letterText(said) } }), null, 'the player can write such a line too');
  assert.equal(noteOf({ id: 'advisornote1a', body: null }), null);
  assert.deepEqual(letterOf(letterText({ ...said, player: 'Links must end.\n\nToday.' })), { text: said.text, player: 'Links must end.\n\nToday.' });
});

test('in the conversation with an advisor, what the app says is never shown as the player\'s words', () => {
  const v = { id: 'visit-1a', title: 'the "new" parser', town: 'Keystone', q: 3, r: 4 };
  const items = arrange([
    { key: '1', role: 'user', text: 'You are Quill, an advisor in Agent Civ, a map.' },
    { key: '2', role: 'user', text: 'Look at the parser\n\n' + errandText({ town: { name: 'Keystone' }, tile: '3,4', work: 'the parser' }) },
    { key: '3', role: 'user', text: reportText({ v, text: 'One finding.' }), from: { town: null, name: v.title, visit: v.id } },
    { key: '4', role: 'user', text: reportText({ v: { ...v, q: null }, text: 'One finding.' }), mark: 'advisornote1a' },
    { key: '5', role: 'user', text: '[Map] Your visit "x" to Keystone did not happen.' },
  ]);
  assert.deepEqual(items.map(({ key, ...i }) => i), [
    { type: 'brief', text: 'You are Quill, an advisor in Agent Civ, a map.', question: undefined },
    { type: 'you', text: 'Look at the parser', how: 'Sent to Keystone: the parser', files: undefined, mark: undefined },
    ...[1, 2].map(() => ({ type: 'visited', title: v.title, town: 'Keystone', visit: 'visit-1a', text: 'One finding.' })),
    { type: 'app', text: 'Your visit "x" to Keystone did not happen.' },
  ]);
});

test('the words of another agent never look like the report of a visit', () => {
  const text = reportText({ v: { id: 'visit-1a', title: 'the parser', town: 'Keystone', q: null }, text: 'All is well.' });
  for (const from of [{ town: 'town-1', name: 'Ada' }, { town: null, name: 'Another agent' }, { town: null, advisor: 'advisor-2', name: 'Nora' }, { town: null, name: 'the lexer', visit: 'visit-2b' }])
    assert.deepEqual(arrange([{ key: '1', role: 'user', text, from }]).map(({ key, ...i }) => i), [{ type: 'letter', text, from }]);
  assert.notEqual(arrange([{ key: '1', role: 'user', text }])[0].type, 'visited', 'nor those of somebody without a name');
});
