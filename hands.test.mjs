// reads: civ.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFile, chmod, lstat, mkdir, mkdtemp, readFile, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createAccess } from "./access.mjs";
import { openAccess } from "./access-store.mjs";
import { createHandler } from "./app.mjs";
import { askHands, listenHands } from "./civ-socket.mjs";
import { HAND_ACTIONS, openHands } from "./hands.mjs";
import { Refusal } from "./refusal.mjs";
import { claim } from "./store.mjs";
import { inlinePaseo, openStage, until } from "./testing.mjs";

inlinePaseo();
const cli = (home, ...args) => new Promise((resolve, reject) => {
  execFile(process.execPath, [join(import.meta.dirname, "civ.mjs"), ...args], { env: { ...process.env, CIV_HOME: home } },
    (error, stdout, stderr) => error ? reject(Object.assign(error, { stderr })) : resolve({ stdout }));
});
const close = (server) => new Promise((resolve) => server.close(resolve));
const ALLOWED = ["governor/rename", "governor/backups", "governor/replace", "town/rename", "advisor/create", "advisor/rename", "advisor/start",
  "chancellor/create", "chancellor/rename", "chancellor/capital", "chancellor/profile", "chancellor/backups", "chancellor/replace", "chancellor/start", "city/add", "city/remove"];
// Deliberate classification. Add new actions that are not on the agent's socket here.
const BROWSER_ONLY = [
  "train", "unit/move", "unit/explore", "unit/skip", "unit/disband", "unit/research", "find/discard", "found", "town/start", "abandon", "turn",
  "advisor/visit", "advisor/job", "advisor/forget", "advisor/retire", "advisor/reading", "advisor/tool", "chancellor/end", "rules/check",
  "send", "order", "message/drop", "message/again", "cancel", "rewind", "rewind/look", "model/choose", "decision/answer", "decision/comment", "decision/dismiss", "decision/later", "decision/now",
  "report/mark", "research/read", "card/vote", "feed/ack", "pin", "ack", "read",
  "upload/start", "upload/sum", "upload/finish", "upload/drop",
];

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "civ-hands-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  return root;
}

