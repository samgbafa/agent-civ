// reads: nothing
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { crc32 } from 'node:zlib';
import { createHandler } from './app.mjs';
import { createRecordings, cutOut } from './public/hud/recordings.js';
import { Ear } from './public/hud/ear.js';
import { withoutFillers } from './public/fillers.js';
import { MAX_PART, openRecordings } from './recordings.mjs';
import { quietest } from './quiet.mjs';
import { Refusal } from './refusal.mjs';

const DAY = 86_400_000, SECOND = 32_000;
const EXACT = 'Check the records.';
let root, dir, tapes, clock, free, read, serial = 0;
const newId = () => String(++serial).padStart(20, 'e');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const mode = async (path) => (await stat(path)).mode & 0o777;
const sound = (seconds) => randomBytes(seconds * SECOND);
const kept = (id) => readFile(join(dir, id + '.pcm'));
const note = (id) => join(dir, id + '.json');
const deletion = (id) => tapes.start({ id, compares: true }).deletion;

/** @param more a stand-in for the engine tells how many seconds it was given */
function open(more = {}) {
  tapes?.close();
  tapes = openRecordings({
    dir, now: () => clock, free: () => free, log() {}, patienceMs: 20_000,
    transcribe: async (pcm, name) => read(pcm, name), ...more,
  });
  return tapes;
}
const begin = (id = newId()) => (tapes.start({ id, age: 0, box: 'order:town-1', name: 'Keystone' }), id);
const finish = (id, data) => tapes.finish({ id, size: data.length, sum: crc32(data) });
async function record(data, id = begin()) {
  for (let at = 0; at < data.length; at += MAX_PART) tapes.take(id, at, data.subarray(at, at + MAX_PART));
  await finish(id, data);
  return id;
}
async function until(check) {
  for (const end = Date.now() + 60_000; !(await check()); await sleep(2)) assert.ok(Date.now() < end, 'took too long: ' + check);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'civ-voice-'));
  dir = join(root, 'recordings');
  [clock, free, tapes] = [Date.parse('2027-03-01T12:00:00Z'), 500e9, null];
  read = (pcm) => Math.round(pcm.length / SECOND) + 's';
  open();
});
afterEach(async () => {
  tapes.close();
  await tapes.settled();
  await rm(root, { recursive: true, force: true });
});

test('a recording is on disk as it arrives, readable by its owner alone, and byte for byte the same', async () => {
  const data = sound(3), id = begin();
  assert.deepEqual(tapes.take(id, 0, data.subarray(0, SECOND)), { received: SECOND, whole: false });
  assert.equal(hash(await kept(id)), hash(data.subarray(0, SECOND)), 'before anybody has said that it is over');
  tapes.take(id, SECOND, data.subarray(SECOND));
  assert.deepEqual(await finish(id, data), { received: data.length, whole: true });
  assert.equal(hash(await kept(id)), hash(data));
  assert.deepEqual(await Promise.all([dir, join(dir, id + '.pcm'), join(dir, id + '.json')].map(mode)), [0o700, 0o600, 0o600]);
  assert.equal((await tapes.write({ id })).text, '3s');
});

test('sound is taken whatever a page says about it', async () => {
  // While an older server runs, the page does not know the names of the governors.
  for (const about of [{}, { age: null, box: null, name: 7 }, { age: -5, box: 'x'.repeat(5000), name: 'x'.repeat(5000) }, { age: '1' }]) {
    const id = newId(), data = sound(1);
    tapes.start({ id, ...about });
    tapes.take(id, 0, data);
    assert.equal((await finish(id, data)).whole, true);
  }
  assert.ok(tapes.list().every((r) => Number.isFinite(r.at) && typeof r.name === 'string' && r.box.length <= 300));
});

test('parts that come twice, overlap or are ahead never spoil it', async () => {
  const data = sound(1), id = begin();
  tapes.take(id, 0, data.subarray(0, 6000));
  assert.equal(tapes.take(id, 0, data.subarray(0, 6000)).received, 6000);
  assert.equal(tapes.take(id, 9000, data.subarray(9000)).received, 6000, 'something is missing before it');
  assert.equal(tapes.take(id, 4000, data.subarray(4000)).received, data.length);
  assert.equal(hash(await kept(id)), hash(data));
  for (const [at, part] of [[1, data], [NaN, data], [0, data.subarray(1)]]) assert.throws(() => tapes.take(id, at, part), { status: 400 });
  assert.throws(() => tapes.take(newId(), 0, data), { status: 404 });
  assert.throws(() => tapes.start({ id: '../../world', age: 0, box: '', name: '' }), { status: 400 });
});

test('a server that is killed loses nothing that arrived, not even with half a sample or a broken note', async () => {
  const data = sound(2), id = begin(), other = await record(sound(1));
  tapes.take(id, 0, data.subarray(0, SECOND));
  await appendFile(join(dir, id + '.pcm'), data.subarray(SECOND, SECOND + 1)); // it stopped in the middle of a write
  await writeFile(join(dir, other + '.json'), '{"id":');
  open();
  assert.equal(tapes.start({ id }).received, SECOND);
  tapes.take(id, SECOND, data.subarray(SECOND));
  assert.equal((await finish(id, data)).whole, true);
  assert.equal(hash(await kept(id)), hash(data));
  assert.equal(tapes.list().find((r) => r.id === other).size, SECOND, 'the sound counts, not the note');
});

test('an announced empty recording accepts only the checksum of empty sound', async () => {
  const id = begin();
  await assert.rejects(tapes.finish({ id, size: 0, sum: 1 }), { status: 400 });
  assert.deepEqual(await readdir(dir), [id + '.json']);
  assert.deepEqual(await tapes.finish({ id, size: 0, sum: 0 }), { received: 0, whole: true });
});

