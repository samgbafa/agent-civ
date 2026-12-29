// A map with the real gate behind a server that can be cut off, hang, be slow or run another version, and a phone that opens it as he does.
// For offline.test.mjs, offline-worker.test.mjs and offline-thin.test.mjs. CIV_BROWSERS=chromium runs them in one browser only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join as path } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { openDrafts } from '../drafts.mjs';
import { openRecordings } from '../recordings.mjs';
import { inlinePaseo, openStage } from '../testing.mjs';

inlinePaseo();
const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots, CIV_BROWSERS } = process.env, OWNER = '0x' + 'a1'.repeat(20);
export const BROWSERS = CIV_BROWSERS ? CIV_BROWSERS.split(',') : ['webkit', 'chromium'];
const VERSION = { commit: 'abc1234', at: 1_800_000_000_000, what: 'First' };
const IPHONE = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true };

/** The server of an earlier commit, with its own page, in front of the same world. */
export async function earlier(t, stage, port, commit, { offline, drafts, voice } = {}) {
  const folder = path(stage.root, commit), repository = path(import.meta.dirname, '..');
  mkdirSync(folder);
  execFileSync('git', ['-C', repository, 'archive', '-o', folder + '.tar', commit]);
  execFileSync('tar', ['-xf', folder + '.tar', '-C', folder]);
  const from = (file) => import(pathToFileURL(path(folder, file)).href), { createHandler } = await from('app.mjs'), { createAccess } = await from('access.mjs'), access = createAccess(stage.home);
  t.after(() => access.close());
  return createHandler({ game: stage.game, port, access, offline, drafts, voice, version: { commit, at: 1, what: 'Before' } });
}

export async function openMap(t, name, { launch = {}, permissions = [] } = {}) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const pw = createRequire(tools + '/')('playwright-core'), stage = await openStage(), faults = [], asked = [], sockets = new Set(), phones = [];
  const by = await stage.town(), second = await stage.town('Riverbend'), { towns } = await stage.game.state();
  const access = createAccess(stage.home), ledger = openAccess(stage.home), token = secret(), offline = { isOn: true, on: () => offline.isOn };
  const drafts = openDrafts({ dir: path(stage.root, 'drafts') }), heard = { text: 'What was said' }, voice = openRecordings({ dir: path(stage.root, 'recordings'), transcribe: async () => heard.text, log() {} });
  let handle, how = 'up', before = null;
  // before(req, res): what stands in front of the app. True when it has answered
  const server = http.createServer(async (req, res) => {
    asked.push({ at: Date.now(), method: req.method, url: req.url });
    if (how === 'hang') return; // for ever
    if (before && await before(req, res)) return;
    handle(req, res);
  });
  server.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
  const listen = (port = 0) => new Promise((done) => server.listen(port, '127.0.0.1', done));
  await listen();
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  /** Runs a version of the app: more or other options for its server. */
  const run = (more = {}) => { handle = createHandler({ game: stage.game, port, access, drafts, voice, offline, version: VERSION, ...more }); };
  run.instead = (other) => { handle = other; };
  run();
  const browser = await pw[name].launch(launch);
  t.after(async () => {
    await Promise.all(phones.map((context) => context.close())); // stop WebKit writing its profile before stage.close removes it
    await browser.close();
    server.closeAllConnections();
    if (server.listening) server.close();
    access.close();
    ledger.close();
    await stage.close();
  });
  const signIn = (first = false) => {
    const fresh = first ? token : secret(), id = secret();
    assert.ok(ledger.issue({ hash: digest(fresh), id, origin, device: 'test', now: Date.now(), owner: ledger.current().owner ?? OWNER, generation: ledger.current().generation }, first));
    return { token: fresh, id };
  };
  const mine = signIn(true), cookie = (value) => ({ name: 'civ-session', value, url: origin, sameSite: 'Strict', httpOnly: true });
  return {
    stage, by, second, town: towns.find((it) => it.governor.id === by), other: towns.find((it) => it.governor.id === second), access, ledger, offline, drafts, voice, origin, port, faults, asked, heard, run, browser, mine, signIn, cookie,
    front: (fn) => { before = fn; },
    /** No connection at all: nobody listens any more. */
    async cut() {
      how = 'cut';
      const closed = new Promise((done) => server.close(done));
      for (const socket of sockets) socket.destroy();
      await closed;
    },
    /** A line that takes everything and never says a word. */
    async hang() {
      how = 'hang';
      if (!server.listening) await listen(port);
    },
    async join() {
      how = 'up';
      for (const socket of sockets) socket.destroy(); // what hangs since then
      if (!server.listening) await listen(port);
    },
    async phone({ signedIn = true } = {}) {
      // On disk, as on a phone. A context without a folder can lose its caches while no page and no worker has them open.
      const context = await pw[name].launchPersistentContext(await mkdtemp(path(stage.root, 'phone-')), { ...launch, ...IPHONE, permissions });
      phones.push(context);
      if (signedIn) await context.addCookies([cookie(mine.token)]);
      let shot = 0;
      return { context, async open(address = '/#governors') {
        const page = await context.newPage(), { goto } = page;
        page.on('pageerror', (e) => faults.push(e.stack || String(e)));
        await goto.call(page, new URL(address, origin).href, { waitUntil: 'commit' });
        return Object.assign(page, {
          goto: (to) => (to[0] === '#' ? page.evaluate((hash) => { location.hash = hash; }, to) : goto.call(page, new URL(to, origin).href, { waitUntil: 'commit' })),
          shot: (what) => shots && page.screenshot({ path: path(shots, `${name}-${what}-${++shot}.png`) }),
          /** Waits until the device could be without a connection from now on: { bytes, app: { files, bytes } }. */
          async ready(enough = () => true) {
            const has = () => page.evaluate(async () => Boolean((await (await import('/hud/offline.js')).whatIsKept())?.ready));
            for (const end = Date.now() + 40_000; !(await has()); await page.waitForTimeout(300)) if (Date.now() > end) {
              assert.fail('the device is not ready: ' + JSON.stringify(await page.evaluate(async () => {
                const [{ whatIsKept }, { game }] = await Promise.all([import('/hud/offline.js'), import('/hud/game.js')]), page = await caches.match('/', { cacheName: 'civ-app', ignoreVary: true });
                return { saving: (await import('/hud/saving.js')).saving, worker: (await navigator.serviceWorker.getRegistration())?.active?.state, line: game.line, hidden: document.hidden, kept: await whatIsKept(), ticket: localStorage.getItem('offline')?.replace(/"key":"[^"]*"/, ''), app: page?.headers.get('X-Civ-Offline'), files: (await (await caches.open('civ-app')).keys()).length };
              })));
            }
            for (let n = 0; n < 100 && !(await enough(page)); n++) await page.waitForTimeout(200);
            return page.evaluate(async () => {
              const { text: bytes, chats } = await (await import('/hud/offline.js')).whatIsKept(), cache = await caches.open('civ-app'), files = await cache.keys();
              let size = 0;
              for (const file of files) size += (await (await cache.match(file, { ignoreVary: true })).arrayBuffer()).byteLength;
              return { bytes, chats, app: { files: files.length, bytes: size } };
            });
          },
        });
      } };
    },
  };
}
