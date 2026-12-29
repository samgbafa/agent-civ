// reads: civ.mjs
import "./patience.mjs";
import assert from "node:assert/strict";
import { telegramSecret } from "./installation.mjs";
import { execFile } from "node:child_process";
import { createDecipheriv, createHash, createPublicKey, createHmac, diffieHellman, generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import fs, { chmodSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { createAccess } from "./access.mjs";
import { inWords, KINDS, permissionsFor } from "./approval-links.mjs";
import { machineHeaders, openAccess, switchRecovery } from "./access-store.mjs";
import { createHandler } from "./app.mjs";
import { listenHands } from "./civ-socket.mjs";
import { catchUp } from "./public/hud/news.js";
import { openStage, until } from "./testing.mjs";
import { hashMessage, SigningKey } from "./vendor/ethereum-message.mjs";

const MINUTE = 60_000, HOUR = 3_600_000, HOW = { steps: ["Sign in.", "Tap “Create key” and copy it."], link: "https://keys.example.org/new" };
const NODE_REFUSED = { ok: false, code: "AUTH_UNAUTHORIZED", ended: true };
const address = "0x7e5f455209" + "1a69125d5dfcb7b8c2659029395bdf", key = new SigningKey("0x" + "1".padStart(64, "0"));
const DID = "did:pkh:eip155:1:0x7E5F455209" + "1A69125d5DfCb7b8C2659029395Bdf";

/**
 * Stands in for the CLI of TinyCloud and of npm, with the links, files and exit codes of the real ones. A link's content is
 * sealed as in reality and lies in links/. answer-<profile> says what the player did on the page behind the link.
 */
const TOOL = `#!/usr/bin/env node
const { createCipheriv, createHash, randomBytes } = require('node:crypto');
const { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2), opt = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : null;
const at = (...p) => join(__dirname, ...p), text = (file) => { try { return readFileSync(at(file), 'utf8') } catch {} };
const now = () => Date.now() + Number(text('skew') || 0), twist = JSON.parse(text('twist') || '{}');
const fail = (code, exit) => { console.error(JSON.stringify({ error: { code } }, null, 2)); process.exit(exit) };
appendFileSync(at('calls'), JSON.stringify({ args, home: process.env.HOME, tcHome: process.env.TC_HOME, extra: Object.keys(process.env).filter((k) => /^(TC_PRIVATE|PASEO|CIV)/.test(k)) }) + '\\n');
if (args[0] === '--version') { console.log(text('version') || '1.29.9'); process.exit(0) }
if (args[0] === 'courier') {
  const file = at('courier-' + opt('--profile')), say = (state, more) => { console.log(JSON.stringify({ state, profile: opt('--profile'), ...more })); process.exit(0) };
  const active = (g) => say('active', { account: 'did:pkh:eip155:1:' + g.address, expiresAt: new Date(now() + 30 * 24 * 3600e3).toISOString() });
  writeFileSync(at('courier-home'), process.env.COURIER_HOME);
  if (opt('--grant')) {
    const grant = JSON.parse(readFileSync(0, 'utf8'));
    if (grant.less) { console.error('error[grant-scope]: not what was asked'); process.exit(1) }
    while (JSON.parse(text('twist') || '{}').slow) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    writeFileSync(file, JSON.stringify(grant)); active(grant);
  }
  if (existsSync(file)) active(JSON.parse(readFileSync(file, 'utf8')));
  say('awaiting-grant', { approvalUrl: twist.courier || 'https://openkey.so/delegate?preset=courier-manager.1&did=did%3Akey%3Az6Mk' + '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk' });
}
const answered = (name, act) => setInterval(() => { const a = text('answer-' + name); if (a) act(a) }, 10);
if (__filename.endsWith('npm')) {
  const file = opt('--userconfig'), name = file.split('/').at(-2);
  if (args[0] === 'logout') { if (twist.npmAway) { console.error('npm error code ETIMEDOUT'); process.exit(1) } require('node:fs').unlinkSync(file); process.exit(0) }
  console.log('npm notice Log in on https://registry.npmjs.org/\\nLogin at:\\n' + (twist.link || 'https://www.npmjs.com/login?next=/login/cli/' + randomBytes(16).toString('hex')) + '\\nPress ENTER to open in the browser...');
  answered(name, (a) => { if (a !== 'approve') process.exit(1); writeFileSync(file, '//registry.npmjs.org/:_authToken=not-a-token'); process.exit(0) });
} else {
  const name = opt('--profile') || opt('--name'), dir = join(process.env.TC_HOME, '.tinycloud/profiles', name), pending = join(dir, 'approval-pending.json');
  if (args.includes('init')) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'key.json'), '{"private":"' + randomBytes(8).toString('hex') + '"}'); console.log('{}'); process.exit(0) }
  if (!existsSync(join(dir, 'key.json'))) fail('PROFILE_NOT_FOUND', 1);
  if (args.includes('context')) { console.log(readFileSync(join(dir, 'session.json'), 'utf8')); process.exit(0) }
  if (args.includes('get')) {
    const path = args[args.indexOf('get') + 1], [name, scope] = path.split('/').slice(2).reverse(), sealed = text('secret-' + name);
    if (sealed === undefined) fail('NOT_FOUND', 4);
    process.stdout.write(sealed || JSON.stringify({ v: 2, keyPath: 'secrets/' + (scope ? 'scoped/' + scope + '/' : '') + name.toLowerCase(), ciphertext: 'c2VhbGVk' })); process.exit(0);
  }
  if (twist.away) fail('NETWORK_ERROR', 6);
  const { permissions } = JSON.parse(readFileSync(opt('--manifest'), 'utf8')), hours = parseInt(opt('--expiry'));
  let saved = existsSync(pending) && JSON.parse(readFileSync(pending, 'utf8'));
  if (!saved || saved.until < now()) {
    const id = Array.from(randomBytes(26), (b) => 'abcdefghijklmnopqrstuvwxyz234567'[b & 31]).join(''), key = randomBytes(32), nonce = randomBytes(12);
    const seal = createCipheriv('aes-256-gcm', key, nonce); seal.setAAD(Buffer.from('tinycloud-share-envelope-v1'));
    const looks = { service: 'tinycloud.capabilities', space: permissions[0].space, path: '', actions: ['tinycloud.capabilities/read'] };
    const body = JSON.stringify({ permissions: [...permissions, looks, ...(twist.more || [])], grantLifetimeSeconds: 'seconds' in twist ? twist.seconds ?? undefined : hours * 3600 });
    const blob = Buffer.concat([Buffer.from([1]), nonce, seal.update(body), seal.final(), seal.getAuthTag()]);
    let bits = ''; for (const b of Buffer.concat([Buffer.from([1, 0x55, 0x12, 0x20]), createHash('sha256').update(blob).digest()])) bits += b.toString(2).padStart(8, '0');
    const cid = 'b' + bits.match(/.{1,5}/g).map((five) => 'abcdefghijklmnopqrstuvwxyz234567'[parseInt(five.padEnd(5, '0'), 2)]).join('');
    saved = { until: now() + 3600e3, link: (twist.host || 'https://openkey.so') + '/a/' + id + '#v=4&k=' + key.toString('base64url') + '&c=' + cid };
    mkdirSync(at('links'), { recursive: true });
    writeFileSync(at('links', id), JSON.stringify({ blob: blob.toString('base64'), header: { bodyCid: cid, expiresAt: new Date(saved.until).toISOString() } }));
    writeFileSync(pending, JSON.stringify(saved));
  }
  console.error('Approve this request in OpenKey (open the complete link):\\n' + saved.link + '\\nThe link is valid until ' + new Date(saved.until).toISOString());
  answered(name, (a) => {
    if (a === 'decline') fail('APPROVAL_REQUEST_DECLINED', 5);
    if (a === 'account') fail('OPENKEY_OWNER_MISMATCH', 5);
    const less = a.startsWith('without ') ? a.slice(8) : null, declined = permissions.filter((p) => p.actions.includes(less)).map((p) => ({ ...p, actions: [less] }));
    writeFileSync(join(dir, 'session.json'), JSON.stringify({ session: { expiresAt: new Date(now() + hours * 3600e3).toISOString() } }));
    console.log(JSON.stringify({ authenticated: true, ownerDid: twist.owner || opt('--owner'), declined })); process.exit(0);
  });
  setInterval(() => { if (saved.until < now()) fail('APPROVAL_REQUEST_EXPIRED', 3) }, 10);
}
`;

async function setting(t, more = {}) {
  let skew = 0;
  const requests = {
    owner: () => address, tickMs: 40, now: () => Date.now() + skew, tool: (step) => f.tool(step),
    async fetch(url) {
      if (url.startsWith("https://registry.tinycloud.xyz/")) return f.registry(url);
      if (url.startsWith("https://api.openkey.so/")) return f.code(url);
      await f.link?.();
      const { blob, header } = JSON.parse(readFileSync(join(stage.bin, "links", url.split("/").at(-1)), "utf8"));
      return new Response(Buffer.from(blob, "base64"), { headers: { "x-link-record": Buffer.from(JSON.stringify({ header })).toString("base64url") } });
    },
    ...more,
  };
  const stage = await openStage({ requests });
  t.after(() => stage.close());
  for (const name of ["tinycloud", "npm"]) await writeFile(join(stage.bin, name), TOOL, { mode: 0o700 });
  const by = await stage.town(), town = (await stage.game.state()).towns[0];
  const f = {
    codes: { "abcd-ef23": { address, chainId: 1, siwe: "signed" } }, // what the player's codes stand for. Each works once
    async code(url) {
      const code = url.split("/").at(-1), { [code]: delegation, ...rest } = f.codes;
      f.codes = rest;
      return delegation ? Response.json({ delegation }) : Response.json({ error: "Not found" }, { status: 404 });
    },
    registry: async () => Response.json({ record: record() }),
    now: () => Date.now() + skew,
    // Stands in for vault-session.mjs, with the answers of the real one. bad: a step -> what it answers instead. hold: what storing waits for
    // older: the permission of a version that could only add. looks: the names that were looked for, each time
    steps: [], looks: [], entries: new Map(), bad: {}, hold: null, older: false, named: (path) => named(path),
    async tool(step) {
      (step.do === "find" ? f.looks : f.steps).push(step);
      if (f.bad[step.do]) return typeof f.bad[step.do] === "function" ? f.bad[step.do]() : f.bad[step.do];
      if (step.do === "find") return { ok: true, found: Object.fromEntries(step.names.map((name) => [name, [...f.entries.keys()].map((key) => key.split("/").slice(2)).filter((path) => path.at(-1) === name).map((path) => (path.length > 1 ? path[1] : null))])) };
      if (step.do === "message") {
        const time = (at) => new Date(at).toISOString(), folder = `tinycloud:${step.owner.slice(4)}:secrets/kv/vault/secrets/`, keys = `urn:tinycloud:encryption:${step.owner}:default/secrets/`;
        return { ok: true, siwe: `${step.domain} wants you to sign in with your Ethereum account:\n${step.owner.split(":").at(-1)}\n\n(1) 'tinycloud.kv': ${f.older ? "" : "'list', "}'put' for '${folder}'. (2) 'tinycloud.encryption': 'key.create' for '${keys}'.\n\n` +
          `URI: did:key:z${step.jwk.x}\nVersion: 1\nChain ID: 1\nNonce: ${step.nonce}\nIssued At: ${time(step.at)}\nExpiration Time: ${time(step.at + step.days * 24 * HOUR)}\nResources:\n- urn:recap:x` };
      }
      if (step.do === "open") return { ok: true, lease: step.renewal && { authorization: step.renewal.receipt.leaseAuthorization, expiresAt: Date.parse(step.renewal.receipt.leaseExpiresAt) } };
      if (step.do === "key") return { ok: true, descriptor: f.named(step.key) };
      if (step.do === "retire") return { ok: true };
      await f.hold;
      if (f.entries.has(step.entry)) return { ok: true, existed: true };
      f.entries.set(step.entry, step.sealed);
      return { ok: true, existed: false };
    },
    stage, by, town, dir: stage.home + ".approvals",
    file: (name, text) => writeFile(join(stage.bin, name), text),
    ask: (action, body = {}, more = {}) => stage.game.hands({ action: "ask/" + action, body: action === "secret" ? { ...HOW, ...body } : body, agent: by, why: "To read the notes of the last call", ...more }),
    open: (id, scope) => stage.game.approvals.open(id, scope),
    card: async (id) => (await stage.game.state()).approvals.find((r) => r.id === id),
    is: (id, state) => until(() => stage.game.approvals.view().find((r) => r.id === id)?.state === state, id + " " + state),
    answer: (id, what) => f.file("answer-" + (existsSync(join(f.dir, "npm-" + id)) ? "npm-" : "civ-") + id, what),
    /** What the map wrote to an agent about its requests. */
    async told(agent = by) {
      await stage.game.settled();
      return (await stage.read()).logs[agent].filter((i) => i.type === "user_message" && i.text.startsWith("[Map] About a request")).map((i) => i.text);
    },
    async later(ms) {
      skew += ms;
      await f.file("skew", String(skew));
    },
    calls: async () => (await readFile(join(stage.bin, "calls"), "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line)),
  };
  return f;
}
// ---- A TinyCloud node's keys for secrets, and the page's own code that seals to them
const kem = await import(new URL("./public/vendor/ml-kem.js", import.meta.url)), x25519 = generateKeyPairSync("x25519"), signer = generateKeyPairSync("ed25519");
const kemKeys = kem.ml_kem768.keygen(), raw = (key) => Buffer.from(key.export({ format: "jwk" }).x, "base64url");
const sha = (bytes, form = "hex") => createHash("sha256").update(bytes).digest(form);
function base58(bytes) {
  let n = BigInt("0x" + bytes.toString("hex")), out = "";
  for (; n; n /= 58n) out = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[Number(n % 58n)] + out;
  return out;
}
const didOf = (pair) => "did:key:z" + base58(Buffer.concat([Buffer.from([0xed, 1]), raw(pair.publicKey)]));
/** What the player has signed with his wallet about where his data is. */
function record(change = {}, by = key) {
  const did = didOf(signer), said = { version: 2, subject: DID, nodes: [{ did, url: "https://node.example" }],
    spaces: [{ space: `tinycloud:${DID.slice(4)}:secrets`, nodes: [{ did, mode: "read-write" }] }], encryptionNode: did, updated_at: "2026-12-17T17:04:03.523Z", sequence: 3, ...change };
  return { ...said, signature: by.sign(hashMessage(JSON.stringify(said))).serialized };
}
/** What the node says of the key of one secret. */
function named(keyPath, change = {}, by = signer, nodeId = didOf(by)) {
  const networkId = `urn:tinycloud:encryption:${DID}:default`, publicKemKey = Buffer.from(kemKeys.publicKey).toString("base64");
  const said = { alg: "x25519-mlkem768-hkdf-aes256gcm/v3", keyPath, keyVersion: 1, networkId, nodeId, publicEncryptionKeyHash: sha(raw(x25519.publicKey)), publicKemKeyHash: sha(kemKeys.publicKey), type: "tinycloud.encryption.network-key-attestation/v1" };
  return { networkId, keyPath, keyVersion: 1, alg: said.alg, state: "active", kind: "deletable", publicEncryptionKey: raw(x25519.publicKey).toString("base64"), publicKemKey, publicKemKeyHash: said.publicKemKeyHash,
    keyAttestation: { ...said, nodeSignature: sign(null, Buffer.from(JSON.stringify(said)), by.privateKey).toString("base64") }, ...change };
}
const page = readFileSync(new URL("./public/hud/seal.js", import.meta.url), "utf8").replace("/vendor/ml-kem.js", new URL("./public/vendor/ml-kem.js", import.meta.url).href);
const { seal } = await import("data:text/javascript," + encodeURIComponent(page));
const hmac = (key, bytes) => createHmac("sha256", key).update(bytes).digest();
const hkdf = (secret, salt, info) => hmac(hmac(salt, secret), Buffer.concat([info, Buffer.from([1])]));
/** Opens an entry as the player's node and an agent's program do together. */
function unseal(entry) {
  const wrapped = Buffer.from(entry.encryptedSymmetricKey, "base64"), end = 8 + wrapped.readUInt32BE(4), header = JSON.parse(wrapped.subarray(8, end)), bytes = (s) => Buffer.from(s, "base64");
  const agreed = diffieHellman({ privateKey: x25519.privateKey, publicKey: createPublicKey({ key: { kty: "OKP", crv: "X25519", x: bytes(header.ephemeralPublicKey).toString("base64url") }, format: "jwk" }) });
  const shared = kem.ml_kem768.decapsulate(new Uint8Array(bytes(header.kemCiphertext)), kemKeys.secretKey);
  const info = Buffer.concat([Buffer.from("tinycloud.encryption.key-wrap/v3"), bytes(header.kemCiphertext), bytes(header.ephemeralPublicKey), raw(x25519.publicKey), Buffer.from(header.recipientKemKeyId, "base64")]);
  const open = (key, sealed, aad) => {
    const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12)).setAAD(aad).setAuthTag(sealed.subarray(-16));
    return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]);
  };
  const wrap = hkdf(Buffer.concat([shared, agreed]), bytes(header.salt), info);
  return JSON.parse(open(open(wrap, wrapped.subarray(end), wrapped.subarray(0, end)), bytes(entry.ciphertext), bytes(entry.aad)));
}
const ORIGIN = "https://map.example:18472";
/** What comes back from OpenKey's window. */
const signed = (signedMessage, by = key) => ({ signedMessage, signature: by.sign(hashMessage(signedMessage)).serialized });
/** The map may add secrets, and a page saves one as the card does. renewed: the player has ticked it at OpenKey. */
async function allow(f, renewed = false) {
  const { siwe, lease } = await f.stage.game.approvals.permit({ origin: ORIGIN, address });
  await f.stage.game.approvals.permitted({ origin: ORIGIN, ...signed(siwe), ...(renewed && { renewal: { version: 1, receipt: { leaseAuthorization: "lease", leaseExpiresAt: new Date(f.now() + lease * 1000).toISOString() } } }) });
}
const paste = async (f, id, value) => f.stage.game.approvals.save(id, await seal(value, await f.stage.game.approvals.key(id)));