test('what differs from the device is kept, and the right one is taken again', async () => {
  const data = sound(1), wrong = sound(1), id = begin();
  tapes.take(id, 0, wrong);
  assert.deepEqual(await finish(id, data), { received: 0, whole: false });
  tapes.take(id, 0, data);
  assert.equal((await finish(id, data)).whole, true);
  const other = tapes.list().find((r) => r.id !== id);
  assert.deepEqual([hash(await kept(id)), hash(await kept(other.id))], [hash(data), hash(wrong)]);
});

test('sound that turns out to differ while it is being read spoils nothing', async () => {
  const data = sound(40), wrong = sound(40), id = begin(), logged = [], busy = Promise.withResolvers(), go = Promise.withResolvers();
  read = async () => { busy.resolve(); await go.promise; return 'wrong'; };
  open({ log: (...line) => logged.push(line.join(' ')) });
  begin(id);
  for (let at = 0; at < wrong.length; at += MAX_PART) tapes.take(id, at, wrong.subarray(at, at + MAX_PART));
  await busy.promise;
  await finish(id, data);
  read = async () => 'right';
  go.resolve();
  await record(data, id);
  const { done, text } = await tapes.write({ id }), { trouble } = tapes.list().find((r) => r.id === id);
  assert.deepEqual([done, text, trouble], [true, 'right right', null]);
  assert.deepEqual(logged.filter((line) => !line.includes('is kept as')), []);
});

test('a long recording is read in slices that lose nothing, and goes on after a restart where it was', async () => {
  const data = sound(200), given = [];
  let stop = false, hung = false;
  read = (pcm) => {
    if (stop) return new Promise(() => { hung = true; });
    given.push(Buffer.from(pcm));
    stop = given.length === 2;
    return 'part' + given.length;
  };
  const id = await record(data);
  await until(() => hung);
  stop = false;
  open();
  const { text, done } = await tapes.write({ id });
  assert.equal(done, true);
  assert.equal(text, given.map((_, i) => 'part' + (i + 1)).join(' '));
  assert.equal(hash(Buffer.concat(given)), hash(data), 'every sample was read once');
  for (const pcm of given.slice(0, -1)) assert.ok(pcm.length >= 15 * SECOND && pcm.length <= 30 * SECOND);
});

test('a slice ends where it is quiet', () => {
  const samples = Int16Array.from({ length: 16_000 * 60 }, (_, i) => (i % 2 ? 5000 : -5000));
  samples.fill(3, 16_000 * 50, 16_000 * 50.6);
  const at = quietest(samples, 16_000 * 45) / 16_000;
  assert.ok(at > 50 && at < 50.6, String(at));
});

test('an engine that fails costs neither the sound nor the text that was there, and is asked again by the player', async () => {
  const data = sound(2), id = await record(data);
  await tapes.settled();
  read = () => { throw new Refusal(502, 'The recording could not be turned into text'); };
  const bad = await tapes.write({ id, again: true });
  assert.deepEqual([bad.done, bad.trouble, bad.text], [false, 'The recording could not be turned into text', '2s']);
  assert.equal(hash(await kept(id)), hash(data));
  read = () => 'better';
  open();
  tapes.look();
  await tapes.settled();
  assert.equal(tapes.list()[0].text, '2s', 'nobody tries for ever');
  assert.deepEqual([(await tapes.write({ id })).text, tapes.list()[0].trouble], ['better', null]);
});

test('a recording whose device went away is turned into text as far as it came', async () => {
  let ticks = 0;
  open({ ticks: () => ticks });
  const id = begin(), data = sound(4);
  tapes.take(id, 0, data.subarray(0, 2 * SECOND));
  tapes.look();
  assert.equal(tapes.list()[0].arriving, true);
  ticks = 61_000;
  tapes.look();
  await tapes.settled();
  assert.deepEqual(tapes.list().map((r) => [r.text, r.whole, r.arriving]), [['2s', false, false]]);
  tapes.take(id, 2 * SECOND, data.subarray(2 * SECOND)); // it is back
  await finish(id, data);
  assert.equal((await tapes.write({ id })).text, '2s 2s');
});

test('delivered sound goes at once, even if named in two deliveries, and its deletion is remembered for 30 running days', async () => {
  let ticks = 0;
  open({ ticks: () => ticks });
  read = () => EXACT;
  const data = sound(1), sent = await record(data), unsent = await record(sound(1));
  await tapes.settled();
  const use = { ids: [sent, sent], words: 'Before you leave: ' + EXACT, to: 'Keystone' };
  tapes.used(use);
  await assert.rejects(kept(sent), { code: 'ENOENT' });
  assert.throws(() => tapes.sound(sent), { status: 404 });
  assert.deepEqual(tapes.list().map((r) => r.id), [unsent]);
  clock += 200 * DAY;
  ticks += 29 * DAY;
  tapes.sweep();
  open({ ticks: () => ticks });
  tapes.used(use);
  assert.deepEqual(deletion(sent), { size: data.length, sum: crc32(data) });
  assert.throws(() => tapes.start({ id: sent }), { status: 409 }, 'an open old page is asked to reload before it can throw away a longer copy');
  assert.throws(() => tapes.take(sent, data.length, data), { status: 409 });
  ticks += 2 * DAY;
  tapes.sweep();
  assert.deepEqual(tapes.list().map((r) => r.id), [unsent]);
  assert.deepEqual(await readdir(dir), [unsent + '.json', unsent + '.pcm']);
});

