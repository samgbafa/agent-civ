// reads: nothing
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createHandler } from './app.mjs';
import { MAX_PICTURES, openPictures, pictureOf } from './pictures.mjs';
import { picturesIn } from './public/hud/pyramid.js';
import { png } from './testing.mjs';

const DAY = 86_400_000;
let root, town, mine, clock, pictures;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'civ-pictures-'));
  await mkdir((town = join(root, 'town')));
  clock = Date.now();
  pictures = openPictures({ dir: join(root, 'pictures'), log() {}, now: () => clock });
  mine = pictures.folder('town-1');
});
afterEach(() => rm(root, { recursive: true, force: true }));

const take = (...sources) => pictures.take(sources.map((s) => `![x](<${s}>)`).join('\n'), [town, mine]);
const why = (source) => take(source)[0].why;

test('a picture is known by what is in it, and only the kinds that every browser draws count', () => {
  const b64 = (s) => Buffer.from(s, 'base64'), kinds = [
    ['png', 40, 30, png()],
    ['gif', 1, 1, b64('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')],
    ['jpg', 4, 2, b64('/9j/4AAQSkZJRgABAgAAAQABAAD//gARTGF2YzU4LjEzNC4xMDAA/9sAQwAIBAQEBAQFBQUFBQUGBgYGBgYGBgYGBgYGBwcHCAgIBwcHBgYHBwgICAgJCQkICAgICQkKCgoMDAsLDg4OEREU/8QATAABAQAAAAAAAAAAAAAAAAAAAAcBAQEAAAAAAAAAAAAAAAAAAAMFEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAAgAEAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AqgAV9//Z')],
    ['webp', 4, 2, b64('UklGRjAAAABXRUJQVlA4ICQAAABwAQCdASoEAAIAAgA0JZgCdAF1AAD+9tGu8wP87fiD9QSwAAA=')],
    ['avif', 4, 2, b64('AAAAHGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZgAAARNtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAE3AAEAAAAAAAAAGQAAACNpaW5mAAAAAAABAAAAFWluZmUCAAAAAAEAAGF2MDEAAAAAk2lwcnAAAABzaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMYXYxQ4EADAAAAAAUaXNwZQAAAAAAAAAEAAAAAgAAAChjbGFwAAAABAAAAAEAAAACAAAAAf////QAAAAC////8gAAAAIAAAAQcGl4aQAAAAADCAgIAAAAGGlwbWEAAAAAAAAAAQABBYGCA4SFAAAAIW1kYXQSAAoFGAQ7QhAyDhfwAABIAAAAsBKfXtUL')],
  ];
  for (const [ext, width, height, content] of kinds) {
    assert.deepEqual(pictureOf(content), { ext, width, height }, ext);
    assert.equal(pictureOf(content.subarray(0, -1)), null, ext + ' cut off');
  }
  const gif = kinds[1][3], frame = gif.subarray(gif.indexOf(0x2c), -1);
  assert.equal(pictureOf(Buffer.concat([gif.subarray(0, -1), frame, gif.subarray(-1)])), null, 'two frames');
  const animated = Buffer.from(kinds[4][3]);
  animated.write('avis', 8);
  assert.equal(pictureOf(animated), null, 'sequence');
  const avif = kinds[4][3], dimensions = avif.indexOf('ispe'), over = Buffer.from(avif);
  over.writeUInt32BE(30_000, dimensions + 8);
  over.writeUInt32BE(30_000, dimensions + 12);
  const padding = Buffer.alloc(66_000);
  padding.writeUInt32BE(padding.length);
  padding.write('free', 4);
  avif.copy(padding, 16, dimensions - 4, dimensions + 16); // advertised size is not a property box here
  assert.equal(pictureOf(Buffer.concat([over.subarray(0, 28), padding, over.subarray(28)])), null, 'real dimensions after the first 64KB');
  for (const no of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>', '<?xml version="1.0"?><svg/>', '<!doctype html><script>1</script>', 'BM', 'name: value', 'GIF', ''])
    assert.equal(pictureOf(Buffer.from(no.padEnd(80))), null, no);
  assert.equal(pictureOf(png(0, 30)), null);
  for (const length of [0, 2, 20, 33, 60]) assert.doesNotThrow(() => pictureOf(Buffer.alloc(length, 0xff)));
});

test('only pictures from the folders of the town are copied, whatever way an agent names a file', async () => {
  await writeFile(join(town, 'a b.png'), png());
  await writeFile(join(mine, 'shot.png'), png(80, 60));
  await writeFile(join(root, 'outside.png'), png(1, 1));
  await writeFile(join(town, 'text.png'), 'only some text'.padEnd(80));
  await writeFile(join(town, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(90));
  await symlink(join(root, 'outside.png'), join(town, 'link.png'));
  await symlink(root, join(town, 'up'));
  await mkdir(join(root, 'town-2'));
  await writeFile(join(root, 'town-2/x.png'), png());
  await mkdir(join(town, 'folder.png'));
  execFileSync('mkfifo', [join(town, 'pipe.png')]);

  for (const good of [join(town, 'a b.png'), 'a b.png', 'file://' + encodeURI(join(town, 'a b.png')), 'file:' + encodeURI(join(town, 'a b.png')), join(mine, 'shot.png'), join(town, 'folder.png') + '/../a b.png']) {
    const [it] = take(good);
    assert.deepEqual([it.why, it.width > 0], [undefined, true], good);
  }
  const folder = 'it is in a folder that this town may not show', kind = 'it is not a complete still PNG, JPEG, GIF, WebP or AVIF';
  for (const [source, reason] of [
    [join(root, 'outside.png'), folder], ['../outside.png', folder], [join(town, 'link.png'), folder], [join(town, 'up/outside.png'), folder], [join(root, 'town-2/x.png'), folder], ['/etc/hostname', folder],
    ['/dev/zero', folder], [town, folder], [join(town, 'folder.png'), 'it is no file'], [join(town, 'pipe.png'), 'it is no file'],
    [join(town, 'text.png'), kind], [join(town, 'icon.svg'), kind], [join(town, 'none.png'), 'it is not there'], ['file:///%', 'it is not there'],
    ...['https://example.org/a.png', 'http://127.0.0.1/a.png', '//example.org/a.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)', 'ftp://x/a.png'].map((s) => [s, 'only files of this machine are shown, nothing from the internet']),
  ]) assert.equal(why(source), reason, source);
  assert.equal(pictures.take('![x](a.png)', null)[0].why, 'only the agents of a town can show pictures');
  assert.equal((await readdir(join(root, 'pictures/kept'))).length, 2, 'nothing else was copied');
});

test('pictures refuse hard links and truncated data and reserve disk space', async () => {
  const pixel = png(1, 1);
  await writeFile(join(root, 'outside.png'), pixel);
  await link(join(root, 'outside.png'), join(town, 'shared.png'));
  await writeFile(join(town, 'cut.png'), pixel.subarray(0, -12));
  assert.deepEqual(take('shared.png', 'cut.png').map(p => Boolean(p.id)), [false, false]);
  await writeFile(join(town, 'good.png'), pixel);
  const full = openPictures({ dir: join(root, 'full'), free: () => 10e9, log() {} });
  assert.match(full.take('![x](good.png)', [town])[0].why, /disk/i);
});

test('the picture store evicts the oldest unused copies but not the pictures a card still shows', async () => {
  const store = openPictures({ dir: join(root, 'capped'), now: () => clock, free: () => 30e9, cap: 3 * png(1, 1, 'a').length });
  const used = new Set(), save = (name) => store.take(`![${name}](${name}.png)`, [town], () => used)[0];
  for (const name of ['a','b','c','d','e']) await writeFile(join(town, name + '.png'), png(1, 1, name));
  const a = save('a'); used.add(a.id); clock++;
  const b = save('b'); clock++;
  const c = save('c'); clock++;
  const d = save('d');
  assert.throws(() => store.picture(b.id), { status: 404 });
  for (const p of [a, c, d]) { assert.ok(p.id); assert.ok(store.picture(p.id)); used.add(p.id); }
  assert.match(save('e').why, /no room/);
});

test('pictures are limited in size, in pixels and in number', async () => {
  await writeFile(join(town, 'big.png'), png());
  await truncate(join(town, 'big.png'), 8e6 + 1);
  assert.equal(why('big.png'), 'it is too big. A picture can have 8.0 MB');
  await writeFile(join(town, 'bomb.png'), png(60_000, 60_000));
  assert.equal(why('bomb.png'), 'it has too many pixels');
  const many = MAX_PICTURES + 2, names = Array.from({ length: many }, (_, n) => n + '.png');
  for (const name of names) await writeFile(join(town, name), png(40, 30, name));
  assert.deepEqual(take(...names).map((p) => Boolean(p.id)), names.map((_, n) => n < MAX_PICTURES));
});

test('the feed gets a small copy of a big picture, and the picture itself where none can be made', async () => {
  const big = png(1200, 900, 'x'.repeat(90_000)), made = [];
  await writeFile(join(town, 'big.png'), big);
  await writeFile(join(town, 'light.png'), png());
  const open = (small) => openPictures({ dir: join(root, 'shrunk'), log() {}, small }), save = (store, name) => store.take(`![x](${name})`, [town])[0].id;
  let store = open(async (from, kind, to) => { made.push([from.split('/').at(-1), kind]); await writeFile(to, 'few bytes'); });
  const id = save(store, 'big.png'), light = save(store, 'light.png');
  assert.deepEqual([(await store.small(id)).size, (await store.small(id)).type, (await store.small(light)).size, store.picture(id).size], [9, 'image/webp', png().length, big.length]);
  assert.deepEqual(made, [[id + '.png', 'png']], 'once, and only where it helps');
  await rm(join(root, 'shrunk/small'), { recursive: true });
  store = open(async () => { throw Object.assign(Error('spawn convert ENOENT'), { code: 'ENOENT' }); });
  assert.equal((await store.small(id)).size, big.length);
  await assert.rejects(store.small('f'.repeat(40)), { status: 404 });
});

test('a text names pictures outside of its code, each once', () => {
  const text = 'Look: ![Before](/a/b c.png) and ![](x.png)\n\n  `![no](1.png)`\n```\n![no](2.png)\n```\n![Again](x.png) [a link](y.png) ![After](</a/(1).png>)';
  assert.deepEqual(picturesIn(text), [{ src: '/a/b c.png', alt: 'Before' }, { src: 'x.png', alt: '' }, { src: '/a/(1).png', alt: 'After' }]);
});

test('a copy stays as it was, goes to a browser as a picture and nothing else, and leaves when no card has it any more', async (t) => {
  const first = png(40, 30, '<script>alert(1)</script>');
  await writeFile(join(town, 'a.png'), first);
  const [{ id }] = take('a.png');
  await writeFile(join(town, 'a.png'), png(50, 30));
  assert.notEqual(take('a.png')[0].id, id);
  const server = http.createServer((...given) => handle(...given)).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  t.after(() => server.close());
  const { port } = server.address(), handle = createHandler({ game: { pictures }, port, log() {} });
  const get = (it) => fetch(`http://127.0.0.1:${port}/api/shown?id=${encodeURIComponent(it)}`);
  const answer = await get(id), header = (name) => answer.headers.get(name);
  assert.deepEqual([answer.status, header('content-type'), header('x-content-type-options'), header('content-security-policy'), header('cross-origin-resource-policy')],
    [200, 'image/png', 'nosniff', "default-src 'none'; sandbox", 'same-origin']);
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), first);
  for (const no of ['', '../town/a', '/etc/hostname', id + '.png', id.slice(1), 'f'.repeat(40)]) assert.equal((await get(no)).status, 404, no);

  clock += 40 * DAY;
  pictures.sweep(new Set([id]));
  assert.deepEqual(await readdir(join(root, 'pictures/kept')), [id + '.png']);
  assert.deepEqual(await readdir(town), ['a.png'], 'what the agent put there is its own');
});
