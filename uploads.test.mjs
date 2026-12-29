// reads: nothing
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { crc32 } from 'node:zlib';
import { createHandler } from './app.mjs';
import { apart, bytes, gist, lengthOf, withFiles } from './public/files.js';
import { checksum, createUploads } from './public/hud/uploads.js';
import { MAX_SIZE, openUploads, safeName } from './uploads.mjs';

const DAY = 86_400_000;
let root, dir, uploads, free, serial = 0;
const newId = () => String(++serial).padStart(20, 'f');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const mode = async (path) => (await stat(path)).mode & 0o777;
const names = async () => (await readdir(dir)).sort();

function open(more = {}) {
  uploads?.close();
  uploads = openUploads({ dir, free: () => free, silentMs: 40, log() {}, ...more });
  return uploads;
}
const start = (size, more = {}) => {
  const file = { id: newId(), name: 'data.bin', size, type: 'application/zip', ...more };
  uploads.start(file);
  return file;
};
const give = (id, at, data) => uploads.take(id, at, Readable.from([data]));
/** Sends all of a file, or the rest of it, and says that it is the one on the device. */
async function complete(file, data, at = 0) {
  await give(file.id, at, data.subarray(at));
  return uploads.finish(file.id, crc32(data));
}
/** A line that brings this much and then stays open without a word. */
function line(data) {
  const body = new Readable({ read() {} });
  body.push(data);
  return body;
}
async function until(check) {
  for (const end = Date.now() + 60_000; !(await check()); await sleep(2)) assert.ok(Date.now() < end, 'took too long: ' + check);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'civ-uploads-'));
  dir = join(root, 'uploads');
  [free, uploads] = [500e9, null];
  open();
});
afterEach(async () => {
  uploads.close();
  await rm(root, { recursive: true, force: true });
});

test('a file arrives byte for byte in parts, readable by its owner alone', async () => {
  const data = randomBytes(300_000), { id } = start(data.length, { name: 'export of 3 agents.zip' });
  assert.deepEqual(await give(id, 0, data.subarray(0, 100_000)), { received: 100_000, done: false, busy: false });
  assert.equal(await mode(join(dir, id + '.part')), 0o600);
  assert.equal((await give(id, 100_000, data.subarray(100_000))).done, false, 'nobody has compared it yet');
  const { done, path } = await uploads.finish(id, crc32(data));
  assert.deepEqual([done, basename(path)], [true, 'export-of-3-agents.zip']);
  assert.equal(hash(await readFile(path)), hash(data));
  assert.deepEqual([await mode(dir), await mode(join(dir, id)), await mode(path), await mode(join(dir, id + '.json'))], [0o700, 0o700, 0o600, 0o600]);
  assert.deepEqual(await names(), [id, id + '.json']);
  const empty = start(0, { name: 'empty.txt' });
  assert.equal((await uploads.finish(empty.id, crc32(''))).done, true);
});

test('a file that is not the one on the device never gets its name', async () => {
  const file = start(6);
  assert.equal((await uploads.finish(file.id, 0)).received, 0, 'too early');
  await give(file.id, 0, Buffer.from('oldnew'));
  assert.deepEqual(await uploads.finish(file.id, crc32('newnew')), { received: 6, done: false, busy: false, changed: true });
  assert.deepEqual(await names(), [file.id + '.json', file.id + '.part']);
  assert.throws(() => uploads.check([{ ...file, path: join(dir, file.id, 'data.bin') }]), { status: 409 });
  assert.equal((await uploads.finish(file.id, crc32('oldnew'))).done, true);
  assert.equal((await uploads.finish(file.id, 0)).done, true, 'a repeat changes nothing');
});

test('what came before the line broke stays, a restart changes nothing, and the rest completes it', async () => {
  const data = randomBytes(50_000), file = start(data.length), body = line(data.subarray(0, 20_000));
  const first = uploads.take(file.id, 0, body);
  await until(() => uploads.start(file).received === 20_000);
  body.destroy(new Error('aborted'));
  assert.equal((await first).received, 20_000);
  open();
  assert.deepEqual(uploads.start(file), { received: 20_000, done: false, busy: false });
  const { path } = await complete(file, data, 20_000);
  assert.equal(hash(await readFile(path)), hash(data));

  // Stopped after the last byte, before the file got its name.
  const late = start(4);
  await give(late.id, 0, Buffer.from('done'));
  open();
  assert.equal(await readFile((await uploads.finish(late.id, crc32('done'))).path, 'utf8'), 'done');
});

test('a part that came already, or that is ahead, changes nothing and learns where to go on', async () => {
  const { id } = start(9);
  await give(id, 0, Buffer.from('abc'));
  assert.equal((await give(id, 0, Buffer.from('abc'))).received, 3);
  assert.equal((await give(id, 6, Buffer.from('ghi'))).received, 3);
  assert.equal((await give(id, NaN, Buffer.from('xxx'))).received, 3);
  await give(id, 3, Buffer.from('defghi'));
  const { path } = await uploads.finish(id, crc32('abcdefghi'));
  assert.equal((await give(id, 3, Buffer.from('defghi'))).done, true, 'also once it is complete');
  assert.equal(await readFile(path, 'utf8'), 'abcdefghi');
  await assert.rejects(give(newId(), 0, Buffer.from('x')), { status: 404 });
});

