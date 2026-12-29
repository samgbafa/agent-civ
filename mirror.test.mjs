import { feedLabDatabase } from './installation.mjs';
// reads: testing-server.mjs
// With FEED_LAB these tests use a real tinycloud CLI and a node of their own instead of the stand-in: supply { cli, owner, host, registry } for an isolated test node.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { cardOf, feedSettings, openMirror } from './mirror.mjs';
import { inlinePaseo, openStage, typed, until } from './testing.mjs';

inlinePaseo();

const LAB = process.env.FEED_LAB && JSON.parse(process.env.FEED_LAB); // { cli, owner, host, registry }
const run = promisify(execFile);
const only = LAB ? { skip: 'needs a feed that fails on demand' } : {};

// The tinycloud CLI as version 1.31.0 answered on a local node: what it prints, its error codes and what it refuses.
const CLI = `#!/usr/bin/env node
const { readFileSync, writeFileSync, appendFileSync, statSync, mkdirSync, rmdirSync, renameSync } = require('node:fs');
const file = __dirname + '/feed.json', args = process.argv.slice(2);
const writes = ['publish', 'withdraw', 'answered', 'handling'].includes(args[args.indexOf('feed') + 1]) && args.includes('feed');
if (writes) {
  for (;;) try { mkdirSync(file + '.lock'); break; } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
  }
  process.on('exit', () => rmdirSync(file + '.lock'));
}
const p = JSON.parse(readFileSync(file, 'utf8'));
const print = (value) => console.log(JSON.stringify(value, null, 2));
const fail = (code, exit = 1) => { console.error("The owner's card.md changed (abc):\\nWrite well.\\n" + JSON.stringify({ error: { code, message: 'No: ' + readFileSync(file, 'utf8').slice(0, 2000) } }, null, 2)); process.exit(exit); };
if (args.includes('--help')) { console.log(p.old ? 'Usage: tinycloud feed [options] [command]' : 'Usage: tinycloud feed answered [options]'); process.exit(); }
const next = (name) => args[args.indexOf('--' + name) + 1], at = args.indexOf('feed'), command = at < 0 ? 'status' : args[at + 1];
appendFileSync(__dirname + '/feed-calls', args.join(' ') + '\\n');
if (args.includes('--file')) for (const f of [next('file'), require('node:path').dirname(next('file'))]) appendFileSync(__dirname + '/feed-modes', (statSync(f).mode & 0o777).toString(8) + ' ');
if (command === 'status') { print({ authenticated: !p.ended, session: { state: p.ended ? 'missing' : 'present', expiresAt: p.ended ? null : '2027-04-01T00:00:00.000Z' } }); process.exit(); }
if (p.away) fail('NODE_NOT_RESPONDING');
if (p.ended) fail('AUTH_REQUIRED', 3);
const content = args.includes('--file') && JSON.parse(readFileSync(next('file'), 'utf8'));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const latest = (id) => p.cards.filter(c => c.cardId === id).at(-1);
const replies = {
  publish() {
    if (JSON.stringify(content).length > (p.limit ?? 2097152)) fail('SQL_REQUEST_TOO_LARGE');
    const known = p.cards.find(c => c.issuanceId === content.issuanceId);
    if (known && !same(known, content)) fail('INVALID_INPUT');
    if (!known) p.cards.push(content);
    return { ...content, cardMd: { version: 'abc', default: true } };
  },
  withdraw() {
    const card = latest(next('card'));
    if (!card) fail('NOT_FOUND', 4);
    const done = Boolean(card.payload.withdrawn);
    if (!done) p.cards.push({ ...card, revision: card.revision + 1, issuanceId: card.issuanceId + '-withdrawn', needsResponse: false, payload: { ...card.payload, withdrawn: { at: 'now' } } });
    return { cardId: card.cardId, alreadyWithdrawn: done };
  },
  answered() {
    const card = latest(next('card')), mine = p.responses.filter(r => r.cardId === next('card'));
    if (!card) fail('NOT_FOUND', 4);
    if (p.race) p.responses.push({ ...p.race, cardId: card.cardId, revision: 1, issuanceId: card.cardId + '-r1', sequence: p.responses.length + 1 }); // right after the look
    delete p.race;
    if (args.includes('--choice') === args.includes('--text') || !/^[^.]{1,40}$/.test(next('where')) || !/^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ$/.test(next('at'))) fail('INVALID_INPUT', 2);
    const answer = mine.findLast(r => r.kind !== 'message'), said = args.includes('--choice') ? { choiceId: next('choice') } : { text: next('text') }, was = card.payload.resolution?.reportedAnswer;
    if (answer) return { cardId: card.cardId, alreadyAnswered: true, answeredInFeed: { responseId: answer.responseId } };
    if (was) { const { where, ...before } = was; return same(before, said) ? { cardId: card.cardId, alreadyAnswered: true } : fail('INVALID_INPUT'); }
    if (card.payload.withdrawn || !card.needsResponse || mine.some(r => r.payloadType === 'feed.drop') || said.choiceId && !card.choices?.some(c => c.id === said.choiceId)) fail('INVALID_INPUT');
    p.cards.push({ ...card, revision: card.revision + 1, issuanceId: card.issuanceId + '-answered-elsewhere', needsResponse: false, payload: { ...card.payload, resolution: { state: 'resolved', at: next('at'), reportedAnswer: { ...said, where: next('where') } } } });
    return { cardId: card.cardId, alreadyAnswered: false };
  },
  list: () => [...new Set(p.cards.map(c => c.cardId))].map(latest),
  responses: () => p.responses.filter(r => r.sequence > Number(next('after'))).slice(0, Number(next('limit'))),
  handling() {
    const known = p.records.find(r => r.handlingId === content.handlingId);
    if (known && !same(known, content)) fail('INVALID_INPUT');
    if (!known && content.phase !== 'acknowledged' && p.records.some(r => r.responseId === content.responseId && r.phase !== 'acknowledged')) fail('INVALID_INPUT');
    if (!known) p.records.push(content);
    return content;
  },
};
const reply = replies[command]();
if (writes) {
  writeFileSync(file + '.new', JSON.stringify(p));
  renameSync(file + '.new', file);
}
if (p.mute === command) process.exit(1);
print(reply);
`;

