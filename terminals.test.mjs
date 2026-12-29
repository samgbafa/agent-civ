// reads: public/terminal.html, public/signin.html
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAccess } from "./access.mjs";
import { machineHeaders, openAccess, switchRecovery } from "./access-store.mjs";
import { createHandler } from "./app.mjs";
import { guardTerminal, pasteTerminal } from "./public/terminal-emulator.js";
import { createTerminals } from "./terminals.mjs";
import { hashMessage, SigningKey } from "./vendor/ethereum-message.mjs";
import "./public/vendor/xterm.js";

const address = "0x7e5f455209" + "1a69125d5dfcb7b8c2659029395bdf";
const key = new SigningKey("0x" + "1".padStart(64, "0"));
const base = "/api/terminals";
const actions = ["", "/open", "/input", "/create", "/close", "/unknown"];
const cwd = "/shell-test", row = { id: "term-1", name: "Agent's shell", cwd: cwd + "/child" };
const other = { id: "term-2", name: "Another shell", cwd: cwd + "-other" };
const size = { cols: 80, rows: 24 };
const DAY = 86_400_000;

async function fixture(t, { gate = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "civ-terminal-")), world = join(root, "world");
  let time = Date.now(), handler;
  const access = createAccess(world, { now: () => time });
  const sent = [], killed = [], created = [], subscriptions = new Set(), logs = [];
  const events = new EventEmitter();
  let connections = 0;
  const terminals = createTerminals({
    town: (id) => id === "town-1" && { cwd, workspaceId: "workspace-1" }, onlyDir: cwd,
    async connect(signal) {
      connections++;
      const gone = new AbortController();
      const close = () => gone.abort();
      signal.addEventListener("abort", close, { once: true });
      return {
        signal: gone.signal, close,
        list: async () => [row, other],
        async attach(id, requested, emit) {
          assert.equal(id, row.id);
          assert.deepEqual(requested, size);
          subscriptions.add(emit);
          gone.signal.addEventListener("abort", () => {
            subscriptions.delete(emit);
            events.emit("detached");
          }, { once: true });
          emit("reset", size);
          emit("out", "\x1b[32mGrüße 🙂\x1b[0m");
          emit("ready");
        },
        input: (id, message) => {
          sent.push([id, message]);
          if (message.data === "private-error") throw Error(message.data);
        },
        create: async (folder, workspace, name) => {
          created.push({ folder, workspace, name });
          return { id: "new", name, cwd: folder };
        },
        kill: async (id) => {
          killed.push(id);
          for (const emit of subscriptions) emit("exited");
        },
      };
    },
  });
  let output;
  const server = http.createServer((req, res) => {
    if (req.url === base + "/open") output = res;
    handler(req, res);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  const tailnet = { address: "192.0.2.1", port: 8460, secure: "civ.example:18471", owner: "owner@example.test" };
  handler = createHandler({ port, game: {}, access: gate ? access : undefined, terminals, tailnet, log: (...args) => logs.push(args) });
  t.after(() => { access.close(); server.closeAllConnections(); server.close(); rmSync(root, { force: true, recursive: true }); });
  function post(path, body = {}, headers = {}) {
    return fetch(origin + path, { method: "POST", headers: { origin, "content-type": "application/json", ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
  }
  function rawStatus(path, headers) {
    return new Promise((resolve, reject) => {
      const req = http.request(origin + path, { method: "POST", headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end("{}");
    });
  }
  async function login() {
    const challenge = await post("/auth/challenge", { address });
    assert.equal(challenge.status, 200);
    const { nonce, message } = await challenge.json();
    const response = await post("/auth/verify", { nonce, signature: key.sign(hashMessage(message)).serialized },
      { cookie: challenge.headers.get("set-cookie").split(";")[0] });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie").split(";")[0];
  }
  function reset(newOwner) {
    const ledger = openAccess(world);
    try { ledger.reset(newOwner); } finally { ledger.close(); }
  }
  async function open(cookie) {
    const response = await post(base + "/open", { id: row.id, ...size }, { cookie });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-encoding"), null);
    assert.equal(response.headers.get("cache-control"), "no-store, no-transform");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    async function read() {
      while (!buffer.includes("\n")) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += value;
      }
      const end = buffer.indexOf("\n"), record = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      return record;
    }
    assert.deepEqual(await read(), ["opened", row]);
    assert.deepEqual(await read(), ["reset", size]);
    assert.deepEqual(await read(), ["out", "\x1b[32mGrüße 🙂\x1b[0m"]);
    const [ready, token] = await read();
    assert.equal(ready, "ready");
    return { token, read, cancel: () => reader.cancel() };
  }
  return { origin, post, rawStatus, tailnet, login, reset, protect: () => reset(address), lift: () => switchRecovery(world, true),
    open, sent, killed, created, logs, subscriptions, events,
    buffer: (bytes) => Object.defineProperty(output, "writableLength", { value: bytes, configurable: true }),
    tick: (ms) => time += ms, calls: () => connections, machine: machineHeaders(world) };
}

test("every terminal route requires an owner session, same origin and valid host", async (t) => {
  const f = await fixture(t);
  for (const action of actions) {
    const res = await f.post(base + action);
    assert.equal(res.status, 403, action);
    assert.match(await res.json(), /Protect this map with OpenKey/);
    assert.equal((await f.post(base + action, {}, f.machine)).status, 403, action);
  }
  f.protect();
  const cookie = await f.login();
  for (const action of actions) {
    assert.equal((await f.post(base + action)).status, 401, action);
    assert.equal((await f.post(base + action, {}, f.machine)).status, 401, action);
    assert.equal((await f.post(base + action, {}, { cookie, origin: "https://elsewhere.test" })).status, 403, action);
    const headers = { cookie, origin: f.origin, "content-type": "application/json" };
    assert.equal(await f.rawStatus(base + action, { cookie, "content-type": "application/json" }), 403, action);
    assert.equal(await f.rawStatus(base + action, { ...headers, "content-type": "text/plain" }), 403, action);
    assert.equal(await f.rawStatus(base + action, { ...headers, host: "elsewhere.test" }), 403, action);
    assert.equal(await f.rawStatus(base + action, { ...headers, "sec-fetch-site": "cross-site" }), 403, action);
    assert.equal(await f.rawStatus(base + action, { ...headers, host: f.tailnet.secure, origin: "https://" + f.tailnet.secure,
      "tailscale-user-login": "other@example.test" }), 403, action);
    assert.equal((await fetch(f.origin + base + action, { headers: { cookie } })).status, 403, action);
  }
  assert.equal(f.calls(), 0);
});

test("a server without an access gate refuses every terminal operation", async (t) => {
  const f = await fixture(t, { gate: false });
  for (const action of actions) {
    const res = await f.post(base + action, { id: row.id, ...size });
    assert.equal(res.status, 403, action);
    assert.match(await res.json(), /Protect this map with OpenKey/);
  }
  assert.equal(f.calls(), 0);
});

test("opening the terminal page without a session renders OpenKey sign-in at that address", async (t) => {
  const f = await fixture(t);
  f.protect();
  const response = await fetch(f.origin + "/terminal.html");
  assert.equal(response.status, 401);
  assert.match(response.headers.get("content-type"), /^text\/html/);
  const html = await response.text();
  assert.match(html, /<main id="signin"/);
  assert.doesNotMatch(html, /src="\/terminal\.js"/);
});

test("only an opened terminal can receive keys or a confirmed close, and sequence numbers are consumed once", async (t) => {
  const f = await fixture(t);
  f.protect();
  const cookie = await f.login(), second = await f.login();
  const post = (path, body) => f.post(base + path, body, { cookie });
  assert.deepEqual(await (await post("", { town: "town-1" })).json(), { rows: [row], cwd, canCreate: true });
  assert.deepEqual(await (await post("", {})).json(), { rows: [row], cwd: null, canCreate: false });
  assert.equal((await post("/create", { town: "wrong" })).status, 404);
  assert.deepEqual(await (await post("/create", { town: "town-1", name: "Testing" })).json(), { id: "new", cwd, name: "Testing" });
  assert.deepEqual(f.created, [{ folder: cwd, workspace: "workspace-1", name: "Testing" }]);
  assert.equal((await post("/open", { id: other.id, ...size })).status, 404);
  assert.equal((await post("/open", { id: row.id, ...size, cols: 10000 })).status, 400);
  assert.equal((await post("/input", { id: row.id, seq: 1, input: "x" })).status, 409);
  assert.equal((await post("/close", { id: row.id, confirmed: true })).status, 409);
  const { token, read } = await f.open(cookie);
  assert.equal((await f.post(base + "/input", { token, seq: 1, input: "x" }, { cookie: second })).status, 409);
  assert.equal((await post("/input", { token, seq: 2, input: "2" })).status, 409);
  assert.equal((await post("/input", { token, seq: 1, input: "1", size: { rows: 1, cols: 80 } })).status, 400);
  for (const [seq, input] of [[1, "ä🙂"], [1, "duplicate"], [2, "private-error"], [2, "duplicate error"], [3, "\x1b[D"]]) {
    const res = await post("/input", { token, id: other.id, seq, input });
    assert.equal(res.status, input === "private-error" ? 502 : 200);
    assert.doesNotMatch(await res.text(), /private-error/);
  }
  assert.deepEqual(f.sent, ["ä🙂", "private-error", "\x1b[D"].map((data) => [row.id, { type: "input", data }]));
  assert.deepEqual(f.logs, []);
  assert.equal((await post("/close", { token, id: other.id })).status, 400);
  assert.equal((await post("/close", { token, id: other.id, confirmed: true })).status, 200);
  assert.deepEqual(await read(), ["exited"]);
  assert.deepEqual(f.killed, [row.id]);
  assert.equal((await post("/input", { token, seq: 4, input: "x" })).status, 409);
});

for (const revoke of ["signout", "signout-all", "local reset", "expire"]) {
  test(`${revoke} stops a terminal in both directions`, async (t) => {
    const f = await fixture(t);
    f.protect();
    const cookie = await f.login();
    const { token, read } = await f.open(cookie);
    const late = [...f.subscriptions][0];
    if (revoke === "expire") f.tick(30 * DAY + 1);
    else if (revoke === "local reset") f.reset(address);
    else assert.equal((await f.post("/auth/" + revoke, {}, { cookie })).status, 200);
    late("out", "not for an expired viewer");
    assert.deepEqual(await read(), ["signed-out"]);
    assert.equal(await read(), undefined);
    assert.equal(f.subscriptions.size, 0);
    for (const action of actions) {
      const res = await f.post(base + action, { token, id: row.id, seq: 1, input: "x", confirmed: true }, { cookie });
      assert.equal(res.status, 401, action);
    }
    assert.deepEqual(f.sent, []);
    assert.deepEqual(f.killed, []);
  });
}

for (const action of ["signout", "signout-all"]) {
  test(`${action} closes a quiet terminal before acknowledging the request`, async (t) => {
    const f = await fixture(t);
    f.protect();
    const cookie = await f.login();
    // Disarm heartbeat: only the synchronous sign-out watcher can have closed this view.
    t.mock.method(globalThis, "setInterval", () => ({ unref() { return this; } }));
    const { read } = await f.open(cookie);
    assert.equal((await f.post("/auth/" + action, {}, { cookie })).status, 200);
    assert.equal(f.subscriptions.size, 0);
    assert.deepEqual(await read(), ["signed-out"]);
    assert.equal(await read(), undefined);
  });
}

for (const action of ["owner change", "emergency lift"]) {
  test(`heartbeat closes a quiet terminal after ${action}`, async (t) => {
    const f = await fixture(t);
    f.protect();
    const cookie = await f.login();
    const { read } = await f.open(cookie);
    if (action === "owner change") f.reset("0x" + "2".repeat(40));
    // Emergency lift can leave the SQLite sessions intact (e.g. on a full disk).
    else f.lift();
    assert.deepEqual(await read(), ["signed-out"]);
    assert.equal(await read(), undefined);
    assert.equal(f.subscriptions.size, 0);
  });
}

test("a seventeenth terminal view is refused until another disconnects", async (t) => {
  const f = await fixture(t);
  f.protect();
  const cookie = await f.login();
  const streams = await Promise.all(Array.from({ length: 16 }, () => f.open(cookie)));
  assert.equal(f.subscriptions.size, 16);
  const refused = await f.post(base + "/open", { id: row.id, ...size }, { cookie });
  assert.equal(refused.status, 429);
  assert.match(await refused.json(), /Too many terminal views/);
  assert.equal(f.calls(), 16);
  const detached = once(f.events, "detached", { signal: AbortSignal.timeout(2000) });
  await streams[0].cancel();
  await detached;
  assert.equal(f.subscriptions.size, 15);
  await f.open(cookie);
  assert.equal(f.subscriptions.size, 16);
});

test("a terminal stream stops forwarding output once its HTTP backlog exceeds 2 MiB", async (t) => {
  const f = await fixture(t);
  f.protect();
  const cookie = await f.login();
  const { read, token } = await f.open(cookie);
  const emit = [...f.subscriptions][0];
  f.buffer(2 * 1024 * 1024);
  emit("out", "still draining");
  assert.deepEqual(await read(), ["out", "still draining"]);
  f.buffer(2 * 1024 * 1024 + 1);
  emit("out", "must not be buffered");
  await assert.rejects(read(), /terminated/);
  assert.equal(f.subscriptions.size, 0);
  assert.equal((await f.post(base + "/input", { token, seq: 1, input: "x" }, { cookie })).status, 409);
});

test("terminal output cannot answer reports, change the title or install a hyperlink", async () => {
  const term = new globalThis.Terminal({ allowProposedApi: true });
  guardTerminal(term);
  const sent = [], titles = [];
  term.onData((data) => sent.push(data));
  term.onTitleChange((title) => titles.push(title));
  const write = (data) => new Promise((resolve) => term.write(data, resolve));
  await write("\x1b]52;c;d2FyZQ==\x07\x1b]0;title");
  await write("\x1b\\\x1b]2;other\x07\x1b]8;;https://elsewhere.test\x07A\x1b]8;;\x07");
  await write("\x1b[5n\x1b[6n\x1b[?6n\x1b[c\x1b[>c\x1b[18t\x1b[?1$p\x1bP$qm\x1b\\\x1b]10;?\x07\x1b[31mB\x1b[0m");
  assert.deepEqual(sent, []);
  assert.deepEqual(titles, []);
  const line = term.buffer.active.getLine(0);
  assert.equal(line.translateToString(true), "AB");
  assert.equal(line.getCell(0).extended.urlId, 0);
  assert.equal(line.getCell(1).getFgColor(), 1);
  term.input("ü", true);
  assert.deepEqual(sent, ["ü"]);
  term.dispose();
});

test("bracketed paste strips embedded control characters, not the surrounding paste markers or UTF-8", async () => {
  const term = new globalThis.Terminal({ allowProposedApi: true });
  term._core.textarea = { value: "" }; // xterm's paste clears the textarea; the parser works without a DOM.
  let sent;
  term.onData((data) => { sent = data; });
  try {
    await new Promise((resolve) => term.write("\x1b[?2004h", resolve));
    pasteTerminal(term, "Grüße🙂\x1b[201~\x03\x04\x00\x7f\x9bB\tC\nD");
    assert.equal(sent, "\x1b[200~Grüße🙂[201~B\tC\rD\x1b[201~");
  } finally { term.dispose(); }
});
