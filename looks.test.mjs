// reads: public/looks/
// The page with the looks: that every mix stays readable, that the summary says what was marked, and that it goes out once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCENTS, LOOKS, MAPS, colorsOf, contrast, lookOf, on, settingsOf } from "./public/looks/palettes.js";
import { opened } from "./public/looks/marks.js";
import { isEmpty, saidBefore, summary } from "./public/looks/words.js";
import { createSending, findTown } from "./public/looks/sending.js";

test("every mix of colours can be read", () => {
  const bad = new Set();
  for (const { id: colors } of LOOKS) for (const mode of ["light", "dark"]) for (const accent of Object.keys(ACCENTS)) {
    const c = colorsOf({ colors, mode, accent }), check = (what, ink, ground, least = 4.5) => {
      const got = contrast(ink, ground);
      if (got < least) bad.add(`${colors} ${mode} ${accent}: ${what} ${got.toFixed(2)}`);
    };
    for (const ground of ["bg", "surface", "raised", "sunk", "them"]) {
      check("ink on " + ground, c.ink, c[ground], 7);
      check("soft on " + ground, c.soft, c[ground]);
      check("the accent as letters on " + ground, c.accentInk, c[ground]);
      check("red as letters on " + ground, c.alertInk, c[ground]);
    }
    check("a button", c.onAccent, c.accent);
    check("a count", c.onAlert, c.alert);
    check("the player's bubble", c.onMe, c.me);
    for (const t of c.towns) check("on the colour of a town, " + t, on(t), t);
    for (const t of c.tints) {
      check("ink on the ground of a town", c.ink, t, 7);
      check("soft on the ground of a town", c.soft, t);
    }
  }
  assert.deepEqual([...bad], []);
});

test("the summary says what was chosen and marked in plain words, and where the builder finds it", () => {
  const marks = { painted: { yes: ["type", "all"], no: [], words: " The faces stand out " }, mosaic: { yes: [], no: ["colors", "start"], words: "" }, mist: { yes: [], no: [], words: " " } };
  const text = summary({ marks, chosen: { id: "painted", changes: { mode: "dark", map: "mist" } } }, "Take your time.");
  assert.match(text, /round two/);
  assert.match(text, /I choose Painted in dark, with the map drawn as Mist\./);
  assert.match(text, /What I like:\n- Painted: all of it and the lettering\n\nWhat I don't like:\n- Mosaic: the start page and the colours\n\nIn my words:\n- Painted: The faces stand out\n\nTake your time\./);
  assert.match(text, /look painted, colours painted, dark, accent own, corners rounder, spacing normal, lettering phone, map mist/);
  assert.doesNotMatch(text, /- Mist/);
  assert.equal(settingsOf(lookOf("today")).mode, "dark", "a look keeps its own start");
  for (const look of LOOKS) assert.ok(MAPS[look.start.map], look.name + " has a map that can be chosen");
});

test("what was marked in the first round stays, and is not sent again", () => {
  const old = { v: 1, look: "toybox", other: "pebble", screen: "map", more: "Hurry", sent: { id: "m1", text: "old", state: "waiting" },
    marks: { today: { yes: ["map"], no: [], words: "" }, pebble: { yes: ["shapes", "talk", "map"], no: [], words: "Lovely" }, toybox: { yes: [], no: ["all"], words: "Too loud" } },
    changes: { toybox: { mode: "dark" }, pebble: { map: "board", colors: "toybox", mode: "dark" } }, chosen: { id: "toybox", changes: {} } };
  const now = opened(old);
  assert.equal(lookOf(now.look).round, 2);
  assert.ok(isEmpty(now));
  assert.equal(now.sent, null);
  assert.doesNotMatch(summary(now, now.more), /Lovely|Toybox|Hurry|What I/);
  assert.equal(saidBefore(now.first, "pebble"), "In the first round you liked the conversation, the map and the shapes.");
  assert.equal(saidBefore(now.first, "painted"), "");
  assert.deepEqual(now.changes, { pebble: { mode: "dark" } }, "what is gone is not looked for");
  assert.deepEqual(now.first.marks, old.marks);
  assert.deepEqual(opened(JSON.parse(JSON.stringify(now))), now, "and it opens again as it was");
  for (const odd of [null, 7, "x", {}, { v: 9 }, { v: 1 }, { v: 2, look: "gone", chosen: { id: "gone" } }]) assert.ok(isEmpty(opened(odd)));
});

function shelf(entries = {}) {
  const area = Object.create({ getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }, setItem(k, v) { this[k] = String(v); }, removeItem(k) { delete this[k]; } });
  return Object.assign(area, entries);
}
const found = { state: { decisions: [], messages: [] }, town: { id: "town-copper", governor: { id: "agent-1", name: "Elowen" } } };

test("look suggestions can go only to the configured town's current governor", async () => {
  const { town } = found, neighbor = { id: "town-tallow", governor: { id: "agent-2", name: "Nessa" } };
  const lookup = (looksTown, towns = [neighbor, town]) => findTown(async () => Response.json({ towns, looksTown }));
  assert.deepEqual((await lookup(town.id)).town, town);
  assert.deepEqual((await lookup(neighbor.id)).town, neighbor);
  assert.equal(await lookup(undefined), null);
  assert.equal(await lookup("town-absent"), null);
  assert.equal(await lookup(town.id, [{ ...town, governor: null }]), null);
});

test("the choices go out once through the app's outbox, and its other messages are left alone", async () => {
  const theirs = JSON.stringify({ id: "theirs", path: "send", to: "agent-2", at: 1, state: "waiting", body: { agentId: "agent-2", prompt: "Mine is older" } }), area = shelf({ "message:theirs": theirs });
  const sent = [], states = [];
  let there = false;
  const sending = createSending({ area, changed: (state) => states.push(state), send: async (path, body) => {
    sent.push({ path, ...body });
    if (!there) throw new TypeError("no line");
    return { ok: true };
  } });
  const id = sending.write("I choose Pebble.", found);
  const kept = JSON.parse(area["message:" + id]);
  assert.deepEqual([kept.path, kept.to, kept.town, kept.body.prompt], ["send", "agent-1", found.town.id, "I choose Pebble."], "kept where the app looks for it, before anything is sent");
  await new Promise(setImmediate);
  assert.equal(states.at(-1), "waiting");
  there = true;
  await sending.pump();
  assert.deepEqual(sent.map((m) => [m.path, m.agentId, m.messageId]), [["send", "agent-1", id], ["send", "agent-1", id]], "the same ID again, so it cannot arrive twice");
  assert.equal(states.at(-1), "arrived");
  assert.deepEqual(Object.keys(area), ["message:theirs"]);
  assert.equal(area["message:theirs"], theirs);
});

test("a new version stands in for one that was not taken", async () => {
  const area = shelf();
  let answer = () => { throw Object.assign(Error("That governor has left"), { status: 409 }); };
  const states = [], sending = createSending({ area, changed: (state) => states.push(state), send: async () => answer() });
  const first = sending.write("One", found);
  await sending.pump();
  await new Promise(setImmediate);
  assert.equal(states.at(-1), "refused");
  assert.deepEqual(Object.keys(area), ["message:" + first]);
  answer = () => ({ ok: true });
  sending.write("Two", found);
  await sending.pump();
  await new Promise(setImmediate);
  assert.equal(states.at(-1), "arrived");
  assert.deepEqual(Object.keys(area), [], "nothing is left for the app to ask about");
});