/** The player at tinycloud.one, and a look at what the feed holds. */
async function openFeed(stage) {
  if (LAB) {
    const agent = 'civ-' + randomUUID().slice(0, 8), profile = 'feed-' + agent, dir = await mkdtemp(join(tmpdir(), 'civ-feed-'));
    /** A node on a busy machine now and then does not answer in time. Everything here can be done twice. */
    const cli = async (as, ...args) => {
      for (let tries = 1; ; tries++) try {
        return JSON.parse((await run(LAB.cli, ['--profile', as, '--json', '--no-diagnostic-logs', ...args], { maxBuffer: 1e7, timeout: 60_000 })).stdout);
      } catch (error) {
        if (tries === 6 || !/NODE_NOT_RESPONDING|PROFILE_LOCK_TIMEOUT|TIMEOUT/.test(error.stderr)) throw error;
        await sleep(1000 * tries);
      }
    };
    const { did } = await cli('owner', 'profile', 'create', profile, '--posture', 'delegate-session', '--operator', 'agent', '--host', LAB.host, '--registry-url', LAB.registry);
    const connect = async () => {
      await writeFile(join(dir, 'grant.json'), JSON.stringify(await cli(LAB.owner, 'feed', 'connect', '--agent', agent, '--to', did, '--label', 'Agent Civ', '--space', 'applications', '--expiry', '30d')), { mode: 0o600 });
      await cli(profile, 'auth', 'import', join(dir, 'grant.json'));
    };
    await connect();
    let old;
    return {
      async end() {
        old = (await cli(profile, 'auth', 'grants', 'list')).grants[0].cid;
        await cli(LAB.owner, 'delegation', 'revoke', old, '--yes');
      },
      async renew() {
        await connect();
        await cli(profile, 'auth', 'grants', 'remove', old);
      },
      settings: { cli: LAB.cli, profile, agent, dir: stage.root },
      cards: () => cli(profile, 'feed', 'list', '--agent', agent),
      async respond({ payloadType, ...r }) {
        await writeFile(join(dir, 'r.json'), JSON.stringify(r));
        await writeFile(join(dir, 'p.json'), JSON.stringify({ type: payloadType ?? 'x', version: 1, data: null }));
        await cli(LAB.owner, 'feed', r.kind === 'message' ? 'message' : 'respond', '--agent', agent, '--file', join(dir, 'r.json'), ...(payloadType ? ['--payload-file', join(dir, 'p.json')] : []));
      },
      async records() {
        const { rows, columns } = await cli(LAB.owner, 'sql', 'query', 'SELECT * FROM feed_handling ORDER BY sequence', '--db', feedLabDatabase + agent, '--space', 'applications');
        return rows.map((row) => JSON.parse(row[columns.indexOf('handling_json')]));
      },
      close: () => rm(dir, { recursive: true, force: true }),
    };
  }
  const file = join(stage.bin, 'feed.json');
  await writeFile(file, JSON.stringify({ cards: [], responses: [], records: [] }));
  await writeFile(join(stage.bin, 'tinycloud'), CLI, { mode: 0o700 });
  const read = async () => JSON.parse(await readFile(file, 'utf8'));
  const change = async (more) => {
    const lock = file + '.lock';
    for (;;) try { await mkdir(lock); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await sleep(2);
    }
    try {
      const p = await read();
      await writeFile(file + '.new', JSON.stringify({ ...p, ...(typeof more === 'function' ? more(p) : more) }));
      await rename(file + '.new', file);
    } finally {
      await rmdir(lock);
    }
  };
  return {
    settings: { profile: 'feed-civ', agent: 'civ', dir: stage.root }, change,
    async cards() {
      const { cards } = await read();
      return [...new Set(cards.map((c) => c.cardId))].map((id) => cards.filter((c) => c.cardId === id).at(-1));
    },
    respond: (r) => change((p) => ({ responses: [...p.responses, { ...r, sequence: p.responses.length + 1 }] })),
    records: async () => (await read()).records,
    end: () => change({ ended: true }),
    renew: () => change({ ended: false }),
    close: async () => {},
  };
}

let stage, feed, serial = 0;
/** One round of the mirror. The clock of the tests stands still, so nothing happens in between. */
const round = async () => {
  for (let tries = LAB ? 6 : 1; tries; tries--) {
    await stage.game.mirror.go();
    await stage.game.settled();
    if (stage.game.mirror.view().state !== 'away') break;
  }
};
const restart = async () => {
  await stage.stop();
  stage.open();
};
/** Names the governor, while the app is stopped. */
async function called(name) {
  const file = join(stage.home, 'world.json'), saved = JSON.parse(await readFile(file, 'utf8'));
  saved.towns[0].governor.name = name;
  await writeFile(file, JSON.stringify(saved) + '\n');
}
/** What the player does with a card. */
async function tap(card, more) {
  const responseId = 'r' + ++serial + '-' + randomUUID().slice(0, 8);
  await feed.respond({ responseId, cardId: card.cardId, revision: 1, issuanceId: card.cardId + '-r1', kind: 'answer', createdAt: '2027-03-01T12:00:00Z', ...more });
  return responseId;
}
/** What the feed was told about a response: the phase, and the sentence with it. */
const told = async (responseId) => (await feed.records()).filter((r) => r.responseId === responseId).map((r) => [r.phase, r.detail?.message]);
const second = async (card) => (await feed.cards()).find((c) => c.cardId === card.cardId + '-2');
/** What the feed was told of an answer given here: the choice or the words, and where. */
const reported = async (cardId) => (await feed.cards()).find((c) => c.cardId === cardId)?.payload.resolution?.reportedAnswer;
const asking = async () => (await feed.cards()).filter((c) => c.needsResponse).map((c) => c.title);
/** Where the mirror keeps how far it is. */
const kept = () => join(stage.root, `feed-${feed.settings.agent}.json`);
/** Copies the world, and gives a function that puts the copy back while the app is stopped. */
async function backup() {
  const copy = await mkdtemp(join(stage.root, 'backup-'));
  await cp(stage.home, copy, { recursive: true });
  return async () => {
    await rm(stage.home, { recursive: true });
    await cp(copy, stage.home, { recursive: true });
  };
}
const says = async (id) => (await stage.said(id)).map((t) => t.split('\n\n[Map]')[0]);

beforeEach(async () => {
  stage = await openStage();
  if (LAB) stage.clock = Date.now() - 24 * 3_600_000; // the real CLI takes no answer from the future
  feed = await openFeed(stage);
  await stage.stop();
  const { open } = stage; // every start of the app has the mirror. An hour between rounds, so that only the tests make them
  stage.open = (more) => open({ feed: { ...feed.settings, everyMs: 3_600_000 }, ...more });
  stage.open();
});
afterEach(async () => {
  await stage.stop();
  await feed.close();
  await stage.close();
});

const ask = (question) => `Done.\n\n**Your decisions**\n- **${question}** I would.`;
const REPORT = `Done.

**Your decisions**
- **Should lessons count at once?** You can remove any of them.
  - At once (suggested)
  - Wait for my yes
- **What should the town be called?** I have no favourite.`;

