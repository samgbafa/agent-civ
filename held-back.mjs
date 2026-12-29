// reads: nothing
// Feedback that a check held back because it looks like an attack on agents. The player goes through it by hand. The check is a
// program of its own, and this is the only place that starts it. A text it shows goes into the one answer to the player's page.
// It is never logged, kept or put into an error here, and no agent hears it from the map.
import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { CHECK_FAILED, HELD_ID, HOLD, LONGEST, TEXT_CHANGED } from "./public/hud/held-rules.js";
import { reveal } from "./public/hud/held-text.js";
import { leashed } from "./leash.mjs";
import { Refusal, refuse } from "./refusal.mjs";

const PATIENCE_MS = 70_000; // it gives itself 62 s, for its lock and for the feedback site or GitHub. The page waits a little longer, see HELD_MS in link.js
const MOST = 64 * 1024 * 1024; // bytes of JSON. All of it is read, so that what is too long to show still has its sum and can be dropped
const FRESH_MS = 5000; // several pages that ask at once start one program
const SUM = /^[0-9a-f]{64}$/;
const CODES = ["changed", "decided", "unknown", "busy", "failed", "gone"]; // gone: the original surely does not exist any more
const NO_SUM = "-"; // stands for the sum when there is no text to have one
const KINDS = ["report", "issue"];

/** Says only what kind of trouble it was: a code of the check, or `ended` for a session that did. What the program said can hold the stranger's words. */
class Trouble extends Error {
  constructor(code) {
    super("The check of feedback: " + code);
    this.code = code;
  }
}
function parsed(text) {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null; // the message of this error would quote the text
  }
}
const time = (at) => { const ms = typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) : NaN; return Number.isSafeInteger(ms) && ms > 0 ? ms : null; };
const isHold = (hold) => typeof hold === "string" && HOLD.test(hold);
const about = ({ id, hold, kind, heldAt }) => ({ id, hold, kind: KINDS.includes(kind) ? kind : null, heldAt: time(heldAt) });

const MOST_WAITING = 8; // calls
/**
 * One call at a time: the program locks its records while it is at work, and would refuse the second one.
 * @param {{file:string, patience?:number, most?:number}} options file: the program, by its full path. No request can name another one.
 *   most: bytes of an answer
 */
export function openCheck({ file, patience = PATIENCE_MS, most = MOST }) {
  if (!isAbsolute(file)) throw Error("Name the check of feedback by its full path");
  let last = Promise.resolve(), waiting = 0;
  /** alive: whether whoever asked may still do so, looked at right before the program starts. */
  function run(args, alive = () => true) {
    if (waiting >= MOST_WAITING) return Promise.reject(new Trouble("busy"));
    waiting++;
    const mine = last.then(async () => {
      if (!(await installed())) throw new Trouble("failed");
      if (!alive()) throw new Trouble("ended");
      return start(args);
    });
    last = mine.catch(() => {}).then(() => { waiting--; });
    return mine;
  }
  async function start(args) {
    // It gets nothing of the app's environment but these.
    const { code, out } = await leashed(process.execPath, [file, ...args], { cwd: dirname(file), env: { HOME: homedir(), PATH: "/usr/local/bin:/usr/bin:/bin" }, patience, most }).done;
    const said = parsed(out);
    if (code === 0 && said && !said.error) return said;
    throw new Trouble(CODES.includes(said?.code) ? said.code : "failed");
  }
  /** A link counts, because it is the same user who puts it there. A pipe does not, nor what others could write, itself or by its folder. */
  async function installed() {
    try {
      const real = await realpath(file), infos = await Promise.all([real, dirname(real), dirname(file)].map((path) => stat(path)));
      const ours = ({ uid, gid, mode }) => uid === process.getuid() && !(mode & 0o002) && (!(mode & 0o020) || gid === process.getgid());
      if (infos[0].isFile() && infos.every(ours)) return true;
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return false;
    }
    throw new Trouble("failed");
  }
  const showing = new Map(); // ID -> the call under way, for all who ask meanwhile
  return {
    installed,
    /** What waits, oldest first, without a word that a stranger could have written. odd: how many entries are not as agreed on. */
    async list(alive) {
      const { items } = await run(["list"], alive);
      if (!Array.isArray(items)) throw new Trouble("failed");
      const good = items.filter((it) => it && typeof it.id === "string" && HELD_ID.test(it.id) && isHold(it.hold));
      return { items: good.map(about), odd: items.length - good.length };
    },
    /** All of a text, or none of it: `text` is null when it is too long to be shown. why: what speaks against letting it through, or null. */
    async show(id, alive) {
      if (!showing.has(id)) showing.set(id, run(["show", id], alive).finally(() => showing.delete(id)));
      const it = await showing.get(id), { text, sha256, reason } = it;
      if (it.id !== id || !isHold(it.hold) || typeof text !== "string" || !SUM.test(sha256)) throw new Trouble("failed");
      const { codes, why } = text.length > LONGEST ? {} : reveal(text);
      return {
        ...about(it), ...(text.length > LONGEST ? { text: null, codes: null, why: "It is too long." } : { text, codes, why:
          // Otherwise a worker might get to read something else than the player did.
          createHash("sha256").update(text).digest("hex") === sha256 ? why : "The map could not confirm that this is letter for letter what a worker would read." }),
        length: text.length, sha256, reason: typeof reason === "string" ? reason.slice(0, 300) : "",
        url: typeof it.url === "string" && it.url.length <= 2000 ? it.url : null, // the page decides what it does with it, see originalOf
      };
    },
    async decide(id, decision, sha256, hold, alive) {
      const done = await run(["decide", id, decision, sha256, hold], alive);
      if (done.id !== id || done.decision !== decision) throw new Trouble("failed");
    },
  };
}

