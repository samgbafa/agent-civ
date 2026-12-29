// What has a place of its own is said there and not a second time.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { isAbout } from './asking.mjs';
import { leaveOut } from './elsewhere.mjs';
import { inlinePaseo, openStage, typed } from './testing.mjs';

inlinePaseo();
let stage;
before(async () => { stage = await openStage(); });
after(() => stage.close());

const REPORT = '**Report: Why the shop was slow**\n\n**What we found**\nThe backup.\n\n**What we suggest**\nRun it at night.';
const card = (question) => `- **${question}** It costs nothing.\n  - Yes, tonight — The shop is closed then (suggested)\n  - No\n\n  **Details**\n\n  | A | B |\n  |---|---|\n  | 1 | 2 |`;
const said = (question) => `The repair is live.\n\nIt took an hour.\n\n${REPORT}\n\n**Your decisions**\n${card(question)}`;
const names = (cards) => cards.map((c) => [c.kind, c.title]);

test('the rest of a message stays as it was, and each card and report leaves only its name', () => {
  const { text, cards } = leaveOut(said('Move the backup?'));
  assert.equal(text, 'The repair is live.\n\nIt took an hour.');
  assert.deepEqual(names(cards), [['report', 'Why the shop was slow'], ['question', 'Move the backup?']]);
  assert.match(cards[1].text, /costs nothing[^]*\| 1 \| 2 \|[^]*- Yes, tonight — The shop is closed then \(suggested\)/, 'for when the card is gone');
  assert.deepEqual([leaveOut(`**Your decisions**\n${card('One?')}\n${card('Two?')}`).text, leaveOut(REPORT).text], ['', '']);
  assert.equal(leaveOut(`First.\n\n---\n\n**Your decisions**\n${card('One?')}\n\n# And then\nLast.`).text, 'First.\n\n---\n\n# And then\nLast.');
  assert.equal(leaveOut(`First.\n\n---\n\n**Your decisions**\n${card('One?')}`).text, 'First.');
  const plan = leaveOut('First this, then that.\n\n**Your decisions**\n- **Plan for approval: the parser** I would do it.');
  assert.deepEqual([plan.text, names(plan.cards), plan.cards[0].text.slice(0, 10)], ['', [['plan', 'Plan for approval: the parser']], 'First this']);
});

test('what only looks like a card stays, word for word', () => {
  for (const text of ['All is well.', 'Your decisions are on the map.', '**Your decisions**\nNone today.', '```\n' + REPORT + '\n```', '> ' + REPORT.replaceAll('\n', '\n> '), 'Settled: nothing yet', '**Report: fine**\n\nAll of it.'])
    assert.deepEqual(leaveOut(text), { text, cards: [], writing: false });
});

test('a line that closes a card goes, or gives way to its name when there is nothing else, and one that names no card stays', () => {
  const closes = (words) => (words.startsWith('Move the backup?') ? 'Move the backup?' : null);
  assert.deepEqual(leaveOut('Done.\n\nSettled: Move the backup? Yes, tonight\nWithdrawn: Something else?', { closes }), { text: 'Done.\n\nWithdrawn: Something else?', cards: [], writing: false });
  assert.deepEqual(leaveOut('Settled: Move the backup? Yes, tonight', { closes }), { text: '', cards: [{ kind: 'question', title: 'Move the backup?' }], writing: false });
  assert.deepEqual(leaveOut('Still needed: Move the backup?', { closes }), { text: '', cards: [], writing: false }, 'that is for the map');
});

test('while an agent writes, no half of a card is ever in the text', () => {
  const text = said('Move the backup?'), start = text.indexOf('**Report');
  for (let n = 1; n <= text.length; n++) {
    const part = leaveOut(text.slice(0, n), { growing: true });
    if (n > start + 2) assert.deepEqual([part.text, part.cards, part.writing], ['The repair is live.\n\nIt took an hour.', [], true], text.slice(0, n).slice(-20));
    else assert.ok(text.startsWith(part.text));
  }
});

