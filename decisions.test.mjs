import { diskAdvice } from './installation.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { charter, withoutAsking } from './charter.mjs';
import { readDecisions } from './decisions.mjs';
import { openRecordings } from './recordings.mjs';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';
import { condense } from './text.mjs';

inlinePaseo();

const notice = () => ({ type: 'notification', level: 'info', message: 'Background job ended' });
const steps = (n) => Array.from({ length: n }, (_, i) => ({ type: 'tool_call', callId: 'step-' + randomUUID() + i, name: 'bash', status: 'completed' }));
/** Paseo starts again and calls every message something else. */
const renamed = (id) => stage.paseo((p, date) => {
  for (const item of p.logs[id]) if (item.messageId) item.messageId = 'r-' + randomUUID();
  Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
});

let stage;
beforeEach(async () => { stage = await openStage(); });
afterEach(() => stage.close());

const FORM = `The parser is done.

**Your decisions**
- **Should lessons count at once, or wait for your yes?** You can remove any of them later.
  - At once (suggested)
  - Wait for my yes
- **What should the town be called?** I have no favourite.`;
const refusal = (status, message) => ({ name: 'Error', status, message });
const brief = (list) => list.map((d) => [d.question, d.state]);
const ask = (question, more = '') => `**Your decisions**\n- **${question}** ${more}`;
const planned = (name, text = 'First this, then that.') => `${text}\n\n**Your decisions**\n- **Plan for approval: ${name}** I would do it.`;
/** Paseo is away while something is answered, and then the governor turns out to have said something first. */
const overtaken = async (id, given, said) => {
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer(given);
  await stage.paseo((p, date) => {
    p.offline = false;
    p.logs[id].push({ type: 'assistant_message', messageId: 'o-' + date, text: said });
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
};

/** Its question was closed before the answer got there. */
const cameLate = (id) => until(async () => (await stage.decisions()).some((d) => d.id === id && d.moot && d.answer.delivery === 'refused'));

// ---- Reading

/** Only what matters for a report: the questions, how their context begins, and the options. */
const found = (text) => readDecisions(text).questions.map(({ question, context, options }) =>
  [question, context.slice(0, 14), ...options.map((o) => o.label + (o.suggested ? '*' : ''))]);

test('the form governors learn: options, the suggested one, and questions for words', () => {
  assert.deepEqual(found(FORM), [
    ['Should lessons count at once, or wait for your yes?', 'You can remove', 'At once*', 'Wait for my yes'],
    ['What should the town be called?', 'I have no favo'],
  ]);
  const example = /\*\*Your decisions\*\*[^]*?\n\n/.exec(charter({ regions: [], newProject: true, governor: { name: 'Ada' } }, {}))[0];
  assert.deepEqual(found(example), [['One short question?', 'Why it matters', 'First option, and what follows from it: a cost, a loss, a step that can\'t be undone*', 'Second option, and what follows from it']], 'the example in the charter is right');
});

test('reading takes no longer than the text is long', () => {
  const many = (text) => text.repeat(Math.ceil(100_000 / text.length)), begun = process.cpuUsage();
  for (const text of ['\n', 'a', 'a ', 'a? ', '? ', '- a\n', '  - a\n', '  - a (suggested)\n', '- **a?**\n', '- **a?** ', '**', '*', '`', '` ', '```\n', '```a\n', '~~~~\n```\n', '# a\n', '> x\n', 'Settled: a ', '\t', '[', '[a](', '(suggested) '])
    for (const all of [many(text), '**Your decisions**\n' + many(text), '**Your decisions**\n- **a?**' + many(text), '**Your decisions**\n- **' + many(text) + '?**']) readDecisions(all);
  const { user, system } = process.cpuUsage(begun), ms = (user + system) / 1000;
  assert.ok(ms < 6000, ms + ' ms'); // one that goes over the text again and again needs minutes
});

// What governors can write, and what the player gets: [question, context, ...options], * for the suggested one.
// The first ones are from an independent review, which broke the reader before this one with them.
const D = '**Your decisions**\n';
const TWO = ['Second?', 'More.'], SECOND = '\n- **Second?** More.';
const CASES = [
  // The words of a question all arrive.
  ['a command in code', D + '- **May I run this on the server?**\n  ```\n  rm -rf /srv/data\n  ```\n  - Yes (suggested)\n  - No',
    [['May I run this on the server?', '  ```\n  rm -rf /srv/data\n  ```', 'Yes*', 'No']]],
  ['code that is not indented', D + '- **Run it?** This:\n```sh\nrm -rf /srv/data\n```' + SECOND, [['Run it?', 'This:\n```sh\nrm -rf /srv/data\n```'], TWO]],
  ['a quote', D + '- **Send this?** I would.\n  > Dear Linden,\n  > no.' + SECOND, [['Send this?', 'I would.\n  > Dear Linden,\n  > no.'], TWO]],
  ['code with a question and a title in it', D + '- **Use this text?**\n  ```\n**Your decisions**\n- **Really?** x\n# Title\n  ```' + SECOND,
    [['Use this text?', '  ```\n**Your decisions**\n- **Really?** x\n# Title\n  ```'], TWO]],
  ['code that nobody closed', D + '- **Run it?** This:\n```\nnpm test' + SECOND, [['Run it?', 'This:\n```\nnpm test' + SECOND]]],
  ['signs that are not markup', D + '- **Delete `*.log` and `__init__`, 2**3 files?** All of `/tmp/*`.\n  - Only `*.log` (suggested)\n  - All of `*`', [['Delete *.log and __init__, 2**3 files?', 'All of `/tmp/*`.', 'Only *.log*', 'All of *']]],
  ['a warning in bold', D + '- **Go on?** I would.\n\n**Warning:**\nthis deletes the data.', [['Go on?', 'I would.\n\n**Warning:**\nthis deletes the data.']]],
  // No question gets lost behind another one.
  ['a sentence below the options', D + '- **First?** Why.\n  - A (suggested)\n  - B\n\nBoth are cheap.\n' + SECOND, [['First?', 'Why.\n\nBoth are cheap.', 'A*', 'B'], TWO]],
  ['a table that is not indented', D + '- **First?**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n' + SECOND, [['First?', '| a | b |\n|---|---|\n| 1 | 2 |'], TWO]],
  ['a line across', D + '- **First?** Why.\n  - A (suggested)\n  - B\n\n---\n' + SECOND, [['First?', 'Why.\n\n---', 'A*', 'B'], TWO]],
  ['an indented paragraph below the options', D + '- **First?** Why.\n  - A (suggested)\n  - B\n\n  I would take A.\n' + SECOND, [['First?', 'Why.\n\n  I would take A.', 'A*', 'B'], TWO]],
  ['a first word that sounds like none', D + '- **Nothing is backed up. Set up backups?** Soon.' + SECOND, [['Nothing is backed up. Set up backups?', 'Soon.'], TWO]],
  ['a bold sentence between them', D + '- **First?** Why.\n\n**This one is urgent.**\n' + SECOND, [['First?', 'Why.\n\n**This one is urgent.**'], TWO]],
  ['a bullet between them that asks nothing', D + '- **First?** Why.\n- By the way, it is late.' + SECOND, [['First?', 'Why.\n- By the way, it is late.'], TWO]],
  ['blank lines everywhere', D + '\n\n- **First?** Why.\n\n\n' + SECOND + '\n\n', [['First?', 'Why.'], TWO]],
  ['words between the title and the first one', D + 'Two things, both small:\n\n- **First?** Why.' + SECOND, [['First?', 'Why.'], TWO]],
  ['two that ask the same about different things', D + '- **Delete it?** `a.log`\n- **Delete it?** `b.log`', [['Delete it?', '`a.log`'], ['Delete it?', '`b.log`']]],
  ['two sections', D + '- **First?** Why.\n\n## Evidence\nIt works.\n\n## Your decisions\n- **Second?** More.', [['First?', 'Why.'], TWO]],
  ['numbers, and lines from Windows', '## Your decisions:\r\n1. **First?** Why.\r\n2) **Second?** More.', [['First?', 'Why.'], TWO]],
  ['the question mark behind the bold', D + '- **May I**? I would.\n- **Ship "it now?"** Or not.', [['May I?', 'I would.'], ['Ship "it now?"', 'Or not.']]],
  ['the title with its colon, or for one', '**Your decisions:**\n- **First?** Why.\n\n### **Your decision**\n* **Second?** More.', [['First?', 'Why.'], TWO]],
  // Nothing is a decision that is none.
  ['the answer behind the title', '**Your decision:** yes. The cache is clean, and I went on.\n- **Did it work?** Yes.', []],
  ['more on the line of the title', '**Your decisions** (2)\n- **First?** Why.', []],
  ['the title in a sentence', 'Your decisions were clear.\n- **Did it work?** Yes.', []],
  ['things that are settled', D + '- **Parser:** you approved it.\n- ~~**Lexer?**~~ settled\n- [x] **Cache?** done\n- The name is Lantern.', []],
  ['another title', '## Decisions I made\n- **Use SQLite?** Yes.\n\n**Your decisions so far**\n- **Postgres?** No.', []],
  ['nothing to decide', D + '- None.\n\nNothing right now.', []],
  ['a heading ends it', D + '- **First?** Why.\n\n## What I did\n- **Did the tests pass?** Yes.', [['First?', 'Why.']]],
  ['a bold line is no heading', D + '- **First?** Why.\n\n**What I checked**\n- **Did the tests pass?** Yes.', [['First?', 'Why.\n\n**What I checked**'], ['Did the tests pass?', 'Yes.']]],
  ['two spaces that break a line', D + '- **First?** Why.  \n  More.  \n  Enough.', [['First?', 'Why.  \n  More.  \n  Enough.']]],
  ['a question over two lines', D + '- **Shall I move all of it\n  to the new server?** I would.' + SECOND, [['Shall I move all of it to the new server?', 'I would.'], TWO]],
  ['other signs behind the question mark', D + '- **Ship it? 🚀** Yes.\n- **¿Seguimos?!** Sí.\n- **始めますか？** はい。', [['Ship it? 🚀', 'Yes.'], ['¿Seguimos?!', 'Sí.'], ['始めますか？', 'はい。']]],
  ['a question mark somewhere in the bold', D + '- **Done? Yes, all of it.** Fine.', []],
  ['a list of reasons, and one of options', D + '- **First?** It is:\n  - fast\n  - safe\n  So:\n  - A (suggested)\n  - B', [['First?', 'It is:\n  - fast\n  - safe\n  So:', 'A*', 'B']]],
  ['the reason in the line of an option', D + '- **First?**\n  - **A** (suggested): it is cheap\n  - **B**: it is fast', [['First?', '', 'A: it is cheap*', 'B: it is fast']]],
  ['an example in code', 'Like this:\n```\n' + D + '- **Really?** No.\n```', []],
  ['somebody else in a quote', '> **Your decisions**\n> - **Really?** No.', []],
  ['a question that is not bold', D + '- Shall I go on? I would.', []],
  ['a question without a bullet', D + '\n**Shall I go on?** I would.', []],
  // Options.
  ['options one space in', D + '- **First?** Why.\n - A (suggested)\n - B' + SECOND, [['First?', 'Why.', 'A*', 'B'], TWO]],
  ['options behind a tab', D + '- **First?** Why.\n\t- A (suggested)\n\t- B' + SECOND, [['First?', 'Why.', 'A*', 'B'], TWO]],
  ['options that are questions', D + '- **When?** Why.\n  - **Now?** (suggested)\n  - **Later?**' + SECOND, [['When?', 'Why.', 'Now?*', 'Later?'], TWO]],
  ['options that are not indented', D + '- **First?** Why.\n- A (suggested)\n- B', [['First?', 'Why.\n- A (suggested)\n- B']]],
  ['a list without a suggestion', D + '- **First?** Both work:\n  - It is fast\n  - It is safe', [['First?', 'Both work:\n  - It is fast\n  - It is safe']]],
  ['two suggestions', D + '- **First?**\n  - A (suggested)\n  - B (suggested)', [['First?', '  - A (suggested)\n  - B (suggested)']]],
  ['an option with more below it', D + '- **First?**\n  - A\n    - It costs 500 euros\n  - B (suggested)\n  - C', [['First?', '  - A\n    - It costs 500 euros\n  - B (suggested)\n  - C']]],
  ['an option that goes on in the next line', D + '- **First?**\n  - A (suggested)\n    for 500 euros\n  - B', [['First?', '  - A (suggested)\n    for 500 euros\n  - B']]],
  ['spaces in an option that is code', D + '- **Which  one?**\n  - `grep "a  b"`  now (suggested)\n  - `grep "a b"` now', [['Which one?', '', 'grep "a  b" now*', 'grep "a b" now']]],
  ['options in code', D + '- **First?**\n  ```\n  - A (suggested)\n  - B\n  ```', [['First?', '  ```\n  - A (suggested)\n  - B\n  ```']]],
  ['two options that are the same', D + '- **First?**\n  - A (suggested)\n  - a', [['First?', '  - A (suggested)\n  - a']]],
  ['words before the options and after them', D + '- **First?** Why.\n  Take your time.\n  - A (suggested)\n  - B\n  Any of them is fine.', [['First?', 'Why.\n  Take your time.\n  Any of them is fine.', 'A*', 'B']]],
];
test('what governors write, and which decisions the player gets', () => {
  const got = (text) => readDecisions(text).questions.map(({ question, context, options }) => [question, context, ...options.map((o) => o.label + (o.suggested ? '*' : ''))]);
  for (const [what, text, expected] of CASES) assert.deepEqual(got(text), expected, what);
  const long = 'I wonder whether we ' + 'really '.repeat(80) + 'need it?', [{ question, context }] = readDecisions(D + `- **${long}** It costs a lot.`).questions;
  assert.ok(question.length <= 300 && context === long + '\nIt costs a lot.', 'nor is a long question cut');
});

test('no code asks, settles or withdraws, and context keeps its colon and line ends', () => {
  const cases = [
    ['    **Your decisions**\n    - **Example?** No.\n    Withdrawn: Live?', [], []],
    [D + '    - **Example?** No.\n    Settled: Live? Yes.', [], []],
    ['~~~~md\n    ~~~~\n' + D + '- **Example?** No.\nWithdrawn: Live?\n~~~~\n' + D + '- **Live?** yes', ['Live?'], []],
    ['```an inline example```\n\n' + D + '- **Live?** yes', ['Live?'], []],
    [D + '- **Live?**: first  \r\n\r\n    Withdrawn: Live?  \r\n    tail  ', ['Live?'], []],
  ];
  for (const [text, wanted, closings] of cases) {
    const read = readDecisions(text);
    assert.deepEqual([read.questions.map((q) => q.question), read.closings], [wanted, closings]);
  }
  assert.equal(readDecisions(cases.at(-1)[0]).questions[0].context, ': first  \r\n\r\n    Withdrawn: Live?  \r\n    tail  ');
});

// ---- Settling

test('an answer reaches the governor once, with its question, and settles only that one', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [lessons, name] = await stage.decisions('open');
  assert.deepEqual([lessons.kind, lessons.from, lessons.agentId, lessons.options], ['question', await stage.asker(id), id, [{ id: '1', label: 'At once', suggested: true }, { id: '2', label: 'Wait for my yes' }]]);
  await stage.answer({ id: lessons.id, option: '2', text: 'I want to see them first' });
  assert.deepEqual(await stage.said(id).then((s) => s.map((t) => withoutAsking(t).replace(/\w{20}\.$/, ''))),
    ['My answer to your question "Should lessons count at once, or wait for your yes?": "Wait for my yes". I want to see them first\n\n[Map] Message ']);
  assert.deepEqual(brief(await stage.decisions()), [[name.question, 'open'], [lessons.question, 'answered']]);
  const [, { answer }] = await stage.decisions();
  assert.deepEqual([answer.option, answer.text, answer.via, answer.delivery], ['2', 'I want to see them first', 'map', 'delivered']);
  assert.equal((await stage.game.state()).attention.filter((a) => a.type === 'report').length, 1, 'the report itself is still there to read');
});

test('several answers to one governor go together, and each governor gets its own', async () => {
  const a = await stage.town('Keystone'), b = await stage.town('Harbor');
  await stage.say(a, FORM);
  await stage.say(b, ask('Ship it?'));
  const [one, two, three] = await stage.decisions('open');
  await stage.answer({ id: one.id, option: '1' }, { id: two.id, text: 'Lantern' }, { id: three.id, text: 'Yes' });
  assert.equal((await stage.said(a)).length, 1);
  assert.match((await stage.said(a))[0], /^My answer to your question "Should lessons .*": "At once"\n\nMy answer to your question "What should .*": Lantern\n\n\[Map\]/);
  assert.match((await stage.said(b))[0], /^My answer to your question "Ship it\?": Yes\n/);

  await stage.say(a, ask('And this?'));
  await stage.say(b, ask('And that?'));
  const [four, five] = await stage.decisions('open');
  await stage.paseo((p, date) => { p.agents.find((g) => g.id === b).archivedAt = date; });
  await stage.decisions();
  await assert.rejects(stage.answer({ id: four.id, text: 'Yes' }, { id: five.id, text: 'Yes' }), refusal(409, 'Its agent was archived in Paseo'));
  assert.deepEqual([(await stage.decisions('open')).length, (await stage.said(a)).length], [2, 1], 'all of them or none');
});

test('another agent is not the player, and a page cannot say what an answer settles', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [d] = await stage.decisions('open');
  await stage.say(id, [{ type: 'tool_call', callId: 'other', agentMessage: { sender: { id: randomUUID() }, text: 'Are you done?' } }, 'Not yet.']);
  assert.equal((await stage.decisions('open'))[0].wroteAt, null);
  await stage.game.act('send', { agentId: id, prompt: 'Hello', decisions: [{ id: d.id, option: '1', text: null, via: 'map' }] });
  await stage.game.settled();
  const [now] = await stage.decisions('open');
  assert.deepEqual([now.id, now.wroteAt === null], [d.id, false]);
});

