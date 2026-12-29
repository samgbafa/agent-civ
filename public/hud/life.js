// The life of a card and of everything the player writes, from the moment it is asked or written until it is history. This is the
// one place that says what state something is in, where it belongs and what the player can do with it. The server asks here and
// sends the answer along (`life`), the page asks here for what only this device knows, and nobody works it out again.
// life.test.mjs plays through the real code of both sides and checks the rules that docs/life.md names.
import { CHANGED } from "./standing.js";

/**
 * Every phase there is, and whose turn it is then:
 *   you     it waits for the player. Exactly these are counted, stand in the list, are named in a conversation and are called for
 *   undo    it was done a moment ago. It keeps its place and is not counted
 *   later  it is still open, but doesn't count or stand in History
 *   going   it is on its way by itself, and stands in History
 *   over    nothing will happen any more unless the player wants it. It stands in History
 */
export const PHASES = {
  open: "you",       // asked, and not answered
  later: "later",    // set aside until a time, neither waiting nor in History
  resting: "undo",   // written here a moment ago. Nothing has left yet
  returning: "undo", // the player took it back, and the server has not confirmed that
  leaving: "going",  // written here, and the server has not confirmed it
  held: "you",       // the same, but something keeps it here: the line, its files, a browser that cannot save it
  waiting: "going",  // the server has it, and Paseo does not yet, sometimes for a reason
  confirm: "you",    // it waited here for more than an hour, so the player is asked before it goes out
  refused: "you",    // it did not arrive, for a reason
  unsure: "you",     // nobody can say whether it arrived
  old: "you",        // it is from too long ago to go out by itself
  late: "over",      // the question was closed before the answer got there
  settled: "over",   // whoever it was for has it
  closed: "over",    // nobody needs an answer any more
  // Only for what was spoken:
  coming: "going",   // it is being said, brought to the server or turned into text
  boxed: "undo",     // its words stand in the box, to be read and sent
  unsent: "you",     // its words are there, and nobody has them
};
const turnOf = ({ phase }) => PHASES[phase];
/** Whether it waits for the player. Every count, list and call goes by this. */
export const asksPlayer = (life) => turnOf(life) === "you";
export const isOver = (life) => turnOf(life) === "over";
export const forLater = (life) => turnOf(life) === "later";
/** Whether it stands among the active cards in Waiting for you. */
export const inInbox = (life) => ["you", "undo"].includes(turnOf(life));

/**
 * What can follow what, for each thing that is written down. Nothing follows `delivered` and `dropped`: that is why nothing arrives
 * twice. Whoever changes a state asks `become`, which refuses everything that does not stand here.
 */
export const STEPS = {
  /** A card on the server (decisions.mjs). It opens again when an answer comes back, and when Paseo waits for it once more. An answer
   *  that was taken right before the app stopped counts, also when the world on disk had closed the card. */
  card: { open: ["answered", "withdrawn", "outdated"], answered: ["open"], withdrawn: ["open", "answered"], outdated: ["open", "answered"] },
  /** A message on the server (messages.mjs), whether it carries an answer, a comment, an order or other words. */
  carried: {
    waiting: ["sending", "refused", "old", "dropped"], sending: ["delivered", "checking", "waiting", "dropped"],
    checking: ["delivered", "waiting", "refused", "unsure", "dropped"],
    refused: ["waiting", "dropped"], unsure: ["waiting", "dropped"], old: ["waiting", "refused", "dropped"], delivered: [], dropped: [],
  },
  /** The same on the device (outbox.js), until the server has it. Two tabs can hear different things of one message. */
  written: { waiting: ["refused", "old"], refused: ["waiting", "old"], old: ["waiting", "refused"], confirm: ["old"] }, // confirm: a test version kept that
  /** What an agent requests of the player: access, a secret, a sign-in (approvals.mjs). missing: allowed, and there is no such secret yet. */
  request: {
    waiting: ["open", "missing", "granted", "declined", "withdrawn"], open: ["waiting", "missing", "granted", "declined", "withdrawn"],
    missing: ["waiting", "granted", "declined", "withdrawn"], granted: ["ended"], declined: ["waiting"], ended: [], withdrawn: [], // a No can be taken back, by the player
  },
};
/** The state that something goes to. To stay as it is, is always fine. */
export function become(kind, from, to) {
  if (from !== to && !STEPS[kind][from]?.includes(to)) throw new Error(`What is ${kind} cannot go from ${from} to ${to}`);
  return to;
}
/** What became of a message without the player: they have to decide about it. */
const STUCK = ["refused", "unsure", "old"];
/** What certainly did not arrive. When its question is closed as well, there is nothing left to decide. */
const LATE = ["refused", "old"];
export const isStuck = (state) => STUCK.includes(state);
/** Whether the player can take a message back for certain, as far as its state on the server tells. */
export const canTakeBack = (state) => state === "waiting" || isStuck(state);