test('the conversation, the panel and the list have one line for a card, also after it was answered, and nothing goes unread', async () => {
  const id = await stage.town();
  await stage.say(id, said('Move the backup?'));
  const lead = async () => (await stage.game.state()).towns.find((t) => t.governor.id === id).governor, last = async () => (await stage.game.activity(id)).at(-1);
  const [d] = await stage.decisions('open'), [r] = (await stage.game.state()).reports;
  const m = await last();
  assert.equal(m.text, 'The repair is live.\n\nIt took an hour.');
  assert.deepEqual(m.cards.map((c) => [c.kind, c.title, c.id]), [['report', 'Why the shop was slow', r.id], ['question', 'Move the backup?', d.id]]);
  const g = await lead();
  assert.deepEqual([g.letter.text, g.letter.cards.map((c) => c.id), g.line.text, g.unread], [m.text, [r.id, d.id], 'The repair is live.', 1]);
  assert.match(g.report, /Yes, tonight/, 'an older page still has all of it');
  await stage.game.act('read', { agentId: id, key: m.key });
  assert.equal((await lead()).unread, 0);
  await stage.answer({ id: d.id, option: '1' });
  stage.clock += 30_000; // the map reads a busy agent only now and then
  assert.deepEqual((await lead()).line, { you: true, text: 'Yes, tonight' }, 'the choice, and not what follows from it');
  await stage.say(id, 'Settled: Move the backup? Yes\n\nOn it.');
  await lead(); // until the map has heard that the agent rests, more could follow
  assert.deepEqual([(await last()).text, (await last()).cards], ['On it.', undefined]);
  await stage.say(id, 'Settled: Move the backup? Yes');
  await lead();
  assert.deepEqual([(await last()).text, (await last()).cards.map((c) => c.id)], ['', [d.id]]);
  await stage.say(id, `**Your decisions**\n${card('And the index?')}`);
  const only = await last();
  assert.deepEqual([only.text, only.cards.length, (await lead()).line.text, (await lead()).unread], ['', 1, 'Wrote a card', 3]);
});

test('a card written anew keeps its line in every message that had it, and what no card came of can still be read', async () => {
  const id = await stage.town('Harbor');
  await stage.say(id, `One.\n\n**Your decisions**\n${card('Which name?')}`);
  await stage.say(id, `Two.\n\n**Your decisions**\n${card('Which name?').replace('costs nothing', 'costs a day')}`);
  await stage.say(id, `Three.\n\n**Your decisions**\n${card('Which short name?').replace('  - Yes', '  Was: Which name?\n  - Yes')}`);
  const d = (await stage.decisions('open')).find((d) => d.agentId === id), lines = (await stage.game.activity(id)).filter((m) => m.cards);
  assert.deepEqual(lines.map((m) => [m.text, m.cards.map((c) => c.id)]), [['One.', [d.id]], ['Two.', [d.id]], ['Three.', [d.id]]]);
  const worker = 'a2f5c1de-0b7c-4a55-9d3e-6f1b2c3d4e5f';
  await stage.paseo((p, date) => {
    const g = p.agents.find((a) => a.id === id);
    p.agents.push({ ...g, id: worker, name: 'Clock maker', status: 'idle', createdAt: date, updatedAt: date, labels: { 'civ.town': g.labels['civ.town'], 'paseo.parent-agent-id': id } });
    p.logs[worker] = [typed('Look into it.'), { type: 'assistant_message', messageId: 'w1', text: `**Your decisions**\n${card('May I, governor?')}` }];
  });
  await stage.game.state();
  const [asked] = (await stage.game.activity(worker)).at(-1).cards;
  assert.deepEqual([asked.id, /costs nothing/.test(asked.text)], [null, true], 'it asked its governor');
});

test('"may be asking" is not said of what a card asks', () => {
  assert.ok(isAbout('So, may every town release its work without asking you first?', 'May every town release without asking you?'));
  for (const other of ['Shall I delete the branch?', 'May the towns ask?', 'Should releases wait until Monday?']) assert.ok(!isAbout(other, 'May every town release without asking you?'), other);
});
