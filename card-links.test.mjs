// The links that stand on a card itself: which lines count, and that nothing else of the card changes for them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDecisions, termsText } from './decisions.mjs';
import { previewOf, pyramid } from './public/hud/pyramid.js';

const read = (body) => ({ kind: 'question', ...readDecisions(`**Your decisions**\n- **Will you sign me in?** The shop waits.\n${body}`).questions[0] });
const CHOICES = '  - Done (suggested)\n  - Not now\n', HOST = 'https://example.org/device';

test('a line "Link:" stands on the card with its site and its code, and the rest is read as before', () => {
  const d = read(`  Without an answer: It stays shut.\n  Link: [Open the host](${HOST}#k=a_b-(c)) — enter the code \`WXYZ-1234\`\n  Topic: Shop\n  - Link: **[Look at it](https://example.org/new)**\n${CHOICES}\n  **Details**\n\n  [The list](https://example.org/list)`);
  const links = [{ words: 'Open the host', address: HOST + '#k=a_b-(c)', note: 'Enter the code `WXYZ-1234`' }, { words: 'Look at it', address: 'https://example.org/new', note: null }];
  assert.deepEqual([d.topic, d.fallback, d.options.map((o) => o.label)], ['Shop', 'It stays shut.', ['Done', 'Not now']]);
  assert.deepEqual(previewOf(d), { lead: 'The shop waits.', details: '[The list](https://example.org/list)', links });
  assert.deepEqual(pyramid(d).links, links);
  const quote = termsText([d], undefined, new Map([[d, { summary: true }]]));
  assert.ok(quote.includes('Links on the card: “Open the host” (example.org), “Look at it” (example.org)') && !quote.includes('#k='), quote);
});

test('it also counts on a card with several questions and on a plan', () => {
  const several = read(`  ![The quay](/quay.png)\n  Link: [Open the quay](${HOST})\n  Question: Which boats?\n    - Large (suggested)\n    - Small\n  Question: When?\n    - Now (suggested)\n    - Later`);
  assert.equal(several.questions.length, 2);
  assert.deepEqual([previewOf(several).lead, previewOf(several).links.map((l) => l.words)], ['The shop waits.', ['Open the quay']]);
  const [plan] = readDecisions(`## Steps\n\n1. One\n\n**Your decisions**\n- **Plan for approval: the quay** I would begin.\n  Link: [Look at the drawing](${HOST})`).questions;
  const text = `## Steps\n\n1. One\n\n**Your decisions**\n- **Plan for approval: the quay** I would begin.\n  Link: [Look at the drawing](${HOST})`;
  assert.deepEqual(previewOf({ ...plan, kind: 'plan', context: text }), { lead: 'I would begin.', details: '## Steps\n\n1. One', links: [{ words: 'Look at the drawing', address: HOST, note: null }] });
});

test('only web pages, only outside of code and quotes, and three at most', () => {
  for (const line of ['Link: [Run](javascript:alert(1))', 'Link: [Read](file:///etc/hosts)', 'Link: [Write](mailto:a@example.org)', 'Link: soon', `> Link: [Quoted](${HOST})`, `\`\`\`\n  Link: [Code](${HOST})\n  \`\`\``])
    assert.equal(previewOf(read(`  ${line}\n${CHOICES}`)).links, undefined, line);
  const four = previewOf(read([1, 2, 3, 4].map((n) => `  Link: [Page ${n}](https://example.org/${n})\n`).join('') + CHOICES));
  assert.deepEqual([four.links.map((l) => l.words), four.details], [['Page 1', 'Page 2', 'Page 3'], 'Link: [Page 4](https://example.org/4)'], 'the fourth is not lost');
});

test('an older card shows the link that its details begin with, when it is there to be opened', () => {
  const first = (line) => previewOf(read(`${CHOICES}\n  **Details**\n\n  ${line}\n\n  More.`)).links;
  assert.deepEqual(first(`Open [the sign-in page](${HOST}) on your phone and enter the code \`WXYZ-1234\`.`), [{ words: 'Open the sign-in page', address: HOST, note: 'On your phone and enter the code `WXYZ-1234`.' }]);
  assert.deepEqual([`${HOST}`, `**[Approve it](${HOST})**`, `Sign-in link: ${HOST}`, `1. Go to ${HOST}.`].map((line) => first(line)?.map((l) => l.words)), [['Open example.org'], ['Approve it'], ['Sign-in link'], ['Go to example.org']]);
  for (const evidence of [`[The list](${HOST}) has twelve names.`, `The archive matches [all files](${HOST}).`, `Source: ${HOST}`, `Open questions are on [the list](${HOST}): two.`, `![Open](/a.png) ${HOST}`, `I opened 50. Open [it](${HOST}).`, `> Open [it](${HOST})`, 'Open [it](javascript:alert(1))'])
    assert.equal(first(evidence), undefined, evidence);
});
