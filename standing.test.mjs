import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextText, planText, waited } from './public/hud/standing.js';

test('below its name a plan does not say the name again, and otherwise nothing of it is left out', () => {
  const question = 'Plan for approval: the parser', plan = 'First this.\n\nThen that.', end = `\n\n**Your decisions**\n- **${question}** I would.`;
  assert.equal(planText({ question, context: plan + end }), plan + '\n\nI would.');
  assert.equal(planText({ question, context: plan + end + '\n  Not step 2, though.' }), plan + '\n\nI would.\nNot step 2, though.', 'what it suggests can have more than one line');
  const choices = { context: plan + end + '\n  - All of it (suggested)\n  - Only step 1\n\n  **Details**\n\n  - Keep a backup.', question, options: [{ id: '1', label: 'All of it' }, { id: '2', label: 'Only step 1' }] };
  assert.equal(planText(choices), plan + '\n\nI would.\n\n**Details**\n\n- Keep a backup.');
  for (const context of [plan, plan + '\n\n**Your decisions**\n- **Which one?** Hm.\n- **' + question + '** I would.', plan + '\n\n**Your decisions**\n- **Plan for approval: the lexer** No.'])
    assert.equal(planText({ question, context }), context);
});

test('what stands below a question begins at the edge, and code keeps its shape', () => {
  assert.equal(contextText({ context: 'Why.\n\n  ```\n  if (a)\n    b();\n  ```\n\n      npm test' }), 'Why.\n\n```\nif (a)\n  b();\n```\n\n    npm test');
  assert.equal(contextText({ context: '  - One\n  - Two' }), '- One\n- Two');
  for (const context of ['', 'Why.', 'Why.\nAnd\n  this']) assert.equal(contextText({ context }), context);
});

test('how long something has waited', () => {
  assert.deepEqual([-5, 59_999, 60_000, 59 * 60_000, 3_600_000, 86_399_999, 86_400_000, 3 * 86_400_000].map(waited), ['now', 'now', '1 min', '59 min', '1 h', '23 h', '1 day', '3 days']);
});