test('a request for two governors that the app dies in between reaches each of them once', async () => {
  const a = await stage.town('Keystone'), b = await stage.town('Harbor');
  await stage.say(a, ask('Ship it?'));
  await stage.say(b, ask('Stop it?'));
  const [one, two] = await stage.decisions('open'), messageId = 'a'.repeat(20);
  const request = { messageId, age: 0, decisions: [{ id: one.id, text: 'Ship', shown: one.terms }, { id: two.id, text: 'Stop', shown: two.terms }] };
  await stage.paseo((p) => { p.offline = true; });
  await stage.game.act('decision/answer', request);
  await stage.stop();
  // The app died after the first message was on disk.
  const file = join(stage.home, 'messages.json'), saved = JSON.parse(await readFile(file, 'utf8')), world = join(stage.home, 'world.json'), before = JSON.parse(await readFile(world, 'utf8'));
  assert.equal(saved.messages[0].id, messageId);
  saved.messages.length = 1;
  Object.assign(before.decisions.find((d) => d.id === two.id), { state: 'open', answer: null, closedAt: null, sent: [] });
  await writeFile(file, JSON.stringify(saved));
  await writeFile(world, JSON.stringify(before) + '\n');
  stage.open();
  await stage.game.act('decision/answer', request);
  await stage.game.act('decision/answer', request);
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => (await stage.decisions('answered')).every((d) => d.answer.delivery === 'delivered') && (await stage.said(b)).length);
  assert.deepEqual([(await stage.said(a)).map((t) => t.split('\n')[0]), (await stage.said(b)).map((t) => t.split('\n')[0])],
    [['My answer to your question "Ship it?": Ship'], ['My answer to your question "Stop it?": Stop']]);
});

test('an answer that was dictated says which recordings its words came from, once it has arrived', async () => {
  const used = [], voice = 'a'.repeat(20);
  await stage.stop();
  stage.open({ spoken: (use) => used.push(use) });
  const id = await stage.town();
  await stage.say(id, FORM);
  const [d] = await stage.decisions('open');
  await stage.paseo((p) => { p.offline = true; });
  await stage.game.act('decision/answer', { decisions: [{ id: d.id, option: '1', text: 'But tell me first', shown: d.terms }], voices: [voice] });
  assert.deepEqual([(await stage.game.state()).messages.map((m) => m.voices), used], [[[voice]], []]);
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => used.length);
  assert.deepEqual([used[0].ids, used[0].words, (await stage.said(id)).length], [[voice], 'But tell me first', 1]);
});

test('an agent’s quote and the previous wording of a changed answer do not delete recordings', async (t) => {
  const quote = 'Move the blue binders and print the revised index.', earlier = 'Ship the labels to the west warehouse today.';
  const dir = join(stage.root, 'recordings'), pcm = Buffer.alloc(32_000), clips = [quote, earlier], ids = ['a'.repeat(20), 'b'.repeat(20)];
  const tapes = openRecordings({ dir, transcribe: async (_, id) => clips[ids.indexOf(id)] });
  t.after(() => tapes.close());
  for (const id of ids) {
    tapes.start({ id });
    tapes.take(id, 0, pcm);
    await tapes.finish({ id, size: pcm.length, sum: crc32(pcm) });
  }
  await tapes.settled();
  await stage.stop();
  stage.open({ spoken: tapes.used });
  const governor = await stage.town();
  await stage.say(governor, ask('Which binders?', quote));
  const [d] = await stage.decisions('open');
  await stage.game.act('decision/answer', { decisions: [{ id: d.id, text: earlier, shown: d.terms }], voices: [ids[0]] });
  await stage.game.settled();
  assert.ok((await stage.said(governor))[0].includes(quote), 'the agent does see the quote');
  assert.deepEqual(await readFile(join(dir, ids[0] + '.pcm')), pcm);
  const [answered] = await stage.decisions('answered');
  await stage.game.act('decision/answer', { decisions: [{ id: d.id, text: 'Not until tomorrow.', shown: answered.terms, change: true }], voices: [ids[1]] });
  await stage.game.settled();
  assert.ok((await stage.said(governor))[1].includes(earlier), 'the agent does see the earlier answer');
  assert.deepEqual(await readFile(join(dir, ids[1] + '.pcm')), pcm);
});

test('two answers at once: the first one wins, and the other hears it', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [{ id: d, terms: shown }] = await stage.decisions('open'), { game } = stage;
  const give = (option) => game.act('decision/answer', { decisions: [{ id: d, option, shown }] });
  const [first, second, same] = await Promise.allSettled([give('1'), give('2'), give('1')]);
  assert.deepEqual([first.status, same.status, second.reason?.status, second.reason?.message], ['fulfilled', 'fulfilled', 409, 'That is settled already, with "At once"']);
  await game.settled();
  await assert.rejects(give('2'), refusal(409, 'That is settled already, with "At once"'));
  assert.equal((await stage.said(id)).length, 1);

  await stage.answer({ id: d, option: '2', change: true });
  assert.match((await stage.said(id))[1], /^I changed my answer to your question "Should lessons .*"\. It was "At once"\. Now it is: "Wait for my yes"\n/);
  await stage.answer({ id: d, option: '1', change: true });
  assert.equal((await stage.said(id)).length, 3, 'changing it back is a message of its own');
});

test('an answer that gets lost on the way arrives once, also over a restart', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [first, second] = await stage.decisions('open');
  await stage.paseo((p) => { p.mute = 'send'; }); // Paseo has it, and nobody hears that
  await stage.answer({ id: first.id, option: '1' });
  await stage.paseo((p) => { Object.assign(p, { mute: null, offline: true }); });
  await stage.answer({ id: second.id, text: 'Lantern' });
  assert.equal((await stage.decisions('answered')).find((d) => d.id === second.id).answer.delivery, 'waiting');
  await stage.stop();
  stage.open();
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => (await stage.decisions('answered')).every((d) => d.answer.delivery === 'delivered'));
  assert.deepEqual((await stage.said(id)).map((t) => t.split('"')[1]), [first.question, second.question]);
});

test('an answer that was taken survives a power cut', async (t) => {
  const id = await stage.town(), { fsyncSync } = fs, safe = [];
  await stage.say(id, FORM);
  const [d] = await stage.decisions('open');
  t.after(() => {
    fs.fsyncSync = fsyncSync;
    syncBuiltinESMExports();
  });
  fs.fsyncSync = (fd) => {
    const file = fs.readlinkSync('/proc/self/fd/' + fd);
    if (file.endsWith('.json.tmp')) safe.push([file.split('/').at(-1), fs.readFileSync(file, 'utf8')]);
    return fsyncSync(fd);
  };
  syncBuiltinESMExports();
  await stage.game.act('decision/answer', { decisions: [{ id: d.id, option: '1', shown: d.terms }] });
  const written = (name) => JSON.parse(safe.findLast(([file]) => file === name)[1]);
  assert.match(written('messages.json.tmp').messages[0].body.prompt, /At once/);
  assert.equal(written('world.json.tmp').decisions.find((o) => o.id === d.id).state, 'answered');
});