test('from the report to the feed, and from the answer there to the governor, once', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const cards = await feed.cards(), [lessons] = cards.filter((c) => c.choices?.length);
  assert.deepEqual((await asking()).sort(), ['Should lessons count at once?', 'What should the town be called?']);
  assert.deepEqual([lessons.kind, lessons.choices, lessons.payload.project], ['decision', [{ id: '1', label: 'At once' }, { id: '2', label: 'Wait for my yes' }], 'Keystone']);
  assert.deepEqual((await stage.decisions()).map((d) => d.card), ['posted', 'posted']);

  const r = await tap(lessons, { choiceId: '2', text: 'Show me first' });
  for (let n = 0; n < 3; n++) {
    await round();
    stage.clock += 1000;
  }
  assert.deepEqual(await says(id), ['From my TinyCloud feed: My answer to your question "Should lessons count at once?": "Wait for my yes". Show me first']);
  const [d] = await stage.decisions('answered');
  assert.deepEqual([d.answer.option, d.answer.via, d.answer.delivery, d.card], ['2', 'feed', 'delivered', 'answered']);
  assert.deepEqual(await told(r), [['acknowledged', undefined], ['succeeded', `Passed on to ${await stage.asker(id)}.`]]);
  await restart();
  await round();
  assert.equal((await says(id)).length, 1);
  assert.equal((await feed.cards()).length, 2, 'and no card came twice');
  assert.deepEqual(stage.logged.filter((l) => l.startsWith('mirror')), [], 'nothing was tried again');
  assert.equal((await stage.game.state()).feed.state, 'ok');
});

test('answered in Agent Civ, the card says so there, and an answer there that comes later is told which one counts', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length), [d] = await stage.decisions('open');
  await stage.answer({ id: d.id, option: '1', text: 'But tell Ada first' });
  await round();
  assert.deepEqual(await asking(), ['What should the town be called?']);
  assert.deepEqual(await reported(card.cardId), { choiceId: '1', where: 'Agent Civ' });
  assert.equal((await stage.decisions('answered'))[0].card, 'answered');
  const late = await tap(card, { choiceId: '2' }), same = await tap(card, { choiceId: '1' });
  await round();
  assert.deepEqual(await says(id), ['My answer to your question "Should lessons count at once?": "At once". But tell Ada first']);
  for (const r of [late, same]) assert.deepEqual(await told(r), [['acknowledged', undefined], ['failed', 'This came too late and was not passed on. Your answer in Agent Civ counts.']]);
  const settled = (await stage.decisions('answered'))[0];
  assert.deepEqual([settled.answer.option, settled.late.map((l) => l.text), settled.card], ['1', ['Wait for my yes', 'At once'], 'answered']);
  assert.equal((await feed.cards()).length, 2, 'and nothing asks again');
});

test('answered in both places before the mirror looks: the agent hears one answer, once, and the feed keeps what was given there', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length), [d] = await stage.decisions('open');
  const late = await tap(card, { choiceId: '2' }), same = await tap(card, { choiceId: '1' });
  await stage.answer({ id: d.id, option: '1' });
  for (let n = 0; n < 3; n++) await round();
  assert.deepEqual(await says(id), ['My answer to your question "Should lessons count at once?": "At once"']);
  assert.equal(await reported(card.cardId), undefined, 'there his own answer stands');
  assert.deepEqual(await told(late), [['acknowledged', undefined], ['failed', 'This came too late and was not passed on. Your answer in Agent Civ counts.']]);
  assert.deepEqual(await told(same), [['acknowledged', undefined], ['succeeded', 'You had given the same answer in Agent Civ already.']]);
  assert.deepEqual([(await stage.decisions('answered'))[0].card, (await feed.cards()).length], ['answered', 2]);
});

test('an answer that lands there while the mirror reports the one from here is not a second one', only, async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await feed.change({ race: { responseId: 'r-race', kind: 'answer', choiceId: '2', createdAt: '2027-03-01T12:00:00Z' } });
  await stage.answer({ id: card.cardId, option: '1' });
  await round();
  await round();
  assert.deepEqual([(await says(id)).length, (await told('r-race')).at(-1)], [1, ['failed', 'This came too late and was not passed on. Your answer in Agent Civ counts.']]);
});

test('what the feed does not take as answered is taken back there, and a card that is closed already stays as it is', async () => {
  const base = { kind: 'question', question: 'Now?', context: '', options: [{ id: '1', label: 'Yes' }], askedAt: 0, state: 'open', answer: null, by: { from: 'Keystone' } };
  const all = ['a', 'b', 'c', 'd', 'e', 'f'].map((c) => ({ ...base, id: c.repeat(20) })), done = [], open = new Set(all.map((d) => d.id)), mid = (n) => all[n].id;
  const { mirror } = bench({ all, feed: {
    cards: async () => all.map((d) => ({ cardId: d.id, needsResponse: open.has(d.id), payload: {} })),
    withdraw: async (id) => done.push(['withdraw', id]),
    async answered(id, how) {
      done.push([id, how]);
      if ([mid(2), mid(3)].includes(id)) throw Object.assign(Error('no'), { code: 'INVALID_INPUT' });
    },
  } });
  await mirror.go();
  const answered = (n, answer) => Object.assign(all[n], { state: 'answered', answer: { option: null, text: null, at: 1000, ...answer } });
  answered(0, { option: '1', text: 'Soon', via: 'map' });
  answered(1, { text: 'Lantern', via: 'map' });
  answered(2, { option: '1', via: 'map' }); // dropped there, for example
  answered(3, { option: '1', via: 'map' });
  open.delete(mid(3)); // closed before, and this app stopped before it noted that
  answered(4, { via: 'conversation' });
  Object.assign(all[5], { state: 'withdrawn' });
  await mirror.go();
  mirror.close();
  const at = '1970-01-01T00:00:01Z', own = 'In my own words, on the map';
  assert.deepEqual(done, [[mid(0), { choice: '1', at }], [mid(1), { text: own, at }], [mid(2), { choice: '1', at }], ['withdraw', mid(2)], [mid(3), { choice: '1', at }],
    [mid(4), { text: 'Settled in our conversation', at }], ['withdraw', mid(5)]]);
  assert.deepEqual(all.map((d) => mirror.card(d.id)), ['answered', 'answered', 'withdrawn', 'answered', 'answered', 'withdrawn']);
});

test('a choice that stood on another version of the card is not reported on the one in the feed', async () => {
  const d = { id: 'a'.repeat(20), kind: 'question', question: 'Now?', context: '', options: [{ id: '1', label: 'Yes' }], askedAt: 0, state: 'open', answer: null }, done = [];
  const { mirror } = bench({ all: [d], feed: { withdraw: async () => done.push('withdraw'), answered: async () => done.push('answered') } });
  await mirror.go();
  Object.assign(d, { options: [{ id: '1', label: 'Never' }], changedAt: 500, state: 'answered', answer: { option: '1', text: null, via: 'map', at: 1000 } }); // both before the mirror looked
  await mirror.go();
  mirror.close();
  assert.deepEqual(done, ['withdraw']);
});

test('put off here, the card does not ask there either, and it is back when it is back here', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const card = (await feed.cards()).find((c) => !c.choices?.length), [d] = (await stage.decisions('open')).filter((d) => d.id === card.cardId);
  await stage.game.act('decision/later', { id: d.id, shown: d.terms, delay: 3_600_000 });
  await round();
  assert.deepEqual(await asking(), ['Should lessons count at once?']);
  stage.clock += 3_600_001;
  await round();
  assert.equal((await asking()).length, 2);
  assert.ok((await second(card)).needsResponse);
  await stage.game.act('decision/later', { id: d.id, shown: d.terms, delay: 3_600_000 });
  await round();
  await stage.game.act('decision/now', { id: d.id });
  await round();
  assert.equal((await asking()).length, 2);
});