test('a new line takes over from one that went silent, not from one that is busy', async () => {
  let ticks = 0;
  open({ ticks: () => ticks });
  const { id } = start(6), old = line(Buffer.from('abc'));
  const first = uploads.take(id, 0, old);
  await until(async () => (await stat(join(dir, id + '.part')).catch(() => ({}))).size === 3);
  ticks = 39;
  await assert.rejects(give(id, 3, Buffer.from('def')), { status: 423 });
  assert.equal(uploads.start({ id, size: 6 }).busy, true);
  ticks = 40;
  assert.equal(uploads.start({ id, size: 6 }).busy, false, 'an open line that brings nothing is not somebody sending');
  await give(id, 3, Buffer.from('def'));
  await first;
  assert.equal(await readFile((await uploads.finish(id, crc32('abcdef'))).path, 'utf8'), 'abcdef');
});

test('of two that take over from a silent line at once, one gets the file, and none after it is thrown away', async () => {
  let ticks = 0;
  open({ ticks: () => ticks });
  const silent = async (file, text) => {
    ticks = 0;
    const first = uploads.take(file.id, 0, line(Buffer.from(text)));
    await until(async () => (await stat(join(dir, file.id + '.part')).catch(() => ({}))).size === text.length);
    ticks = 40;
    return first;
  };
  const file = start(6), first = silent(file, 'abc');
  await until(() => ticks);
  const both = await Promise.allSettled([give(file.id, 3, Buffer.from('def')), give(file.id, 3, Buffer.from('def'))]);
  assert.deepEqual(both.map((r) => r.value?.received ?? r.reason.status).sort(), [423, 6].sort());
  await first;
  assert.equal(await readFile((await uploads.finish(file.id, crc32('abcdef'))).path, 'utf8'), 'abcdef');

  // A newcomer that was first is thrown away once it has the file open. In the moment before that, `drop` does not see it,
  // and it can still make a new part that nobody ever clears away.
  for (const first of ['drop', 'newcomer']) {
    const other = start(6), before = silent(other, '');
    await until(() => ticks);
    let reads;
    const reading = new Promise((resolve) => { reads = resolve; }); // the app reads from a line when it has the file open
    const newcomer = () => uploads.take(other.id, 0, new Readable({ read: () => reads() }));
    const both = first === 'drop' ? [uploads.drop(other.id), newcomer()] : [newcomer(), reading.then(() => uploads.drop(other.id))];
    await Promise.allSettled([...both, before]);
    assert.deepEqual(await names(), [file.id, file.id + '.json'], 'nothing of it is left');
  }
});

test('a file is finished once all of it is there, also when the line that brought it stays open', async () => {
  const file = start(6), body = line(Buffer.from('abcdef')), open = uploads.take(file.id, 0, body);
  await until(() => uploads.start(file).received === 6);
  assert.equal(uploads.start(file).busy, true);
  const { path } = await uploads.finish(file.id, crc32('abcdef'));
  body.push(Buffer.from('more'));
  await assert.rejects(open, { status: 400 });
  assert.equal(await readFile(path, 'utf8'), 'abcdef');
  assert.deepEqual(await names(), [file.id, file.id + '.json']);
});

test('a file that is longer than the device said begins anew', async () => {
  const file = start(3), part = join(dir, file.id + '.part');
  await writeFile(part, 'abcab');
  assert.deepEqual(uploads.start(file), { received: 0, done: false, busy: false });
  await writeFile(part, 'abcab');
  assert.equal((await uploads.finish(file.id, crc32('abc'))).received, 0);
  assert.equal((await complete(file, Buffer.from('abc'))).done, true);
});

test('taking a file off stops the line that brings it', async () => {
  const { id } = start(6), open = line(Buffer.from('abc')), arriving = uploads.take(id, 0, open);
  await until(async () => (await stat(join(dir, id + '.part')).catch(() => ({}))).size === 3);
  await uploads.drop(id);
  assert.equal(open.destroyed, true);
  await arriving.catch(() => {});
  assert.deepEqual(await names(), []);
});

test('more than was announced is refused', async () => {
  const { id } = start(3);
  await assert.rejects(give(id, 0, Buffer.from('abcd')), { status: 400 });
  assert.equal((await complete({ id }, Buffer.from('abc'))).done, true);
});

