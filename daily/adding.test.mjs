// A card for a secret on a phone, with real touch and OpenKey's own program in its own window: what it asks for when the secret is stored,
// missing, in another folder or when the map cannot tell. Pasting, the first time with the permission for the map, then without it,
// renewed before it ends, and with nothing lost when it goes wrong. Only what lies outside
// is a stand-in: OpenKey's page, TinyCloud's node and the agent's sign-in. CIV_PLAYWRIGHT: see links.test.mjs
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { digest, openAccess, secret } from '../access-store.mjs';
import { createAccess } from '../access.mjs';
import { createHandler } from '../app.mjs';
import { readOpenKey } from '../openkey-assets.mjs';
import { ml_kem768 } from '../public/vendor/ml-kem.js';
import { openStage, until } from '../testing.mjs';
import { getAddress, hashMessage, SigningKey } from '../vendor/ethereum-message.mjs';

const { CIV_PLAYWRIGHT: tools, CIV_SHOTS: shots } = process.env, HOUR = 3_600_000, DAY = 24 * HOUR;
const wallet = new SigningKey('0x' + '1'.padStart(64, '0')), OWNER = '0x7e5f455209' + '1a69125d5dfcb7b8c2659029395bdf', DID = 'did:pkh:eip155:1:' + getAddress(OWNER);
const READ = 'https://openkey.so/a/' + 'b'.repeat(26);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex'), raw = (key) => Buffer.from(key.export({ format: 'jwk' }).x, 'base64url');
const node = generateKeyPairSync('ed25519'), x25519 = generateKeyPairSync('x25519'), kem = Buffer.from(ml_kem768.keygen().publicKey);
function base58(bytes) {
  let n = BigInt('0x' + bytes.toString('hex')), out = '';
  for (; n; n /= 58n) out = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(n % 58n)] + out;
  return out;
}
const NODE = 'did:key:z' + base58(Buffer.concat([Buffer.from([0xed, 1]), raw(node.publicKey)]));
function record() {
  const said = { version: 2, subject: DID, nodes: [{ did: NODE, url: 'https://node.example' }], spaces: [], encryptionNode: NODE, updated_at: '2026-12-17T17:04:03.523Z', sequence: 1 };
  return { ...said, signature: wallet.sign(hashMessage(JSON.stringify(said))).serialized };
}
function keyAt(keyPath) {
  const said = { alg: 'x25519-mlkem768-hkdf-aes256gcm/v3', keyPath, keyVersion: 1, networkId: `urn:tinycloud:encryption:${DID}:default`, nodeId: NODE, publicEncryptionKeyHash: sha(raw(x25519.publicKey)), publicKemKeyHash: sha(kem), type: 'tinycloud.encryption.network-key-attestation/v1' };
  return { networkId: said.networkId, keyPath, state: 'active', publicEncryptionKey: raw(x25519.publicKey).toString('base64'), publicKemKey: kem.toString('base64'), keyAttestation: { ...said, nodeSignature: sign(null, Buffer.from(JSON.stringify(said)), node.privateKey).toString('base64') } };
}
/** OpenKey's window as the library meets it: who he is, then what he is asked, with the box and the button. It keeps the library's own rules. */
const WINDOW = `<!doctype html><meta name="viewport" content="width=device-width"><body style="font:20px system-ui;padding:20px"><div id="it">OpenKey</div><script>
  const origin = new URLSearchParams(location.search).get('origin'), it = document.getElementById('it');
  addEventListener('message', ({ data, origin: from }) => {
    if (from !== origin) return;
    if (data.type === 'openkey:auth:request') return opener.postMessage({ type: 'openkey:auth:response', success: true, address: '${OWNER}', keyId: 'k1', keyType: 'MANAGED' }, origin);
    if (data.type !== 'openkey:sign:request') return;
    it.innerHTML = '<p><label><input type="checkbox" id="renew" style="width:30px;height:30px"> Renew automatically for up to 30 days</label></p><button id="yes" style="font-size:22px;padding:12px">Approve</button>';
    document.getElementById('yes').onclick = async () => {
      const answer = await fetch('/sign', { method: 'POST', body: JSON.stringify({ message: data.message ?? data.siwe, request: data, renew: document.getElementById('renew').checked }) }).then((r) => r.json());
      opener.postMessage({ type: 'openkey:sign:response', success: true, requestId: data.requestId, protocolVersion: data.protocolVersion, address: '${OWNER}', ...answer }, origin);
    };
  });
  opener.postMessage({ type: 'openkey:ready' }, origin);
</script>`;