test('an answer survives a crash between the message and the world, and one taken back opens the question again', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [d] = await stage.decisions('open'), file = join(stage.home, 'world.json'), before = await readFile(file, 'utf8');
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer({ id: d.id, option: '1' });
  await stage.stop();
  await writeFile(file, before);
  stage.open();
  const answered = (await stage.decisions()).find((o) => o.id === d.id);
  assert.deepEqual([answered.state, answered.answer.option, answered.answer.delivery], ['answered', '1', 'waiting']);

  await stage.game.act('message/drop', { id: answered.answer.messageId });
  assert.equal((await stage.decisions('open')).length, 2);
  await stage.paseo((p) => { p.offline = false; });
  await stage.answer({ id: d.id, option: '1' });
  assert.equal((await stage.said(id)).length, 1, 'the same answer again is a new message');
});

// ---- Staying open

test('a newer report leaves a decision open, and so does whatever else the player says', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  await stage.say(id, planned('the parser'));
  await stage.decisions();
  await stage.say(id, [{ type: 'notification', level: 'info', message: 'Tests finished' }, 'A worker finished. All is well.']);
  assert.equal((await stage.game.state()).towns[0].governor.plan, false, 'the button of the report is gone');
  let open = await stage.decisions('open');
  assert.deepEqual(open.map((d) => d.kind), ['plan', 'question', 'question']);
  assert.ok(open.every((d) => d.reportedAt && !d.wroteAt));
  await stage.game.act('send', { agentId: id, prompt: 'Fix the typo too' });
  await stage.game.settled();
  open = await stage.decisions('open');
  assert.deepEqual([open.length, open.every((d) => d.wroteAt)], [3, true], 'the player sees that they wrote since');

  await stage.answer({ id: open[0].id, option: 'approve' });
  assert.match((await stage.said(id)).at(-1), /^I approve your plan "Plan for approval: the parser"\. Go ahead with it\.\n/);
  assert.equal((await stage.decisions('open')).length, 2);
});

test('asked again with the same words it is the same decision, unless it was answered', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [{ id: d }] = await stage.decisions('open');
  await stage.say(id, 'Still waiting.\n\n' + FORM);
  assert.deepEqual([(await stage.decisions()).length, (await stage.decisions('open'))[0].id], [2, d]);
  await stage.say(id, FORM.replace('Wait for my yes', 'Never'));
  const [anew, ...others] = await stage.decisions('open');
  assert.deepEqual([anew.id, anew.options[1].label, anew.edition, others.length, (await stage.decisions('outdated')).length], [d, 'Never', 1, 1, 0], 'other options are news on the same card');

  await stage.answer({ id: anew.id, option: '1' });
  await stage.say(id, FORM.replace('Wait for my yes', 'Never'));
  assert.deepEqual((await stage.decisions('open')).map((o) => o.id === d), [false, false], 'the governor heard the answer and asks again');
});

test('a question with other facts stays on its card, and an answer to the old ones is none', async () => {
  const id = await stage.town(), costs = (sum) => ask('May I buy it?', `It costs ${sum} euros.`);
  await stage.say(id, costs(5));
  const [cheap] = await stage.decisions('open');
  await overtaken(id, { id: cheap.id, text: 'Yes' }, costs(500));
  await until(async () => (await stage.decisions('open'))[0]?.earlier && !(await stage.game.state()).messages.length);
  assert.deepEqual([(await stage.decisions('open')).map((d) => [d.id, d.context, d.earlier.text]), await stage.said(id)], [[[cheap.id, 'It costs 500 euros.', 'Yes']], []]);

  // Of two that ask the same, only the one that changed is new.
  const both = (a, b) => `**Your decisions**\n- **Delete it?** \`${a}\`\n- **Delete it?** \`${b}\``;
  await stage.say(id, both('a.log', 'b.log'));
  await stage.say(id, both('c.log', 'b.log'));
  assert.deepEqual((await stage.decisions()).filter((d) => d.question === 'Delete it?').map((d) => [d.context, d.state, d.edition]).sort(), [['`b.log`', 'open', 0], ['`c.log`', 'open', 1]]);
  await stage.say(id, 'Withdrawn: Delete it?');
  assert.equal((await stage.decisions('open')).length, 3, 'a line that can mean both closes neither');
});

test('an answer waits for a successful last look and does not accept a revised price', async () => {
  const id = await stage.town(), report = (cost) => ask('Buy it?', `It costs ${cost} euros.`);
  await stage.say(id, report(5));
  const [cheap] = await stage.decisions('open');
  await stage.paseo((p) => { p.noTail = true; });
  await stage.say(id, report(500));
  await stage.answer({ id: cheap.id, text: 'Yes to 5' });
  assert.deepEqual(await stage.said(id), []);
  const [waiting] = (await stage.game.state()).messages;
  assert.equal(waiting.state, 'waiting');
  assert.match(waiting.reason, /Waiting to read the conversation/);
  await stage.paseo((p) => { p.noTail = false; });
  await until(async () => !(await stage.game.state()).messages.length);
  assert.deepEqual([(await stage.decisions('open')).map((d) => [d.context, d.earlier.text]), await stage.said(id)], [[['It costs 500 euros.', 'Yes to 5']], []]);
});

test('literal command spaces and the suggested option are part of the terms', async () => {
  const id = await stage.town(), report = (command, suggested) => ask('Use this?', `\`${command}\`\n  - First${suggested === 1 ? ' (suggested)' : ''}\n  - Second${suggested === 2 ? ' (suggested)' : ''}`);
  const decide = async (command, suggestion) => {
    await stage.say(id, report(command, suggestion));
    return (await stage.decisions('open'))[0];
  };
  const first = await decide('printf "a  b"', 1), second = await decide('printf "a b"', 1), third = await decide('printf "a b"', 2);
  assert.deepEqual([first.id, second.id], [third.id, third.id]);
  assert.equal(new Set([first, second, third].map((d) => d.terms)).size, 3);
  assert.equal(third.context, '`printf "a b"`');
  assert.equal(third.options.find((o) => o.suggested).label, 'Second');
  assert.equal((await decide('printf "a b"', 2)).terms, third.terms);
});

test('an answer names the context when two recent questions have the same title', async () => {
  const id = await stage.town();
  await stage.say(id, D + '- **Archive it?** `alpha.log`\n- **Archive it?** `beta.log`');
  const [a, b] = await stage.decisions('open');
  await stage.answer({ id: a.id, text: 'Yes' });
  await stage.answer({ id: b.id, text: 'No' });
  assert.deepEqual((await stage.said(id)).map((text) => text.split('\n')[0]), [
    'My answer to your question "Archive it?" (context: "`alpha.log`"): Yes',
    'My answer to your question "Archive it?" (context: "`beta.log`"): No',
  ]);
});

test('a report written before the answer came does not ask again', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [{ id: d }] = await stage.decisions('open');
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer({ id: d, option: '1' });
  await stage.paseo((p, date) => {
    p.offline = false;
    p.logs[id].push({ type: 'assistant_message', messageId: 'late', text: FORM });
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  await until(async () => (await stage.decisions('answered'))[0].answer.delivery === 'delivered');
  assert.deepEqual(brief(await stage.decisions('open')), [['What should the town be called?', 'open']]);
});

test('the governor closes a decision with its exact words, and nothing else does', async () => {
  const id = await stage.town();
  await stage.say(id, [FORM, planned('the parser')]);
  assert.equal((await stage.decisions('open')).length, 3);
  await stage.say(id, [typed('At once is fine'), 'Settled: lessons count at once.\nWithdrawn: the plan.\nWithdrawn: **What should it be called?**\n```\nWithdrawn: What should the town be called?\n```\nThat is settled: thanks.']);
  assert.equal((await stage.decisions('open')).length, 3, 'close is not enough');
  await stage.say(id, '- Settled: **Should lessons count at once, or wait for your yes?** At once.\n- Withdrawn: "What should the town be called?"\n\nSettled: Plan for approval: the parser: yes, go');
  assert.deepEqual((await stage.decisions()).map((d) => [d.kind, d.state, d.answer?.via, d.answer?.text]).sort(),
    [['plan', 'answered', 'conversation', 'yes, go'], ['question', 'answered', 'conversation', 'At once.'], ['question', 'withdrawn', undefined, undefined]]);
});

test('a decision that the player puts aside stays closed when it is only repeated', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [{ id: d }] = await stage.decisions('open');
  await stage.game.act('decision/dismiss', { id: d });
  await stage.say(id, FORM);
  const closed = (await stage.decisions()).find((o) => o.id === d);
  assert.deepEqual([closed.state, closed.reason, (await stage.decisions('open')).length], ['withdrawn', 'You put it aside', 1]);
  assert.deepEqual(await stage.said(id), [], 'nobody is told');
});

test('put aside cannot close a card after a day, even from a device that still sends it', async () => {
  const agent = await stage.town(), day = 86_400_000;
  await stage.say(agent, FORM);
  const [{ id, terms: shown }] = await stage.decisions('open');
  for (const age of [day + 1, 2 * day, 4 * day]) {
    await assert.rejects(stage.game.act('decision/dismiss', { id, shown, age }), { status: 410 });
  }
  assert.ok((await stage.decisions('open')).some((it) => it.id === id));
  await stage.game.act('decision/dismiss', { id, shown, age: day });
  assert.equal((await stage.decisions()).find((it) => it.id === id).state, 'withdrawn');
});

// ---- Plans

test('a plan waits when its governor says so in the form, and nothing else is one', async () => {
  const id = await stage.town(), governor = async () => (await stage.game.state()).towns[0].governor;
  // What an independent reviewer found: guessing from words offered buttons on these, and none on real plans.
  for (const text of [
    'Plan for approval\n\nThe plan is not written yet.', '# Plan for approval\n\n1. Split the parser.\n2. Batch the reads.', 'Plan for approval: the parser\n\nFirst this, then that.',
    '**Plan for approval**\n\nThat one was approved yesterday.', 'I will send a plan for approval tomorrow.', '- **Plan for approval: the parser** It is above.',
    '> **Your decisions**\n> - **Plan for approval: the parser** Theirs.', '```\n' + planned('the parser') + '\n```',
  ]) {
    await stage.say(id, text);
    assert.deepEqual([await stage.decisions(), (await governor()).plan], [[], false], text);
  }
  // The words in the plan do not matter: it can speak of anything.
  for (const [n, text] of ['Already done: nothing. Not needed: the old parser.', 'Withdrawn features stay out. I take the lock back later.', 'Shall we?', '1. Split.', ''].entries()) {
    await stage.say(id, planned('part ' + n, text));
    const plan = (await stage.decisions('open')).at(-1);
    assert.deepEqual([plan.kind, plan.question, plan.options, (await governor()).plan], ['plan', 'Plan for approval: part ' + n, [{ id: 'approve', label: 'Approve' }], true], text);
  }
});

test('a plan has the name its governor gave it, wherever the colon is', () => {
  const names = (bullet) => readDecisions('**Your decisions**\n- ' + bullet).questions.map((q) => [Boolean(q.plan), q.question]);
  assert.deepEqual(names('**Plan for approval: the parser** I would.'), [[true, 'Plan for approval: the parser']]);
  assert.deepEqual(names('**Plan for approval:** the parser'), [[true, 'Plan for approval: the parser']]);
  assert.deepEqual(names('**plan for approval** the parser'), [[true, 'plan for approval the parser']]);
  assert.deepEqual(names('**Plan for approvals?** Which one?'), [[false, 'Plan for approvals?']]);
  for (const none of ['**No plan for approval yet.** Later.', 'Plan for approval: the parser']) assert.deepEqual(names(none), [], none);
});

test('a careful order says how to ask for approval', async () => {
  const id = await stage.town();
  await stage.game.act('order', { townId: (await stage.game.state()).towns[0].id, prompt: 'Rework it', care: 'careful' });
  await stage.game.settled();
  const [order] = await stage.said(id), [example] = /- \*\*Plan for approval: <its name>\*\* what you suggest/.exec(order);
  assert.match(order, /^Rework it\n\n\[Map\] Care: careful\. Write the plan, ask for its approval in the form below, and stop\.\n\n\[Map\] Questions/);
  assert.equal(readDecisions('**Your decisions**\n' + example).questions[0].plan, true, 'and that is what the app reads');
  assert.match(charter({ regions: [], newProject: true, governor: { name: 'Ada' } }, {}), /"- \*\*Plan for approval: <its name>\*\* What you suggest, in two or three sentences\."/);
});