test('a card names the governor and the town, once the governor has a name', async () => {
  const id = await stage.town();
  await stage.stop();
  await called('Ada');
  stage.open();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  assert.deepEqual([card.payload.summary, card.payload.project, card.payload.agent.job], ['Ada, Governor of Keystone needs an answer from you.', 'Keystone', 'Ada, Governor of Keystone']);
  assert.equal((await stage.decisions('open'))[0].from, 'Ada, Governor of Keystone');
  const r = await tap(card, { choiceId: '1' });
  await round();
  await round();
  assert.deepEqual((await told(r)).at(-1), ['succeeded', 'Passed on to Ada, Governor of Keystone.']);
});

test('a link to sign in with stays on the map, with its code, and other links go along', () => {
  const card = (more) => cardOf({ kind: 'question', question: 'Will you sign me in?', context: '', after: null, options: [], askedAt: 0, from: 'Ada', ...more }, 'x');
  const all = (more) => JSON.stringify(card(more)), HERE = '(the link is on the map)';
  for (const link of ['https://github.com/login/device', 'https://www.npmjs.com/auth/cli/6f1c', 'https://openkey.so/a/Xy12', 'https://auth.example.org/oauth/authorize?user_code=WXYZ-1234', 'https://example.org/start#k=1', 'github.com/login/device'])
    for (const text of [`Open ${link} and enter WXYZ-1234.`, `Open [this page](${link}) and enter \`WXYZ-1234\`.`, `Open [this page](<${link}> "Sign in"), code WXYZ-1234.`, `Open <${link}>. Code: WXYZ-1234`]) for (const field of ['question', 'context', 'after']) {
      const sent = all({ [field]: text });
      assert.ok(!sent.includes(link) && !sent.includes('WXYZ') && sent.includes(HERE), `${field}: ${text}`);
    }
  // The line that a card shows as a button. What it says counts too, when nothing in the address tells.
  for (const line of ['[Open OpenKey and approve](https://openkey.so/a/Xy12#k=abc)', '[Open it and approve](https://example.org/x/Xy12)', '[Open the shop](https://example.org/x/Xy12) — enter the code `WXYZ-1234`', '**[Sign in [here]](<https://example.org/x/Xy12> "Go")**', 'https://openkey.so/a/Xy12']) {
    const sent = all({ context: `It waits.\n  Link: ${line}\n\n  **Details**\n\n  The code is WXYZ-1234.` });
    assert.ok(!sent.includes('Xy12') && !sent.includes('WXYZ') && sent.includes(HERE), line);
  }
  for (const [label, note, code] of [
    ['Open this page', ' — enter the code `987654`', '987654'],
    ['Open this page', ' — type `aB9xjq`', 'aB9xjq'],
    ['Sign in with 987654', '', '987654'],
  ]) {
    const sent = all({ context: `It waits.\n  Link: [${label}](https://example.org/x/Xy12)${note}` });
    assert.ok(!sent.includes('Xy12') && !sent.includes(code) && sent.includes(HERE), label);
  }
  const look = 'It is ready.\n  Link: [Look at the new page](https://example.org/new)';
  assert.equal(card({ context: look }).body, look, 'a page to look at goes along');
  assert.ok(!all({ context: 'Use https://example.org/device', options: [{ id: '1', label: 'I entered WXYZ-1234 at https://example.org/device', suggested: true }] }).includes('WXYZ'));
  const plain = 'See [the change](https://github.com/example/shop/pull/12) and https://example.org/prices. Part ABCD-1234 is meant.';
  assert.equal(card({ context: plain }).body, plain, 'nothing else is touched');
  const begun = process.cpuUsage();
  for (const part of ['[', '[a](', 'a.', 'https://', '1-', 'A-', '`A', 'login?']) all({ context: part.repeat(100_000 / part.length) });
  assert.ok(process.cpuUsage(begun).user < 5_000_000, 'and it takes no longer than the text is long');
});

test('a long plan reaches the feed whole', async () => {
  const id = await stage.town(), long = Array.from({ length: 1500 }, (_, n) => `${n + 1}. Step ${n + 1} of many.`).join('\n');
  await stage.say(id, [`${long}\n\n**Your decisions**\n- **Plan for approval: all of it** I would.`, 'I take step 9 back.']);
  await round();
  const [card] = await feed.cards();
  assert.equal(card.title, 'Plan for approval: all of it');
  for (const part of [long, '> I take step 9 back.']) assert.ok(card.payload.brief.markdown.includes(part));
  await tap(card, { choiceId: 'approve' });
  await round();
  assert.match((await says(id))[0], /^From my TinyCloud feed: I approve your plan "Plan for approval: all of it"/);
});

test('a plan gets a new card when the governor adds a warning', async () => {
  const id = await stage.town(), report = '**Your decisions**\n- **Plan for approval: ship** The checks passed.';
  await stage.say(id, report);
  await round();
  const [card] = await feed.cards(), warning = 'CI just failed. Do not approve yet.';
  await stage.say(id, warning);
  const old = await tap(card, { choiceId: 'approve' });
  await round();
  assert.deepEqual([(await stage.decisions('open'))[0]?.after, await says(id)], [warning, []]);
  assert.equal((await told(old)).at(-1)?.[0], 'failed');
  const cards = await feed.cards(), next = cards.find((c) => c.needsResponse);
  assert.equal(cards.find((c) => c.cardId === card.cardId).needsResponse, false);
  assert.equal(next.cardId, card.cardId + '-2');
  assert.ok(next.payload.brief.markdown.includes('> ' + warning));
  await restart();
  await round();
  assert.equal((await feed.cards()).length, 2);
  await tap(next, { text: 'Wait for CI' });
  await round();
  assert.match((await says(id))[0], /Wait for CI$/);
});

test('the stand-in keeps both responses when writes overlap', only, async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const cards = await feed.cards();
  const responses = await Promise.all(cards.map((card) => tap(card, { text: `Answer to ${card.title}` })));
  await round();
  await round();
  assert.deepEqual(await Promise.all(responses.map(async (r) => (await told(r)).at(-1)?.[0])), ['succeeded', 'succeeded']);
});

test('answered in the feed first, the answer here comes too late', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length), [d] = await stage.decisions('open');
  await tap(card, { choiceId: '2' });
  await round();
  await assert.rejects(stage.answer({ id: d.id, option: '1' }), { status: 409, message: 'That is settled already, with "Wait for my yes"' });
  assert.equal((await says(id)).length, 1);
});