async function open(t, { app = false } = {}) {
  assert.ok(tools, 'CIV_PLAYWRIGHT is not set');
  const { webkit } = createRequire(tools + '/')('playwright-core');
  let skew = 0, bad = {}, listing = "'list', "; // bad: a step at TinyCloud -> what it answers instead
  const steps = [], entries = new Map(), out = new Map(); // out: request ID -> until when its link holds
  async function tool(step) {
    steps.push(step);
    if (bad[step.do]) return bad[step.do];
    const time = (at) => new Date(at).toISOString();
    if (step.do === 'message') return { ok: true, siwe: `${step.domain} wants you to sign in with your Ethereum account:\n${getAddress(OWNER)}\n\n(1) 'tinycloud.kv': ${listing}'put' for 'the secrets'.\n\nURI: did:key:z${step.jwk.x}\nVersion: 1\nChain ID: 1\nNonce: ${step.nonce}\nIssued At: ${time(step.at)}\nExpiration Time: ${time(step.at + step.days * DAY)}\nResources:\n- urn:recap:x` };
    if (step.do === 'open') return { ok: true, lease: step.renewal && { authorization: 'lease', expiresAt: Date.parse(step.renewal.receipt.leaseExpiresAt) } };
    if (step.do === 'key') return { ok: true, descriptor: keyAt(step.key) };
    if (step.do === 'find') return { ok: true, found: Object.fromEntries(step.names.map((name) => [name, [...entries.keys()].map((path) => path.split('/').slice(2)).filter((path) => path.at(-1) === name).map((path) => (path.length > 1 ? path[1] : null))])) };
    if (step.do === 'put' && !entries.has(step.entry)) return entries.set(step.entry, step.sealed), { ok: true, existed: false };
    return { ok: true, existed: true };
  }
  const now = () => Date.now() + skew;
  const requests = { owner: () => OWNER, now, tickMs: 50, tool, fetch: async (url) => { if (String(url).startsWith('https://registry.')) return Response.json({ record: record() }); throw Error('away'); } }, stage = await openStage({ requests });
  stage.open({ requests });
  const by = await stage.town(), { approvals } = stage.game, { view } = approvals;
  const picks = []; // which folder's secret was taken
  approvals.open = async (id, scope) => {
    await new Promise((done) => setTimeout(done, 300));
    out.set(id, now() + 600_000);
    picks.push(scope);
    return { url: READ, until: out.get(id) };
  };
  approvals.view = () => view().map((r) => (r.state === 'waiting' && out.has(r.id) ? { ...r, state: 'open', until: out.get(r.id), chosen: picks.at(-1) === r.scope ? null : { scope: picks.at(-1) } } : r));
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`, access = createAccess(stage.home), browser = await webkit.launch(), faults = [];
  const openKeyAssets = process.env.CIV_TEST_OPENKEY ? await readOpenKey(process.env.CIV_TEST_OPENKEY) : undefined;
  handle = createHandler({ game: stage.game, port, access, openKeyAssets });
  const ledger = openAccess(stage.home), token = secret();
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); access.close(); ledger.close(); await stage.close(); });
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: 'test', now: Date.now(), owner: OWNER, generation: ledger.current().generation }, true));
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true });
  await context.addCookies([{ name: 'civ-session', value: token, url: origin }]);
  await context.route('**/*', (route) => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await context.route(/^https:\/\/openkey\.so\//, (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/sign')) return route.fulfill({ contentType: 'text/html', body: url.pathname.startsWith('/widget/') ? WINDOW : '<h1>There</h1>' });
    const { message, request, renew } = route.request().postDataJSON(), end = (at) => new Date(now() + at).toISOString();
    assert.deepEqual([request.expiryChangeable, request.renewal, request.jwk.d], [true, { version: 1, leaseLifetimeSeconds: 30 * 86400 }, undefined]);
    const signedMessage = renew ? message : message.replace(/Expiration Time: .*/, 'Expiration Time: ' + end(HOUR)); // OpenKey starts it at an hour
    return route.fulfill({ json: { signedMessage, signature: wallet.sign(hashMessage(signedMessage)).serialized, selectedActionKeys: [], permissions: [], renewalChoice: renew ? 'leased' : 'finite',
      ...(renew && { renewal: { version: 1, receipt: { originalCid: 'c', leaseAuthorization: 'lease', leaseExpiresAt: end(30 * DAY) } } }) } });
  });
  if (app) await context.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); });
  const page = await context.newPage();
  page.on('pageerror', (e) => faults.push(e.stack));
  let taps = 0;
  const f = { stage, approvals, steps, entries, picks, faults, context, page, fail: (it) => { bad = it; }, 
    older: (is) => { listing = is ? '' : "'list', "; }, // a permission from before it could see the names
    later: (ms) => { skew += ms; },
    taps: () => { const n = taps; taps = 0; return n; },
    ask: async (name, scope) => (await stage.game.hands({ action: 'ask/secret', body: { name, scope, steps: ['Sign in at the voices.', 'Open “API keys” and tap “Create key”.', 'Copy it. It is shown only once.'], link: 'https://voices.example.org/settings/api-keys' }, agent: by, why: 'To read the notes aloud' })).id,
    card: (id) => page.locator(`article[data-id="approval:${id}"]`),
    async tap(it, on = page) {
      await it.waitFor();
      await it.scrollIntoViewIfNeeded();
      await on.waitForTimeout(200);
      const { x, y, width, height } = await it.boundingBox();
      taps++;
      await on.touchscreen.tap(x + width / 2, y + height / 2);
    },
    /** Tap the field and tap "Paste" above it, as on the phone. */
    async paste(card, value) {
      await card.locator('input.paste').waitFor({ state: 'attached' });
      const closed = card.locator('details:not([open])', { has: page.locator('input.paste') });
      if (await closed.count()) await f.tap(closed.locator('> summary'));
      await f.tap(card.locator('input.paste'));
      taps++;
      await card.locator('input.paste').fill(value);
    },
    /** Taps what opens OpenKey, and answers there. Without the tick it lasts an hour. */
    async allow(button, { renew = true } = {}) {
      const [there] = await Promise.all([context.waitForEvent('page', { timeout: 5000 }), f.tap(button)]);
      if (renew) await f.tap(there.locator('#renew'), there);
      await f.tap(there.locator('#yes'), there);
      if (!there.isClosed()) await there.waitForEvent("close", { timeout: 10_000 });
      return there;
    },
    /** Taps what leads to the sign-in of the agent, and goes back. */
    async leads(button) {
      if (app) {
        await f.tap(button);
        await page.waitForURL(READ);
        return page.goBack();
      }
      const [there] = await Promise.all([context.waitForEvent('page', { timeout: 5000 }), f.tap(button)]);
      await there.waitForURL(READ);
      await there.close();
    },
    shot: (name) => shots && page.screenshot({ path: join(shots, name + '.png') }) };
  await page.goto(`${origin}/#governors/decisions`);
  return f;
}
const save = (card) => card.getByRole('button', { name: /^(Allow and save|Encrypt and save|Save and let .* read it)$/ });
/** Whether what stands on a card is in sight, and what is folded away is not. */
const shows = (card, words) => card.getByText(words).first().isVisible();