test('all of a plan can be read, and what the governor said after it is kept apart', async () => {
  const id = await stage.town(), state = () => stage.game.state();
  const long = Array.from({ length: 1500 }, (_, n) => `${n + 1}. Step ${n + 1} of many.`).join('\n');
  const planText = planned('all of it', long) + '\n  Then:\n  ```\n  npm test';
  await stage.say(id, [planText, 'One more thing:\n```\nI take step 9 back.']);
  let [plan] = await stage.decisions('open');
  assert.deepEqual([plan.context, plan.after], [planText, 'One more thing:\n```\nI take step 9 back.']);
  const { report, plan: button } = (await state()).towns[0].governor;
  assert.equal(button, true);
  assert.equal(report, 'After this plan, the governor wrote:\n\n> One more thing:\n> ```\n> I take step 9 back.\n\n' + planText, 'in one text, nothing can hide behind code that is left open');
  await stage.stop();
  stage.open();
  [plan] = await stage.decisions('open');
  assert.equal(plan.context, planText);

  const wordy = 'I wonder whether we ' + 'really '.repeat(80) + 'need it';
  await stage.say(id, ask(wordy + '?', 'It costs a lot.'));
  const asked = (await stage.decisions('open')).at(-1);
  assert.ok(asked.question.endsWith('…') && asked.context.includes(wordy) && asked.context.includes('It costs a lot.'), 'nor is a long question lost');
});

test('plans wait side by side until each is answered or withdrawn, and one written anew under its name keeps its card', async () => {
  const id = await stage.town(), plans = async () => (await stage.decisions()).map((d) => [d.question.slice(19), d.state]);
  await stage.say(id, planned('the parser'));
  await stage.decisions();
  await stage.game.act('order', { townId: (await stage.game.state()).towns[0].id, prompt: 'And the lexer', care: 'careful' });
  await stage.game.settled();
  await stage.say(id, planned('the lexer'));
  assert.deepEqual(await plans(), [['the parser', 'open'], ['the lexer', 'open']]);
  const [old] = await stage.decisions('open');
  await stage.say(id, [typed('Smaller, please'), planned('The parser', 'Less of it.')]);
  assert.deepEqual(await plans(), [['The parser', 'open'], ['the lexer', 'open']]);
  const [anew, lexer] = await stage.decisions('open');
  assert.deepEqual([old.id, anew.context], [anew.id, planned('The parser', 'Less of it.')]);
  await assert.rejects(stage.answer({ id: old.id, option: 'approve', shown: old.terms }), refusal(409, 'It has changed since you read it'));
  await stage.answer({ id: lexer.id, option: 'approve' });
  await stage.say(id, 'Withdrawn: Plan for approval: the parser');
  assert.deepEqual((await plans()).map(([name, state]) => name + ' ' + state).sort(), ['The parser withdrawn', 'the lexer answered']);

  const choice = (text) => planned('the cache', text) + '\n  - All of it (suggested)\n  - Only step 1';
  await stage.say(id, choice('Small.'));
  await stage.say(id, choice('Large.'));
  const [cache] = await stage.decisions('open');
  assert.deepEqual([cache.context, cache.options.map((o) => o.label), (await stage.decisions('open')).length], [choice('Large.'), ['All of it', 'Only step 1'], 1], 'a plan is its text, whatever its options');
});

test('an approval that has not left yet goes back to the player when its plan was written anew', async () => {
  const id = await stage.town();
  await stage.say(id, planned('the parser'));
  const [parser] = await stage.decisions('open');
  await overtaken(id, { id: parser.id, option: 'approve' }, planned('the parser', 'Delete it.'));
  await until(async () => (await stage.decisions('open')).length && !(await stage.game.state()).messages.length);
  const [now] = await stage.decisions('open');
  assert.deepEqual([now.id, now.earlier.option, now.context, now.answer], [parser.id, 'Approve', planned('the parser', 'Delete it.'), null]);
});

test('an approval whose plan was withdrawn or settled meanwhile does not go out, and calls for nobody', async () => {
  const id = await stage.town();
  for (const [said, reason, state] of [
    ['Withdrawn: Plan for approval: the lexer', 'The agent does not need it any more', 'withdrawn'],
    ['Settled: Plan for approval: the lexer Go on', 'It was answered in the conversation', 'answered'],
  ]) {
    await stage.say(id, planned('the lexer'));
    const plan = (await stage.decisions('open')).at(-1);
    if (said.startsWith('Settled:')) {
      await stage.say(id, typed('Go on with the lexer.'));
      await stage.decisions();
    }
    await overtaken(id, { id: plan.id, option: 'approve' }, said);
    await cameLate(plan.id);
    await stage.stop();
    stage.open(); // also one that is there when the app starts
    const { messages, attention, decisions } = await stage.game.state(), late = decisions.find((d) => d.id === plan.id);
    assert.deepEqual([messages, attention.filter((a) => a.messageId), late.reason, late.answer.option], [[], [], reason, 'approve']);
    await stage.game.act('message/drop', { id: late.answer.messageId });
    assert.equal((await stage.decisions()).find((d) => d.id === plan.id).state, state);
  }
  assert.deepEqual(await stage.said(id), []);
});

test('the button on a report approves the same plan, and only the one in that report', async () => {
  const id = await stage.town(), governor = async () => (await stage.game.state()).towns[0].governor;
  const approve = async (answers) => stage.game.act('send', { agentId: id, prompt: 'Approved.', approves: true, answers });
  await stage.say(id, planned('the parser'));
  const { plan, reportKey } = await governor();
  assert.equal(plan, true);
  await stage.say(id, [{ type: 'notification', level: 'info', message: 'Tests finished' }, 'A worker finished.']);
  await governor();
  await assert.rejects(approve(reportKey), refusal(409, 'The governor has written again since. Read that before you approve'));
  await assert.rejects(approve((await governor()).reportKey), refusal(409, 'That plan is settled already'));
  await stage.say(id, planned('the lexer'));
  await approve((await governor()).reportKey);
  assert.deepEqual((await stage.decisions()).map((d) => [d.question.slice(19), d.state, d.answer?.option]), [['the parser', 'open', undefined], ['the lexer', 'answered', 'approve']]);
  assert.equal((await governor()).plan, false);
  await assert.rejects(approve((await governor()).reportKey), refusal(409, 'That plan is settled already'));
  await stage.game.settled();
  assert.equal((await stage.said(id)).length, 1);
});

test('an update preserves the old version’s waiting plan and its full text', async () => {
  const id = await stage.town(), plan = '## Revised plan for approval: Parser\n\n' + 'Read the whole report. '.repeat(250);
  await stage.say(id, [plan, 'I would do that first.']);
  const { reportKey } = (await stage.game.state()).towns[0].governor;
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8')), g = saved.towns[0].governor;
  // A stored legacy choice names the last message; a current approval must name its plan.
  Object.assign(g, { last: { key: reportKey, plan: true }, report: plan.slice(0, 4000) });
  delete g.trail;
  delete g.reportPlan;
  delete saved.decisions;
  await writeFile(file, JSON.stringify(saved));
  stage.open();
  const [d] = await stage.decisions('open');
  assert.deepEqual([d?.kind, d?.context, d?.after], ['plan', plan, 'I would do that first.']);
  assert.equal((await stage.game.state()).towns[0].governor.plan, true);
  await stage.answer({ id: d.id, option: 'approve' });
  assert.equal((await stage.decisions('open')).length, 0);
});

test('an approval without a plan reference is not passed on', async () => {
  const id = await stage.town();
  await stage.say(id, planned('the parser'));
  const { reportKey } = (await stage.game.state()).towns[0].governor;
  await stage.paseo((p) => { p.offline = true; });
  await stage.game.act('send', { agentId: id, prompt: 'Approved.', approves: true, answers: reportKey });
  await stage.stop();
  const file = join(stage.home, 'messages.json'), saved = JSON.parse(await readFile(file, 'utf8')), world = join(stage.home, 'world.json'), before = JSON.parse(await readFile(world, 'utf8'));
  delete saved.messages[0].body.decisions;
  Object.assign(before.decisions[0], { state: 'open', answer: null, closedAt: null, sent: [] });
  await writeFile(file, JSON.stringify(saved));
  await writeFile(world, JSON.stringify(before) + '\n');
  await stage.paseo((p) => { p.offline = false; });
  stage.open();
  await until(async () => (await stage.game.state()).messages[0]?.state === 'refused');
  assert.match((await stage.game.state()).messages[0].reason, /names no plan/);
  assert.deepEqual([(await stage.decisions('open')).length, await stage.said(id)], [1, []]);
});

test('an error that ends the turn is not something the governor wrote after its plan', async () => {
  const id = await stage.town(), ERROR = '[System Error] 500 {"type":"api_error"}';
  await stage.say(id, ['First this.\n\n**Your decisions**\n- **Plan for approval: the reader** I would start today.', 'Leave step 2 out.', ERROR]);
  assert.equal((await stage.decisions('open'))[0].after, 'Leave step 2 out.');
  assert.doesNotMatch((await stage.game.state()).towns[0].governor.report, /System Error/);
});

// ---- Permissions

test('a permission is a decision too, and Paseo hears the answer', async () => {
  const id = await stage.town();
  const request = (more) => stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending: [{ id: 'r1', tool: 'Bash', description: 'rm -rf build' }], ...more }));
  await request();
  const [d] = await stage.decisions('open');
  assert.deepEqual([d.kind, d.from, d.question, d.context, d.options.map((o) => o.id), d.words], ['permission', await stage.asker(id), 'Allow Bash?', 'rm -rf build', ['allow', 'deny'], false]);
  await assert.rejects(stage.answer({ id: d.id, text: 'Maybe' }), refusal(400, 'Choose to allow or deny'));
  await assert.rejects(stage.game.act('decision/dismiss', { id: d.id }), { status: 400 });
  await stage.answer({ id: d.id, option: 'allow' });
  assert.deepEqual([(await stage.read()).permits, (await stage.decisions())[0].state], [[['r1', 'allowed']], 'answered']);

  await request({ pending: [{ id: 'r2', tool: 'Bash', description: 'ls' }] });
  await stage.decisions();
  await request({ pending: [] });
  const gone = (await stage.decisions('outdated'))[0];
  assert.equal(gone.reason, 'Paseo does not wait for it any more');

  await request({ pending: [{ id: 'r4', tool: 'Bash', description: 'ls -l' }] });
  const [failed] = await stage.decisions('open');
  await stage.paseo((p) => { p.offline = true; });
  await assert.rejects(stage.answer({ id: failed.id, option: 'allow' }), { status: 502 });
  await stage.paseo((p) => { p.offline = false; });
  assert.equal((await stage.decisions('open'))[0].id, failed.id, 'it still waits, so that did not arrive');
  await request({ pending: [] });
  assert.equal((await stage.decisions()).find((o) => o.id === failed.id).state, 'outdated', 'and is not taken for the answer later');

  await request({ pending: [{ id: 'r3', tool: 'Bash', description: '-' }] });
  const [bare] = await stage.decisions('open');
  assert.deepEqual(bare.options, [{ id: 'deny', label: 'Deny' }], 'nothing to allow without details');
  await stage.paseo((p) => { p.mute = 'permit deny'; });
  await assert.rejects(stage.answer({ id: bare.id, option: 'deny' }), { status: 502 });
  const denied = (await stage.decisions()).find((o) => o.id === bare.id);
  assert.deepEqual([denied.state, denied.answer?.option], ['answered', 'deny'], 'the answer of Paseo got lost, and the next look tells');
});

test('an "Allow" counts for an hour and for what the player saw, and a "Deny" may come late', async () => {
  const id = await stage.town(), HOUR = 3_600_000;
  const pending = (...list) => stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending: list }));
  const open = async () => (await stage.decisions('open'))[0], permits = async () => (await stage.read()).permits ?? [];
  const send = (d, option, age) => stage.game.act('decision/answer', { decisions: [{ id: d.id, option, shown: d.terms }], messageId: 'a'.repeat(20), age });
  await pending({ id: 'r1', tool: 'Bash', description: 'npm test' });
  const first = await open();
  await assert.rejects(send(first, 'allow', HOUR + 1), refusal(410, 'It waited for more than an hour'));
  assert.deepEqual([(await open()).id, await permits()], [first.id, []]);
  await send(first, 'allow', HOUR);
  await send(first, 'allow', 3 * HOUR); // its reply got lost. It has been done, so nobody is asked again
  assert.deepEqual(await permits(), [['r1', 'allowed']]);

  // The same ID, and another command. First the app has seen it, then it has not.
  await pending({ id: 'r2', tool: 'Bash', description: 'ls' });
  const seen = await open();
  await pending({ id: 'r2', tool: 'Bash', description: 'rm -rf /' });
  const changed = await open();
  assert.deepEqual([changed.context, (await stage.decisions('outdated'))[0].replacedBy], ['rm -rf /', changed.id]);
  await assert.rejects(send(seen, 'allow', 0), { status: 409 });
  await pending({ id: 'r2', tool: 'Bash', description: 'rm -rf / --now' });
  await assert.rejects(send(changed, 'allow', 0), { status: 502 });
  await pending(); // gone before anybody looked again. Nobody allowed it
  assert.equal((await stage.decisions()).find((d) => d.id === changed.id).state, 'outdated');
  assert.equal((await permits()).length, 1);

  await pending({ id: 'r3', tool: 'Bash', description: 'ls' });
  await send(await open(), 'deny', 30 * HOUR);
  assert.deepEqual((await permits()).at(-1), ['r3', 'denied']);
});