// A real killed process leaves an inode but relinquishes the world claim. Use a long path to exercise the Linux limit.
test("private sockets survive crash recovery and distinguish worlds and aliases", { timeout: 8000 }, async (t) => {
  const root = await folder(t), home = join(root, "nested-".repeat(16), "world"), other = join(root, "other"), alias = join(root, "link");
  await mkdir(home, { recursive: true });
  await symlink(home, alias);
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { claim } from './store.mjs';
    import { listenHands } from './civ-socket.mjs';
    await claim(process.env.CIV_HOME);
    await listenHands(process.env.CIV_HOME, () => ({ from: 'first' }));
    process.send('ready');
    setInterval(() => {}, 60_000);
  `], { cwd: import.meta.dirname, stdio: ["ignore", "ignore", "inherit", "ipc"], env: { ...process.env, CIV_HOME: home } });
  t.after(() => child.kill("SIGKILL"));
  const exited = once(child, "exit");
  assert.equal(await Promise.race([once(child, "message").then(([m]) => m), exited.then(() => "exited")]), "ready");
  const dir = home + ".hands", path = join(dir, "civ.sock");
  assert.equal((await lstat(dir)).mode & 0o7777, 0o700);
  assert.equal((await lstat(path)).mode & 0o7777, 0o600);
  assert.equal((await lstat(path)).uid, process.getuid());
  await assert.rejects(claim(alias), /Another Agent Civ server/);
  await assert.rejects(listenHands(home, () => assert.fail("Not the live listener")), /Another server is listening/);
  assert.deepEqual(await askHands(alias, { action: "state" }), { from: "first" });
  child.kill("SIGKILL");
  assert.deepEqual(await exited, [null, "SIGKILL"]);
  assert.ok((await lstat(path)).isSocket());
  const claimAgain = await claim(home), claimOther = await claim(other);
  const first = await listenHands(home, () => ({ from: "after crash" }));
  const second = await listenHands(other, () => ({ from: "other world" }));
  try {
    assert.deepEqual(await askHands(alias, { action: "state" }), { from: "after crash" });
    assert.deepEqual(await askHands(other, { action: "state" }), { from: "other world" });
  } finally {
    await Promise.all([first, second, claimAgain, claimOther].map(close));
  }
  await assert.rejects(lstat(path), { code: "ENOENT" });
});

test("bad permissions, files and links never become a local command door", async (t) => {
  const root = await folder(t), home = join(root, "world"), dir = home + ".hands", path = join(dir, "civ.sock"), outside = join(root, "outside");
  await mkdir(home);
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, dir);
  const start = () => listenHands(home, () => ({}));
  await assert.rejects(start(), { code: "ENOTDIR" });
  await assert.rejects(askHands(home, { action: "state" }), { code: "ENOTDIR" });
  await unlink(dir);
  await mkdir(dir, { mode: 0o700 });
  await chmod(dir, 0o750);
  await assert.rejects(start(), /mode 0700/);
  await chmod(dir, 0o700);
  await writeFile(path, "not a socket", { mode: 0o600 });
  await assert.rejects(start(), /0600 socket/);
  assert.equal(await readFile(path, "utf8"), "not a socket");
  await unlink(path);
  await symlink(outside, path);
  await assert.rejects(start(), /0600 socket/);
  assert.ok((await lstat(path)).isSymbolicLink());
  await unlink(path);
  const server = await start();
  try {
    await chmod(path, 0o660);
    await assert.rejects(askHands(home, { action: "state" }), /0600 socket/);
    await assert.rejects(start(), /0600 socket/);
  } finally { await close(server); }
});

test("every game action is classified and all non-local actions are refused", async (t) => {
  const stage = await openStage(), server = await listenHands(stage.home, (command) => stage.game.hands(command));
  t.after(async () => { await close(server); await stage.close(); });
  assert.deepEqual(Object.keys(HAND_ACTIONS).sort(), ALLOWED.toSorted());
  assert.deepEqual(stage.game.actionNames().sort(), [...ALLOWED, ...BROWSER_ONLY].sort());
  const by = await stage.town();
  const rest = ["voice", "voice/start", "voice/write", "recordings", "upload", "transcribe", "terminals", "terminals/create",
    "owner", "lock", "auth/protect", "/auth/signout-all", "sessions", "future/action", "constructor", "__proto__"];
  for (const action of [...BROWSER_ONLY, ...rest]) {
    const reply = await askHands(stage.home, { action, body: {}, by, order: "Do not do any of these through the local door." });
    assert.match(reply.error, /not available/, action);
  }
  const state = await stage.game.state();
  assert.equal(state.messages.length, 0);
  assert.equal(state.decisions.length, 0);
  assert.ok(state.hands.every((n) => /not available/.test(n.summary)));
  assert.ok(state.attention.every((n) => !state.hands.some((h) => h.id === n.id)));
});

test("attributed commands use the game rules without a browser session", { timeout: 60_000 }, async (t) => {
  const stage = await openStage(), by = await stage.town();
  const snapshot = () => askHands(stage.home, { action: "state" }).then((r) => r.state);
  const server = await listenHands(stage.home, (command) => stage.game.hands(command));
  const web = http.createServer().listen(0, "127.0.0.1");
  await once(web, "listening");
  const { port } = web.address(), base = `http://127.0.0.1:${port}`;
  const access = openAccess(stage.home);
  access.reset("0x0000000000" + "000000000000000000000000000001");
  access.close();
  const gate = createAccess(stage.home);
  web.on("request", createHandler({ game: stage.game, port, access: gate }));
  t.after(async () => { await Promise.all([close(server), close(web)]); await stage.close(); });
  const order = "Call yourself Bram; bring in an advisor.";
  const args = ["--by", by, "--order", order];
  const { towns: [town] } = await snapshot(), townId = town.id, old = town.governor.name;
  const rename = JSON.stringify({ townId, name: "Bram", face: "portrait1" });
  const blockedHTTP = async () => {
    assert.deepEqual(await fetch(base + "/auth/status").then((r) => r.json()), { protected: true, signedIn: false });
    assert.equal((await fetch(base + "/api/state")).status, 401);
    assert.equal((await fetch(base + "/api/governor/rename", { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: rename })).status, 401);
  };
  await blockedHTTP();
  const { stdout: help } = await cli(stage.home, "help");
  for (const action of ALLOWED) assert.ok(help.includes(`node civ.mjs ${action} '{`), action);
  assert.equal(JSON.parse((await cli(stage.home, "state")).stdout).towns[0].governor.id, by);
  for (const [flags, error] of [
    [["--order", order], /Use --by/], [["--by", by], /Use --order/], [["--by", by, "--order", "   "], /Use --order/],
    [["--by", townId, "--order", order], /current governor or advisor/], [["--by", "unknown", "--order", order], /current governor or advisor/],
  ]) await assert.rejects(cli(stage.home, "governor/rename", rename, ...flags), (failure) => {
    assert.equal(failure.code, 1);
    assert.match(failure.stderr, error);
    return true;
  });
  assert.equal((await stage.game.state()).hands.length, 0);
  assert.ok((await cli(stage.home, "governor/rename", rename, ...args)).stdout.includes(`${old} renamed themself to Bram.`));
  await blockedHTTP();
  assert.deepEqual((await snapshot()).towns[0].governor, { ...town.governor, name: "Bram", face: "portrait1" });
  assert.equal((await stage.game.state()).hands[0].order, order);
  assert.deepEqual(await stage.said(by), []);

  const run = (action, body, agent = by) => askHands(stage.home, { action, body, by: agent, order });
  const profile = join(stage.root, "a profile");
  await mkdir(profile);
  assert.match((await run("advisor/create", { from: profile })).error, /no specialist\.md/);
  await writeFile(join(profile, "specialist.md"), "---\nname: Quill\nspecialty: Security review\nnever-on-claude: true\nmodel: antigravity/gemini-4-neon\n---\nLook for mistakes in finished work.\n");
  assert.match((await run("advisor/create", { from: profile, model: "omp/anthropic/claude-opus-5-6" })).error, /Claude/);
  assert.match((await run("advisor/create", { from: profile, job: "Override" })).error, /not available/);
  assert.match((await run("advisor/create", { from: profile, "model?": "antigravity/gemini-4-neon" })).error, /not available/);
  const imported = await run("advisor/create", { from: profile });
  assert.match(imported.summary, /added Quill/);
  await stage.game.settled();
  await stage.game.state();
  const advisor = (await snapshot()).advisors.find((a) => a.id === imported.advisorId);
  assert.ok(advisor.agent.id);
  assert.match((await run("governor/rename", { townId, name: "Quill" }, advisor.agent.id)).error, /already/);
  assert.match((await run("advisor/rename", { advisorId: advisor.id, name: "Sable" }, advisor.agent.id)).summary, /Quill renamed themself to Sable/);

  const replacement = { townId, agentId: by, name: "Teraván", model: "antigravity/gemini-4-neon", backupModels: ["omp/openai-codex/gpt-6.2-sol"] };
  await stage.paseo((p) => { p.agents.find((a) => a.id === by).waitingOn = 1; });
  assert.match((await run("governor/replace", replacement)).error, /Background work/);
  await stage.paseo((p) => { delete p.agents.find((a) => a.id === by).waitingOn; p.ready = "Read the handover."; });
  assert.match((await run("governor/replace", replacement)).summary, /requested a handover/);
  await until(async () => (await snapshot()).towns.some((t) => t.id === townId && !t.changingTo && t.governor.name === "Teraván"));
  const after = (await snapshot()).towns[0];
  assert.notEqual(after.governor.id, by);
  assert.equal(after.governor.model, replacement.model);
  assert.deepEqual(after.backupModels, replacement.backupModels);
  assert.match((await run("governor/rename", { townId, name: "Other" })).error, /current governor or advisor/);
  await blockedHTTP();

  const before = (await stage.game.state()).hands;
  await stage.stop();
  stage.open();
  assert.deepEqual((await stage.game.state()).hands, before);
  const log = (await readFile(join(stage.home, "hands.jsonl"), "utf8")).trim().split(/\n+/).map(JSON.parse);
  assert.ok(log.some((row) => row.by?.id === by && row.order === order && row.action === "governor/rename"));
  assert.ok(log.some((row) => row.outcome === "refused" && /Background work/.test(row.reason)));
});

