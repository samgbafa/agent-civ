// reads: civ.mjs
// Research: how reports get into the world, what becomes of them through a restart, and that a report can do nothing but be read.
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { branches, eras, inOrder, nameFor, partsOf, slug } from './public/research.js';
import { readResearch } from './research.mjs';
import { inlinePaseo, openStage, png } from './testing.mjs';

inlinePaseo();
const FORM = `---
title: Offline note search
question: Can the field notebook find a note without a network?
area: Field notebooks
state: researched
builds-on:
leads-to: One rulebook, Boards between machines
by: Copper Mill
date: 2027-02-26
---
The notebook needs a local index. It should start small.

![A flow](flow.png)

## What we found
Much. [1]
## Sources
1. [The code](https://example.org/)
`;
async function open(t) {
  const stage = await openStage();
  t.after(() => stage.close());
  const by = await stage.town(), [{ id: townId }] = (await stage.game.state()).towns, dir = join(stage.root, 'pictures', townId, 'research');
  await mkdir(dir, { recursive: true });
  const add = async (text, body = {}, agent = by) => {
    const from = join(dir, 'report.md');
    await writeFile(from, text);
    return stage.game.hands({ action: 'research/add', body: { from, ...body }, by: agent });
  };
  const all = async () => (await stage.game.state()).research, one = async (id) => (await all()).find((r) => r.id === id);
  return { stage, by, townId, dir, add, all, one, does: (action, body, agent = by) => stage.game.hands({ action, body, by: agent }) };
}

test('a file in the agreed form is a report, and what it leads to an open idea', async (t) => {
  const { stage, by, dir, add, all, one, does } = await open(t);
  await writeFile(join(dir, 'flow.png'), png());
  const said = await add(FORM);
  assert.equal(said.researchId, 'offline-note-search');
  assert.match(said.notice, /open ideas: One rulebook, Boards between machines/);
  const r = await one('offline-note-search');
  assert.deepEqual([r.state, r.area, r.isNew, r.gist, r.to], ['researched', 'Field notebooks', true, 'The notebook needs a local index. It should start small.', by]);
  assert.equal(new Date(r.at).toISOString().slice(0, 10), '2027-02-26');
  assert.deepEqual((await all()).filter((n) => n.state === 'idea').map((n) => [n.title, n.buildsOn]), [['One rulebook', [r.id]], ['Boards between machines', [r.id]]]);
  const { text, pictures: [picture] } = await stage.game.research(r.id);
  assert.deepEqual(partsOf(text).sections.map((s) => s.title), ['What we found', 'Sources']);
  assert.match(picture.id, /^[0-9a-f]{40}$/);
  assert.deepEqual(await stage.said(by), [], 'it wakes nobody');
  assert.deepEqual((await stage.game.state()).hands, [], 'and is no change to the map');

  // Somebody begins with an idea, then brings its report under the same title.
  await does('research/state', { id: 'one-rulebook', state: 'being researched' });
  assert.deepEqual([(await one('one-rulebook')).state, (await one('one-rulebook')).buildsOn], ['researching', [r.id]]);
  await assert.rejects(does('research/state', { id: 'one-rulebook', state: 'researched' }), /no report yet/);
  await add('---\ntitle: One rulebook\n---\nOne file is enough.');
  assert.equal((await one('one-rulebook')).state, 'researched');
  await assert.rejects(does('research/state', { id: 'one-rulebook', state: 'in use' }), /what was built/);
  await does('research/state', { id: 'one-rulebook', state: 'in use', usedIn: 'The laws of all towns' });
  await add('---\ntitle: One rulebook\nstate: researched\n---\nOne file is quite enough.');
  assert.deepEqual([(await one('one-rulebook')).state, (await one('one-rulebook')).usedIn], ['used', 'The laws of all towns'], 'a corrected report is still in use');
});

test('it is there after a restart, with its picture, the comment and what was read', async (t) => {
  const { stage, by, dir, add, one } = await open(t), id = 'offline-note-search';
  await writeFile(join(dir, 'flow.png'), png());
  await add(FORM);
  await stage.game.act('research/read', { id, seen: (await one(id)).news });
  await stage.game.act('decision/comment', { id, text: 'Begin with the small one.', messageId: 'researchcomment00001' });
  await stage.game.settled();
  const [heard] = await stage.said(by);
  assert.match(heard, /^About the research "Offline note search"[^]*Begin with the small one\.[^]*> The notebook needs a local index/);
  await stage.say(by, 'I begin with the small one.');
  await stage.game.state();
  await stage.game.settled();
  const before = await one(id), report = await stage.game.research(id);
  assert.equal(before.talk.at(-1).text, 'I begin with the small one.');
  assert.equal(before.isNew, true, 'a reply is news');
  await stage.stop();
  // A version that knows no research looks at the date of a picture alone. So the copy is dated far ahead.
  const kept = join(stage.root, 'pictures/kept'), [file] = await readdir(kept);
  assert.ok((await stat(join(kept, file))).mtimeMs > stage.clock + 10 * 365 * 86_400_000);
  stage.open();
  assert.deepEqual(await one(id), before);
  assert.deepEqual(await stage.game.research(id), report);
  await add(FORM.replace('The notebook needs a local index. It should start small.', 'The notebook needs a local index, and it should start small.'));
  await stage.game.act('research/read', { id, seen: Infinity }).catch(() => {});
  await stage.game.act('research/read', { id, seen: (await one(id)).news });
  assert.equal((await one(id)).isNew, false);
  await add(FORM.replace('Much. [1]', 'Much. It costs 40 dollars a month. [1]'));
  assert.equal((await one(id)).isNew, true, 'something new in it');
});