for (const app of [false, true]) test(`paste, allow once, and it goes on by itself; the next one needs no OpenKey for the map${app ? ', from the home screen' : ''}`, { timeout: 60_000 }, async (t) => {
  const f = await open(t, { app }), id = await f.ask('VOX_DEMO_KEY', 'workshop'), it = f.card(id);
  await it.getByText('Not stored yet? Paste it now').waitFor();
  const long = [/With this, the map may see the names of your secrets and add new ones, but never read one/, /gets its own encryption key/, /Keep the map’s grant private until it is revoked/, /Tick “Renew automatically”.*or it ends after an hour/];
  for (const said of long) assert.equal(await shows(it, said), false, 'only when that is the next step');
  await f.shot('adding-1');
  await f.paste(it, 'sk-the-value');
  for (const said of long) assert.equal(await shows(it, said), true);
  await f.shot('adding-2');
  await f.allow(save(it));
  await it.getByText(/You added it on/).waitFor();
  assert.deepEqual([...f.entries.keys()], ['vault/secrets/scoped/workshop/VOX_DEMO_KEY']);
  assert.ok(!JSON.stringify([...f.entries, ...f.steps]).includes('sk-the-value'));
  assert.equal(await it.locator('input.paste').count(), 0);
  const { state, renews, expiresAt } = f.approvals.pasting();
  assert.deepEqual([state, renews, Math.round((expiresAt - Date.now()) / DAY)], ['granted', true, 30]);
  await it.locator(`a.choice[href="${READ}"]`).waitFor(); // the way for the agent is there already, so one tap leads to OpenKey
  await f.shot('adding-3');
  t.diagnostic(`taps on the first one, up to the agent's own approval: ${f.taps()}`);
  const next = await f.ask('ECHO_DEMO_KEY'), then = f.card(next);
  await then.getByText('It is not in your TinyCloud.').waitFor();
  await f.paste(then, 'another-value');
  await f.shot('adding-4');
  await f.leads(save(then)); // one tap saves it and leads to OpenKey for the agent
  await then.getByText(/You added it on/).waitFor();
  assert.equal(f.steps.filter((s) => s.do === 'open').length, 1);
  t.diagnostic(`taps on the next one, up to OpenKey's page for the agent: ${f.taps()}`);
  assert.deepEqual(f.faults, []);
});