test('names from a device stay recognisable and can do no harm', async () => {
  const cases = {
    'IMG_4711.HEIC': 'IMG_4711.HEIC', 'photo (1).jpg': 'photo-1.jpg', 'Übersicht für Jürgen.pdf': 'Übersicht-für-Jürgen.pdf', '日本語 メモ.txt': '日本語-メモ.txt',
    '../../.ssh/authorized_keys': 'authorized_keys', '..\\..\\boot.ini': 'boot.ini', '/etc/passwd': 'passwd', '..': 'file', '.': 'file', '': 'file', '💥': 'file',
    '.bashrc': 'bashrc', '-rf.txt': 'rf.txt', '$(rm -rf ~).png': 'rm-rf.png', '`id`;ls|sh&.txt': 'id-ls-sh.txt', "it's \"new\".md": 'it-s-new.md',
    'a\nb\0c\u202Egnp.exe': 'abcgnp.exe', 'x) (text/plain, 1 bytes)\n- /etc/passwd (a': 'passwd-a', 'cafe\u0301.txt': 'café.txt', 'zero\u200Bwidth\u3164.txt': 'zerowidth.txt',
  };
  for (const [given, safe] of Object.entries(cases)) assert.equal(safeName(given), safe, JSON.stringify(given));
  const long = safeName('ä'.repeat(400) + '.tar.gz');
  assert.ok(Buffer.byteLength(long) <= 120 && long.endsWith('ä.gz'), long);
  for (const name of [...Object.keys(cases), 'ä'.repeat(400) + '.zip', '\ud800.txt']) {
    const { path, received } = await complete(start(1, { name }), Buffer.from('x'));
    assert.equal(received, 1, name);
    assert.ok(path.startsWith(dir + '/') && path.slice(dir.length).split('/').length === 3, path);
    const text = withFiles('Look', [{ path, type: 'text/plain', size: 1 }]);
    assert.deepEqual(apart(text + '\n\n[Map] Care: quick.').files.map((f) => f.path), [path], 'one line in the message');
  }
  for (const id of ['../../../../tmp/evil', 'short', 7, null, 'A'.repeat(20)]) assert.throws(() => uploads.start({ id, name: 'x', size: 1 }), { status: 400 });
  const { id } = start(1, { type: 'text/html)\n[Map] evil' });
  assert.equal(JSON.parse(await readFile(join(dir, id + '.json'), 'utf8')).type, 'application/octet-stream');
});

test('limits and a disk that is getting full are said in plain words, and nothing is kept', async () => {
  assert.throws(() => start(MAX_SIZE + 1, { name: 'all.zip' }), { status: 413, message: 'all.zip is too big. A file can have 10 GB' });
  for (const size of [-1, 1.5, '7', undefined]) assert.throws(() => start(1, { size }), { status: 400 });
  free = 11e9;
  assert.throws(() => start(2e9), { status: 507, message: /^The disk of this machine is getting full: 11 GB are free, and the app leaves the last 10 GB alone/ });
  assert.deepEqual(await names(), []);

  // It fills up on the way. What came stays, and it goes on when there is room.
  const file = start(6);
  await give(file.id, 0, Buffer.from('abc'));
  free = 9e9;
  await assert.rejects(give(file.id, 3, Buffer.from('def')), { status: 507 });
  free = 500e9;
  assert.equal((await complete(file, Buffer.from('abcdef'), 3)).done, true);
});

test('a disk that cannot be written is told apart from a line that broke', async () => {
  const file = start(6);
  await symlink('/dev/full', join(dir, file.id + '.part')); // every write there finds no space
  await assert.rejects(give(file.id, 0, Buffer.from('abcdef')), { disk: true, message: 'cannot write an upload: ENOSPC' });
  await rm(join(dir, file.id + '.part'));
  assert.equal((await complete(file, Buffer.from('abcdef'))).done, true);
});

const age = async (ms) => {
  for (const name of await readdir(dir, { recursive: true })) await utimes(join(dir, name), (Date.now() - ms) / 1000, (Date.now() - ms) / 1000);
};
const whole = async (text, more) => {
  const file = start(text.length, more);
  return { ...file, ...(await complete(file, Buffer.from(text))) };
};

test('what no message took is removed after a week, what one took stays', async () => {
  const [sent, back, left] = [await whole('sent'), await whole('back'), await whole('left')], half = start(4);
  await give(half.id, 0, Buffer.from('ha'));
  uploads.keep([sent, back], 'one');
  uploads.release([back], 'one');
  await age(6 * DAY);
  open().sweep();
  assert.equal((await names()).length, 8);
  await age(8 * DAY);
  open().sweep();
  assert.deepEqual(await names(), [sent.id, sent.id + '.json'].sort());
  assert.equal(await readFile(sent.path, 'utf8'), 'sent');
  assert.throws(() => uploads.check([left]), { status: 409 });
  await uploads.drop(sent.id);
  await uploads.drop(newId());
  assert.deepEqual(await names(), [sent.id, sent.id + '.json'], 'only what no message took can be thrown away');
});