test('a changed answer in the feed reaches the governor as a change', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  const first = await tap(card, { choiceId: '1' });
  await round();
  const second = await tap(card, { kind: 'followup', choiceId: '2', supersedesResponseId: first });
  await round();
  await round();
  assert.deepEqual((await says(id))[1], 'From my TinyCloud feed: I changed my answer to your question "Should lessons count at once?". It was "At once". Now it is: "Wait for my yes"');
  assert.deepEqual((await told(second)).at(-1), ['succeeded', `Passed on to ${await stage.asker(id)}.`]);
  assert.deepEqual([(await stage.decisions('answered'))[0].answer.changed, (await says(id)).length], [true, 2]);
});

test('put aside, asked later, and a comment', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [lessons, name] = (await feed.cards()).sort((a, b) => a.title.localeCompare(b.title));
  const drop = await tap(lessons, { kind: 'message', text: 'Dropped', payloadType: 'feed.drop' });
  const snooze = await tap(name, { kind: 'message', text: 'Ask me later: tomorrow', payloadType: 'feed.snooze' });
  await tap(name, { kind: 'message', text: 'What did you call the last one?' });
  await tap(name, { kind: 'message', text: 'Hello Agent Civ', payloadType: 'feed.direct_message' });
  await round();
  await round();
  assert.deepEqual((await stage.decisions()).map((d) => [d.question, d.state, d.reason]), [
    ['What should the town be called?', 'open', null], ['Should lessons count at once?', 'withdrawn', 'You put it aside'],
  ]);
  assert.deepEqual([await told(drop), await told(snooze)], [[['acknowledged', undefined]], [['acknowledged', undefined]]]);
  assert.deepEqual(await says(id), ['From my TinyCloud feed: About your question "What should the town be called?", which I have not answered with this: What did you call the last one?']);
  const { stray } = (await stage.game.state()).feed;
  assert.deepEqual(stray.map((s) => [s.text, s.why]), [['Hello Agent Civ', 'It was not written about a decision']], 'nothing the player wrote is dropped in silence');
  await stage.game.act('feed/ack', { id: stray[0].id });
  assert.deepEqual((await stage.game.state()).feed.stray, []);
});

test('an answer that a rule gave is not the word of the player', async () => {
  const id = await stage.town();
  await stage.say(id, 'First this.\n\n**Your decisions**\n- **Plan for approval: the parser** I would.');
  await round();
  const [card] = await feed.cards();
  assert.ok(!('outward' in card.payload) && !('destructive' in card.payload), 'without these no rule may answer');
  await tap(card, { choiceId: 'approve', payloadType: 'feed.rule-answer' });
  await round();
  assert.deepEqual([(await stage.decisions('open')).length, await says(id)], [1, []]);
  assert.match((await stage.game.state()).feed.stray[0].why, /by a rule/);
});

test('a question that changed or was withdrawn is withdrawn there, and the new one is a new card', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  await stage.say(id, REPORT.replace('Wait for my yes', 'Never').replace(/\n- \*\*What should.*/, '\n\nWithdrawn: What should the town be called?'));
  await round();
  const cards = await feed.cards();
  assert.deepEqual([cards.length, cards.filter((c) => c.needsResponse).map((c) => c.choices[1].label)], [3, ['Never']]);
  assert.ok(cards.every((c) => c.needsResponse || c.payload.withdrawn));
});

test('a permission stays in Agent Civ, whoever answers it in the feed', only, async () => {
  const id = await stage.town();
  await stage.paseo((p, date) => Object.assign(p.agents.find((a) => a.id === id), { status: 'running', updatedAt: date, pending: [{ id: 'p1', tool: 'Bash', description: 'npm test' }] }));
  await round();
  const [d] = await stage.decisions('open');
  assert.deepEqual([d.kind, d.card, await feed.cards()], ['permission', null, []]);
  await tap({ cardId: d.id }, { choiceId: 'allow' });
  await round();
  assert.deepEqual([(await stage.read()).permits, (await stage.decisions('open')).length], [undefined, 1]);
  assert.match((await stage.game.state()).feed.stray[0].why, /a card this app does not know/);
});

// ---- When things go wrong

test('after a crash at any point nothing comes twice and nothing is lost', only, async () => {
  const id = await stage.town(), file = kept();
  await stage.say(id, REPORT);
  await feed.change({ mute: 'publish' }); // the card is there, and nobody hears that
  await round();
  assert.equal((await stage.game.state()).feed.state, 'away');
  await feed.change({ mute: null });
  await stage.stop();
  await called('Ada'); // the names here change, the card must not
  stage.open();
  await round();
  assert.equal((await feed.cards()).length, 2);
  assert.deepEqual((await stage.decisions('open')).map((d) => d.card), ['posted', 'posted'], 'the same card again is the one that is there');
  const before = await readFile(file, 'utf8');
  assert.doesNotMatch(before, /remove any/, 'the words of a card are kept only until it is there');

  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await tap(card, { choiceId: '1' });
  await round();
  await stage.stop();
  await writeFile(file, before); // as if the app had died before it noted that it read the answer
  stage.open();
  await round();
  await round();
  assert.equal((await says(id)).length, 1);

  const second = await tap(card, { kind: 'followup', choiceId: '2' });
  await feed.change({ mute: 'handling' });
  await round();
  await feed.change({ mute: null });
  stage.clock += 60_000;
  await round();
  await round();
  assert.deepEqual((await told(second)).map(([phase]) => phase), ['acknowledged', 'succeeded']);
  await stage.answer({ id: card.cardId, text: 'Neither', change: true });
  await stage.stop();
  await rm(file); // all of it is gone: every answer is read again
  stage.open();
  await round();
  await round();
  assert.deepEqual([(await says(id)).length, (await feed.cards()).length], [3, 2]);
  const [d] = await stage.decisions('answered');
  assert.deepEqual([d.answer.text, d.late], ['Neither', []], 'what was taken once is not late now');
});

test('a late answer that is read again stays late', only, async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const before = await readFile(kept(), 'utf8'), [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await stage.answer({ id: (await stage.decisions('open'))[0].id, option: '1' });
  const r = await tap(card, { choiceId: '2' });
  await round();
  await stage.stop();
  await writeFile(kept(), before);
  await feed.change({ records: [] });
  stage.open();
  await round();
  assert.deepEqual([(await stage.decisions('answered'))[0].late.length, (await told(r)).at(-1)[0], (await says(id)).length], [1, 'failed', 1]);
});

test('the player ends the approval: the map goes on, and with a new one both places agree again', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [first, words] = await stage.decisions('open'), there = (await feed.cards()).find((c) => c.cardId === words.id);
  await feed.end();
  await stage.answer({ id: first.id, option: '1' });
  await tap(there, { text: 'Riverbend' });
  await round();
  assert.equal((await stage.game.state()).feed.state, 'ended');
  assert.deepEqual([(await stage.decisions('open')).map((d) => d.id), (await says(id)).length], [[words.id], 1]);
  await feed.renew();
  await round();
  assert.deepEqual([(await stage.game.state()).feed.state, (await stage.decisions('open')).length, (await asking()).includes(first.question)], ['ok', 0, false]);
  assert.deepEqual([(await reported(first.id)).choiceId, (await says(id)).length, (await says(id)).at(-1).includes('Riverbend')], ['1', 2, true]);
});

