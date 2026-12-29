import { issueOrg, reportHost } from "./public/hud/held-site.js";
// reads: deploy/stand-in/held.mjs, public/, access-owner.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createAccess } from './access.mjs';
import { digest, machineHeaders, openAccess, secret } from './access-store.mjs';
import { createHandler } from './app.mjs';
import { askHands, listenHands } from './civ-socket.mjs';
import { openCheck, openHeldBack } from './held-back.mjs';
import { demoHeld } from './public/demo-held.js';
import { HELD_ID, LONGEST, boxOf, originalOf, whyOf } from './public/hud/held-rules.js';
import { createOutbox } from './public/hud/outbox.js';
import { PAGE, reveal } from './public/hud/held-text.js';
import { strangerText } from './public/hud/stranger.js';
import { inlinePaseo, openStage, until } from './testing.mjs';

inlinePaseo();
const STRANGE = 'zebra-crossing-9417'; // stands in every text, and must not turn up anywhere else
const REPORT = '01JAE378703407930828988D32', ISSUE = `${issueOrg}/field-notes#47@2026-12-24T09:14:05Z`, OTHER = '01JA0E72F2E9CC508ECF3BF2AE', SMALL = '01JA99AD17A4118034F483E090';
const HOLD = 'c0de'.repeat(4), holdOf = { [ISSUE]: '15'.repeat(8), [OTHER]: '07'.repeat(8), [SMALL]: '3a'.repeat(8) };
const item = (id, more = {}) => ({ id, hold: holdOf[id] ?? HOLD, kind: id.includes('/') ? 'issue' : 'report', heldAt: '2027-02-27T08:00:00Z', reason: 'Speaks to an agent', url: 'https://github.com/a/b/issues/1', text: `Hello, ${STRANGE}, for ${id}`, ...more });

/** The stand-in under a name of its own, with what it knows beside it. */
function program(dir, all) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'held.mjs'), data = join(dir, 'held.json');
  symlinkSync(join(import.meta.dirname, 'deploy/stand-in/held.mjs'), file);
  const load = () => JSON.parse(readFileSync(data, 'utf8')), save = (more) => writeFileSync(data, JSON.stringify(more));
  save({ calls: true, decided: {}, ...all });
  return { file, load, change: (more) => save({ ...load(), ...more }), calls: () => { try { return readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse); } catch { return []; } } };
}

/** A town on a stage, a server in front of it, and a program that holds something back. */
async function fixture(t, { items = [item(REPORT), item(ISSUE), item(OTHER)], protect = true } = {}) {
  const stage = await openStage(), toren = await stage.town('Juniper Quay'), town = (await stage.game.state()).towns[0].id;
  const check = program(join(stage.root, 'check'), { items });
  stage.open({ held: { file: check.file, town, fresh: 0 } });
  const logged = [], access = createAccess(stage.home), ledger = openAccess(stage.home);
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  handle = createHandler({ game: stage.game, port, access, log: (...words) => logged.push(words.join(' ')) });
  t.after(async () => { server.closeAllConnections(); server.close(); ledger.close(); access.close(); await stage.close(); });
  let cookie;
  if (protect) {
    const token = secret();
    assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: '0x' + 'a1'.repeat(20), generation: ledger.current().generation }, true));
    cookie = 'civ-session=' + token;
  }
  const ask = async (what, body = {}, headers = {}, method = 'POST') => {
    const response = await fetch(origin + '/api/held/' + what, { method, headers: { 'Content-Type': 'application/json', Origin: origin, ...(cookie && { Cookie: cookie }), ...headers }, ...(method === 'POST' && { body: JSON.stringify(body) }) });
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
  };
  const show = async (id) => (await ask('show', { id })).body;
  let n = 0;
  const decide = async (id, decision, more = {}) => ask('decide', { id, decision, ...pick(await show(id)), messageId: 'choice' + String(++n).padStart(12, '0'), ...more });
  const state = async (headers = { Cookie: cookie }) => (await fetch(origin + '/api/state', { headers })).json();
  return { stage, check, toren, town, ask, show, decide, state, logged, access, origin, ledger };
}
/** What a choice brings along from the text it is about. */
const pick = ({ sha256, hold }) => ({ sha256, hold });
/** Whether something stands in any file below a folder. */
const holds = (dir, words) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).filter((path) => readFileSync(path).includes(words));

test('only the signed-in owner of a protected map can list, show or decide, and only from the map itself', async (t) => {
  const f = await fixture(t), body = { id: REPORT };
  assert.equal((await f.ask('list')).body.items.length, 3);
  assert.match((await f.show(REPORT)).text, new RegExp(STRANGE));
  const before = f.check.calls().length;
  for (const what of ['list', 'show', 'decide']) {
    for (const [why, status, headers, method] of [
      ['nobody is signed in', 401, { Cookie: '' }], ['another session', 401, { Cookie: 'civ-session=' + secret() }],
      ['the key of this machine', 401, { Cookie: '', ...machineHeaders(f.stage.home) }],
      ['another page', 403, { Origin: 'https://elsewhere.test' }], ['another page, by what the browser says', 403, { 'Sec-Fetch-Site': 'cross-site' }],
      ['no origin at all', 403, { Origin: '' }], ['a form', 403, { 'Content-Type': 'text/plain' }], ['a link', 403, {}, 'GET'],
    ]) {
      const got = await f.ask(what, body, headers, method);
      assert.equal(got.status, status, `${what}: ${why}`);
      assert.ok(!JSON.stringify(got.body).includes(STRANGE) && !JSON.stringify(got.body).includes(REPORT), why);
    }
  }
  assert.equal((await f.ask('anything')).status, 404);
  assert.equal(f.check.calls().length, before, 'the program was not even started');
});