test('delivery keeps doubtful recordings seven running days, and deletes only clear matches at once', async (t) => {
  const en = 'Please move the old maps to the upper shelf tomorrow';
  const de = 'Bitte räum die alten Karten bis morgen in das Regal';
  const pairs = [
    ['you', 'Can you check the northern wall?', 'grace'],
    ['okay', 'Okay.', 'grace'],
    ['Thank you.', 'Thank you for the detailed report.', 'grace'],
    ['Yes.', 'Yesterday.', 'unsent'],
    ['yes go ahead', 'Yes, go ahead!', 'gone', 2],
    ['Yes, go ahead.', 'Yes, go ahead.', 'grace', 18],
    ['yes yes yes yes', 'Yes, yes, yes, yes.', 'grace'],
    ['Go ahead now', 'Go ahead and do it now.', 'grace'],
    ['Please add the new button to the page.', 'First this. Please add the new button to the page!', 'gone'],
    ['First check the old drawings', 'The old drawings are in the drawer.', 'partly'],
    ['first second third fourth', 'fourth third second first', 'unsent'],
    ['', 'Anything', 'unsent'],
    [en, 'Please move the old maps to the lower shelf tomorrow.', 'gone'],
    [en, 'Please move the old maps to the lower cabinet tomorrow.', 'partly'],
    [en, 'Please move the very old maps to the upper shelf tomorrow.', 'grace'],
    [en, 'Please move the maps to the upper shelf tomorrow.', 'grace'],
    [en, 'Please move the old maps. We have tea. To the upper shelf tomorrow.', 'grace'],
    ['Ja, mach weiter.', 'Gut. Ja, mach weiter!', 'gone', 2],
    ['Ja, bitte.', 'Ja, bitte schick es mir.', 'grace'],
    ['Bitte prüfen', 'Bitte prüfen.', 'grace', 10],
    ['Das Tor bleibt offen', 'Das Tor bleibt offen.', 'grace', 20],
    ['Überprüfe die äußere Tür.', 'U\u0308berprüfe die äußere Tür!', 'gone'],
    [de, 'Bitte räum die alten Karten bis Freitag in das Regal.', 'gone'],
    [de, 'Bitte räum die alten Karten bis Freitag in den Schrank.', 'partly'],
    [de, 'Bitte räum die alten Karten. Wenn es passt: bis morgen in das Regal.', 'grace'],
    [de, 'Bitte räum die alten Karten bis morgen in das Regal.', 'grace', 25],
  ];
  for (const [said, words, outcome, seconds = 2] of pairs) await t.test(`${outcome} (${seconds}s): ${said} → ${words}`, async () => {
    let ticks = 0;
    open({ ticks: () => ticks });
    read = () => said;
    const data = sound(seconds), id = await record(data);
    await tapes.settled();
    tapes.used({ ids: [id, 'unknown'], words, to: 'Iona' });
    open({ ticks: () => ticks });
    const row = () => tapes.list().find((r) => r.id === id);
    const r = row();
    assert.equal(!r ? 'gone' : r.sent ? 'grace' : r.partly ? 'partly' : 'unsent', outcome);
    if (!r) return assert.rejects(kept(id), { code: 'ENOENT' });
    assert.deepEqual(await kept(id), data);
    ticks += 7 * DAY - 1;
    tapes.sweep();
    assert.ok(row());
    ticks++;
    tapes.sweep();
    if (outcome === 'grace') {
      assert.equal(row(), undefined);
      assert.deepEqual(deletion(id), { size: data.length, sum: crc32(data) });
      await assert.rejects(kept(id), { code: 'ENOENT' });
    } else assert.deepEqual(await kept(id), data);
  });
});

test('slices with sounds at their edges or no words at all settle without gaps or losing audio', async () => {
  const pieces = ['Check the north road, uh.', 'Um, erm.', 'Um, then send the report, uh.'];
  read = () => withoutFillers(pieces.shift());
  const data = Buffer.alloc(55 * SECOND), id = await record(data);
  const final = await tapes.write({ id });
  assert.equal(final.text, 'Check the north road. Then send the report.');
  assert.equal(final.done, true);
  assert.equal(final.share, 1);
  assert.deepEqual(await kept(id), data);

  read = () => withoutFillers('Uh, um.');
  const quiet = Buffer.alloc(SECOND, 1), onlySounds = await record(quiet);
  const empty = await tapes.write({ id: onlySounds });
  assert.deepEqual([empty.text, empty.done, empty.share, empty.trouble], ['', true, 1, null]);
  tapes.used({ ids: [onlySounds], words: 'Uh, um, open the gate.', to: 'Neris' });
  assert.equal(tapes.list().find((r) => r.id === onlySounds).sent, null);
  assert.deepEqual(await kept(onlySounds), quiet);
});

test('older recordings compare with cleaned text, without becoming unsent when read anew', async () => {
  const data = sound(7);
  const old = 'Please, um, check the lantern.', clean = withoutFillers(old);
  read = () => old;
  const id = await record(data);
  assert.equal((await tapes.write({ id })).text, old);
  tapes.used({ ids: [id], words: clean, to: 'Neris' });
  const sent = tapes.list()[0].sent;
  assert.equal(sent, clock, 'weak delivery proof still works across the change');
  open();
  read = () => clean;
  assert.equal((await tapes.write({ id, again: true })).text, clean);
  assert.deepEqual(tapes.list().map((r) => [r.sent, r.partly, r.text]), [[sent, null, clean]]);
  assert.deepEqual(await kept(id), data);
});

test('words that were read anew after their message arrived do not make the recording unsent', async () => {
  read = () => 'Thank you.';
  const id = await record(sound(2));
  await tapes.settled();
  tapes.used({ ids: [id], words: 'Thank you for the detailed report.', to: 'Iona' });
  assert.ok(tapes.list()[0].sent);
  read = () => 'Thank you all.';
  await tapes.write({ id, again: true });
  open();
  const [r] = tapes.list();
  assert.deepEqual([r.sent, Boolean(r.partly), r.text], [null, true, 'Thank you all.'], 'nobody knows whether all of the new words were in it, so the sound stays');
});

test('trimming either end of a dictation keeps the recording even next to other text', async () => {
  const spoken = 'Please move the old maps to the upper shelf tomorrow';
  read = () => spoken;
  const data = sound(4);
  for (const text of ['Actually move the old maps to the upper shelf tomorrow', 'Please move the old maps to the upper shelf today']) {
    const id = await record(data);
    await tapes.settled();
    tapes.used({ ids: [id], words: text, to: 'Iona' });
    assert.ok(tapes.list().find((r) => r.id === id)?.sent);
    assert.deepEqual(await kept(id), data);
  }
  const id = await record(data);
  await tapes.settled();
  tapes.used({ ids: [id], words: spoken.replace('upper', 'lower'), to: 'Iona' });
  await assert.rejects(kept(id), { code: 'ENOENT' });
});