test('without a connection or a permission the inbox goes on, and the feed catches up', only, async () => {
  const id = await stage.town();
  for (const [broken, state] of [[{ away: true }, 'away'], [{ ended: true }, 'ended'], [{ old: true }, 'old']]) {
    await feed.change(broken);
    await restart();
    await stage.say(id, REPORT.replace('town', state));
    await round();
    assert.deepEqual([(await stage.game.state()).feed.state, await feed.cards()], [state, []]);
    await feed.change({ away: false, ended: false, old: false });
  }
  const open = await stage.decisions('open');
  assert.deepEqual([open.length, open[0].card], [4, 'waiting']);
  await stage.answer({ id: open[0].id, option: '1' });
  await restart();
  await round();
  assert.equal((await feed.cards()).length, 3, 'what was settled meanwhile never leaves this machine');
  assert.deepEqual([(await stage.game.state()).feed.state, (await stage.game.state()).feed.until], ['ok', Date.parse('2027-04-01')]);
});

test('an answer from the feed waits for Paseo, and the feed hears only then that it was passed on', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await stage.paseo((p) => { p.offline = true; });
  const r = await tap(card, { choiceId: '1' });
  await round();
  assert.deepEqual(await told(r), [['acknowledged', undefined]]);
  await restart();
  await stage.paseo((p) => { p.offline = false; });
  await until(async () => (await stage.decisions('answered'))[0]?.answer.delivery === 'delivered');
  await round();
  assert.deepEqual((await told(r)).at(-1), ['succeeded', `Passed on to ${await stage.asker(id)}.`]);
});

test('an answer from the feed that the player takes back here opens the question again, on a new card', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await stage.paseo((p) => { p.offline = true; });
  const r = await tap(card, { choiceId: '1' });
  await round();
  await stage.game.act('message/drop', { id: (await stage.decisions('answered'))[0].answer.messageId });
  await round();
  assert.deepEqual((await told(r)).at(-1), ['failed', 'You took it back in Agent Civ before it had left.']);
  const again = await second(card);
  await stage.paseo((p) => { p.offline = false; });
  await tap(again, { choiceId: '2' });
  await round();
  await stage.game.settled();
  assert.deepEqual(await says(id), ['From my TinyCloud feed: My answer to your question "Should lessons count at once?": "Wait for my yes"']);
});

test('an answer on an older card counts, and the newer card stops asking', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await stage.paseo((p) => { p.offline = true; });
  const first = await tap(card, { choiceId: '1' });
  await round();
  await stage.game.act('message/drop', { id: (await stage.decisions('answered'))[0].answer.messageId });
  await round();
  assert.ok((await second(card)).needsResponse);
  await stage.paseo((p) => { p.offline = false; });
  await tap(card, { kind: 'followup', choiceId: '2', supersedesResponseId: first });
  await round();
  await round();
  assert.deepEqual([await says(id), (await second(card)).needsResponse], [['From my TinyCloud feed: My answer to your question "Should lessons count at once?": "Wait for my yes"'], false]);
});

test('a choice in the feed on a plan whose governor has left is not passed on, and the card says why', async () => {
  const old = await stage.town(), plan = (name, options) => `We do it.\n\n**Your decisions**\n- **Plan for approval: ${name}** It takes an hour.${options}`;
  await stage.say(old, [plan('the gate', ''), typed('And?'), plan('the bridge', '\n  - Now (suggested)\n  - Later')]);
  await round();
  const cards = await feed.cards();
  await stage.paseo((p) => { p.ready = 'I have read it.'; });
  const town = async () => (await stage.game.state()).towns[0];
  await stage.game.act('governor/replace', { townId: (await town()).id, agentId: old, name: 'Olga', model: 'omp/openai-codex/gpt-6.2-sol' });
  await until(async () => { const t = await town(); return !t.handover && t.governor.id !== old; });
  // Submit from the old cards only after the handover, even if an automatic round ran during it.
  const taps = [
    await tap(cards.find((c) => /gate/.test(c.title)), { choiceId: 'approve' }),
    await tap(cards.find((c) => /bridge/.test(c.title)), { choiceId: '1' }),
  ];
  await round();
  for (const r of taps) {
    const [phase, why] = (await told(r)).at(-1);
    assert.equal(phase, 'failed');
    assert.match(why, /written by the departing governor/);
  }
  assert.deepEqual([await says(old), await says((await town()).governor.id)], [[], []]);
});

test('an answer that is refused on its way is not reported as passed on', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await stage.paseo((p) => { p.offline = true; });
  const r = await tap(card, { choiceId: '1' });
  await round();
  await stage.say(id, 'Withdrawn: Should lessons count at once?', 'idle', (p) => { p.offline = false; }); // or the answer could go out before
  await until(async () => (await stage.decisions()).some((d) => d.moot && d.answer.delivery === 'refused'));
  await round();
  const [[, ], [phase, why]] = await told(r);
  assert.deepEqual([phase, await says(id)], ['failed', []]);
  assert.match(why, /^It was not passed on\. /);
});

test('a world that is put back sends no answer again, and asks on a new card', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const back = await backup(), [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await tap(card, { choiceId: '1' });
  await round();
  await stage.stop();
  await back();
  stage.open();
  await round();
  await round();
  assert.equal((await says(id)).length, 1, 'the governor has it already');
  assert.deepEqual((await stage.decisions('open')).map((d) => d.card), ['posted', 'posted']);
  const again = await second(card);
  assert.ok(again.needsResponse, 'and what says posted does ask');
  await tap(again, { choiceId: '2' });
  await round();
  assert.match((await says(id))[1], /"Wait for my yes"$/);
});

test('when nothing is known of what came before, an answer that is there already has to be given again', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const back = await backup(), [card] = (await feed.cards()).filter((c) => c.choices?.length), [other] = (await feed.cards()).filter((c) => !c.choices?.length);
  const r = await tap(card, { choiceId: '1' });
  await tap(other, { kind: 'message', text: 'Something with a lake' });
  await round();
  await stage.stop();
  await back();
  await rm(kept());
  stage.open();
  await round();
  assert.equal((await says(id)).length, 2, 'the answer and the comment, once each');
  assert.deepEqual((await stage.decisions('open')).map((d) => d.card), ['posted', 'posted']);
  assert.deepEqual((await stage.game.state()).feed.stray.map((s) => s.text), ['Something with a lake']);
  assert.ok((await second(card)).needsResponse);
  await tap(other, { text: 'Lantern' });
  await round();
  assert.match((await says(id))[2], /: Lantern$/, 'what comes from then on counts');
  assert.equal((await told(r)).filter(([phase]) => phase !== 'acknowledged').length, 1);

  await stage.stop();
  await rm(kept()); // lost again, and now a second card asks
  stage.open();
  await round();
  assert.deepEqual([(await stage.decisions('open')).map((d) => d.card), (await second(card)).needsResponse, (await feed.cards()).length], [['posted'], true, 3]);
  await stage.answer({ id: card.cardId, option: '1' });
  await round();
  assert.equal((await second(card)).needsResponse, false);
});