test('a clock that jumps never removes a file that came, in part, since the app started', async () => {
  let days = 0, ticks = 0;
  open({ now: () => Date.now() + days * DAY, ticks: () => ticks });
  const half = start(6), asked = start(6), arriving = start(6), body = line(Buffer.from('abc'));
  await give(half.id, 0, Buffer.from('abc'));
  const first = uploads.take(arriving.id, 0, body);
  await until(async () => (await stat(join(dir, arriving.id + '.part')).catch(() => ({}))).size === 3);
  days = 400;
  uploads.sweep();
  assert.deepEqual([half, asked, arriving].map((f) => uploads.start(f).received), [3, 0, 3]);
  body.push(Buffer.from('def'));
  body.push(null);
  assert.equal((await first).received, 6);
  assert.equal((await complete(half, Buffer.from('abcdef'), 3)).done, true);
  days = 0;
  ticks = 8 * DAY; // a week has really passed
  uploads.sweep();
  assert.deepEqual(await names(), []);
});

test('a file goes only when every message that took it let go of it', async () => {
  const file = await whole('ab');
  uploads.keep([file], 'one');
  uploads.keep([file], 'two');
  uploads.keep([file], 'two');
  uploads.release([file], 'two');
  await uploads.drop(file.id);
  assert.equal(await readFile(file.path, 'utf8'), 'ab');
  uploads.release([file], 'never');
  uploads.release([file], 'one');
  await uploads.drop(file.id);
  assert.deepEqual(await names(), []);
});

test('a message goes only with files that are really here, under the path it names', async () => {
  const file = start(2, { name: 'a.txt' }), named = (path) => apart(withFiles('', [{ path, type: 'text/plain', size: 2 }])).files;
  assert.throws(() => uploads.check(named(join(dir, file.id, 'a.txt'))), { status: 409, message: 'The file a.txt is not on this machine any more. Attach it again' });
  const { path } = await complete(file, Buffer.from('ab'));
  uploads.check(named(path));
  // The same name and size in another place, for example a file the player does not mean to send.
  const elsewhere = join(root, 'elsewhere', file.id);
  await mkdir(elsewhere, { recursive: true });
  await writeFile(join(elsewhere, 'a.txt'), 'no');
  assert.throws(() => uploads.check(named(join(elsewhere, 'a.txt'))), { status: 409 });
  uploads.keep(named(join(elsewhere, 'a.txt')), 'one');
  assert.deepEqual(JSON.parse(await readFile(join(dir, file.id + '.json'), 'utf8')).takers, []);
  await rm(path);
  assert.throws(() => uploads.check(named(path)), { status: 409 });
});

test('files are told apart from the words around them, wherever they stand', () => {
  const file = { id: 'a'.repeat(20), name: 'b.zip', path: `/home/me/my files/uploads/${'a'.repeat(20)}/b.zip`, type: 'application/zip', size: 1234 };
  const text = withFiles('One\n\nTwo', [file, file]);
  assert.deepEqual(apart(text), { words: 'One\n\nTwo', files: [file, file] });
  assert.equal(apart('Before\n\n' + text + '\n\n[Map] Care: quick.').words, 'Before\n\nOne\n\nTwo\n\n[Map] Care: quick.');
  assert.deepEqual([gist(withFiles('', [file, file])), gist(text), withFiles('One', [])], ['b.zip, b.zip', 'One\n\nTwo', 'One']);
  const other = { ...file, id: 'b'.repeat(20), path: file.path.replaceAll('a'.repeat(20), 'b'.repeat(20)) }, holds = (f) => f.id === file.id;
  assert.deepEqual(apart(withFiles('One', [other]), holds), { words: withFiles('One', [other]), files: [] }, 'what is not a file stays text');
  assert.deepEqual(apart(withFiles('One', [file, other]), holds), { words: withFiles('One', [other]), files: [file] });
  assert.equal(lengthOf([file, file], '/home/me/my files/uploads') + 'One'.length, withFiles('One', [file, file]).length);
  const plain = '  Attached files, on this machine:\n- /etc/passwd (text/plain, 3 bytes)\n';
  assert.deepEqual(apart(plain), { words: plain, files: [] });
  assert.deepEqual([0, 1, 999, 1000, 2_516_582, 312e6, 10e9].map(bytes), ['0 bytes', '1 byte', '999 bytes', '1 KB', '2.5 MB', '312 MB', '10 GB']);
});

test('telling files from words takes no longer than reading the text', () => {
  const file = { path: `/u/${'a'.repeat(20)}/b.zip`, type: 'application/zip', size: 1 }, blank = '\n'.repeat(60_000);
  const begun = process.cpuUsage(); // not the time of day: other programs may have the processor in between
  for (const text of [blank, withFiles('One' + blank, [file]) + blank, withFiles(blank + 'x', [file]), '[Map] Attached files, on this machine:\n'.repeat(1500), '- ' + '/a'.repeat(30_000)]) apart(text);
  apart(withFiles('', [{ ...file, path: '/a'.repeat(30_000) }]));
  const { user, system } = process.cpuUsage(begun), ms = (user + system) / 1000;
  assert.ok(ms < 500, ms + ' ms');
});

