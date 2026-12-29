// reads: access-owner.mjs, public/, docs/CONTRACT.md
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAccess } from "./access.mjs";
import { accessDir, digest, machineHeaders } from "./access-store.mjs";
import { createHandler } from "./app.mjs";
import { hashMessage, SigningKey } from "./vendor/ethereum-message.mjs";
import { checkSignableMessage } from "./testing-signin.mjs";

const DAY = 86_400_000;
const owner = { address: "0x7E5F455209" + "1A69125d5DfCb7b8C2659029395Bdf", key: new SigningKey("0x" + "1".padStart(64, "0")) };
const stranger = { address: "0x2B5AD5c479" + "5c026514f8317c7a215E218DcCD6cF", key: new SigningKey("0x" + "2".padStart(64, "0")) };
const sign = (message, who = owner) => who.key.sign(hashMessage(message)).serialized;
function signedChallenge(message, origin, who = owner) {
  assert.deepEqual(checkSignableMessage(message, origin), { siwe: true, ok: true }, origin);
  return sign(message, who);
}
const curl = (port, path, headers, method, body) => new Promise((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port, path, headers, method, agent: false }, async (res) => {
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() });
  });
  req.on("error", reject);
  req.end(body);
});
async function fixture(t, { requireOwner = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "civ-access-")), world = join(root, "world");
  let wall = Date.UTC(2026, 11, 25), steady = 0, access, handler;
  const game = { opened: () => () => {}, shown() {}, state: () => ({ towns: ["Private town"] }), act: () => ({ ok: true }) };
  const server = http.createServer((req, res) => handler(req, res)).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const secure = { address: "192.0.2.1", port: 18471, secure: "civ.example:18472", owner: "player@example.test" };
  const restart = () => {
    access?.close();
    access = createAccess(world, { now: () => wall, elapsed: () => steady, requireOwner });
    handler = createHandler({ game, port, access, tailnet: secure, log: (...args) => t.diagnostic(args.join(" ")) });
  };
  const cli = new URL("./access-owner.mjs", import.meta.url).pathname;
  const cliOptions = { env: { ...process.env, CIV_HOME: world, NODE_NO_WARNINGS: "1" }, encoding: "utf8" };
  const local = (...args) => execFileSync(process.execPath, [cli, ...args], cliOptions);
  const localResult = (args, nodeArgs = []) => spawnSync(process.execPath, [...nodeArgs, cli, ...args], cliOptions);
  restart();
  t.after(() => { server.close(); access.close(); rmSync(root, { force: true, recursive: true }); });
  function browser(host = `127.0.0.1:${port}`, tls = false) {
    const cookies = new Map(), scheme = tls ? "https" : "http";
    const app = `${scheme}://${host}`;
    async function request(path, body, extra = {}) {
      const header = [...cookies].map(([key, value]) => `${key}=${value}`).join("; ");
      const response = await curl(port, path, {
        host, ...(tls ? { "tailscale-user-login": secure.owner } : {}), ...(header ? { cookie: header } : {}),
        ...(body !== undefined ? { origin: app, "content-type": "application/json" } : {}), ...extra,
      }, body === undefined ? "GET" : "POST", body === undefined ? undefined : JSON.stringify(body));
      for (const value of response.headers["set-cookie"] ?? []) {
        const [pair] = value.split(";"), at = pair.indexOf("=");
        if (/; Max-Age=0$/.test(value) || /; Max-Age=0;/.test(value)) cookies.delete(pair.slice(0, at));
        else cookies.set(pair.slice(0, at), pair.slice(at + 1));
      }
      return { ...response, data: response.headers["content-type"]?.includes("json") ? JSON.parse(response.text) : null };
    }
    return {
      request, cookies,
      challenge: (address = owner.address) => request("/auth/challenge", { address }),
      verify: ({ nonce, message }, signature = sign(message)) => request("/auth/verify", { nonce, signature }),
      async login(who = owner) {
        const { status, data } = await this.challenge(who.address);
        assert.equal(status, 200);
        return this.verify(data, signedChallenge(data.message, app, who));
      },
    };
  }
  return { game, world, port, origin, secure, restart, browser, local, localResult, gate: (...args) => access.gate(...args),
    tick: (delta, time = delta) => { wall += delta; steady += time; } };
}

