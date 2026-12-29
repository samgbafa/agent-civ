// What the player has been asked, and has answered, while a town changes its governor.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFile, writeFile } from 'node:fs/promises';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';

inlinePaseo();

const FORM = '**Your decisions**\n- **Which size?** Large costs 9 euros.\n  - Pocket (suggested)\n  - Large';
const PLAN = 'We print 10 copies.\n\n**Your decisions**\n- **Plan for approval: print run** I would do it.';
const GUARD = /This answers what is quoted here/;

let stage, old;
beforeEach(async () => {
  stage = await openStage();
  old = await stage.town();
  await stage.say(old, [typed('Go'), FORM, typed('And the plan?'), PLAN]);
});
afterEach(() => stage.close());

const town = async () => (await stage.game.state()).towns[0];
const open = async () => (await stage.decisions('open')).map((d) => [d.agentId, d.question, d.former]);
const named = async (question) => (await stage.decisions()).find((d) => d.question === question); // an open one comes first
const words = async (id) => (await stage.read()).logs[id].filter((i) => i.type === 'user_message').map((i) => i.text);
/** The old governor hands over, and the new one takes office as soon as it is `ready`. */
async function change({ ready = 'I have read it.' } = {}) {
  await stage.paseo((p) => { p.ready = ready; });
  const { id, governor, handoverAsks } = await town();
  await stage.game.act('governor/replace', { townId: id, agentId: governor.id, name: 'Olga', model: 'omp/openai-codex/gpt-6.2-sol', despite: handoverAsks?.mark });
}
async function changed() {
  await until(async () => { const t = await town(); return !t.handover && t.governor.id !== old; }, 'the governor changes');
  await stage.game.settled();
  return (await town()).governor.id;
}

test('what the old governor asked stays with the player, and the answer goes to the new one, once', async () => {
  const before = await stage.decisions('open'), { name } = (await town()).governor;
  await change();
  const heir = await changed();
  assert.deepEqual(await open(), before.map((d) => [heir, d.question, name]));
  const [size] = (await stage.decisions('open')).filter((d) => d.kind === 'question');
  assert.deepEqual([size.id, size.terms], [before.find((d) => d.kind === 'question').id, before.find((d) => d.kind === 'question').terms]);
  await stage.answer({ id: size.id, option: '2' });
  const [said] = await stage.said(heir);
  assert.match(said, /^My answer to your question "Which size\?": "Large"\n\n\[Map\] What the player saw:/);
  assert.match(said, GUARD);
  assert.ok(said.includes(`[Map] What the player saw came from ${name}, who governed before you.`));
  assert.deepEqual([(await stage.said(heir)).length, (await stage.said(old)).length], [1, 0]);
  assert.ok(!(await stage.game.activity(heir)).some((m) => /What the player saw|CIV READY/.test(m.text)));
});

test('a question in the last words of a governor that broke down can still be answered', async () => {
  await stage.say(old, [typed('Next?'), '**Your decisions**\n- **Which ink?** Blue is out.'], 'error');
  await change();
  const heir = await changed(), ink = await named('Which ink?');
  await stage.answer({ id: ink.id, text: 'Green' });
  assert.deepEqual((await stage.said(heir)).map((t) => t.split('\n')[0]), ['My answer to your question "Which ink?": Green']);
});

test('the new governor is told what is open, can settle it, and what it asks anew takes its place', async () => {
  await change();
  const heir = await changed(), { logs, agents } = await stage.read();
  const notes = await (await import('node:fs/promises')).readFile(`${stage.home}/handover-${agents.find((a) => a.id === heir).labels['civ.handover']}.md`, 'utf8');
  assert.match(notes, /Decisions already awaiting the player\nThe player still sees these[^]*\*\*Which size\?\*\*[^]*- Pocket \(suggested\)[^]*\*\*Plan for approval: print run\*\*[^]*We print 10 copies/);
  assert.equal(logs[heir].length, 2);
  const [plan] = (await stage.decisions('open')).filter((d) => d.kind === 'plan');
  await stage.say(heir, [typed('And?'), 'Settled: Which size? Large', PLAN]);
  assert.deepEqual(await open(), [[heir, 'Plan for approval: print run', null]]);
  // Word for word the same, and still another plan: this one is the new governor's own. Words after it count, and it can be approved.
  await stage.say(heir, 'Correction: 1,000 copies.');
  const now = await named(plan.question), before = (await stage.decisions()).find((d) => d.id === plan.id);
  assert.deepEqual([(await named('Which size?')).state, before.state, before.replacedBy], ['answered', 'outdated', now.id]);
  assert.deepEqual([now.after, now.options.length], ['Correction: 1,000 copies.', 1]);
  await stage.answer({ id: now.id, option: 'approve' });
  assert.match((await stage.said(heir)).at(-1), /^I approve your plan/);
});