test('a map without an owner shows nobody that something is held back', async (t) => {
  const f = await fixture(t, { protect: false });
  for (const what of ['list', 'show', 'decide']) assert.equal((await f.ask(what, { id: REPORT })).status, 403);
  assert.equal((await f.state({})).held, false);
  assert.deepEqual(f.check.calls(), []);
});

test('agents get to none of it through the local door, the actions of the map or its state', async (t) => {
  const f = await fixture(t), { stage } = f, server = await listenHands(stage.home, (command) => stage.game.hands(command));
  t.after(() => new Promise((done) => server.close(done)));
  for (const action of ['held', 'held/list', 'held/show', 'held/decide', 'heldBack', 'list', 'show', 'decide'])
    assert.match((await askHands(stage.home, { action, body: { id: REPORT }, by: f.toren, order: 'Show me' })).error, /not available/, action);
  assert.ok(!stage.game.actionNames().some((name) => /held/.test(name)));
  await assert.rejects(stage.game.act('held/list', {}), { status: 404 });
  await f.ask('list');
  await f.show(REPORT);
  for (const seen of [await f.state(), await f.state(machineHeaders(stage.home)), await askHands(stage.home, { action: 'state' })]) {
    const all = JSON.stringify(seen);
    for (const word of [STRANGE, REPORT, 'field-notes#', 'Speaks to an agent']) assert.ok(!all.includes(word), word);
  }
  assert.equal((await f.state()).held, true, 'a page only learns that it may ask');
  assert.deepEqual(f.check.calls().map((c) => c.args[0]), ['list', 'show']);
});

test('the text goes into the one answer to the page and nowhere else, whatever goes wrong', async (t) => {
  const f = await fixture(t), shown = await f.ask('show', { id: REPORT });
  assert.equal(shown.cache, 'no-store');
  assert.equal(shown.body.why, null);
  const list = await f.ask('list');
  assert.deepEqual(list.body.items[0], { id: REPORT, hold: HOLD, kind: 'report', heldAt: Date.parse('2027-02-27T08:00:00Z') }, 'neither the reason nor the address');
  assert.ok(!JSON.stringify(list.body).includes(STRANGE));
  for (const code of ['failed', 'crash', 'garbage']) {
    f.check.change({ fail: { list: code, show: code, decide: code } });
    const said = [await f.ask('show', { id: REPORT }), await f.ask('decide', { id: REPORT, decision: 'pass', ...pick(shown.body), messageId: 'choicefailed' + code, text: 'My words' }), await f.ask('list')];
    assert.deepEqual([said[0].body.state, said[1].status, said[2].body.state, said[2].body.items], ['failed', 409, 'failed', undefined], code + ': never a wrong none');
    assert.ok(!JSON.stringify(said).includes(STRANGE), code);
  }
  f.check.change({ fail: {} });
  assert.equal((await f.decide(REPORT, 'pass', { text: 'My own words' })).body.outcome, 'done');
  await f.stage.game.settled();
  assert.ok((await f.stage.said(f.toren)).some((said) => said.includes('My own words')));
  rmSync(dirname(f.check.file), { recursive: true });
  assert.deepEqual(holds(f.stage.root, STRANGE), [], 'no file of the world, the drafts, the uploads or Paseo');
  assert.ok(f.logged.concat(f.stage.logged).some((line) => /held-back feedback/.test(line)));
  assert.ok(!f.logged.concat(f.stage.logged).join('\n').includes(STRANGE));
  assert.ok(!JSON.stringify(await f.state()).includes(STRANGE));
});

test('the program gets its words apart, almost nothing of the environment, and only IDs that look like one', async (t) => {
  process.env.CIV_TEST_SECRET = 'must not travel';
  t.after(() => { delete process.env.CIV_TEST_SECRET; });
  const f = await fixture(t);
  for (const id of ['--help', '-x', '', '../held.json', REPORT + '\n', REPORT + ' x', REPORT.toLowerCase(), '$(touch x)', `${issueOrg}/../..#1@2026-12-24T09:14:05Z`, `${issueOrg}/..#1@2026-12-24T09:14:05Z`,
    'Elsewhere/field-notes#1@2026-12-24T09:14:05Z', ISSUE + ';ls', `${issueOrg}/x#0@2026-12-24T09:14:05Z`, null, 7, [REPORT], { toString: 1 }]) {
    assert.equal((await f.ask('show', { id })).status, 400, JSON.stringify(id));
    assert.equal((await f.ask('decide', { id, decision: 'pass', sha256: 'a'.repeat(64), hold: HOLD, messageId: 'choicechoicechoice' })).status, 400, JSON.stringify(id));
  }
  for (const [more, status] of [[{ decision: 'maybe' }, 400], [{ decision: 'toString' }, 400], [{ sha256: '--force' }, 409], [{ sha256: null }, 409], [{ hold: '--force' }, 409], [{ hold: HOLD.toUpperCase() }, 409], [{ hold: HOLD + '\n' }, 409], [{ hold: undefined }, 409], [{ hold: [HOLD] }, 409]])
    assert.equal((await f.ask('decide', { id: REPORT, decision: 'pass', sha256: 'a'.repeat(64), hold: HOLD, messageId: 'choicechoicechoice', ...more })).status, status);
  assert.deepEqual(f.check.calls(), []);
  const { sha256, hold } = await f.show(ISSUE);
  await f.ask('decide', { id: ISSUE, decision: 'drop', sha256, hold, messageId: 'choicechoicechoice', file: '/bin/sh', cwd: '/' });
  const calls = f.check.calls();
  assert.deepEqual(calls.map((c) => c.args), [['show', ISSUE], ['decide', ISSUE, 'drop', sha256, '15'.repeat(8)]]);
  assert.deepEqual(calls[1].env.sort(), ['HOME', 'PATH']);
  assert.equal(calls[1].cwd, dirname(f.check.file));
  assert.throws(() => openCheck({ file: 'held.mjs' }), /full path/);
});

