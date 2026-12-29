import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { connectTerminalDaemon } from "./paseo-terminal.mjs";

const size = { rows: 24, cols: 80 };
const row = { id: "shell", name: "Shell", cwd: "/shell-test" };
const daemonRow = { ...row, title: "process command line", activity: { anything: true } };

function fixture(t, listen) {
  const dir = mkdtempSync(join(tmpdir(), "civ-terminal-daemon-"));
  writeFileSync(join(dir, "paseo"), `#!/bin/sh\n[ "$*" = "daemon status --json" ] || exit 1\necho '${JSON.stringify({ listen })}'\n`, { mode: 0o700 });
  const path = process.env.PATH, websocket = globalThis.WebSocket;
  process.env.PATH = dir + delimiter + path;
  const endpoints = [], hello = [];
  globalThis.WebSocket = class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor(endpoint) {
      super();
      endpoints.push(endpoint);
      queueMicrotask(() => this.onopen());
    }
    close() { this.readyState = 3; }
    send(data) {
      const msg = JSON.parse(data);
      const json = (type, payload) => this.onmessage({ data: JSON.stringify({ message: { type, payload } }) });
      const frame = (opcode, text = "") => this.onmessage({ data: Uint8Array.of(opcode, 0, ...new TextEncoder().encode(text)).buffer });
      if (msg.type === "hello") {
        hello.push(msg);
        return json("status", { status: "server_info" });
      }
      const { requestId } = msg.message;
      if (msg.message.type === "list_terminals_request") return json("list_terminals_response", { requestId, terminals: [daemonRow] });
      if (msg.message.type === "subscribe_terminal_request") {
        // Socket delivers the response and all three replay frames without yielding to a promise continuation.
        json("subscribe_terminal_response", { requestId, terminalId: row.id, slot: 0, error: null });
        frame(6, JSON.stringify(size));
        frame(7, "\x1b[32mGrüße 🙂\x1b[0m");
        frame(8);
      }
    }
  };
  t.after(() => {
    globalThis.WebSocket = websocket;
    process.env.PATH = path;
    rmSync(dir, { force: true, recursive: true });
  });
  return { endpoints, hello };
}

test("Paseo accepts a subscription replay in the same socket turn as the response", async (t) => {
  const f = fixture(t, "127.0.0.1:6768");
  const shell = await connectTerminalDaemon(AbortSignal.timeout(2000));
  t.after(() => shell.close());
  const events = [];
  await shell.attach(row.id, size, (...args) => events.push(args));
  assert.deepEqual(events, [["reset", size], ["out", "\x1b[32mGrüße 🙂\x1b[0m"], ["ready"]]);
  assert.deepEqual(f.hello[0].sessionPermissions, ["workspace.read", "workspace.write"]);
});

test("terminal listing only exposes the terminal name, folder and ID, not its process title", async (t) => {
  fixture(t, "[::1]:6768");
  const shell = await connectTerminalDaemon(AbortSignal.timeout(2000));
  t.after(() => shell.close());
  assert.deepEqual(await shell.list(row.cwd), [row]);
});

test("non-loopback Paseo discovery cannot open a WebSocket", async (t) => {
  const f = fixture(t, "127.0.0.1.example.test:6768");
  await assert.rejects(connectTerminalDaemon(AbortSignal.timeout(2000)), /No local Paseo listener/);
  assert.deepEqual(f.endpoints, []);
});
