// reads: public/, usage-report.mjs, card-votes.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { digest, openAccess, secret } from "./access-store.mjs";
import { createAccess } from "./access.mjs";
import { createHandler } from "./app.mjs";
import { APPS, ASKS, BOXES, CONTROLS, DEVICES, KINDS, NOTES, SCREENS, WAYS, fits } from "./public/usage-list.js";
import { report } from "./usage-report.mjs";
import { KEEP_DAYS, MOST_BYTES, openUsage } from "./usage.mjs";

const NOW = Date.UTC(2026, 11, 26, 12), DAY = 86_400_000, CARD = "0123456789abcdef0123", OWNER = "0x" + "a1".repeat(20);
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "civ-usage-")), dir = join(root, "usage"), clock = { now: NOW }, logged = [];
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const open = () => openUsage({ dir, now: () => clock.now, log: (...words) => logged.push(words.join(" ")) });
  const written = () => (existsSync(dir) ? readdirSync(dir).filter((n) => n !== "off").sort().map((n) => readFileSync(join(dir, n), "utf8")).join("") : "");
  return { root, dir, clock, logged, open, written };
}

test("no text gets in, whatever the page sends and wherever it puts it", (t) => {
  const f = fixture(t), usage = f.open(), secretWords = "Delete the old database", good = ["stay", 0, { screen: "map", ms: 5 }];
  const bad = [];
  for (const [name, fields] of Object.entries(NOTES)) {
    for (const key of Object.keys(fields)) for (const value of [secretWords, [secretWords], { a: secretWords }, "", " ", "Map", "constructor", -1, 1.5, 1e12, null, true]) bad.push([name, 0, { [key]: value }]);
    bad.push([name, 0, { words: secretWords }], [name, 0, { [secretWords]: 1 }], [name, 0, secretWords], [name, 0, [secretWords]], [name, 0, null], [name, secretWords, {}], [name, 0, {}, secretWords]);
  }
  bad.push([secretWords, 0, {}], ["constructor", 0, {}], [["stay"], 0, {}], JSON.parse('["stay",0,{"__proto__":"Delete the old database"}]'), secretWords, null, { what: secretWords }, ["stay", 1e9, {}],
    ["chose", 0, { kind: "question", card: "delete-the-database!" }], ["chose", 0, { card: CARD + "\n" }], ["card", 0, { card: "kdhellopas" }]);
  for (const note of bad) usage.take({ v: 1, notes: [note, good] });
  for (const v of [secretWords, null, undefined, 1e300, {}]) usage.take({ v, notes: [good] });
  for (const notes of [secretWords, null, { 0: good }]) usage.take({ v: 1, notes });
  usage.take({ v: 1, notes: [good], words: secretWords });
  const lines = f.written().trim().split("\n");
  assert.deepEqual(new Set(lines), new Set([JSON.stringify({ t: NOW, v: 1, what: "stay", screen: "map", ms: 5 })]), "only the good ones, and nothing beside them");
  assert.equal(lines.length, bad.length + 1, "a bad note does not take the others with it");
  assert.deepEqual(f.logged, []);
});

test("every name on the list is a plain word", () => {
  for (const name of [...DEVICES, ...APPS, ...Object.keys(SCREENS), ...WAYS, ...KINDS, ...BOXES, ...ASKS, ...Object.keys(NOTES)]) assert.match(name, /^[a-z-]+$/);
  assert.equal(new Set(CONTROLS).size, CONTROLS.length);
});

test("off means nothing is written, also after a restart, and Delete all deletes", (t) => {
  const f = fixture(t), note = { v: 7, notes: [["screen", 1000, { screen: "decisions", way: "entry" }]] };
  let usage = f.open();
  assert.deepEqual(usage.settings({}), { on: true, days: 0 });
  usage.take(note);
  assert.equal(f.written().split("\n").length, 2);
  assert.equal(statSync(f.dir).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(f.dir).map((n) => [n, statSync(join(f.dir, n)).mode & 0o777]), [["2026-12-26.jsonl", 0o600]]);

  assert.deepEqual(usage.settings({ on: false }), { on: false, days: 1 });
  const before = f.written();
  usage.take(note);
  usage = f.open();
  usage.take(note);
  assert.deepEqual([usage.on(), f.written()], [false, before]);

  assert.deepEqual(usage.settings({ forget: true }), { on: false, days: 0 });
  assert.deepEqual(readdirSync(f.dir), ["off"]);
  f.clock.now += 500;
  assert.deepEqual(usage.settings({ on: true }), { on: true, days: 0 });
  usage.take(note);
  assert.equal(f.written(), "", "what a page noted before that does not come after it");
  f.clock.now += 2000;
  usage.take(note);
  assert.deepEqual(usage.settings({ forget: true }), { on: true, days: 0 });
  assert.equal(f.written(), "");
});