const ACCESS = { space: "applications", permissions: [{ path: "xyz.example.notes/", actions: ["tinycloud.kv/get", "tinycloud.kv/list"] }, { path: "xyz.example.notes/db", actions: ["tinycloud.sql/read"] }], hours: 24 };
const refused = (pattern) => ({ name: "Error", message: pattern });

test("an agent gets the access it named, for as long as it asked, and is woken with the command to use", async (t) => {
  const f = await setting(t), { id, summary } = await f.ask("access", ACCESS);
  assert.match(summary, /Do not wait for it/);
  assert.deepEqual((await f.calls()).length, 0, "nothing is made before the player taps");
  const card = await f.card(id);
  assert.deepEqual([card.state, card.sure, card.agent.name, card.hours, card.why], ["waiting", true, f.town.governor.name, 24, "To read the notes of the last call"]);
  assert.deepEqual(card.rights, [
    { can: "read files and list files", where: "applications/xyz.example.notes/", all: false, under: true }, { can: "read databases", where: "applications/xyz.example.notes/db", all: false, under: false }]);
  const { url, until: end } = await f.open(id);
  assert.match(url, /^https:\/\/openkey\.so\/a\//);
  assert.equal((await f.card(id)).until, end);
  await f.answer(id, "approve");
  await f.is(id, "granted");
  const [told, ...rest] = await f.told();
  assert.equal(rest.length, 0);
  assert.match(told, new RegExp(`TC_HOME='${f.dir}/home' tinycloud --profile civ-${id} <command>`));
  const login = (await f.calls()).find(({ args }) => args.includes("login"));
  assert.equal(login.args[login.args.indexOf("--owner") + 1], DID, "only the map's owner can approve");
  assert.equal(login.args[login.args.indexOf("--expiry") + 1], "24h");
  assert.deepEqual([login.home, login.tcHome, login.extra], [f.dir + "/home", f.dir + "/home", []]);
  // The map's own words are not the player's: they answer no question and count as no order.
  const heard = (await f.stage.game.activity(f.by)).find((m) => m.text.includes("About a request"));
  assert.deepEqual(heard.from, { town: null, name: "The map" });
  assert.deepEqual((await f.stage.game.state()).messages.filter((m) => m.id.startsWith("approvalnote")), []);
  await f.later(24 * HOUR);
  await f.is(id, "ended");
  await until(() => !readdirSync(f.dir + "/home/.tinycloud/profiles").length, "the key is deleted with the access");
});

test("a secret takes two steps in either order, and its value is never read by the map", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "GROQ_DEMO_KEY", scope: "voices" });
  const card = await f.card(id), add = new URL(card.addUrl);
  assert.equal(add.origin + add.pathname, "https://secrets.tinycloud.xyz/request");
  assert.deepEqual(Object.fromEntries(add.searchParams), { owner: DID, name: "GROQ_DEMO_KEY", scope: "voices", requester: f.town.governor.name, v: "1" });
  assert.equal(card.keyUrl, "https://console.groq.com/keys");
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "missing");
  assert.deepEqual(await f.told(), [], "the agent hears of it once it can read the secret");
  await f.file("secret-GROQ_DEMO_KEY", "");
  await f.is(id, "granted");
  assert.match((await f.told())[0], /secrets get GROQ_DEMO_KEY --scope voices --raw.*never show, log or commit it/s);
  const calls = await f.calls(), look = calls.find(({ args }) => args.includes("get")).args;
  assert.deepEqual(look.slice(look.indexOf("kv")), ["kv", "get", "vault/secrets/scoped/voices/GROQ_DEMO_KEY", "--space", `tinycloud:${DID.slice(4)}:secrets`, "--raw"]);
  assert.ok(!calls.some(({ args }) => args.join(" ").includes("secrets get")));
  assert.ok(!["requests.json", "home/" + id + ".json"].some((file) => readFileSync(join(f.dir, file), "utf8").includes("c2VhbGVk")) && !f.stage.logged.join().includes("c2VhbGVk"), "nor is the sealed one kept");
  const { permissions } = JSON.parse(readFileSync(join(f.dir, "home", id + ".json"), "utf8"));
  assert.deepEqual(permissions.map((p) => [p.path, p.actions]), [
    ["vault/secrets/scoped/voices/GROQ_DEMO_KEY", ["tinycloud.kv/get"]],
    [`urn:tinycloud:encryption:${DID}:default/secrets/scoped/voices/groq_demo_key`, ["tinycloud.encryption/decrypt"]]]);
});

test("each request grants only the permissions it names", async (t) => {
  const f = await setting(t), network = `urn:tinycloud:encryption:${DID}:default`;
  const examples = [...Object.entries(KINDS).filter(([kind]) => kind !== "npm").map(([kind, { need, example }]) => ({ kind, need: need(example) })),
    { kind: "secret", need: { name: "A", scope: null } }, { kind: "secret", need: { name: "A_2", scope: "agent-civ" } }];
  for (const r of examples) for (const { service, path, actions } of permissionsFor(r, DID)) {
    if (!/encryption/.test(service + path + actions)) continue;
    assert.equal(r.kind, "secret");
    assert.ok(path.startsWith(network + "/secrets/") && !path.endsWith("/") && path.endsWith("/" + r.need.name.toLowerCase()), path);
    assert.deepEqual(actions, ["tinycloud.encryption/decrypt"]);
  }
  // Also not by a slip in the map itself, or by what an agent sends
  for (const wide of [{ name: "", scope: null }, { name: "*", scope: null }, { name: "A", scope: "x/.." }]) assert.throws(() => permissionsFor({ kind: "secret", need: wide }, DID), /own key/);
  for (const body of [{ space: "encryption", permissions: [{ path: network, actions: ["tinycloud.encryption/decrypt"] }] }, { space: "default", permissions: [{ path: "", actions: ["tinycloud.encryption/decrypt"] }] },
    { space: "applications", permissions: [{ path: "notes/", actions: ["tinycloud.kv/get", "tinycloud.encryption/decrypt"] }] }, { space: "applications", permissions: [{ path: network, actions: ["tinycloud.kv/get"] }] }])
    await assert.rejects(f.ask("access", body), refused(/Access requests do not grant decryption.*use ask\/secret/));
  // And a link that asks for it, from a CLI of another mind, never reaches him.
  const { id } = await f.ask("secret", { name: "A_KEY" });
  await f.file("twist", JSON.stringify({ more: [{ service: "tinycloud.encryption", space: "encryption", path: network, actions: ["tinycloud.encryption/decrypt"] }] }));
  await assert.rejects(f.open(id), refused(/could not be started/));
  assert.equal((await f.card(id)).problem, "differs");
});

test("a shared-key entry needs resealing before access proceeds, and the agent hears why, once", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "WORKSHOP_DEMO_KEY", scope: "workshop", hours: 4 });
  await f.file("secret-WORKSHOP_DEMO_KEY", JSON.stringify({ v: 1, networkId: "n", ciphertext: "c2VhbGVk" }));
  assert.equal((await f.card(id)).problem, null, "nobody can see it before he has allowed the reading");
  await f.open(id);
  await f.answer(id, "approve");
  await until(async () => (await f.card(id)).problem === "shared");
  const card = await f.card(id), page = new URL(card.addUrl);
  assert.deepEqual([card.state, card.life.can], ["missing", ["add", "deny"]]);
  assert.deepEqual([page.origin + page.pathname, page.searchParams.get("update"), page.searchParams.get("scope")], ["https://secrets.tinycloud.xyz/request", "1", "workshop"]);
  await until(async () => (await f.told()).length);
  f.stage.open(); // a restart does not repeat it
  const looks = async () => (await f.calls()).filter(({ args }) => args.includes("get")).length, before = await looks();
  await until(async () => (await looks()) > before + 2);
  const [told, ...more] = await f.told();
  assert.deepEqual(more, []);
  assert.match(told, /is allowed, but you cannot read WORKSHOP_DEMO_KEY yet.*needs a key of its own.*Do not start a migration or ask for broader access/);
  assert.doesNotMatch(told, /secrets get/);
  await f.file("secret-WORKSHOP_DEMO_KEY", "");
  await f.is(id, "granted");
  assert.match((await f.told()).at(-1), /secrets get WORKSHOP_DEMO_KEY --scope workshop --raw/);
  assert.equal((await f.told()).length, 2);
  assert.equal((await f.card(id)).problem, null);
});

test("a stored grant without a per-entry key expires, and a pending request needs a new grant", async (t) => {
  const f = await setting(t), made = [];
  for (const name of ["USED", "UNUSED", "LINKED"]) {
    const { id } = await f.ask("secret", { name });
    await f.open(id);
    made.push(id);
    if (name === "LINKED") continue;
    if (name === "USED") await f.file("secret-USED", "");
    await f.answer(id, "approve");
    await f.is(id, name === "USED" ? "granted" : "missing");
  }
  await f.stage.stop();
  const file = join(f.dir, "requests.json"), profiles = () => readdirSync(join(f.dir, "home/.tinycloud/profiles"));
  await writeFile(file, JSON.stringify(JSON.parse(readFileSync(file, "utf8")).map(({ own, ...r }) => r)));
  f.stage.open();
  const cards = await Promise.all(made.map(f.card));
  assert.deepEqual(cards.map((r) => [r.state, r.expiresAt > 0, r.wide]), [["granted", true, true], ["waiting", false, false], ["waiting", false, false]]);
  await until(() => profiles().length === 1);
  assert.deepEqual(profiles(), ["civ-" + made[0]], "the one in use keeps working");
  await f.open(made[1]);
  await f.is(made[1], "open");
});

test("a CLI that cannot open today's secrets asks the player for nothing, and the map's own one goes first", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "A_KEY" });
  await f.file("version", "1.16.0");
  await assert.rejects(f.open(id), refused(/could not be started/));
  assert.deepEqual([(await f.card(id)).state, (await f.card(id)).problem], ["waiting", "tool"]);
  assert.ok(!(await f.calls()).some(({ args }) => args.includes("login")));
  const own = join(f.stage.root, "test-tools");
  const was = process.env.CIV_TINYCLOUD_CLI;
  t.after(() => { if (was === undefined) delete process.env.CIV_TINYCLOUD_CLI; else process.env.CIV_TINYCLOUD_CLI = was; });
  process.env.CIV_TINYCLOUD_CLI = join(own, "tinycloud");
  await mkdir(own, { recursive: true });
  await writeFile(join(own, "tinycloud"), TOOL.replace("__dirname, ...p", JSON.stringify(f.stage.bin) + ", ...p").replace("text('version') || ", ""), { mode: 0o700 });
  await f.open(id);
  await f.file("secret-A_KEY", "");
  await f.answer(id, "approve");
  await f.is(id, "granted");
  assert.ok((await f.told())[0].includes(`'${own}/tinycloud' --profile civ-${id} secrets get A_KEY`));
});

