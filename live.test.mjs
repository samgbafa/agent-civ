import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { crc32 } from 'node:zlib';
import { createLive } from './live.mjs';
import { withoutFillers } from './public/fillers.js';
import { openRecordings } from './recordings.mjs';

const RATE = 16_000, SECOND = 2 * RATE;
/** Noise for some seconds, which is nowhere the same. A pause of 0.8 s comes at each of `pauses`. */
function speech(seconds, pauses = []) {
  const samples = new Int16Array(new Uint8Array(randomBytes(seconds * SECOND)).buffer);
  for (const at of pauses) samples.fill(2, at * RATE, (at + 0.8) * RATE);
  return Buffer.from(samples.buffer);
}
async function until(check) {
  for (const end = Date.now() + 20_000; !(await check()); await sleep(2)) assert.ok(Date.now() < end, 'took too long: ' + check);
}

test('a live revision that contains only hesitation sounds clears its words and keeps listening', async () => {
  const data = Buffer.alloc(2 * SECOND, 1);
  const heard = ['Uh, check the canal.', 'Um, hmm.', 'Um, close the gate, uh.'];
  const live = createLive({
    read: async (_id, from, to) => data.subarray(from, to),
    look: async () => withoutFillers(heard.shift()),
  });
  for (const [at, text] of [[0.5, 'Check the canal.'], [1, ''], [1.5, 'Close the gate.']]) {
    live.heard('a', at * SECOND, 0);
    await until(() => live.seen('a') === at * SECOND);
    assert.equal(live.words('a'), text);
  }
  live.end('a');
});

test('words come while somebody speaks, settle at a pause, and an engine that is slow or fails loses none of the sound', async () => {
  const data = speech(70, [4, 9, 31]), final = [];
  let looks = 0, slow = 0;
  const live = createLive({
    read: async (id, from, to) => Object.assign(Buffer.from(data.subarray(from, to)), { from }),
    async look(pcm) {
      await sleep(slow);
      if (++looks % 5 === 0) throw new Error('The engine died');
      return `${data.indexOf(pcm)}+${pcm.length}`;
    },
  });
  const steps = async (from, to) => {
    for (let at = from; at <= to; at += 0.5) {
      live.heard('a', at * SECOND, 0);
      await sleep(1);
    }
  };
  await steps(0.5, 3);
  assert.match(live.words('a'), /^0\+\d+$/, 'before the first pause');
  await steps(3.5, 12);
  slow = 30; // it falls behind
  await steps(12.5, 70);
  await until(() => {
    live.heard('a', 70 * SECOND, 0);
    final.splice(0, final.length, ...live.words('a').split(' ').map((w) => w.split('+').map(Number)));
    return final.at(-1)[0] + final.at(-1)[1] > 69 * SECOND;
  });
  let at = 0;
  for (const [from, length] of final) {
    assert.equal(from, at, 'every stretch begins where the one before it ended');
    assert.ok(length <= 20 * SECOND);
    at += length;
  }
  const ends = final.map(([from, length]) => (from + length) / SECOND);
  for (const pause of [4, 9, 31]) assert.ok(ends.some((e) => e > pause && e <= pause + 0.8), `the pause at ${pause} s ends one: ${ends}`);
  live.settled('a', live.endBetween('a', 20 * SECOND, 40 * SECOND));
  assert.ok(Number(live.words('a').split('+')[0]) >= 20 * SECOND, 'what has a final text is not said twice');
});

test('full slices are read while somebody speaks, so little is left when they stop, and each sample is read once', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-live-')), data = speech(80, [20, 27, 45, 63]), read = [];
  const tapes = openRecordings({
    dir: join(dir, 'recordings'), log() {}, free: () => 500e9,
    transcribe: async (pcm) => { read.push(Buffer.from(pcm)); return 'slice' + read.length; },
    glance: async () => 'glance',
  });
  t.after(async () => { tapes.close(); await tapes.settled(); await rm(dir, { recursive: true, force: true }); });
  const id = 'e'.repeat(20);
  let words = '', got;
  tapes.start({ id, age: 0, box: 'say:x', name: '' });
  for (let at = 0; at < data.length; at += SECOND / 2) {
    got = tapes.take(id, at, data.subarray(at, at + SECOND / 2));
    words = got.words ?? words;
    if (at === 25 * SECOND) assert.match(words, /^glance( glance)*$/);
    await sleep(3);
  }
  await tapes.settled();
  assert.equal(read.length, 3, 'before anybody has stopped');
  assert.match(words, /^slice1 slice2 slice3( glance)+$/, 'the final words take the place of the first ones');
  let end = 0;
  for (const slice of read) {
    end += slice.length / SECOND;
    assert.ok([20, 27, 45, 63].some((p) => end > p && end <= p + 0.8), `${end} s is in a pause`);
  }
  assert.ok(80 - end < 30, 'little is left');
  await tapes.finish({ id, size: data.length, sum: crc32(data) });
  assert.equal((await tapes.write({ id })).done, true);
  assert.ok(Buffer.concat(read).equals(data));
});