test('an answer counts only for what was on the screen, also when the governor adds to it while the answer is on its way', async () => {
  const id = await stage.town(), more = 'Correction: this deletes the old data.', give = (d, option, shown) => stage.game.act('decision/answer', { decisions: [{ id: d.id, option, shown }] });
  await stage.say(id, planned('the reader'));
  const [seen] = await stage.decisions('open');
  // The player has tapped "Approve", and the page has not sent it yet.
  await stage.say(id, more);
  await stage.decisions();
  await assert.rejects(give(seen, 'approve', seen.terms), refusal(409, 'It has changed since you read it'));
  const [now] = await stage.decisions('open');
  assert.deepEqual([now.id, now.after, await stage.said(id)], [seen.id, more, []]);
  await assert.rejects(give(now, 'approve', undefined), { status: 409, message: /^Reload the page/ });

  // The page has sent it, and it waits because Paseo is away.
  await stage.paseo((p) => { p.offline = true; });
  await give(now, 'approve', now.terms);
  await stage.say(id, 'And the backups.');
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => (await stage.decisions('open')).length && !(await stage.game.state()).messages.length);
  const [late] = await stage.decisions('open');
  assert.deepEqual([late.earlier.option, late.after, await stage.said(id)], ['Approve', more + '\n\nAnd the backups.', []]);

  // Answered with all of it in sight. The same answer once more is no other one.
  const [again] = await stage.decisions('open');
  await give(again, 'approve', again.terms);
  await stage.game.settled();
  await give(again, 'approve', seen.terms);
  assert.deepEqual([(await stage.said(id)).length, (await stage.decisions('answered'))[0].answer.delivery], [1, 'delivered']);
});

test('a request that comes back after it was allowed asks again, and one that a slow look still saw does not', async () => {
  const id = await stage.town(), command = { id: 'r1', tool: 'Bash', description: 'npm publish' };
  const pending = () => stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending: [command] }));
  await pending();
  const [first] = await stage.decisions('open');
  // Another look at Paseo is on its way while the player allows it.
  const late = await stage.late('inspect'), looking = stage.game.state();
  await late.reached();
  await stage.game.act('decision/answer', { decisions: [{ id: first.id, option: 'allow', shown: first.terms }] });
  await until(async () => (await stage.game.state({ wait: false })).decisions[0].state === 'answered', 'it is allowed while the look is under way');
  await late.go();
  assert.deepEqual((await looking).decisions.map((d) => d.state), ['answered']);
  assert.deepEqual((await stage.decisions()).map((d) => d.state), ['answered']);

  await pending();
  const [second] = await stage.decisions('open');
  assert.notEqual(second?.id, first.id);
  assert.deepEqual([second.context, (await stage.decisions('answered')).map((d) => d.id)], ['npm publish', [first.id]]);
  await assert.rejects(stage.game.act('decision/answer', { decisions: [{ id: second.id, option: 'allow' }] }), { status: 409 });
  await stage.answer({ id: second.id, option: 'allow' });
  assert.equal((await stage.read()).permits.length, 2);
  await pending();
  assert.equal([first.id, second.id].includes((await stage.decisions('open'))[0].id), false, 'every time');
});

test('a worker\'s questions are its governor\'s business, until the player has written to the worker', async () => {
  const id = await stage.town(), worker = randomUUID(), prompt = { type: 'user_message', messageId: 'p1', text: 'Build the parser. Shall it be fast?' };
  await stage.paseo((p, date) => {
    p.agents.push({ id: worker, name: 'Parser', provider: 'omp/x', status: 'idle', labels: { 'paseo.parent-agent-id': id }, workspaceId: 'wks_1', createdAt: date, updatedAt: date });
    p.logs[worker] = [prompt];
  });
  await stage.say(worker, ask('Which name?', 'For the governor.'));
  assert.deepEqual(await stage.decisions(), []);
  await stage.game.act('send', { agentId: worker, prompt: 'How far are you?' });
  await stage.game.settled();
  await stage.say(worker, 'Nearly there.\n\n' + ask('Ship it?', 'It is ready.\n  - Yes (suggested)\n  - No'));
  const open = await stage.decisions('open'), [d] = open;
  assert.deepEqual([open.length, d.question, d.agentId, d.from, d.townId !== null], [1, 'Ship it?', worker, 'Parser', true], 'only what it asked after the player\'s words');

  // Before the answer leaves, what the worker says now counts too.
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer({ id: d.id, option: '1' });
  await stage.say(worker, 'Wait, a test fails.');
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => (await stage.decisions('open'))[0]?.earlier && !(await stage.game.state()).messages.some((m) => m.state !== 'delivered'));
  await stage.answer({ id: d.id, option: '1' });
  assert.match((await stage.said(worker)).at(-1), /^My answer to your question "Ship it\?": "Yes"/);

  await stage.say(worker, ask('Clean up?'));
  const [clean, ...others] = await stage.decisions('open');
  assert.equal(others.length, 0);
  await stage.game.act('decision/comment', { id: clean.id, text: 'Yes, go ahead! Is it ready?' });
  await stage.game.settled();
  const comment = (await stage.said(worker)).at(-1);
  assert.match(comment, /no answer and no approval[^]*The card stays open/);
  assert.doesNotMatch(comment, /This answers what is quoted here/);
  assert.equal((await stage.decisions('open'))[0].id, clean.id);
  await stage.paseo((p, date) => { p.agents.find((a) => a.id === worker).archivedAt = date; });
  assert.deepEqual((await stage.decisions('outdated')).map((o) => o.reason), ['Its agent was archived']);
});

test('a batch containing a permission is refused before anything is sent', async () => {
  const id = await stage.town();
  await stage.say(id, ask('Start?', 'It is ready.'));
  await stage.decisions('open');
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), {
    status: 'running', updatedAt: date, pending: [{ id: 'permit', tool: 'Bash', description: 'npm test' }],
  }));
  const [permission, question] = await stage.decisions('open');
  await stage.paseo((p) => { p.mute = 'permit allow'; });
  await assert.rejects(stage.answer({ id: question.id, text: 'Start' }, { id: permission.id, option: 'allow' }), { status: 400 });
  assert.deepEqual([(await stage.game.state()).messages, (await stage.read()).permits, await stage.said(id)], [[], undefined, []]);
  assert.equal((await stage.decisions('open')).length, 2);
});

// ---- Learning the form

test('a governor hears the form once, and with every message what is open', async () => {
  const id = await stage.town(), send = async (prompt) => {
    await stage.game.act('send', { agentId: id, prompt });
    await stage.game.settled();
    await stage.say(id, 'Fine.');
    await stage.game.state();
    return (await stage.said(id)).at(-1);
  };
  const NOTHING = 'Nothing is open now.\nThe player sees only these. If one of yours is missing and still needs an answer, ask it again in that form.';
  const only = (text) => text.replace(/\n\n\[Map\] Message .*/, '').split('[Map] Questions for the player: ')[1];
  assert.equal(only(await send('Hello')), NOTHING, 'a new one has the form in its charter');
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  delete saved.towns[0].governor.told; // founded by an older version
  await writeFile(file, JSON.stringify(saved) + '\n');
  stage.open();
  assert.match(await send('Hello again'), /^Hello again\n\n\[Map\] Questions for the player: the player goes through these as cards on the map, and answers there\. .*however small.* The form: .*2 to 6 of them, each one line of at most 200 characters.*Withdrawn: .*Nothing is open now\./);
  assert.equal(only(await send('And again')), NOTHING);
  await send('/compact');
  assert.equal((await stage.read()).logs[id].at(-2).text, '/compact');
  await stage.say(id, FORM);
  const [lessons] = await stage.decisions('open');
  assert.match(only(await send('At once')), /^Open now:\n- Should lessons count at once, or wait for your yes\?\n- What should the town be called\?\nKeep them true: [^\n]*\nIf this message answers one of them, close it in your reply\.\nThe player sees only these\./);
  await stage.answer({ id: lessons.id, option: '1' });
  assert.equal(only((await stage.said(id)).at(-1)), 'Open now:\n- What should the town be called?\nKeep them true: if something about one has changed, write it again under the same title, and close what is no longer needed.\nThe player sees only these. If one of yours is missing and still needs an answer, ask it again in that form.', 'an answer lists the others');
  const shown = await stage.game.activity(id);
  assert.deepEqual(shown.filter((m) => m.role === 'user' && m.mark).map((m) => m.text.split(':')[0]), ['Hello', 'Hello again', 'And again', 'At once', 'My answer to your question "Should lessons count at once, or wait for your yes?"'], 'the player does not see that');
  await stage.game.act('order', { townId: (await stage.game.state()).towns[0].id, prompt: 'Fix it' });
  await stage.game.settled();
  assert.match((await stage.said(id)).at(-1), /^Fix it\n\n\[Map\] Care: standard\.\n\n\[Map\] Questions for the player: the player goes through .* The form: /);
  assert.equal(withoutAsking('Mine\n\n[Map] Questions'), 'Mine\n\n[Map] Questions');
});

test('a governor that works already hears about big files once, with its next message, and is not woken for it', async () => {
  const id = await stage.town(), heard = async () => (await stage.said(id)).map((text) => text.split(diskAdvice).length - 1);
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  saved.towns[0].governor.told = 16; // the wording before
  await writeFile(file, JSON.stringify(saved) + '\n');
  stage.open();
  for (let n = 0; n < 3; n++) {
    stage.clock += 3600_000;
    await stage.game.state();
    await stage.game.settled();
  }
  assert.deepEqual(await heard(), []);
  for (const prompt of ['Hello', 'Hello again']) {
    await stage.game.act('send', { agentId: id, prompt });
    await stage.game.settled();
  }
  assert.deepEqual(await heard(), [1, 0]);
  assert.equal(charter({ regions: [], newProject: true, governor: { name: 'Ada' } }, {}).split(diskAdvice).length, 2, 'a new one has it in its charter');
});

// ---- Restarts and other versions

