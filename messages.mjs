// What the player wrote to agents: on disk until Paseo has it, in order for each agent, and never delivered twice.
import { randomUUID } from "node:crypto";
import * as bridge from "./bridge.mjs";
import { isForAnother } from "./decisions.mjs";
import { become, canTakeBack, isStuck } from "./public/hud/life.js";
import { DEPARTED, MAX_SEND_AGE, WAITED_A_DAY } from "./public/hud/standing.js";
import { Refusal, refuse } from "./refusal.mjs";

const FILE = "messages.json";
const DAY = 86_400_000;
// Paseo ends a send within 150 seconds and a start sooner. What is not there by now never arrived. Only for what had no ID of its own
const SETTLE_MS = 180_000;
const UNREADABLE_MS = 600_000; // how long a conversation that cannot be read is tried again
const LATE_MS = 600_000; // how long to look out for an agent whose start was given up. The map does it too, whenever it is open
const TRIES = 3;
const SHOWN_MS = 300_000; // how long the map tells that a message was delivered
const RECEIPT_MS = 30 * DAY;
const ID = /^[a-z\d]{16,40}$/;
const OPEN = ["waiting", "sending", "checking"];
const DONE = ["delivered", "dropped"]; // only a receipt is left, to recognise a repeat
const RECEIPT = ["id", "path", "to", "name", "town", "cut", "queued", "own", "commentOn"];
const commentCard = (m) => m?.body?.comment?.id ?? m?.commentOn;
const MOVED = "The app went back to an older version meanwhile";
const LOST = "The app lost its list of messages meanwhile";
const DISK = "The app cannot write to its disk";
const NEEDS_LOOK = "Waiting to read the conversation in Paseo before sending this answer";

/** Whether the map itself wrote it. own: on the receipt, which has no body. */
const isOurs = (body) => Boolean(body?.resumes || body?.completes);
const isOwn = (m) => isOurs(m.body) || Boolean(m.own);
/** The IDs of the recordings whose words the player put into a text. */
export const spokenIn = (voices) => (Array.isArray(voices) ? voices.filter((id) => typeof id === "string" && ID.test(id)).slice(0, 100) : []);
const sound = (m) => ID.test(m?.id) && Number.isFinite(m.at) &&
  (DONE.includes(m.state) || ((OPEN.includes(m.state) || isStuck(m.state)) && [m.path, m.to, m.name].every((x) => typeof x === "string") && typeof m.body === "object" && m.body !== null));

/**
 * @param {{store:object, scratch?:string, now:()=>number, retryMs:number, log:Function, moved?:boolean, paseo?:object,
 *   plan:(path:string, body:object, id:string, answers?:string|null)=>{to:string, name:string, town:string|null, body:object, answers?:string|null, agentId?:string, text?:string, as?:string, tells?:object, start?:()=>Promise<void>},
 *   look:(id:string, agent:object|undefined, message:object)=>Promise<boolean|string|void>, delivered:(message:object)=>Promise<void>|void,
 *   returned?:(message:object, why:"away"|"changed"|"unseen"|"refused"|"unsure")=>void,
 *   hold?:(message:{id:string, body:object})=>void, release?:(message:{id:string, body:object})=>void,
 *   started:(message:object)=>Promise<boolean>, undo:(message:object, keep:boolean)=>Promise<void>, sweep:()=>Promise<void>}} options
 * scratch: a folder for texts on their way to Paseo. moved: whether another version of the app had this world in between.
 * plan refuses what cannot be sent, or says to whom it goes and how: a text to an agent, or the start of a new one. Null: it is
 * no longer needed, and nobody has to hear of that. as: the agent in whose name the text goes, when it is not the player's.
 * look sees what an agent has said, right before a message reaches it, or that there is no such agent any more. An answer
 * leaves only after true. A text says why this one has to wait. Then what was written after it does not wait for it. False
 * for a message with `resumes`: it could not find out.
 * delivered changes the map. It may run twice for one message. tells: what plan said this text brings besides the player's words.
 * hold keeps the files a message names, before it is on disk. release lets go of them when it is taken back without ever
 * having left. An agent may have read the files of any other one.
 * A message with `resumes` in its body is from the map itself and lets an agent go on, see limits.mjs. One with `completes` asks it
 * to complete cards, see cards.mjs. Both get one attempt, on the evidence of this moment, and are on disk only while that lasts.
 * When nothing comes of it, returned hears why, and the map decides anew. The player never has to decide about it.
 * started adopts the agent of a start that was cut short, undo takes such a start off the map, sweep archives agents that came after that.
 * sender: opens a line that takes messages under an ID, see paseo-send.mjs, or gives null. What went out that way has a `wire`, the ID
 * and the words of that attempt, until its fate is known. It counts only for the attempt that began `at` the same moment as `sentAt` says.
 * Whoever wants that names it: by itself this never looks for a real Paseo.
 * paused: whether a message has to wait for now, or why, in words for the player. What comes after it for the same agent and need not wait goes first.
 */