test('the player’s words to the former governor still allow the new one to settle the same card', async () => {
  await stage.say(old, typed('Large, please.'));
  const before = await named('Which size?');
  assert.ok(before.wroteAt);
  await change();
  const heir = await changed();
  await stage.say(heir, 'Settled: Which size? Large');
  assert.equal((await named('Which size?')).state, 'answered');
});

test('an approval that still waited when the governor changed is refused, says why, and the plan stays', async () => {
  const [plan] = (await stage.decisions('open')).filter((d) => d.kind === 'plan');
  await stage.stop();
  stage.open({ retryMs: 1e8 }); // so that it still waits when the change begins
  await town();
  await stage.paseo((p) => { p.offline = true; });
  await stage.answer({ id: plan.id, option: 'approve', shown: plan.terms });
  assert.equal((await named(plan.question)).answer.delivery, 'waiting');
  await stage.paseo((p) => { p.offline = false; });
  await change();
  const heir = await changed(), { answer: { messageId, delivery } } = await named(plan.question);
  const [letter] = (await stage.game.state()).messages.filter((m) => m.id === messageId);
  assert.deepEqual([delivery, letter.reason], ['refused', 'That plan was written by the departing governor. Ask the new governor about it']);
  assert.deepEqual([await stage.said(old), await stage.said(heir)], [[], []]);
  await stage.game.act('message/drop', { id: messageId });
  const now = await named(plan.question);
  assert.deepEqual([now.state, now.options, now.agentId], ['open', [], heir]);
});

test('approving the old plan during the change and after it is refused, and words about it reach the new governor', async () => {
  const [plan] = (await stage.decisions('open')).filter((d) => d.kind === 'plan'), yes = { id: plan.id, option: 'approve', shown: plan.terms };
  await change();
  await assert.rejects(stage.answer(yes), /A change of governor is under way/);
  const heir = await changed();
  await assert.rejects(stage.answer(yes), /written by the departing governor/);
  const now = await named(plan.question);
  assert.deepEqual([now.state, now.options, now.former !== null], ['open', [], true]);
  await stage.answer({ id: plan.id, text: 'Print 20.' });
  assert.match((await stage.said(heir)).at(-1), /^My answer to your plan "Plan for approval: print run": Print 20\./);
});

test('an answer that waits while the governor changes reaches the new one, once, also after a restart', async () => {
  await change({ ready: null });
  const size = await named('Which size?');
  await stage.answer({ id: size.id, option: '1' });
  for (let n = 0; n < 5; n++) { await town(); await sleep(30); }
  assert.deepEqual([(await named('Which size?')).answer.delivery, await stage.said(old)], ['waiting', []]);
  await stage.stop();
  stage.open();
  await stage.paseo((p, date) => { // and now it hands over
    p.ready = 'I have read it.';
    const mark = p.logs[old].map((i) => /CIV HANDOVER [a-f0-9]+/.exec(i.text ?? '')?.[0]).find(Boolean);
    p.logs[old].push({ type: 'assistant_message', messageId: randomUUID(), text: mark + '\nAll is in order.' });
    Object.assign(p.agents.find((a) => a.id === old), { status: 'idle', updatedAt: date });
  });
  const heir = await changed();
  await until(async () => (await stage.said(heir)).length);
  await stage.game.settled();
  assert.deepEqual([(await stage.said(heir)).length, (await stage.said(old)).length], [1, 0]);
  assert.match((await stage.said(heir))[0], /"Pocket"[^]*who governed before you/);
  assert.equal((await named('Which size?')).answer.delivery, 'delivered');
});

test('when the change fails, everything is as before, and the waiting answer goes to the governor that stayed', async () => {
  const before = await open(), size = await named('Which size?');
  await stage.paseo((p) => { p.ready = null; });
  await change({ ready: null });
  await stage.answer({ id: size.id, option: '1' });
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === old), { status: 'running', updatedAt: date }));
  stage.clock += 200_000;
  await until(async () => (await town()).handoverError, 'the change is called off');
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === old), { status: 'idle', updatedAt: date }));
  await until(async () => (await stage.said(old)).length);
  assert.equal((await town()).governor.id, old);
  assert.deepEqual(await open(), before.filter(([, q]) => q !== 'Which size?'));
  assert.deepEqual((await stage.said(old)).length, 1);
});

