// Messages this device cannot be sure the server has. Kept here before anything is sent, sent in the order they were written.
// The server knows them by their ID, so sending one again is always safe.
import { become } from "./life.js";
import { CHANGED, MAX_SEND_AGE, WAITED_A_DAY } from "./standing.js";

// An answer that is this old is asked about again. The player tapped, and the page went away before it could be sent: they may have thought no more of
// it, or answered differently since. It does not hold for `away`: then the page had said that there is no connection, and they answered knowing it.
// Such an answer goes out by itself, and the server refuses it when the card has changed, is closed or its deadline has passed.
const CONFIRM_MS = 3_600_000;
/** How long an "Allow" can wait before the server asks for it again, see answers.mjs. */
export const ALONE_MS = CONFIRM_MS;
const JUST_NOW = 60_000, UNHEARD = 120_000;
const WAITED = "This answer waited more than an hour", HELD_WAITED = "It could not leave this device for more than an hour";
const PREFIX = "message:";
/** Keep a message with pending files in the queue that checks their upload receipts. */
const PARKED = "message-with-files:";
/** Send answers from their own queue with the decision reference. */
const ANSWERS = "answer:";
/** Queue comments independently of answers. */
const COMMENTS = "comment:";
const REQUEST_COMMENTS = "request-comment:"; // a page that knows only decision comments cannot send these
// A grouped answer requires support for its full set of choices.
const GROUPED = "group-answer:";
/** Choices about held-back feedback. An older page or server knows nothing of those. */
const HELD = "held:";
export const SHELVES = [PREFIX, PARKED, ANSWERS, COMMENTS, REQUEST_COMMENTS, GROUPED, HELD];
const grouped = (m) => Boolean(m.body?.decisions?.[0]?.group);
export const isAnswer = (m) => ["decision/answer", "decision/dismiss"].includes(m.path);
export const isComment = (m) => m.path === "decision/comment";
export const isHeld = (m) => m.path === "held/decide";
const isRequestComment = (m) => isComment(m) && m.body.request === true;
const shelf = (m) => (isHeld(m) ? HELD : grouped(m) ? GROUPED : isAnswer(m) ? ANSWERS : isRequestComment(m) ? REQUEST_COMMENTS : isComment(m) ? COMMENTS : m.files ? PARKED : PREFIX);
/** Whether something in the browser's storage is a message. */
export const isStored = (key) => SHELVES.some((name) => key?.startsWith(name));
const NO = [400, 404, 409, 413]; // the server read the message and refused it
const OLD = 410; // written so long ago that the player should look at it again

// Browsers offer randomUUID only on secure pages, and the map is also used over plain http.
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * @param {{keep:object, post:(path:string, body:object)=>Promise<object>, changed:()=>void, late:(message:object)=>void, returned?:(message:object)=>void,
 *   fill?:(message:object)=>object|null, now?:()=>number}} options
 * post throws an error with a status when the server answered, without one when nobody did.
 * write takes an address: { to, name, town, answers }, with the report the player had seen last from whom they write to.
 * answered hears what the server said to a choice about held-back feedback.
 * late hears of a message that could not be taken back any more, returned of one whose words the player wants back, once it is certain that nobody has them.
 * isAway: whether there is no connection and the page says so.
 * fill gives the body of a message with its files written into it, or null as long as the server does not have them all.
 * A message can rest for a moment before it goes out. Until then the player can take it back for certain.
 */