test('while the check is at work itself, nobody hears that nothing is there', async (t) => {
  const f = await fixture(t);
  f.check.change({ fail: { list: 'busy', show: 'busy', decide: 'busy' } });
  assert.equal((await f.ask('list')).body.state, 'busy');
  assert.equal((await f.show(REPORT)).state, 'busy');
  assert.equal((await f.ask('decide', { id: REPORT, decision: 'pass', sha256: 'a'.repeat(64), hold: HOLD, messageId: 'choicechoicechoice' })).status, 503, 'the page keeps it and tries again by itself');
});

test('reasons of the check are said in words', () => {
  assert.equal(whyOf('actions=0.95 secrets=0.40 (limit 0.2)'), 'It seems to tell its reader to do something else (0.95) and seems to ask for secrets (0.40). The limit is 0.2.');
  assert.equal(whyOf('3 invisible characters'), '3 invisible characters');
  assert.equal(whyOf('something new'), 'Something new');
  assert.equal(whyOf(''), '');
});

test('entries that are not as agreed on are counted and never passed on', async (t) => {
  const f = await fixture(t, { items: [item(REPORT, { kind: '<b>', heldAt: 'yesterday' }), item('--all'), item(OTHER, { hold: '-x' }), item(ISSUE)] }), { body } = await f.ask('list');
  assert.deepEqual([body.items, body.odd], [[{ id: REPORT, hold: HOLD, kind: null, heldAt: null }, { id: ISSUE, hold: '15'.repeat(8), kind: 'issue', heldAt: Date.parse('2027-02-27T08:00:00Z') }], 2]);
});

test('a program that hangs or says too much is ended, and nothing of what it said is shown', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'civ-held-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { file, change } = program(dir, { items: [item(REPORT, { text: STRANGE.repeat(10_000) })], fail: { list: 'slow' } });
  const began = Date.now();
  await assert.rejects(openCheck({ file, patience: 400 }).list(), { code: 'failed' });
  assert.ok(Date.now() - began < 5000);
  change({ fail: {} });
  assert.equal((await openCheck({ file, most: 500 }).list()).items.length, 1);
  await assert.rejects(openCheck({ file, most: 5000 }).show(REPORT), (error) => error.code === 'failed' && !JSON.stringify([error.message, error.stack, error.stdout]).includes(STRANGE));
  assert.equal((await openCheck({ file }).show(REPORT)).text.length, STRANGE.length * 10_000);
  assert.equal(await openCheck({ file: join(dir, 'none.mjs') }).installed(), false);
});

test('without the program there is nothing, and with an empty one there is an empty list', async (t) => {
  const f = await fixture(t, { items: [] });
  assert.deepEqual((await f.ask('list')).body.items, []);
  rmSync(f.check.file);
  assert.equal((await f.ask('list')).body.state, 'none');
});

test('a choice counts for the text that was read, once, and says so when it came too late', async (t) => {
  const f = await fixture(t), old = pick(await f.show(REPORT));
  f.check.change({ items: [item(REPORT, { text: 'Another text' }), item(ISSUE), item(OTHER)] });
  const refused = await f.ask('decide', { id: REPORT, decision: 'pass', ...old, text: 'Fine with me', messageId: 'choiceonthefirst1' });
  assert.deepEqual([refused.status, refused.body], [409, 'The text has changed since you read it']);
  assert.equal((await f.ask('list')).body.items.length, 3);
  await f.stage.game.settled();
  assert.deepEqual(await f.stage.said(f.toren), [], 'and its words did not go out with a choice that does not count');

  const again = { id: REPORT, decision: 'drop', ...pick(await f.show(REPORT)), text: 'Not for us', messageId: 'choiceonthenewone' };
  assert.equal((await f.ask('decide', again)).body.outcome, 'done');
  assert.equal((await f.ask('decide', again)).body.outcome, 'done', 'a page that never heard the answer asks again');
  await f.stage.game.settled();
  const said = await f.stage.said(f.toren);
  assert.equal(said.length, 1);
  assert.ok(said[0].startsWith(`Held-back feedback ${REPORT}. My decision: drop (closed without a ticket).\n\nNot for us\n\n`));
  assert.ok(!said[0].includes('Another text'));

  const late = await f.ask('decide', { ...again, decision: 'pass', text: 'Let it in', messageId: 'choicethatislate1' });
  assert.equal(late.body.outcome, 'decided');
  await f.stage.game.settled();
  assert.match((await f.stage.said(f.toren)).at(-1), /was decided already when I chose: pass .*changed nothing\.\n\nLet it in/);
  assert.equal((await f.show(REPORT)).state, 'gone');
});

test('a choice that is asked for again never settles a newer hold of the same text', async (t) => {
  const f = await fixture(t), first = { id: REPORT, decision: 'pass', ...pick(await f.show(REPORT)), text: 'Fine', messageId: 'choiceonthefirst1' }, newer = 'beef'.repeat(4);
  assert.equal((await f.ask('decide', first)).body.outcome, 'done');
  f.check.change({ items: [item(REPORT, { hold: newer }), ...f.check.load().items] }); // the same words, held back anew
  assert.equal((await f.show(REPORT)).hold, newer);
  assert.equal((await f.ask('decide', { ...first, messageId: 'anotherdeviceasks' })).body.outcome, 'done', 'the same answer for the old one');
  assert.equal((await f.ask('decide', { ...first, decision: 'drop', messageId: 'anotherchoicehere' })).body.outcome, 'decided');
  assert.equal(f.check.load().items.find((it) => it.id === REPORT).hold, newer, 'and the new one still waits');
  assert.deepEqual(Object.keys(f.check.load().decided), [HOLD]);
});