test('an answer to a worker waits while its governor changes, and does not stop the change', async () => {
  const worker = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id: worker, name: 'Printer', provider: 'omp/x', status: 'idle', labels: { 'paseo.parent-agent-id': old }, workspaceId: 'wks_1', createdAt: date, updatedAt: date });
    p.logs[worker] = [typed('Print it.')];
  });
  await stage.game.state();
  await stage.say(worker, [typed('How is the paper?'), '**Your decisions**\n- **Which ink?** Blue is out.']);
  const ink = await named('Which ink?');
  assert.equal(ink.agentId, worker);
  await change();
  await assert.rejects(stage.game.act('send', { agentId: worker, prompt: 'Hurry' }), /The town is changing governor/);
  await stage.answer({ id: ink.id, text: 'Green' });
  await changed();
  await until(async () => (await stage.said(worker)).length);
  await stage.game.settled();
  assert.deepEqual((await stage.said(worker)).map((t) => t.split('\n')[0]), ['My answer to your question "Which ink?": Green']);
  assert.deepEqual([(await town()).handoverError, (await named('Which ink?')).former], [null, null]);
});

test('the request for a handover is not the player speaking, and what an old governor may have asked is not lost', async () => {
  await stage.say(old, [typed('More?'), 'The glossary is ready. Should I put it in the appendix?']);
  const { governor } = await town(), said = (await stage.decisions('open')).map((d) => d.wroteAt);
  await stage.game.act('read', { agentId: old, key: governor.reportKey }); // read, and not answered
  await change({ ready: null });
  await until(async () => (await words(old)).some((t) => t.startsWith('The player has asked to change governor.')));
  assert.deepEqual((await stage.decisions('open')).map((d) => d.wroteAt), said);
  assert.deepEqual((await stage.game.activity(old)).filter((m) => m.text.startsWith('The player has asked')).map((m) => m.from), [{ town: null, name: 'The map' }]);
  await stage.paseo((p, date) => {
    p.ready = 'I have read it.';
    const mark = p.logs[old].map((i) => /CIV HANDOVER [a-f0-9]+/.exec(i.text ?? '')?.[0]).find(Boolean);
    p.logs[old].push({ type: 'assistant_message', messageId: randomUUID(), text: mark + '\nAnything else?' });
    Object.assign(p.agents.find((a) => a.id === old), { status: 'idle', updatedAt: date });
  });
  await changed();
  assert.deepEqual((await stage.game.state()).attention.filter((a) => a.former).map((a) => [a.agentId, a.title]), [[old, `${governor.name} left you something to read`]]);
});

// ---- A choice on a plan counts only for the governor who wrote it, whatever the choice is called