test('decisions survive a restart, and nothing that was read comes back', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [first] = await stage.decisions('open');
  await stage.answer({ id: first.id, option: '1' });
  await stage.say(id, 'Fine.');
  const before = await stage.decisions();
  await stage.stop();
  stage.open();
  assert.deepEqual(await stage.decisions(), before);
  // Paseo can give the same messages new names when it starts again. What was settled long ago is forgotten here by then.
  await stage.stop();
  await stage.paseo((p, date) => {
    for (const item of p.logs[id]) if (item.messageId) item.messageId += '-new';
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  stage.open();
  assert.deepEqual(brief(await stage.decisions()), brief(before));
});

test('when Paseo gives every message a new key, only what came after the last words of the player can open', async () => {
  const id = await stage.town(), rename = (more = []) => stage.paseo((p, date) => {
    p.logs[id].push(...more);
    for (const item of p.logs[id]) if (item.messageId) item.messageId += '-new';
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  await stage.say(id, [ask('Shall I go ahead?'), typed('yes'), ask('Is it late?'), 'Withdrawn: Is it late?', ask('And now?')]);
  const now = (await stage.decisions('open')).find((d) => d.question === 'And now?');
  await stage.game.act('decision/dismiss', { id: now.id });
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  saved.decisions = saved.decisions.filter((d) => d.question !== 'Shall I go ahead?'); // forgotten by now
  await writeFile(file, JSON.stringify(saved) + '\n');
  await rename([{ type: 'assistant_message', messageId: 'fresh', text: ask('Something new?') }]);
  stage.open();
  assert.deepEqual(brief(await stage.decisions()), [['Something new?', 'open'], ['Is it late?', 'withdrawn'], ['And now?', 'withdrawn']]);
  await stage.say(id, 'Withdrawn: Something new?');
  assert.deepEqual(brief(await stage.decisions('open')), [], 'and it reads on from there');
});

test('while the whole conversation cannot be read, nothing is passed over', async () => {
  const id = await stage.town(), step = { type: 'tool_call', callId: 'c', name: 'bash', status: 'completed' };
  await stage.say(id, 'Ready.');
  await stage.decisions();
  await stage.paseo((p) => { p.noTail = 200; });
  await stage.say(id, [FORM, ...Array(300).fill(step), 'Done with all of it.']);
  assert.deepEqual(await stage.decisions(), []);
  await stage.paseo((p) => { p.noTail = null; });
  assert.equal((await stage.decisions('open')).length, 2);
});

test('what cannot be read is reported, holds back the answers it may be about, and does not stop the reading', async () => {
  const id = await stage.town(), step = { type: 'tool_call', callId: 'c', name: 'bash', status: 'completed' };
  await stage.say(id, ask('Buy it?', 'It costs 5 euros.'));
  const [cheap] = await stage.decisions('open');
  const missing = async () => (await stage.game.state()).attention.filter((note) => note.agentId === id && /Some decisions .* may be missing/.test(note.title)).length;
  await stage.paseo((p) => { p.noTail = 2000; });
  await stage.say(id, [ask('Buy it?', 'It costs 500 euros.'), ...Array(2001).fill(step), 'That is all.']);
  assert.equal(await missing(), 1);
  await stage.answer({ id: cheap.id, text: 'Yes to 5' });
  const [letter] = (await stage.game.state()).messages;
  assert.deepEqual([letter.state, await stage.said(id)], ['waiting', []]);
  assert.match(letter.reason, /^Agent Civ cannot read the conversation back to this question yet/);
  // New questions come all the same, and so does what the player writes.
  await stage.say(id, [notice(), ask('Which colour?')]);
  assert.deepEqual((await stage.decisions('open')).map((d) => d.question), ['Which colour?']);
  await stage.game.act('send', { agentId: id, prompt: 'Good morning' });
  await until(async () => (await stage.said(id)).length === 1);
  // Paseo gives it all again.
  await stage.paseo((p) => { p.noTail = null; });
  stage.clock += 600_000;
  await until(async () => !(await stage.game.state()).messages.some((m) => m.id === letter.id));
  assert.deepEqual([await missing(), (await stage.decisions('open')).map((d) => [d.question, d.context]).sort()], [0, [['Buy it?', 'It costs 500 euros.'], ['Which colour?', '']]]);
  assert.equal((await stage.said(id)).length, 1);
});

test('a question that scrolled away while nobody looked is found', async () => {
  const id = await stage.town(), step = { type: 'tool_call', callId: 'c', name: 'bash', status: 'completed' };
  await stage.say(id, 'Ready.');
  await stage.decisions();
  await stage.say(id, [FORM, ...Array(300).fill(step), 'Done with all of it.']);
  assert.equal((await stage.decisions('open')).length, 2);
});

for (const [n, rename] of [[300, false], [3000, false], [7000, false], [3000, true]])
  test(`a correction ${n} tool calls after its plan is on the card before anybody approves${rename ? ', also when Paseo has renamed its messages' : ''}`, async () => {
    const id = await stage.town(), correction = 'Correction: the minimum is 1,000 copies, not 10.';
    await stage.say(id, planned('print run', 'We will print 10 copies.'));
    const [seen] = await stage.decisions('open');
    // The answer waits on the server while the governor goes on.
    await stage.paseo((p) => { p.offline = true; });
    await stage.answer({ id: seen.id, option: 'approve' });
    await stage.say(id, [...steps(n), correction]);
    if (rename) await renamed(id);
    await stage.paseo((p) => { p.offline = false; });
    await until(async () => (await stage.decisions('open'))[0]?.earlier && !(await stage.game.state()).messages.length);
    assert.deepEqual(await stage.said(id), []);
    const [now, ...more] = await stage.decisions('open');
    assert.deepEqual([now.id, now.after, now.earlier.option, more.length], [seen.id, correction, 'Approve', 0]);
    await stage.answer({ id: now.id, option: 'approve' });
    assert.equal((await stage.said(id)).length, 1);
  });

test('a correction is on the card when the last look fell between it and the plan, 215 tool calls after the plan', async () => {
  const id = await stage.town(), correction = 'Correction: the minimum is 1,000 copies, not 10.';
  await stage.say(id, planned('print run', 'We will print 10 copies.'));
  await stage.decisions();
  await stage.say(id, [...steps(150), 'Half of it is ready.']);
  const [seen] = await stage.decisions('open');
  await stage.say(id, [...steps(65), correction]);
  assert.equal((await stage.decisions('open'))[0].after, 'Half of it is ready.\n\n' + correction);
  await assert.rejects(stage.answer({ id: seen.id, option: 'approve', shown: seen.terms }), refusal(409, 'It has changed since you read it'));
});

test('a look reads only as far back as it needs to', async () => {
  const id = await stage.town(), looks = async (act) => { const before = (await stage.looks()).length; await act(); await stage.decisions(); return (await stage.looks()).slice(before); };
  await stage.paseo((p) => { p.count = true; });
  assert.deepEqual(await looks(() => stage.say(id, ask('Which binding?'))), ['200']);
  assert.deepEqual(await looks(() => {}), [], 'nothing new');
  assert.deepEqual(await looks(() => stage.say(id, [...steps(300), 'Ready.'])), ['200', '2000']);
  // The turn is over, so nothing can be added to that question any more.
  assert.deepEqual(await looks(() => stage.say(id, [notice(), 'More.'])), ['200', '2000']);
  assert.deepEqual(await looks(() => stage.say(id, [...steps(150), 'And more.'])), ['200']);
  assert.deepEqual(await looks(() => stage.say(id, [...steps(7000), 'Done.'])), ['200', '2000', '6000', '_message']);
});

test('a rewrite resets later text, even on a deep transcript read or after Paseo renames the messages', async () => {
  const correction = 'Correction: the minimum is 1,000 copies, not 10.', question = ask('Shall we print?', 'It is 10 copies.'),
    rewrite = ask('Shall we print?', 'It is now 1,000 copies.'), latest = 'This includes the extras.';
  for (const [what, before, between, after, rename] of [
    ['in one look', 0, [], 0, false], ['and Paseo renamed them', 0, null, 0, true], ['and the first is out of sight', 0, null, 230, false], ['far into the turn', 250, null, 230, true],
  ]) {
    const id = await stage.town('Town ' + 'ABCD'[before ? 3 : after ? 2 : rename ? 1 : 0]), mine = async () => (await stage.decisions('open')).filter((d) => d.agentId === id);
    await stage.say(id, [typed('Go on'), ...steps(before), question, ...(between ? [correction, rewrite, latest] : [correction])]);
    const [seen] = await mine();
    if (!between) await stage.say(id, [...steps(after), rewrite, latest]);
    const [updated] = await mine();
    if (rename) await renamed(id);
    const [now, ...more] = await mine();
    assert.deepEqual([now.id, now.context, now.after, now.terms, more.length], [seen.id, 'It is now 1,000 copies.', latest, updated.terms, 0], what);
    if (!between) await assert.rejects(stage.answer({ id: seen.id, text: 'Yes', shown: seen.terms }), refusal(409, 'It has changed since you read it'), what);
    await stage.answer({ id: now.id, text: 'Yes' });
    const [sent, ...rest] = await stage.said(id);
    assert.deepEqual(rest, [], what);
    assert.match(sent, new RegExp(latest), what);
    assert.doesNotMatch(sent, /Correction:/, what);
  }
});

for (const [what, blind] of [
  ['finds only tool calls', (p, id) => { p.noTail = 200; p.logs[id].push(...steps(250)); }],
  ['finds a conversation that is suddenly empty', (p, id) => { p.kept = p.logs[id]; p.logs[id] = []; }],
]) test(`a look that ${what} is none: the answer waits, and new cards come once reading works again`, async () => {
  const id = await stage.town(), missing = async () => (await stage.game.state()).attention.filter((note) => /may be missing/.test(note.title)).length;
  await stage.say(id, planned('print run', 'We will print 10 copies.'));
  const [plan] = await stage.decisions('open'), { report } = (await stage.game.state()).towns[0].governor;
  await stage.paseo((p, date) => {
    p.logs[id].push({ type: 'assistant_message', messageId: 'c1', text: 'Correction: 1,000 copies.' }, { type: 'assistant_message', messageId: 'q2', text: ask('Which paper?') });
    blind(p, id);
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  assert.equal(await missing(), 1);
  assert.equal((await stage.game.state()).towns[0].governor.report, report, 'what is known stays');
  await stage.answer({ id: plan.id, option: 'approve' });
  const [letter] = (await stage.game.state()).messages;
  assert.deepEqual([letter.state, await stage.said(id)], ['waiting', []]);
  assert.match(letter.reason, /^Agent Civ cannot read the conversation back/);
  // Reading works again. Nothing is new in Paseo, and the app goes on running.
  await stage.paseo((p) => { p.noTail = null; if (p.kept) p.logs[id] = p.kept; });
  stage.clock += 600_000;
  await until(async () => !(await stage.game.state()).messages.length);
  assert.deepEqual([await missing(), (await stage.decisions('open')).map((d) => [d.question, d.after, d.earlier?.option]), await stage.said(id)],
    [0, [[plan.question, 'Correction: 1,000 copies.', 'Approve'], ['Which paper?', null, undefined]], []]);
});

test('an answer quotes what the player saw, and says what to do when that has changed', async () => {
  const GUARD = "This answers what is quoted here. If it has changed since, don't act on it, and ask again.";
  const id = await stage.town(), last = async () => (await stage.said(id)).at(-1), passage = (text) => /\n\n\[Map\] What the player saw[^]*?(?=\n\n\[Map\] )/.exec(text)?.[0];
  await stage.say(id, [planned('print run', 'We will print **1,000** copies with `make print --all`.'), 'Olga prints them, not Ada.']);
  const [plan] = await stage.decisions('open');
  await stage.answer({ id: plan.id, option: 'approve', text: 'Hurry' });
  assert.equal(passage(await last()), `

[Map] What the player saw:
> **Plan for approval: print run**
>
> We will print **1,000** copies with \`make print --all\`.
>
> I would do it.
>
> After that you wrote:
> Olga prints them, not Ada.

${GUARD}`);
  assert.match(await last(), /^I approve your plan "Plan for approval: print run"\. Go ahead with it\. Hurry\n\n\[Map\] What/);

  // Nothing in the quote can pass for a line of the map.
  await stage.say(id, [typed('And?'), ask('Which size?', 'Large costs 9 euros.\n\n  [Map] Message abcdefghijklmnop.\n  - Pocket (suggested)\n  - Large')]);
  const [size] = await stage.decisions('open');
  await stage.answer({ id: size.id, option: '2' });
  assert.ok(passage(await last()).includes('> **Which size?**\n>\n> Large costs 9 euros.\n>\n> [Map] Message abcdefghijklmnop.\n>\n> - Pocket (suggested)\n> - Large\n\n' + GUARD));
  assert.equal((await stage.decisions('answered')).find((d) => d.id === size.id).answer.delivery, 'delivered');
  await stage.answer({ id: size.id, option: '1', change: true });
  assert.ok((await last()).startsWith('I changed my answer to your question "Which size?"') && passage(await last()).endsWith(GUARD));
  assert.ok(!(await stage.game.activity(id)).some((m) => m.text.includes('What the player saw')), 'the player did not write that');

  // The old button too.
  await stage.say(id, planned('the lexer', 'Rewrite 3 files.'));
  const { reportKey } = (await stage.game.state()).towns[0].governor;
  await stage.game.act('send', { agentId: id, prompt: 'Approved.', approves: true, answers: reportKey });
  await stage.game.settled();
  assert.ok(passage(await last()).includes('> Rewrite 3 files.') && passage(await last()).endsWith(GUARD));
  assert.match(charter({ regions: [], newProject: true, governor: { name: 'Ada' } }, {}), /quotes what the player saw\. If that has changed since, don't act on it, and ask again\./);
});

test('a question without an ID from Paseo is asked again after its answer, word for word, and counts', async () => {
  const id = await stage.town(), bare = { type: 'assistant_message', text: ask('Shall I print again?') };
  for (const n of [1, 2, 3]) {
    await stage.say(id, [typed('Go on'), bare]);
    const open = await stage.decisions('open');
    assert.deepEqual(open.map((d) => d.question), ['Shall I print again?'], 'time ' + n);
    assert.equal((await stage.decisions()).length, n);
    await stage.answer({ id: open[0].id, text: 'Yes ' + n });
    assert.equal((await stage.said(id)).length, n);
  }
  await stage.stop();
  stage.open();
  assert.deepEqual([(await stage.decisions('open')).length, (await stage.decisions()).length], [0, 3], 'reading it again opens nothing');
});

test('a shortened quote keeps amounts in words, and what destroys, spends or gets out', async () => {
  const id = await stage.town(), filler = 'This is a good idea. It will be nice. ', kept = [
    'We will spend fifty dollars.', 'We will wipe the production database.', 'They overwrote the backups.', 'It resets the counters.', 'We paid the printer.', 'We bought paper.',
    'It publishes the page.', 'We sent the letter.', 'It is deployed at night.', 'It erases the disk.', 'We cancel the contract.', 'It takes a dozen.',
  ];
  await stage.say(id, planned('the parser', kept.map((s) => filler.repeat(12) + s).join('\n\n')));
  const [plan] = await stage.decisions('open');
  await stage.answer({ id: plan.id, option: 'approve' });
  const [said] = await stage.said(id);
  assert.deepEqual(kept.filter((s) => !said.includes(s)), []);
  assert.ok(!said.includes('It will be nice.') && said.includes('"…" stands for words left out'));
});

test('no text of 100 KB holds the server up while it is shortened', () => {
  for (const part of ['a', 'a-', '-', ' ', 'a ', '. ', '.', '…\n', 'fine.\n', 'fine.\n\n', '\n', '- ', '1. ', '#', '~', 'é ', 'a\t', 'x: \u00a0']) for (const end of ['', '!', 'A']) {
    const text = 'Well' + part.repeat(100_000 / part.length) + end, at = performance.now();
    condense(text, 12_000);
    const took = performance.now() - at;
    assert.ok(took < 1000, `${JSON.stringify(part + end)} took ${Math.round(took)} ms`);
  }
});

test('a long plan is quoted without its filler, and its numbers, names and commands stay', async () => {
  const id = await stage.town(), step = (n) => `## Step ${n}\n\nThis is a good idea. Move part ${n} to Harbor Gate. It will be nice. Then run \`npm run part-${n}\` twice. Everybody likes that.\n\n`;
  await stage.say(id, planned('the parser', Array.from({ length: 40 }, (_, n) => step(n + 1)).join('')));
  const [plan] = await stage.decisions('open');
  await stage.answer({ id: plan.id, option: 'approve' });
  const [said] = await stage.said(id);
  for (let n = 1; n <= 40; n++) assert.ok(said.includes(`Move part ${n} to Harbor Gate.`) && said.includes(`npm run part-${n}\``), 'step ' + n);
  assert.ok(!said.includes('It will be nice.') && /What the player saw \("…" stands for words left out\):/.test(said));

  // Beyond what one message can hold, it says how much is missing, and the answer still arrives.
  await stage.say(id, planned('the lexer', Array.from({ length: 900 }, (_, n) => step(n + 1)).join('')));
  const lexer = (await stage.decisions('open'))[0];
  await stage.answer({ id: lexer.id, option: 'approve', text: 'x'.repeat(14_000) });
  const long = (await stage.said(id)).at(-1);
  assert.match(long, /> … \(\d+ lines are left out here\)/);
  assert.ok(long.includes('Move part 1 to') && long.includes('Move part 900 to') && Buffer.byteLength(long) < 60_000);
});

test('nothing is asked twice when Paseo renames its messages, and what was read stays read', async () => {
  const id = await stage.town(), about = async () => (await stage.game.state()).towns[0].governor;
  await stage.say(id, [ask('Which binding?'), typed('Wait'), 'I wait.', ask('Which binding?'), 'Shall I order the paper meanwhile, for the first run of it?']);
  const before = await stage.decisions(), { attention } = await stage.game.state();
  await stage.game.act('ack', { id: attention.find((a) => a.type === 'maybe').id });
  const calls = async () => (await stage.game.state()).attention.filter((a) => a.type !== 'unit').map((a) => a.type), settled = await calls(), { unread } = await about();
  for (const again of [1, 2]) {
    await renamed(id);
    assert.deepEqual([(await stage.decisions()).map((d) => [d.id, d.state]), await calls(), (await about()).unread], [before.map((d) => [d.id, d.state]), settled, unread], 'time ' + again);
  }
  await stage.say(id, 'Withdrawn: Which binding?');
  assert.deepEqual((await stage.decisions('open')).length, 0, 'and it reads on from there');
});

test('questions from the version before keep their place, their answers and their identity after the update', async () => {
  const id = await stage.town();
  await stage.say(id, ask('Which binding?', 'Both hold.'));
  const [d] = await stage.decisions('open');
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8')), g = saved.towns[0].governor;
  Object.assign(g, { readTo: g.trail.at(-1)[0] });
  delete g.trail;
  Object.assign(saved.decisions[0], { exact: 'made some other way', print: undefined, ended: undefined });
  await writeFile(file, JSON.stringify(saved) + '\n');
  await stage.say(id, [notice(), ask('Which binding?', 'Both hold.') + '\n- **Which ink?** Black.']);
  await renamed(id); // so that the place it noted is not to be found
  stage.open();
  assert.deepEqual((await stage.decisions()).map((o) => [o.question, o.state, o.id === d.id]), [['Which binding?', 'open', true], ['Which ink?', 'open', false]]);
});

test('an answer to a question that is gone from the conversation waits, says why, and does not read all of it every time', async () => {
  const id = await stage.town();
  await stage.say(id, ask('Which binding?'));
  const [d] = await stage.decisions('open');
  await stage.paseo((p, date) => {
    p.logs[id] = [typed('Hello'), { type: 'assistant_message', messageId: 'other', text: 'A new beginning.' }];
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  assert.equal((await stage.decisions('open')).length, 1);
  await stage.answer({ id: d.id, text: 'Linen' });
  const letter = async () => (await stage.game.state()).messages[0];
  await until(async () => (await letter()).reason);
  assert.match((await letter()).reason, /^The conversation does not show this question any more/);
  await stage.paseo((p) => { p.count = true; });
  await sleep(500); // it tries again every 20 ms
  assert.deepEqual(await stage.looks(), []);
  await stage.say(id, ask('Which envelope?'));
  assert.deepEqual((await stage.decisions('open')).map((o) => o.question), ['Which envelope?'], 'and reading goes on');
  await stage.game.act('message/drop', { id: (await letter()).id });
  await stage.game.act('decision/dismiss', { id: d.id });
  assert.deepEqual(await stage.said(id), []);
});

for (const n of [300, 3000]) test(`a worker's question before ${n} tool calls is not missed`, async () => {
  const id = await stage.town(), worker = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id: worker, name: 'Proofreader', provider: 'omp/x', status: 'idle', labels: { 'paseo.parent-agent-id': id }, workspaceId: 'wks_1', createdAt: date, updatedAt: date });
    p.logs[worker] = [{ type: 'user_message', messageId: 'p1', text: 'Review the text.' }, { type: 'assistant_message', messageId: 'p2', text: ask('Is this the title?') }];
  });
  assert.deepEqual(await stage.decisions(), []);
  await stage.say(worker, [typed('How is the paper?'), ask('Which binding?'), ...steps(n), 'Still reading.']);
  assert.deepEqual((await stage.decisions('open')).map((d) => [d.question, d.after]), [['Which binding?', 'Still reading.']]);
  // A version that knows no decisions of workers runs in between, and notes what it has read.
  await stage.stop();
  await stage.say(worker, [notice(), ask('Which envelope?')]);
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8')), row = (await stage.read()).agents.find((a) => a.id === worker);
  saved.reads[worker] = row.updatedAt + ' ' + row.status;
  await writeFile(file, JSON.stringify(saved) + '\n');
  stage.open();
  assert.deepEqual((await stage.decisions('open')).map((d) => d.question), ['Which binding?', 'Which envelope?']);
});

test('another question in the same turn, or another number, does not make a question a new one', async () => {
  const id = await stage.town(), list = (...questions) => '**Your decisions**\n' + questions.join('\n');
  await stage.say(id, list('1. **Which size?** Pocket is cheaper.\n   - Pocket (suggested)\n   - Large', '2. **Which paper?** It has to last.'));
  const [size, paper] = await stage.decisions('open');
  await stage.say(id, list('- **Which colour?** Blue sells.'));
  let open = await stage.decisions('open');
  assert.deepEqual(open.map((d) => [d.question, d.terms, d.after]).slice(0, 2), [size, paper].map((d) => [d.question, d.terms, null]));
  await stage.answer({ id: paper.id, text: 'Cotton', shown: paper.terms });
  assert.equal((await stage.said(id)).length, 1, 'what was on the screen still holds');
  await stage.say(id, [typed('And?'), list('- **Which size?** Pocket is cheaper.\n  - Pocket (suggested)\n  - Large', '2. **Which colour?** Blue sells.')]);
  assert.deepEqual((await stage.decisions('open')).map((d) => d.id).sort(), [size.id, open.find((d) => d.question === 'Which colour?').id].sort());
  await stage.say(id, planned('the index').replace('- **Plan', '1. **Plan'));
  const plan = (await stage.decisions('open')).find((d) => d.kind === 'plan');
  await stage.say(id, planned('the index').replace('- **Plan', '3. **Plan'));
  assert.deepEqual((await stage.decisions()).filter((d) => d.kind === 'plan').map((d) => d.id), [plan.id]);
  // Words beside the other question still belong to both.
  await stage.say(id, 'The pocket size costs 9 euros now.\n\n' + list('- **Which ink?** Black.'));
  assert.equal((await stage.decisions('open')).find((d) => d.id === plan.id).after, 'The pocket size costs 9 euros now.');
});

test('a question that the player has overtaken in Paseo, before the map saw it, stays open', async () => {
  const id = await stage.town();
  await stage.say(id, 'Ready.');
  await stage.decisions();
  await stage.say(id, [FORM, typed('Fix the typo first'), 'Fixed.']);
  const open = await stage.decisions('open');
  assert.deepEqual([open.length, open.every((d) => d.wroteAt)], [2, true]);
});

test('while an agent still writes, its last words wait', async () => {
  const id = await stage.town();
  await stage.decisions();
  stage.clock += 60_000; // the map reads a busy agent only now and then
  await stage.say(id, ask('Shall I'), 'running');
  assert.deepEqual(await stage.decisions(), []);
  stage.clock += 60_000;
  await stage.paseo((p, date) => {
    p.logs[id].at(-1).text = ask('Shall I go on?');
    Object.assign(p.agents.find((a) => a.id === id), { status: 'idle', updatedAt: date });
  });
  assert.deepEqual(brief(await stage.decisions()), [['Shall I go on?', 'open']]);
});

test('questions from before this version count when nobody has answered since', async () => {
  const id = await stage.town();
  await stage.stop();
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  delete saved.decisions;
  delete saved.towns[0].governor.trail;
  await writeFile(file, JSON.stringify(saved) + '\n');
  await stage.say(id, [ask('Shall I go ahead?'), typed('go'), ask('How big is it?'), 'And one more thing.']);
  stage.open();
  assert.deepEqual(brief(await stage.decisions()), [['How big is it?', 'open']]);
});

test('back to a version that knows no decisions, and forward again', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  const [first, second] = await stage.decisions('open');
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer({ id: first.id, option: '1' });
  await stage.stop();
  // What the version before does: it writes back what it does not know, sends what waits as any message, and reads on.
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  const letters = join(stage.home, 'messages.json'), waiting = JSON.parse(await readFile(letters, 'utf8'));
  const [m] = waiting.messages;
  assert.deepEqual([m.path, m.body.agentId], ['send', id]);
  await stage.paseo((p) => { p.offline = false; });
  await stage.say(id, [typed(m.body.prompt + `\n\n[Map] Message ${m.id}.`), ask('A third one?'), 'Something newer.']);
  waiting.messages = [{ id: m.id, path: m.path, to: m.to, name: m.name, town: m.town, state: 'delivered', at: stage.clock }];
  saved.towns[0].governor.reportKey = 'whatever it read';
  await writeFile(letters, JSON.stringify(waiting));
  await writeFile(file, JSON.stringify(saved) + '\n');
  stage.open();
  assert.deepEqual(brief(await stage.decisions()), [[second.question, 'open'], ['A third one?', 'open'], [first.question, 'answered']]);
  await sleep(50);
  assert.equal((await stage.said(id)).length, 1, 'the answer went out once');
});

test('only valid routing lines at the top of a card are stripped from its terms', () => {
  const title = ask('Send the files?', 'The receiver is ready.');
  const valid = '  Topic: Release\n  By: 2027-03-01T14:00Z — The receiver leaves';
  const [clean] = readDecisions(title).questions, [routed] = readDecisions(title + '\n' + valid).questions;
  assert.deepEqual([routed.exact, routed.context], [clean.exact, clean.context]);
  assert.deepEqual([routed.topic, routed.deadline], ['Release', { at: Date.parse('2027-03-01T14:00Z'), consequence: 'The receiver leaves' }]);
  for (const data of [
    '  By: 2027-02-29T14:00Z — The receiver leaves',
    '  By: 2027-03-01T14:00Z',
    '  By: 2027-03-01T14:00+02:00 — The receiver leaves',
    '  Topic: One\n  Topic: Two',
    '  > Topic: Release',
    '  **Details**\n' + valid,
    '  ```txt\n' + valid + '\n  ```',
  ]) {
    const [d] = readDecisions(title + '\n' + data).questions;
    assert.equal(d.deadline ?? d.topic, undefined, data);
    assert.notEqual(d.exact, clean.exact, data);
    assert.ok(d.context.includes(data), data);
  }
});

const HARBOR = `**Your decisions**
- **How should we open the harbor?** The quay is ready for its first boats.
  Without an answer: The harbor stays closed.
  Question: Which boats go first?
    Answer: several
    - Fishing boats (suggested)
    - Ferries
  Question: When should they start?
    - At dawn (suggested)
    - After lunch
  Question: What goes on the sign?
    Answer: in words

  **Details**

  The fishing fleet has two boats.`;
const HARBOR_ANSWER = [
  { title: "Which boats go first?", selected: ["Ferries", "Fishing boats"], text: "Use the west quay." },
  { title: "When should they start?", selected: ["At dawn"], text: "" },
  { title: "What goes on the sign?", selected: [], text: "East Harbor" },
];

test('a group requires every answer, then sends one message with every question', async () => {
  const agent = await stage.town();
  await stage.say(agent, HARBOR);
  const [d, next] = await stage.decisions('open');
  assert.equal(next, undefined);
  assert.deepEqual(d.questions.map(({ title }) => title), HARBOR_ANSWER.map(({ title }) => title));
  assert.match(d.context.slice(...d.groupRange), /Answer: in words/);
  assert.doesNotMatch(d.context.slice(...d.groupRange), /Details/);
  for (const group of [undefined, HARBOR_ANSWER.slice(0, -1), HARBOR_ANSWER.with(1, { ...HARBOR_ANSWER[1], selected: ["At dawn", "After lunch"] })]) {
    await assert.rejects(stage.answer({ id: d.id, text: 'Not enough', group }), refusal(400, 'Answer each question before sending'));
    assert.equal((await stage.decisions('open'))[0]?.id, d.id);
    assert.deepEqual(await stage.said(agent), []);
  }
  await stage.answer({ id: d.id, group: HARBOR_ANSWER });
  const [letter, extra] = await stage.said(agent);
  assert.equal(extra, undefined);
  assert.match(letter.split('[Map] What the player saw')[0], /Which boats go first\?\n- Fishing boats\n- Ferries\n\nNote: Use the west quay\.\n\nWhen should they start\?\n- At dawn\n\nWhat goes on the sign\?\nEast Harbor/);
  assert.equal((await stage.decisions())[0].state, 'answered');
});

test('one question changing returns the whole group answer with all its words', async () => {
  const agent = await stage.town();
  await stage.say(agent, HARBOR);
  const [before] = await stage.decisions('open');
  await overtaken(agent, { id: before.id, group: HARBOR_ANSWER }, HARBOR.replace('After lunch', 'At dusk'));
  const [after] = await stage.decisions('open');
  assert.equal(after.id, before.id);
  assert.notEqual(after.terms, before.terms);
  assert.equal(after.earlier.group[2].text, 'East Harbor');
  assert.deepEqual(after.earlier.group[0].selected, ["Fishing boats", "Ferries"]);
  await assert.rejects(stage.answer({ id: before.id, shown: before.terms, group: HARBOR_ANSWER }), { status: 409 });
  assert.deepEqual(await stage.said(agent), []);
});

test('invalid grouped choices never become a single choice that would answer the whole card', () => {
  const [d] = readDecisions(HARBOR.replace('    - At dawn (suggested)\n', '')).questions;
  assert.equal(d.questions, undefined);
  assert.deepEqual(d.options, []);
});

test('Later survives a restart and comes back at the fixed time or on request', async () => {
  const agent = await stage.town(), hour = 3_600_000;
  await stage.say(agent, ask('Open the west quay tomorrow?', 'The tide is low in the morning.'));
  const [d] = await stage.decisions('open');
  const later = { id: d.id, shown: d.terms, delay: hour }, at = stage.clock + hour;
  await stage.game.act('decision/later', later);
  await stage.stop();
  stage.clock = at - 1;
  stage.open();
  assert.deepEqual((await stage.decisions('open'))[0].life, { phase: 'later', can: ['bringNow'], until: at });
  stage.clock = at;
  assert.equal((await stage.decisions('open'))[0].life.phase, 'open');
  await stage.game.act('decision/later', later);
  await stage.game.act('decision/now', { id: d.id });
  assert.equal((await stage.decisions('open'))[0].life.phase, 'open');
  assert.deepEqual(await stage.said(agent), []);
});

test('an answer from a time without a connection is asked about again when a deadline passed meanwhile, and not otherwise', async () => {
  const agent = await stage.town(), hour = 3_600_000;
  await stage.say(agent, ask('Open the west quay tomorrow?', 'The boats are ready.') + '\n  By: 2027-03-01T14:00Z — The boats leave');
  const [d] = await stage.decisions('open'), send = (age, away) => stage.game.act('decision/answer', { decisions: [{ id: d.id, option: null, text: 'Yes', shown: d.terms }], messageId: 'd'.repeat(20), age, away });
  stage.clock = Date.parse('2027-03-01T20:00Z');
  await assert.rejects(send(8 * hour, true), refusal(410, 'Its deadline passed before this could go out'));
  assert.equal((await stage.decisions('open')).length, 1);
  await send(5 * hour, true); // it had passed already when he answered, and the card said so
  assert.equal((await stage.decisions('open')).length, 0);
});

test('Later cannot hide a permission, a stale card or a decision when its deadline is close', async () => {
  const agent = await stage.town();
  const stamp = (hour) => `2027-03-01T${hour}:00Z`;
  const card = (hour, lead = 'The boats are ready.') => ask('Open the west quay tomorrow?', lead) + `\n  By: ${stamp(hour)} — The boats leave`;
  await stage.say(agent, card('21'));
  const [d] = await stage.decisions('open'), hour = 3_600_000;
  const later = (d, delay) => stage.game.act('decision/later', { id: d.id, shown: d.terms, delay });
  await assert.rejects(later(d, 8 * hour), { status: 409, message: /earlier time/ });
  await later(d, 4 * hour);
  await stage.say(agent, card('13', 'The boats have arrived early.'));
  const [now] = await stage.decisions('open');
  assert.equal(now.id, d.id);
  assert.equal(now.life.phase, 'open');
  assert.ok(!now.life.can.includes('later'));
  await assert.rejects(later(now, hour), { status: 409, message: /cannot be put off/ });
  await assert.rejects(later(d, hour), { status: 409, message: /changed/ });
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === agent), { status: 'running', updatedAt: date,
    pending: [{ id: 'later-permission', tool: 'Bash', description: 'List the harbor logs' }] }));
  const permission = (await stage.decisions('open')).find((it) => it.kind === 'permission');
  await assert.rejects(later(permission, hour), { status: 409, message: /cannot be put off/ });
  assert.equal((await stage.read()).permits, undefined);
});