/** What waits in Paseo itself. Nobody can comment on it or put it aside, and once it is released there is nothing to answer again. */
const STOPS = ["permission", "request"];
const SOON = 2 * 3_600_000, MAX_LATER = 36 * 3_600_000;
const dueAt = (deadline) => deadline?.localAt ?? deadline?.at;
export const nearDeadline = (deadline, now) => dueAt(deadline) > now && dueAt(deadline) - now <= SOON;

/** Don't hide a stop or let a card stay hidden when its deadline becomes urgent. */
export function laterLimit(d, now) {
  if (d.state !== "open" || STOPS.includes(d.kind)) return null;
  const limit = Math.min(now + MAX_LATER, d.deadline ? dueAt(d.deadline) - SOON : Infinity);
  return limit > now ? limit : null;
}
export function laterUntil(d, now) {
  const limit = laterLimit(d, now);
  const until = Math.min(d.laterUntil ?? 0, limit ?? 0);
  return until > now ? until : null;
}
const say = (phase, can = [], more = {}) => ({ phase, can: can.filter(Boolean), ...more });
/** A choice on a plan whose governor has left. It never goes out any more, see `isForAnother` in decisions.mjs. */
export const isVoid = (d, given) => d.kind === "plan" && Boolean(d.former) && Boolean(given?.option);
/** A choice is tied to what was shown, not to an option number that can be used again for something else. */
const repeats = (d, given, choice) => Boolean(given && d.terms === given.shown &&
  (!given.option || d.options.some((o) => o.id === given.option && (!choice || choice.label === o.label))));
const canChange = (d) => !d.fixed && !STOPS.includes(d.kind);
/** What can be done about an answer that did not arrive. */
const repair = (d, given, reason) => (d.reason ? [d.replacedBy && "next", "understood"] : isVoid(d, given) || reason?.startsWith(CHANGED) ? ["anew"] : ["send", "anew"]);

/**
 * How a card stands, as the server knows it: { phase, can, by?, reason? }. The page shows this as it is.
 * can: what the player can do, and the server accepts:
 *   answer, comment, aside            on an open card
 *   undo, takeBack, putBack, anew     its words come back into the box
 *   send, insist                      it goes out once more. insist: although another answer was first
 *   change                            another answer, after this one has arrived
 *   leave, understood, next           it is over, or goes on with the card that took its place
 * @param d a card as the state has it. @param reason why its answer has not arrived. @param hears whether whoever asks is still there
 */
export function onServer(d, { reason, hears = true, now = null } = {}) {
  reason ??= null;
  if (d.state === "open") {
    const until = now != null && laterUntil(d, now);
    if (until) return say("later", ["bringNow"], { until });
    return say("open", ["answer", hears && !STOPS.includes(d.kind) && "comment", !STOPS.includes(d.kind) && "aside", now != null && laterLimit(d, now) && "later"]);
  }
  const { delivery } = d.answer ?? {};
  // It was closed while the answer was on its way, or after that had come back because the card was written anew.
  if ((d.moot && LATE.includes(delivery)) || (d.earlier && !d.earlier.arrived)) return say("late", [d.replacedBy && "next"], { by: "server" });
  if (d.state !== "answered") return say("closed", [d.replacedBy && "next"]);
  if (isStuck(delivery)) return say(delivery, repair(d, d.answer, reason), { by: "server", reason });
  if (["waiting", "sending", "checking"].includes(delivery)) return say("waiting", [canTakeBack(delivery) && "takeBack"], reason ? { reason } : {});
  return say("settled", [canChange(d) && hears && "change"]);
}

/** Reports wait for nothing. An expiry doesn't mark unread news as read or prevent a comment in History. */
export function reportLife(r, now, news = r.news) {
  const expired = r.until != null && r.until <= now;
  const phase = r.life?.phase ?? r.state ?? (r.doneTo >= news ? "done" : r.readTo >= news ? "read" : "new");
  if (phase === "done") return say(phase, [!expired && "bringBack"], { archivedAt: r.doneAt });
  if (expired || phase === "expired") return say("expired", [], { archivedAt: r.until });
  return say(phase, [phase === "new" && "read", "done"]);
}