export function openMessages({
  store, scratch, now, retryMs, log, moved = false, plan, look, delivered, started, undo, sweep, paseo = bridge, sender = async () => null, hold = () => {}, release = () => {},
  paused = () => false, returned = () => {}, retarget = () => null,
}) {
  let { messages: all, askBefore = 0, why = null, damaged = null } = load();
  for (const m of all) {
    if (m.wire?.at !== m.sentAt) delete m.wire; // a version that knows no wires has sent it since, so this one is of an earlier attempt
    if (m.state !== "sending") continue;
    m.state = "checking"; // the last server stopped before it knew
    if (!m.agentId) m.sentAt = now(); // Paseo may only have begun to make the agent
  }
  all = all.filter((m) => !isOurs(m.body) || m.state === "checking"); // an older version may have taken one back into the queue
  const lanes = new Map(); // to -> the delivery under way there
  let timer = null, closed = false, leaving = false, away = false, full = false;
  if (moved) {
    [askBefore, why] = [now(), MOVED];
    for (const m of all) if ((m.body?.note?.as || m.body?.note?.text?.startsWith("[Map] The report of your visit ")) && !DONE.includes(m.state))
      Object.assign(m, { state: "old", reason: MOVED });
  }
  try {
    for (const m of all) if (m.body) hold(m); // the version before attachments may have taken it
  } catch (error) {
    log("messages", error.message);
  }
  try {
    if (askBefore) save();
  } catch {
    // Said by save. The next one tries again.
  }

  /** The messages on disk. A file that cannot be read is set aside, so that the map still starts. */
  function load() {
    try {
      const saved = store.load(FILE);
      if (saved === undefined) return { messages: [] };
      if (saved?.version === 1 && Array.isArray(saved.messages) && saved.messages.every(sound)) return saved;
    } catch {
      // What the parser says can hold the player's words.
    }
    const name = store.setAside(FILE);
    log("messages", "could not be read and are kept as " + name);
    // Whatever a device still sends may have been delivered already.
    return { messages: [], askBefore: now(), why: LOST, damaged: { name, at: now() } };
  }
  function save({ again = false } = {}) {
    all = all.filter((m) => !DONE.includes(m.state) || now() - m.at < RECEIPT_MS);
    try {
      const messages = all.filter((m) => !(isOwn(m) && m.state === "waiting"));
      store.write(FILE, JSON.stringify({ version: 1, messages, askBefore, why, damaged }), { sure: true, again });
      full = false;
    } catch (error) {
      if (!full) log("messages", error.message);
      full = true;
      later(); // whatever failed was taken back, so nothing else would find out that the disk is fine again
      throw error;
    }
  }
  /** Saves a change to the list, or takes it back. */
  function saveOr(back) {
    try {
      save();
    } catch (error) {
      back();
      throw error;
    }
  }
  /** Changes a message, on disk too or not at all. */
  function put(m, state, more = {}) {
    const before = { ...m };
    become("carried", m.state, state);
    if (DONE.includes(state)) {
      const card = commentCard(m);
      for (const field of Object.keys(m)) if (!RECEIPT.includes(field)) delete m[field];
      if (card) m.commentOn = card;
      m.at = now();
    } else m.reason = null;
    if (state !== "checking") for (const field of ["tells", "wire"]) delete m[field]; // they belong to one attempt. Another version may make the next one without
    Object.assign(m, { state }, more);
    saveOr(() => {
      for (const field of Object.keys(m)) delete m[field];
      Object.assign(m, before);
    });
    return true;
  }
  /** Ends what the map itself wanted to say, and tells it why. */
  function back(m, why) {
    const { state } = m;
    all = all.filter((other) => other !== m);
    m.state = "dropped";
    returned(m, why);
    if (state !== "waiting") save();
    return true;
  }
  const find = (id) => all.find((m) => m.id === id);
  const isPaused = (m) => m.state === "waiting" && !isOwn(m) && paused(m);
  const next = (to, held) => all.find((m) => m.to === to && OPEN.includes(m.state) && !held?.has(m.id) && !isPaused(m));

  function carry(to) {
    if (closed || leaving || lanes.has(to)) return;
    if (!next(to)) return;
    lanes.set(to, Promise.resolve().then(async () => {
      const held = new Set();
      try {
        for (let m; !closed && !leaving && (m = next(to, held)); ) if (!(await step(m, to, held))) return later();
        if (held.size) later();
      } catch (error) {
        if (!full) log("message", error.message);
        later();
      } finally {
        lanes.delete(to);
      }
    }));
  }
  const lateOnes = () => all.some((m) => m.cut && now() - m.cut < LATE_MS);
  function kick() {
    try {
      if (full) save({ again: true });
    } catch {
      return;
    }
    for (const m of all) if (OPEN.includes(m.state)) carry(m.to);
    if (lateOnes()) sweep().catch(missed).then(later);
  }
  function later() {
    if (closed || leaving) return;
    timer ??= setTimeout(() => {
      timer = null;
      kick();
    }, retryMs).unref();
  }
  /** Says once that Paseo is away, not at every try. */
  function missed(error) {
    if (!away) log("message", error.message);
    away = true;
    return false;
  }

  function waitingForLook(m, reason = NEEDS_LOOK) {
    if (!closed && m.state === "waiting" && m.reason !== reason) put(m, "waiting", { reason });
    return false;
  }

  /** Takes a message one step further. False when it has to be tried again later. */
  async function step(m, to, held) {
    if (m.state !== "waiting" && !(m.wire && !m.sure && !isOwn(m))) return settle(m);
    const line = await sender();
    try {
      if (closed || leaving || m.state === "dropped") return false;
      return await (m.state === "waiting" ? post(m, to, held, line) : settle(m, line));
    } finally {
      line?.close();
    }
  }
  /** Why the player has to say again that a message goes out, or null. */
  const doubtAbout = (m) => (now() - m.at > MAX_SEND_AGE ? WAITED_A_DAY : m.at < askBefore ? why : null);
  const move = (m, to) => {
    put(m, "waiting", { to });
    carry(to);
    return true;
  };
  async function post(m, to, held, line) {
    const next = retarget(m)?.id;
    if (next && next !== to) return move(m, next);
    const own = isOwn(m);
    if (paused(m)) return own && back(m, "changed");
    const doubt = own ? null : doubtAbout(m);
    if (doubt) return put(m, "old", { reason: doubt });
    const answer = m.body.decisions;
    let there;
    try {
      there = new Map((await paseo.list()).map((agent) => [agent.id, agent]));
    } catch (error) {
      if (answer) waitingForLook(m);
      missed(error);
      return own && back(m, "away");
    }
    away = false;
    if (closed || m.state !== "waiting" || m.to !== to) return true;
    if (paused(m)) return own && back(m, "changed");
    const seen = await look(to, there.get(to), m);
    if (closed || m.state !== "waiting" || m.to !== to) return true;
    if (paused(m)) return own && back(m, "changed");
    // An agent goes on with what the player has just written to it, if anything. An answer that has to wait does not reach it.
    if (own && all.some((other) => other !== m && other.to === to && OPEN.includes(other.state) && !held.has(other.id) && !isPaused(other))) return back(m, "changed");
    if (own && seen === false) return back(m, "unseen");
    if (answer && typeof seen === "string") {
      waitingForLook(m, seen);
      return Boolean(held.add(m.id));
    }
    if (seen === false || (answer && seen !== true)) return waitingForLook(m);
    if (leaving) return false;
    let way;
    try {
      way = plan(m.path, m.body, m.id, m.answers);
      // A request can change hands while the previous conversation is being read.
      if (way && retarget(m)?.id === way.to && way.to !== to) return move(m, way.to);
      // Paseo would bring an archived agent back for a message.
      if (way?.agentId && !there.has(way.agentId)) refuse("Its agent was archived in Paseo", 409);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return own ? back(m, "changed") : put(m, "refused", { reason: error.message });
    }
    if (!way) return own ? back(m, "changed") : put(m, "dropped");
    const { sentAt } = m, at = now();
    try {
      // A new ID each time, never one that is counted: Paseo may still hold any earlier one, with other words or without an end.
      const wire = line && way.agentId ? { id: `${m.id}-${randomUUID().slice(0, 8)}`, at, text: way.text, as: way.as ?? null, behavior: way.body.note || way.body.telegram ? "queue" : "steer" } : undefined;
      put(m, "sending", { agentId: way.agentId ?? null, sentAt: at, tries: m.tries + 1, sure: false, tells: way.tells, wire });
    } catch (error) {
      if (own) back(m, "away");
      throw error;
    }
    let response;
    try {
      response = await (way.start ? way.start() : m.wire ? line.send(m.agentId, m.wire)
        : paseo.send(way.agentId, way.text, scratch, ...(way.body.note || way.body.telegram ? [undefined, way.as, "queue"] : [])));
    } catch (error) {
      if (closed || m.state === "dropped") return false;
      if (paseo.unreachable(error)) {
        if (own) return missed(error) || back(m, "away");
        if (way.start) await undo(m, true);
        put(m, "waiting", { tries: m.tries - 1, sentAt }); // as if it had never been tried
        return missed(error);
      }
      log("message", error.message);
      put(m, "checking", { sure: Boolean(error.sure), ...(way.start && { sentAt: now() }) });
      return true;
    }
    if (closed || m.state === "dropped") return false;
    const queued = response?.status === "queued";
    if (own && queued) return put(m, "checking", { admitted: true }); // queued in Paseo, not delivered
    return finish(m, m.town && queued && !paseo.isCommand(way.text));
  }

  /**
   * Whether a message whose fate is unknown may go out once more: only if it would be sent now for the first time too, see post. Its card
   * may have changed since, or the player has to be asked first. "there": the agent has it already, so what it says since is no objection.
   */
  async function mayRepeat(m) {
    const over = () => closed || leaving || m.state !== "checking" || paused(m) || doubtAbout(m);
    const agent = !over() && (await paseo.list()).find((agent) => agent.id === m.agentId);
    if (!agent || over()) return false; // Paseo would bring an archived agent back for a message
    if (m.body.decisions && await paseo.arrived(m.agentId, m.id)) return "there";
    const seen = over() ? false : await look(m.agentId, agent, m);
    if (over() || seen === false || (m.body.decisions && seen !== true)) return false;
    return plan(m.path, m.body, m.id, m.answers)?.agentId === m.agentId;
  }
  /** Sends the same again under the same ID. Says how Paseo has it now, whenever it took it, or false when that is not known. */
  async function repeat(m, line) {
    let may = false;
    try {
      may = await mayRepeat(m);
    } catch {
      // Then the conversation tells, in settle. Nothing that failed here is an answer about the message.
    }
    if (may !== true) return may && { queued: false };
    try {
      const { status } = await line.send(m.agentId, m.wire);
      return { queued: Boolean(m.town) && status === "queued" && !paseo.isCommand(m.wire.text) };
    } catch (error) {
      m.sure = Boolean(error.sure);
      return false;
    }
  }
  /** Finds out what became of a message whose sending did not end well. `sure`: Paseo said that it did not take it. */
  async function settle(m, line) {
    const taken = line && await repeat(m, line);
    if (closed || m.state === "dropped") return false;
    if (taken) return finish(m, taken.queued);
    let there;
    try {
      there = !m.agentId ? await started(m)
        : m.path === "send" && paseo.isCommand(m.body.prompt) ? (m.sure || (m.wire && now() - m.sentAt < SETTLE_MS) ? false : null)
        : await paseo.arrived(m.agentId, m.id, ...(m.body.note?.as ? [true] : []));
      away = false;
      if (closed) return false;
      if (there === false && m.admitted) {
        if (now() - m.sentAt < UNREADABLE_MS) return false;
        there = null; // known to have been queued: never send a duplicate
      }
      if (there === false && !m.sure && now() - m.sentAt < SETTLE_MS) return false; // it can still come
      if (there === false && !m.agentId) await undo(m, false);
    } catch (error) {
      if (!m.agentId || paseo.unreachable(error) || now() - m.sentAt < UNREADABLE_MS) return missed(error);
      there = null;
    }
    if (closed || m.state === "dropped") return false;
    if (there) return finish(m);
    if (isOwn(m)) return back(m, there === null ? "unsure" : "refused");
    if (there === null) return put(m, "unsure");
    const cut = m.agentId || m.sure ? {} : { cut: now() };
    if (cut.cut) later();
    if (m.tries >= TRIES) return put(m, "refused", { ...cut, reason: "Paseo did not take it, " + TRIES + " times in a row" });
    put(m, "waiting", cut);
    return !m.sure; // after a plain no, give Paseo a moment
  }

  async function finish(m, queued) {
    await delivered(m);
    return put(m, "delivered", { ...(isOwn(m) ? { own: true } : queued ? { queued: true } : {}), ...(m.body?.comment && { to: m.agentId }) });
  }

  /** A map continuation that has not left cannot follow the old agent to its successor. */
  function withhold(to) {
    for (const m of all.filter((m) => m.to === to && isOwn(m) && m.state === "waiting")) back(m, "changed");
  }

  return {
    /** Takes a message from the player, on disk before this returns. A repeat only tells what became of the first. */
    accept(path, { messageId = randomUUID().replaceAll("-", ""), age = 0, answers, voices, ...body }) {
      const known = find(messageId);
      if (known) {
        const card = commentCard(known);
        // An Undo that reached the server first named no message, only an ID to leave unused.
        if (known.path && (card || body.comment) && card !== body.comment?.id) refuse("That message ID is already in use", 409);
        return { state: known.state, ...(known.body?.comment && { comment: known.body.comment, at: known.at }) };
      }
      if (typeof messageId !== "string" || !ID.test(messageId) || typeof age !== "number" || !(age >= 0) ||
        !(answers == null || (typeof answers === "string" && answers.length <= 200))) refuse("This message is damaged");
      const way = plan(path, body, messageId, answers);
      if (!way) return { state: "dropped" };
      const own = isOurs(body);
      // A version that does not know `resumes` finds this one old, so it asks the player and never sends it by itself.
      const { to, name, town } = way, at = now() - (own ? 2 * MAX_SEND_AGE : age);
      if (!own && (age > MAX_SEND_AGE || at < askBefore)) refuse(age > MAX_SEND_AGE ? WAITED_A_DAY : why, 410);
      hold({ id: messageId, body: way.body });
      const state = way.body.note?.held ? "old" : "waiting";
      all.push({
        id: messageId, path, body: way.body, to, name, town, at, state, reason: state === "old" ? MOVED : null, tries: 0,
        answers: answers === undefined ? way.answers ?? null : answers, voices: spokenIn(voices),
      });
      if (!own) saveOr(() => { all = all.filter((m) => m.id !== messageId); });
      carry(to);
      return { state, ...(way.body.comment && { comment: way.body.comment, at }) };
    },
    /** Takes a message back, also one that never came, so that it cannot come later. */
    drop(id) {
      if (typeof id !== "string" || !ID.test(id)) refuse("This message is damaged");
      const m = find(id);
      if (!m) {
        all.push({ id, state: "dropped", at: now() });
        saveOr(() => { all = all.filter((other) => other.id !== id); });
      } else if (canTakeBack(m.state)) {
        const { body, sentAt } = m;
        put(m, "dropped");
        if (!sentAt) release({ id, body });
      }
      return { state: find(id).state };
    },
    /** Removes the payload as well as retry eligibility, including for servers that know only the dropped receipt. */
    void(id) {
      const m = find(id);
      if (!m || m.state === "delivered" || m.state === "dropped") return m?.returned ?? m?.state;
      const { state, body, sentAt } = m;
      put(m, "dropped", { returned: state });
      if (!sentAt) release({ id, body });
      return state;
    },
    wasVoided: (id) => Boolean(find(id)?.returned),
    /** The player wants an agent to stay where it is, so it is not told to go on. Too late for a message that is just leaving. */
    withhold,
    /** The player wants it sent after all. It goes to the end of the queue, as if written now. */
    again(id) {
      const m = find(id);
      if (!m || !isStuck(m.state)) return { state: m?.state ?? refuse("That message is gone", 404) };
      const order = all;
      all = [...all.filter((other) => other !== m), m];
      try {
        put(m, "waiting", { at: now(), tries: 0 });
      } catch (error) {
        all = order;
        throw error;
      }
      carry(m.to);
      return { state: m.state };
    },
    /** Whether a start of this unit's agent is being settled here. The message may have been written to the agent before. */
    starting: (unitId) => all.some((m) => !m.agentId && (m.to === unitId || m.body?.id === unitId) && (m.state === "sending" || m.state === "checking")),
    /** Whether an agent that a message started came too late to be of use. */
    late: (id) => Boolean(find(id)?.cut) && !["sending", "checking"].includes(find(id).state),
    /** Whether a message like this is on its way already. */
    has: (test) => all.some((m) => OPEN.includes(m.state) && test(m)),
    /** Receipts admitted to Paseo's queue but not yet seen by the agent. */
    queued: (agentId) => all.filter((m) => m.to === agentId && m.queued).map((m) => m.id),
    confirm(ids) {
      if (!ids.length) return;
      const confirmed = all.filter((m) => m.queued && ids.includes(m.id));
      for (const m of confirmed) delete m.queued;
      saveOr(() => { for (const m of confirmed) m.queued = true; });
    },
    /** No message in flight is moved. Old approvals, bound to a specific report, must be looked at again. */
    retarget(town, old, agent) {
      withhold(old);
      const changes = all.flatMap((m) => m.town === town && m.to === old && !m.body?.telegram && !isOwn(m) && !DONE.includes(m.state) &&
        !["sending", "checking"].includes(m.state) ? [[m, { ...m }]] : []);
      if (!changes.length) return;
      for (const [m] of changes) {
        Object.assign(m, { to: agent.id, name: agent.name });
        if (m.path === "send") m.body = { ...m.body, agentId: agent.id };
        m.reason = null; // it was about the conversation with the old one
        if (!m.body.approves && !isForAnother(m.body.decisions ?? [], agent.id)) m.answers = null;
        else if (m.state !== "unsure") Object.assign(m, { state: become("carried", m.state, "refused"), reason: DEPARTED });
      }
      saveOr(() => { for (const [m, before] of changes) Object.assign(m, before); });
    },
    asks: () => all.filter((m) => isStuck(m.state)),
    /** When a message arrived, or undefined. */
    arrivedAt: (id) => all.find((m) => m.id === id && m.state === "delivered")?.at,
    /** What became of a message, or undefined when nobody remembers it. */
    fate: (id) => find(id)?.state,
    /** Restores the card on a delivered receipt from an older version. The body still names the card on waiting messages. */
    restoreCommentReceipts(cardFor) {
      const recipients = new Map(), since = now() - RECEIPT_MS;
      let changed = false;
      for (const m of all) {
        if (m.state !== "delivered" || m.path !== "send" || m.at <= since || typeof m.to !== "string" || !m.to) continue;
        const card = cardFor(m.id), stored = commentCard(m);
        if (!card || (stored && stored !== card)) continue;
        recipients.set(m.id, m.to);
        if (!stored) {
          m.commentOn = card;
          changed = true;
        }
      }
      if (changed) try {
        save();
      } catch {
        // The association can be rebuilt from the same files at the next start. The next save will try again.
      }
      return recipients;
    },
    /** Who got this comment, or where the map tried to send it and the transcript can confirm it. */
    commentRecipient(id, card, accepted) {
      const m = find(id), stored = commentCard(m);
      if (!m) return null;
      // An older version can finish a request comment already accepted by this one, but cannot take a new one itself.
      if (m.state === "delivered") return stored === card || (!stored && accepted && m.path === "send") ? m.to : null;
      return stored === card && ["sending", "checking", "unsure"].includes(m.state) ? m.agentId : null;
    },
    /** The player's own direct words, also when the transcript arrives ahead of the delivery receipt. */
    directText(id, to) {
      const m = find(id), b = m?.body;
      if (m?.to === to && m.path === "send" && m.sentAt != null && b && !isOwn(m) &&
          !b.note && !b.approves && !b.generated && !b.comment && !b.decisions && !b.telegram) return b.prompt;
    },
    /** Whether a signed line in this conversation was a map order, not a note. */
    wasOrder: (id, to) => { const m = find(id); return m?.path === "order" && m.to === to; },
    /** The same with the reason: { state, reason }. */
    told: (id) => find(id) && { state: find(id).state, reason: find(id).reason ?? null },
    /** What the player wrote, for the page. */
    view: () => all.filter((m) => !isOwn(m) && (m.state === "delivered" ? now() - m.at < SHOWN_MS : m.state !== "dropped"))
      .map((m) => {
        const { id, path, to, name, town, at, state, body = null, reason = null, answers = null, voices = [] } = m, why = isPaused(m);
        return { id, path, to, name, town, at, state, body: body?.telegram ? { agentId: body.agentId, prompt: body.telegram.text, fromTelegram: true } : body,
          answers, voices, reason: full && OPEN.includes(state) ? DISK : typeof why === "string" ? why : reason };
      }),
    full: () => full,
    /** The file that could not be read, until the player has seen it: { name, at }. */
    damaged: () => damaged,
    understood() {
      const was = damaged;
      damaged = null;
      saveOr(() => { damaged = was; });
    },
    start: kick,
    async settled() {
      while (lanes.size) await Promise.all(lanes.values());
    },
    /** Sends nothing more. What is being sent right now still ends, and what came of it is kept. */
    leave() {
      leaving = true;
      clearTimeout(timer);
    },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
