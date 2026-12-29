import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardFigures } from './card-figures.mjs';

const HOUR = 3_600_000, now = 100 * HOUR, all = { from: 0, now };
let n = 0;
const card = (question, more = {}) => ({ id: 'd' + ++n, kind: 'question', agentId: 'ada', question, state: 'open', answer: null, askedAt: 10 * HOUR,
  options: [{ id: '1', label: 'Secret yes', suggested: true }, { id: '2', label: 'Secret no' }], ...more });
const answered = (question, option, more) => card(question, { state: 'answered', answer: { option, text: null, at: 20 * HOUR }, ...more });

test('the figures count what was asked and answered in the time, and quote no card', () => {
  const lines = cardFigures([
    answered('May I release the parser?', '1', { topic: 'Parser' }), answered('Which colour?', '2', { topic: 'the parser' }), answered('Which colour, then?', null, { topic: 'Parser' }),
    answered('Will you pause the old check?', '2'), card('Which ink?', { state: 'withdrawn', reason: 'The agent does not need it any more' }),
    card('Which glue?', { state: 'withdrawn', reason: 'You put it aside' }), card('Which size?', { state: 'outdated', replacedBy: 'd9' }),
    answered('Too early?', '1', { askedAt: -9, answer: { option: '1', at: -5 } }), { ...answered('Allow bash?', 'allow'), kind: 'permission' }, answered('Change the job of Quill?', 'change', { job: true }),
  ], all);
  assert.deepEqual(lines, [
    'Cards asked: 6. Answered: 4', 'Answered cards that only ask for permission: 1 of 4 (25%). Guessed from their wording',
    'Answers per job: 1.5, from 3 answers on 2 topics. 1 had no topic', 'Withdrawn by their agent: 1 of 6 (17%)',
    'The suggestion was taken: 1 of 4 (25%)', 'The same where the card gives the player a job: 0 of 1 (0%)',
  ]);
  assert.doesNotMatch(lines.join('\n'), /Secret|parser|colour/i);
});

test('nothing to count is nothing to say', () => {
  assert.deepEqual(cardFigures([], all), []);
  assert.deepEqual(cardFigures([card('Which ink?')], { from: 50 * HOUR, now }), []);
});
