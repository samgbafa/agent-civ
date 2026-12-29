// reads: nothing
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHandler } from './app.mjs';
import { MAX_AUDIO, createVoice, threads } from './voice.mjs';

// Stands in for tstt: checks the WAV it is given and says how loud and long it was.
const FAKE = `#!/usr/bin/env node
const wav = require('node:fs').readFileSync(process.argv.at(-1));
if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.readUInt32LE(40) !== wav.length - 44 || wav.readUInt32LE(24) !== 16000) process.exit(1);
const samples = Array.from({ length: (wav.length - 44) / 2 }, (_, i) => wav.readInt16LE(44 + i * 2));
if (samples.includes(666)) process.exit(1);
if (samples.includes(777)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
if (samples.includes(888)) return console.log('Um, check the north gate, uh.');
if (samples.includes(999)) return console.log('Um, uh, erm.');
console.log(JSON.stringify({ count: samples.length, first: samples[0], silent: samples.every((s) => !s), peak: Math.max(...samples.map(Math.abs)) }));
`;
const pcm = (...samples) => Buffer.from(Int16Array.from(samples).buffer);

async function engine(t) {
  const dir = await mkdtemp(join(tmpdir(), 'voice-test-'));
  t.after(() => rm(dir, { recursive: true }));
  await mkdir(join(dir, 'bin'));
  await writeFile(join(dir, 'bin/tstt'), FAKE);
  await chmod(join(dir, 'bin/tstt'), 0o755);
  const work = join(dir, 'recordings');
  await mkdir(work);
  return Object.assign(createVoice({ dir, work, log() {} }), { work });
}

test('a recording reaches the engine as a 16 kHz WAV, and perfect silence as faint noise', async (t) => {
  const transcribe = await engine(t);
  const spoken = JSON.parse(await transcribe(pcm(1200, -3000, 5, 7)));
  assert.deepEqual(spoken, { count: 4, first: 1200, silent: false, peak: 3000 });
  const muted = JSON.parse(await transcribe(Buffer.alloc(8000)));
  assert.equal(muted.silent, false);
  assert.equal(muted.peak, 1);
});

test('failures are explained, and what the engine reads is only in the folder of the recordings, for as long as it reads', async (t) => {
  const transcribe = await engine(t), { work } = transcribe, reading = transcribe(pcm(777), 'one');
  while (!(await readdir(work)).length) await sleep(2);
  assert.deepEqual(await readdir(work), ['one.wav']);
  await reading;
  await assert.rejects(transcribe(pcm(666)), { status: 502 });
  await assert.rejects(transcribe(Buffer.alloc(0)), { status: 400 });
  await assert.rejects(createVoice({ dir: '/nowhere', work })(pcm(1)), { status: 503 });
  assert.deepEqual(await readdir(work), []);
});

test('both a full reading and a live glance leave out fillers, including a reading with no other words', async (t) => {
  const full = await engine(t);
  const brief = createVoice({ dir: join(full.work, '..'), work: full.work, brief: true });
  for (const transcribe of [full, brief]) {
    assert.equal(await transcribe(pcm(888)), 'Check the north gate.');
    assert.equal(await transcribe(pcm(999)), '');
  }
});

test('the engine takes the cores that are free, and two when none is', () => {
  assert.deepEqual([[64, 20], [64, 50.5], [64, 58.2], [64, 63], [64, 190], [2, 0.3], [1, 0]].map(([cores, busy]) => threads(8, cores, busy)), [8, 8, 5, 2, 2, 2, 2]);
});

test('a look that has to give way ends at once, also one that has not begun, and the next one goes on', async (t) => {
  const transcribe = await engine(t), from = performance.now(), stop = new AbortController();
  const both = Promise.allSettled([transcribe(pcm(777), 'one', stop.signal), transcribe(pcm(777), 'two', stop.signal)]);
  while (!(await readdir(transcribe.work)).length) await sleep(2);
  stop.abort();
  assert.deepEqual((await both).map((r) => r.reason?.name), ['AbortError', 'AbortError']);
  assert.ok(performance.now() - from < 900, 'the engine would have taken a second');
  assert.deepEqual(await readdir(transcribe.work), []);
  assert.equal(JSON.parse(await transcribe(pcm(1, 2))).count, 2);
});

test('what was being written goes to the other address of this server once, and only for whoever is signed in', async (t) => {
  let open = true;
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address(), at = `http://127.0.0.1:${port}`;
  const handle = createHandler({
    game: {}, port, log() {},
    access: { gate: async ({ json }) => open || (await json(401, 'Sign in'), false) },
  });
  const give = (what, more) => fetch(at + '/api/carry', { method: 'POST', headers: { origin: at, 'content-type': 'application/json', 'x-civ-map': 'huge', ...more }, body: JSON.stringify(what) });
  const what = { name: 'order:town-1', draft: { text: 'ü'.repeat(48_000) } };
  const { id } = await (await give(what)).json();
  open = false;
  assert.equal((await give(what)).status, 401);
  assert.equal((await fetch(at + '/api/carry?id=' + id)).status, 401);
  open = true;
  assert.deepEqual(await (await fetch(at + '/api/carry?id=' + id)).json(), what, 'nobody took it without signing in');
  assert.equal((await fetch(at + '/api/carry?id=' + id)).status, 404);
  assert.equal((await give(what, { origin: 'https://evil.example' })).status, 403);
  const ids = [];
  for (let i = 0; i < 25; i++) ids.push((await (await give({ i })).json()).id);
  assert.equal((await fetch(at + '/api/carry?id=' + ids[0])).status, 404, 'only the last few are kept');
  assert.deepEqual(await (await fetch(at + '/api/carry?id=' + ids[24])).json(), { i: 24 });
});

test('through tailscale serve only the owner gets in, and only from the secure page', async (t) => {
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address();
  const secure = 'map.example.test:18472';
  const handle = createHandler({
    game: { state: async () => ({ turn: 1 }) }, port, log() {}, transcribe: async (raw) => raw.length + ' bytes',
    tailnet: { address: '192.0.2.1', port: 18471, owner: 'me@example.com', secure },
  });
  const ask = (path, headers, body) => new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path, method: body ? 'POST' : 'GET', headers, agent: false }, async (res) => {
      let text = '';
      for await (const part of res) text += part;
      resolve({ status: res.statusCode, body: JSON.parse(text) });
    });
    req.on('error', reject);
    req.end(body);
  });
  const me = { host: secure, 'tailscale-user-login': 'me@example.com' };
  const speech = { ...me, origin: 'https://' + secure, 'content-type': 'application/octet-stream' };

  assert.equal((await ask('/api/state', me)).status, 200);
  assert.equal((await ask('/api/state', { host: secure })).status, 403, 'nobody named');
  assert.equal((await ask('/api/state', { ...me, 'tailscale-user-login': 'other@example.com' })).status, 403, 'somebody else');
  assert.equal((await ask('/api/state', { ...me, host: 'evil.example:18472' })).status, 403, 'another host');

  assert.deepEqual(await ask('/api/transcribe', speech, Buffer.alloc(640)), { status: 200, body: { text: '640 bytes' } });
  assert.equal((await ask('/api/transcribe', { ...speech, origin: 'http://' + secure }, Buffer.alloc(640))).status, 403, 'another origin');
  assert.equal((await ask('/api/transcribe', { ...speech, 'content-type': 'text/plain' }, Buffer.alloc(640))).status, 403, 'a form could send this');
  assert.equal((await ask('/api/transcribe', { ...speech, 'content-length': MAX_AUDIO + 1 }, Buffer.alloc(MAX_AUDIO + 1))).status, 413);
});