test('comparing a prefix does not make the whole recording eligible for deletion', async () => {
  read = () => 'all of it';
  const data = sound(2), id = begin();
  tapes.take(id, 0, data);
  assert.deepEqual(await finish(id, data.subarray(0, SECOND)), { received: data.length, whole: false, prefix: true });
  await tapes.write({ id });
  tapes.used({ ids: [id], words: 'all of it', to: 'Iona' });
  assert.equal(tapes.list()[0].partly, 'Iona');
  assert.equal(hash(await kept(id)), hash(data));
});

test('a delivery during re-transcription or after it failed cannot delete the sound', async () => {
  const data = sound(1), id = await record(data), reading = Promise.withResolvers(), proceed = Promise.withResolvers();
  await tapes.settled();
  const use = { ids: [id], words: '1s', to: 'Iona' };
  read = async () => {
    reading.resolve();
    await proceed.promise;
    throw new Refusal(502, 'The recording could not be turned into text');
  };
  const again = tapes.write({ id, again: true });
  await reading.promise;
  tapes.used(use);
  assert.equal(hash(await kept(id)), hash(data));
  proceed.resolve();
  assert.match((await again).trouble, /could not be turned into text/);
  tapes.used(use);
  assert.equal(hash(await kept(id)), hash(data));
});

test('startup preserves the remaining seven days of a legacy sent recording, and never expires newer sound', async () => {
  let ticks = 0;
  const data = sound(1), sent = await record(data), longer = await record(data), unsent = await record(data);
  await tapes.settled();
  for (const id of [sent, longer]) {
    const { compared, ...old } = JSON.parse(await readFile(note(id), 'utf8'));
    await writeFile(note(id), JSON.stringify({ ...old, sent: clock, seen: DAY }));
  }
  await appendFile(join(dir, longer + '.pcm'), data);
  open({ ticks: () => ticks });
  assert.deepEqual(tapes.list().map((r) => [r.id, r.size, r.sent]), [[sent, data.length, clock], [longer, 2 * data.length, null], [unsent, data.length, null]]);
  ticks += 5 * DAY;
  tapes.sweep();
  open({ ticks: () => ticks });
  clock += 50 * DAY; // just a clock jump, not running time
  assert.deepEqual(await kept(sent), data);
  ticks += DAY;
  tapes.sweep();
  assert.deepEqual(deletion(sent), { size: data.length, sum: crc32(data) });
  await assert.rejects(kept(sent), { code: 'ENOENT' });
  assert.equal((await kept(longer)).length, 2 * data.length);
  assert.deepEqual(await kept(unsent), data);
});

test('a full disk leaves the whole recording, and a crash after the deletion note leaves no accessible sound', async () => {
  read = () => EXACT;
  const data = sound(1), id = await record(data);
  await tapes.settled();
  const tmp = note(id) + '.tmp', use = { ids: [id], words: EXACT, to: 'Iona' };
  await symlink('/dev/full', tmp); // the note write gets ENOSPC, not a precautionary free-space refusal
  tapes.used(use);
  open();
  assert.equal(hash(await kept(id)), hash(data));
  assert.deepEqual([tapes.list()[0].text, tapes.sound(id).size], [EXACT, data.length]);
  await rm(tmp);
  tapes.used(use);
  const marker = JSON.parse(await readFile(note(id), 'utf8'));
  assert.deepEqual([marker.text, marker.name, marker.box], [null, '', '']);
  // Disk image after the atomic note write, before the sound was unlinked.
  await writeFile(join(dir, id + '.pcm'), data);
  open();
  assert.deepEqual(tapes.list(), []);
  await assert.rejects(kept(id), { code: 'ENOENT' });
  assert.deepEqual(deletion(id), { size: data.length, sum: crc32(data) });
});

test('of many recordings that wait, one stretch at a time is in memory', async () => {
  let now = 0, most = 0;
  read = async () => {
    most = Math.max(most, ++now);
    await sleep(1);
    now--;
    return 'text';
  };
  const { transcribe } = { transcribe: read };
  read = () => new Promise(() => {});
  const ids = [];
  for (let i = 0; i < 30; i++) {
    const id = begin(), data = sound(0.1);
    tapes.take(id, 0, data);
    ids.push(id);
  }
  tapes.close();
  let ticks = 0;
  read = transcribe;
  open({ ticks: () => ticks });
  ticks = 61_000;
  tapes.look();
  assert.equal(tapes.list().filter((r) => r.writing).length, 1);
  await Promise.all(ids.slice(0, 5).map((id) => tapes.write({ id }))); // and the player asks for some
  await until(() => tapes.list().every((r) => r.done));
  assert.equal(most, 1);
});

test('what the engine reads lies with the recordings, and goes with them and at the next start', async () => {
  read = () => 'text';
  const id = await record(sound(1));
  await tapes.settled();
  const work = join(dir, id + '.wav'), loose = join(dir, 'loose-1.wav');
  for (const path of [work, loose]) await writeFile(path, 'the speech again'); // a server that died while the engine read
  open();
  assert.deepEqual((await readdir(dir)).filter((n) => n.endsWith('.wav')), []);
  await writeFile(work, 'the speech again');
  tapes.drop({ id });
  assert.deepEqual(await readdir(dir), [id + '.json']);
});

test('a deleted recording does not come back from a device that was away', async () => {
  const data = sound(1), id = await record(data), never = newId();
  tapes.drop({ id });
  tapes.drop({ id: never });
  open();
  for (const gone of [id, never]) assert.equal(tapes.start({ id: gone, age: 0, box: '', name: '' }).dropped, true);
  assert.equal(tapes.take(id, 0, data).dropped, true);
  assert.deepEqual([tapes.list(), (await readdir(dir)).filter((n) => n.endsWith('.pcm'))], [[], []]);
  await assert.rejects(tapes.write({ id }), { status: 404 });
});