test('only the own town changes it, and a file can bring in nothing but itself', async (t) => {
  const { stage, dir, add, one, does } = await open(t), other = await stage.town('Lantern'), id = 'offline-note-search';
  await writeFile(join(stage.root, 'secret.png'), png());
  const said = await add(FORM.replace('flow.png', '../../../secret.png').replace('Much.', '![x](https://example.org/track.png) <script>alert(1)</script>'));
  assert.match(said.notice, /secret\.png is not shown: it is in a folder that this town may not show/);
  assert.match(said.notice, /track\.png is not shown: only files of this machine/);
  await assert.rejects(add(FORM, {}, other), /belongs to Keystone/);
  await assert.rejects(does('research/state', { id, state: 'idea' }, other), /belongs to Keystone/);
  await assert.rejects(does('research/remove', { id }, other), /belongs to Keystone/);
  await assert.rejects(does('research/remove', { id }, 'nobody'), /--by/);
  await assert.rejects(does('research/add', { from: join(stage.root, 'gone.md') }), /cannot read/);
  await assert.rejects(does('research/add', { from: dir }), /cannot read|no file/);
  await assert.rejects(does('research/add', { from: 'report.md' }), /whole path/);
  await assert.rejects(does('research/add', { title: '../../world', state: 'researched' }), /has a report/);
  await assert.rejects(does('research/add', { title: 'x', owner: other }), /no field "owner"/);
  assert.equal((await does('research/add', { title: '../../world.json' })).researchId, 'world-json');
  assert.equal(JSON.parse(await readFile(join(stage.home, 'world.json'), 'utf8')).version, 1);
  await does('research/remove', { id });
  assert.equal(await one(id), undefined);
});