test("the challenge names the requesting origin in both SIWE fields", async (t) => {
  const f = await fixture(t);
  for (const origin of ["http://127.0.0.1:4816", "http://localhost:4816", "http://192.0.2.3:18471", "https://map.example.test:18472"]) {
    let proof;
    await f.gate({
      req: { method: "POST", headers: { origin, "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" } },
      res: { appendHeader() {} }, origin, path: "/auth/challenge",
      json(code, data) { assert.equal(code, 200); proof = data; },
      read: async () => Buffer.from(JSON.stringify({ address: owner.address })),
    });
    signedChallenge(proof.message, origin);
    assert.ok(proof.message.startsWith(`${new URL(origin).host} wants you to sign in`));
    assert.ok(proof.message.includes(`\nURI: ${origin}/\n`));
    const withScheme = proof.message.replace(new URL(origin).host, origin);
    assert.equal(checkSignableMessage(withScheme, origin).code, "domain-mismatch", "the domain is a host, not a URL");
    assert.equal(checkSignableMessage(proof.message.replace(`URI: ${origin}`, "URI: https://elsewhere.test"), origin).code, "uri-mismatch");
  }
});

test("first proof needs explicit confirmation, only the winner can protect the map", async (t) => {
  const f = await fixture(t), a = f.browser(), b = f.browser();
  assert.equal((await a.request("/api/state")).status, 200);
  assert.match(f.local("show"), /No OpenKey owner/);
  const first = await a.login(), second = await b.login(stranger);
  assert.equal(first.data.address, owner.address);
  assert.equal(second.data.address, stranger.address);
  assert.equal((await a.request("/auth/devices")).status, 401);
  assert.equal((await b.request("/auth/protect", { ticket: first.data.ticket })).status, 401, "another browser cannot use the confirmation");
  const alias = f.browser(`localhost:${f.port}`);
  assert.equal((await alias.request("/auth/protect", { ticket: first.data.ticket }, { cookie: `civ-proof=${a.cookies.get("civ-proof")}` })).status, 401,
    "the right cookie on a different origin cannot confirm");
  assert.equal((await a.request("/auth/protect", { ticket: first.data.ticket }, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await a.request("/auth/protect", { ticket: first.data.ticket })).status, 200);
  assert.equal((await a.request("/auth/protect", { ticket: first.data.ticket })).status, 401, "confirmation was consumed");
  assert.equal((await b.request("/auth/protect", { ticket: second.data.ticket })).status, 401);
  assert.equal((await b.request("/api/state")).status, 401);
  assert.deepEqual((await a.request("/api/state")).data, { towns: ["Private town"] });
});

test("server rejects forged addresses, other sites, other keys, missing browser proof, replay and expired challenges", async (t) => {
  const f = await fixture(t), a = f.browser(), b = f.browser(), tls = f.browser(f.secure.secure, true);
  f.local("set", owner.address);
  let { data: proof } = await a.challenge();
  assert.equal((await a.verify(proof, sign(proof.message, stranger))).status, 401, "claiming the owner does not make it the signer");
  assert.equal((await a.verify(proof)).status, 401, "even a bad proof consumes the nonce");
  ({ data: proof } = await a.challenge());
  assert.ok(proof.message.startsWith(`${new URL(f.origin).host} wants you to sign in`));
  assert.equal((await a.verify(proof, sign(proof.message.replaceAll(f.origin, "https://another-map.test")))).status, 401);
  ({ data: proof } = await a.challenge());
  assert.equal((await b.verify(proof)).status, 401, "wrong browser");
  const verifyBody = { nonce: proof.nonce, signature: sign(proof.message) };
  assert.equal((await tls.request("/auth/verify", verifyBody, { cookie: `__Host-civ-proof=${a.cookies.get("civ-proof")}` })).status, 401,
    "the right cookie on a different origin cannot consume the nonce");
  assert.equal((await a.verify(proof)).status, 200);
  assert.equal((await a.verify(proof)).status, 401);
  assert.equal((await b.login(stranger)).status, 401, "a valid signature by a different key");
  ({ data: proof } = await b.challenge());
  f.tick(-DAY, 5 * 60_000);
  assert.equal((await b.verify(proof)).status, 401, "turning back the wall clock does not extend a challenge");
  ({ data: proof } = await b.challenge());
  f.tick(5 * 60_000, 0);
  assert.equal((await b.verify(proof)).status, 401, "sleeping past the wall deadline does not extend a challenge");
  ({ data: proof } = await b.challenge());
  f.restart();
  assert.equal((await b.verify(proof)).status, 401, "in-flight challenges cannot survive a restart");
});

test("challenges are throttled before signing work", async (t) => {
  const f = await fixture(t), a = f.browser();
  for (let n = 0; n < 8; n++) assert.equal((await a.challenge()).status, 200);
  assert.equal((await a.challenge()).status, 429);
  f.tick(-DAY, 60_000);
  assert.equal((await a.challenge()).status, 200);
});

test("cookies stay at one origin, renew through restarts, and cannot be reused after revocation", async (t) => {
  const f = await fixture(t), a = f.browser(), b = f.browser(), tls = f.browser(f.secure.secure, true);
  f.local("set", owner.address);
  const login = await a.login(), https = await tls.login();
  assert.match(login.headers["set-cookie"][0], /^civ-session=.+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000$/);
  assert.match(https.headers["set-cookie"][0], /^__Host-civ-session=.+; Path=\/; HttpOnly; SameSite=Strict; Max-Age=2592000; Secure$/);
  const plain = a.cookies.get("civ-session"), encrypted = tls.cookies.get("__Host-civ-session");
  const db = process.getBuiltinModule("node:sqlite");
  const ledger = new db.DatabaseSync(join(accessDir(f.world), "ledger.sqlite"), { readOnly: true });
  assert.deepEqual(ledger.prepare("SELECT hash FROM sessions ORDER BY hash").all().map(({ hash }) => hash), [digest(plain), digest(encrypted)].sort());
  ledger.close();
  assert.equal((await tls.request("/api/state", undefined, { cookie: `__Host-civ-session=${plain}` })).status, 401);
  assert.equal((await f.browser(`localhost:${f.port}`).request("/api/state", undefined, { cookie: `civ-session=${plain}` })).status, 401);
  assert.equal((await a.request("/api/state", undefined, { cookie: `civ-session=${encrypted}` })).status, 401);
  f.tick(29 * DAY);
  f.restart();
  assert.equal((await a.request("/api/state")).status, 200);
  f.tick(2 * DAY);
  assert.equal((await a.request("/api/state")).status, 200, "30 days after last use, not sign-in");
  assert.equal((await tls.request("/api/state")).status, 401, "the idle HTTPS session expired");
  assert.equal((await b.login()).status, 200);
  const stolen = b.cookies.get("civ-session");
  assert.deepEqual((await b.request("/api/state")).data, { towns: ["Private town"] });
  const { devices } = (await a.request("/auth/devices")).data;
  assert.equal(devices.length, 2);
  assert.equal((await a.request("/auth/signout", { id: devices.find((s) => !s.current).id })).data.signedOut, false);
  assert.equal((await b.request("/api/state", undefined, { cookie: `civ-session=${stolen}` })).status, 401);
  const { data: inFlight } = await b.challenge();
  assert.equal((await a.request("/auth/signout-all", {})).data.signedOut, true);
  assert.equal((await b.verify(inFlight)).status, 401, "a proof from before global sign-out cannot make a new session");
  assert.equal((await b.request("/api/state", undefined, { cookie: `civ-session=${plain}` })).status, 401);
});

test("a small clock step backward neither revokes nor backdates either device's session", async (t) => {
  const f = await fixture(t), a = f.browser(), b = f.browser();
  f.local("set", owner.address);
  await a.login();
  await b.login();
  const before = (await a.request("/auth/devices")).data.devices;
  f.tick(-200);
  const stale = await f.browser().request("/api/state", undefined, { cookie: "civ-session=" + "a".repeat(43) });
  assert.equal(stale.status, 401, "an unknown cookie runs pruning too");
  assert.deepEqual((await a.request("/auth/devices")).data.devices, before);
  f.restart();
  assert.equal((await b.request("/api/state")).status, 200);
});

test("the line for news needs a session, says what is new, and ends with the session", async (t) => {
  const f = await fixture(t), towns = ["Private town"];
  f.game.state = async () => ({ now: 1, explored: [], towns });
  const open = async (browser) => {
    const response = await fetch(f.origin + "/api/news", { headers: { cookie: [...browser.cookies].map((c) => c.join("=")).join("; ") } });
    if (response.status !== 200) return { status: response.status };
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    return { status: 200, type: response.headers.get("content-type"), next: async () => (await reader.read()).value?.trim().split("\n").map((line) => JSON.parse(line)[1]).at(-1) };
  };
  const guest = f.browser(), anybody = await open(guest);
  assert.match(anybody.type, /ndjson/);
  assert.equal(typeof await anybody.next(), "string", "an unprotected map tells everybody, as before");
  f.local("set", owner.address);
  assert.equal(await anybody.next(), undefined, "until it is protected, also by another program");
  assert.equal((await open(guest)).status, 401);
  assert.equal((await open(f.browser())).status, 401);
  assert.equal((await guest.request("/api/news", undefined, machineHeaders(f.world))).status, 401, "the machine key is not for this");

  const a = f.browser(), b = f.browser();
  await a.login();
  await b.login();
  const first = await open(a), second = await open(b), at = await first.next();
  assert.equal(await second.next(), at);
  assert.deepEqual((await a.request("/api/state?packed&since=" + at)).data, { at, now: 1, since: at });
  towns.push("Another");
  const later = await first.next();
  assert.notEqual(later, at);
  assert.equal(await second.next(), later);
  assert.deepEqual((await a.request("/api/state?packed&since=" + at)).data, { at: later, now: 1, since: at, towns });
  await a.request("/auth/signout", {});
  assert.equal(await first.next(), undefined, "signed out on the page");
  f.local("signout-all");
  assert.equal(await second.next(), undefined, "signed out by another program");
});

test("every auth POST requires the exact Origin and a JSON object", async (t) => {
  const f = await fixture(t);
  for (const path of ["/auth/challenge", "/auth/verify", "/auth/protect", "/auth/signout", "/auth/signout-all"]) {
    const post = (headers, body) => curl(f.port, path, headers, "POST", body);
    assert.equal((await post({ "content-type": "application/json" }, "{}")).status, 403, path);
    assert.equal((await post({ "content-type": "application/json", origin: "http://elsewhere.test" }, "{}")).status, 403, path);
    assert.equal((await post({ "content-type": "text/plain", origin: f.origin }, "{}")).status, 403, path);
    for (const body of ["[]", "null", "{"]) {
      assert.equal((await post({ "content-type": "application/json", origin: f.origin }, body)).status, 400, path);
    }
  }
});

test("an idle session ends at 30 days and cannot come back after correcting a bad clock", async (t) => {
  const f = await fixture(t), a = f.browser();
  f.local("set", owner.address);
  await a.login();
  f.tick(30 * DAY);
  assert.equal((await a.request("/api/state")).status, 401);
  f.tick(-30 * DAY);
  assert.equal((await a.request("/api/state")).status, 401);
  await a.login();
  f.tick(-DAY);
  assert.equal((await a.request("/api/state")).status, 401, "last use in the future is invalid");
  f.tick(DAY);
  assert.equal((await a.request("/api/state")).status, 401);
  assert.equal((await a.login()).status, 200);
});

test("only sign-in resources are public; every static file and documented game route meets the wall", async (t) => {
  const f = await fixture(t), guest = f.browser();
  f.local("set", owner.address);
  assert.equal((await guest.request("/vendor/openkey-renew.js")).status, 401);
  const routes = new Set(["/", "/api/governor/rename", "/api/read", "/api/another-feature"]);
  const contract = readFileSync(new URL("./docs/CONTRACT.md", import.meta.url), "utf8");
  for (const [, path] of contract.matchAll(/(\/api\/[a-z][a-z/-]*)/g)) routes.add(path);
  const publicAssets = new Set(["/signin.css", "/signin.js", "/copy.js", "/worker.js", "/app.webmanifest", "/icons/app-192.png", "/icons/app-512.png", "/icons/app-full-512.png", "/look-first.js", "/today.css", "/mist.css", "/fonts/cabin-latin.woff2", "/fonts/cinzel-latin.woff2", "/fonts/hanken-latin.woff2"]);
  for (const path of readdirSync(new URL("./public/", import.meta.url), { recursive: true })) {
    if (!statSync(new URL("./public/" + path, import.meta.url)).isFile()) continue;
    if (path === "vendor/openkey.js") {
      assert.equal((await guest.request("/" + path)).status, 200);
      continue;
    }
    if (publicAssets.delete("/" + path)) assert.equal((await guest.request("/" + path)).status, 200, path);
    else routes.add("/" + path);
  }
  assert.equal(publicAssets.size, 0);
  for (const route of routes) {
    assert.equal((await guest.request(route)).status, 401, `GET ${route}`);
    if (route.startsWith("/api/")) assert.equal((await guest.request(route, {}, route === "/api/upload" || route === "/api/transcribe" ? { "content-type": "application/octet-stream" } : {})).status, 401, `POST ${route}`);
  }
  for (const path of ["/signin", "/auth/status"]) assert.equal((await guest.request(path)).status, 200);
  assert.match((await guest.request("/?demo")).text, /<main id="signin"/);
  assert.equal((await guest.request("/auth/devices")).status, 401);
  assert.equal((await guest.request("/auth/signout-all", {})).status, 401);
  for (const headers of [{ "sec-fetch-site": "cross-site" }, { origin: "https://evil.example" }, { host: "evil.example" }, { host: f.secure.secure }])
    assert.equal((await guest.request("/signin", undefined, headers)).status, 403);
  // The link from the plain address to the secure one leads to the page, or to the sign-in in its place, and to nothing else.
  const link = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
  const arrived = await guest.request("/?carry=1", undefined, link);
  assert.equal(arrived.status, 401);
  assert.match(arrived.text, /<main id="signin"/);
  // Coming from another site, the browser leaves the cookie out of this one request also for whoever is signed in.
  assert.doesNotMatch(arrived.text, /OpenKey/, "so the page asks before it speaks of signing in");
  for (const path of ["/api/state", "/api/carry?id=1", "/app.js", "/signin", "//api/state"]) assert.equal((await guest.request(path, undefined, link)).status, 403, path);
  assert.equal((await guest.request("/", {}, link)).status, 403);
  assert.equal((await guest.request("/", undefined, { ...link, "sec-fetch-dest": "iframe" })).status, 403);
  assert.equal((await guest.request("/", undefined, { ...link, host: "evil.example" })).status, 403);
});

test("recovery takes effect without restarting; the machine credential is private and loopback only", async (t) => {
  const f = await fixture(t), a = f.browser(), tls = f.browser(f.secure.secure, true);
  f.local("set", owner.address);
  await a.login();
  const dir = accessDir(f.world), headers = machineHeaders(f.world);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  for (const name of readdirSync(dir)) assert.equal(statSync(join(dir, name)).mode & 0o077, 0, name);
  assert.equal((await f.browser().request("/api/state")).status, 401, "loopback by itself is not a credential");
  assert.equal((await f.browser().request("/api/state", undefined, { Authorization: "Bearer " + "0".repeat(43) })).status, 401);
  const guest = f.browser();
  for (const path of ["/", "/app.js", "/style.css", "/api/state"]) assert.equal((await guest.request(path, undefined, headers)).status, 200, path);
  for (const path of ["/index.html", "/world.js", "/api/activity", "/api/notes", "/api/picture", "/api/compute", "/auth/devices"])
    assert.equal((await guest.request(path, undefined, headers)).status, 401, path);
  assert.equal((await guest.request("/api/turn", {}, headers)).status, 401);
  assert.equal((await curl(f.port, "/api/state", headers, "HEAD")).status, 401);
  assert.equal((await tls.request("/api/state", undefined, headers)).status, 401);
  assert.match(f.local("signout-all"), /All browser sessions ended/);
  assert.equal((await a.request("/api/state")).status, 401);
  assert.equal((await a.login()).status, 200);
  f.local("set", stranger.address);
  assert.equal((await a.request("/api/state")).status, 401);
  assert.equal((await a.login()).status, 401);
  assert.equal((await a.login(stranger)).status, 200);
  f.local("lift");
  assert.equal((await f.browser().request("/api/state")).status, 200);
  f.local("set", stranger.address);
  assert.equal((await a.request("/api/state")).status, 401, "lifting the gate did not keep old sessions");
});

test("local set refuses a wrong mixed-case checksum without changing the owner", async (t) => {
  const f = await fixture(t);
  f.local("set", stranger.address);
  const bad = owner.address.replace("7E", "7e");
  const result = f.localResult(["set", bad]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid checksum/);
  assert.match(f.local("show"), new RegExp(stranger.address, "i"));
  f.local("set", owner.address.toLowerCase());
  assert.equal((await f.browser().login()).status, 200);
});

test("unsafe file permissions or a symlink do not supply a machine key or open the gate", async (t) => {
  const f = await fixture(t);
  f.local("set", owner.address);
  const dir = accessDir(f.world), key = join(dir, "machine-key"), ledger = join(dir, "ledger.sqlite");
  chmodSync(dir, 0o750);
  assert.throws(() => machineHeaders(f.world), /private directory/);
  chmodSync(dir, 0o700);
  chmodSync(key, 0o640);
  assert.throws(() => machineHeaders(f.world), /private file/);
  chmodSync(key, 0o600);
  renameSync(key, key + ".saved");
  symlinkSync(key + ".saved", key);
  assert.throws(() => machineHeaders(f.world), /private file/);
  renameSync(key + ".saved", key);
  chmodSync(ledger, 0o644);
  assert.equal((await f.browser().request("/api/state")).status, 503);
  chmodSync(ledger, 0o600);
  assert.equal((await f.browser().request("/api/state")).status, 401);
});

test("show reads without writes and lift opens the gate when SQLite is out of disk space", async (t) => {
  const f = await fixture(t), a = f.browser();
  f.local("set", owner.address);
  await a.login();
  const diskFull = `data:text/javascript,${encodeURIComponent(`
    import { DatabaseSync } from 'node:sqlite';
    DatabaseSync.prototype.exec = () => { throw Object.assign(Error('database or disk is full'), { errcode: 13 }); };
  `)}`;
  const show = f.localResult(["show"], ["--import", diskFull]);
  assert.equal(show.status, 0, show.stderr);
  assert.match(show.stdout, new RegExp(owner.address, "i"));
  const lift = f.localResult(["lift"], ["--import", diskFull]);
  assert.equal(lift.status, 0, lift.stderr);
  assert.match(lift.stdout, /Emergency lift is on/);
  assert.equal((await f.browser().request("/api/state")).status, 200);
  assert.equal((await a.request("/auth/devices")).status, 401);
  assert.equal((await a.challenge()).status, 503);
  f.restart();
  assert.equal((await f.browser().request("/api/state")).status, 200, "restart does not silently re-arm");
  f.local("set", owner.address);
  assert.equal((await a.request("/api/state")).status, 401, "the old cookie cannot revive when re-armed");
  assert.equal((await a.login()).status, 200);
});

test("a damaged access ledger stays closed until the local emergency lift", async (t) => {
  const f = await fixture(t);
  f.local("set", owner.address);
  writeFileSync(join(accessDir(f.world), "ledger.sqlite"), "damaged database");
  assert.equal((await f.browser().request("/api/state")).status, 503);
  assert.match(f.local("show"), /owner unavailable[\s\S]+gate is still closed/);
  assert.match(f.local("lift"), /Emergency lift is on/);
  assert.equal((await f.browser().request("/api/state")).status, 200);
  f.restart();
  assert.equal((await f.browser().request("/api/state")).status, 200);
});


test('an owner-required map stays closed before setup and after a local recovery lift', async (t) => {
  const f = await fixture(t, { requireOwner: true }), browser = f.browser();
  for (const route of ['/auth/status', '/?demo', '/api/state']) assert.equal((await browser.request(route)).status, 503);
  assert.equal((await browser.challenge()).status, 503, 'no first owner can be selected in the browser');
  f.local('set', owner.address);
  assert.equal((await browser.request('/api/state')).status, 401);
  assert.equal((await browser.login()).status, 200);
  assert.equal((await browser.request('/api/state')).status, 200);
  f.local('lift');
  assert.equal((await browser.request('/api/state')).status, 503);
  assert.equal((await browser.challenge()).status, 503);
});