test('a disk that is nearly full takes nothing more, says so, and keeps what is there', async () => {
  const data = sound(2), id = begin();
  tapes.take(id, 0, data.subarray(0, SECOND));
  free = 1.5e9;
  assert.throws(() => tapes.take(id, SECOND, data.subarray(SECOND)), { status: 507, message: /nearly full: 1\.5 GB are free/ });
  assert.throws(() => begin(), { status: 507 });
  assert.equal(tapes.start({ id }).received, SECOND);
  tapes.drop({ id: await (free = 500e9, record(sound(1))) });
  tapes.take(id, SECOND, data.subarray(SECOND));
  assert.equal((await finish(id, data)).whole, true);
  assert.equal(hash(await kept(id)), hash(data));
});

test('HTTP: recordings go through the same checks as everything else, and come back as a WAV file', async (t) => {
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address(), secure = 'map.example.test:18472', base = 'http://127.0.0.1:' + port;
  const handle = createHandler({
    game: { state: async () => ({ turn: 1 }), act: async () => { throw new Refusal(404, 'Unknown action'); } }, port, log() {}, voice: tapes, tailnet: { address: '192.0.2.1', port: 18471, owner: 'me@example.com', secure },
  });
  const ask = (path, headers, body) => new Promise((resolve, reject) => {
    const req = http.request(base + path, { method: body ? 'POST' : 'GET', headers, agent: false }, async (res) => {
      const parts = [];
      for await (const part of res) parts.push(part);
      resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(parts) });
    });
    req.on('error', reject);
    req.end(body);
  });
  // From a browser, by a page that knows nothing of the map's size: what is said is kept from every page.
  const data = sound(1), id = newId(), origin = { origin: base, 'sec-fetch-site': 'same-origin' }, json = { ...origin, 'content-type': 'application/json' }, bytes = { ...origin, 'content-type': 'application/octet-stream' };
  const start = JSON.stringify({ id, age: 0, box: 'say:x', name: 'Keystone' });
  const strangers = [{ host: secure }, { host: secure, 'tailscale-user-login': 'other@example.com' }, { host: 'evil.example' }, { 'sec-fetch-site': 'cross-site' }];
  for (const who of strangers) {
    for (const what of ['start', 'finish', 'write', 'drop']) assert.equal((await ask('/api/voice/' + what, { ...json, ...who }, start)).status, 403);
    assert.equal((await ask(`/api/voice?id=${id}&at=0`, { ...bytes, ...who }, data)).status, 403);
    assert.equal((await ask('/api/voice?id=' + id, who)).status, 403);
  }
  assert.equal((await ask('/api/voice/start', { ...json, origin: 'http://evil.example' }, start)).status, 403);
  assert.equal((await ask(`/api/voice?id=${id}&at=0`, { ...bytes, 'content-type': 'text/plain' }, data)).status, 403, 'a form could send this');
  assert.deepEqual(tapes.list(), []);

  assert.equal((await ask('/api/order', json, '{}')).status, 412, 'an order from such a page is refused');
  assert.deepEqual(await Promise.all(strangers.map((who) => ask('/api/decision/answer', { ...json, ...who }, '{}').then((r) => r.status))), [403, 403, 403, 403]);
  assert.equal((await ask('/api/decision/answer', json, '{}')).status, 404, 'the answer reached the action, not the map-version gate');
  assert.equal((await ask('/api/decision/dismiss', json, '{}')).status, 412);
  assert.equal((await ask('/api/voice/start', json, start)).status, 200);
  assert.equal((await ask(`/api/voice?id=${id}&at=0`, bytes, data)).status, 200);
  for (const what of ['write', 'drop']) assert.equal((await ask('/api/voice/' + what, json, JSON.stringify({ id: what === 'write' ? id : newId() }))).status, 200);
  assert.equal((await ask(`/api/voice?id=${id}&at=0`, bytes, Buffer.alloc(MAX_PART + 2))).status, 413);
  assert.equal(JSON.parse((await ask('/api/state', {})).body).recordings[0].size, data.length);
  const back = await ask('/api/voice?id=' + id, {});
  assert.deepEqual([back.type, back.body.toString('latin1', 0, 4), back.body.readUInt32LE(40), hash(back.body.subarray(44))], ['audio/wav', 'RIFF', data.length, hash(data)]);
  assert.equal((await ask('/api/voice?id=' + newId(), {})).status, 404);
  assert.equal((await ask('/api/voice/list', json, '{}')).status, 404, 'nothing else of it can be called');
  read = () => EXACT;
  await finish(id, data);
  await tapes.write({ id, again: true });
  tapes.used({ ids: [id], words: EXACT, to: 'Keystone' });
  assert.equal((await ask('/api/voice?id=' + id, {})).status, 404);
  const gone = await ask('/api/voice/start', json, JSON.stringify({ id, compares: true }));
  assert.deepEqual(JSON.parse(gone.body).deletion, { size: data.length, sum: crc32(data) });
});

// ---- The page's side

