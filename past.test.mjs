import assert from "node:assert/strict";
import { test } from "node:test";
import { createPast } from "./public/hud/past.js";

const said = (from, to) => Array.from({ length: to - from }, (_, n) => ({ key: "m" + (from + n) }));
const keys = (list) => list.map((m) => Number(m.key.slice(1)));
const range = (from, to) => keys(said(from, to));
/** Everything up to `end`, from which pages of ten are given. */
const pages = (talk) => async (before) => {
  const at = before.startsWith("@") ? Number(before.slice(1)) : talk.findIndex((m) => m.key === before), from = Math.max(0, at - 10);
  return { messages: talk.slice(from, at), before: from ? "@" + from : null, ...(!from && { whole: true }) };
};

test("what drops out of the last messages goes on in the past, also while a page is on its way", async () => {
  const talk = said(0, 100);
  let go;
  const past = createPast(async (before) => { await new Promise((then) => { go = then; }); return pages(talk)(before); });
  let live = said(60, 80);
  assert.equal(past.meet(live, said(62, 82)), true, "nothing to keep while the player has not gone back");
  live = said(62, 82);
  assert.deepEqual(past.messages, []);
  const coming = past.more(live);
  assert.equal(await past.more(live), false, "one at a time");
  assert.equal(past.meet(live, said(70, 90)), true);
  live = said(70, 90);
  go();
  assert.equal(await coming, true);
  assert.deepEqual(keys([...past.messages, ...live]), range(52, 90));
  past.meet(live, said(75, 95));
  assert.deepEqual(keys(past.messages), range(52, 75));
});

test("to the beginning, and then no further", async () => {
  const past = createPast(pages(said(0, 45))), live = said(25, 45);
  assert.deepEqual([past.end, await past.more(live), past.end, await past.more(live), await past.more(live)], [null, true, null, true, true]);
  assert.deepEqual([past.end, await past.more(live), keys(past.messages)], ["begins", false, range(0, 25)]);
});

test("too much was said meanwhile: the player keeps what they read, until they leave it", async () => {
  const past = createPast(pages(said(0, 45))), live = said(25, 45);
  await past.more(live);
  assert.equal(past.meet(live, said(300, 320)), false);
  assert.deepEqual(keys(past.messages), range(15, 25));
  past.leave();
  assert.deepEqual([past.messages, past.end, past.meet(live, said(300, 320))], [[], null, true]);
});

test("a page that comes after the player has left is not put in", async () => {
  let go;
  const past = createPast(() => new Promise((then) => { go = () => then({ messages: said(0, 10), before: null, whole: true }); })), coming = past.more(said(10, 20));
  past.leave();
  go();
  assert.deepEqual([await coming, past.messages, past.end], [false, [], null]);
});

test("a place that Paseo no longer knows is found again by its message, and a line that breaks loses nothing", async () => {
  const talk = said(0, 60), asked = [];
  let mode = "ok";
  const past = createPast(async (before) => {
    asked.push(before);
    if (mode === "down") throw Error("No answer");
    if (mode === "moved" && before.startsWith("@")) throw Object.assign(Error("anew"), { status: 409 });
    return pages(talk)(before);
  });
  const live = said(40, 60);
  await past.more(live);
  mode = "down";
  assert.equal(await past.more(live), false);
  assert.equal(past.trouble, "No answer");
  past.meet(live, said(45, 65));
  mode = "moved";
  assert.equal(await past.more(said(45, 65)), true);
  assert.deepEqual([past.trouble, keys(past.messages), asked.at(-1)], [null, range(20, 45), "m30"]);
});
