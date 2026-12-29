// Feedback that a check held back because it looks like an attack on agents: what waits for the player's choice, and their choices
// on their way. The texts themselves are never in here, see held-page.js.
import { game, onRender, render } from "./game.js";
import { drafts, shared } from "./drafts.js";
import { REST_MS } from "./decisions.js";
import { CHECK_FAILED, CHOICES, TEXT_CHANGED, boxOf } from "./held-rules.js";
import { askHeld, outbox } from "./link.js";
import { isHeld } from "./outbox.js";
import { toast } from "./ui.js";

const LOOK_MS = 60_000; // how often to ask while somebody looks at the page
const BUSY_MS = 5000; // the same while the check is at work itself
const BOX = "held:";
let list = null; // the last answer: { state, items, odd, to }
let asked = -Infinity, asking = null;
const settled = new Map(); // which holds the check has settled, and when it said so. A list asked for before that still has them
const notes = new Map(); // ID -> why a choice about it did not count

/** One hold. The same feedback can be held back again later, and that is another one. */
export const holdOf = ({ id, hold }) => id + " " + hold;
const choices = () => outbox.all().filter(isHeld);
const choiceOn = (it) => choices().find((m) => holdOf(m.body) === holdOf(it));
const isUndoable = (m) => m.state === "waiting" && !m.tried && m.until > Date.now();

/** Asks what waits. now: also when it was asked for a moment ago. */
export async function look(now = false) {
  if (!game.state?.held) return void (list = null);
  if (asking) {
    await asking.done;
    if (!now) return;
    if (asking) return asking.done; // another refresh followed the same answer
  }
  const at = asked = Date.now(), call = asking = {};
  call.done = askHeld("list").then((got) => {
    if (got.state === "busy") return void (asked = at - LOOK_MS + BUSY_MS); // what was known still holds
    if (got.state === "ok") {
      // A show that finished while this list was on its way knows more about the old hold.
      if (call.corrected) got.items = got.items.map((it) => call.corrected.get(holdOf(it)) ?? it);
      for (const [hold, when] of settled) if (when < at) settled.delete(hold);
    }
    list = got;
  }, () => {}).finally(() => { // nobody answered: what was known stays, and the page says that the line is down
    asking = null;
    render();
  });
  await call.done;
}
onRender(() => {
  if (!game.state.held) list = null;
  else if (!document.hidden && Date.now() - asked > LOOK_MS) void look();
  // The server refused these, so their words come back into their box, and the player chooses again.
  for (const m of choices()) if (m.state !== "waiting" && m.reason !== CHECK_FAILED) {
    notes.set(m.body.id, m.reason);
    void outbox.drop(m.id, boxOf(m.body.id));
    // Where it is all there is to show, its page says so by itself.
    if (m.reason === TEXT_CHANGED && document.dispatchEvent(new CustomEvent("held-changed", { cancelable: true }))) toast("A held-back text has changed since you read it. Your choice doesn’t count for the new one, so it comes up again.");
    void look(true);
  }
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) asked = -Infinity; });
document.addEventListener("civ:connected", () => { asked = -Infinity; });
document.addEventListener("held-answered", ({ detail: { m, answer } }) => {
  settled.set(holdOf(m.body), Date.now());
  notes.delete(m.body.id);
  if (answer.outcome === "decided") toast(`That one was decided already, so your choice changed nothing.${m.body.text ? ` ${m.name} gets your words all the same.` : ""}`);
  void look(true);
});

/** Those that wait for a choice, oldest first. */
export const open = () => (list?.items ?? []).filter((it) => !settled.has(holdOf(it)) && !choiceOn(it));
/** Choices that the check could not take. They are kept, and the player says when to try again. */
export const failed = () => choices().filter((m) => m.state !== "waiting" && m.reason === CHECK_FAILED);
/** Choices that have been on their way for longer than they should. */
export const slow = () => choices().filter((m) => m.state === "waiting" && !isUndoable(m) && m.trouble);
/** What was written about one that does not wait any more: [{ box, text }]. */
export const leftover = () => {
  if (list?.state !== "ok") return [];
  const known = new Set([...list.items, ...choices().map((m) => m.body)].map(({ id }) => boxOf(id)));
  return shared.ids().filter((box) => box.startsWith(BOX) && !known.has(box)).map((box) => ({ box, text: drafts.get(box).text })).filter(({ text }) => text.trim());
};
export const listener = () => list?.to ?? null;
export const isBroken = () => list?.state === "failed";
/** Entries that are not as the check and the map agreed on. They count, but nobody can open them here. */
export const odd = () => list?.odd ?? 0;
export const isKnown = () => list !== null;
export const noteOn = (id) => notes.get(id);
export const heldCount = () => open().length + failed().length + odd();
/** What stands beside "Held back": { n, says }, or null when there is nothing to go there for. n: null when nobody knows how many. */
export function heldSign() {
  if (!list || list.state === "none") return null;
  const n = isBroken() ? null : heldCount();
  if (n === null) return { n, says: "It cannot be read just now" };
  return n > 0 ? { n, says: n === 1 ? "1 held back" : n + " held back" } : leftover().length ? { n, says: "Words of yours were not sent" } : null;
}

const NOTHING = { text: "", voices: undefined };
/** The check shows another hold than the one it had listed: that one is over, and this one waits. Returns it as it stands in the list now. */
export function correct(it, { id, hold, kind, heldAt }) {
  const real = { id, hold, kind, heldAt }, old = holdOf(it);
  if (asking) (asking.corrected ??= new Map()).set(old, real);
  if (list?.items) list.items = list.items.map((other) => (holdOf(other) === old ? real : other));
  return real;
}
/** Lets one through or drops it: this hold, and exactly the text with this sum, both as they came with the text on the screen. It rests as long as an answer does, and only then the check hears of it. */
export function choose(it, sha256, decision) {
  if (choiceOn(it)) return; // a second tap before the page has gone on
  const draft = drafts.get(boxOf(it.id)), to = listener(), text = to ? draft.text.trim() : "", voices = (text && draft.voices) || [];
  outbox.write("held/decide", { id: it.id, hold: it.hold, heldAt: it.heldAt, decision, sha256, ...(text && { text }), ...(voices.length && { voices }) },
    { to: to?.id ?? "", name: to?.name ?? "The check", town: to?.town ?? null, answers: null }, [], REST_MS);
  if (text) Object.assign(draft, NOTHING);
  notes.delete(it.id);
}
/** The choice that was made last and can still be undone, for the bar at the bottom: { key, at, text, until, undo }, or null. */
export function restingChoice() {
  const m = choices().findLast(isUndoable);
  return m ? { key: m.id, at: m.at, text: CHOICES[m.body.decision], until: m.until, undo: () => takeBack(m) } : null;
}
/** Takes a choice back that has not gone out, or that the check could not take. The page goes back to it. */
export async function takeBack(m) {
  await outbox.drop(m.id, boxOf(m.body.id));
  document.dispatchEvent(new CustomEvent("held-back-again", { detail: { hold: holdOf(m.body) } }));
}
export const tryAgain = (m) => outbox.again(m.id);
