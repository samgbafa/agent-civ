// reads: skills/
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isOnCards, readDecisions } from './decisions.mjs';
import { readReports } from './reports.mjs';
import { inlinePaseo, openStage, png, typed } from './testing.mjs';

inlinePaseo();
const WORKER = 'a2f5c1de-0b7c-4a55-9d3e-6f1b2c3d4e5f';
let stage;
before(async () => { stage = await openStage(); });
after(() => stage.close());

const report = (title = 'Why the shop was slow', found = 'The backup ran at the same time.') => `**Report: ${title}**

**Why we did this**
Customers complained.

**Details**

Eleven messages.

**What we found**
${found}

**What it means**
No bigger server is needed.

**What we suggest**
Run the backup at night.`;
const reports = async () => (await stage.game.state()).reports;
const comment = async (body) => { const answer = await stage.game.act('decision/comment', body); await stage.game.settled(); return answer; };
const mark = async (r, done) => stage.game.act('report/mark', { id: r.id, seen: r.news, done });
/** A worker of a town that the player never wrote to. */
const hire = (governor, id) => stage.paseo((p, date) => {
  const g = p.agents.find((a) => a.id === governor);
  p.agents.push({ ...g, id, name: 'Clock maker', provider: 'omp/x', status: 'idle', createdAt: date, updatedAt: date, labels: { 'civ.town': g.labels['civ.town'], 'civ.kind': 'workshop', 'paseo.parent-agent-id': governor } });
  p.logs[id] = [typed('Look into it.')];
});

test('a report ends where decisions begin, and neither swallows the other', () => {
  const asks = '**Your decisions**\n- **Move the backup?** It costs nothing.\n  Background: Why the shop was slow\n  - Yes (suggested)\n  - No';
  const { reports: [one, two], without } = readReports(`Done.\n\n${report()}\n\nSettled: Old one? Yes\n\n${report('Second')}\n\n${asks}`);
  assert.deepEqual([one.title, one.parts.map((p) => p.key), one.parts[0].text, two.title], ['Why the shop was slow', ['why', 'found', 'means', 'next'], 'Customers complained.\n\n**Details**\n\nEleven messages.', 'Second']);
  const { questions: [q] } = readDecisions(`${asks}\n\n${report()}`);
  assert.deepEqual([q.context, q.options.length, q.background], ['It costs nothing.', 2, 'Why the shop was slow']);
  assert.match(without, /^Done\.\n\n\s*Settled: Old one\? Yes\n\*\*Your decisions/);
  assert.deepEqual([isOnCards(report()), isOnCards('Hello.\n\n' + report())], [true, false]);
});

test('what only looks like a report stays in the message, and other ways to write the headings count', () => {
  for (const text of ['**Report: All is well**\n\nNothing to add.', 'Report: fine', '```\n' + report() + '\n```', '> ' + report().replaceAll('\n', '\n> ')])
    assert.deepEqual(readReports(text), { reports: [], without: text });
  const [r] = readReports('## Report: Speed\nMeasured twice.\n### 1. Why we did this\nIt was slow.\n**What we found:** The disk.').reports;
  assert.deepEqual(r, { title: 'Speed', parts: [{ key: 'why', text: 'Measured twice.\n\nIt was slow.' }, { key: 'found', text: 'The disk.' }] });
});

test('a report can be only pictures to look at, but not only words', () => {
  const text = 'By day and by night.\n\n![Day](/a/day.png)\n![Night](/a/night.png)';
  assert.deepEqual(readReports(`**Report: The new page**\nUntil: 2027-03-02T12:00Z\n\n${text}\n\n**Your decisions**\n- **Q?** Why.`), {
    reports: [{ title: 'The new page', parts: [{ key: 'look', text }], until: Date.parse('2027-03-02T12:00Z') }], without: '**Your decisions**\n- **Q?** Why.' });
  assert.deepEqual(readReports('**Report: Fine**\n\nSee `![x](a.png)`.').reports, []);
});

test('new, read, done: only what was shown counts, and news brings it back', async () => {
  const id = await stage.town();
  await stage.say(id, report());
  const [r] = await reports(), { attention, decisions } = await stage.game.state();
  assert.deepEqual([r.state, r.edition, decisions.length, attention.filter((a) => a.agentId === id).length], ['new', 0, 0, 0], 'nothing waits for the player');
  await mark(r);
  assert.equal((await reports())[0].state, 'read');
  await mark(r, true);
  assert.equal((await reports())[0].state, 'done');
  await stage.say(id, report(undefined, 'It was the disk.'));
  const [now] = await reports();
  assert.deepEqual([now.id, now.state, now.edition, now.before.find((p) => p.key === 'found').text], [r.id, 'new', 1, 'The backup ran at the same time.']);
  await mark(r); // a page that had not shown the new one
  assert.equal((await reports())[0].state, 'new');
  await stage.say(id, report(undefined, 'It was the disk.'));
  assert.equal((await reports())[0].edition, 1, 'the same words are no news');
  await mark(now, true);
  await mark(now, false);
  await stage.stop();
  stage.open();
  assert.deepEqual((await reports()).map((o) => [o.id, o.state]), [[r.id, 'read']]);
});