const DEPARTED = /^That plan was written by the departing governor\. Ask the new governor about it/;
const OWN = 'We ship it.\n\n**Your decisions**\n- **Plan for approval: deploy** It takes an hour.\n  - Deploy now (suggested)\n  - Wait until Monday';
for (const [name, text, option] of [['Approve', PLAN, 'approve'], ['an option of its own', OWN, '1']]) {
  /** The player has chosen, and Paseo is away until the change begins. Nothing is tried again by itself. */
  async function chosen(more = {}) {
    await stage.say(old, [typed('Next'), text]);
    const plan = (await stage.decisions('open')).findLast((d) => d.kind === 'plan'), yes = { id: plan.id, option, shown: plan.terms, ...more };
    await stage.stop();
    stage.open({ retryMs: 1e8 });
    await town();
    await stage.paseo((p) => { p.offline = true; });
    await stage.answer(yes);
    await stage.paseo((p) => { p.offline = false; });
    return { plan, yes };
  }
  const now = async (id) => (await stage.decisions()).find((d) => d.id === id);
  /** Everything that a page could still do with it, and a restart. */
  async function pushed(heir, id) {
    const { messageId } = (await now(id)).answer;
    for (let n = 0; n < 2; n++) {
      await stage.game.act('message/again', { id: messageId });
      await stage.game.settled();
      await until(async () => (await now(id)).answer.delivery === 'refused');
      assert.match((await stage.game.state()).messages.find((m) => m.id === messageId).reason, DEPARTED);
      await stage.stop();
      stage.open();
      await town();
      await stage.game.settled();
    }
    assert.deepEqual([await stage.said(heir), await stage.said(old)], [[], []]);
  }

  test(`${name}: a choice that waited is not delivered after the change, not by itself, not by "Send again", not after a restart`, async () => {
    const { plan } = await chosen();
    await change();
    const heir = await changed();
    assert.equal((await now(plan.id)).answer.delivery, 'refused');
    await pushed(heir, plan.id);
  });

  test(`${name}: nor when nobody knows whether the old governor got it`, async () => {
    const { plan } = await chosen(), { messageId } = (await now(plan.id)).answer, file = stage.home + '/messages.json';
    await stage.stop();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    saved.messages.find((m) => m.id === messageId).state = 'unsure';
    await writeFile(file, JSON.stringify(saved));
    stage.open();
    await change();
    const heir = await changed();
    assert.equal((await now(plan.id)).answer.delivery, 'unsure', 'it may have arrived');
    await pushed(heir, plan.id);
  });

  test(`${name}: nor from another tab, tapped before, during or after the change`, async () => {
    await stage.say(old, [typed('Next'), text]);
    const plan = (await stage.decisions('open')).findLast((d) => d.kind === 'plan'), yes = { id: plan.id, option, shown: plan.terms };
    await change({ ready: null });
    await assert.rejects(stage.answer(yes), /A change of governor is under way/);
    await stage.stop();
    stage.open();
    await stage.paseo((p) => { p.agents.find((a) => a.id === old).status = 'error'; p.ready = 'I have read it.'; });
    stage.clock += 200_000; // the first try gives up
    await until(async () => !(await town()).handover);
    if ((await town()).governor.id === old) await change();
    const heir = await changed();
    await assert.rejects(stage.answer(yes), (e) => e.status === 409 && DEPARTED.test(e.message));
    // Words still go out. A choice in place of them does not.
    await stage.answer({ id: plan.id, text: 'Not on a Friday.' });
    await assert.rejects(stage.answer({ ...yes, change: true }), (e) => e.status === 409 && DEPARTED.test(e.message));
    const said = await stage.said(heir);
    assert.equal(said.length, 1);
    assert.match(said[0], /: Not on a Friday\.[^]*who governed before you/);
  });

  test(`${name}: nor when a version without decisions has changed the governor meanwhile`, async () => {
    const { plan, yes } = await chosen();
    const before = JSON.parse(await readFile(stage.home + '/world.json', 'utf8')).decisions;
    await change();
    const heir = await changed();
    await stage.stop();
    // That version moves the message along, and leaves the decisions as they were.
    const world = stage.home + '/world.json', file = stage.home + '/messages.json', saved = JSON.parse(await readFile(world, 'utf8')), mail = JSON.parse(await readFile(file, 'utf8'));
    await writeFile(world, JSON.stringify({ ...saved, decisions: before }) + '\n');
    Object.assign(mail.messages.find((m) => m.body?.decisions), { state: 'old', reason: 'The app went back to an older version meanwhile' });
    await writeFile(file, JSON.stringify(mail));
    stage.open();
    const d = await now(plan.id);
    assert.deepEqual([d.agentId, Boolean(d.former)], [heir, true]);
    await pushed(heir, plan.id);
    await stage.game.act('message/drop', { id: d.answer.messageId });
    await assert.rejects(stage.answer(yes), (e) => DEPARTED.test(e.message));
    assert.deepEqual((await now(plan.id)).options, []);
  });

  test(`${name}: nor when the world that is put back does not know the plan any more`, async () => {
    const { plan } = await chosen(), { messageId } = (await now(plan.id)).answer;
    await change();
    const heir = await changed();
    await stage.stop();
    const world = stage.home + '/world.json', saved = JSON.parse(await readFile(world, 'utf8'));
    await writeFile(world, JSON.stringify({ ...saved, decisions: [] }) + '\n');
    stage.open();
    await town();
    await stage.game.act('message/again', { id: messageId });
    await stage.game.settled();
    await until(async () => (await stage.game.state()).messages.find((m) => m.id === messageId)?.state === 'refused');
    assert.deepEqual(await stage.said(heir), []);
  });

  test(`${name}: when the new governor writes the same plan again, the old choice does not count for that one`, async () => {
    const { plan } = await chosen();
    await change();
    const heir = await changed();
    await stage.say(heir, [typed('And the plan?'), text]);
    const fresh = (await stage.decisions('open')).find((d) => d.question === plan.question);
    assert.deepEqual([fresh.id === plan.id, fresh.former, fresh.options.length > 0, (await now(plan.id)).replacedBy], [false, null, true, fresh.id]);
    await stage.game.act('message/again', { id: (await now(plan.id)).answer.messageId });
    await stage.game.settled();
    assert.deepEqual(await stage.said(heir), []);
    await stage.answer({ id: fresh.id, option });
    assert.equal((await stage.said(heir)).length, 1);
  });
}

test('a plan approval without the current governor reference is not delivered', async () => {
  const { reportKey } = (await town()).governor;
  await stage.stop();
  stage.open({ retryMs: 1e8 });
  await town();
  await stage.paseo((p) => { p.offline = true; });
  await stage.game.act('send', { agentId: old, prompt: 'Approved.', approves: true, answers: reportKey });
  await stage.game.settled();
  await stage.paseo((p) => { p.offline = false; });
  await change();
  const heir = await changed(), [m] = (await stage.game.state()).messages;
  assert.equal(m.state, 'refused');
  await stage.game.act('message/again', { id: m.id });
  await stage.game.settled();
  await assert.rejects(stage.game.act('send', { agentId: old, prompt: 'Approved.', approves: true, answers: reportKey }), (e) => DEPARTED.test(e.message));
  assert.deepEqual([await stage.said(heir), await stage.said(old)], [[], []]);
});
