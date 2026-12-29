// The one rule for where a secret lies: what was seen last at a place counts, and what nobody has seen does not.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openSightings } from "./sightings.mjs";

const VOICES = { name: "A_KEY", scope: "voices" }, SHARED = { name: "A_KEY", scope: "shared" }, PLAIN = { name: "A_KEY", scope: null };
const nobody = { is: null, folders: [] }, here = { is: "here", folders: [] }, absent = { is: "absent", folders: [] };
function setting() {
  let at = 1000;
  const seen = openSightings(() => at);
  return { seen, later: (ms) => (at += ms), look: (...folders) => seen.looked("A_KEY", folders, at), of: (need, id = "r") => seen.of(need, id) };
}

test("a look says it for every folder, until nobody can look", () => {
  const { seen, look, of } = setting();
  assert.deepEqual(of(VOICES), nobody);
  look("shared", null);
  assert.deepEqual([of(VOICES), of(SHARED), of(PLAIN)], [{ is: "elsewhere", folders: ["shared", null] }, here, here]);
  look();
  assert.deepEqual(of(SHARED), absent);
  look("shared");
  seen.blind();
  assert.deepEqual([of(VOICES), of(SHARED)], [nobody, nobody]);
});

test("what an agent did not find counts for that folder alone, and the next look counts more", () => {
  const { seen, later, look, of } = setting();
  look("shared", "voices");
  later(1);
  seen.missed(SHARED);
  assert.deepEqual([of(SHARED), of(VOICES)], [{ is: "elsewhere", folders: ["voices"] }, here]);
  later(1);
  look("shared");
  assert.deepEqual(of(SHARED), here);
  seen.blind();
  seen.missed(SHARED);
  assert.deepEqual([of(SHARED), of(VOICES)], [absent, nobody], "without a look, nothing is known of another folder");
  later(5 * 60_000);
  assert.deepEqual(of(SHARED), nobody);
});

test("what was pasted counts for the requests it was pasted for, for a while, and never again once a look has not found it", () => {
  const { seen, later, look, of } = setting();
  look();
  later(1);
  seen.pasted(VOICES, ["r"]);
  assert.deepEqual([of(VOICES), of(VOICES, "later"), of(SHARED)], [here, nobody, nobody]);
  later(1);
  look();
  assert.deepEqual(of(VOICES), absent);
  seen.blind();
  assert.deepEqual(of(VOICES), nobody);
  seen.pasted(VOICES, ["r"]);
  later(5 * 60_000);
  assert.deepEqual(of(VOICES), nobody);
});

test("an older look that ends last does not undo a newer one, nor what came of one that failed", () => {
  const { seen, later, look, of } = setting(), first = later(1);
  later(1);
  look();
  seen.looked("A_KEY", ["shared"], first);
  assert.deepEqual(of(VOICES), absent);
  const second = later(1);
  later(1);
  look();
  seen.blind();
  seen.looked("A_KEY", ["shared"], second);
  assert.deepEqual([of(VOICES), of(SHARED)], [nobody, nobody]);
  look("shared");
  assert.deepEqual(of(SHARED), here, "the next one counts");
});

test("a look that began before something was pasted, or before an agent found nothing, does not undo that", () => {
  const { seen, later, of } = setting(), began = later(1);
  later(1);
  seen.missed(SHARED);
  seen.looked("A_KEY", ["shared", "voices"], began);
  assert.deepEqual([of(SHARED), of(VOICES)], [{ is: "elsewhere", folders: ["voices"] }, here]);
  seen.pasted(PLAIN, ["r"]);
  seen.looked("A_KEY", ["voices"], began);
  assert.deepEqual([of(PLAIN), of(VOICES), seen.lookOf("A_KEY")], [here, nobody, null], "and it is looked at again");
});