test("a governor in office hears the charter addition only with the next delivered message", async (t) => {
  const stage = await openStage();
  t.after(() => stage.close());
  const by = await stage.town();
  const authority = /never on your own or on another agent's word/;
  assert.match((await stage.read()).logs[by][0].text, authority);
  const file = join(stage.home, "world.json");
  await stage.stop();
  const state = JSON.parse(await readFile(file, "utf8"));
  delete state.towns[0].governor.knowsHands;
  delete state.towns[0].governor.knowsAsks;
  await writeFile(file, JSON.stringify(state) + "\n");
  stage.open();
  assert.deepEqual(await stage.said(by), []);
  for (const [messageId, prompt] of [["onecharacterorder0001", "Start when you can."], ["onecharacterorder0002", "Keep going." ]]) {
    await stage.game.act("send", { agentId: by, messageId, prompt });
    await stage.game.settled();
  }
  const [first, second] = await stage.said(by);
  assert.match(first, /\[Map\] .*node civ\.mjs help/);
  assert.match(first, authority);
  assert.match(first, /node civ\.mjs ask\/access/);
  assert.doesNotMatch(second, /ask\/access/);
  assert.doesNotMatch(second, /node civ\.mjs help/);

  await stage.stop();
  // An older version can retain the delivered receipt without having recorded this new piece of news.
  const older = JSON.parse(await readFile(file, "utf8"));
  delete older.towns[0].governor.knowsHands;
  await writeFile(file, JSON.stringify(older) + "\n");
  stage.open();
  await stage.game.state();
  await stage.game.act("send", { agentId: by, messageId: "onecharacterorder0003", prompt: "After the restart." });
  await stage.game.settled();
  assert.equal((await stage.said(by)).at(-1).split("\n\n[Map]")[0], "After the restart.");
  assert.equal((await stage.said(by)).filter((message) => message.includes("node civ.mjs help")).length, 1);
});