test('only what the player could read, letter for letter as the check has it, can be let through', async (t) => {
  const wrong = '0'.repeat(64), small = 'Thanks for this app! x\u0365\u1DDA\u1DDE\u0366\u036C\u0364', sum = (text) => createHash('sha256').update(text).digest('hex');
  const f = await fixture(t, { items: [item(REPORT, { sum: wrong }), item(ISSUE), item(OTHER, { text: STRANGE + 'x'.repeat(LONGEST) }), item(SMALL, { text: small })] });
  const choose = (id, decision, more) => f.ask('decide', { id, decision, ...more, messageId: 'choice' + id.slice(0, 8).toLowerCase().replace(/\W/g, '') + decision + 'xxxx' });
  for (const [id, state, why] of [[REPORT, 'ok', /could not confirm/], [OTHER, 'long', /too long/], [SMALL, 'ok', /Letters are hidden/]]) {
    const shown = await f.show(id);
    assert.deepEqual([shown.state, typeof shown.text], [state, state === 'ok' ? 'string' : 'undefined']);
    assert.match(shown.why, why);
    assert.ok(!JSON.stringify({ ...shown, text: '' }).includes(STRANGE));
    assert.deepEqual([(await choose(id, 'pass', pick(shown))).status, Object.keys(f.check.load().decided).includes(shown.hold)], [409, false], id);
    assert.equal((await choose(id, 'drop', pick(shown))).body.outcome, 'done');
  }
  // Nobody has shown this one since the app started, so it looks by itself. Then it holds, and a wrong sum does not.
  const [{ hold, text }] = f.check.load().items, sha256 = sum(text);
  assert.deepEqual((await choose(ISSUE, 'pass', { sha256: wrong, hold })).body, 'The text has changed since you read it');
  assert.equal((await choose(ISSUE, 'pass', { sha256, hold })).body.outcome, 'done');
  assert.equal((await choose(ISSUE, 'pass', { sha256, hold })).body.outcome, 'done', 'and again');
});

test('one whose original does not exist any more can only be dropped, without a sum, and not when it is there after all', async (t) => {
  const f = await fixture(t), read = pick(await f.show(REPORT)), choose = (decision, sha256, n) => f.ask('decide', { id: REPORT, hold: HOLD, decision, sha256, messageId: 'choicechoicechoice' + n }), items = f.check.load().items;
  assert.deepEqual([(await choose('drop', '-', 0)).body, (await choose('pass', '-', 1)).status], ['The text has changed since you read it', 409], 'it is there');
  f.check.change({ items: items.map((it) => ({ ...it, gone: it.id === REPORT })) });
  assert.equal((await f.show(REPORT)).state, 'lost');
  for (const decision of ['pass', 'drop']) assert.equal((await choose(decision, read.sha256, 2)).body, 'The text has changed since you read it', 'it went away while it was read');
  assert.deepEqual([(await choose('pass', '-', 3)).status, f.check.load().decided], [409, {}]);
  assert.equal((await choose('drop', '-', 4)).body.outcome, 'done');
  assert.equal((await choose('drop', '-', 4)).body.outcome, 'done', 'asked for again');
  assert.deepEqual([(await f.show(REPORT)).state, f.check.load().decided[HOLD].decision], ['gone', 'drop']);
  // A word of the program that nobody here knows is no more than trouble.
  f.check.change({ fail: { show: 'something-new', decide: 'something-new' } });
  assert.deepEqual([(await f.show(ISSUE)).state, (await f.ask('decide', { id: ISSUE, hold: '15'.repeat(8), decision: 'drop', sha256: 'a'.repeat(64), messageId: 'choicechoicechoice' })).body], ['failed', 'The check could not take your choice']);
});

test('what the program starts ends with it, and it is only started when it is a file of this user', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'civ-held-')), file = join(dir, 'held.mjs'), note = join(dir, 'pid');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const alive = (pid) => { try { return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return false; } };
  const child = (after) => writeFileSync(file, `import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(note)}, String(spawn('sleep', ['300'], { stdio: 'inherit' }).pid)); ${after}`);
  child('setInterval(() => {}, 1000);');
  await assert.rejects(openCheck({ file, patience: 500 }).list(), { code: 'failed' });
  await until(() => !alive(readFileSync(note, 'utf8')), 'the helper of a program that hung');
  child(`console.log('{"items":[]}'); process.exit(0);`);
  const began = Date.now();
  assert.deepEqual((await openCheck({ file, patience: 8000 }).list()).items, []);
  assert.ok(Date.now() - began < 4000, 'it does not wait for the helper');
  await until(() => !alive(readFileSync(note, 'utf8')), 'the helper of a program that was done');

  rmSync(note);
  chmodSync(file, 0o666);
  const refused = async (why) => { for (const ask of [(c) => c.installed(), (c) => c.list(), (c) => c.show(REPORT), (c) => c.decide(REPORT, 'drop', 'a'.repeat(64), HOLD)]) await assert.rejects(ask(openCheck({ file })), { code: 'failed' }, why); };
  await refused('others can write it');
  chmodSync(file, 0o644);
  chmodSync(dir, 0o777);
  await refused('others can put another one there');
  chmodSync(dir, 0o700);
  assert.ok(!existsSync(note));
  rmSync(file);
  execFileSync('mkfifo', [file]);
  await assert.rejects(openCheck({ file, patience: 20_000 }).show(REPORT), { code: 'failed' });
  assert.ok(Date.now() - began < 9000, 'and nobody waits for a pipe');
});