test('a card that was withdrawn before all of that was lost does not count as asking', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const back = await backup(), [card] = (await feed.cards()).filter((c) => c.choices?.length);
  await stage.answer({ id: card.cardId, option: '1' });
  await round();
  await stage.stop();
  await back();
  await rm(kept());
  stage.open();
  await round();
  assert.deepEqual([(await stage.decisions('open')).map((d) => d.card), (await second(card)).needsResponse], [['posted', 'posted'], true]);
});

test('only cards of this world are withdrawn', async () => {
  const id = await stage.town(), before = await backup();
  await stage.say(id, REPORT);
  await round();
  const [card] = await feed.cards(), quiet = () => stage.paseo((p, date) => { // the governor has said nothing of the kind
    p.logs[id] = p.logs[id].filter((i) => i.type !== 'assistant_message');
    Object.assign(p.agents.find((a) => a.id === id), { updatedAt: date });
  });
  await stage.stop();
  await before(); // an older world is put back. It does not know the questions, but the mirror knows that it asked them
  await quiet();
  const cards = await readFile(kept(), 'utf8');
  await rm(kept());
  stage.open();
  await round();
  assert.equal((await asking()).length, 2, 'whose cards these are, nobody can tell now');
  await stage.stop();
  await writeFile(kept(), cards);
  stage.open();
  await tap(card, { text: 'Lantern' });
  await round();
  assert.deepEqual([await asking(), await says(id)], [[], []]);
  assert.deepEqual((await stage.game.state()).feed.stray.map((s) => s.text), ['Lantern']);
});

test('a card that is too large is shortened, and one that the feed refuses does not hold up the others', only, async () => {
  const id = await stage.town(), long = 'word '.repeat(600_000);
  await stage.say(id, `**Your decisions**\n- **First?** ${long}\n- **Second?** Why.`);
  await round();
  const [first] = await feed.cards();
  assert.deepEqual((await asking()).sort(), ['First?', 'Second?']);
  assert.match(first.payload.brief.markdown, /The whole text is in Agent Civ\.$/);
  assert.ok(first.payload.brief.markdown.length < 200_000);
  await feed.change({ limit: 5000 });
  await stage.say(id, [typed('What else?'), `**Your decisions**\n- **Third?** ${long}\n- **Fourth?** Why.`]);
  await round();
  assert.deepEqual((await stage.decisions('open')).map((d) => [d.question, d.card]).sort(), [['First?', 'posted'], ['Fourth?', 'posted'], ['Second?', 'posted'], ['Third?', 'refused']]);
  assert.equal((await stage.game.state()).feed.state, 'ok');
});

/** A mirror on a feed in memory, for what cannot be seen from outside. */
function bench({ all = [], files = {}, agent = 'civ', responses = [], inbox = {}, feed = {} } = {}) {
  const log = [], none = async () => [];
  const mirror = openMirror({
    agent, now: () => 0, log() {}, everyMs: 3_600_000, store: { load: (name) => files[name] && JSON.parse(files[name]), write: (name, text) => { files[name] = text; } },
    feed: {
      canAnswer: async () => true, until: async () => 1, cards: none, withdraw: none, answered: none, publish: async (card) => log.push('post ' + card.cardId),
      responses: async (after) => responses.filter((r) => r.sequence > after), record: async (h) => log.push('tell ' + h.phase), ...feed,
    },
    inbox: { look: none, list: () => all, find: (id) => all.find((d) => d.id === id), from: () => 'Keystone', town: () => 'Keystone', apart: () => false, took: () => false, keep() {}, ...inbox },
  });
  return { mirror, log, files };
}

test('only ordinary questions go to the feed, never an advisor job proposal', async () => {
  const ordinary = { id: 'a'.repeat(20), kind: 'question', question: 'Now?', context: '', options: [], askedAt: 0, state: 'open' };
  const proposal = { ...ordinary, id: 'b'.repeat(20), question: 'Change the job?', job: 'New advisor instructions' };
  const { mirror, log } = bench({ all: [ordinary, proposal] });
  await mirror.go();
  mirror.close();
  assert.deepEqual(log, ['post ' + ordinary.id]);
});

test('the feed hears nothing of an answer that is not on disk here', async () => {
  const d = { id: 'a'.repeat(20), kind: 'question', question: 'Now?', context: '', options: [], askedAt: 0, state: 'open', answer: null };
  let full = true;
  const r = { responseId: 'r1', cardId: d.id, revision: 1, issuanceId: d.id + '-r1', kind: 'message', payloadType: 'feed.drop', sequence: 1 };
  const { mirror, log, files } = bench({ all: [d], responses: [r], inbox: { dismiss() { d.state = 'withdrawn'; }, keep() { if (full) throw Error('disk'); } } });
  await mirror.go();
  assert.deepEqual([log, mirror.view().state, JSON.parse(files['feed-civ.json'] ?? '{"after":0}').after], [[], 'away', 0]);
  full = false;
  await mirror.go();
  mirror.close();
  assert.deepEqual([log, JSON.parse(files['feed-civ.json']).after], [['tell acknowledged'], 1]);
});

test('nothing is posted before the answers were read', async () => {
  const d = { id: 'a'.repeat(20), kind: 'question', question: 'Now?', context: '', options: [], askedAt: 0, state: 'open', answer: null }, responses = [];
  let away = true;
  responses.filter = (test) => { if (away) throw Error('away'); return [...responses].filter(test); };
  const { mirror, log } = bench({ all: [d], responses, inbox: { answer: async () => { d.state = 'answered'; d.answer = { via: 'feed' }; return 'm'; }, fate: () => ({ state: 'delivered', reason: null }) } });
  await mirror.go();
  assert.deepEqual(log, []);
  away = false;
  await mirror.go();
  responses.push({ responseId: 'r1', cardId: d.id, revision: 1, issuanceId: d.id + '-r1', kind: 'answer', text: 'Yes', sequence: 1 });
  await mirror.go();
  mirror.close();
  assert.deepEqual(log, ['post ' + d.id, 'tell acknowledged', 'tell succeeded'], 'and the first answer counts');
});

test('another agent name in feed.json starts afresh', async () => {
  const d = { id: 'a'.repeat(20), kind: 'question', question: 'Now?', context: '', options: [], askedAt: 0, state: 'open', answer: null }, files = {};
  for (const [agent, posts] of [['one', 1], ['one', 0], ['two', 1], ['one', 0]]) {
    const { mirror, log } = bench({ all: [d], files, agent });
    await mirror.go();
    mirror.close();
    assert.equal(log.length, posts, agent);
  }
});

// ---- What leaves this machine