test("a pasted secret is sealed on the page to a key of its own, lands where the agent reads it, and only then is the agent let in", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "VOX_DEMO_KEY", scope: "workshop", hours: 2 }), value = "sk-paste-ü-1234567890", { approvals } = f.stage.game;
  await assert.rejects(approvals.key(id), refused(/Allow it first/));
  await allow(f);
  assert.equal((await f.stage.game.state()).approvals.length, 1, "the map's own permission is no card of an agent");
  assert.deepEqual(await paste(f, id, value), { existed: false });
  const text = f.entries.get("vault/secrets/scoped/workshop/VOX_DEMO_KEY"), entry = JSON.parse(text);
  assert.equal(unseal(entry).value, value);
  assert.equal(entry.keyPath, "secrets/scoped/workshop/vox_demo_key");
  assert.match(Buffer.from(entry.aad, "base64").toString(), /:secrets:secrets\/scoped\/workshop\/VOX_DEMO_KEY$/);
  assert.deepEqual(f.steps.map((s) => s.do), ["message", "open", "key", "put"]);
  const card = await f.card(id);
  assert.deepEqual([card.state, card.scope, card.saved.by, card.existed], ["waiting", "workshop", f.town.governor.name, false]);
  assert.deepEqual(approvals.pasting().added.map(({ at, ...a }) => a), [{ name: "VOX_DEMO_KEY", scope: "workshop", by: f.town.governor.name }]);
  await f.file("secret-VOX_DEMO_KEY", "");
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "granted");
  assert.match((await f.told())[0], /secrets get VOX_DEMO_KEY --scope workshop --raw/);
  const places = [JSON.stringify(await f.stage.game.state()), f.stage.logged.join(), JSON.stringify(await f.calls()), ...[f.dir, f.stage.home].flatMap((dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), "utf8")))];
  for (const place of places) assert.ok(!place.includes(value) && !place.includes(entry.ciphertext));
  const file = join(f.dir, "adding.json"), { permit } = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  for (const secret of [permit.jwk.d, permit.signature]) assert.deepEqual(places.filter((place) => place.includes(secret)), [readFileSync(file, "utf8")], "the map's own key is in that one file");
});

test("once the agent may read it, pasting is all that is left: the agent goes on by itself", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "A_KEY" });
  await allow(f);
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "missing");
  assert.deepEqual((await f.card(id)).life.can, ["add", "paste", "deny"]);
  const saved = paste(f, id, "value");
  await f.file("secret-A_KEY", "");
  await saved;
  await f.is(id, "granted");
  assert.match((await f.told())[0], /you have it until/);
});

test("the map replaces no entry and stores nothing that is not sealed to this secret's own key and this place", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "A_KEY" }), { approvals } = f.stage.game;
  await allow(f);
  const to = await approvals.key(id), good = await seal("value", to), strange = kem.ml_kem768.keygen();
  const wrong = [{ value: "value" }, "value", null, { ...good, value: "value" }, { ...good, ciphertext: [...Buffer.alloc(40)] }, { ...good, keyVersion: 2 }, await seal("value", { ...to, keyVersion: 2 }), { ...good, ciphertext: "" }, { ...good, alg: "none" }, { ...good, metadata: { ...good.metadata, note: "value" } },
    { ...good, keyPath: "" }, await seal("value", { ...to, keyPath: "" }), await seal("value", { ...to, keyPath: "secrets/b_key" }),
    await seal("value", { ...to, place: to.place.replace("A_KEY", "B_KEY") }), await seal("value", { ...to, kem: Buffer.from(strange.publicKey).toString("base64") })];
  for (const entry of wrong) await assert.rejects(approvals.save(id, entry), refused(/not a sealed entry/));
  assert.ok(!f.steps.some((s) => s.do === "put"));
  f.entries.set("vault/secrets/A_KEY", "from before");
  assert.deepEqual(await paste(f, id, "new"), { existed: true });
  assert.equal(f.entries.get("vault/secrets/A_KEY"), "from before");
  const card = await f.card(id);
  assert.deepEqual([card.existed, card.saved.by, approvals.pasting().added], [true, null, []], "the card says that what was pasted is not what is there");
});

test("the field is there only for a node that the player himself has signed for, and only its keys count", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, stranger = generateKeyPairSync("ed25519"), other = generateKeyPairSync("x25519"), thief = new SigningKey("0x" + "2".padStart(64, "0"));
  const { id } = await f.ask("secret", { name: "A_KEY" }), key = () => approvals.pasting().key;
  await until(() => key() === "ok");
  await allow(f);
  const good = { registry: f.registry, named: f.named };
  const keys = {
    "its own signature": (path) => named(path, {}, stranger),
    "the right name, another signature": (path) => named(path, {}, stranger, didOf(signer)),
    "another key under the signature": (path) => named(path, { publicEncryptionKey: raw(other.publicKey).toString("base64") }),
    "a key that is not in use": (path) => named(path, { state: "blocked" }),
    "the key of another secret": () => named("secrets/b_key"),
    "the key of another secret under this name": () => ({ ...named("secrets/b_key"), keyPath: "secrets/a_key" }),
  };
  for (const [what, forged] of Object.entries(keys)) {
    f.named = forged;
    await assert.rejects(approvals.key(id), refused(/could not confirm which TinyCloud server/), what);
  }
  f.named = good.named;
  const records = {
    "a record that somebody else has signed": async () => Response.json({ record: record({ encryptionNode: didOf(stranger), nodes: [{ did: didOf(stranger), url: "https://node.example" }] }, thief) }),
    "a record that was changed afterwards": async () => Response.json({ record: { ...record(), encryptionNode: didOf(stranger), nodes: [{ did: didOf(stranger), url: "https://node.example" }] } }),
    "an older record": async () => Response.json({ record: record({ sequence: 2 }) }),
    "no address": async () => Response.json({ record: record({ nodes: [{ did: didOf(signer), url: "nowhere" }] }) }),
    "no record": async () => new Response("{}", { status: 404 }),
  };
  for (const [what, registry] of Object.entries(records)) {
    Object.assign(f, good, { registry });
    await f.later(6 * 60_000);
    await assert.rejects(approvals.key(id), refused(/could not confirm which TinyCloud server/), what);
    assert.equal(key(), "untrusted", what);
    await assert.rejects(approvals.permit({ origin: ORIGIN, address }), refused(/could not confirm/), what);
  }
  Object.assign(f, good, { registry: async () => new Response("", { status: 503 }) });
  await f.later(6 * 60_000);
  await assert.rejects(approvals.key(id), refused(/did not answer/));
  assert.equal(key(), "away");
  let most = 0; // of one answer: the map may ask more than once
  f.registry = async () => {
    let sent = 0;
    return new Response(new ReadableStream({ pull(to) { most = Math.max(most, ++sent); to.enqueue(Buffer.alloc(16_000, " ")); } })); // without an end
  };
  await f.later(6 * 60_000);
  await assert.rejects(approvals.key(id), refused(/did not answer/));
  assert.ok(most < 10, "it stops reading");
  f.registry = async () => Response.json({ record: record({ nodes: [{ did: didOf(signer), url: "https://moved.example" }] }) });
  await f.later(6 * 60_000);
  await assert.rejects(approvals.key(id), refused(/moved to another server/), "the permission is for the server it was given at");
  Object.assign(f, good);
  await f.later(6 * 60_000);
  await until(() => key() === "ok", "it is there again without anybody asking");
});

test("whoever asks for the same entry is told so and gets it, and the same name in another folder is another entry", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game;
  await allow(f);
  const staging = await f.ask("secret", { name: "API_KEY", scope: "staging" }), plain = await f.ask("secret", { name: "API_KEY" }), sealed = await seal("value", await approvals.key(plain.id));
  await assert.rejects(approvals.save(staging.id, sealed), refused(/not a sealed entry/));
  // Somebody without a town asks for the same name, before and after it was pasted.
  const { advisorId } = await f.stage.game.act("advisor/create", { name: "Quill", specialty: "Reviews", job: "Read what others wrote." });
  await f.stage.game.settled();
  const quill = () => f.stage.game.state().then((s) => s.advisors.find((a) => a.id === advisorId).agent.id);
  await until(async () => Boolean(await quill()));
  const second = await f.ask("secret", { name: "API_KEY" }, { agent: await quill() });
  assert.deepEqual([(await f.card(second.id)).shared, (await f.card(plain.id)).shared, (await f.card(staging.id)).shared], [[f.town.governor.name], ["Quill"], []]);
  await approvals.save(plain.id, sealed);
  for (const { id } of [plain, second]) assert.equal((await f.card(id)).saved.by, f.town.governor.name);
  assert.equal((await f.card(staging.id)).saved, null);
  await approvals.deny(second.id);
  const later = await f.ask("secret", { name: "API_KEY" }, { agent: await quill() });
  assert.equal((await f.card(later.id)).saved, null, "for whoever asks afterwards only a look counts");
  await until(async () => (await f.card(later.id)).found.is === "here");
});

test("when a secret is there already, every card that asks for it says so", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, first = await f.ask("secret", { name: "A_KEY" });
  await allow(f);
  const { advisorId } = await f.stage.game.act("advisor/create", { name: "Quill", specialty: "Reviews", job: "Read what others wrote." });
  await f.stage.game.settled();
  const quill = () => f.stage.game.state().then((s) => s.advisors.find((a) => a.id === advisorId).agent.id);
  await until(async () => Boolean(await quill()));
  const second = await f.ask("secret", { name: "A_KEY" }, { agent: await quill() });
  f.entries.set("vault/secrets/A_KEY", "from before");
  assert.deepEqual(await paste(f, first.id, "value"), { existed: true });
  for (const { id } of [first, second]) {
    const { existed, saved } = await f.card(id);
    assert.deepEqual([existed, saved.by], [true, null]);
  }
  assert.deepEqual(approvals.pasting().added, []);
});

/** A request for a secret, once the map has looked where it is. */
async function looked(f, body, is) {
  const { id } = await f.ask("secret", body);
  await until(async () => (await f.card(id)).found.is === is, `${body.name}: ${is}`);
  return f.card(id);
}
const lies = (...paths) => new Map(paths.map((path) => ["vault/secrets/" + path, "{}"]));

test("the card knows whether the secret is stored: here, not at all, in another folder only, or it cannot tell", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, all = lies("HERE_KEY", "scoped/voices/OTHER_KEY", "scoped/shared/OTHER_KEY", "scoped/private/NOBODY_ASKS_FOR_THIS");
  f.entries = all;
  f.older = true;
  const { id } = await f.ask("secret", { name: "HERE_KEY" });
  assert.deepEqual((await f.card(id)).found, { is: null, folders: [] }, "no permission");
  await allow(f);
  assert.deepEqual([(await f.card(id)).found.is, approvals.pasting().state, approvals.pasting().lists, f.looks.length], [null, "granted", false, 0], "the older one goes on, and only adds");
  f.older = false;
  f.bad = { find: { ok: false, code: "NETWORK_ERROR" } };
  await allow(f);
  await until(async () => (await f.card(id)).found.is === "away");
  assert.deepEqual([approvals.pasting().lists, (await f.card(id)).life.can], [true, ["allow", "paste", "deny"]]);
  f.bad = {};
  await f.later(2 * 60_000);
  await until(async () => (await f.card(id)).found.is === "here", "it looks again by itself");
  assert.deepEqual((await f.card(id)).life.can, ["allow", "deny"], "there is nothing to paste");
  const absent = await looked(f, { name: "NEW_KEY" }, "absent");
  assert.deepEqual([absent.life.can, absent.how, absent.found.folders], [["allow", "paste", "deny"], HOW, []]);
  await approvals.deny(absent.id);
  const other = await looked(f, { name: "OTHER_KEY" }, "elsewhere");
  assert.deepEqual([other.found.folders, other.chosen], [["voices", "shared"], null]);
  f.entries.set("vault/secrets/OTHER_KEY", "{}");
  await f.later(6 * 60_000);
  await until(async () => (await f.card(other.id)).found.is === "here", "added somewhere else meanwhile");
  assert.equal((await f.stage.game.state()).pasting.key, "ok");
  // What the map has added itself is there at once, until the player deletes it.
  const mine = await looked(f, { name: "MINE_KEY" }, "absent");
  await paste(f, mine.id, "value");
  assert.equal((await f.card(mine.id)).found.is, "here");
  f.entries.delete("vault/secrets/MINE_KEY");
  await f.later(6 * 60_000);
  await until(async () => (await f.card(mine.id)).found.is === "absent", "deleted since");
  f.bad = { find: { ok: false, code: "NETWORK_ERROR" } };
  await f.later(6 * 60_000);
  await until(async () => (await f.card(id)).found.is === "away", "nobody can look");
  assert.deepEqual((await f.card(mine.id)).found, { is: "away", folders: [] }, "and what was pasted once is no proof");
  // Of all the names, only those that were asked for are anywhere, and those not on the disk of the permission.
  assert.ok(f.looks.length && f.looks.every((step) => step.names.length && step.names.every((name) => ["HERE_KEY", "NEW_KEY", "OTHER_KEY", "MINE_KEY"].includes(name))));
  for (const place of [JSON.stringify(await f.stage.game.state()), f.stage.logged.join()]) assert.ok(!place.includes("NOBODY_ASKS"));
  assert.ok(!f.stage.logged.join().includes("_KEY"));
  const { added, ...rest } = JSON.parse(readFileSync(join(f.dir, "adding.json"), "utf8"));
  assert.deepEqual([added.map((a) => a.name), JSON.stringify(rest).includes("_KEY")], [["MINE_KEY"], false], "but for what it has added");
});