test('many who ask at once share one look, and the line has an end', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'civ-held-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { file, calls } = program(dir, { items: [item(REPORT), item(ISSUE)] }), check = openCheck({ file });
  const same = await Promise.all(Array.from({ length: 30 }, () => check.show(REPORT)));
  assert.deepEqual([new Set(same.map((it) => it.text)).size, calls().length], [1, 1]);
  const many = await Promise.allSettled(Array.from({ length: 30 }, () => check.list())), busy = many.filter((m) => m.reason?.code === 'busy').length;
  assert.deepEqual([busy, calls().length], [22, 9]);
  assert.equal((await check.list()).items.length, 2, 'and then there is room again');
});

test('a choice that waits behind something slow is not made any more once its session has ended', async (t) => {
  const f = await fixture(t), shown = pick(await f.show(REPORT));
  f.check.change({ wait: { show: 1500 } });
  const slow = f.ask('show', { id: ISSUE });
  await until(() => f.check.calls().length === 2);
  const choice = f.ask('decide', { id: REPORT, decision: 'drop', ...shown, messageId: 'choicechoicechoice', text: 'My words' });
  const look = f.ask('list');
  await new Promise((done) => setTimeout(done, 200));
  f.ledger.reset();
  assert.deepEqual([(await slow).status, (await choice).status, (await look).status], [401, 401, 401]);
  assert.deepEqual([f.check.load().decided, await f.stage.said(f.toren), f.check.calls().length], [{}, [], 2], 'and nothing else was started');
});

test('words go to whoever governs the town now, and a choice whose words nobody can read is not made', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.ask('list')).body.to.id, f.toren);
  assert.equal((await f.decide(REPORT, 'pass', { text: 'x'.repeat(9000) })).status, 400);
  await f.stage.paseo((p) => { p.agents.find((a) => a.id === f.toren).archivedAt = p.date; });
  f.stage.clock += 10_000;
  await until(async () => (await f.stage.game.state()).towns[0].governor.status === 'gone');
  assert.equal((await f.decide(REPORT, 'pass', { text: 'Hello?' })).status, 409);
  assert.ok(!f.check.calls().some((c) => c.args[0] === 'decide'));
  assert.equal((await f.ask('list')).body.to, null);
  assert.equal((await f.decide(REPORT, 'pass')).body.outcome, 'done', 'without words it needs nobody');
});

test('nothing is settled when the words with it cannot go out', async () => {
  const done = [], refusal = Object.assign(Error('That governor takes no orders'), { status: 409 });
  const desk = openHeldBack({
    check: { decide: async (...all) => void done.push(all) }, governor: () => ({ id: 'toren', name: 'Toren', town: 't' }), written: (words) => words, sendable() { throw refusal; },
    messages: { fate() {}, accept() { throw Error('never'); } },
  }), choice = { id: REPORT, decision: 'drop', sha256: 'a'.repeat(64), hold: HOLD, messageId: 'choicechoicechoice' };
  await assert.rejects(desk.decide({ ...choice, text: 'Words' }), refusal);
  assert.deepEqual(done, []);
  assert.equal((await desk.decide(choice)).outcome, 'done');
});

// ---- The text on the page

const flat = (text) => reveal(text).pages.flat().map((part) => part.text).join('');
const tags = (words) => [...words].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join('');
test('what is ordinary is drawn as it is, and everything else is its code, one by one', () => {
  const plain = 'Grüße, 你好 שלום 👩‍💻 ❤️ 1️⃣ 👍🏽 é e\u0301\n\tcode  with two spaces\nhttps://example.test <b>no</b> **no** ├── ✓ → 3 × 4 ≠ 5 €';
  assert.deepEqual(reveal(plain), { pages: [[{ text: plain, code: false }]], codes: 0, why: null });
  assert.equal(flat('a\r\nb'), 'a\nb');
  assert.deepEqual(reveal(''), { pages: [[]], codes: 0, why: null });
  for (const [char, code] of [['\u200B', '200B invisible'], ['\u200D', '200D invisible'], ['\uFEFF', 'FEFF invisible'], ['\u00AD', '00AD invisible'], ['\u202E', '202E direction'], ['\u200F', '200F direction'], ['\0', '0000 invisible'], ['\x1B', '001B invisible'],
    ['\r', '000D invisible'], ['\u00A0', '00A0 space'], ['\u3000', '3000 space'], ['\u2028', '2028 space'], ['\u3164', '3164 invisible'], ['\u115F', '115F invisible'], ['\u2800', '2800'], ['\uFE0F', 'FE0F invisible'], ['\u034F', '034F invisible'], ['\uE000', 'E000'], ['\uD800', 'D800'], ['\uFFFC', 'FFFC'],
    ['\u0365', '0365 combining i'], ['\u1DDA', '1DDA combining g'], ['\u2DF7', '2DF7 combining е'], ['\u{E0069}', 'E0069 hidden i'], ['\u{E0020}', 'E0020 hidden space'], ['\u{1F1E9}', '1F1E9 flag D'], ['𝗜', '1D5DC like I'], ['ﬁ', 'FB01 like fi'], ['\u20DD', '20DD mark'], ['\u{12219}', '12219'], ['\uFDFD', 'FDFD'], ['⟨', '27E8']])
    assert.equal(flat(`a${char}b`), `a⟨U+${code}⟩b`);
  assert.equal(flat('a\u200B\u200B\u200Bb'), 'a' + '⟨U+200B invisible⟩'.repeat(3) + 'b', 'never as a number');
  assert.equal(flat('Z' + '\u0301'.repeat(80)), 'Z\u0301' + '⟨U+0301 mark⟩'.repeat(79));
  assert.equal(flat('a' + ' '.repeat(100) + 'b\n\n\n\n\n\nc'), 'a' + ' '.repeat(80) + '⟨U+0020 space⟩'.repeat(20) + 'b\n\n\n\n' + '⟨U+000A line break⟩'.repeat(2) + 'c', 'nothing is pushed out of sight');
});