test('what a scout is asked stands there while it looks, and its notes afterwards, also under a town', async (t) => {
  const { stage, all, does } = await open(t), scout = (await stage.game.state()).units.find((u) => u.type === 'scout');
  await stage.game.act('unit/research', { id: scout.id, question: 'What would passkey sign-in take?', messageId: 'scoutquestion0000001' });
  await stage.game.settled();
  const [asked] = await all();
  assert.deepEqual([asked.title, asked.state, asked.status, asked.to], ['What would passkey sign-in take?', 'researching', 'working', null]);
  const agent = (await stage.game.state()).units.find((u) => u.id === scout.id).agent.id;
  await writeFile(join(stage.home, 'scouts', asked.id + '.md'), '# Latchkey Vale\nPurpose: Passkeys\nRegions: new project\n\nTwo weeks. Recovery is the hard part.\n\n## What I found\nA lot.\n');
  await stage.say(agent, 'Two weeks.');
  for (let i = 0; i < 20 && !(await stage.game.state()).finds.length; i++) await stage.game.settled();
  const [found] = await all();
  assert.deepEqual([found.title, found.question], ['Latchkey Vale', 'What would passkey sign-in take?']);
  assert.deepEqual([found.id, found.state, found.gist, found.isNew, found.to], [asked.id, 'researched', 'Two weeks. Recovery is the hard part.', true, agent]);
  assert.match((await stage.game.research(found.id)).text, /## What I found/);
  await assert.rejects(does('research/remove', { id: found.id }), /belongs to/);
  await stage.game.act('find/discard', { id: found.id });
  await stage.stop();
  // The first version of this view took in the notes of towns that stood already, under their charter.
  const file = join(stage.home, 'world.json'), world = JSON.parse(await readFile(file, 'utf8'));
  world.research.push({ ...world.research[0], id: 'find-old', title: 'Keep a line open to…', owner: null });
  world.research.push({ ...world.research[0], id: 'find-said', question: 'Improve the garden notebook, whose code is in /home/somebody/app', title: 'Improve the garden notebook, whose co…', owner: null, talk: [{ id: 'm', text: 'Why?', at: 1, arrived: true }] });
  await writeFile(file, JSON.stringify(world) + '\n');
  stage.open();
  assert.deepEqual((await all()).map((r) => [r.id, r.title]), [[asked.id, 'Latchkey Vale'], ['find-said', 'Improve the garden notebook']], 'it stays when the area is given up, and the place of a town is no research');
});

test('a question from the view is an ordinary message, and an idea until somebody begins', async (t) => {
  const { stage, by, townId, dir, add, all, one, does } = await open(t), ask = (n, prompt, more) => stage.game.act('send', { agentId: by, prompt, research: true, messageId: 'askedforresearch000' + n, ...more });
  await writeFile(join(dir, 'flow.png'), png());
  await add(FORM);
  await ask(1, 'One rulebook\nWhere would it stand?');
  await ask(1, 'One rulebook\nWhere would it stand?');
  await stage.game.settled();
  const said = await stage.said(by), idea = (await all()).find((r) => r.title === 'One rulebook');
  assert.equal(said.length, 1);
  assert.match(said[0], new RegExp(`^One rulebook\\nWhere would it stand\\?[^]*research/add '\\{"from":"/path/report.md","id":"${idea.id}"`));
  assert.deepEqual([idea.state, idea.townId, idea.to, idea.area, idea.buildsOn], ['idea', townId, by, 'Field notebooks', ['offline-note-search']], 'it takes the place of the open idea');
  assert.equal((await all()).filter((r) => r.title === 'One rulebook').length, 1);
  await does('research/state', { id: idea.id, state: 'researching' });
  await add('---\ntitle: A rulebook for all\n---\nOne file is enough.', { id: idea.id });
  assert.deepEqual([(await one(idea.id)).title, (await one(idea.id)).state, (await one(idea.id)).isNew], ['A rulebook for all', 'researched', true]);

  // Taken back before it left: no idea stays. While Paseo is away it waits, and the idea is there already, also after a restart.
  await stage.paseo((p) => { p.offline = true; });
  await ask(2, 'What does a board cost?');
  assert.ok((await all()).some((r) => r.title === 'What does a board cost?'));
  await stage.stop();
  stage.open();
  assert.ok((await all()).some((r) => r.title === 'What does a board cost?'));
  assert.equal((await stage.game.act('message/drop', { id: 'askedforresearch0002' })).state, 'dropped');
  assert.ok(!(await all()).some((r) => r.title === 'What does a board cost?'));
});

test('a question without a name gets a short one, without a path and not cut in the middle', () => {
  for (const [question, name] of [
    ['What would passkey sign-in take?', 'What would passkey sign-in take?'],
    ['Improve the garden notebook, whose code is in /home/somebody/github/agent-civ, and keep it running', 'Improve the garden notebook'],
    ['Mark the trailhead map with blue pins, and tell the volunteers how to find them', 'Mark the trailhead map with blue pins'],
    ['How does https://example.org/a/very/long/page work? And why?', 'How does … work?'], ['/home/somebody/x.md', 'A question'],
    ['Boards. What do others do with them, and what of that could we use here at all?', 'Boards'],
  ]) assert.equal(nameFor(question), name);
});

test('heads as agents write them', () => {
  const { head, text } = readResearch('\uFEFF---\r\nTitle: "Quoted: yes"\r\nbuilds-on:\r\n  - One\r\n  - Two\r\nUsed-In: here\r\n---\r\n# Quoted: yes\r\n\r\nThe point.\r\n');
  assert.deepEqual([head, text], [{ title: 'Quoted: yes', buildsOn: 'One, Two', usedIn: 'here' }, 'The point.']);
  assert.throws(() => readResearch('# Only a title'), /head between/);
  assert.equal(slug('Copper Mill café, №2'), 'copper-mill-cafe-no2');
});

test('the tree never loses a question, also when they go round in a circle', () => {
  const node = (id, buildsOn, area = 'A', state = 'researched', at = Date.UTC(2026, 10, 1)) => ({ id, buildsOn, area, state, at });
  const nodes = [node('a', ['c']), node('b', ['a', 'gone', 'b']), node('c', ['b']), node('d', ['a', 'c'], 'B', 'idea'), node('e', [], 'B', 'researched', Date.UTC(2026, 11, 5))];
  assert.deepEqual(inOrder(nodes).map((n) => n.node.id).sort(), ['a', 'b', 'c', 'd', 'e']);
  const count = (list) => list.reduce((n, it) => n + 1 + count(it.kids), 0), down = branches(nodes);
  assert.equal(down.reduce((n, b) => n + count(b.roots), 0), 5);
  const { places, lines, eras: months } = eras(nodes, (at) => new Date(at).getUTCMonth() + 1);
  assert.equal(new Set([...places.values()].map((p) => p.column + ',' + p.row)).size, 5, 'each has a place of its own');
  for (const [from, to] of lines) assert.ok(places.get(from).column < places.get(to).column);
  assert.deepEqual(months.map((m) => m.name), [11, 12, 'Not begun']);
});