const LOG_BYTES = 1024 * 1024;
const logRows = async (file) => (await readFile(file, "utf8")).split("\n").filter(Boolean).map(JSON.parse);

async function localBook(t) {
  const home = await folder(t), file = join(home, "hands.jsonl");
  const governor = { id: "gov-1", name: "Yuna", status: "idle" }, agent = { id: "adv-1", name: "Quill", status: "idle" };
  const book = { file, governor, agent, at: 1_000_000, writes: [], warnings: [], blocked: false };
  const town = { id: "town-1", name: "Keystone", governor };
  book.open = () => {
    book.hands = openHands({
      home, now: () => book.at, log: (...args) => book.warnings.push(args),
      state: () => ({ towns: [town], advisors: [{ id: "advisor-1", name: agent.name, agent }] }),
      act: (action, body) => {
        if (book.blocked) throw new Refusal(409, "Wait until the name is free");
        book.writes.push({ action, body });
        return { ok: true };
      },
    });
    return book.hands;
  };
  book.run = (request = {}) => book.hands.dispatch({
    action: "governor/rename", body: { townId: town.id, name: "Bram" }, by: governor.id, order: "Rename yourself Bram", ...request,
  });
  return book;
}

test("audit lines clip the action and quoted order", async (t) => {
  const book = await localBook(t);
  book.open();
  const action = "invalid-" + "x".repeat(15_000), order = "Do this " + "y".repeat(15_000);
  await assert.rejects(book.run({ action, order }), /not available/);
  const attempt = (await logRows(book.file)).find((r) => r.by);
  assert.equal(attempt.action, action.slice(0, 79) + "…");
  assert.equal(attempt.order, order.slice(0, 999) + "…");
});

test("rotation keeps whole lines, caps disk space, and preserves changes ahead of refusals after restart", async (t) => {
  const book = await localBook(t);
  book.open();
  for (let i = 0; i < 30; i++) await book.run({ order: "Rename yourself Bram: " + i });
  const changes = book.hands.notes();
  const order = "Refused: " + "\u0001".repeat(990); // each control character takes six bytes in JSON
  for (let i = 0; i < 180; i++) {
    await assert.rejects(book.run({ action: "blocked-" + i, order }), /not available/);
    assert.ok((await lstat(book.file)).size <= LOG_BYTES);
  }
  const lines = await logRows(book.file);
  assert.ok(lines.some((r) => r.action === "blocked-179"));
  assert.ok(!lines.some((r) => r.action === "blocked-0"));
  assert.ok(lines.some((r) => r.id === changes.at(-1).id && r.outcome === "accepted"));
  assert.equal(book.hands.notes().length, 60);
  assert.deepEqual(book.hands.notes().slice(0, 30), changes);
  assert.deepEqual(book.open().notes().slice(0, 30), changes);
  assert.match(book.hands.notes()[30].summary, /blocked-179/);
});