test('a card holds the decision and the name of the town, and nothing else', async (t) => {
  const umask = process.umask(0o022), id = await stage.town();
  t.after(() => process.umask(umask));
  await stage.say(id, REPORT);
  await round();
  const { towns: [town] } = await stage.game.state(), sent = JSON.stringify(await feed.cards());
  for (const secret of [id, town.id, stage.root, 'Core platform', 'Done.']) assert.ok(!sent.includes(secret), secret);
  const d = { kind: 'question', from: 'Keystone', question: 'Now?', context: '', options: [], askedAt: 0 };
  assert.deepEqual(Object.keys(cardOf(d, 'x')).sort(), ['body', 'cardId', 'createdAt', 'issuanceId', 'kind', 'needsResponse', 'payload', 'revision', 'title', 'urgency']);
  assert.deepEqual(Object.keys(cardOf(d, 'x').payload).sort(), ['agent', 'brief', 'priority', 'project', 'render', 'summary']);
  assert.deepEqual((await readdir(join(stage.home, 'outgoing-cards'))), [], 'no file with a card stays behind');
  if (LAB) return;
  assert.doesNotMatch(await readFile(join(stage.bin, 'feed-calls'), 'utf8'), /lessons|town be called/, 'other users can read a command line');
  assert.match(await readFile(join(stage.bin, 'feed-modes'), 'utf8'), /^(600 700 )+$/, 'and what others could read on the way');
});

test('what the CLI prints when it fails stays out of the log', only, async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  await feed.change({ away: true });
  await stage.say(id, ask('Something else?'));
  await round();
  const log = stage.logged.filter((l) => l.startsWith('mirror')).join('\n');
  assert.match(log, /tinycloud feed \w+ failed: NODE_NOT_RESPONDING/);
  assert.doesNotMatch(log, /lessons|card\.md/);
});

test('of a card with pictures and a text to copy, the feed gets neither, nor a path of this machine', () => {
  const context = 'Two ideas.\n![the quay at dawn](/srv/town/pictures/quay.png)\n\n**Details**\n\n![](/srv/town/b.png) as before\n\nCopy: the message to Petra [Open WhatsApp](https://wa.me/)\n```\nHi Petra\n```\n\n```\nnpm test\n```';
  const d = { kind: 'question', from: 'Keystone', question: 'Which one?', context, after: 'See ![it](/srv/town/c.png)', deadline: { at: Date.parse('2027-03-04T09:00Z'), consequence: 'the disk is full' }, options: [{ id: '1', label: 'Dawn', suggested: true, picture: '/srv/town/pictures/dawn.png' }], askedAt: 0 };
  const card = cardOf(d, 'x'), sent = JSON.stringify(card);
  for (const kept of ['/srv/', 'Hi Petra', 'wa.me']) assert.ok(!sent.includes(kept), kept);
  assert.match(card.body, /\(a picture is on the map: the quay at dawn\)[^]*Answer by 2027-03-04 09:00 UTC: the disk is full$/);
  assert.match(card.payload.brief.markdown, /\(a picture is on the map\) as before\n\n\(To copy, on the map: the message to Petra\)\n\n```\nnpm test\n```/);
});

test('what stays on the map: several questions, a key, what is asked where strangers are read, requests for access, reports', async () => {
  const id = await stage.town();
  const key = 'sk-' + 'a1B2'.repeat(8);
  await stage.say(id, `**Report: The quay is ready**
**Why we did this** You asked.
**What we found** It holds.

**Your decisions**
- **How do we open?** Soon.
  Question: Which boats?
    - Fishing boats (suggested)
    - Ferries
  Question: When?
    - At dawn (suggested)
    - After lunch
- **Use this one?** It is ${key}.
  - Yes (suggested)
  - No
- **Which name?** I have no favourite.`);
  await round();
  assert.deepEqual([(await stage.decisions('open')).length, await asking()], [3, ['Which name?']]);
  assert.ok(!JSON.stringify(await feed.cards()).includes(key));
  const [town] = (await stage.game.state()).towns;
  await stage.stop();
  stage.open({ held: { file: '/nowhere', town: town.id } }); // from now on this town reads held-back feedback
  await round();
  assert.deepEqual([(await stage.decisions('open')).length, await asking()], [3, []]);
});

test('the words of an answer given here do not reach the feed', async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const card = (await feed.cards()).find((c) => !c.choices?.length);
  await stage.answer({ id: card.cardId, text: 'Kingfisher' });
  await tap(card, { text: 'Lantern' });
  await round();
  assert.ok(!JSON.stringify([await feed.cards(), await feed.records()]).includes('Kingfisher'));
});

test('the mirror is on for the one world that feed.json names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-settings-')), home = join(dir, 'world'), log = [], say = (...words) => log.push(words.join(' '));
  await mkdir(home);
  await mkdir(join(dir, 'second'));
  const put = (more) => writeFile(join(dir, 'feed.json'), JSON.stringify({ profile: 'feed-agent-civ', agent: 'agent-civ', world: home, ...more }));
  assert.equal(feedSettings(home, say), null);
  await put();
  await symlink(home, join(dir, 'link'));
  for (const same of [home, join(dir, 'link')]) assert.deepEqual(feedSettings(same, say), { profile: 'feed-agent-civ', agent: 'agent-civ', cli: undefined, dir });
  assert.deepEqual(log, []);
  assert.equal(feedSettings(join(dir, 'second'), say), null);
  assert.match(log.pop(), /for another world/);
  for (const bad of [{ profile: '--x' }, { world: undefined }, { cli: 1 }]) {
    await put(bad);
    assert.equal(feedSettings(home, say), null);
    assert.match(log.pop(), /damaged/);
  }
  await rm(dir, { recursive: true });
  await stage.stop();
  stage.open({ feed: null });
  assert.equal((await stage.game.state()).feed, null);
});

test('the inbox does not build a change signature when the mirror is off', async (t) => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await round();
  const [d] = await stage.decisions('open');
  await stage.stop();
  const { join } = Array.prototype, prefix = d.id + 'open';
  let signatures = 0;
  t.after(() => { Array.prototype.join = join; });
  Array.prototype.join = function (...args) {
    if (typeof this[0] === 'string' && this[0].startsWith(prefix)) signatures++;
    return Reflect.apply(join, this, args);
  };
  stage.open({ feed: null });
  const state = await stage.game.state();
  assert.equal(state.feed, null);
  assert.equal(state.decisions.find((o) => o.id === d.id).card, null);
  assert.equal(signatures, 0);
});

test('the server looks for feed.json next to its world', only, async () => {
  const id = await stage.town();
  await stage.say(id, REPORT);
  await stage.stop();
  const { profile, agent } = feed.settings;
  await writeFile(join(stage.root, 'feed.json'), JSON.stringify({ profile, agent, world: stage.home }));
  const app = spawn(process.execPath, [new URL('testing-server.mjs', import.meta.url).pathname], { env: { ...process.env, CIV_HOME: stage.home, HOME: stage.root, PORT: '0' }, stdio: 'ignore' });
  try {
    await until(async () => (await feed.cards()).length === 2);
  } finally {
    app.kill();
    await new Promise((done) => app.once('exit', done));
  }
});