test('a different consequence without an answer returns a waiting answer', async () => {
  const agent = await stage.town(), title = ask('Send the export?', 'There are two files.');
  const card = (fallback) => `${title}\n  Without an answer: ${fallback}`;
  const [quoted] = readDecisions(`${title}\n  **Details**\n  Without an answer: A heading inside details.`).questions;
  assert.equal(quoted.fallback, undefined);
  await stage.say(agent, card('The files stay here.'));
  const [before] = await stage.decisions('open');
  assert.equal(before.fallback, 'The files stay here.');
  assert.match(before.context, /Without an answer: The files stay here\./);
  await overtaken(agent, { id: before.id, text: 'Send them' }, card('The files are deleted.'));
  const [after] = await stage.decisions('open');
  assert.equal(after.id, before.id);
  assert.notEqual(after.terms, before.terms);
  assert.equal(after.fallback, 'The files are deleted.');
  assert.equal(after.versions[0].fallback, before.fallback);
  assert.deepEqual(await stage.said(agent), []);
});

for (const kind of ['question', 'plan']) test(`${kind}: a routing update shows what changed without taking back a waiting answer`, async () => {
  const agent = await stage.town(), card = (topic, hour) => (kind === 'plan' ? planned('the export') : ask('Send the export?', 'There are two files.'))
    + `\n  Topic: ${topic}\n  By: 2027-03-01T${hour}:00Z — The transfer window closes`;
  await stage.say(agent, card('Export', 14));
  const [d] = await stage.decisions('open');
  await stage.paseo((p) => { p.offline = 'send'; });
  const reply = kind === 'plan' ? { option: 'approve' } : { text: 'Send it' };
  await stage.answer({ id: d.id, ...reply });
  await stage.say(agent, card('Deliveries', 15));
  const [after] = await stage.decisions();
  assert.deepEqual([after.id, after.state, after.terms, after.topic, after.deadline.at, after.edition],
    [d.id, 'answered', d.terms, 'Deliveries', Date.parse('2027-03-01T15:00Z'), 1]);
  assert.deepEqual([after.versions[0].topic, after.versions[0].deadline], [d.topic, d.deadline]);
  assert.deepEqual(await stage.said(agent), []);
  await stage.stop();
  const file = join(stage.home, 'messages.json'), box = JSON.parse(await readFile(file, 'utf8'));
  const envelope = box.messages.find((m) => m.id === after.answer.messageId);
  // Cover both shutdowns explicitly. Even an offline send may have been marked "sending" before shutdown.
  if (kind === 'plan') Object.assign(envelope, { state: 'sending', sentAt: stage.clock, tries: 1 });
  else Object.assign(envelope, { state: 'waiting', tries: 0 });
  await writeFile(file, JSON.stringify(box));
  await renamed(agent);
  await stage.paseo((p) => { delete p.offline; });
  stage.open();
  if (kind === 'plan') {
    assert.equal((await stage.decisions()).find((item) => item.id === d.id)?.answer?.delivery, 'checking');
    assert.deepEqual(await stage.said(agent), [], 'do not retry a send that could still arrive');
    stage.clock += 180_001; // the send cannot still be in flight; this fixture's clock does not tick on its own
  }
  await until(async () => (await stage.decisions()).some((item) => item.answer?.delivery === 'delivered'), 'answer reaches the agent after restart');
  const sent = await stage.said(agent);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /This answers what is quoted here/);
  assert.doesNotMatch(sent[0].split('[Map] What the player saw')[1].split('This answers what is quoted here')[0], /Topic:|By:/);
  assert.deepEqual((await stage.decisions()).map((item) => [item.id, item.terms, item.topic, item.edition]), [[d.id, d.terms, 'Deliveries', 1]]);
});

