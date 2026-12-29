// A message that something reaches its agent in the middle of: Paseo keeps it in two parts then. Nobody may read half of it.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { readDecisions } from './decisions.mjs';
import { readReports } from './reports.mjs';
import { standInDaemon } from './testing-daemon.mjs';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';

let beforePaseo;
inlinePaseo((args) => beforePaseo?.(args));
const { activity, wordsIn } = await import('./bridge.mjs'); // it keeps the command that it finds
const { older } = await import('./paseo-history.mjs');
let stage;
before(async () => { stage = await openStage(); });
after(() => stage.close());

// A made-up card with a report, details and a last choice that can be split.
const said = (question) => `The repair is being built now.

**Report: ${question} What it costs**

**Why we did this**
The library has several stacks of books awaiting labels.

**What we found**
| Cart | Books |
|---|---|
| Alder | 30 |

**Your decisions**
- **${question}** The reading room closes before the next delivery.
  Without an answer: Leave the unlabelled books in the sorting room.
  Topic: Shelf labels
  - Use temporary tags — The staff can relabel the books next week (suggested)
  - Use coloured tags — Give every shelf its own colour
  - Wait — Move the carts after the next delivery

  **Details**

  **What speaks against it:** paper labels can fade in the sun. See [the rule](https://example.com/rule).`;
const text = said('Should the library label the books?');
const OTHER = '91111111-0000-4000-8000-000000000003';
const finished = { type: 'tool_call', callId: 'paseo-agent-message:' + OTHER + ':final', name: 'agent_finished', status: 'completed', error: null, detail: { type: 'plain_text', text: 'It is ready' } };
const letter = { type: 'tool_call', callId: 'paseo-agent-message:0b1c', name: 'agent_message', status: 'completed', agentMessage: { event: 'message', sender: { id: OTHER }, text: 'Taken, with the player’s order.' } };
const job = { type: 'notification', level: 'info', message: 'Background job ended' }, thought = { type: 'reasoning', text: 'Next' };
const part = (words, messageId = 'msg_1') => ({ type: 'assistant_message', messageId, text: words });

test('cut at every place, by everything that can come in between, it is one message, and half of it can still grow', () => {
  const whole = readDecisions(text), { reports } = readReports(text);
  assert.deepEqual([whole.questions[0].options.length, reports[0].parts.length], [3, 2]);
  assert.match(whole.questions[0].options[2].label, /after the next delivery$/);
  for (let at = 1; at < text.length; at++) for (const between of [[finished], [letter], [finished, letter], [job], [typed('And?')]]) {
    const items = [thought, part(text.slice(0, at)), ...between];
    const half = wordsIn(items).messages.find((m) => m.role === 'assistant');
    assert.ok(!half || half.growing, 'half: ' + at);
    const all = wordsIn([...items, part(text.slice(at)), thought]).messages.filter((m) => m.role === 'assistant');
    if (all.length !== 1 || all[0].text !== text || all[0].growing) assert.fail(`cut at ${at}: ${all.map((m) => m.text).join(' | ')}`);
  }
});

test('what only has the same ID stays apart: a program can count its messages from the beginning again', () => {
  const { messages } = wordsIn([part('One.', 'msg-3'), thought, part('Two.', 'msg-3'), typed('Hm'), part('Three.', null), typed('Hm'), part('Four.', null)]);
  assert.deepEqual(messages.filter((m) => m.role === 'assistant').map((m) => m.text), ['One.', 'Two.', 'Three.', 'Four.']);
});

test('no card and no report comes of half a message, whatever has reached the agent, and all of it is there afterwards', async () => {
  const id = await stage.town();
  const mine = async () => { const { decisions, reports } = await stage.game.state(); return { decisions, reports }; };
  // Behind each of these words. Every other place is in the first test.
  const ends = ['**Report: ', 'What we f', '| Alder', '30 |\n', '**Your deci', 'sions**\n', 'next delivery.', 'Topic: Shelf', '(suggested)\n', 'its own colour', 'Move the carts', 'next delivery\n', '**Details**', 'example.com/'];
  for (const [n, end] of ends.entries()) {
    const question = `Should the library label the books, ${n}?`, words = said(question), messageId = 'msg-' + n, at = words.lastIndexOf(end) + end.length;
    stage.clock += 60_000; // the map reads a busy agent only now and then
    await stage.say(id, [thought, part(words.slice(0, at), messageId), n % 2 ? letter : finished, ...(n % 3 ? [] : [typed('How is it going?')])], 'running');
    const half = await mine();
    assert.ok(![...half.decisions, ...half.reports].some((c) => (c.question ?? c.title).includes(`books, ${n}?`)), 'half: ' + words.slice(0, at).slice(-30));
    stage.clock += 60_000;
    await stage.say(id, part(words.slice(at), messageId));
    const { decisions, reports } = await mine(), d = decisions.find((d) => d.question === question), r = reports.find((r) => r.title.includes(question));
    assert.deepEqual([d?.options.length, d?.edition, r?.parts.length, r?.edition], [3, 0, 2, 0], 'cut after: ' + words.slice(0, at).slice(-30));
    assert.match(d.options[2].label, /^Wait — Move the carts after the next delivery$/);
    assert.match(d.context, /\*\*Details\*\*[^]*\(https:\/\/example\.com\/rule\)\.$/);
    await stage.game.act('decision/dismiss', { id: d.id, shown: d.terms });
  }
});

test('an agent that began to write after the list said that it rests is not cut short either', async () => {
  const id = await stage.town('Harbor'), question = 'Shall the list be believed?', words = said(question), at = words.indexOf(' the carts after');
  await stage.game.state();
  await stage.say(id, 'Back in a moment.'); // so that there is something to read
  let armed = true;
  beforePaseo = (args) => {
    if (!armed || args[0] !== 'logs' || args.at(-1) !== id) return;
    armed = false;
    return stage.say(id, part(words.slice(0, at), 'msg-late'), 'running');
  };
  await until(async () => (await stage.game.state(), !armed), 'a look at the conversation');
  const { decisions } = await stage.game.state();
  beforePaseo = undefined;
  assert.deepEqual([armed, decisions.filter((d) => d.question === question)], [false, []]);
  stage.clock += 60_000;
  await stage.say(id, part(words.slice(at), 'msg-late'));
  const d = (await stage.decisions('open')).find((d) => d.question === question);
  assert.deepEqual([d.options.length, d.edition], [3, 0]);
});

test('a conversation shows such a message whole, also where it lies across two pages', async (t) => {
  const id = await stage.town('Linkton'), steps = Array.from({ length: 198 }, (_, n) => ({ type: 'tool_call', callId: 'c' + n, name: 'read', status: 'completed' }));
  const items = [typed('Go'), part('First.', 'm0'), thought, part(text.slice(0, 900), 'm1'), finished, part(text.slice(900), 'm1'), ...steps, part('Last.', 'm2')];
  await stage.paseo((p) => { p.logs[id] = items; });
  const near = await activity(id, () => false);
  assert.deepEqual([near.messages.map((m) => m.text), near.older], [['Last.'], true], 'no half message at the top');
  const daemon = standInDaemon({ [id]: { epoch: 'e1', entries: items.map((item, n) => ({ item, seqStart: n + 1, timestamp: '2027-03-01T12:00:00Z' })) } });
  t.after(daemon.stop);
  const { messages, before } = await older(id, 'm2', () => false);
  assert.deepEqual([messages.map((m) => m.text), before], [['Go', 'First.', text], null]);
});