test("old days go by themselves, a full day takes no more, and a disk that cannot be written harms nothing", (t) => {
  const f = fixture(t), note = { v: 7, notes: [["fault", 0, { screen: "map" }]] };
  f.open().take(note);
  writeFileSync(join(f.dir, "keep.txt"), "not ours");
  f.clock.now += KEEP_DAYS * DAY;
  f.open();
  assert.ok(existsSync(join(f.dir, "2026-12-26.jsonl")), "ninety days are kept");
  f.clock.now += DAY;
  const usage = f.open();
  assert.deepEqual(readdirSync(f.dir), ["keep.txt"]);
  const today = join(f.dir, new Date(f.clock.now).toISOString().slice(0, 10) + ".jsonl");
  writeFileSync(today, "x".repeat(MOST_BYTES - 10));
  usage.take(note);
  assert.equal(statSync(today).size, MOST_BYTES - 10);
  rmSync(f.dir, { recursive: true });
  writeFileSync(f.dir, "a file is in the way");
  usage.take(note);
  assert.deepEqual(f.logged, ["usage EEXIST"]);
});

test("only the signed-in player's own page can bring notes, see them or end them, and nobody waits for them on a stop", async (t) => {
  const f = fixture(t), world = join(f.root, "world"), usage = f.open(), access = createAccess(world), ledger = openAccess(world), token = secret(), logs = [];
  let handle;
  const server = http.createServer((...both) => handle(...both)).listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address(), origin = `http://127.0.0.1:${port}`;
  handle = createHandler({ game: { shown() {}, state: async () => ({ towns: [], explored: [], now: 1 }) }, port, access, usage, log: (...words) => logs.push(words.join(" ")) });
  t.after(() => { server.closeAllConnections(); server.close(); access.close(); ledger.close(); });
  const send = (path, body, headers = {}) => fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: "civ-session=" + token, ...headers }, body: JSON.stringify(body) });
  const wants = async () => (await (await fetch(origin + "/api/state?packed", { headers: { Cookie: "civ-session=" + token } })).json()).usage;
  const note = { v: 7, notes: [["fault", 0, { screen: "map" }]] };
  assert.equal((await send("/api/usage", note)).status, 403, "nobody owns the map yet");
  assert.equal(await wants(), false);
  assert.ok(ledger.issue({ hash: digest(token), id: secret(), origin, device: "test", now: Date.now(), owner: OWNER, generation: ledger.current().generation }, true));
  for (const headers of [{ Cookie: "" }, { Origin: "https://elsewhere.test" }, { "Sec-Fetch-Site": "cross-site" }, { "Content-Type": "text/plain" }]) for (const path of ["/api/usage", "/api/usage/settings"])
    assert.ok([401, 403].includes((await send(path, path.endsWith("s") ? { on: false } : note, headers)).status), JSON.stringify(headers));
  assert.equal((await fetch(origin + "/api/usage", { headers: { Cookie: "civ-session=" + token } })).status, 403, "nobody reads them here");
  assert.deepEqual([f.written(), usage.on(), await wants()], ["", true, true]);

  handle.leave();
  const reply = send("/api/usage", note);
  await handle.answered();
  assert.equal((await reply).status, 200);
  assert.match(f.written(), /"fault"/);
  assert.deepEqual(await (await send("/api/usage/settings", { on: false, forget: true })).json(), { on: false, days: 0 });
  assert.equal(await wants(), false);
  assert.deepEqual(logs, []);
});

