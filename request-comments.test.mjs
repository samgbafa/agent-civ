import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { KINDS } from "./approval-links.mjs";
import { openDesk } from "./decisions.mjs";
import { openDrafts } from "./drafts.mjs";
import { withFiles } from "./public/files.js";
import { inlinePaseo, openStage, until } from "./testing.mjs";

inlinePaseo();
const owner = "0x7e5f455209" + "1a69125d5dfcb7b8c2659029395bdf";

async function town(t) {
  const stage = await openStage({ requests: { owner: () => owner, fetch: async () => Response.json({}) } });
  t.after(() => stage.close());
  const by = await stage.town();
  return {
    stage, by, file: join(stage.home + ".approvals", "requests.json"),
    ask: async (kind) => (await stage.game.hands({ action: "ask/" + kind, agent: by, why: "To test our example release", body: KINDS[kind].example })).id,
    card: async (id) => (await stage.game.state()).approvals.find((r) => r.id === id),
    say: (id, text) => stage.game.act("decision/comment", { id, text, request: true }),
  };
}

test("only a player turn with recorded delivery can supply a reply", () => {
  const known = { id: "request" }, mark = "comment000000000001";
  const desk = openDesk({ all: [], approvalCards: () => [known], now: () => 1 });
  desk.comment(known.id, { messageId: mark, text: "Which notebook?", at: 1 });
  desk.arrived(mark, known.id, "recipient");
  const read = (who, source, reply) => desk.read(who, {}, [
    { role: "user", turn: 1, key: "input", mark, text: "Which notebook?", ...source },
    { role: "assistant", turn: 1, key: reply, text: reply },
  ], { from: 0, at: 2 });
  for (const [who, source] of [["neighbor", {}], ["recipient", { from: "neighbor" }], ["recipient", { byMap: true }], ["recipient", { telegram: true }]]) {
    read(who, source, "Not a reply on this card.");
    assert.equal(known.talk[0].reply, undefined);
  }
  read("recipient", {}, "The blue notebook.");
  assert.equal(known.talk[0].reply.text, "The blue notebook.");
});

async function fourCards(t) {
  const { stage, by, ask } = await town(t), request = await ask("access");
  await stage.say(by, "**Report: The trial**\n\n**Why we did this**\nTo check the results.\n\n**What we found**\nThe test went well.\n\n**Your decisions**\n- **Run another trial?** Once more.\n  - Now (suggested)\n  - Later");
  const { towns: [where], decisions: [decision], reports: [report] } = await stage.game.state();
  const dir = join(stage.root, "pictures", where.id, "research"), from = join(dir, "trial.md");
  await mkdir(dir, { recursive: true });
  await writeFile(from, "---\ntitle: Trial notes\n---\nThe test went well.");
  const { researchId } = await stage.game.hands({ action: "research/add", body: { from }, by });
  const cards = [request, decision.id, report.id, researchId], snapshot = async () => {
    const s = await stage.game.state();
    return [...s.approvals, ...s.decisions, ...s.reports, ...s.research];
  };
  return { stage, by, cards, snapshot, comment: (id, messageId, request) => stage.game.act("decision/comment", { id, messageId, request, text: "Could you say more?" }) };
}

test("all four comment paths preserve one comment on a repeat and reject IDs already used for another card or chat", async (t) => {
  const { stage, by, cards, snapshot, comment } = await fourCards(t), chat = "chat0000000000000001", marks = cards.map((_, n) => "comment000000000000" + n);
  await stage.game.act("send", { messageId: chat, agentId: by, prompt: "Please stay on the test." });
  await stage.game.settled();
  for (const id of cards) await assert.rejects(comment(id, chat), { status: 409 });
  for (const [n, id] of cards.entries()) {
    await comment(id, marks[n]);
    await comment(id, marks[n]);
    await assert.rejects(comment(cards[(n + 1) % cards.length], marks[n]), { status: 409 });
  }
  await stage.game.settled();
  await stage.stop();
  stage.open();
  for (const [n, id] of cards.entries()) {
    assert.equal((await comment(id, marks[n])).state, "delivered");
    await assert.rejects(comment(cards[(n + 1) % cards.length], marks[n]), { status: 409 });
  }
  const state = await snapshot();
  for (const [n, id] of cards.entries()) assert.deepEqual(state.find((d) => d.id === id).talk.map((m) => m.id), [marks[n]]);
  assert.equal((await stage.said(by)).filter((m) => m.includes("Could you say more?")).length, cards.length);
});

test("a request comment flag requires a request card, not a report or research", async (t) => {
  const { cards: [, , report, research], snapshot, comment, stage, by } = await fourCards(t);
  for (const id of [report, research]) await assert.rejects(comment(id, undefined, true), { status: 404 });
  assert.ok((await snapshot()).filter((d) => [report, research].includes(d.id)).every((d) => !d.talk.length));
  assert.deepEqual(await stage.said(by), []);
});