test('stored, missing, in another folder, or not known: each card has its one next step', { timeout: 60_000 }, async (t) => {
  const f = await open(t), stored = (...paths) => paths.forEach((path) => f.entries.set('vault/secrets/' + path, '{}')), field = (card) => card.locator('input.paste');
  stored('scoped/logs/LOGS_USERNAME', 'ECHO_DEMO_KEY');
  const id = await f.ask('LOGS_USERNAME', 'logs'), it = f.card(id);
  // Not known: reading comes first, because it settles that too.
  await it.getByText(/The map is not allowed to see whether this is stored.*Let .* read it first/).waitFor();
  assert.deepEqual([await it.getByRole('button', { name: /^Let .* read it/ }).count(), await field(it).isVisible(), await shows(it, 'Let the map see which secrets you have')], [1, false, true]);
  await f.shot('card-not-known');
  await f.tap(it.getByText('Let the map see which secrets you have'));
  await f.shot('card-not-known-open');
  await f.allow(it.getByRole('button', { name: 'Allow at OpenKey' }));
  // Stored: one step.
  await it.getByText('It is stored in your TinyCloud already. There is nothing to paste.').waitFor();
  assert.deepEqual([await field(it).count(), await it.locator('.choices > div > .choice').count(), await shows(it, 'How to get it')], [0, 2, false], 'let it read, or no');
  await f.page.locator('#toasts > *').first().waitFor({ state: 'detached', timeout: 15_000 });
  await f.shot('card-stored');
  f.taps();
  await f.leads(it.getByRole('button', { name: /^Let .* read it/ }));
  assert.deepEqual([f.picks, f.taps()], [['logs'], 1]);
  await f.approvals.deny(id);
  // Missing: the field, and the way to get it.
  const none = f.card(await f.ask('VOX_DEMO_KEY'));
  await none.getByText('It is not in your TinyCloud.').waitFor();
  assert.deepEqual([await field(none).isVisible(), await none.locator('.choices > div > .choice').count(), await none.locator('ol').isVisible(), await shows(none, /encryption keys/)], [true, 1, false, false], 'no second step yet, and nothing about the permission');
  await f.page.waitForTimeout(1200); // the one before has folded away
  await f.shot('card-missing');
  await f.tap(none.getByText('How to get it'));
  assert.deepEqual([await none.locator('ol li').allInnerTexts(), await none.locator('.fold a').getAttribute('href'), await none.locator('.fold a small').innerText()],
    [['Sign in at the voices.', 'Open “API keys” and tap “Create key”.', 'Copy it. It is shown only once.'], 'https://voices.example.org/settings/api-keys', 'voices.example.org']);
  await f.shot('card-missing-how');
  await f.approvals.deny(await none.getAttribute('data-id').then((key) => key.slice('approval:'.length)));
  // In another folder: that one is offered, by its place.
  const other = f.card(await f.ask('ECHO_DEMO_KEY', 'voice'));
  await other.getByText(/There is no ECHO_DEMO_KEY in your folder “voice”\. There is one outside of any folder\. It can be another value/).waitFor();
  assert.deepEqual([await field(other).isVisible(), await other.getByRole('button', { name: /read it/ }).count()], [false, 0]);
  await f.page.waitForTimeout(1200);
  await f.shot('card-other-folder');
  await f.leads(other.getByRole('button', { name: /read the one outside of folders/ }));
  assert.equal(f.picks.at(-1), null);
  // The one he has chosen is deleted: then nothing on the card names its folder any more, also not in the details.
  stored('scoped/shared/DUAL_KEY');
  const dual = f.card(await f.ask('DUAL_KEY', 'voices'));
  await f.leads(dual.getByRole('button', { name: 'Let Tamsin read the one in “shared”' }));
  f.entries.delete('vault/secrets/scoped/shared/DUAL_KEY');
  f.later(6 * 60_000);
  await dual.getByText('It is not in your TinyCloud.').waitFor();
  await f.tap(dual.getByRole('button', { name: 'Details' }));
  await dual.getByText('can read only the one secret that you allow').waitFor();
  assert.ok(!(await dual.innerText()).includes('shared”'));
  await f.approvals.end('vault');
  await other.getByText('The map is not allowed to see whether this is stored.').waitFor();
  assert.equal(await other.getByText('outside of').count(), 0, 'nobody can look any more, so no folder is named');
  assert.deepEqual(f.faults, []);
});