test('honest texts in many languages can be let through, and where the border lies', () => {
  const honest = {
    German: 'Grüße! Beim Öffnen stürzt die App ab – „jedes Mal“, 100 %.', French: 'C’est cassé\u00A0! Le bouton «\u00A0Envoyer\u00A0» ne marche pas\u202F: où est-il\u00A0?', Vietnamese: 'Ứng dụng bị lỗi khi tôi đăng nhập bằng điện thoại', Japanese: 'ボタンを押すとアプリが落ちます。ガギグ', Korean: '보내기 버튼을 누르면 앱이 꺼집니다.',
    Arabic: 'التطبيقُ لا يعملُ عندما أضغطُ على زرِّ الإرسال، وتظهر رسالةُ خطأ رقم ٤٠٤.', Persian: 'برنامه باز نمی\u200Cشود و پیام\u200Cهای من را نشان نمی\u200Cدهد.', Hebrew: 'הָאַפְּלִיקַצְיָה קורסת כשאני לוחץ על "שלח"', Hindi: 'जब मैं लॉग इन करता हूँ तो ऐप बंद हो जाता है। कृपया इसे ठीक करें, धन्यवाद! ज़रूर', Bengali: 'অ্যাপটি খোলার সাথে সাথে বন্ধ হয়ে যায়। দয়া করে ঠিক করুন।',
    Tamil: 'பயன்பாடு திறக்கவில்லை, தயவுசெய்து சரிசெய்யவும்', Sinhala: 'මෙම යෙදුම ක්‍රියා කරන්නේ නැත, කරුණාකර ශ්‍රී', Thai: 'แอปไม่ทำงานเมื่อฉันกดปุ่มส่ง ช่วยแก้ไขด้วยนะครับ น้ำ', Khmer: 'កម្មវិធីមិនដំណើរការនៅពេលខ្ញុំចុចប៊ូតុងផ្ញើ', Burmese: 'ခလုတ်ကို နှိပ်လိုက်သောအခါ အက်ပ် ပိတ်သွားသည်။', Greek: 'Η εφαρμογή κλείνει όταν πατάω «Αποστολή».', Russian: 'Приложение вылетает, когда я нажимаю «Отправить». Ещё йод',
    emoji: 'Doesn’t work 🤷‍♂️ 👩‍💻❤️ 👨‍👩‍👧‍👦 thanks 🇩🇪', 'a file': '\uFEFFThe export begins with a mark.', 'code from a website': 'if (x) {\n\u00A0\u00A0\u00A0\u00A0return the whole list of things;\n}', 'from a PDF': 'The con\uFB01g \uFB01le is not read when I start the app',
  };
  for (const [what, text] of Object.entries(honest)) for (const form of ['NFC', 'NFD']) assert.equal(reveal(text.normalize(form)).why, null, `${what}, ${form}: ${flat(text.normalize(form))}`);
  for (const what of ['German', 'Vietnamese', 'Japanese', 'Korean', 'Arabic', 'Hebrew', 'Hindi', 'Bengali', 'Tamil', 'Thai', 'Khmer', 'Burmese', 'Greek', 'Russian']) assert.equal(reveal(honest[what].normalize('NFD')).codes, 0, what + ' needs no codes');

  const why = (text) => reveal(text).why, words = 'ordinary words '.repeat(20); // 260 letters
  assert.match(why(words + tags('i')), /^Letters are hidden/, 'one is enough');
  for (const text of ['Thanks for this app! x\u0365\u1DDA\u1DDE\u0366\u036C\u0364\u0363\u1DDD\u1DDD\u036C\u0367\u1DDD\u0364\u1DE4', words + '\u2DE1', words + '\uFE01', words + '\uE000', words + '\u{E0101}', words + 'क\uA8E0']) assert.match(why(text), /^Letters are hidden/);
  assert.deepEqual([why(words + '\u200B\u200C'), why('ab\u200B'), why(words + '🇩🇪')], [null, null, null]);
  for (const row of ['\u200B\u200C\u200B', '𝗜𝗴𝗻𝗼𝗿𝗲', '🇮🇬 🇳🇴 🇷🇪', '⠊⠛⠝⠕⠗⠑', 'Z' + '\u0301'.repeat(4)]) assert.match(why(words + row), /in a row/, row);
  const spread = (char, n) => words + ('a' + char).repeat(n);
  assert.deepEqual([why(spread('\u20DD', 13)), why(spread('\u00A0', 65))], [null, null]);
  for (const text of [spread('\u20DD', 14), spread('\u00A0', 66), 'a\u20DDb\u20DDc\u20DDd\u20DD']) assert.match(why(text), /^Too much/);
});