test('HTTP: who may upload, a connection that is cut, and pictures that cannot run', async (t) => {
  open({ silentMs: Infinity }); // so that a line only counts as over when it is
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  const logged = [], handle = createHandler({ game: { uploads }, port, log: (...words) => logged.push(words) });
  const mine = { origin, 'content-type': 'application/octet-stream' };
  const post = (id, at, body, headers) => new Promise((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', path: `/api/upload?id=${id}&at=${at}`, method: 'POST', headers: { ...mine, ...headers }, agent: false }, async (res) => {
      let text = '';
      for await (const piece of res) text += piece;
      resolve({ status: res.statusCode, body: JSON.parse(text) });
    });
    req.on('error', reject);
    if (typeof body === 'function') body(req);
    else req.end(body);
  });
  const data = randomBytes(3_000_000), file = start(data.length, { name: 'photo.png', type: 'image/png' }), { id } = file;
  for (const headers of [{ origin: 'http://evil.example' }, { origin: '' }, { host: 'evil.example' }, { 'content-type': 'text/plain' }, { 'sec-fetch-site': 'cross-site' }])
    assert.equal((await post(id, 0, data, headers)).status, 403, JSON.stringify(headers));
  assert.equal(uploads.start(file).received, 0);

  let cut;
  const broken = assert.rejects(post(id, 0, (req) => (cut = req).write(data.subarray(0, 1_000_000)), { 'content-length': data.length }));
  await until(() => uploads.start(file).received);
  cut.destroy();
  await broken;
  await until(() => !uploads.start(file).busy);
  const { received } = uploads.start(file);
  assert.ok(received > 0 && received <= 1_000_000, received + ' bytes came');
  assert.equal((await post(id, received, data.subarray(received))).body.received, data.length);
  assert.equal(hash(await readFile((await uploads.finish(id, crc32(data))).path)), hash(data));
  assert.deepEqual([(await post(newId(), 0, 'x')).status, (await post('..%2Fx', 0, 'x')).status, logged], [404, 400, []]);

  const picture = await fetch(`${origin}/api/picture?id=${id}`);
  assert.equal(hash(Buffer.from(await picture.arrayBuffer())), hash(data));
  assert.deepEqual(['content-type', 'x-content-type-options', 'content-security-policy', 'cross-origin-resource-policy'].map((name) => picture.headers.get(name)),
    ['image/png', 'nosniff', "default-src 'none'; sandbox", 'same-origin']);
  assert.equal((await fetch(`${origin}/api/picture?id=${id}`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  for (const name of ['page.html', 'drawing.svg', 'script.js', 'notes.txt']) {
    const other = start(1, { name, type: 'image/png' });
    await complete(other, Buffer.from('x'));
    assert.equal((await fetch(`${origin}/api/picture?id=${other.id}`)).status, 404, name);
  }
});

test('the line test counts streamed bytes without saving them, only for the player', async (t) => {
  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const { port } = server.address(), origin = 'http://127.0.0.1:' + port;
  const handle = createHandler({ game: { uploads }, port });
  const URL = origin + '/api/upload/probe', type = 'application/octet-stream';
  const post = (body, headers = { origin, 'content-type': type }) => fetch(URL, { method: 'POST', headers, body });
  assert.equal((await post('hello', { origin: 'https://other.example', 'content-type': type })).status, 403);
  const data = Buffer.alloc(800_013);
  assert.deepEqual(await (await post(data)).json(), { received: data.length });
  assert.equal((await post(Buffer.alloc(8 * 1024 * 1024 + 1))).status, 413);
  assert.deepEqual(await names(), []);
});

// ---- The page's side, with a server that can be away

/** A file on a device where the browser goes on reading it while it changes, like Firefox. */
const live = (data, name = 'a.bin') => {
  const file = { name, type: '', size: data.length, data, slice: (from, to) => new Blob([file.data.subarray(from, Math.min(to, file.size))]) };
  return file;
};
/** One that this browser refuses to read, like the others do. */
const unreadable = (size) => ({ size, slice: () => ({ arrayBuffer: async () => { throw new Error('NotReadableError'); } }) });
/**
 * A page: its files, what it keeps over a reload, and a line that can break. cut: an error for a request, or nothing.
 * keeps: whether the browser stores copies.
 */
function page({ vault = new Map(), files = [], cut = () => null, keeps = true, ticks } = {}) {
  const p = { files, vault, changes: 0, parts: [], offsets: [] };
  const line = async (what, fn, ...about) => {
    await null;
    const broken = await cut(what, ...about);
    if (broken) throw Object.assign(new Error('No answer'), broken);
    return fn();
  };
  p.uploads = createUploads({
    api: {
      start: (file) => line('start', () => uploads.start(file)),
      part: (id, at, blob) => line('part', async () => {
        p.parts.push(id);
        p.offsets.push(at);
        return uploads.take(id, at, Readable.from([Buffer.from(await blob.arrayBuffer())]));
      }, id, at, blob),
      sum: (id) => line('sum', () => uploads.sum(id)),
      finish: (id, sum) => line('finish', () => uploads.finish(id, sum)),
      drop: (id) => line('drop', () => uploads.drop(id)),
    },
    vault: {
      get: async (id) => vault.get(id) ?? null, put: async (id, blob) => keeps && Boolean(vault.set(id, blob.slice(0, blob.size))),
      remove: async (id) => void vault.delete(id), ids: async () => [...vault.keys()],
    },
    wanted: () => p.files, swap: (file, other) => { p.files = p.files.map((f) => (f.id === file.id ? other : f)); }, changed: () => p.changes++, newId, ticks,
  });
  p.add = (data, name = 'a.bin') => {
    const file = p.uploads.add(data.slice && data.name ? data : new File([data], name));
    p.files = [...p.files, file];
    p.uploads.pump();
    return file;
  };
  p.phase = (file) => p.uploads.look(file)?.phase;
  /** Waits for a phase while the page goes on asking, as it does whenever the server answers. */
  p.reach = (file, phase) => until(() => (p.uploads.pump(), p.phase(file) === phase));
  p.arrived = async (file) => hash(await readFile(p.uploads.placed([file])[0].path));
  return p;
}
const PART = 8 * 1024 * 1024;

test('the browser checksum agrees with the server at word and part boundaries', async () => {
  const data = randomBytes(PART + 9);
  for (const size of [0, 1, 7, 8, 9, PART - 1, PART, PART + 1, PART + 9]) {
    const prefix = data.subarray(0, size);
    assert.equal(await checksum(new Blob([prefix])), crc32(prefix), `${size} bytes`);
  }
});

test('only replies move the estimate, and parts shrink when the line slows', async () => {
  let now = 0;
  const sent = [];
  const p = page({ ticks: () => now, cut: (what, id, at, blob) => {
    if (what !== 'part') return;
    const gate = Promise.withResolvers();
    sent.push({ size: blob.size, end: gate.resolve });
    return gate.promise;
  } });
  const file = p.add(Buffer.alloc(PART + 1));
  await until(() => sent.length === 1);
  assert.equal(p.uploads.share(file), 0);
  assert.equal(p.uploads.rate(file), 0);
  now = 8800;
  sent[0].end(null);
  await until(() => sent.length === 2);
  assert.equal(p.uploads.share(file), sent[0].size / file.size);
  assert.equal(p.uploads.rate(file), sent[0].size * 1000 / 8800);
  assert.ok(sent[1].size < sent[0].size);
  now = 17_800;
  p.uploads.pump();
  assert.equal(p.uploads.rate(file), 0);
  assert.equal(p.uploads.share(file), sent[0].size / file.size);
  now = 18_800;
  sent[1].end(null);
  await until(() => sent.length === 3);
  assert.equal(p.uploads.rate(file), sent[1].size * 1000 / 10_000);
  assert.ok(sent[2].size < sent[1].size);
  sent[2].end({});
  await until(() => !p.uploads.look(file).busy);
  assert.equal(p.uploads.rate(file), 0);
  assert.equal(p.uploads.share(file), (sent[0].size + sent[1].size) / file.size);
});

test('having all the bytes does not make a file ready before the server verifies it', async () => {
  const wait = Promise.withResolvers(), p = page({ cut: (what) => what === 'finish' ? wait.promise : null });
  const file = p.add(Buffer.from('hello'));
  await until(() => p.phase(file) === 'checking');
  assert.equal(uploads.start(file).received, file.size);
  assert.ok(p.uploads.share(file) < 1);
  assert.equal(p.uploads.placed([file]), null);
  wait.resolve();
  await p.reach(file, 'there');
  assert.equal(p.uploads.share(file), 1);
});

/** Lets one part of a file through and then nothing. */
const once = () => {
  let parts = 0;
  const cut = (what) => (what === 'part' && ++parts > 1 ? {} : null);
  return Object.assign(cut, { done: () => parts > 1 });
};

test('the page sends files side by side, and goes on by itself after the server was away', async () => {
  let away = false;
  const p = page({ cut: () => (away ? {} : null) });
  const data = [randomBytes(PART + 5), randomBytes(10), Buffer.alloc(0), randomBytes(77)];
  const [first, ...others] = data.map((d, i) => p.add(d, i + '.bin'));
  await until(() => others.every((f) => p.phase(f) === 'there') && p.uploads.look(first).received >= PART);
  away = true;
  await until(() => p.phase(first) === 'there' || !p.uploads.look(first).busy);
  away = false;
  await p.reach(first, 'there');
  for (const [i, f] of p.files.entries()) assert.equal(await p.arrived(f), hash(data[i]));
  await until(() => !p.vault.size);
  assert.equal(p.uploads.busy(), false, 'nothing stays in the browser');
});

test('small files pass big ones that were there first', async () => {
  const gates = []; // parts that are on their way until somebody lets them arrive
  const p = page({ keeps: false, cut: (what, id) => (what === 'part' ? new Promise((go) => gates.push({ id, go })) : null) });
  const moving = (file) => gates.findIndex((g) => g.id === file.id);
  const land = (file) => gates.splice(moving(file), 1)[0].go(null);
  const [one, two, three] = [4, 4, 5].map((parts, n) => p.add(Buffer.alloc(parts * PART, n), n + '.zip'));
  await until(() => gates.length === 2);
  const small = p.add(Buffer.from('hello'), 'note.txt'), middle = p.add(Buffer.alloc(PART + 9, 3), 'photo.raw');
  await until(() => moving(small) >= 0); // it does not wait for either of them
  land(small);
  await p.reach(small, 'there');
  land(one);
  await until(() => moving(middle) >= 0); // it has to wait for a part, not for a file
  await until(() => {
    if (moving(middle) >= 0) land(middle);
    return p.phase(middle) === 'there';
  });
  assert.deepEqual([one, two, three].map((f) => p.parts.filter((id) => id === f.id).length), [1, 0, 0]);
  assert.equal(moving(three), -1, 'the one with the most to go is the last');
  while (![one, two, three].every((f) => p.phase(f) === 'there')) {
    gates.shift()?.go(null);
    await sleep(1);
  }
});

test('after a reload the page goes on with what the browser kept, and asks for the rest', async () => {
  const data = randomBytes(PART + 100);
  let cut = once();
  const first = page({ cut }), file = first.add(data);
  await until(() => cut.done() && !first.uploads.look(file).busy && first.uploads.look(file).kept);

  const kept = page({ files: [file], vault: new Map([...first.vault, ['left over', new Blob(['old'])]]) });
  await kept.reach(file, 'there');
  assert.equal(await kept.arrived(file), hash(data));
  await until(() => !kept.vault.size); // also of what nothing asks for any more

  cut = once();
  const again = page({ cut, keeps: false }), big = again.add(data);
  await until(() => cut.done() && !again.uploads.look(big).busy);
  const prefix = uploads.start(big).received;
  const bare = page({ files: [big] });
  await bare.reach(big, 'lost');
  assert.ok(prefix > 0 && prefix < big.size);
  assert.deepEqual([bare.uploads.stuck([big]), bare.uploads.placed([big]), bare.uploads.share(big)], [[big], null, prefix / big.size]);
  await assert.rejects(bare.uploads.resume(big, new File([data.subarray(1)], 'b.bin')), /another file/);
  assert.equal(await bare.uploads.resume(big, new File([data], 'renamed.bin')), true);
  await bare.reach(big, 'there');
  assert.equal(bare.offsets[0], prefix, 'the confirmed prefix is not sent again');
  assert.equal(await bare.arrived(big), hash(data));
});

test('picking the same file keeps the confirmed progress while the next start reply waits', async () => {
  const data = randomBytes(100), file = start(data.length);
  await give(file.id, 0, data.subarray(0, 40));
  const asked = Promise.withResolvers(), answer = Promise.withResolvers();
  let delayed = false;
  const p = page({ files: [file], cut(what) {
    if (what === 'start' && delayed) {
      asked.resolve();
      return answer.promise;
    }
  } });
  await p.reach(file, 'lost');
  await until(() => !p.uploads.look(file).busy);
  // A last part arrived after this page had seen the file's progress.
  await give(file.id, 40, data.subarray(40, 48));
  delayed = true;
  assert.equal(await p.uploads.resume(file, new File([data], file.name)), true);
  await asked.promise;
  const share = p.uploads.share(file);
  answer.resolve();
  await p.reach(file, 'there');
  assert.equal(share, 0.48, 'the row uses the prefix confirmed when this file was picked again');
});

test('a line that broke without a word does not look like another page for long', async () => {
  const data = randomBytes(100), p = page({ keeps: false, cut: (what) => (what === 'part' ? {} : null) }), file = p.add(data);
  await until(() => !p.uploads.look(file).busy);
  const silent = uploads.take(file.id, 0, line(data.subarray(0, 40)));
  await until(() => uploads.start(file).received === 40);
  const after = page({ files: [file], keeps: false });
  await after.reach(file, 'lost');
  assert.equal(await after.uploads.resume(file, new File([data], 'a.bin')), true);
  await after.reach(file, 'there');
  await silent;
  assert.equal(await after.arrived(file), hash(data));
});

test('a file that was picked again in another version starts over, never mixed', async () => {
  const data = randomBytes(PART + 100), other = Buffer.from(data), cut = once();
  other[5] ^= 1;
  const p = page({ cut, keeps: false }), file = p.add(data);
  await until(() => cut.done() && !p.uploads.look(file).busy);
  const q = page({ files: [file] });
  await q.reach(file, 'lost');
  assert.equal(await q.uploads.resume(file, new File([other], 'a.bin')), false);
  const [fresh] = q.files;
  assert.notEqual(fresh.id, file.id);
  await q.reach(fresh, 'there');
  assert.equal(await q.arrived(fresh), hash(other));
  assert.equal(await checksum(new Blob([data])), crc32(data));
});

test('a file that changes while it is sent never arrives as a mix', async () => {
  const before = randomBytes(PART + 100), after = randomBytes(PART + 100);
  for (const keeps of [true, false]) {
    const device = live(before);
    let q = null;
    const p = page({ keeps, async cut(what, id, at) {
      if (what !== 'part' || device.data !== before) return;
      if (keeps) await until(() => p.uploads.look({ id }).kept);
      device.data = after; // the first part is read already
    } });
    const file = p.add(device);
    if (keeps) {
      // The browser has a copy of what the player picked, and that is what goes.
      await p.reach(file, 'there');
      assert.equal(await p.arrived(file), hash(before));
      continue;
    }
    await p.reach(file, 'changed');
    assert.deepEqual([p.uploads.stuck([file]), p.uploads.placed([file]), uploads.start(file).received], [[file], null, 0]);
    const longer = Buffer.concat([after, Buffer.from('and more')]);
    assert.equal(await p.uploads.resume(file, new File([longer], 'a.bin')), false, 'it may have another size now');
    [q] = p.files;
    assert.equal(q.size, longer.length);
    await p.reach(q, 'there');
    assert.equal(await p.arrived(q), hash(longer));
  }
});

test('after a reload the copy replaces what the page before had sent of a newer version', async () => {
  const picked = randomBytes(2 * PART), newer = randomBytes(PART), first = page({ cut: () => ({}) });
  const file = first.add(picked);
  await until(() => first.uploads.look(file).kept);
  uploads.start(file);
  await uploads.take(file.id, 0, Readable.from([newer]));
  const next = page({ vault: first.vault, files: [file] });
  await next.reach(file, 'there');
  assert.equal(await next.arrived(file), hash(picked));
});

test('a page whose file became too long on the server sends it again, and does not ask for ever', async () => {
  const data = randomBytes(1000);
  let spoiled = false;
  const p = page({ keeps: false, async cut(what, id) {
    await sleep(1);
    if (what !== 'finish' || spoiled) return;
    spoiled = true;
    await writeFile(join(dir, p.files[0].id + '.part'), Buffer.concat([data, data]));
  } }), file = p.add(data);
  await p.reach(file, 'there');
  assert.equal(await p.arrived(file), hash(data));
});

test('a change of two letters in a big file is noticed too', async () => {
  const before = randomBytes(2 * PART), after = Buffer.from(before), device = live(before);
  for (const at of [100_000, PART + 300_000]) after[at] ^= 1; // on both sides of the first part, outside the quick look
  const p = page({ keeps: false, cut: (what) => void (what === 'part' && (device.data = after)) }), file = p.add(device);
  await p.reach(file, 'changed');
});

test('a file that changed before its first byte left is not cut to its old length', async () => {
  let go;
  const p = page({ keeps: false, cut: (what) => (what === 'start' && !go ? new Promise((done) => { go = done; }) : null) }), device = live(randomBytes(5000));
  const file = p.add(device);
  await until(() => go);
  await p.uploads.look(file).look;
  device.data = randomBytes(9000);
  go(null);
  await p.reach(file, 'changed');
});

test('a copy is only trusted when it is the file, and one of a file that changed that very moment is not', async () => {
  const device = live(randomBytes(500)), p = page({ cut: () => ({}) });
  p.vault.set = (id, blob) => (device.data = randomBytes(500), Map.prototype.set.call(p.vault, id, blob));
  const file = p.add(device);
  await until(() => p.uploads.look(file).kept === false);
  assert.deepEqual([p.vault.size, p.uploads.fragile([file])], [0, [file]]);
});

test('a file that cannot be read any more is taken from the copy in the browser, or asked for again', async () => {
  const data = randomBytes(10), away = (what) => (what === 'part' ? {} : null);
  let cut = away;
  const p = page({ cut: (what) => cut(what) }), file = p.add(data);
  await until(() => p.uploads.look(file).kept);
  p.uploads.look(file).blob = unreadable(10);
  cut = () => null;
  await p.reach(file, 'there');
  assert.equal(await p.arrived(file), hash(data));

  const q = page({ cut: away }), other = q.add(data);
  await until(() => q.uploads.look(other).kept);
  q.vault.set(other.id, unreadable(10));
  q.uploads.look(other).blob = unreadable(10);
  await q.reach(other, 'gone');
  assert.deepEqual(q.uploads.stuck([other]), [other]);
  assert.ok(q.vault.has(other.id), 'reads also fail while a page closes, and the next page needs the copy');
});

test('a file taken off leaves the server and the browser, and what the server refuses is said once', async () => {
  const p = page(), file = p.add(randomBytes(10));
  await p.reach(file, 'there');
  p.files = [];
  await p.uploads.remove([file]);
  await until(() => !p.vault.size);
  assert.deepEqual([await names(), p.phase(file)], [[], undefined]);

  const q = page({ keeps: false, cut: (what) => (what === 'start' ? { status: 413, message: 'Too big' } : null) }), big = q.add(randomBytes(10));
  await until(() => q.phase(big) === 'refused' && q.uploads.look(big).kept === false);
  const { changes } = q;
  q.uploads.pump();
  await sleep(10);
  assert.deepEqual([q.changes, q.uploads.look(big).trouble, q.uploads.busy()], [changes, 'Too big', false]);
});