test("yes on a request is only a comment; two requests of one governor keep separate replies after a restart", async (t) => {
  const { stage, by, file, ask, card, say } = await town(t), first = await ask("access"), second = await ask("secret");
  assert.ok(JSON.parse(await readFile(file, "utf8")).every((r) => !("talk" in r)), "saved requests from before comments have no talk field");
  await stage.stop();
  stage.open();
  assert.deepEqual((await card(first)).talk, []);
  const askOn = async (id, text, reply) => {
    await say(id, text);
    await until(async () => (await stage.said(by)).some((m) => m.includes(text)));
    const sent = (await stage.said(by)).find((m) => m.includes(text));
    assert.match(sent, new RegExp(`request for .+ \\(${id}\\).*no answer and no approval.*still open`));
    await stage.stop();
    stage.open();
    await stage.say(by, reply);
    await until(async () => (await card(id)).talk.some((it) => it.text === reply));
    assert.equal((await card(id)).state, "waiting");
  };
  await askOn(first, "Yes, go ahead", "Only the sample notes, for one day.");
  await askOn(second, "Where do I find this key?", "In the developer settings.");
  const before = (await card(second)).talk[1].id;
  await stage.paseo((p, date) => {
    p.logs[by].forEach((m, n) => { if (m.messageId) m.messageId = `renamed-${n}`; });
    p.agents.find((a) => a.id === by).updatedAt = date;
  });
  await until(async () => {
    const reply = (await card(second)).talk[1];
    return reply?.id !== before && reply?.text === "In the developer settings.";
  });
  await stage.stop();
  stage.open();
  for (const [id, words] of [[first, ["Yes, go ahead", "Only the sample notes, for one day."]], [second, ["Where do I find this key?", "In the developer settings."]]]) {
    const r = await card(id);
    assert.deepEqual(r.talk.map((m) => m.text), words);
    assert.equal(r.state, "waiting");
    const state = await stage.game.state();
    assert.equal(state.towns[0].governor.news, 0, "the reply does not also call for the player");
    assert.ok(!state.attention.some((it) => it.key === r.talk[1].id));
  }
});

test("a queued comment follows the successor and names the status at delivery; withdrawal keeps the talk until the card is deleted", async (t) => {
  const { stage, by, file, ask, card, say } = await town(t), id = await ask("npm"), words = "Why this account?";
  await stage.paseo((p) => { p.offline = true; });
  await say(id, words);
  await stage.game.hands({ action: "ask/withdraw", agent: by, body: { id } });
  await stage.stop();
  const path = join(stage.home, "world.json"), world = JSON.parse(await readFile(path, "utf8")), [changed] = world.towns;
  const next = "5b0c7a52-6f0e-4c0f-9d35-2f0f5c1f7a11";
  changed.formerGovernors = [{ ...changed.governor }];
  changed.governor = { ...changed.governor, id: next, name: "Nadia" };
  await writeFile(path, JSON.stringify(world) + "\n");
  await stage.paseo((p) => {
    delete p.offline;
    p.agents.push({ ...p.agents.find((a) => a.id === by), id: next });
    p.logs[next] = [];
  });
  stage.open();
  assert.equal((await card(id)).agent.now, next);
  await until(async () => (await stage.said(next)).some((m) => m.includes(words)));
  assert.ok(!(await stage.said(by)).some((m) => m.includes(words)));
  assert.match((await stage.said(next)).find((m) => m.includes(words)), /request is ended \(withdrawn\)/);
  await stage.say(next, "We no longer need to publish the example.");
  await until(async () => (await card(id)).talk.length === 2);
  assert.equal((await card(id)).state, "withdrawn");
  stage.clock += 31 * 86400000;
  await stage.game.hands({ action: "ask/courier", agent: next, why: "For the next example", body: {} });
  assert.equal(await card(id), undefined);
  assert.ok(!(await readFile(file, "utf8")).includes(words));
});

test("a comment that fails after the request settles still calls for the player", async (t) => {
  const { stage, by, ask, card } = await town(t), id = await ask("access"), messageId = "latecomment000000001";
  await stage.paseo((p) => { p.offline = true; });
  await stage.game.act("decision/comment", { id, messageId, text: "Which notebook?" });
  await stage.game.hands({ action: "ask/withdraw", agent: by, body: { id } });
  await stage.stop();
  const file = join(stage.home, "messages.json"), saved = JSON.parse(await readFile(file, "utf8"));
  Object.assign(saved.messages.find((m) => m.id === messageId), { state: "refused", reason: "Its agent was archived in Paseo" });
  await writeFile(file, JSON.stringify(saved));
  stage.open();
  assert.equal((await card(id)).talk[0].state, "refused");
  assert.ok((await stage.game.state()).attention.some((a) => a.messageId === messageId));
});

test("a credential-shaped comment and draft are refused without writing or echoing the value", async (t) => {
  const { stage, by, ask, card, say } = await town(t), id = await ask("secret");
  const values = ["ghp_" + "0123456789".repeat(4), "Tr0ub4dor&3", "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b"];
  const problem = { status: 400, message: "This looks like a secret, so it was not saved or sent. If it isn't one, add a few words or describe it instead." };
  const drafts = openDrafts({ dir: join(stage.root, "drafts") });
  const putDraft = (text) => drafts.sync(owner, { since: 0, changes: [{ id: "comment:approval:" + id, base: 0, op: "example1", after: [], value: { text } }] });
  for (const value of values) for (const text of [value, `Here:\n${value}`]) {
    await assert.rejects(say(id, text), problem);
    assert.throws(() => putDraft(text), problem);
  }
  const attached = withFiles("Please read the report.", [{ path: `/tmp/${"1".repeat(20)}/e42-9f27e01f-f09b-4a17-ab31-d4b6ce72cd73.pdf`, type: "application/pdf", size: 13 }]);
  putDraft(attached);
  assert.equal(drafts.sync(owner, { since: 0, changes: [] }).drafts[0].value.text, attached);
  assert.deepEqual((await card(id)).talk, []);
  assert.ok(!(await stage.said(by)).some((m) => values.some((value) => m.includes(value))));
  assert.ok(!stage.logged.some((m) => values.some((value) => m.includes(value))));
  for (const file of await readdir(stage.root, { recursive: true, withFileTypes: true })) if (file.isFile()) {
    const bytes = await readFile(join(file.parentPath, file.name));
    assert.ok(!values.some((value) => bytes.includes(value)), file.name);
  }
});