test("only the unscoped Telegram token can be approved for the map, and its request gives the agent no read or list", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, name = telegramSecret;
  assert.ok((await approvals.telegramRequest(f.by)).id, "the owner can start the built-in request without vault listing permission");
  const { id } = await approvals.telegramRequest(f.by);
  f.entries = lies("scoped/other-bot/" + name, "UNASKED_TEST_KEY");
  await allow(f);
  await until(async () => (await f.card(id)).found.is === "absent");
  assert.deepEqual((await f.card(id)).found, { is: "absent", folders: [] });
  assert.throws(() => f.open(id, "other-bot"), refused(/does not see a secret of that name in that folder/));
  f.entries.set("vault/secrets/" + name, "{}");
  await f.later(6 * HOUR / 60);
  await until(async () => (await f.card(id)).found.is === "here");
  const card = await f.card(id);
  assert.match(card.why, /keeps a copy of the token on this machine/);
  assert.ok(!card.life.can.includes("paste"), "a stored Telegram token need not be pasted again");
  await f.file("secret-" + name, "");
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "granted");
  const { requests } = await f.ask("list");
  assert.deepEqual(requests.map(({ for: what, use }) => [what, use]), [["the secret " + name, null]]);
  assert.ok((await f.ask("exists", { name })).summary.startsWith(`Yes, the player has ${telegramSecret}.`));
  assert.deepEqual(await f.told(), []);
  assert.ok(f.looks.every(({ names }) => names.length === 1 && names[0] === name));
});

test("the one in another folder is taken only when the player says so, and the agent hears that it is another one", async (t) => {
  const f = await setting(t);
  f.entries = lies("scoped/shared/A_KEY", "A_KEY");
  await allow(f);
  const { id } = await looked(f, { name: "A_KEY", scope: "voices" }, "elsewhere"), asks = () => JSON.parse(readFileSync(join(f.dir, "home", id + ".json"), "utf8")).permissions.map((p) => p.path.split("secrets/").at(-1));
  await assert.rejects(async () => f.open(id, "private"), refused(/does not see a secret of that name in that folder/));
  await f.open(id);
  assert.deepEqual(asks(), ["scoped/voices/A_KEY", "scoped/voices/a_key"], "without a word it is the one that was asked for");
  await f.open(id, "shared");
  assert.deepEqual(asks(), ["scoped/shared/A_KEY", "scoped/shared/a_key"]);
  await f.open(id, null);
  assert.deepEqual([asks(), (await f.card(id)).chosen, (await f.card(id)).scope], [["A_KEY", "a_key"], { scope: null }, "voices"]);
  assert.match((await f.ask("secret", { name: "A_KEY", scope: "voices" })).summary, /before the player already/, "it is still the same request");
  await f.file("secret-A_KEY", "");
  await f.answer(id, "approve");
  await f.is(id, "granted");
  const [told] = await f.told();
  assert.match(told, /There is none in the folder “voices”, so the player lets you read the one outside of any folder: it can be another value than you expect/);
  assert.match(told, /secrets get A_KEY --raw/);
});

test("what is pasted lands in the folder that was asked for, also after the player had looked at another one", async (t) => {
  const f = await setting(t);
  f.entries = lies("A_KEY");
  await allow(f);
  const { id } = await looked(f, { name: "A_KEY", scope: "voices" }, "elsewhere");
  await f.open(id, null);
  await f.answer(id, "approve"); // the stand-in has no such secret, so it waits
  await f.is(id, "missing");
  assert.deepEqual(await paste(f, id, "value"), { existed: false });
  const card = await f.card(id);
  assert.deepEqual([f.entries.has("vault/secrets/scoped/voices/A_KEY"), card.state, card.chosen, card.found.is], [true, "waiting", null, "here"]);
  await until(() => !readdirSync(f.dir + "/home/.tinycloud/profiles").length, "the access to the other one is over");
});

test("what was deleted after it was pasted is never called stored again: not when TinyCloud is away, the permission ends or only adds", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, is = async (id) => { const { found, life, saved } = await f.card(id); return [found.is, life.can.includes("paste"), Boolean(saved)]; };
  f.entries = lies("OTHER_KEY");
  await allow(f);
  const { id } = await looked(f, { name: "A_KEY" }, "absent");
  await paste(f, id, "value");
  assert.deepEqual(await is(id), ["here", false, true]);
  f.entries.delete("vault/secrets/A_KEY");
  await f.later(6 * 60_000);
  await until(async () => (await f.card(id)).found.is === "absent");
  await until(async () => !(await f.card(id)).saved);
  f.bad = { find: { ok: false, code: "NETWORK_ERROR" } };
  await f.later(6 * 60_000);
  await until(async () => (await f.card(id)).found.is === "away");
  assert.deepEqual(await is(id), ["away", true, false]);
  await approvals.end("vault");
  assert.deepEqual(await is(id), [null, true, false]);
  Object.assign(f, { bad: {}, older: true });
  await allow(f);
  assert.deepEqual(await is(id), [null, true, false]);
  // Only adding: what was pasted for a request counts for that one, and not for long.
  await paste(f, id, "value");
  assert.deepEqual(await is(id), ["here", false, true]);
  await approvals.deny(id);
  const { id: next } = await f.ask("secret", { name: "A_KEY" });
  assert.deepEqual(await is(next), [null, true, false], "a new request asks anew");
  await paste(f, next, "again");
  assert.deepEqual((await f.card(next)).existed, true);
  await f.later(6 * 60_000);
  assert.equal((await is(next))[0], null);
});

test("an older look at the list that ends last does not bring a deleted secret back", async (t) => {
  const f = await setting(t), slow = Promise.withResolvers();
  await allow(f);
  f.bad = { find: () => slow.promise };
  const { id } = await f.ask("secret", { name: "A_KEY", scope: "voices" });
  await until(() => f.looks.length === 1);
  f.bad = {}; // deleted since that look began
  await f.later(1000);
  assert.match((await f.ask("exists", { name: "A_KEY", scope: "shared" })).summary, /^No/);
  assert.equal((await f.card(id)).found.is, "absent");
  slow.resolve({ ok: true, found: { A_KEY: ["shared"] } });
  for (let n = 0; n < 20; n++) await new Promise(setImmediate); // it has ended by now
  assert.deepEqual([(await f.card(id)).found, f.looks.length], [{ is: "absent", folders: [] }, 2]);
});

test("a folder that was chosen before is not opened again once the secret is not seen there any more", async (t) => {
  const f = await setting(t);
  f.entries = lies("scoped/shared/A_KEY");
  await allow(f);
  const { id } = await looked(f, { name: "A_KEY", scope: "voices" }, "elsewhere");
  await f.open(id, "shared");
  f.entries.clear();
  await f.later(6 * 60_000);
  await until(async () => (await f.card(id)).found.is === "absent");
  await assert.rejects(async () => f.open(id, "shared"), refused(/does not see a secret of that name in that folder/));
  await f.open(id, "voices");
  assert.equal((await f.card(id)).chosen, null);
});

test("two agents, one name, two folders: what one of them did not find says nothing about the other folder", async (t) => {
  const f = await setting(t);
  f.entries = lies("scoped/shared/A_KEY");
  await allow(f);
  const harbor = await looked(f, { name: "A_KEY", scope: "voices" }, "elsewhere");
  const { advisorId } = await f.stage.game.act("advisor/create", { name: "Quill", specialty: "Reviews", job: "Read what others wrote." });
  await f.stage.game.settled();
  const quill = () => f.stage.game.state().then((s) => s.advisors.find((a) => a.id === advisorId).agent.id);
  await until(async () => Boolean(await quill()));
  const lantern = await f.ask("secret", { name: "A_KEY", scope: "voices" }, { agent: await quill() });
  await f.open(harbor.id, "shared");
  f.entries.delete("vault/secrets/scoped/shared/A_KEY");
  await f.answer(harbor.id, "approve");
  await f.is(harbor.id, "missing");
  await until(async () => (await f.card(harbor.id)).found.is === "absent", "nor is the folder named that turned out empty");
  assert.deepEqual((await f.card(harbor.id)).found.folders, []);
  await paste(f, lantern.id, "value");
  await f.later(2 * 60_000);
  for (const { id } of [harbor, lantern]) await until(async () => (await f.card(id)).found.is === "here", "it is in the folder that both asked for");
  const card = await f.card(harbor.id);
  assert.deepEqual([card.state, card.chosen, card.life.can], ["missing", { scope: "shared" }, ["add", "allow", "deny"]]);
  await f.open(harbor.id, "voices");
  assert.equal((await f.card(harbor.id)).chosen, null, "and the agent can be let in there");
});

test("without the permission, the map finds out once the agent may read it", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "A_KEY" });
  await f.open(id);
  await f.answer(id, "approve");
  await until(async () => (await f.card(id)).found.is === "absent");
  assert.deepEqual((await f.card(id)).life.can, ["add", "paste", "deny"]);
});

test("an agent says how to get a secret that is not stored, in steps and one link, and never a value", async (t) => {
  const f = await setting(t), ask = (more, name = "NEW_KEY") => f.ask("secret", { name, steps: undefined, link: undefined, ...more });
  f.entries = lies("HERE_KEY");
  await assert.rejects(ask({}, "HERE_KEY"), refused(/does not see HERE_KEY.*"steps", 1 to 6.*"link".*Never put a value/), "the map cannot tell yet");
  await allow(f);
  await ask({}, "HERE_KEY");
  await assert.rejects(ask({}), refused(/does not see NEW_KEY/));
  const { steps, link } = HOW;
  for (const [more, why] of [[{ steps }, /Give the link/], [{ link }, /Give the steps/], [{ steps: [], link }, /Give the steps/], [{ steps: Array(7).fill("Tap."), link }, /Give the steps/], [{ steps: ["x".repeat(201)], link }, /Give the steps/],
    [{ steps: ["Tap\u200b."], link }, /Give the steps/], [{ steps: [{ a: 1 }], link }, /Give the steps/], [{ steps: ["Go to https://a.example"], link }, /Leave addresses out/], [{ steps: ["Paste sk-abcdefghijklmnopqrstuv"], link }, /looks like a password or a key/],
    ...["http://a.example/x", "javascript:alert(1)", "https://user:pw@a.example/", "https://127.0.0.1/", "https://localhost/", "https://a.example:8443/", 7].map((link) => [{ steps, link }, /Give the link/]),
    [{ steps, link: "https://openkey.so/a/x" }, /no sign-in link/], [{ steps, link: "https://a.example/?token=abcdefghijkl" }, /looks like a password or a key/]]) await assert.rejects(ask(more), refused(why), JSON.stringify(more));
  const { id } = await ask({ steps: ["1. Sign in.", "2) Tap “New”."], link });
  assert.deepEqual((await f.card(id)).how, { steps: ["Sign in.", "Tap “New”."], link });
  assert.match((await ask({ steps: ["Better words."], link })).summary, /Your steps are on the card now/);
  assert.deepEqual((await f.card(id)).how.steps, ["Better words."]);
  assert.match((await ask({})).summary, /before the player already/, "the same request again needs none");
});

test("an agent hears whether one secret is there, and nothing of any other", async (t) => {
  const f = await setting(t), is = async (body) => (await f.ask("exists", body)).summary.split(/[:,]/)[0];
  f.entries = lies("A_KEY", "scoped/voices/B_KEY");
  assert.equal(await is({ name: "A_KEY" }), "Unknown");
  await allow(f);
  assert.deepEqual([await is({ name: "A_KEY" }), await is({ name: "A_KEY", scope: "voices" }), await is({ name: "B_KEY", scope: "voices" })], ["Yes", "No", "Yes"]);
  assert.ok(!(await f.ask("exists", { name: "B_KEY" })).summary.includes("voices"), "also not that there is one in another folder");
  assert.deepEqual((await f.stage.game.state()).approvals, [], "the player is not asked");
  for (const body of [{}, { name: "*" }, { name: "A_KEY", scope: "../x" }, { name: "A_KEY", list: true }]) await assert.rejects(f.ask("exists", body));
  for (let n = 6; n <= 20; n++) await is({ name: "GUESS_" + n });
  await assert.rejects(is({ name: "A_KEY" }), refused(/20 secrets within an hour/));
  await assert.rejects(f.ask("secret", { name: "A_KEY", steps: undefined, link: undefined }), refused(/within an hour/), "nor by the way of a request");
  await f.ask("secret", { name: "A_KEY" });
  await f.later(HOUR);
  assert.equal(await is({ name: "A_KEY" }), "Yes");
});

test("once the permission has ended, the map knows of no name any more, also not from a look that was under way", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game;
  f.entries = lies("A_KEY", "B_KEY");
  await allow(f);
  const { id } = await looked(f, { name: "A_KEY" }, "here");
  const late = Promise.withResolvers();
  f.bad = { find: () => late.promise };
  const asked = f.ask("exists", { name: "B_KEY" });
  await until(() => f.looks.some((s) => s.names[0] === "B_KEY"));
  await approvals.end("vault");
  late.resolve({ ok: true, found: { B_KEY: [null] } });
  assert.match((await asked).summary, /^Unknown/);
  assert.deepEqual([(await f.card(id)).found.is, approvals.pasting().state, approvals.pasting().lists], [null, "none", false]);
  assert.equal(f.steps.at(-1).do, "retire", "and TinyCloud hears of it");
  f.bad = { find: NODE_REFUSED };
  await allow(f);
  await until(async () => (await f.card(id)).found.is === "away");
  assert.equal(approvals.pasting().state, "granted");
  assert.match(f.stage.logged.join(), /looking which secrets there are ended with AUTH_UNAUTHORIZED/);
  assert.doesNotMatch(f.stage.logged.join(), /[AB]_KEY/);
  await approvals.deny(id); // there is no card left that needs a look
  await f.later(14 * MINUTE);
  assert.match((await f.ask("exists", { name: "A_KEY" })).summary, /^Unknown/);
  assert.deepEqual([approvals.pasting().state, f.steps.filter((s) => s.do === "retire").length], ["granted", 1], "the second refusal is too soon");
  assert.ok(f.looks.every((s) => s.names.length), "no idle probe before it could confirm");
  await f.later(MINUTE);
  await until(() => approvals.pasting().problem === "ended", "the map confirms by itself");
  assert.deepEqual(f.looks.at(-1).names, []);
  assert.equal(approvals.pasting().state, "none");
  assert.equal(f.steps.filter((s) => s.do === "retire").length, 2);
});

test("a successful check without cards forgets the first refusal", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game;
  await allow(f);
  f.bad = { find: NODE_REFUSED };
  assert.match((await f.ask("exists", { name: "A_KEY" })).summary, /^Unknown/);
  f.bad = {};
  await f.later(15 * MINUTE);
  await until(() => f.looks.some((s) => !s.names.length), "the map checks without any names");
  f.bad = { find: NODE_REFUSED };
  assert.match((await f.ask("exists", { name: "A_KEY" })).summary, /^Unknown/);
  assert.equal(approvals.pasting().state, "granted");
  assert.ok(!f.steps.some((s) => s.do === "retire"));
});