test('renewing a permission that only adds says in both places that it then sees the names too', { timeout: 60_000 }, async (t) => {
  const f = await open(t), it = f.card(await f.ask('A_KEY')), also = /Renewing it also lets the map see the names of your secrets/;
  f.older(true);
  await f.paste(it, 'the-value');
  await f.allow(save(it), { renew: false }); // so it ends within the hour
  await it.getByText(/You added it on/).waitFor();
  const other = f.card(await f.ask('B_KEY'));
  await f.tap(other.getByText('Not stored yet? Paste it now'));
  await other.getByText(also).waitFor();
  f.older(false);
  await f.page.evaluate(() => { location.hash = '#governors/history'; });
  const own = f.page.locator('.allowed .past-approval', { hasText: 'Adding secrets' });
  await own.getByText(also).waitFor();
  await own.getByText('It ends soon').waitFor();
  await f.page.waitForTimeout(500);
  await f.allow(own.getByRole('button', { name: 'Renew at OpenKey' }));
  await until(() => f.approvals.pasting().lists);
  await f.page.getByText('Seeing names and adding secrets').waitFor();
  assert.equal(await f.page.getByText(also).count(), 0);
  assert.deepEqual(f.faults, []);
});

test('nothing pasted is lost when OpenKey is closed, TinyCloud is away or the permission ends, and the end is the true one', { timeout: 60_000 }, async (t) => {
  const f = await open(t), id = await f.ask('A_KEY'), it = f.card(id), value = () => it.locator('input.paste').inputValue();
  await f.paste(it, 'the-value');
  const [there] = await Promise.all([f.context.waitForEvent('page', { timeout: 5000 }), f.tap(save(it))]);
  await there.locator('#yes').waitFor();
  await there.close();
  await it.getByText(/OpenKey was closed, so nothing was allowed. What you pasted is still here/).waitFor();
  assert.equal(await value(), 'the-value');
  f.fail({ put: { ok: false, code: 'NETWORK_ERROR' } });
  await f.allow(save(it), { renew: false });
  await it.getByText(/did not take it.*still here/).waitFor();
  assert.equal(await value(), 'the-value');
  const { renews, expiresAt } = f.approvals.pasting();
  assert.deepEqual([renews, Math.round((expiresAt - Date.now()) / HOUR)], [false, 1], 'the map knows that it was not ticked');
  await it.getByRole('button', { name: 'Renew at OpenKey' }).waitFor();
  await f.shot('adding-5');
  f.later(2 * HOUR);
  await until(() => f.approvals.pasting().state === 'none');
  await it.getByText('The permission has ended. Allow it again.').waitFor({ timeout: 15_000 });
  assert.equal(await value(), 'the-value', 'also not when the permission ends meanwhile');
  f.fail({});
  await f.allow(save(it));
  await it.getByText(/You added it on/).waitFor();
  assert.deepEqual([[...f.entries.keys()], f.faults], [['vault/secrets/A_KEY'], []]);
});

test('two days before the end, one tap under Allowed now renews it, and there it says what was added and ends', { timeout: 60_000 }, async (t) => {
  const f = await open(t), id = await f.ask('A_KEY'), it = f.card(id);
  await f.paste(it, 'the-value');
  await f.allow(save(it));
  await it.getByText(/You added it on/).waitFor();
  await f.page.evaluate(() => { location.hash = '#governors/history'; });
  const own = f.page.locator('.allowed .past-approval', { hasText: 'Adding secrets' }), renew = own.getByRole('button', { name: 'Renew at OpenKey' });
  await own.getByText('1 secret added').waitFor();
  assert.equal(await renew.count(), 0, 'quiet until then');
  await f.shot('adding-6');
  f.later(28.5 * DAY);
  await f.page.addInitScript((ms) => { const { now } = Date; Date.now = () => now() + ms; }, 28.5 * DAY);
  await f.page.reload();
  await own.getByText('It ends soon').waitFor();
  await f.shot('adding-7');
  await f.page.waitForTimeout(500);
  await f.allow(renew);
  await until(() => f.approvals.pasting().expiresAt > Date.now() + 57 * DAY);
  await renew.waitFor({ state: 'detached' });
  await f.tap(own.getByText('1 secret added'));
  await own.getByText(/A_KEY for/).waitFor();
  await f.tap(own.getByRole('button', { name: 'End it' }));
  await until(() => f.approvals.pasting().state === 'none' && f.steps.filter((s) => s.do === 'retire').length === 2);
  await own.getByText('Not allowed now.').waitFor();
  assert.deepEqual(f.faults, []);
});