test('a report that was put away stays away until something in it is new, whatever its agent writes again', async () => {
  const id = await stage.town('Quiet'), title = 'Why the till was slow', mine = async () => (await reports()).find((r) => r.title === title);
  const write = async (found) => { await stage.say(id, report(title, found)); return mine(); };
  const FOUND = 'The backup ran at the same time as the sale, and the disk was full.';
  const first = await write(FOUND);
  await mark(first, true);
  const again = async (found, state, why) => { const r = await write(found); assert.deepEqual([r.id, r.state], [first.id, state], why); return r; };
  await again(FOUND, 'done', 'the same message again');
  const reworded = await again('The backup was running at the same time as the sale. The disk was full, too.', 'done', 'other words');
  assert.match(reworded.parts.find((p) => p.key === 'found').text, /^The backup was running/, 'History has the latest wording');
  assert.ok(reworded.rewordedAt && !reworded.before);
  await again('At the time of the sale the backup ran as well, and the disk was full (06:40).', 'done', 'still nothing new since the player read it');
  await stage.stop();
  stage.open();
  assert.equal((await mine()).state, 'done', 'after a restart');
  const news = await again('The backup ran at the same time as the sale, and the disk was full. It runs at 3 am now.', 'new', 'a fact');
  assert.equal(news.before.find((p) => p.key === 'found').text, FOUND, 'compared with what the player had read');
  await mark(news, true);
  await again(FOUND, 'done', 'an older wording, read again from the conversation');
  await again('The backup did not run at the same time as the sale, and the disk was full. It runs at 3 am now.', 'new', 'the opposite');
});

test('a report that was read and is only worded anew does not become new, and one that nobody has read keeps what is new', async () => {
  const id = await stage.town('Calm'), title = 'Why the door stuck', mine = async () => (await reports()).find((r) => r.title === title);
  await stage.say(id, report(title, 'The hinge was dry and the frame had moved.'));
  await mark(await mine());
  await stage.say(id, report(title, 'The frame had moved, and the hinge was dry.'));
  assert.equal((await mine()).state, 'read');
  await stage.say(id, report(title, 'The hinge was dry and the frame had moved by 4 mm.'));
  await stage.say(id, report(title, 'The hinge was dry, and by 4 mm the frame had moved.'));
  assert.equal((await mine()).state, 'new');
});

test('put away on one device, it is gone for all, and taken back it is there again', async () => {
  const id = await stage.town('Twice'), title = 'Why the lamp was dark', mine = async () => (await reports()).find((r) => r.title === title);
  await stage.say(id, report(title));
  const seen = await mine();
  await Promise.all([mark(seen, true), mark(seen, true), mark(seen)]); // another device reads it at the same moment
  const done = await mine();
  assert.deepEqual([done.state, typeof done.doneAt], ['done', 'number']);
  await mark(seen, false);
  assert.deepEqual([(await mine()).state, (await mine()).doneAt], ['read', null]);
  await assert.rejects(stage.game.act('report/mark', { id: seen.id, done: true }), { message: /Reload the page/ });
});

test('Until is a real UTC minute immediately below the title, not a line of details', () => {
  const base = report("Today at the shop"), at = "2027-03-01T14:00Z";
  const withUntil = base.replace("\n\n", `\nUntil: ${at}\n\n`);
  const [clean] = readReports(withUntil).reports;
  assert.equal(clean.until, Date.parse(at));
  assert.deepEqual(clean.parts, readReports(base).reports[0].parts);
  for (const text of [
    withUntil.replace(at, "2027-02-29T14:00Z"),
    withUntil.replace(at, "2027-03-01T14:00+02:00"),
    withUntil.replace(`Until: ${at}`, `> Until: ${at}`),
    base.replace("Eleven messages.", `Until: ${at}`),
    withUntil.replace(`Until: ${at}`, `Until: ${at}\nUntil: ${at}`),
  ]) {
    const [r] = readReports(text).reports;
    assert.equal(r.until, undefined);
    assert.ok(r.parts.some((p) => p.text.includes("Until:")));
  }
});