/** A browser's storage. It outlives its pages. full: it keeps no more pieces. */
function device() {
  const notes = new Map(), pieces = new Map(), held = new Map(), locks = new Map(), store = new Map();
  const d = {
    notes, pieces, full: false,
    keep: { get: (k) => JSON.parse(store.get(k) ?? null), set: (k, v) => void store.set(k, JSON.stringify(v)), remove: (k) => void store.delete(k), keys: (p) => [...store.keys()].filter((k) => k.startsWith(p)) },
    /** One page. `dead` is set when it is killed: nothing it does counts any more. */
    page(api, more = {}) {
      const page = { dead: false }, alive = () => (page.dead ? new Promise(() => {}) : null);
      const wrap = (fn) => async (...all) => { await alive(); const r = await fn(...all); await alive(); return r; };
      const shelf = {
        notes: wrap(async () => (d.hangs ? new Promise(() => {}) : [...notes.values()])),
        add: wrap(async (note, list) => {
          if (d.hangs) return new Promise(() => {});
          if (d.full) return false;
          notes.set(note.id, note);
          pieces.set(note.id, [...(pieces.get(note.id) ?? []), ...list]);
          return true;
        }),
        length: wrap(async (id) => { const last = pieces.get(id)?.at(-1); return last ? last.from + last.samples.length : 0; }),
        read: wrap(async (id) => pieces.get(id) ?? []),
        remove: wrap(async (id) => { if (d.hangs) return new Promise(() => {}); notes.delete(id); pieces.delete(id); }),
      };
      const alone = async (name, work) => {
        while (locks.get(name) && !locks.get(name).dead) await sleep(2);
        await alive();
        locks.set(name, page);
        try { await work(); } finally { if (locks.get(name) === page) locks.delete(name); }
      };
      const it = createRecordings({ shelf, keep: d.keep, api: Object.fromEntries(Object.entries(api).map(([k, fn]) => [k, wrap(fn)])), alone, changed() {}, newId, now: () => clock, paceMs: 1, retryMs: 5, ...more });
      return Object.assign(page, { it });
    },
  };
  return d;
}
let line; // what happens to a request: 'up', 'down', or 'deaf' when the answer gets lost
const api = {};
for (const what of ['start', 'finish', 'write', 'drop']) api[what] = (body) => over(() => tapes[what](body));
api.part = (id, at, samples) => over(() => tapes.take(id, at, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)));
api.sound = async (id) => [new Int16Array(new Uint8Array(await kept(id)).buffer)];
async function over(ask) {
  if (line === 'down') throw new Error('Nobody there');
  const answer = await ask();
  if (line === 'deaf') throw new Error('Nobody there');
  return answer;
}
beforeEach(() => { line = 'up'; });
const speech = (seconds) => new Int16Array(new Uint8Array(sound(seconds)).buffer);
/** Speaks in tenths of a second, and calls `at` before each. */
async function speak(tape, samples, at = () => {}) {
  for (let i = 0; i < samples.length; i += 1600) {
    await at(i / 16_000);
    tape.add(samples.subarray(i, i + 1600));
    await sleep(0);
  }
}
const same = async (id, samples) => assert.equal(hash(await kept(id)), hash(Buffer.from(samples.buffer)));

test('a state poll missing a new recording does not discard its incoming final transcript', async () => {
  read = () => EXACT;
  const id = await record(sound(1));
  await tapes.settled();
  const final = tapes.list()[0];
  const pending = Promise.withResolvers(), reading = Promise.withResolvers();
  let requests = 0;
  const { it } = device().page({ ...api, write: async () => {
    if (++requests === 1) return { ...final, done: false, text: '' };
    reading.resolve();
    return pending.promise;
  } });
  await it.hear([]);
  const written = it.write(id, false);
  await reading.promise;
  await it.hear([]); // neither list has ever seen it, even though write already answered once
  pending.resolve(final);
  assert.equal((await written)?.text, EXACT);
});

test('a recording that appears and disappears during write, or is explicitly deleted, stays gone', async () => {
  read = () => EXACT;
  const id = await record(sound(1));
  await tapes.settled();
  const final = tapes.list()[0];
  for (const action of ['list', 'drop']) {
    const pending = Promise.withResolvers(), reading = Promise.withResolvers();
    const { it } = device().page({ ...api, write: async () => { reading.resolve(); return pending.promise; } });
    await it.hear([]);
    const written = it.write(id, false);
    await reading.promise;
    if (action === 'list') {
      await it.hear([final]);
      await it.hear([]);
    } else await it.drop(id);
    pending.resolve(final);
    assert.equal(await written, null, action);
    assert.equal(it.has(id), false, action);
  }
});

test('a dictation survives a line that breaks, answers that get lost and servers that die', async () => {
  const phone = device(), { it } = phone.page(api), said = speech(60), tape = it.begin({ box: 'order:town-1', name: 'Keystone' });
  await speak(tape, said, (second) => {
    if (second % 1) return;
    line = ['up', 'down', 'deaf', 'up'][second % 4];
    if (second % 5 === 0) open();
  });
  await tape.end();
  assert.equal(it.all()[0].seconds, 60);
  line = 'up';
  const words = await it.words(tape.ids[0]);
  assert.deepEqual([words.done, words.whole], [true, true]);
  await same(tape.ids[0], said);
  await until(() => !phone.notes.size && !phone.pieces.size); // the device forgets it once the server has all of it
});

test('a storage that hangs keeps nothing from the server, and a server that hangs nothing from the storage', async () => {
  const phone = device(), lateMs = 40, { it } = phone.page(api, { lateMs }), said = speech(4), of = { box: 'order:town-1', name: '' };
  phone.hangs = true;
  it.hear([]);
  const tape = it.begin(of), id = tape.ids[0], look = (id) => it.all().find((r) => r.id === id);
  await speak(tape, said);
  tape.flush();
  await until(() => tapes.list()[0]?.size === said.length * 2); // while the player is still speaking
  await until(() => !look(id).device && look(id).server && look(id).safe && !it.fragile()); // once its answer is back
  tape.end();
  assert.equal((await it.words(id)).done, true);
  await same(id, said);

  phone.hangs = false;
  const slow = { ...api, start: () => new Promise(() => {}) }, other = device(), page = other.page(slow, { lateMs }).it, second = page.begin(of);
  await speak(second, said);
  second.flush();
  await until(() => !page.all()[0].server && page.all()[0].device && page.all()[0].safe);
  assert.equal(hash(Buffer.from(cutOut(other.pieces.get(second.ids[0]), 0, said.length).buffer)), hash(Buffer.from(said.buffer)));

  const third = device(), alone = third.page(slow, { lateMs }).it;
  third.hangs = true;
  await speak(alone.begin(of), said);
  await until(() => !alone.all()[0].safe);
  assert.equal(alone.fragile(), true, 'nobody has confirmed it');
});