test('no second of a recording is in the words twice or left out, also when a slice ends in the middle of a stretch', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-live-')), data = speech(75, [12, 26, 49]), id = 'f'.repeat(20);
  for (const at of [22, 40, 58]) new Int16Array(data.buffer, data.byteOffset, data.length / 2).fill(2, at * RATE, (at + 0.3) * RATE); // too short for the end of a stretch
  const where = (pcm) => { const at = data.indexOf(pcm.subarray(0, SECOND / 4)); return `${at}-${at + pcm.length}`; };
  const slicing = Promise.withResolvers(), end = (pcm) => (data.indexOf(pcm.subarray(0, SECOND / 4)) + pcm.length) / SECOND;
  const sliced = [];
  const tapes = openRecordings({
    dir: join(dir, 'recordings'), log() {}, free: () => 500e9,
    transcribe: async (pcm) => { slicing.resolve(); await sleep(40); sliced.push(end(pcm)); return where(pcm); }, // looks go on meanwhile
    glance: async (pcm) => { await (end(pcm) > 20 ? slicing.promise : sleep(3)); return where(pcm); }, // one is slow, so that the slice cannot end with it
  });
  t.after(async () => { tapes.close(); await tapes.settled(); await rm(dir, { recursive: true, force: true }); });
  tapes.start({ id, age: 0, box: 'say:x', name: '' });
  for (let at = 0; at < data.length; at += SECOND / 2) {
    const { words, upto } = tapes.take(id, at, data.subarray(at, at + SECOND / 2));
    if (words) {
      let end = 0;
      for (const [from, to] of words.split(' ').map((w) => w.split('-').map(Number))) {
        assert.equal(from, end, `${words.split(' ').map((w) => w.split('-').map((n) => n / SECOND).join('-')).join(' ')} s`);
        end = to;
      }
      assert.equal(end, upto, 'it says how far they reach');
    }
    await sleep(4);
  }
  assert.ok(sliced.some((at) => ![12, 26, 49].some((p) => Math.abs(at - p) < 1)), 'a slice has ended where no stretch did');
});

test('words that reach less far than those before are told as such, as after a restart of the server', async (t) => {
  let second = null; // what the second look after the restart waits for
  const dir = await mkdtemp(join(tmpdir(), 'civ-live-')), data = speech(12, [4]), id = 'e'.repeat(20), open = (looks = 0) => openRecordings({
    dir: join(dir, 'recordings'), log() {}, free: () => 500e9, transcribe: async () => 'slice',
    glance: async (pcm) => { if (++looks === 2) await second; return 'word '.repeat(Math.ceil(pcm.length / SECOND)).trim(); },
  });
  let tapes = open(), at = 0, got = {};
  t.after(async () => { tapes.close(); await rm(dir, { recursive: true, force: true }); });
  const say = async (upto) => {
    for (; at < upto * SECOND; at += SECOND / 2) {
      got = { ...got, ...tapes.take(id, at, data.subarray(at, at + SECOND / 2)) };
      await sleep(5);
    }
  };
  tapes.start({ id, age: 0, box: 'say:x', name: '' });
  await say(9);
  const before = got;
  assert.ok(before.upto > 6 * SECOND && before.upto <= 9 * SECOND, `${before.upto / SECOND} s`);
  tapes.close();
  tapes = open();
  got = {};
  let go;
  second = new Promise((done) => { go = done; });
  for (let to = 9.5; !got.words; to += 0.5) await say(to);
  assert.ok(got.words.split(' ').length < before.words.split(' ').length && got.upto < before.upto, 'it begins further back');
  go();
  await say(12);
  assert.ok(got.upto > before.upto, 'and catches up');
});