test('read and unread timed reports go to History at their cutoff, also after a restart', async () => {
  const id = await stage.town("Harbor");
  const until = Math.ceil(stage.clock / 60_000) * 60_000 + 60_000, stamp = new Date(until).toISOString().slice(0, 16) + "Z";
  const timed = (title) => report(title).replace("\n\n", `\nUntil: ${stamp}\n\n`);
  const get = async (title) => (await reports()).find((r) => r.title === title);
  const unread = "Harbor today", read = "Read harbor news", kept = "Harbor without a cutoff";
  await stage.say(id, [timed(unread), timed(read), report(kept)]);
  await mark(await get(read));
  stage.clock = until - 1;
  assert.deepEqual([(await get(unread)).state, (await get(read)).state, (await get(kept)).state], ["new", "read", "new"]);
  await stage.stop();
  stage.clock = until;
  stage.open();
  for (const title of [unread, read]) {
    const there = await get(title);
    assert.deepEqual([there.state, there.life.phase, there.doneAt], ["done", "expired", until]);
    await mark(there, false);
    assert.equal((await get(title)).life.phase, "expired");
  }
  assert.equal((await get(kept)).state, "new");
  const old = await get(unread);
  await stage.say(id, report(unread));
  assert.deepEqual([(await get(unread)).id, (await get(unread)).state, (await get(unread)).until], [old.id, "new", undefined]);
});

test('a comment is an ordinary message about one part, and its reply makes the report new again', async () => {
  const id = await stage.town('Ordertown');
  await stage.say(id, report('Orders'));
  const r = (await reports()).find((o) => o.title === 'Orders');
  await mark(r);
  await comment({ id: r.id, text: 'Do that.', part: 'next' });
  const said = (await stage.said(id)).at(-1);
  assert.match(said, /^About your report "Orders", the part "What we suggest"\.[^\n]*if it reads as an order, it is one[^\n]*\n\nDo that\.\n\n\[Map\] What the player saw:\n> \*\*Orders\*\*\n>\n> \*\*What we suggest\*\* Run the backup at night\./);
  assert.doesNotMatch(said.split('\n\n[Map]')[0], /no approval|no answer/);
  await assert.rejects(comment({ id: r.id, text: 'And this?', part: 'other' }), { status: 409 });
  await stage.say(id, 'It is moved to 4 in the morning.');
  const now = (await reports()).find((o) => o.id === r.id);
  assert.deepEqual([now.state, now.talk.map((t) => [t.mine, t.text, t.part])], ['new', [[true, 'Do that.', 'next'], [false, 'It is moved to 4 in the morning.', undefined]]]);
});

test('a worker reports without having been asked by the player, and hears the comment, or its governor does', async () => {
  const id = await stage.town('Workton');
  await hire(id, WORKER);
  await stage.game.state();
  await stage.say(WORKER, report('Clocks'));
  const r = (await reports()).find((o) => o.title === 'Clocks');
  assert.deepEqual([r.agentId, r.to, r.from], [WORKER, WORKER, 'Clock maker']);
  await comment({ id: r.id, text: 'How sure are you?' });
  await stage.say(WORKER, 'Quite sure.');
  assert.deepEqual((await reports()).find((o) => o.id === r.id).talk.map((t) => t.text), ['How sure are you?', 'Quite sure.']);
  await stage.paseo((p, date) => { p.agents.find((a) => a.id === WORKER).archivedAt = date; });
  assert.equal((await reports()).find((o) => o.id === r.id).to, id);
  await comment({ id: r.id, text: 'Go on with it.' });
  assert.match((await stage.said(id)).at(-1), /^About the report "Clocks"[^]*Go on with it\.[^]*from an agent that is gone[^]*The backup ran/);
});

test('a decision leads to its report and back, and pictures of a report are kept', async () => {
  const id = await stage.town('Linkton'), town = (await stage.game.state()).towns.at(-1), dir = stage.game.pictures.folder(town.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'a.png'), png());
  await stage.say(id, `${report('Disk', `![Curve](${join(dir, 'a.png')})`)}\n\n**Your decisions**\n- **Move it?** Now.\n  Background: disk\n  - Yes (suggested)\n  - No`);
  const r = (await reports()).find((o) => o.title === 'Disk'), [d] = await stage.decisions('open');
  assert.deepEqual([d.background, r.asks, Boolean(r.pictures[0].id)], [{ title: 'disk', id: r.id }, [{ id: d.id, question: 'Move it?' }], true]);
});

test('the example in the skill is a report', async () => {
  const skill = await readFile(new URL('skills/cards/SKILL.md', import.meta.url), 'utf8');
  const [, example] = /```\n(\*\*Report: [^]*?)\n```/.exec(skill), [r] = readReports(example).reports;
  assert.deepEqual(r.parts.map((p) => p.key), ['why', 'found', 'means', 'next']);
});
