// reads: public/
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { createHandler } from "./app.mjs";
import { older, writtenAt } from "./paseo-history.mjs";
import { longTalk, standInDaemon } from "./testing-daemon.mjs";
import { openStage } from "./testing.mjs";

const id = "0a1b2c3d-0000-4000-8000-000000000001", none = () => false;
function open(t, talk, options) {
  const talks = { [id]: talk }, daemon = standInDaemon(talks, options);
  t.after(daemon.stop);
  return { ...daemon, talks };
}
const wordsOf = ({ entries }) => entries.filter((e) => /_message$/.test(e.item.type)).map((e) => e.item.messageId);
/** Everything from before a message to the beginning, page by page. */
async function back(before, look = () => {}) {
  const pages = [];
  for (let at = before; at; at = pages.at(-1).before) {
    pages.push(await older(id, at, none));
    await look(pages);
    assert.ok(pages.length < 200);
  }
  return pages;
}

test("page by page to the first word: nothing twice, nothing left out, also across places where the agent forgot", async (t) => {
  const talk = longTalk(1500), words = wordsOf(talk), f = open(t, talk);
  const pages = await back(words.at(-60)), said = pages.toReversed().flatMap((p) => p.messages);
  assert.deepEqual(said.map((m) => m.key), words.slice(0, -60));
  assert.ok(pages.every((p) => p.messages.length <= 40));
  assert.deepEqual([pages.at(-1).before, pages.at(-1).whole], [null, true]);
  assert.ok(said.every((m, n) => m.at > (said[n - 1]?.at ?? 0)), "and when each was said");
  assert.deepEqual(f.hello[0].sessionPermissions, ["workspace.read"]);
});

test("what comes in meanwhile moves nothing", async (t) => {
  const talk = longTalk(300), words = wordsOf(talk);
  open(t, talk);
  const pages = await back(words.at(-60), () => {
    for (let n = 0; n < 250; n++) talk.entries.push({ item: { type: "assistant_message", messageId: "new-" + talk.entries.length, text: "More" }, seqStart: talk.entries.length + 1, timestamp: "2026-02-01T00:00:00Z" });
  });
  assert.deepEqual(pages.toReversed().flatMap((p) => p.messages).map((m) => m.key), words.slice(0, -60));
});

test("a page holds only so much text, but always at least one message", async (t) => {
  const talk = { epoch: "e1", entries: Array.from({ length: 30 }, (_, n) => ({ item: { type: "assistant_message", messageId: "m" + n, text: "x".repeat(50_000) }, seqStart: n + 1, timestamp: "2026-01-01T00:00:00Z" })) };
  open(t, talk);
  const pages = await back("m29");
  assert.deepEqual(pages.toReversed().flatMap((p) => p.messages).map((m) => m.key), wordsOf(talk).slice(0, -1));
  assert.ok(pages.every((p) => p.messages.length > 0 && JSON.stringify(p).length < 80_000));
  assert.ok((await older(id, "m29", none, { letters: 10 })).messages.length === 1);
});

test("Paseo refuses what is too large for one message, so smaller pieces are asked for", async (t) => {
  const talk = longTalk(200), words = wordsOf(talk);
  open(t, talk, { most: 30 });
  assert.deepEqual((await back(words.at(-1))).toReversed().flatMap((p) => p.messages).map((m) => m.key), words.slice(0, -1));
});

test("the time of a call is found further back, in small pieces too, and nobody looks further than needed", async (t) => {
  const start = Date.UTC(2026, 0, 1), at = (n) => start + n * 1000;
  const talk = { epoch: "e1", entries: Array.from({ length: 1500 }, (_, n) => ({ item: { type: "tool_call", callId: "c" + n }, seqStart: n + 1, timestamp: new Date(at(n)).toISOString() })) };
  const f = open(t, talk, { most: 60 }), look = (callId, since, most = 1000) => { f.asked.length = 0; return writtenAt(id, callId, { since, most }); };
  assert.equal(await look("c1499", start), at(1499));
  assert.equal(await look("c900", start), at(900));
  assert.equal(await look("c100", start), null, "more than 1000 entries back");
  const early = await look("c900", at(1480));
  assert.ok(early < at(1480) && early >= at(900) && f.asked.length === 2, "one that was too large, and one that is old enough");
  assert.equal(await look("nobody", start, 5000), null);
});

test("it says when the beginning is not there, and when a place is gone", async (t) => {
  const talk = longTalk(200), words = wordsOf(talk), f = open(t, talk);
  talk.entries.splice(0, talk.entries.findIndex((e) => e.item.messageId === "say-101"));
  assert.equal((await back(words.at(-1))).at(-1).whole, false);
  const { before } = await older(id, words.at(-1), none);
  await assert.rejects(older(id, "nobody", none), { status: 409 });
  f.talks[id] = { ...talk, epoch: "e2" }; // rewound, or read anew
  await assert.rejects(older(id, before, none), { status: 409 });
  assert.equal((await older(id, words.at(-1), none)).messages.length, 40, "from a message that is still there it goes on");
});

test("the page gets the list as always, hears that there is more, and going back changes nothing about what was read", async (t) => {
  const stage = await openStage();
  stage.open();
  const governor = await stage.town(), talk = longTalk(300), words = wordsOf(talk);
  const daemon = standInDaemon({ [governor]: talk });
  let handle;
  const server = http.createServer((...both) => handle(...both));
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  handle = createHandler({ game: stage.game, port: server.address().port });
  t.after(async () => { server.closeAllConnections(); server.close(); daemon.stop(); await stage.close(); });
  const get = (more = "") => fetch(`http://127.0.0.1:${server.address().port}/api/activity?id=${governor}${more}`);
  const short = await get();
  assert.deepEqual([Array.isArray(await short.json()), short.headers.get("x-civ-older")], [true, "0"]);
  await stage.paseo((p) => { p.logs[governor] = talk.entries.slice(-250).map((e) => e.item); });
  const list = await get(), last = await list.json(), tag = list.headers.get("etag");
  assert.deepEqual([Array.isArray(last), list.headers.get("x-civ-older"), last.at(-1).key], [true, "1", words.at(-1)]);
  const again = await fetch(list.url, { headers: { "If-None-Match": tag } });
  assert.deepEqual([again.status, again.headers.get("x-civ-older")], [304, "1"]);
  const standing = async () => { const { read, unread } = (await stage.game.state()).towns.find((it) => it.governor.id === governor).governor; return [read, unread]; };
  const was = await standing(), page = await (await get("&before=" + encodeURIComponent(last[0].key))).json();
  assert.deepEqual(page.messages.map((m) => m.key), words.slice(0, words.indexOf(last[0].key)).slice(-40));
  assert.ok(page.messages.every((m) => m.at) && page.before && !("whole" in page));
  assert.deepEqual(await standing(), was);
  assert.equal((await get("&before=nobody")).status, 409);
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/activity?id=0a1b2c3d-0000-4000-8000-00000000000f&before=x`)).status >= 400, true, "only agents of this world");
});