test('when the engine cannot keep up, the words on the screen wait for the final text, and after Stop nobody looks any more', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-live-')), data = speech(150), read = [];
  let looks = 0, go = null;
  const tapes = openRecordings({
    dir: join(dir, 'recordings'), log() {}, free: () => 500e9,
    transcribe: async (pcm) => { if (!read.length) await new Promise((done) => { go = done; }); read.push(Buffer.from(pcm)); return 'slice'; },
    glance: async () => { looks++; return 'glance'; },
  });
  t.after(async () => { tapes.close(); await tapes.settled(); await rm(dir, { recursive: true, force: true }); });
  const id = 'e'.repeat(20);
  tapes.start({ id, age: 0, box: 'say:x', name: '' });
  const say = async (from, to) => {
    for (let at = from * SECOND; at < to * SECOND; at += SECOND / 2) {
      tapes.take(id, at, data.subarray(at, at + SECOND / 2));
      await sleep(2);
    }
  };
  await say(0, 60);
  await until(() => go && looks > 50);
  await sleep(20);
  const before = looks;
  await say(60, 150);
  assert.ok(looks - before <= 1, `${looks - before} looks while the final text was a minute behind`);
  const whole = tapes.finish({ id, size: data.length, sum: crc32(data) });
  go();
  await whole;
  assert.equal((await tapes.write({ id })).done, true);
  assert.ok(looks - before <= 1);
  assert.ok(Buffer.concat(read).equals(data));
});

test('closing the recordings stops a live look in progress', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-live-')), started = Promise.withResolvers();
  const tapes = openRecordings({ dir, transcribe: async () => 'final', glance: async (_, name, signal) => {
    started.resolve(signal);
    await new Promise((done) => signal.addEventListener('abort', done, { once: true }));
    return '';
  } });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const id = 'a'.repeat(20);
  tapes.start({ id });
  tapes.take(id, 0, speech(1));
  const signal = await started.promise;
  assert.equal(signal.aborted, false);
  tapes.close();
  assert.equal(signal.aborted, true);
});

test('what the player waits for comes before what is being said, and that before old recordings. The words on a screen give way to all', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'civ-live-')), order = [], gates = [];
  let looking = null, looks = 0;
  const tapes = openRecordings({
    dir: join(dir, 'recordings'), log() {}, free: () => 500e9,
    transcribe: (pcm, id) => { order.push(id[0]); return new Promise((done) => gates.push(() => done('slice'))); },
    glance: (pcm, name, signal) => { looks++; looking = signal; return new Promise((done, fail) => { signal.onabort = () => fail(signal.reason); setTimeout(done, 5, 'glance'); }); },
  });
  t.after(async () => { tapes.close(); gates.forEach((go) => go()); await tapes.settled(); await rm(dir, { recursive: true, force: true }); });
  const ids = Object.fromEntries(['a', 'b', 'c'].map((x) => [x, x.repeat(20)])), said = speech(40);
  const end = (x, data) => tapes.finish({ id: ids[x], size: data.length, sum: crc32(data) });
  for (const x of 'abc') tapes.start({ id: ids[x], age: 0, box: 'say:' + x, name: '' });
  const old = speech(100), short = speech(3);
  tapes.take(ids.a, 0, old); // from yesterday, brought home by a page that has just been opened
  await end('a', old);
  await until(() => gates.length === 1);
  tapes.take(ids.b, 0, said.subarray(0, 35 * SECOND)); // somebody speaks
  await until(() => looks > 0);
  tapes.take(ids.c, 0, short); // and has just stopped speaking somewhere else
  await end('c', short);
  tapes.take(ids.b, 35 * SECOND, said.subarray(35 * SECOND, 36 * SECOND));
  await until(() => !looking.aborted && looks > 1);
  const text = tapes.write({ id: ids.c });
  assert.equal(looking.aborted, true);
  const before = looks;
  tapes.take(ids.b, 36 * SECOND, said.subarray(36 * SECOND, 38 * SECOND));
  await sleep(20);
  assert.equal(looks, before, 'nobody looks while a final text is waited for');
  gates.shift()();
  await until(() => gates.length === 1);
  gates.shift()();
  assert.equal((await text).done, true);
  tapes.take(ids.b, 38 * SECOND, said.subarray(38 * SECOND));
  await until(() => looks > before);
  for (let i = 0; i < 2; i++) {
    await until(() => gates.length === 1);
    gates.shift()();
  }
  await until(() => order.length === 5);
  assert.equal(order.join(''), 'acbaa');
});