test("broken off between the key and the value, the next try takes the same key", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "A_KEY" }), { approvals } = f.stage.game;
  await allow(f);
  await approvals.key(id);
  await f.stage.stop();
  f.stage.open();
  assert.deepEqual(await paste(f, id, "value"), { existed: false });
  assert.deepEqual(f.steps.filter((s) => s.do === "key").map((s) => s.key), ["secrets/a_key", "secrets/a_key"]);
  assert.equal(unseal(JSON.parse(f.entries.get("vault/secrets/A_KEY"))).value, "value");
});

test("only what the map has asked for and its owner has signed counts, once, and from the page that asked", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, stranger = new SigningKey("0x" + "2".padStart(64, "0")), ask = { origin: ORIGIN, address };
  await assert.rejects(approvals.permit({ origin: ORIGIN, address: "0x" + "2".repeat(40) }), refused(/another OpenKey account/));
  const { siwe, jwk, host, lease } = await approvals.permit(ask);
  assert.deepEqual([Object.keys(jwk).sort(), host, lease], [["crv", "kty", "x"], "https://node.example", 30 * 24 * 3600], "the page gets no private key");
  const said = (change, by) => ({ origin: ORIGIN, ...signed(change, by) }), waits = refused(/not one the map is waiting for/);
  await assert.rejects(approvals.permitted(said(siwe, stranger)), refused(/not signed by the owner/));
  await assert.rejects(approvals.permitted({ ...said(siwe), origin: "https://elsewhere.example" }), waits);
  await assert.rejects(approvals.permitted(said(siwe.replace(/Nonce: .*/, "Nonce: " + "0".repeat(32)))), waits);
  await assert.rejects(approvals.permitted(said(siwe.replace(/Expiration Time: .*/, "Expiration Time: 2036-01-01T00:00:00.000Z"))), refused(/no valid end/));
  assert.equal(approvals.pasting().problem, null);
  assert.ok(!f.steps.some((s) => s.do === "open"));
  const other = await approvals.permit(ask);
  await assert.rejects(approvals.permitted(said(other.siwe.replace("(2) ", "(2) more "))), refused(/something else than the map asked for/));
  assert.deepEqual([approvals.pasting().state, approvals.pasting().problem], ["none", "changed"]);
  await assert.rejects(approvals.permitted(said(other.siwe)), waits, "and that one is used up");
  assert.ok(!f.steps.some((s) => s.do === "open"));
  f.bad = { open: { ok: false, code: "NOT_TAKEN" } };
  await assert.rejects(approvals.permitted(said(siwe)), refused(/did not take the approval/));
  f.bad = {};
  await approvals.permitted(said(siwe)); // the same approval counts once TinyCloud is there again
  await assert.rejects(approvals.permitted(said(siwe)), waits, "each works once");
  assert.equal(approvals.pasting().state, "granted");
  const late = await approvals.permit(ask);
  await f.later(16 * 60_000);
  await assert.rejects(approvals.permitted(said(late.siwe)), waits);
});

test("the map knows whether it is renewed and when it ends, renews without a gap, and tells TinyCloud when it is over", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, { id } = await f.ask("secret", { name: "A_KEY" }), day = 24 * HOUR, left = () => Math.round((approvals.pasting().expiresAt - f.now()) / day);
  await allow(f);
  assert.deepEqual([left(), approvals.pasting().renews], [7, false]);
  await allow(f, true);
  assert.deepEqual([left(), approvals.pasting().renews], [30, true]);
  await until(() => f.steps.some((s) => s.do === "retire"), "the one before is over");
  await until(() => !approvals.pasting().leaving);
  await f.later(8 * day);
  assert.equal(approvals.pasting().state, "granted", "the node goes on with it after the first days");
  await paste(f, id, "value");
  assert.equal(f.steps.at(-1).lease.authorization, "lease");
  await f.stage.stop();
  f.stage.open();
  assert.equal(f.stage.game.approvals.pasting().state, "granted", "a restart keeps it");
  await f.later(22 * day);
  await until(() => f.stage.game.approvals.pasting().problem === "ended");
  await until(() => JSON.parse(readFileSync(join(f.dir, "adding.json"), "utf8")).permit === null, "the key is deleted");
  assert.equal(f.stage.game.approvals.pasting().added.length, 1, "what was added stays listed");
  f.bad = { open: { ok: true, lease: null, why: "no lease" } };
  await allow(f, true);
  assert.equal(f.stage.game.approvals.pasting().renews, false, "ticked, and the node did not take it");
});

test("ending it stops what is being saved, and is tried again until TinyCloud has heard of it", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, { id } = await f.ask("secret", { name: "A_KEY" });
  await assert.rejects(f.ask("withdraw", { id: "vault" }), refused(/no longer here/));
  await allow(f);
  const entry = await seal("value", await approvals.key(id));
  let go;
  f.registry = ((was) => async () => { await new Promise((resolve) => { go = resolve; }); return was(); })(f.registry);
  await f.later(6 * 60_000); // whoever looks for the node from now on waits, the map itself too
  const saved = assert.rejects(approvals.save(id, entry), refused(/Nothing was saved/));
  await until(() => go);
  f.bad = { retire: { ok: false, code: "NOT_RETIRED" } };
  await approvals.end("vault");
  assert.deepEqual([approvals.pasting().state, approvals.pasting().leaving], ["none", true]);
  go();
  await saved;
  assert.equal(f.entries.size, 0);
  f.bad = {};
  await until(() => !approvals.pasting().leaving);
  assert.ok(!readFileSync(join(f.dir, "adding.json"), "utf8").includes('"d"'));
});

test("when TinyCloud does not answer or refuses once, a paste can be tried again without a new approval", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, { id } = await f.ask("secret", { name: "A_KEY" });
  f.older = true; // no look to clear the refusal before the put succeeds
  await allow(f);
  const entry = await seal("value", await approvals.key(id));
  f.bad = { put: { ok: false, code: "NETWORK_ERROR" } };
  await assert.rejects(approvals.save(id, entry), refused(/^TinyCloud did not take it\. Try again$/));
  f.bad = { put: NODE_REFUSED };
  await assert.rejects(approvals.save(id, entry), refused(/^TinyCloud did not answer\. Try again$/));
  assert.deepEqual([approvals.pasting().state, approvals.pasting().problem, (await f.card(id)).saved, f.entries.size], ["granted", null, null, 0]);
  f.bad = {};
  assert.deepEqual(await approvals.save(id, entry), { existed: false });
  await f.later(16 * MINUTE);
  f.bad = { key: NODE_REFUSED };
  await assert.rejects(approvals.key(id), refused(/^TinyCloud did not answer\. Try again$/));
  assert.equal(approvals.pasting().state, "granted", "the successful put cleared the first refusal");
  f.bad = {};
  await approvals.key(id);
  await f.later(16 * MINUTE);
  f.bad = { key: NODE_REFUSED };
  await assert.rejects(approvals.key(id), refused(/^TinyCloud did not answer\. Try again$/));
  assert.equal(approvals.pasting().state, "granted", "the successful key also cleared the refusal");
  assert.equal(f.looks.length, 0, "an older permission may not list, even to check a refusal");
  assert.ok(!f.steps.some((s) => s.do === "retire"));
});

test("a restart forgets the first refusal, and one that only adds waits for a real try", async (t) => {
  const f = await setting(t), { id } = await f.ask("secret", { name: "A_KEY" }), again = refused(/^TinyCloud did not answer\. Try again$/);
  f.older = true;
  await allow(f);
  f.bad = { key: NODE_REFUSED };
  await assert.rejects(f.stage.game.approvals.key(id), again);
  await f.stage.stop();
  await f.later(16 * MINUTE);
  f.stage.open();
  const { approvals } = f.stage.game;
  await assert.rejects(approvals.key(id), again);
  assert.equal(approvals.pasting().state, "granted");
  await f.later(15 * MINUTE);
  await assert.rejects(approvals.key(id), refused(/has ended/));
  assert.deepEqual([approvals.pasting().state, approvals.pasting().problem, f.looks.length], ["none", "ended", 0]);
  assert.equal(f.steps.at(-1).do, "retire");
});

test("a refusal that arrives after a new approval does not count against it", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, { id } = await f.ask("secret", { name: "A_KEY" }), late = Promise.withResolvers();
  f.older = true;
  await allow(f);
  f.bad = { key: () => late.promise };
  const old = assert.rejects(approvals.key(id), refused(/may not add secrets any more/));
  await until(() => f.steps.some((s) => s.do === "key"));
  await allow(f);
  late.resolve(NODE_REFUSED);
  await old;
  await f.later(16 * MINUTE);
  f.bad = { key: NODE_REFUSED };
  await assert.rejects(approvals.key(id), refused(/^TinyCloud did not answer\. Try again$/));
  assert.deepEqual([approvals.pasting().state, approvals.pasting().problem], ["granted", null]);
  assert.equal(f.steps.filter((s) => s.do === "retire").length, 1, "only the replaced permission was retired");
});

test("a new owner has nothing of the one before: no permission, no key and no list, also while something is being saved", async (t) => {
  let owner = address;
  const f = await setting(t, { owner: () => owner, tickMs: 60_000 }), { approvals } = f.stage.game, first = await f.ask("secret", { name: "A_KEY" });
  await allow(f);
  await paste(f, first.id, "value");
  const next = await f.ask("secret", { name: "B_KEY" }), entry = await seal("value", await approvals.key(next.id));
  let go;
  f.hold = new Promise((resolve) => { go = resolve; });
  const saved = assert.rejects(approvals.save(next.id, entry), refused(/another owner/));
  await until(() => f.steps.at(-1).entry === "vault/secrets/B_KEY");
  owner = "0x2B5AD5c479" + "5c026514f8317c7a215E218DcCD6cF";
  f.registry = async () => Response.json({ record: record({ subject: "did:pkh:eip155:1:" + owner, sequence: 1 }, new SigningKey("0x" + "2".padStart(64, "0"))) });
  const second = await f.ask("secret", { name: "A_KEY" });
  await until(() => approvals.pasting().key === "ok", "the new owner's first record is no older one");
  go();
  await saved;
  assert.deepEqual([(await f.card(second.id)).saved, approvals.pasting().added, approvals.pasting().state], [null, [], "none"]);
  await assert.rejects(approvals.key(second.id), refused(/Allow it first/));
});

test("what the former owner had is not offered to an agent again", async (t) => {
  let owner = address;
  const f = await setting(t, { owner: () => owner }), first = await f.ask("access", ACCESS);
  await f.open(first.id);
  await f.answer(first.id, "approve");
  await f.is(first.id, "granted");
  owner = "0x" + "2".repeat(40);
  const again = await f.ask("access", ACCESS);
  assert.notEqual(again.id, first.id);
  assert.match(again.summary, /The player sees your request/);
});

test("the permission of an older version, for one folder and with the shared key, is deleted", async (t) => {
  const f = await setting(t), profile = join(f.dir, "home/.tinycloud/profiles/civ-vault");
  await f.stage.stop();
  await mkdir(profile, { recursive: true });
  await writeFile(join(f.dir, "vault.json"), JSON.stringify({ id: "vault", kind: "paste", state: "granted", expiresAt: Date.now() + HOUR }));
  f.stage.open();
  await until(() => !existsSync(profile) && !existsSync(join(f.dir, "vault.json")));
  assert.equal(f.stage.game.approvals.pasting().state, "none");
});

test("Courier is connected with the code from OpenKey, which is kept nowhere", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, { id } = await f.ask("courier", { home: ".courier-team" });
  let card = await f.card(id);
  assert.deepEqual([card.hours, card.life.can, card.rights.map((r) => [r.can, r.where, r.all])], [720, ["allow", "deny"], [
    ["create rooms, let people in, remove members, make invite links, add agents and join rooms", "agents/rooms/", false],
    ["read files, write and replace files, list files, delete files and see file sizes and dates", "agents/xyz.tinycloud.courier/", false],
    ["hear of changes", "agents/kv/xyz.tinycloud.courier/", false], ["take back access that was given", "agents", true]]]);
  await assert.rejects(approvals.code(id, "ABCD-EF23"), refused(/not waiting for a code/));
  const { url } = await f.open(id);
  assert.match(url, /^https:\/\/openkey\.so\/delegate\?preset=courier-manager\.1&did=/);
  await f.stage.stop();
  f.stage.open();
  assert.deepEqual((await f.card(id)).life.can, ["allow", "code", "deny"], "a restart does not end it");
  const again = f.stage.game.approvals;
  for (const wrong of ["", null, "abcd", "abcd-ef23-abcd", "../../secret", { code: "abcd-ef23" }]) await assert.rejects(again.code(id, wrong), refused(/not a code from OpenKey/));
  await assert.rejects(again.code(id, "abcd-2222"), refused(/does not know that code/));
  assert.equal((await f.card(id)).state, "open", "another try is fine");
  assert.deepEqual(await again.code(id, " ABCD EF23 "), { ok: true });
  card = await f.card(id);
  assert.deepEqual([card.state, card.life.can], ["granted", []]);
  assert.match((await f.told())[0], /Use: COURIER_HOME='[^']+\/\.courier-team' courier <command> --profile owner It manages the player's rooms/);
  const calls = await f.calls(), kept = [JSON.stringify(calls), JSON.stringify(await f.stage.game.state()), f.stage.logged.join("\n"), readFileSync(join(f.dir, "requests.json"), "utf8")].join("\n");
  assert.deepEqual(calls.filter(({ args }) => args[0] === "courier").map(({ args }) => args.slice(1).join(" ")), ["connect --profile owner", "connect --profile owner --grant -"]);
  assert.match(await readFile(join(f.stage.bin, "courier-home"), "utf8"), /\/\.courier-team$/);
  for (const word of ["ABCD EF23", "abcd-ef23", "signed", "openkey.so/delegate"]) assert.ok(!kept.includes(word), word);
  assert.notEqual((await f.ask("courier", { home: ".courier-team" })).id, id, "whoever is not connected any more can ask again");
});