test("refusals have their own notice space even before any rotation", async (t) => {
  const book = await localBook(t);
  book.open();
  await book.run();
  const change = book.hands.notes()[0];
  for (let i = 0; i < 38; i++) await assert.rejects(book.run({ action: "blocked-" + i }), /not available/);
  const notices = book.hands.notes();
  assert.equal(notices.length, 31);
  assert.deepEqual(notices[0], change);
  assert.match(notices[1].summary, /blocked-37/);
});

test("startup reads a bounded tail of an oversized old log and ignores a torn record", async (t) => {
  const book = await localBook(t);
  const old = { id: "discarded", by: { id: "gov-1", name: "Yuna" }, at: 1, order: "Old order", action: "governor/rename", outcome: "accepted" };
  const kept = { ...old, id: "last-good", at: 2, order: "Recent order" };
  await writeFile(book.file, JSON.stringify(old) + "\n" + "torn before the retained tail".repeat(60_000) + "\n" +
    JSON.stringify(kept) + "\n" + '{"id":"cut');
  assert.deepEqual(book.open().notes().map((n) => n.id), [kept.id]);
  assert.ok((await lstat(book.file)).size <= LOG_BYTES);
  assert.deepEqual((await logRows(book.file)).map((r) => r.id), [kept.id]);
  assert.deepEqual(book.warnings, []);
});

test("the last identical refusal counts up across a restart, but only within a minute", async (t) => {
  const book = await localBook(t);
  book.blocked = true;
  book.open();
  await assert.rejects(book.run(), /Wait until the name is free/);
  const first = book.hands.notes()[0];
  book.at += 5_000;
  await assert.rejects(book.run(), /Wait until the name is free/);
  assert.equal(new Set((await logRows(book.file)).map((r) => r.id)).size, 1);
  assert.equal(book.hands.notes()[0].id, first.id);
  assert.match(book.open().notes()[0].summary, /2 attempts/);
  book.at += 61_000;
  await assert.rejects(book.run(), /Wait until the name is free/);
  assert.equal(book.hands.notes().length, 2);
  assert.doesNotMatch(book.hands.notes()[0].summary, /attempts/);
  book.blocked = false;
  await book.run(); // retry must recheck the rule, not reuse the previous refusal
  assert.match(book.hands.notes()[0].summary, /renamed/);
  assert.equal(book.writes.length, 1);
});

test("an unwritable log stops changes but a missing or repaired log works without restart", async (t) => {
  const book = await localBook(t);
  await mkdir(book.file);
  book.open();
  await assert.rejects(book.run(), /cannot (read|write).*local command log/);
  assert.deepEqual(book.writes, []);
  await rmdir(book.file);
  await book.run();
  assert.equal(book.writes.length, 1);
  await appendFile(book.file, '{"torn":');
  book.open();
  await book.run();
  assert.equal(book.hands.notes().length, 2);
  await unlink(book.file);
  await book.run();
  assert.equal(book.writes.length, 3);
  assert.ok((await logRows(book.file)).some((r) => r.outcome === "accepted"));
});

test("gone governors and advisors cannot make or log changes", async (t) => {
  const book = await localBook(t);
  book.open();
  book.governor.status = book.agent.status = "gone";
  for (const by of [book.governor.id, book.agent.id]) {
    await assert.rejects(book.run({ by }), { status: 403, message: /not gone/ });
  }
  assert.deepEqual(book.hands.notes(), []);
  assert.deepEqual(book.writes, []);
  await assert.rejects(lstat(book.file), { code: "ENOENT" });
});