const MOST_KNOWN = 1000, NOT_VOUCHED = "The map could not confirm that you can read what a worker would";
const MEANS = { pass: "a worker may read it", drop: "closed without a ticket" };
/**
 * What the signed-in player's page can do with it, see /api/held in app.mjs. Nothing else on the map gets to it.
 * @param {{check:object, governor:()=>{id:string, name:string, town:string}|null, messages:object, written:(text:string)=>string, sendable:(body:object, id:string)=>void, log?:Function, fresh?:number}} options
 * governor: who gets what the player writes about one. written and sendable refuse words that cannot go to them. fresh: ms
 */
export function openHeldBack({ check, governor, messages, written, sendable, log = console.error, fresh = FRESH_MS }) {
  let latest = null, bad = null; // latest: { at, answer }, the look that others share
  const readable = new Set(); // what went to a page and can be let through: ID, hold and sum
  const keyOf = (id, hold, sha256) => [id, hold, sha256].join(" ");
  const codeOf = (error) => (error instanceof Trouble ? error.code : "failed");
  /** Says once that the check is in trouble, not at every look. */
  function noted(code, what) {
    if (code !== bad && code) log("held-back feedback", `${what}: ${code}`);
    bad = code;
  }
  async function look(alive) {
    try {
      if (!(await check.installed())) return { state: "none" };
      const found = await check.list(alive);
      noted(null);
      return { state: "ok", ...found };
    } catch (error) {
      const code = codeOf(error);
      if (["busy", "ended"].includes(code)) return { state: "busy" }; // its hourly round is under way, or somebody signed out. The page asks again
      noted(code, "list");
      return { state: "failed" }; // nobody knows how many there are, and that is not none
    }
  }
  const idOf = (id) => (typeof id === "string" && HELD_ID.test(id) ? id : refuse("That is no ID of held-back feedback"));
  async function show({ id }, { alive } = {}) {
    idOf(id);
    try {
      const { text, ...it } = await check.show(id, alive);
      if (text === null) return { state: "long", ...it };
      if (it.why === null) {
        if (readable.size >= MOST_KNOWN) readable.delete(readable.values().next().value);
        readable.add(keyOf(id, it.hold, it.sha256));
      }
      return { state: "ok", ...it, text };
    } catch (error) {
      const code = codeOf(error);
      if (code === "failed") noted(code, "show");
      if (code === "gone") return { state: "lost" };
      return { state: ["decided", "unknown"].includes(code) ? "gone" : ["busy", "ended"].includes(code) ? "busy" : "failed" };
    }
  }
  /**
   * Whether what the player read is what a worker would get. After a restart of the app nobody remembers, so it looks once more. A
   * hold that does not wait any more is for the check to say: it never lets another one through in its place.
   */
  async function vouched({ id, hold, sha256 }, auth) {
    if (readable.has(keyOf(id, hold, sha256))) return true;
    const it = await show({ id }, auth);
    if (it.state === "gone" || (it.hold && it.hold !== hold)) return true;
    if (["busy", "failed"].includes(it.state)) throw new Trouble(it.state);
    if (it.sha256 !== sha256) throw new Trouble("changed"); // also when its original is lost
    return readable.has(keyOf(id, hold, sha256));
  }
  return {
    async list(body, { alive } = {}) {
      if (!latest || performance.now() - latest.at > fresh) latest = { at: performance.now(), answer: look(alive) };
      return { ...(await latest.answer), to: governor() };
    },
    show,
    /**
     * Settles one hold, for exactly the text that the player had on the screen, and then sends the governor what they wrote with it. Whoever
     * asks the same again gets the same: the check knows what it has decided, and the message goes by its ID. alive: whether the session still stands
     */
    async decide({ id, hold, decision, sha256, text = null, messageId, voices }, { alive } = {}) {
      idOf(id);
      if (!Object.hasOwn(MEANS, String(decision))) refuse("Choose to let it through or to drop it");
      if (typeof sha256 !== "string" || !(SUM.test(sha256) || (sha256 === NO_SUM && decision === "drop")) || !isHold(hold)) refuse("Reload the page before you decide", 409);
      const to = text !== null && (governor() ?? refuse("Nobody is there who could read your words", 409));
      const words = to && written(text), letter = (said) => ({ agentId: to.id, prompt: `${said}\n\n${words}` });
      const settled = `Held-back feedback ${id}. My decision: ${decision} (${MEANS[decision]}).`;
      if (to) {
        if (messages.fate(messageId)) return { outcome: "done" };
        sendable(letter(settled), messageId); // before anything is settled
      }
      let outcome = "done";
      try {
        if (decision === "pass" && !(await vouched({ id, hold, sha256 }, { alive }))) refuse(NOT_VOUCHED, 409);
        await check.decide(id, decision, sha256, hold, alive);
      } catch (error) {
        if (error instanceof Refusal) throw error;
        const code = codeOf(error);
        if (code === "ended") refuse("Your session ended.", 401); // the choice waits on its page
        if (["changed", "gone"].includes(code)) refuse(TEXT_CHANGED, 409);
        if (code === "busy") refuse("The check is busy", 503); // the page tries again by itself
        if (!["decided", "unknown"].includes(code)) {
          noted(code, "decide");
          refuse(CHECK_FAILED, 409); // the page keeps the choice, and the player tries again
        }
        outcome = "decided";
      } finally {
        latest = null;
      }
      if (to) messages.accept("send", { messageId, answers: null, voices,
        ...letter(outcome === "done" ? settled : `Held-back feedback ${id} was decided already when I chose: ${decision} (${MEANS[decision]}). My choice changed nothing.`) });
      return { outcome };
    },
  };
}