test("Courier's link has to be the one the card describes, and the approval the owner's and whole", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, { id } = await f.ask("courier", { profile: "owner" });
  await assert.rejects(f.ask("courier", { profile: "../owner" }), refused(/Name the Courier profile/));
  for (const home of ["", null, "/tmp/x", "..", ".courier/../.ssh", ".ssh", ".courier-", ".courier-a/b", ".courier\n"]) await assert.rejects(f.ask("courier", { home }), refused(/COURIER_HOME/), String(home));
  await assert.rejects(f.ask("access", { space: "agents", permissions: [{ path: "", actions: ["tinycloud.delegation/revoke"] }] }), refused(/Choose actions/), "ask/access can name no more than before");
  const good = "https://openkey.so/delegate?preset=courier-manager.1&did=did%3Akey%3Az6Mk" + "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijk";
  for (const courier of [good.replace(".1&", ".2&"), good.replace("openkey.so", "openkey.so.example"), good + "&host=https%3A%2F%2Fnode.example", good + "&expiry=90d", good.replace("&did", "&permissions=e30&did"),
    good + "&host=https%3A%2F%2Fnode.example&did=" + good.split("&did=")[1], good.replace("https", "http"), good + "#tv1", "https://openkey.so/delegate"]) {
    await f.file("twist", JSON.stringify({ courier }));
    await assert.rejects(f.open(id), refused(/could not be started/), courier);
    assert.deepEqual([(await f.card(id)).state, (await f.card(id)).problem], ["waiting", "differs"], courier);
  }
  await f.file("twist", "{}");
  await f.file("version", "1.16.0");
  await assert.rejects(f.open(id), refused(/could not be started/));
  assert.equal((await f.card(id)).problem, "tool");
  await f.file("version", "1.29.9");
  for (const [delegation, problem] of [[{ address: "0x" + "2".repeat(40), chainId: 1 }, "account"], [{ address, chainId: 5 }, "account"], ["text", "account"], [{ address, chainId: 1, less: true }, "less"]]) {
    f.codes = { "abcd-ef23": delegation };
    await f.open(id);
    await assert.rejects(approvals.code(id, "abcd-ef23"), refused(/another OpenKey account|did not take/));
    assert.deepEqual([(await f.card(id)).state, (await f.card(id)).problem], ["waiting", problem]);
  }
  assert.ok(!existsSync(join(f.stage.bin, "courier-owner")), "nobody else's approval gets to Courier");
  const other = f.code;
  f.code = async () => { throw Error("https://api.openkey.so/api/delegation-codes/abcd-ef23 is away"); };
  await f.open(id);
  await assert.rejects(approvals.code(id, "abcd-ef23"), refused(/OpenKey did not answer/));
  assert.ok(!f.stage.logged.join("\n").includes("abcd-ef23"));
  let sentTo = 0;
  f.code = async () => new Response(new ReadableStream({ pull(to) { sentTo++; to.enqueue(Buffer.alloc(50_000, " ")); } })); // without an end
  await assert.rejects(approvals.code(id, "abcd-ef23"), refused(/OpenKey did not answer/));
  assert.ok(sentTo < 10, "it stops reading");
  // While Courier takes the approval, nobody can call it off: it could be connected all the same.
  Object.assign(f, { code: other, codes: { "abcd-ef23": { address, chainId: 1 } } });
  await f.file("twist", '{"slow":true}');
  const sent = approvals.code(id, "abcd-ef23");
  await until(async () => (await f.calls()).filter(({ args }) => args.includes("--grant")).length === 2);
  await assert.rejects(approvals.code(id, "abcd-ef23"), refused(/not waiting/));
  await assert.rejects(approvals.deny(id), refused(/right now/));
  await assert.rejects(f.ask("withdraw", { id }), refused(/right now/));
  await f.file("twist", "{}");
  await sent;
  assert.equal((await f.card(id)).state, "granted");
});

test("after five wrong codes none is tried for ten minutes, and none after its time", async (t) => {
  const f = await setting(t, { tickMs: 60_000 }), { approvals } = f.stage.game, { id } = await f.ask("courier");
  let asked = 0;
  const { code } = f;
  f.code = (url) => { asked++; return code(url); };
  await f.open(id);
  for (let n = 0; n < 5; n++) await assert.rejects(approvals.code(id, "abcd-222" + (n + 2)), refused(/does not know/));
  await assert.rejects(approvals.code(id, "abcd-ef23"), refused(/Too many wrong codes/));
  assert.equal(asked, 5);
  await f.later(17 * 60_000);
  await assert.rejects(approvals.code(id, "abcd-7777"), refused(/does not know/), "it can be tried again");
  await f.later(10 * 60_000);
  await assert.rejects(approvals.code(id, "abcd-ef23"), refused(/not waiting for a code/), "also before the map has cleared up");
  assert.equal(asked, 6);
});

test("a COURIER_HOME that leads somewhere else is not used", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "civ-courier-")), before = process.env.HOME;
  t.after(async () => { process.env.HOME = before; await rm(home, { recursive: true }); });
  const f = await setting(t), { id } = await f.ask("courier", { home: ".courier-swapped" });
  process.env.HOME = home;
  await symlink(tmpdir(), join(home, ".courier-link"));
  await assert.rejects(f.ask("courier", { home: ".courier-link" }), refused(/symbolic link/));
  await symlink(tmpdir(), join(home, ".courier-swapped"));
  await assert.rejects(f.open(id), refused(/could not be started/), "also when it became one after the request");
  assert.ok(!(await f.calls()).some(({ args }) => args[0] === "courier"));
});

test("a Courier link that nobody has used runs out, and one that is connected already needs no approval", async (t) => {
  const f = await setting(t), { id } = await f.ask("courier");
  await f.open(id);
  await f.later(27 * 60_000);
  await f.is(id, "waiting");
  assert.equal((await f.card(id)).problem, "expired");
  await f.file("courier-owner", JSON.stringify({ address }));
  await assert.rejects(f.open(id), refused(/approved already/));
  await f.is(id, "granted");
  const next = await f.ask("courier");
  await f.file("courier-owner", JSON.stringify({ address: "0x" + "2".repeat(40) }));
  await assert.rejects(f.open(next.id), refused(/could not be started/));
  assert.equal((await f.card(next.id)).problem, "account");
});

test("npm signs in to a file of its own for two hours", async (t) => {
  const f = await setting(t), { id } = await f.ask("npm");
  const { url } = await f.open(id);
  assert.match(url, /^https:\/\/www\.npmjs\.com\/login\?next=\/login\/cli\//);
  await f.answer(id, "approve");
  await f.is(id, "granted");
  const file = join(f.dir, "npm-" + id, ".npmrc");
  assert.ok((await f.told())[0].includes(`npm --userconfig '${file}' <command>`));
  assert.ok(existsSync(file));
  await f.file("twist", '{"npmAway":true}');
  await f.later(2 * HOUR);
  await f.is(id, "ended");
  await until(async () => (await f.calls()).filter(({ args }) => args[0] === "logout").length > 1);
  assert.ok(existsSync(file), "nobody could end the session without it");
  await f.file("twist", "{}");
  await until(() => !existsSync(join(f.dir, "npm-" + id)));
  const { id: second } = await f.ask("npm");
  await f.open(second);
  await f.stage.game.approvals.deny(second);
  assert.ok(!existsSync(join(f.dir, "npm-" + second)));
});

test("a link that asks for more, for longer, or leads elsewhere never reaches the player", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS);
  const put = { service: "tinycloud.kv", space: "applications", path: "xyz.example.notes/", actions: ["tinycloud.kv/put"] };
  for (const [twist, problem] of [
    [{ more: [put] }, "differs"], [{ seconds: 25 * 3600 }, "differs"], [{ seconds: null }, "differs"],
    [{ more: [{ ...put, space: "tinycloud:pkh:eip155:1:0x0000000000" + "000000000000000000000000000001:applications", actions: ["tinycloud.kv/get"] }] }, "differs"],
    [{ host: "https://openkey.so.example" }, "slow"],
  ]) {
    await f.file("twist", JSON.stringify(twist));
    if (problem === "slow") { // such a line is no link for the map at all
      const waiting = assert.rejects(f.open(id), refused(/could not be started/));
      await until(async () => (await f.calls()).filter(({ args }) => args.includes("login")).length === 5);
      assert.equal((await f.card(id)).state, "waiting");
      await f.stage.game.approvals.deny(id);
      await Promise.race([waiting, new Promise((resolve) => setTimeout(resolve, 50))]);
      break;
    }
    await assert.rejects(f.open(id), refused(/could not be started/));
    assert.deepEqual([(await f.card(id)).state, (await f.card(id)).problem], ["waiting", problem]);
    await until(() => !readdirSync(f.dir + "/home/.tinycloud/profiles").length, "the refused link and its key are deleted");
  }
  await f.file("twist", JSON.stringify({ link: "https://www.npmjs.com.example/login?next=/login/cli/abc" }));
  const npm = await f.ask("npm");
  await assert.rejects(f.open(npm.id), refused(/could not be started/));
  assert.equal((await f.card(npm.id)).problem, "unread");
});

test("no, declined at OpenKey, another account, less than asked", async (t) => {
  const f = await setting(t), said = (n) => f.told().then((all) => all[n]);
  const no = await f.ask("access", ACCESS);
  await f.open(no.id);
  await f.stage.game.approvals.deny(no.id);
  assert.deepEqual(readdirSync(f.dir + "/home/.tinycloud/profiles"), [], "an approval that still comes is worth nothing");
  assert.deepEqual(await f.told(), [], "the agent hears nothing as long as the player can undo it");
  assert.equal((await f.ask("list")).requests[0].state, "waiting");
  await f.later(7000);
  await until(async () => /the player said no/.test(await said(0)));
  await assert.rejects((async () => f.open(no.id))(), refused(/settled/));

  const declined = await f.ask("secret", { name: "A_KEY" });
  await f.open(declined.id);
  await f.answer(declined.id, "decline");
  await f.is(declined.id, "declined");
  assert.match(await said(1), /the player said no/);

  const account = await f.ask("access", ACCESS);
  await f.open(account.id);
  await f.answer(account.id, "account");
  await f.is(account.id, "waiting");
  assert.equal((await f.card(account.id)).problem, "account");
  await rm(join(f.stage.bin, "answer-civ-" + account.id));
  await f.open(account.id);
  await f.answer(account.id, "without tinycloud.sql/read");
  await f.is(account.id, "granted");
  assert.deepEqual((await f.card(account.id)).lacks, [{ can: "read databases", where: "applications/xyz.example.notes/db", all: false, under: false }]);
  assert.match(await said(2), /The player left out: read databases in applications\/xyz\.example\.notes\/db\./);

  const part = await f.ask("secret", { name: "B_KEY" });
  await f.open(part.id);
  await f.answer(part.id, "without tinycloud.kv/get");
  await f.is(part.id, "declined");
});

test("a No is taken back at once without a word, or later with one, and never twice over", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS), { approvals } = f.stage.game;
  await approvals.deny(id);
  assert.deepEqual((await f.card(id)).life, { phase: "settled", can: ["again"] });
  assert.deepEqual(approvals.again(id), { ok: true });
  await f.later(8000);
  await f.is(id, "waiting");
  assert.deepEqual(await f.told(), []);
  assert.throws(() => approvals.again(id), refused(/settled already/));

  await approvals.deny(id);
  await f.stage.stop(); // the time goes by while the map is away
  await f.later(8000);
  f.stage.open();
  await until(async () => (await f.told()).length === 1);
  f.stage.game.approvals.again(id);
  await until(async () => /is before the player again, because they took their No back/.test((await f.told())[1]));
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "granted");
  await until(async () => /you have it until/.test((await f.told())[2]), "each of the three gets there");
  assert.throws(() => f.stage.game.approvals.again(id), refused(/settled already/));

  const first = await f.ask("npm");
  await f.stage.game.approvals.deny(first.id);
  await f.later(8000);
  await f.ask("npm");
  assert.throws(() => f.stage.game.approvals.again(first.id), refused(/asked again already/));
});

test("what was allowed ends when its agent gives it back or the player ends it, and by nobody else", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, keys = () => readdirSync(f.dir + "/home/.tinycloud/profiles");
  const get = async (kind, body) => {
    const { id } = await f.ask(kind, body);
    await f.open(id);
    await f.answer(id, "approve");
    await f.is(id, "granted");
    return id;
  };
  const { advisorId } = await f.stage.game.act("advisor/create", { name: "Quill", specialty: "Reviews", job: "Read what others wrote." });
  await f.stage.game.settled();
  const quill = async () => (await f.stage.game.state()).advisors.find((a) => a.id === advisorId).agent.id;
  await until(async () => Boolean(await quill()));

  const mine = await get("access", ACCESS);
  assert.deepEqual((await f.card(mine)).life.can, ["end"]);
  assert.match((await f.told())[0], new RegExp(`When you are done, give it back: node \\S+civ.mjs ask/withdraw '{"id":"${mine}"}'`));
  await assert.rejects(f.ask("withdraw", { id: mine }, { agent: await quill() }), refused(/another agent's request/));
  await assert.rejects(f.ask("withdraw", { id: mine }, { agent: undefined, by: f.by }), refused(/Only the agent that has it/), "its word alone is not enough");
  assert.equal((await f.card(mine)).state, "granted");
  assert.match((await f.ask("withdraw", { id: mine })).summary, /Its key is deleted. TinyCloud itself accepts it until/);
  let card = await f.card(mine);
  assert.deepEqual([card.state, card.by, card.life.can, keys()], ["ended", "agent", [], []]);
  await assert.rejects(f.ask("withdraw", { id: mine }), refused(/settled already/));
  await assert.rejects(approvals.end(mine), refused(/not allowed any more/));
  assert.throws(() => approvals.again(mine), refused(/settled already/), "nothing asks for it again by itself");
  await f.stage.stop();
  f.stage.open();
  assert.equal((await f.card(mine)).state, "ended");
  assert.equal((await f.told()).length, 1, "the agent knows what it did");

  await f.file("secret-A_KEY", "");
  const his = await get("secret", { name: "A_KEY" });
  assert.deepEqual(await f.stage.game.approvals.end(his), { ok: true });
  card = await f.card(his);
  assert.deepEqual([card.state, card.by, keys()], ["ended", "map", []]);
  await until(async () => /has ended that now. Its key is deleted. Do without it, and do not request it again/.test((await f.told()).at(-1)));

  const npm = await get("npm", {});
  await f.file("twist", '{"npmAway":true}');
  await f.stage.game.approvals.end(npm);
  assert.deepEqual([(await f.card(npm)).state, (await f.card(npm)).leaving], ["ended", true], "it says so when npm cannot be reached");
  await f.file("twist", "{}");
  await until(async () => !(await f.card(npm)).leaving);
  assert.ok((await f.calls()).some(({ args }) => args[0] === "logout"));
});

test("a Courier connection is ended by the player at TinyCloud, not by the map", async (t) => {
  const f = await setting(t), { id } = await f.ask("courier");
  await f.file("courier-owner", JSON.stringify({ address }));
  await assert.rejects(f.open(id), refused(/approved already/));
  assert.deepEqual((await f.card(id)).life.can, []);
  await assert.rejects(f.stage.game.approvals.end(id), refused(/account.tinycloud.xyz/));
  await assert.rejects(f.ask("withdraw", { id }), refused(/account.tinycloud.xyz/));
  assert.equal((await f.card(id)).state, "granted");
});

test("a sign-in by anybody but the map's owner is not taken", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS);
  await f.file("twist", JSON.stringify({ owner: "did:pkh:eip155:1:0x0000000000" + "000000000000000000000000000001" }));
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "waiting");
  assert.equal((await f.card(id)).problem, "failed");
  assert.deepEqual(await f.told(), []);
});