test('a recording that gets too long goes on as another one, without a gap', async () => {
  const phone = device(), { it } = phone.page(api, { longest: SECOND }), said = speech(3.5), tape = it.begin({ box: 'order:town-1', name: 'Keystone' });
  await speak(tape, said);
  tape.end();
  assert.equal(tape.ids.length, 4);
  for (const id of tape.ids) await it.words(id);
  assert.equal(hash(Buffer.concat(await Promise.all(tape.ids.map(kept)))), hash(Buffer.from(said.buffer)));
  assert.deepEqual(it.all().map((r) => [r.box, r.live]), tape.ids.map(() => ['order:town-1', false]));
});

test('an older server that knows no recordings does not make them look deleted', async () => {
  const phone = device(), said = speech(2), Unknown = Object.assign(Error('Unknown action'), { status: 404 });
  let old = false;
  const { it } = phone.page(Object.fromEntries(Object.entries(api).map(([what, ask]) => [what, async (...all) => { if (old) throw Unknown; return ask(...all); }])));
  await it.hear([]);
  const tape = it.begin({ box: 'order:town-1', name: '' }), [id] = tape.ids;
  await speak(tape, said);
  tape.end();
  await it.words(id);
  await it.hear(tapes.list());
  old = true;
  await it.hear(undefined);
  const waits = it.write(id, false);
  assert.equal(await Promise.race([waits, sleep(60, 'still waiting')]), 'still waiting');
  old = false;
  assert.equal((await waits).done, true);
});

test('a page that dies leaves all but the last moment, and the next page brings it home', async () => {
  for (const lineThen of ['up', 'down']) {
    line = lineThen;
    const phone = device(), first = phone.page(api), said = speech(10), tape = first.it.begin({ box: 'ask:scout-1', name: 'your scout' });
    await speak(tape, said, (second) => { if (second === 7) first.dead = true; });
    line = 'up';
    const next = phone.page(api);
    await next.it.hear(tapes.list());
    await until(() => tapes.list().find((r) => r.id === tape.ids[0])?.whole);
    const there = await kept(tape.ids[0]);
    assert.ok(there.length >= 6.5 * SECOND, there.length / SECOND + ' s of 7');
    assert.equal(hash(there), hash(Buffer.from(said.buffer).subarray(0, there.length)));
  }
});

test('when neither the device nor the server confirms, it is told within two seconds, and what is recovered is not called complete', async () => {
  const phone = device(), first = phone.page(api), said = speech(3), of = { box: 'order:town-1', name: '' }, tape = first.it.begin(of), [id] = tape.ids;
  await speak(tape, said.subarray(0, 16_000));
  tape.flush();
  await until(() => phone.pieces.get(id)?.reduce((n, p) => n + p.samples.length, 0) === 16_000);
  [phone.hangs, line] = [true, 'down'];
  const from = Date.now();
  await speak(tape, said.subarray(16_000));
  await until(() => !first.it.all()[0].safe);
  assert.ok(Date.now() - from < 2000, Date.now() - from + ' ms');
  first.dead = true;
  [phone.hangs, line] = [false, 'up'];

  const next = phone.page(api);
  await next.it.hear(tapes.list());
  await until(() => tapes.list().find((r) => r.id === id)?.whole);
  await next.it.hear(tapes.list());
  assert.equal(next.it.all()[0].cut, true);
  open();
  assert.equal(tapes.list()[0].cut, true, 'also after a restart');

  const stopped = next.it.begin(of);
  await speak(stopped, said);
  stopped.end();
  await next.it.words(stopped.ids[0]);
  assert.equal(tapes.list().find((r) => r.id === stopped.ids[0]).cut, false);
});

test('a page that is hidden again and again, also with nothing new to keep, goes on afterwards', async () => {
  const phone = device(), { it } = phone.page(api), said = speech(3), tape = it.begin({ box: 'order:town-1', name: '' });
  await tape.flush();
  await speak(tape, said, async () => {
    await tape.flush();
    await tape.flush();
  });
  await tape.end();
  await it.words(tape.ids[0]);
  await same(tape.ids[0], said);
});

test('two pages: one looks after a recording, the other sees it, and takes over when that page is gone', async () => {
  const phone = device(), one = phone.page(api), two = phone.page(api), said = speech(4), tape = one.it.begin({ box: 'order:town-1', name: '' });
  await speak(tape, said);
  await two.it.hear(tapes.list());
  assert.deepEqual([one.it.all()[0].live, two.it.all()[0].live, two.it.all()[0].elsewhere], [true, false, true]);
  const mine = two.it.begin({ box: 'order:town-1', name: '' }), other = speech(2);
  await speak(mine, other);
  await mine.end();
  await two.it.words(mine.ids[0]);
  await same(mine.ids[0], other);
  await tape.flush();
  one.dead = true;
  await until(() => tapes.list().find((r) => r.id === tape.ids[0]).whole);
  await same(tape.ids[0], said);
});

test('a new recording never touches an older one that nobody could send', async () => {
  line = 'down';
  const { it } = device().page(api), sounds = [speech(2), speech(3)], made = [];
  for (const said of sounds) {
    const tape = it.begin({ box: 'order:town-1', name: '' });
    await speak(tape, said);
    await tape.end();
    made.push(tape.ids[0]);
  }
  assert.deepEqual(it.all().map((r) => [r.id, r.seconds, r.away]), [[made[0], 2, true], [made[1], 3, true]]);
  assert.equal(hash(Buffer.concat((await it.sound(made[0])).map((p) => Buffer.from(p.buffer)))), hash(Buffer.from(sounds[0].buffer)), 'it can be heard meanwhile');
  line = 'up';
  await Promise.all(made.map((id) => it.words(id)));
  for (const [i, id] of made.entries()) await same(id, sounds[i]);
});