/**
 * How a request stands. can: allow leads to the page where it is approved, add to the one where the secret is typed in, paste is the
 * field on the card, code the one for the code that OpenKey shows. paste, code: whether that field may be offered, which only the server knows.
 */
export function requestLife({ state, kind }, { allow = false, paste = false, code = false } = {}) { // allow: also when it may read another secret already
  if (state === "missing") return say("open", ["add", allow && "allow", paste && "paste", "deny"]);
  if (["waiting", "open"].includes(state)) return say("open", ["allow", paste && "paste", code && "code", "deny"]);
  return say(state === "withdrawn" ? "closed" : "settled", [state === "declined" && "again", state === "granted" && kind !== "courier" && "end"]); // Courier has its own key, which the map cannot delete
}

/**
 * How a recording stands. r: see view in recordings.js. boxed: whether its words stand in their box. letters: the lives of the
 * messages that took it along. What has arrived is for the server to say, which compares the words: all of them (sent) or some (partly).
 */
export function voiceLife(r, { boxed = false, letters = [] } = {}) {
  if (r.live || r.elsewhere) return say("coming");
  if (r.here) return r.trouble || !r.safe ? say("held", [], { by: "mine", reason: r.trouble }) : say("coming"); // it goes on by itself
  if (letters.some(asksPlayer)) return say("refused", [], { by: "letter" });
  if (letters.some((life) => !isOver(life))) return say("leaving", [], { by: "letter" });
  if (boxed) return say("boxed", ["anew"]);
  if (r.sent !== null || r.partly) return say("settled", [r.sent === null && r.text && "use", "anew"]);
  if (r.trouble) return say("refused", ["retry"], { by: "server", reason: r.trouble });
  if (!r.done) return say("coming");
  return r.text ? say("unsent", ["use", "anew"]) : say("closed", ["anew"]); // or nobody can be heard in it
}

/** The choice in an answer of this device. Test versions of the feed called it `picked`. */
export const choiceOf = (mine) => mine?.choice ?? mine?.picked;
/**
 * The same with an answer of this device that the server has not confirmed.
 * @param there what the server says of the card. @param mine the message of the outbox. @param held whether something keeps it here
 */
export function onDevice(d, there, mine, { now = Date.now(), held = false } = {}) {
  const given = mine.body.decisions?.[0], fits = repeats(d, given, choiceOf(mine)), insist = d.state === "answered" && canChange(d) && !isVoid(d, given) && fits && "insist";
  if (mine.dropping) return say("returning");
  if (mine.state === "waiting") {
    if (mine.id === d.answer?.messageId) return there; // the server has it, and only its reply has not come yet
    if (mine.until > now) return say("resting", ["undo"]);
    const sure = !mine.receipt || mine.receipt.messageId === mine.id, back = sure && (!mine.tried || (given && d.kind !== "permission")) && "takeBack";
    if (forLater(there)) return say("later", [...there.can, back], { until: there.until });
    return say(held ? "held" : "leaving", [back]);
  }
  if (forLater(there)) return say("later", [...there.can, "takeBack"], { until: there.until });
  if (LATE.includes(mine.state) && d.state !== "open" && !given?.change) // another answer can still be on its way
    return isOver(there) ? say("late", [d.replacedBy && "next", insist], { by: "mine" }) : there;
  if (mine.confirm) return say("confirm", [fits && (d.state === "open" || insist) && "send", "putBack"]);
  const more = { by: "mine", reason: mine.reason };
  return d.state === "answered" ? say(mine.state, [insist, "leave"], more) : say(mine.state, repair(d, given, mine.reason), more);
}

/**
 * How a comment, an order or other words stand. here: it is on this device, and the server has not confirmed it.
 * held: it cannot go out until the player does something.
 */
export function letterLife(m, { here = false, held = false, now = Date.now() } = {}) {
  if (m.dropping) return say("returning");
  if (isStuck(m.state)) return say(m.state, ["send", "anew", "leave"], { by: here ? "mine" : "server", reason: m.reason ?? null });
  if (held) return say("held", ["takeBack"]);
  if (m.state === "delivered") return say("settled");
  if (here) return m.until > now ? say("resting", ["undo"]) : say("leaving", ["takeBack"]);
  return say("waiting", [canTakeBack(m.state) && "takeBack"], m.reason ? { reason: m.reason } : {});
}