test("an expired link becomes a new one with one tap", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS);
  const { url } = await f.open(id);
  assert.equal((await f.open(id)).url, url, "a second tap leads to the same request");
  await f.later(HOUR + 60_000);
  await f.is(id, "waiting");
  assert.equal((await f.card(id)).problem, "expired");
  const again = await f.open(id);
  assert.notEqual(again.url, url);
  // One that ends within two minutes is replaced as well, so that nobody approves a dead one.
  await f.later(HOUR - 60_000);
  const third = await f.open(id);
  assert.notEqual(third.url, again.url);
  await f.answer(id, "approve");
  await f.is(id, "granted");
});

test("a restart keeps the requests, goes on with a link that is out, and takes an approval given meanwhile", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS), secret = await f.ask("secret", { name: "A_KEY" }), npm = await f.ask("npm");
  const { url } = await f.open(id);
  await f.open(npm.id);
  await f.stage.stop();
  await f.answer(id, "approve");
  f.stage.open();
  await f.is(id, "granted");
  assert.equal((await f.told()).length, 1);
  assert.equal((await f.card(secret.id)).state, "waiting");
  await f.is(npm.id, "waiting");
  assert.equal((await f.card(npm.id)).problem, "expired");
  assert.ok(url);
});

test("OpenKey away: the request waits and goes on when it is back", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS);
  await f.file("twist", '{"away":true}');
  await assert.rejects(f.open(id), refused(/could not be started/));
  assert.equal((await f.card(id)).problem, "failed");
  await f.file("twist", "{}");
  await f.open(id);
  await f.stage.stop();
  await f.file("twist", '{"away":true}');
  f.stage.open();
  await until(async () => (await f.calls()).filter(({ args }) => args.includes("login")).length > 3);
  assert.equal((await f.card(id)).state, "open");
  await f.file("twist", "{}");
  await f.answer(id, "approve");
  await f.is(id, "granted");
});

test("the same need twice is one card, and one agent cannot fill the inbox", async (t) => {
  const f = await setting(t), first = await f.ask("access", ACCESS);
  const again = await f.ask("access", { ...ACCESS, hours: 48, permissions: ACCESS.permissions.map((p) => ({ ...p, actions: p.actions.toReversed() })) });
  assert.equal(again.id, first.id);
  assert.match(again.summary, /before the player already/);
  await f.ask("npm");
  await f.ask("secret", { name: "A_KEY" });
  await assert.rejects(f.ask("secret", { name: "B_KEY" }), refused(/3 open requests/));
  await f.ask("withdraw", { id: first.id });
  assert.equal((await f.card(first.id)).state, "withdrawn");
  for (const n of [1, 2, 3, 4, 5]) await f.ask("withdraw", { id: (await f.ask("secret", { name: "KEY_" + n })).id });
  await assert.rejects(f.ask("secret", { name: "KEY_6" }), refused(/8 requests a day/));
  assert.equal((await f.ask("list")).requests.length, 8);
  assert.deepEqual(await f.told(), []);
});

test("only an agent of the map can ask, in its own name, for what the card can say", async (t) => {
  const f = await setting(t);
  const wrong = async (pattern, action, body, more) => assert.rejects(f.ask(action, body, more), refused(pattern));
  await wrong(/your own agent ID/, "npm", {}, { by: "someone-else" });
  await wrong(/Only a governor/, "npm", {}, { agent: "someone-else" });
  await wrong(/Only a governor/, "npm", {}, { agent: undefined });
  await wrong(/--why/, "npm", {}, { why: " " });
  await wrong(/--why/, "npm", {}, { why: "x".repeat(301) });
  await wrong(/"link" is not available/, "npm", { link: "https://openkey.so/a/x" });
  await wrong(/"note" is not available/, "access", { ...ACCESS, note: "x" });
  await wrong(/ask\/secret/, "access", { ...ACCESS, space: "secrets" });
  await wrong(/Choose actions/, "access", { ...ACCESS, permissions: [{ path: "", actions: ["tinycloud.kv/*"] }] });
  for (const path of ["/", "//", " / ", "*", "notes/*", "../secrets", "notes/../x", "./", "/notes", "notes//x", "notes\\x", " notes", "notes ", "notes/ ", "notes\u202e/", "notes/\u2800", "\u3164", "notes\n", "%2e%2e/x", 7])
    await wrong(/plain path/, "access", { ...ACCESS, permissions: [{ path, actions: ["tinycloud.kv/get"] }] });
  await wrong(/plain text/, "npm", {}, { why: "For \u202enothing" });
  await wrong(/hours/, "access", { ...ACCESS, hours: 169 });
  await wrong(/Name the secret/, "secret", { name: "a_key" });
  await wrong(/Unknown request/, "approve", { id: "x" });
  const { id } = await f.ask("npm", {}, { agent: undefined, by: f.by });
  assert.equal((await f.card(id)).sure, false, "nobody but the agent says who it is");
  f.stage.open({ continues: false });
  await wrong(/copy of the world/, "npm");
  assert.throws(() => f.open(id), refused(/copy of the world/));
});

test("the card calls everything that reaches the whole space by that name", () => {
  const said = (path, action = "tinycloud.kv/get") => inWords([{ space: "applications", path, actions: [action] }])[0];
  for (const path of ["", "/", "//"]) assert.deepEqual(said(path), { can: "read files", where: "applications", all: true, under: false });
  // As TinyCloud's node compares them: a path of files reaches what is below it, a database is only itself.
  for (const [path, action, under] of [["notes", "tinycloud.kv/get", true], ["notes/", "tinycloud.kv/get", true], ["notes", "tinycloud.sql/read", false], ["notes/", "tinycloud.sql/read", true]])
    assert.deepEqual([said(path, action).all, said(path, action).under], [false, under]);
});

test("another owner, or none: what was requested of the one before is void, also when he approves it", async (t) => {
  let owner = address;
  const f = await setting(t, { owner: () => owner }), other = "0x" + "2".repeat(40);
  const late = await f.ask("access", ACCESS), npm = await f.ask("npm"), secret = await f.ask("secret", { name: "A_KEY" });
  await f.open(late.id);
  await f.open(npm.id);
  await f.stage.stop(); // nothing looks while the owner changes, and he has approved by the time it does
  owner = other;
  await f.answer(late.id, "approve");
  f.stage.open();
  for (const { id } of [late, npm, secret]) await f.is(id, "withdrawn");
  assert.equal((await f.card(secret.id)).addUrl, undefined);
  await until(() => !readdirSync(f.dir + "/home/.tinycloud/profiles").length && !existsSync(join(f.dir, "npm-" + npm.id)));
  await until(async () => (await f.told()).length === 3);
  for (const text of await f.told()) assert.match(text, /another owner now/);

  const now = await f.ask("access", ACCESS);
  await f.open(now.id);
  owner = null; // the gate is lifted while the link is out
  await f.answer(now.id, "approve");
  await f.is(now.id, "withdrawn");
  assert.ok(!(await f.told()).some((text) => /you have it until/.test(text)));
});

test("an approval that arrives in the moment the owner changes is not taken", async (t) => {
  let owner = address;
  const f = await setting(t, { owner: () => owner, tickMs: 3_600_000 }), asked = [await f.ask("access", ACCESS), await f.ask("npm")];
  for (const { id } of asked) {
    owner = address;
    await f.open(id);
    owner = "0x" + "2".repeat(40);
    await f.answer(id, "approve");
    await until(() => f.stage.game.approvals.view().find((r) => r.id === id).settledAt);
    assert.equal((await f.card(id)).state, "withdrawn");
  }
  await until(async () => (await f.calls()).some(({ args }) => args[0] === "logout"));
});

test("a town that is given up loses what its agents had", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS);
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "granted");
  await f.stage.stop();
  const file = join(f.stage.home, "world.json"), world = JSON.parse(readFileSync(file, "utf8"));
  world.towns = [];
  await writeFile(file, JSON.stringify(world) + "\n");
  chmodSync(f.dir, 0o755);
  f.stage.open();
  assert.equal(statSync(f.dir).mode & 0o777, 0o700);
  await f.is(id, "ended");
  await until(() => !readdirSync(f.dir + "/home/.tinycloud/profiles").length);
});

test("a successor inherits the request and hears the answer", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS), was = f.town.governor.name;
  await f.stage.stop();
  const file = join(f.stage.home, "world.json"), world = JSON.parse(readFileSync(file, "utf8")), next = "5b0c7a52-6f0e-4c0f-9d35-2f0f5c1f7a11";
  const [town] = world.towns;
  town.formerGovernors = [{ ...town.governor }];
  town.governor = { ...town.governor, id: next, name: "Nadia" };
  await writeFile(file, JSON.stringify(world) + "\n");
  await f.stage.paseo((p) => { p.agents.push({ ...structuredClone(p.agents.find((a) => a.id === f.by)), id: next }); p.logs[next] = []; });
  f.stage.open();
  assert.equal((await f.card(id)).agent.now, next);
  assert.equal((await f.ask("access", ACCESS, { agent: next })).id, id);
  await f.stage.game.approvals.deny(id);
  await f.later(7000);
  await until(async () => (await f.told(next)).length);
  assert.match((await f.told(next))[0], new RegExp(`${was}'s request for TinyCloud access`));
  assert.deepEqual(await f.told(), []);
});