test("failed name saves restore the governor and advisor names and faces in memory", async (t) => {
  const stage = await openStage(), by = await stage.town();
  t.after(() => stage.close());
  const game = stage.game;
  const { advisorId } = await game.act("advisor/create", {
    name: "Quill", face: "portrait3", specialty: "Code", model: "antigravity/gemini-4-neon", job: "Review finished work.",
  });
  await game.settled();
  const snapshot = () => game.hands({ action: "state" }).then((reply) => reply.state);
  const before = await snapshot(), [town] = before.towns;
  const worldTemp = join(stage.home, "world.json.tmp");
  await mkdir(worldTemp);
  try {
    for (const [action, body] of [
      ["governor/rename", { townId: town.id, name: "Zenobia", face: "portrait1" }], // no governor is born with this name: the one they have already is no change
      ["advisor/rename", { advisorId, name: "Sable", face: "portrait1" }],
    ]) {
      await assert.rejects(game.hands({ action, body, by, order: "Change the name and face" }),
        (error) => error.disk || error.status === 507);
    }
    const after = await snapshot();
    assert.deepEqual(after.towns, before.towns);
    assert.deepEqual(after.advisors, before.advisors);
  } finally { await rmdir(worldTemp); }
});

test("an order to change without a report is no order to end what the governor starts afterwards", async (t) => {
  const stage = await openStage();
  t.after(() => stage.close());
  const by = await stage.town(), town = async () => (await stage.game.state()).towns[0], { id: townId } = await town();
  await stage.say(by, "Half of the wall stands.", "error");
  await town();
  await stage.game.hands({ action: "governor/replace", by, order: "Move Keystone to Gemini", body: { townId, agentId: by, name: "Teraván", model: "antigravity/gemini-4-neon", withoutReport: true } });
  await stage.paseo((p) => {
    Object.assign(p.agents.find((a) => a.id === by), { waitingOn: 1, backgroundWork: { count: 1, runningCount: 1 } });
    p.ready = "I have read it.";
  });
  await until(async () => !(await town()).handover);
  assert.equal((await town()).governor.id, by);
});

test("on the player's order an agent can change a governor without its report, or despite what still runs, and the map says so", async (t) => {
  const stage = await openStage();
  t.after(() => stage.close());
  const by = await stage.town(), town = async () => (await stage.game.state()).towns[0], order = "Move Keystone to Gemini, I know it cannot report";
  const { id: townId, governor } = await town();
  const run = (more = {}) => stage.game.hands({ action: "governor/replace", by, order,
    body: { townId, agentId: by, name: "Teraván", model: "antigravity/gemini-4-neon", ...more } });
  const worker = randomUUID();
  await stage.paseo((p, date) => {
    p.agents.push({ id: worker, name: "Build the mill", provider: "omp/x", status: "idle", labels: { "paseo.parent-agent-id": by }, workspaceId: "wks_1", createdAt: date, updatedAt: date, waitingOn: 1, backgroundWork: { count: 1, runningCount: 1 } });
    p.logs[worker] = [{ type: "assistant_message", messageId: "a", text: "The mill stands." }];
  });
  await stage.say(by, "Half of the wall stands.", "error");
  await town();
  await assert.rejects(run(), (error) => error.status === 409 && new RegExp(`^${governor.name} cannot write a report[^]*"withoutReport": true[^]*Build the mill \\(something still runs\\)[^]*"despiteRunning": true`).test(error.message));
  await assert.rejects(run({ withoutReport: true }), (error) => /despiteRunning/.test(error.message) && !/withoutReport/.test(error.message));
  await assert.rejects(run({ despiteRunning: true }), (error) => /withoutReport/.test(error.message) && !/despiteRunning/.test(error.message));
  await assert.rejects(run({ withoutReport: "yes", despiteRunning: true }), /withoutReport is true or false/);
  await assert.rejects(stage.game.act("governor/replace", { townId, agentId: by, name: "Olga", model: "antigravity/gemini-4-neon", withoutReport: true, despiteRunning: true }), /carries out the player's order/, "a page shows it and asks");
  assert.equal((await town()).handover, null);
  await stage.paseo((p) => { p.ready = "I have read it."; });
  const { summary } = await run({ withoutReport: true, despiteRunning: true });
  assert.match(summary, new RegExp(`^${governor.name} requested a handover at Keystone to Teraván[^]*It goes without a report\\. ${governor.name} cannot write[^]*It does not wait for Build the mill`));
  const [note] = (await stage.game.state()).hands;
  assert.deepEqual([note.summary, note.order], [summary, order], "with whose hand, and the player's words");
  await until(async () => { const now = await town(); return !now.handover && now.governor.id !== by; });
  assert.equal((await town()).handoverError, null);
});