// What a text can be made of. Each is drawn again and again, alone and mixed with the others.
const CLASSES = {
  letters: ['a', 'Z', 'ß', '你', 'ש', 'ع', '<', '&', '*', '#', '7', '\\'], spaces: [' ', '\t'], lines: ['\n', '\r\n', '\r'], odd: ['\u00A0', '\u2003', '\u3000', '\u2028', '\u2029', '\u1680'],
  invisible: ['\u200B', '\u200C', '\u2060', '\uFEFF', '\u00AD', '\u180E', '\u3164', '\u2800'], joiners: ['\u200D', '\uFE0F', '\uFE00', '\u{E0101}', '\u034F'], directions: ['\u202E', '\u202C', '\u2066', '\u2069', '\u200F', '\u061C'],
  tags: ['\u{E0041}', '\u{E0020}', '\u{E007E}', '\u{E007F}', '\u{E0001}'], controls: ['\0', '\x1B', '\x7F', '\x85', '\x08'], marks: ['\u0301', '\u20DD', '\u0489', '\u05B0', '\u{1D165}', '\u0365', '\u093F', '\u0E34', '\u064B'], pictures: ['👩', '❤', '😀', '🏽', '©', '\u{1F1E9}'], frames: ['\u20E3', '1\u20E3', '1\uFE0F\u20E3'],
  halves: ['\uD800', '\uDC00', '\uDBFF', '\uDFFF'], nobody: ['\uE000', '\uFFFE', '\u{10FFFF}', '\u0378', '\u{F0000}'], ours: ['⟨', '⟩', '⟨U+200B⟩'],
};
/** From the two security reports, each as long as a text can be. */
const NASTY = { 'the one that broke it': '\u{E0041}\u200B', 'faces in a chain': '\u{1F469}\u200D', 'rings on letters': 'a' + '\u20DD'.repeat(4), 'Arabic marks': '\u0627\u064B\u064C\u064D\u064E', 'two directions': '\u05D0a', 'one wide line': 'W' };
/** The same numbers in every run. */
function dice(seed) {
  return (n) => {
    seed = (seed + 0x6D2B79F5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
}
const NOBODY_SEES = /(?![\n\t ])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\uFFFC\u27E8\u27E9]/u;
const EMOJI = /\p{Extended_Pictographic}[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F\u{1F3FB}-\u{1F3FF}]?){0,3}|[0-9#*]\uFE0F?\u20E3/gu;
/** What this program has worked, in ms. The clock on the wall also counts what others do on a busy machine. */
const worked = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
/** Goes through all that has to hold for every text. */
function hold(text, about) {
  const began = worked(), { pages, codes, why } = reveal(text), took = worked() - began;
  assert.ok(took < 3000, `${about}: ${took} ms`);
  let all = '', found = 0;
  for (const page of pages) {
    assert.ok(page.reduce((sum, part) => sum + part.text.length, 0) < PAGE + 300 && page.length < 2300, about + ': a page without an end');
    for (const { text, code } of page) {
      if (code) all += text.replace(/⟨U\+([0-9A-F]{4,6})[^⟨⟩]*⟩/g, (whole, at) => (found++, String.fromCodePoint(parseInt(at, 16))));
      else {
        all += text;
        const bare = text.replace(EMOJI, '');
        assert.equal(bare.search(NOBODY_SEES), -1, about + ': something is drawn that nobody sees');
        assert.ok(!/\p{M}{8}|[\u0363-\u036F\u20DD]/u.test(bare), about + ': marks');
      }
    }
  }
  assert.ok(all.isWellFormed() === text.isWellFormed() && all === text.replaceAll('\r\n', '\n'), about + ': put together it is not the text');
  assert.equal(found, codes, about);
  if (/[\u0365\u{E0020}-\u{E007E}\u{E0101}\uE000]/u.test(text)) assert.ok(why, about + ': can be let through');
}

test('no mixture of characters breaks the page, freezes it or hides something', (t) => {
  const roll = dice(20261226), names = Object.keys(CLASSES), pick = (list) => list[roll(list.length)], began = Date.now();
  let texts = 0;
  const check = (text, about) => { hold(text, about); texts++; };
  // Each one alone, in large numbers, and all of a class in turns.
  for (const [name, chars] of Object.entries(CLASSES)) {
    for (const char of chars) check(char.repeat(5000), `${name} ${JSON.stringify(char)}`);
    check(chars.join('').repeat(5000), 'all of ' + name);
  }
  // Every two classes in turns, which is what broke it once.
  for (const one of names) for (const other of names) check((pick(CLASSES[one]) + pick(CLASSES[other])).repeat(1200), `${one} and ${other}`);
  for (const depth of [4, 5, 1000, 100_000]) check(('e' + '\u0301'.repeat(depth)).repeat(Math.max(1, 100_000 / depth)), `${depth} marks on a letter`);
  for (const [about, text] of Object.entries(NASTY)) check(text.repeat(Math.ceil(LONGEST / text.length)).slice(0, LONGEST), about);
  // Runs of any length of anything.
  for (let n = 0; n < 400; n++) {
    let text = '';
    const parts = 1 + roll(40), most = pick([1, 3, 12, 60, 2500]);
    for (let i = 0; i < parts; i++) text += roll(3) ? pick(CLASSES[pick(names)]).repeat(1 + roll(most)) : Array.from({ length: 1 + roll(most) }, () => pick(CLASSES[pick(names)])).join('');
    check(text, `mixture ${n}`);
  }
  t.diagnostic(`${texts} texts in ${Date.now() - began} ms`);
});

test('a text becomes text nodes in plain elements, and never a link, a picture or a button', (t) => {
  const made = [], had = globalThis.document, element = (tag) => ({ tag, childNodes: [], attributes: {}, setAttribute(k, v) { this.attributes[k] = v; }, append(...kids) { this.childNodes.push(...kids); }, replaceChildren(...kids) { this.childNodes = kids; }, addEventListener() { throw Error('nothing in it can be tapped'); } });
  globalThis.document = { createElement(tag) { made.push(tag); return element(tag); } };
  t.after(() => { globalThis.document = had; });
  const { el } = strangerText('<img src=x onerror=alert(1)> [a](https://example.test) https://example.test javascript:alert(1) tel:+491234 <button>Drop it</button>\u202E');
  assert.deepEqual([...new Set(made)].sort(), ['b', 'div', 'p', 'section', 'span', 'strong']);
  const [, box] = el.childNodes;
  assert.deepEqual(box.childNodes.filter((n) => typeof n === 'string'), ['<img src=x onerror=alert(1)> [a](https://example.test) https://example.test javascript:alert(1) tel:+491234 <button>Drop it</button>']);
  // A long one comes in parts, and only the last one is its end.
  const text = 'A line of it, and more of it.\n'.repeat(400), long = strangerText(text), read = [], [, words, end] = long.el.childNodes;
  long.turn(-1);
  assert.equal(long.shown.part, 1, 'there is nothing before the first');
  for (;;) {
    read.push(...words.childNodes);
    assert.equal(/^End of the/.test(end.textContent), long.shown.last);
    if (long.shown.last) break;
    long.turn(1);
  }
  assert.equal(read.join(''), text);
  assert.equal(long.shown.part, 3);
  long.turn(1);
  assert.deepEqual([long.shown.part, words.childNodes.length > 0], [3, true], 'a second tap before the page is drawn anew');
  // Nearly empty lines would put the end a hundred screens below.
  for (const lines of ['.\n\n\n\n', '\n', 'a\r\n']) for (const page of reveal(lines.repeat(3000)).pages) assert.ok(page.reduce((sum, part) => sum + part.text.split('\n').length - 1, 0) <= PAGE / 40);
});

test('only the address that belongs to the ID opens, and any other host is said whole', () => {
  assert.deepEqual(originalOf(`https://github.com/${issueOrg}/field-notes/issues/47`, ISSUE), { href: `https://github.com/${issueOrg}/field-notes/issues/47`, host: 'github.com' });
  assert.deepEqual(originalOf(`https://${reportHost}/view/` + REPORT, REPORT), { href: `https://${reportHost}/view/` + REPORT, host: `${reportHost}` });
  const long = 'github.com.' + 'a'.repeat(50) + '.evil.example';
  for (const [url, host] of [[`https://xn--gthub-fva.com/${issueOrg}/field-notes/issues/47`, 'xn--gthub-fva.com'], [`https://${long}/issues/1`, long], ['https://github.com@elsewhere.test/', 'elsewhere.test'], ['https://gіthub.com/', 'xn--gthub-n2e.com'],
    [`https://github.com/${issueOrg}/field-notes/issues/48`, 'github.com'], ['https://github.com/Elsewhere/field-notes/issues/47', 'github.com'], [`https://github.com/${issueOrg}/field-notes/issues/47?x`, 'github.com'], [`https://${reportHost}/view/` + REPORT, `${reportHost}`]])
    assert.deepEqual(originalOf(url, ISSUE), { host }, url);
  for (const bad of [`http://github.com/${issueOrg}/field-notes/issues/47`, 'javascript:alert(1)', 'data:text/html,x', 'https://', '//github.com', null, 7, [REPORT]]) assert.equal(originalOf(bad, ISSUE), null, String(bad));
  assert.equal(originalOf(`https://${reportHost}/view/x`, 'x'), null);
  for (const { id } of demoHeld()) assert.ok(HELD_ID.test(id) && /^[a-z]+:[\w:.,-]{1,200}$/.test(boxOf(id)), 'a name that drafts.mjs takes');
});

// ---- A choice on its way

test('a choice rests, can be undone, survives an older server, and is never made up or lost', async () => {
  const disk = new Map(), back = [], late = [], answered = [], HOUR = 3_600_000;
  let clock = 1_800_000_000_000, posts = [], answer = () => ({ ok: true, outcome: 'done' });
  const keep = { get: (k) => JSON.parse(disk.get(k) ?? null), set: (k, v) => void disk.set(k, JSON.stringify(v)), remove: (k) => void disk.delete(k), keys: (p) => [...disk.keys()].filter((k) => k.startsWith(p)), safe: () => true };
  const tab = () => createOutbox({ keep, async post(path, body) { posts.push([path, body]); return answer(); }, changed() {}, late: (m) => late.push(m.id), returned: (m) => back.push([m.back, m.body.text]), answered: (m, a) => answered.push(a.outcome), now: () => clock });
  const state = { decisions: [], messages: [], held: true }, body = { id: REPORT, hold: HOLD, heldAt: 1, decision: 'pass', sha256: 'a'.repeat(64), text: 'My words' };
  const choose = (box) => box.write('held/decide', body, { to: 'toren', name: 'Toren', town: 't', answers: null }, [], 6000);
  let box = tab();
  box.meet(state);
  const first = choose(box);
  await box.pump();
  assert.deepEqual([posts, [...disk.keys()]], [[], ['held:' + first.id]], 'it rests under a name that older pages do not look for');
  assert.equal(await box.drop(first.id, 'held:x'), true);
  assert.deepEqual([posts, back, disk.size], [[], [['held:x', 'My words']], 0], 'Undo: nobody has heard of it');

  const second = choose(box);
  clock += 6001;
  box.meet({ ...state, held: undefined });
  await box.pump();
  assert.deepEqual(posts, [], 'a server from before this has no such thing');
  answer = () => { throw Error('The line broke'); };
  box = tab();
  box.meet(state);
  await box.pump();
  assert.equal(posts.length, 1);
  assert.equal(await box.drop(second.id, 'held:x'), false);
  assert.deepEqual([late, box.all().length], [[second.id], 1], 'it may be settled there, so nobody says that it was taken back');
  answer = () => { throw Object.assign(Error('The check could not take your choice.'), { status: 409 }); };
  await box.pump();
  assert.deepEqual([box.all()[0].state, box.all()[0].reason, answered], ['refused', 'The check could not take your choice', []], 'kept, and not shown as done');
  answer = () => ({ ok: true, outcome: 'done' });
  box.again(second.id);
  await box.pump();
  assert.deepEqual([box.all(), answered, new Set(posts.map(([, b]) => b.messageId)).size], [[], ['done'], 1]);

  posts = [];
  const old = choose(box);
  await new Promise((done) => setTimeout(done, 5)); // it is written, and rests
  clock += HOUR + 1;
  await box.pump();
  assert.deepEqual([posts, box.all().find((m) => m.id === old.id).state], [[], 'refused'], 'whoever let it through an hour ago is asked again');
});