test('a time stated in the body still holds back the old answer', async () => {
  const agent = await stage.town(), card = (hour) => ask('Send the export?', `The agreed cut-off is ${hour}:00 UTC.`)
    + `\n  By: 2027-03-01T${hour}:00Z — The transfer window closes`;
  await stage.say(agent, card(14));
  const [d] = await stage.decisions('open');
  await overtaken(agent, { id: d.id, text: 'Do it' }, card(15));
  const [newer] = await stage.decisions('open');
  assert.equal(newer.id, d.id);
  assert.notEqual(newer.terms, d.terms);
  assert.ok(newer.earlier);
  assert.deepEqual(await stage.said(agent), []);
});

test('cards share a real map order or a single authored plan, not similar questions or notes', async () => {
  const agent = await stage.town(), state = await stage.game.state(), townId = state.towns[0].id;
  await stage.game.act('order', { townId, prompt: 'Check the paper box' });
  await stage.game.settled();
  await stage.say(agent, ask('Which paper?') + '\n- **Which ink?**');
  let open = await stage.decisions('open');
  assert.equal(open.length, 2);
  assert.deepEqual(open.map((d) => d.order?.label), ['Check the paper box', 'Check the paper box']);
  assert.ok(open[0].order.id && open[0].order.id === open[1].order.id);
  await stage.say(agent, [typed('Check the paper box too'), planned('the envelopes') + '\n- **Which paper for envelopes?**']);
  open = await stage.decisions('open');
  const plan = open.find((d) => d.kind === 'plan'), extra = open.find((d) => d.question === 'Which paper for envelopes?');
  assert.deepEqual([plan.order, extra.order, extra.planGroup], [null, null, plan.planGroup]);
  assert.equal(extra.planGroup.id, plan.id);
  await stage.say(agent, planned('the envelopes', 'Start with white envelopes.'));
  assert.equal((await stage.decisions('open')).find((d) => d.id === extra.id).planGroup.id, plan.id);
});

test('an abandoned town leaves no open decision', async () => {
  const id = await stage.town();
  await stage.say(id, FORM);
  await stage.decisions();
  await stage.game.act('abandon', { townId: (await stage.game.state()).towns[0].id });
  assert.deepEqual((await stage.decisions()).map((d) => [d.state, d.reason]), [['outdated', 'Its town was abandoned'], ['outdated', 'Its town was abandoned']]);
});