/** The game behind the real gate, as the page meets it. signIn protects the map and answers the owner's cookie. */
async function served(t, f) {
  const world = f.stage.home, access = createAccess(world), logs = [];
  let handler;
  const server = http.createServer((req, res) => handler(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  handler = createHandler({ port, game: f.stage.game, access, log: (...words) => logs.push(words.join(" ")) });
  t.after(() => { access.close(); server.closeAllConnections(); server.close(); });
  const post = (path, body = {}, headers = {}) => fetch(origin + path, { method: "POST",
    headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  async function signIn() {
    const ledger = openAccess(world);
    ledger.reset(address);
    ledger.close();
    const challenge = await post("/auth/challenge", { address }), { nonce, message } = await challenge.json();
    const verified = await post("/auth/verify", { nonce, signature: key.sign(hashMessage(message)).serialized }, { cookie: challenge.headers.get("set-cookie").split(";")[0] });
    return verified.headers.get("set-cookie").split(";")[0];
  }
  return { origin, logs, post, signIn };
}

test("an open page hears of a request and of each step, and of no link or value", async (t) => {
  const f = await setting(t), { origin, post, signIn } = await served(t, f), cookie = await signIn(), seen = [];
  assert.equal((await fetch(origin + "/api/news")).status, 401);
  const line = (await fetch(origin + "/api/news", { headers: { cookie } })).body.pipeThrough(new TextDecoderStream()).getReader();
  let shown = {}, told = null;
  (async () => { for (let got; !(got = await line.read()).done;) { seen.push(got.value); told = JSON.parse(got.value.trim().split("\n").at(-1))[1]; } })().catch(() => {});
  /** What the page does: it asks only when the line speaks of another state, and only for what is new. */
  const hears = (test, what) => until(async () => {
    if (!told || told === shown.at) return false;
    const text = await (await fetch(origin + "/api/state?packed" + (shown.at ? "&since=" + shown.at : ""), { headers: { cookie } })).text();
    seen.push(text);
    shown = catchUp(shown, JSON.parse(text));
    return test(shown);
  }, what);
  const ok = async (path, body) => {
    const response = await post("/api/approvals/" + path, body, { cookie });
    assert.equal(response.status, 200, path);
    return response.json();
  };
  const { id } = await f.ask("secret", { name: "A_KEY" }), card = () => shown.approvals.find((r) => r.id === id);
  await hears(() => card()?.state === "waiting" && shown.pasting.key === "ok", "the request, with the key checked");
  const asked = await ok("permit", { address }), answer = signed(asked.siwe), links = [];
  assert.ok(asked.siwe.startsWith(origin.slice("http://".length) + " wants you"), "for the address of this page");
  assert.equal((await post("/api/approvals/permit", { address })).status, 401);
  assert.equal((await post("/api/approvals/permit", { address }, { cookie, origin: "https://elsewhere.example" })).status, 403);
  await ok("permitted", answer);
  await hears(() => shown.pasting.state === "granted" && card().life.can.includes("paste"), "the field");
  const entry = await seal("the-value", await ok("key", { id }));
  assert.deepEqual(await ok("save", { id, entry }), { existed: false });
  await hears(() => card().saved, "saved");
  links.push(await ok("open", { id }));
  await hears(() => card().state === "open", "the link for reading is out");
  await ok("deny", { id });
  await hears(() => card().state === "declined", "declined");
  assert.ok(seen.some((text) => text.includes('"since"') && !text.includes('"towns"')), "only what was new");
  for (const secret of [...links.flatMap(({ url }) => [url, url.split("k=")[1].slice(0, 43)]), "the-value", entry.ciphertext, entry.encryptedSymmetricKey, answer.signature, asked.jwk.x])
    assert.ok(!seen.join("\n").includes(secret));
  await line.cancel();
});

test("what the player has answered when the app is told to stop comes to its end, and nothing new begins", async (t) => {
  const f = await setting(t), { post, signIn } = await served(t, f), cookie = await signIn();
  const say = async (path, body) => {
    const response = await post("/api/approvals/" + path, body, { cookie });
    return [response.status, await response.json()];
  };
  const { id } = await f.ask("secret", { name: "A_KEY" }), { id: other } = await f.ask("npm");
  await allow(f);
  const entry = await seal("value", await f.stage.game.approvals.key(id));
  let go;
  f.hold = new Promise((resolve) => { go = resolve; });
  const saving = say("save", { id, entry });
  await until(() => f.steps.at(-1).do === "put");
  let gone = false;
  const quit = f.stage.game.quit().then(() => { gone = true; });
  for (const [path, body] of [["open", { id: other }], ["deny", { id: other }], ["key", { id }], ["permit", { address }]]) assert.deepEqual(await say(path, body), [503, "The app is restarting. Try again in a moment."], path);
  await assert.rejects(f.ask("access", ACCESS), refused(/restarting/));
  await new Promise((done) => setTimeout(done, 100));
  assert.equal(gone, false, "it waits for what is being saved");
  go();
  assert.deepEqual(await saving, [200, { existed: false }]);
  await quit;
  assert.ok(JSON.parse(readFileSync(join(f.dir, "requests.json"), "utf8")).find((r) => r.id === id).saved, "and it is written down");
});

test("a sign-in that is only being prepared does not hold up the restart, and the page hears why", async (t) => {
  const f = await setting(t), { post, signIn } = await served(t, f), cookie = await signIn(), { id } = await f.ask("access", ACCESS);
  let there;
  const reading = new Promise((done) => { there = done; });
  f.link = () => (there(), new Promise(() => {})); // OpenKey does not say what is behind the link
  const opening = post("/api/approvals/open", { id }, { cookie });
  await reading;
  const at = Date.now();
  await f.stage.game.quit();
  assert.ok(Date.now() - at < 3000);
  const response = await opening;
  assert.deepEqual([response.status, await response.json()], [503, "The app is restarting. Try again in a moment."]);
  assert.equal(JSON.parse(readFileSync(join(f.dir, "requests.json"), "utf8")).find((r) => r.id === id).state, "waiting");
});

test("only the signed-in owner gets a link or says no, and no link stays anywhere", async (t) => {
  const f = await setting(t, { owner: () => null }), world = f.stage.home;
  // The real source of the owner: nothing can be requested before the map is protected, or while the gate is lifted.
  f.stage.open({ requests: { tickMs: 40, now: Date.now, fetch: async (url) => {
    const { blob, header } = JSON.parse(readFileSync(join(f.stage.bin, "links", url.split("/").at(-1)), "utf8"));
    return new Response(Buffer.from(blob, "base64"), { headers: { "x-link-record": Buffer.from(JSON.stringify({ header })).toString("base64url") } });
  } } });
  await assert.rejects(f.ask("access", ACCESS), refused(/not protected this map/));
  const { origin, logs, post, signIn } = await served(t, f);
  assert.equal((await post("/api/approvals/open")).status, 403);
  const cookie = await signIn();

  const { id } = await f.ask("access", ACCESS);
  for (const path of ["/api/approvals/open", "/api/approvals/deny", "/api/approvals/again", "/api/approvals/end", "/api/approvals/key", "/api/approvals/save", "/api/approvals/code", "/api/approvals/approve"]) {
    assert.equal((await post(path, { id })).status, 401, path);
    assert.equal((await post(path, { id }, machineHeaders(world))).status, 401, path + " with the machine key");
    assert.equal((await post(path, { id }, { cookie, origin: "https://elsewhere.test" })).status, 403, path);
    assert.equal((await post(path, { id }, { cookie, "content-type": "text/plain" })).status, 403, path);
    assert.equal((await fetch(origin + path + "?id=" + id, { headers: { cookie } })).status, 403, path);
  }
  assert.equal((await post("/api/approvals/approve", { id }, { cookie })).status, 404);
  assert.equal((await post("/api/approvals/open", { id: "nothing" }, { cookie })).status, 404);
  const { url } = await (await post("/api/approvals/open", { id }, { cookie })).json(), bearer = url.split("k=")[1].slice(0, 43);
  assert.match(url, /^https:\/\/openkey\.so\/a\//);
  const places = [JSON.stringify(await (await fetch(origin + "/api/state", { headers: { cookie } })).json()), logs.join("\n"), f.stage.logged.join("\n"),
    readFileSync(join(f.dir, "requests.json"), "utf8"), ...readdirSync(world, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(join(e.parentPath, e.name), "utf8"))];
  for (const place of places) assert.ok(!place.includes(bearer));
  assert.deepEqual([statSync(f.dir), statSync(join(f.dir, "home"))].map((s) => s.mode & 0o777), [0o700, 0o700]);
  assert.notEqual(dirname(f.dir + "/x"), world, "a copy of the world has no key of these sign-ins");

  assert.equal((await post("/api/approvals/deny", { id }, { cookie })).status, 200);
  assert.equal((await f.card(id)).state, "declined");
  switchRecovery(world, true);
  assert.equal((await post("/api/approvals/open", { id }, { cookie })).status, 403);
  await assert.rejects(f.ask("npm"), refused(/not protected this map/));
  switchRecovery(world, false);
});

test("the local command names its agent by itself and explains how to ask", async (t) => {
  const f = await setting(t), server = await listenHands(f.stage.home, f.stage.game.hands);
  t.after(() => server.close());
  const civ = (args, agent) => promisify(execFile)(process.execPath, [join(import.meta.dirname, "civ.mjs"), ...args],
    { timeout: 20_000, env: { PATH: process.env.PATH, CIV_HOME: f.stage.home, ...(agent && { PASEO_AGENT_ID: agent }) } });
  const { stdout: help } = await civ(["help"]);
  for (const action of ["access", "secret", "exists", "npm", "list", "withdraw"]) assert.ok(help.includes(`node civ.mjs ask/${action} '{`), action);
  assert.match((await civ(["ask/npm", "{}", "--why", "To publish what you ordered"], f.by)).stdout, /The player sees your request for an npm sign-in/);
  const [card] = (await f.stage.game.state()).approvals;
  assert.deepEqual([card.sure, card.why], [true, "To publish what you ordered"]);
  assert.equal(JSON.parse((await civ(["ask/list"], f.by)).stdout)[0].id, card.id);
  await assert.rejects(civ(["ask/npm", "{}", "--order", "x"], f.by), /Unknown option --order/);
  await assert.rejects(civ(["governor/rename", "{}", "--why", "x"], f.by), /Unknown option --why/);
});

test("an abandoned town takes its requests along", async (t) => {
  const f = await setting(t), { id } = await f.ask("access", ACCESS);
  await f.open(id);
  await f.stage.game.act("town/abandon", { townId: f.town.id }).catch(async () => {
    // The last town cannot be given up in every version: take it off the map by hand.
    await f.stage.stop();
    const file = join(f.stage.home, "world.json"), world = JSON.parse(readFileSync(file, "utf8"));
    world.towns = [];
    await writeFile(file, JSON.stringify(world) + "\n");
    f.stage.open();
  });
  await f.is(id, "withdrawn");
  await until(() => !existsSync(join(f.dir, "home/.tinycloud/profiles/civ-" + id)));
});

/** Keeps a copy of everything after each change to what is known of the requests, and starts the app on each. Messages have that in daily/restarts.test.mjs. */
async function cutShort(t, f, story) {
  const { stage } = f, kept = await mkdtemp(join(tmpdir(), "civ-cuts-")), copies = [], rename = fs.renameSync;
  t.after(() => rm(kept, { recursive: true, force: true }));
  const watch = t.mock.method(fs, "renameSync", (from, to) => {
    rename(from, to);
    if (!String(to).startsWith(f.dir)) return;
    const dir = join(kept, String(copies.length));
    fs.cpSync(stage.root, dir, { recursive: true, filter: (file) => !/\.lock$|\.tmp$|\/paseo\.json\d+$|checkout/.test(file) });
    copies.push({ dir, at: String(to).slice(stage.root.length + 1) + " #" + copies.length });
  });
  syncBuiltinESMExports();
  await story();
  watch.mock.restore();
  syncBuiltinESMExports();
  return copies.map(({ dir, at }) => ({ at, async start() {
    await stage.stop();
    for (const name of readdirSync(stage.root)) if (name !== "checkout") await rm(join(stage.root, name), { recursive: true, force: true });
    await cp(dir, stage.root, { recursive: true });
    stage.open();
    await stage.game.state();
  } }));
}

test("a request that is cut short at any moment is there again, its approval counts, and its agent hears of it once", { timeout: 60_000 }, async (t) => {
  const f = await setting(t), { approvals } = f.stage.game;
  let id;
  const cuts = await cutShort(t, f, async () => {
    ({ id } = await f.ask("access", ACCESS));
    await approvals.open(id);
    await f.answer(id, "approve");
    await f.is(id, "granted");
    await f.told();
  });
  assert.ok(cuts.length > 3, String(cuts.length));
  for (const { at, start } of cuts) {
    await start();
    // The player and the agent simply go on: it asks again when it never got an answer, and he taps again where the card says so.
    const mine = () => f.stage.game.approvals.view().find((r) => r.id === id);
    if (!mine()) ({ id } = await f.ask("access", ACCESS));
    await until(async () => {
      if (mine().state === "waiting") await f.open(id).catch(() => {});
      if (mine().state === "open") await f.answer(id, "approve");
      return mine().state === "granted";
    }, `granted after ${at}: ${JSON.stringify(mine())}`);
    await until(async () => (f.stage.clock += 20_000) && (await f.told()).length > 0, "told after " + at); // without a line that keeps receipts it waits three minutes
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await f.told()).length, 1, "told once after " + at);
    assert.deepEqual(readdirSync(f.dir + "/home/.tinycloud/profiles"), ["civ-" + id], "no key without its request, after " + at);
  }
});

test("giving access back and a No, cut short at any moment: it ends, its key is gone, and nobody gets it by accident", { timeout: 60_000 }, async (t) => {
  const f = await setting(t), given = await f.ask("access", ACCESS), no = await f.ask("secret", { name: "A_KEY" });
  await f.open(given.id);
  await f.answer(given.id, "approve");
  await f.is(given.id, "granted");
  await f.told();
  const cuts = await cutShort(t, f, async () => {
    await f.ask("withdraw", { id: given.id });
    await f.stage.game.approvals.deny(no.id);
    await f.later(10_000); // then its agent hears of the No
    await until(async () => (await f.told()).length === 2, "it hears of the No");
  });
  assert.ok(cuts.length > 2, String(cuts.length));
  for (const { at, start } of cuts) {
    await start();
    const state = (id) => f.stage.game.approvals.view().find((r) => r.id === id)?.state;
    if (state(given.id) === "granted") await f.ask("withdraw", { id: given.id }); // it got no answer, so it asks again
    if (state(no.id) === "waiting") await f.stage.game.approvals.deny(no.id);
    await f.later(10_000);
    await until(async () => (f.stage.clock += 20_000) && (await f.told()).length >= 2, "it hears of the No after " + at);
    await until(() => !readdirSync(f.dir + "/home/.tinycloud/profiles").length, "the key is gone after " + at);
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await f.told()).length, 2, "once, after " + at);
    assert.notEqual(state(given.id), "granted", at);
    assert.notEqual(state(no.id), "granted", at);
  }
});

test("keys whose request is over are ended at the next start, also when nobody knows the request any more, and nothing else is touched", async (t) => {
  const f = await setting(t), { approvals } = f.stage.game, profiles = f.dir + "/home/.tinycloud/profiles";
  const get = async (kind, body) => {
    const { id } = await f.ask(kind, body);
    await approvals.open(id);
    await f.answer(id, "approve");
    await f.is(id, "granted");
    return id;
  };
  await f.file("secret-A_KEY", "");
  const forgotten = await get("access", ACCESS), kept = await get("secret", { name: "A_KEY" }), npm = await get("npm");
  await f.stage.stop();
  const file = f.dir + "/requests.json", rows = JSON.parse(readFileSync(file, "utf8")).filter((r) => r.id !== forgotten);
  Object.assign(rows.find((r) => r.id === npm), { state: "ended", settledAt: Date.now() });
  await writeFile(file, JSON.stringify(rows));
  await mkdir(profiles + "/default");
  await writeFile(f.dir + "/home/settings.json", "{}");
  f.stage.open();
  await until(() => !existsSync(profiles + "/civ-" + forgotten) && !existsSync(f.dir + "/npm-" + npm), "both are gone");
  assert.ok((await f.calls()).some(({ args }) => args[0] === "logout"), "npm was told");
  assert.deepEqual(readdirSync(profiles).sort(), ["civ-" + kept, "default"]);
  assert.ok(existsSync(f.dir + "/home/settings.json"));
  assert.equal((await f.card(kept)).state, "granted");
});

test("a secret or a Courier code that was taken outside just before the app was cut off is not lost: the next tap finds it", async (t) => {
  const f = await setting(t), secret = await f.ask("secret", { name: "A_KEY" }), courier = await f.ask("courier", { home: ".courier-team" });
  const files = ["requests.json", "adding.json"].map((name) => join(f.dir, name)), { id } = secret;
  /** What the map knew before the step, though the step has happened. */
  const forgets = async (step) => {
    const before = files.map((file) => readFileSync(file));
    await step();
    await f.stage.stop();
    for (const [i, file] of files.entries()) await writeFile(file, before[i]);
    f.stage.open();
  };
  await allow(f);
  await forgets(() => paste(f, id, "value"));
  const entry = f.entries.get("vault/secrets/A_KEY");
  assert.ok(!(await f.card(id)).saved, "the map does not know of it");
  assert.deepEqual(await paste(f, id, "value"), { existed: true });
  assert.equal(f.entries.get("vault/secrets/A_KEY"), entry, "the first one stays");
  assert.ok((await f.card(id)).saved);
  await f.file("secret-A_KEY", "");
  await f.open(id);
  await f.answer(id, "approve");
  await f.is(id, "granted");

  await f.open(courier.id);
  await forgets(() => f.stage.game.approvals.code(courier.id, "ABCD-EF23"));
  assert.equal((await f.card(courier.id)).state, "open");
  await assert.rejects(f.stage.game.approvals.code(courier.id, "ABCD-EF23"), refused(/does not know that code/));
  await assert.rejects(f.open(courier.id), refused(/approved already/));
  await f.is(courier.id, "granted");
});
