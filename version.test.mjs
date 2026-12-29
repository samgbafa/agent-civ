// reads: public/version.js
// Which version runs, and when something last happened in a conversation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHandler } from './app.mjs';
import { inlinePaseo, openStage, typed } from './testing.mjs';
import { preview } from './public/hud/said.js';
import { subjectOf, versionOf } from './version.mjs';

inlinePaseo();

test('a version has the words of the last merge and the time its folder moved, and a page can tell its own from the server\'s', async (t) => {
  assert.deepEqual(['Merge main: text while you speak', 'Merge steady: a test: it waits', 'Merge main after repair'].map(subjectOf), ['Text while you speak', 'A test: it waits', 'Main after repair']);
  const dir = await mkdtemp(join(tmpdir(), 'civ-version-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(versionOf(dir), null);
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'First');
  git('checkout', '-q', '-b', 'side');
  git('commit', '-q', '--allow-empty', '-m', 'Work');
  git('checkout', '-q', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Merge side: faster lists', 'side');
  await utimes(join(dir, '.git/HEAD'), 1000, 1000);
  const version = versionOf(dir);
  assert.deepEqual([version.at, version.what], [1_000_000, 'Faster lists']);

  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address(), base = 'http://127.0.0.1:' + port;
  const serve = (version) => { handle = createHandler({ game: { state: async () => ({ towns: [], explored: [] }) }, port, version }); };
  serve(version);
  const page = await fetch(base + '/version.js'), etag = page.headers.get('etag');
  assert.equal(await page.text(), `export default ${JSON.stringify(version)};\n`);
  assert.deepEqual((await (await fetch(base + '/api/state')).json()).version, version);
  assert.equal((await fetch(base + '/version.js', { headers: { 'If-None-Match': etag } })).status, 304);
  serve({ ...version, commit: 'fffffff' });
  assert.equal((await fetch(base + '/version.js', { headers: { 'If-None-Match': etag } })).status, 200, 'after an update, a reload brings the new one');
});

test('below a name stand the last words of the player or the agent, in their own words', async (t) => {
  const stage = await openStage();
  t.after(() => stage.close());
  const id = await stage.town(), line = async () => { stage.clock += 30_000; return preview((await stage.game.state()).towns[0].governor); };
  assert.equal(await line(), '', 'what a governor is told at the start is nobody\'s word');
  await stage.say(id, '**Your decisions**\n- **Which size?** Large costs 9 euros.\n  - Pocket (suggested)\n  - Large');
  await line();
  const [size] = await stage.decisions('open');
  await stage.answer({ id: size.id, option: '2', text: 'But only this once.' });
  assert.equal(await line(), 'You: Large. But only this once.');
  await stage.game.act('order', { messageId: 'abcdefghij0123456789', age: 0, answers: null, townId: (await stage.game.state()).towns[0].id, prompt: 'Maybe we should wait.', care: 'careful' });
  await stage.game.settled();
  await stage.say(id, [], 'running'); // the stand-in for Paseo keeps the old time when an agent at work gets a message
  assert.equal(await line(), 'You: Maybe we should wait.');
  await stage.say(id, [{ type: 'user_message', messageId: 'x1', text: `Agent ${randomUUID()} (Mason) finished` }, { type: 'assistant_message', messageId: 'x2', text: '[System Error] connection lost' }], 'error');
  assert.equal(await line(), 'You: Maybe we should wait.');
});

test('the time of a conversation moves with words and work in the middle of a turn, and with nothing else', async (t) => {
  const stage = await openStage();
  t.after(() => stage.close());
  const id = await stage.town();
  const look = async () => { stage.clock += 30_000; const { governor } = (await stage.game.state()).towns[0]; return governor; };
  await stage.say(id, 'All is in order.');
  const report = await look(), step = { type: 'tool_call', callId: 's-' + randomUUID(), name: 'bash', status: 'completed' };
  assert.equal(report.lastAt, report.reportAt);

  await stage.say(id, typed('How far are you?'), 'running');
  const asked = await look();
  await stage.say(id, 'Half way.', 'running');
  const spoke = await look();
  await stage.say(id, step, 'running');
  const worked = await look();
  assert.ok(report.lastAt < asked.lastAt && asked.lastAt < spoke.lastAt && spoke.lastAt < worked.lastAt);
  assert.deepEqual([worked.status, worked.reportAt, worked.saidAt], ['working', report.reportAt, spoke.lastAt]);

  assert.deepEqual([asked.line, spoke.line, worked.line], [{ you: true, text: 'How far are you?' }, { you: false, text: 'Half way.' }, spoke.line], 'the last words, not the last report nor a step');

  await stage.say(id, []); // Paseo's time moves, and nothing was said or done
  const still = await look();
  assert.notEqual(still.updatedAt, worked.updatedAt);
  assert.deepEqual([still.status, still.lastAt], ['idle', worked.lastAt]);
  await stage.paseo((p, date) => { // it has been unloaded, and its messages have new IDs
    for (const item of p.logs[id]) if (item.messageId) item.messageId = randomUUID();
    p.agents.find((a) => a.id === id).updatedAt = date;
  });
  stage.open();
  assert.equal((await look()).lastAt, worked.lastAt);
});
