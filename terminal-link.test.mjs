import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { terminalLink } from "./public/terminal-link.js";

function fixture(t, { size = () => ({ rows: 24, cols: 80 }), reject } = {}) {
  const requests = [], states = [];
  globalThis.document = { hidden: false };
  t.after(() => delete globalThis.document);
  t.mock.method(globalThis, "fetch", async (path, { body, signal }) => {
    const request = { path: path.slice("/api/terminals".length), ...JSON.parse(body) };
    requests.push(request);
    const fault = reject?.(request);
    if (fault) return typeof fault === "string" ? Response.json(fault, { status: 400 }) : fault;
    if (request.path !== "/open") return Response.json({ ok: true });
    return new Response(new ReadableStream({ start(stream) {
      stream.enqueue(new TextEncoder().encode('["ready","key"]\n'));
      signal.addEventListener("abort", () => { try { stream.close(); } catch { /* the reader went first */ } }, { once: true });
    } }));
  });
  const line = terminalLink("shell", { size, restored() {}, state: (text, down) => states.push({ text, down }) });
  t.after(() => line.close());
  const connected = async () => {
    void line.connect();
    await setImmediate();
    assert.deepEqual(states.at(-1), { text: "Connected", down: false });
  };
  return { line, requests, states, connected, keys: () => requests.filter((r) => r.input).map((r) => r.input) };
}

test("terminal open and resize send valid PTY dimensions even when the visible screen fits one row", async (t) => {
  let size = { rows: 1, cols: 90 };
  const f = fixture(t, { size: () => size });
  await f.connected();
  assert.deepEqual(f.requests[0], { path: "/open", id: "shell", rows: 2, cols: 90 });
  assert.deepEqual(f.requests[1].size, { rows: 2, cols: 90, intent: "claim" });
  size = { rows: 5, cols: 530 };
  f.line.fit();
  assert.deepEqual(f.requests[2].size, { rows: 5, cols: 500, intent: "update" });
});

test("a 400 opening a terminal is shown, not retried as a broken connection", async (t) => {
  const f = fixture(t, { reject: () => "Invalid screen size." });
  await f.line.connect();
  assert.deepEqual(f.states.at(-1), { text: "Invalid screen size. Reopen the terminal to try again.", down: true });
  await f.line.connect(); // going online or making the page visible must not retry it either
  assert.equal(f.requests.length, 1);
});

test("an open 429 keeps the server's message visible through backoff and retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const message = "Too many terminal views are open.";
  let attempts = 0;
  const f = fixture(t, { reject: ({ path }) => path === "/open" && ++attempts < 3 && Response.json(message, { status: 429 }) });
  await f.line.connect();
  assert.deepEqual(f.states.at(-1), { text: message, down: true });
  for (const delay of [300, 600]) {
    const start = f.states.length;
    t.mock.timers.tick(delay);
    await setImmediate();
    assert.equal(f.states[start].text, message);
    assert.ok(f.states.slice(start).every(({ text }) => text === message || text === "Connected"));
  }
  assert.equal(attempts, 3);
  assert.deepEqual(f.states.at(-1), { text: "Connected", down: false });
});

test("an input 400 does not reconnect or break the next key's sequence", async (t) => {
  const f = fixture(t, { reject: ({ input }) => input === "reject-me" && "Invalid terminal input." });
  await f.connected();
  f.line.input("reject-me");
  await setImmediate();
  assert.match(f.states.at(-1).text, /Invalid terminal input/);
  assert.equal(f.states.at(-1).down, false);
  f.line.input("j");
  await setImmediate();
  assert.deepEqual(f.requests.filter((r) => r.input).map((r) => [r.seq, r.input]), [[2, "reject-me"], [2, "j"]]);
  assert.equal(f.requests.filter((r) => r.path === "/open").length, 1);
});

test("oversize ASCII and UTF-8 pastes send nothing and leave the open terminal usable", async (t) => {
  const f = fixture(t);
  await f.connected();
  for (const paste of ["x".repeat(260_000), "ä".repeat(130_000)]) {
    f.line.input(paste);
    await setImmediate();
    assert.deepEqual(f.states.at(-1), { text: "Paste is too large (256 KB max). Nothing was sent.", down: false });
    assert.deepEqual(f.keys(), []);
  }
  assert.equal(f.line.acceptPaste("\x03".repeat(260_000) + "unsanitized input"), false);
  assert.equal(f.line.acceptPaste("pasted normally\r"), true);
  f.line.input("pasted normally\r");
  f.line.input("a");
  await setImmediate();
  await f.line.end();
  assert.deepEqual(f.keys(), ["pasted normally\r", "a"]);
  assert.deepEqual(f.requests.at(-1), { path: "/close", token: "key", confirmed: true });
});

test("exactly 256,000 UTF-8 bytes fit even when xterm adds both bracketed paste markers", async (t) => {
  const f = fixture(t);
  await f.connected();
  for (const text of ["x".repeat(256_000), "ä".repeat(128_000)]) {
    assert.equal(f.line.acceptPaste(text), true);
    const start = f.keys().length, data = `\x1b[200~${text}\x1b[201~`;
    f.line.input(data);
    await setImmediate();
    assert.equal(f.keys().slice(start).join(""), data);
  }
  assert.deepEqual(f.states.at(-1), { text: "Connected", down: false });
});