test('a browser without room still sends, and a server without room leaves it on the device', async () => {
  const phone = device(), { it } = phone.page(api), said = speech(4), tape = it.begin({ box: 'order:town-1', name: '' });
  phone.full = true;
  await speak(tape, said);
  assert.deepEqual([it.all()[0].safe, it.fragile()], [true, false], 'the server has it');
  await tape.end();
  await it.words(tape.ids[0]);
  await same(tape.ids[0], said);
  assert.equal(it.fragile(), false);

  phone.full = false;
  free = 1e9;
  const next = it.begin({ box: 'order:town-1', name: '' });
  await speak(next, said);
  await next.end();
  await until(() => it.all().find((r) => r.id === next.ids[0]).trouble);
  assert.match(it.all().find((r) => r.id === next.ids[0]).trouble, /nearly full/);
  assert.equal(it.all().find((r) => r.id === next.ids[0]).device, true);
  phone.full = true;
  const only = it.begin({ box: 'order:town-1', name: '' });
  await speak(only, said);
  await only.end();
  assert.equal(it.fragile(), true, 'nobody else has this one');
  [free, phone.full] = [500e9, false];
  await Promise.all([next, only].map(({ ids }) => it.words(ids[0])));
  await same(next.ids[0], said);
  await same(only.ids[0], said);
});

test('deleting works without a line, and also for a recording that is still on its way', async () => {
  line = 'down';
  const phone = device(), first = phone.page(api), tape = first.it.begin({ box: 'order:town-1', name: '' });
  await speak(tape, speech(2));
  await tape.end();
  await first.it.drop(tape.ids[0]);
  assert.deepEqual([first.it.all(), phone.notes.size, phone.pieces.size], [[], 0, 0]);
  first.dead = true;
  line = 'up';
  const next = phone.page(api).it;
  await next.hear(tapes.list());
  await until(() => !phone.keep.keys('voice:').length);
  assert.equal(tapes.start({ id: tape.ids[0], age: 0, box: '', name: '' }).dropped, true);
});


test('an offline device forgets an exact copy and an older prefix of a delivered recording without uploading either', async () => {
  read = () => EXACT;
  const data = speech(2), pcm = Buffer.from(data.buffer), id = await record(pcm);
  await tapes.settled();
  tapes.used({ ids: [id], words: EXACT, to: 'Iona' });
  open();
  for (const samples of [data, data.subarray(0, 16_000)]) {
    let uploaded = 0;
    const phone = device(), page = phone.page({ ...api, part: async (...args) => { uploaded++; return api.part(...args); } }).it;
    phone.notes.set(id, { id, at: clock, box: 'order:town-1', name: 'Keystone', ended: true });
    phone.pieces.set(id, [{ from: 0, samples }]);
    await page.hear(tapes.list());
    await until(() => !phone.notes.size && !phone.pieces.size);
    assert.deepEqual([page.all(), tapes.list(), uploaded], [[], [], 0]);
  }
});

for (const length of ['longer', 'same length']) test(`a ${length} copy of different sound is recovered in full as another recording`, async () => {
  read = () => EXACT;
  const original = speech(1), samples = length === 'longer' ? speech(6) : speech(1), pcm = Buffer.from(original.buffer), id = await record(pcm);
  if (length === 'longer') samples.set(original);
  await tapes.settled();
  tapes.used({ ids: [id], words: EXACT, to: 'Iona' });
  open();
  const phone = device();
  phone.notes.set(id, { id, at: clock, box: 'order:town-1', name: 'Keystone', ended: true });
  phone.pieces.set(id, [{ from: 0, samples }]);
  // Roll back before the device returns. A bare "dropped" is not enough to discard different sound.
  const prior = phone.page({ ...api, start: async () => ({ received: 0, whole: false, dropped: true }) });
  await prior.it.hear(tapes.list());
  await until(() => prior.it.all()[0]?.trouble);
  assert.equal(phone.pieces.get(id)[0].samples.length, samples.length);
  prior.dead = true;
  // Lose the browser before the first part's acknowledgement, then resume under the same new ID.
  const first = phone.page({ ...api, part: async (...args) => { await api.part(...args); first.dead = true; } });
  await first.it.hear(tapes.list());
  await until(() => first.dead);
  const [begun] = tapes.list();
  assert.notEqual(begun.id, id);
  const next = phone.page(api).it;
  await next.hear(tapes.list());
  await until(() => tapes.list()[0]?.whole && !phone.notes.size && !phone.pieces.size);
  await tapes.settled();
  await next.hear(tapes.list());
  assert.deepEqual(tapes.list().map((r) => [r.id, r.size, r.partly, r.box]), [[begun.id, samples.byteLength, null, 'order:town-1']]);
  assert.deepEqual(next.all().map((r) => r.id), [begun.id]);
  assert.equal((await next.words(begun.id)).done, true);
  await same(begun.id, samples);
  await assert.rejects(kept(id), { code: 'ENOENT' });
});

test('a microphone of any rate becomes 16 kHz without losing, adding or bending anything', () => {
  for (const rate of [8000, 16_000, 24_000, 44_100, 48_000, 96_000]) {
    const seconds = 3, tone = (hz) => Float32Array.from({ length: rate * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
    const hear = (samples) => {
      const out = [], ear = new Ear(rate, (block) => out.push(...block));
      for (let at = 0; at < samples.length; at += 128) ear.hear(samples.subarray(at, at + 128)); // as the audio thread brings them
      ear.end();
      return out;
    };
    const out = hear(tone(1000)), want = (i) => 0.5 * 32767 * Math.sin((2 * Math.PI * 1000 * i) / 16_000);
    assert.ok(Math.abs(out.length - 16_000 * seconds) <= 2, `${rate}: ${out.length} samples`);
    let worst = 0;
    for (let i = 200; i < out.length - 200; i++) worst = Math.max(worst, Math.abs(out[i] - want(i)));
    assert.ok(worst < 60, `${rate}: off by ${worst}`);
    // What 16 kHz cannot hold must not come back as another tone.
    if (rate > 24_000) assert.ok(Math.max(...hear(tone(11_000)).slice(200, -200).map(Math.abs)) < 60, `${rate}: a high tone is heard as a low one`);
  }
});