export function createOutbox({ keep, post, changed, late, returned = () => {}, answered = () => {}, isAway = () => false, fill, lane = (m) => m.to, now = Date.now }) {
  let sure = true; // whether `shown` is what the server has now
  let busy = null, more = false, held = false, dull = false, requests = false, groups = false, holds = false, shown, messages, wake;
  const read = (id) => SHELVES.map((name) => keep.get(name + id)).find(Boolean) ?? null;
  const ids = () => SHELVES.flatMap((prefix) => keep.keys(prefix).map((key) => key.slice(prefix.length)));
  const all = () => [...new Set(ids())].map(read).filter(Boolean).sort((a, b) => a.at - b.at);
  const waits = (m) => m.state === "waiting";
  const rests = (m) => waits(m) && m.until > now();
  function put(m, fields) {
    keep.set(shelf(m) + m.id, { ...m, ...fields, ...(fields?.state && { state: become("written", m.state, fields.state) }) });
    changed();
  }
  function remove(id) {
    for (const name of SHELVES) keep.remove(name + id);
    changed();
  }
  const back = new Set(); // IDs of those whose words have just come back
  /** Nobody else has it, so its words can go back. Of two tabs only the first one finds it here. */
  function letGo(m) {
    const here = read(m.id);
    remove(m.id);
    if (!here?.back) return;
    back.add(m.id);
    returned(here);
  }
  /** Writes the files into a message that waited for them. From here on it is a message like any other. */
  function complete(m) {
    const body = fill(m);
    if (!body) return null;
    const { files, ...rest } = m;
    put(rest, { body });
    keep.remove(PARKED + m.id);
    return read(m.id);
  }
  const last = () => Math.max(now(), (all().at(-1)?.at ?? 0) + 1);

  const decisionOf = (m) => shown?.find((d) => d.id === (m.body.decisions?.[0]?.id ?? m.body.id));
  const reflected = (m, d, receipt) => {
    if (isComment(m)) return d?.talk?.some((t) => t.id === m.id) || messages?.some((t) => t.id === m.id);
    if (d?.earlier?.messageId === m.id) return true; // accepted, then returned when the terms changed
    if (!d) return false;
    if (m.path === "decision/dismiss") return d.state !== "open";
    // A permission is applied in Paseo, not sent as a letter, so there is no server message ID.
    return d.state === "answered" && (d.answer?.messageId === (receipt ? receipt.messageId : m.id) ||
      (d.kind === "permission" && d.answer?.option === m.body.decisions?.[0]?.option));
  };
  function due() {
    clearTimeout(wake);
    const until = Math.min(...all().filter(rests).map((m) => m.until));
    if (until !== Infinity) {
      wake = setTimeout(() => { changed(); pump(); }, Math.max(0, until - now()));
      wake.unref?.();
    }
  }

  /** Hands one message over. False when it has to wait, null when nobody answers at all. */
  async function hand(m) {
    const { id, dropping } = m;
    if (!m.tried) put(m, { tried: true }); // from here on, only the server knows whether it left
    /** Why the server cannot take it now, to tell the player. */
    const wait = (trouble) => {
      const current = read(id);
      if (current && current.trouble !== trouble) put(current, { trouble });
      return false;
    };
    let answer;
    try {
      answer = await (dropping ? post("message/drop", { id }) : post(m.path, { ...m.body, ...(m.away && m.path === "decision/answer" && { away: true }), messageId: id, age: Math.max(0, now() - m.at), answers: m.answers ?? null }));
      if (!answer?.ok) throw Error("Something else than the server answered");
    } catch (e) {
      if (!e.status) {
        wait("No reply from the map. This device will try again.");
        return null;
      }
      const reason = e.message.replace(/\.$/, ""), current = read(id);
      if (e.status !== OLD && !NO.includes(e.status)) return wait(reason);
      if (current?.dropping) letGo(current);
      else if (current) put(current, { state: e.status === OLD ? "old" : "refused", reason });
      return true;
    }
    const current = read(id);
    if (!dropping && current?.dropping) return hand(current); // cancelled meanwhile, so ask for it back
    // A successful POST and an updated inbox are two different replies. Keep the choice until the inbox knows it too.
    const receipt = m.path === "decision/dismiss" ? {} : isComment(m) && answer.state !== "dropped" ? { messageId: id }
      : answer.decisions?.find((d) => d.id === m.body.decisions?.[0]?.id && d.state === "answered");
    if (receipt && !dropping && current && !reflected(m, decisionOf(m), receipt)) put(current, { receipt: { ...receipt, at: now() }, trouble: null });
    else if (dropping && answer.state === "dropped") letGo(m);
    else remove(id);
    if (isHeld(m)) answered(m, answer);
    if (dropping && answer.state !== "dropped") late(m);
    return true;
  }
  async function round() {
    const held = new Set(); // one that waits holds back what was written to the same agent later
    for (const { id } of all()) {
      const m = read(id); // another tab may have dealt with it
      if (!m || !waits(m) || (m.receipt && !m.dropping)) continue;
      const to = lane(m);
      if (held.has(to) && !m.urgent) continue;
      if (!requests && isRequestComment(m) && !m.dropping) continue; // wait for a server that can take it, without holding other messages back
      if (rests(m) || (dull && isComment(m)) || (!groups && grouped(m) && !m.dropping) || (!holds && isHeld(m))) {
        held.add(to);
        continue;
      }
      if (m.path === "decision/dismiss" && !m.dropping && now() - m.at > MAX_SEND_AGE) {
        put(m, { state: "old", reason: WAITED_A_DAY, trouble: null });
        continue;
      }
      if (m.path === "decision/answer" && !m.dropping && !m.away && now() - m.at > CONFIRM_MS) {
        const d = decisionOf(m), given = m.body.decisions[0];
        if (!sure) { // the cards come in a moment
          held.add(to);
          continue;
        }
        if (!d) put(m, { state: "old", reason: "This decision is no longer shown" });
        else if (d.terms !== given.shown || (d.state !== "open" && !(given.change && d.state === "answered" && !d.fixed)))
          put(m, { state: "refused", reason: d.reason ?? (d.terms !== given.shown ? CHANGED : "This decision is no longer waiting") });
        else put(m, { state: "old", confirm: true, reason: WAITED, trouble: null });
        continue;
      }
      if (isHeld(m) && now() - m.at > CONFIRM_MS) { // whoever let it through may think otherwise by now
        put(m, { state: "refused", reason: HELD_WAITED, trouble: null });
        continue;
      }
      const whole = m.files ? complete(m) : m;
      const went = whole && await hand(whole);
      if (whole && went === null) return false;
      if (!went) held.add(to);
    }
    return true;
  }
  function pump() {
    more = true;
    if (held) return;
    return busy ??= Promise.resolve().then(async () => {
      while (more && !held) {
        more = false;
        if (!(await round())) break;
      }
    }).finally(() => {
      busy = null;
      due();
    });
  }

  return {
    all, pump,
    /** Nothing goes out until the server has shown a state of the map that this page is about. */
    hold() { held = true; },
    /** The page says from now on that there is no connection. What was written a moment ago has not left either, and the player sees that. */
    strand() {
      held = true;
      for (const m of all()) if (waits(m) && !m.away && now() - m.at < JUST_NOW) put(m, { away: true, trouble: null });
    },
    /** For answers of a page that did not note it. heard: when this device last heard from the server. Well after that, there was no connection. */
    adopt(heard) {
      for (const m of all()) if (isAnswer(m) && waits(m) && !m.away && m.at - heard > UNHEARD) put(m, { away: true, trouble: null });
    },
    /** The server has said which map it has and what it takes, and the cards are still to come: what the player wrote goes first. */
    trust(it) {
      held = sure = false;
      dull = !it.comments;
      requests = Boolean(it.requestComments);
      groups = Boolean(it.grouped);
      holds = Boolean(it.held);
      return pump();
    },
    /** Learns from a state what became of messages. asked: when it was asked for. What the server took before that has to be in it. */
    meet(state, asked = now()) {
      held = false;
      sure = true;
      shown = [...state.decisions, ...(state.reports ?? []), ...(state.research ?? []), ...(state.approvals ?? [])];
      messages = state.messages;
      dull = !state.comments; // a version from before comments would refuse one
      requests = Boolean(state.requestComments);
      groups = Boolean(state.grouped);
      holds = Boolean(state.held);
      for (const m of all()) {
        if (m.dropping || (!isAnswer(m) && !isComment(m)) || (!requests && isRequestComment(m))) continue;
        const d = decisionOf(m);
        // Keep a receipt across an open snapshot, not over a newer answer or a decision that no longer exists.
        const superseded = m.receipt && (!d || (!isComment(m) && d.state !== "open"));
        if (superseded || (m.tried && reflected(m, d, m.receipt))) remove(m.id);
        else if (m.receipt && !(m.receipt.at >= asked)) put(m, { state: "refused", receipt: null, reason: "The map does not have it any more" });
        else if (m.state === "confirm") put(m, { state: "old", confirm: true, reason: WAITED });
      }
    },
    waiting: () => all().some(waits),
    /** Leaving the page ends Undo. Persist that before attempting the send. */
    release() {
      for (const m of all()) if (rests(m)) put(m, { until: 0 });
      return pump();
    },
    /** The earlier message whose files this one waits for, so that the two arrive in order. */
    behind: (m) => (waits(m) && !m.urgent && all().find((o) => lane(o) === lane(m) && o.at < m.at && o.files && waits(o))) || null,
    /** Sends a message without waiting for earlier ones. */
    hurry(id) {
      const m = read(id);
      if (!m) return;
      put(m, { urgent: true });
      pump();
    },
    /** Puts another file in the place of one, in every message that waits for it. */
    swap(file, other) {
      for (const m of all()) if (m.files?.some((f) => f.id === file.id)) put(m, { files: m.files.map((f) => (f.id === file.id ? other : f)) });
    },
    /** Whether a message survives closing the page. */
    safe: (id) => SHELVES.every((name) => keep.safe(name + id)),
    /** @param rest how many ms it stays here before it goes out */
    write(path, body, address, files = [], rest = 0) {
      const m = { id: newId(), path, body, ...address, at: last(), state: "waiting", ...(isAway() && { away: true }), ...(files.length && { files }), ...(rest && { until: now() + rest }) };
      put(m);
      if (rest) due();
      pump();
      return m;
    },
    /**
     * Takes a message back. box: where its words are to go, once it is certain that nobody else has them. Until then they stay here.
     * Returns whether they are back already.
     */
    async drop(id, box) {
      const m = read(id);
      if (!m) return false;
      if (isHeld(m) && m.tried && waits(m)) return late(m), false; // it may be settled there, and nothing takes that back
      const { confirm, ...rest } = m;
      put(rest, { state: "waiting", dropping: true, back: box });
      if (!m.tried || (!waits(m) && !confirm)) letGo(m); // it never left, or the server said no
      else await pump();
      return back.delete(id);
    },
    /** The same for one that only the server has. */
    async reclaim({ id, path, body, to, name, town }, box) {
      put({ id, path, body, to, name, town, at: last(), state: "waiting", tried: true, urgent: true }, { dropping: true, back: box });
      await pump();
      return back.delete(id);
    },
    again(id) {
      const m = read(id);
      if (!m) return;
      const { confirm, away, ...retry } = m;
      put(retry, { state: "waiting", at: last(), reason: null, trouble: null });
      pump();
    },
  };
}