test("the report answers from what is there, and says from how many cases", (t) => {
  const f = fixture(t), usage = f.open();
  const put = (...notes) => usage.take({ v: 9, notes: notes.map(([name, fields]) => { assert.ok(fits(name, fields), name + JSON.stringify(fields)); return [name, 0, fields]; }) });
  put(["open", { device: "phone", app: "home", how: "new", screen: "decisions", ms: 800 }], ["screen", { screen: "decisions", way: "start" }], ["first", { screen: "decisions", on: "details", ms: 4000 }], ["details", { kind: "question", card: CARD }],
    ["stay", { screen: "decisions", ms: 20_000 }], ["stay", { screen: "decisions", ms: 10_000 }], ["card", { kind: "question", card: CARD, ms: 9000 }], ["chose", { kind: "question", card: CARD, how: "both", details: 1, ms: 12_000 }], ["undo", { kind: "question", card: CARD }],
    ["tap", { screen: "decisions", on: "send", how: "off" }], ["error", { at: "order", code: 507 }], ["error", { code: 0 }], ["asked", { n: 40 }], ["slow", { at: "state", ms: 2500 }], ["line", { how: "down", ms: 7000 }],
    ["speech", { box: "answer", how: "begun" }], ["speech", { box: "answer", how: "whole", ms: 30_000 }], ["speech", { box: "answer", how: "written", ms: 900 }], ["upload", { how: "begun", kb: 4000 }], ["screen", { screen: "held" }], ["held", { how: "drop" }]);
  f.clock.now += 1000;
  const dir = join(f.root, "world"), file = join(f.dir, "2026-12-26.jsonl");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(String(NOW), String(Date.now() - 1000)) + '{"t":1,"cut');
  const name = join(f.dir, new Date().toISOString().slice(0, 10) + ".jsonl");
  writeFileSync(name, readFileSync(file));
  if (name !== file) rmSync(file);
  const out = execFileSync(process.execPath, [new URL("./usage-report.mjs", import.meta.url).pathname, "--days", "1"], { env: { ...process.env, CIV_HOME: dir }, encoding: "utf8" });
  for (const line of ["On a phone, from the home screen:", "something usable after 0.8 s (1 case)", "Waiting for you: once, 30 s (1 case)", "decided once: a choice with own words 1", "Details opened before: 1 of 1", "Undo 1, Later 0",
    "order 507: 1, no answer: 1", "more than a second: 1 of 40", "no connection): once, for 7.0 s", "words in the box after 0.9 s (1 case)", "not over when the page was closed 1", "Held back: once\n", "Held back: dropped 1", "Never opened: The map,"]) assert.ok(out.includes(line), line + "\n" + out);
  assert.ok(report([]).length > 5, "also with nothing to tell");
  assert.doesNotMatch(out, /6\. Cards/, "there is no world yet");
});

test("the report counts the cards that the world keeps, without their words, and not when the notes are off", (t) => {
  const f = fixture(t), home = join(f.root, "world"), at = Date.now() - 1000;
  const run = () => execFileSync(process.execPath, [new URL("./usage-report.mjs", import.meta.url).pathname, "--days", "1"], { env: { ...process.env, CIV_HOME: home }, encoding: "utf8" });
  const card = (askedAt) => ({ id: CARD, kind: "question", agentId: "a", question: "May I release the parser?", state: "answered", askedAt, answer: { option: "1", at: askedAt }, options: [{ id: "1", label: "Release it", suggested: true }] });
  mkdirSync(home);
  writeFileSync(join(home, "world.json"), JSON.stringify({ version: 1 }));
  assert.doesNotMatch(run(), /6\. Cards/, "a world without cards");
  writeFileSync(join(home, "world.json"), JSON.stringify({ version: 1, decisions: [card(at), card(at - 2 * DAY)] }));
  const out = run();
  assert.match(out, /\n6\. Cards, from what is stored\n   Cards asked: 1\. Answered: 1\n[^]*   The suggestion was taken: 1 of 1 \(100%\)\n/);
  assert.doesNotMatch(out, /parser|Release it/);
  f.open().settings({ on: false });
  assert.doesNotMatch(run(), /6\. Cards/);
  const vote = (mark, more) => ({ id: "v" + mark, shown: "x", mark, why: null, words: null, at, kind: "question", title: "May I release the parser?", text: "The secret text", options: [], letters: 200, details: false, townId: "t", ...more });
  writeFileSync(join(home, "world.json"), JSON.stringify({ version: 1, towns: [{ id: "t", name: "Keystone" }], votes: [vote(1), vote(-1, { why: "long", words: "Far too much", title: "Which ink?", letters: 3000, details: true }), vote(-1, { at: at - 2 * DAY })] }));
  const voted = run();
  for (const line of ["Votes: 2. Up: 1 of 2 (50%). Down: 1 of 2 (50%)", "By town: Keystone 1 up, 1 down", "By kind: permission 1 up, 0 down; choice 0 up, 1 down", "up 200 letters, down 3000 letters", "With Details: up 0 of 1 (0%), down 1 of 1 (100%)", "Why up: no reason 1. Why down: too long 1. In words: 1"]) assert.ok(voted.includes(line), line + "\n" + voted);
  assert.doesNotMatch(voted, /parser|ink\?|secret|Far too/);
  const list = (...args) => execFileSync(process.execPath, [new URL("./card-votes.mjs", import.meta.url).pathname, ...args], { env: { ...process.env, CIV_HOME: home }, encoding: "utf8" });
  assert.match(list(), /Down: 2\n[^]*Which ink\?\n[^\n]*Keystone, choice, 3000 letters, with Details\. Too long\. "Far too much"\n[^]*Up: 1\n[^]*May I release the parser\?\n/);
  assert.doesNotMatch(list(), /The secret text/);
  assert.match(list("--days", "1", "--text"), /Down: 1\n[^]*    The secret text\n/);
});
