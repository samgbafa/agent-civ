// reads: testing-server.mjs
// The app is told to stop while something is under way. It finishes that, begins nothing new, and nothing happens twice.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { afterEach, beforeEach, test } from 'node:test';
import { bestSites, generate } from './public/world.js';
import { inlinePaseo, openStage, until, FIXTURE_REGION } from './testing.mjs';

let stage, hold = null, asked = null;
/** Stops the next call of this command until go(), and tells when it is there. */
function pause(command) {
  let go, there;
  const reached = new Promise((done) => { there = done; });
  hold = { command, wait: new Promise((done) => { go = done; }), there };
  return { reached, go };
}
inlinePaseo((args) => {
  asked?.push(args[0]);
  if (args[0] !== hold?.command) return;
  const { wait, there } = hold;
  hold = null;
  there();
  return wait;
});
beforeEach(async () => { stage = await openStage(); });
afterEach(async () => {
  hold = asked = null;
  await stage.close();
});
/** A port that nobody uses. Tests run side by side, and the number of a process says nothing about ports. */
async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}
const id = (n) => n.toString(16).padStart(32, '0');
const saved = async () => JSON.parse(await readFile(join(stage.home, 'messages.json'), 'utf8')).messages;

test('what is being sent when the app is told to stop still counts, and what waits goes out after the restart', async () => {
  const governor = await stage.town(), [town] = (await stage.game.state()).towns, sending = pause('send');
  await stage.game.act('order', { townId: town.id, prompt: 'Build the bridge', messageId: id(1) });
  await sending.reached;
  await stage.game.act('order', { townId: town.id, prompt: 'Then the mill', messageId: id(2) });
  const gone = stage.game.quit();
  await assert.rejects(stage.game.act('order', { townId: town.id, prompt: 'And a well', messageId: id(3) }), { status: 503, message: /restarting/ });
  sending.go();
  await gone;
  assert.deepEqual((await saved()).map((m) => [m.id, m.state]), [[id(1), 'delivered'], [id(2), 'waiting']]);
  assert.equal((await stage.said(governor)).length, 1);
  stage.open();
  await stage.game.state();
  await stage.game.settled();
  assert.deepEqual((await stage.said(governor)).map((m) => /Build the bridge|Then the mill/.exec(m)[0]), ['Build the bridge', 'Then the mill']);
});

test('a founding that is under way comes to its end', async () => {
  const state = await stage.game.state(), settler = state.units.find((u) => u.type === 'settler');
  const [spot] = bestSites(generate(), state.towns, state.explored, settler), starting = pause('run');
  await stage.game.act('found', { id: settler.id, q: spot.q, r: spot.r, name: 'Newtown', charter: 'Core platform', regions: [FIXTURE_REGION] });
  await starting.reached;
  const gone = stage.game.quit();
  starting.go();
  await gone;
  const world = JSON.parse(await readFile(join(stage.home, 'world.json'), 'utf8')), { agents } = await stage.read();
  assert.equal(agents.length, 1);
  assert.equal([...world.towns, ...world.units.map((u) => u.founding)].find(Boolean).governor.id, agents[0].id, 'the map knows its governor');
  asked = [];
  stage.open();
  await stage.game.state();
  await stage.game.settled();
  assert.ok(!asked.includes('run'), 'nobody is started again');
});

test('giving up a town that is under way comes to its end, and nothing new begins meanwhile', async () => {
  await stage.town();
  const [town] = (await stage.game.state()).towns, leaving = pause('archive');
  const abandoned = stage.game.act('abandon', { townId: town.id });
  await leaving.reached;
  const gone = stage.game.quit();
  leaving.go();
  await Promise.all([abandoned, gone]);
  asked = [];
  await new Promise((done) => setTimeout(done, 100));
  assert.deepEqual(asked, [], 'it does not look at Paseo any more');
  stage.open();
  assert.deepEqual((await stage.game.state()).towns, []);
});

test('the service ends by itself, with the order delivered and its answer given', { timeout: 30_000 }, async (t) => {
  const governor = await stage.town(), [town] = (await stage.game.state()).towns;
  await stage.stop();
  const sending = await stage.late('send');
  // Started the way the service file says, on a port of its own and with this stage for a Paseo.
  const finishes = 'CIV_FINISHES=1', port = await freePort();
  const home = join(stage.root, 'user'), share = join(home, '.local/share/agent-civ');
  await mkdir(join(share, 'projects'), { recursive: true });
  const child = spawn(process.execPath, ['--no-warnings', 'testing-server.mjs'], {
    cwd: import.meta.dirname, stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH: process.env.PATH, HOME: home, CIV_HOME: stage.home, PORT: String(port), [finishes.split('=')[0]]: '1' },
  });
  t.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  const at = `http://127.0.0.1:${port}/api/`, lines = [];
  const news = await fetch(at + 'news'), reading = (async () => { for await (const part of news.body.pipeThrough(new TextDecoderStream())) lines.push(part); })().catch(() => {});
  const sent = await fetch(at + 'order', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}`, 'X-Civ-Map': 'huge' },
    body: JSON.stringify({ townId: town.id, prompt: 'Build the bridge', messageId: id(1) }),
  });
  assert.equal(sent.status, 200, await sent.text());
  await sending.reached();
  assert.equal((await saved())[0].state, 'sending');
  const ended = once(child, 'exit');
  child.kill('SIGTERM');
  await until(() => lines.join('').includes('["leaving"]'), 'open pages hear of it');
  await sending.go();
  const [code] = await ended;
  await reading;
  assert.equal(code, 0);
  assert.equal((await saved())[0].state, 'delivered');
  stage.open();
  await stage.game.state();
  await stage.game.settled();
  assert.equal((await stage.said(governor)).length, 1);
});
