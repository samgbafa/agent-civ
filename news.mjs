// Tells open pages that the state has changed. A page has a line to the server for that, and then asks for what is new to it.
import { randomBytes } from "node:crypto";
import { Refusal } from "./refusal.mjs";

const LOOK_MS = 1000; // how often to look whether something has changed, while a page has a line
const BEAT_MS = 20_000; // a line is never silent for longer, so that both ends know it is there. See SILENCE in public/hud/news.js
const MOST = 32;
/** What a page on a thin line asks for before the rest: the cards, and what became of the messages. */
const CARDS = new Set(["decisions", "approvals", "reports", "messages", "comments", "requestComments", "grouped", "timedLater", "votes"]);
/** What changes all the time while agents work. It goes along with other news, or with the next beat. */
const QUIET = /"(?:updatedAt|lastAt|saidAt|line)":(?:"(?:[^"\\]|\\.)*"|[^,}]*),?/g;

/** @param {{state:()=>Promise<object>, log?:Function, lookMs?:number, beatMs?:number, now?:()=>number}} options state: as a page gets it. `now` is no news */
export function openNews({ state, log = console.error, lookMs = LOOK_MS, beatMs = BEAT_MS, now = () => performance.now() }) {
  const run = randomBytes(4).toString("hex"); // after a restart, everything is new to every page
  const parts = new Map(); // name -> its JSON, the same without what is quiet, and since when it is so
  const lines = new Set();
  let n = 0, looking = null, timer, told = 0;
  const at = () => run + "." + n;
  const knows = (since) => /^\w+\.\d+$/.test(since) && since.startsWith(run + ".") && Number(since.split(".")[1]) <= n;

  function tell() {
    told = now();
    for (const line of lines) line.say("at", at());
  }
  /** Compares a state with the one before. */
  function take(state) {
    let loud = false;
    const changed = Object.entries(state).filter(([name, value]) => name !== "now" && value !== undefined).flatMap(([name, value]) => {
      const text = JSON.stringify(value), old = parts.get(name);
      if (old?.text === text) return [];
      const gist = text.replace(QUIET, "");
      loud ||= gist !== old?.gist;
      return [[name, { text, gist }]];
    });
    if (!changed.length) return;
    n++;
    for (const [name, part] of changed) parts.set(name, { ...part, n });
    if (loud) tell();
  }
  const look = () => (looking ??= state().then(take).catch((error) => log("news", error.message)).finally(() => { looking = null; }));
  function next() {
    clearTimeout(timer);
    if (lines.size) timer = setTimeout(async () => {
      for (const line of lines) line.check();
      if (lines.size) await look();
      if (now() - told >= beatMs) tell();
      next();
    }, lookMs).unref();
  }

  return {
    /** Whether a page can be told only what is new since the state that it has. */
    knows,
    /**
     * One shared cursor. A page may skip trade history, then ask for all of that field even if it hasn't changed.
     * only: "cards" gives those parts alone, and says `partial`. cards: up to where the page has them, when that is further than the rest.
     * whole: names of parts that it needs all of, because its copy leaves something out.
     */
    answer(state, since, trades, { only = null, cards = null, whole = [] } = {}) {
      take(state);
      const numberOf = (mark) => Number(mark.split(".")[1]), known = knows(since), from = known ? numberOf(since) : 0, fromCards = knows(cards) ? numberOf(cards) : from;
      const some = [];
      for (const [name, { text, n }] of parts) {
        if (only === "cards") {
          if (name === "land") some.push(`,"land":${text}`); // do not draw cards on a copy of another map
          if (!CARDS.has(name)) continue;
        }
        if (name === "trades" ? trades !== "omit" && (trades === "all" || n > from) : n > (CARDS.has(name) ? fromCards : from) || whole.includes(name)) some.push(`,${JSON.stringify(name)}:${text}`);
      }
      return `{"at":"${at()}","now":${state.now}${known ? `,"since":"${since}"` : ""}${only === "cards" ? ',"partial":true' : ""}${some.join("")}}`;
    },
    /** The app is about to restart. */
    leave() {
      for (const line of lines) line.say("leaving");
    },
    /** Something was done just now, so there may be something to say. */
    stir() {
      if (lines.size) look();
    },
    /** Opens a line. Each thing it says is a line of JSON: ["at", "<which state there is now>"]. It ends with the session. */
    async open(res, { alive = () => true, watch = () => () => {} } = {}) {
      if (lines.size >= MOST) throw new Refusal(429, "Too many pages are open.");
      res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no", "Cache-Control": "no-store, no-transform" });
      res.flushHeaders();
      const end = () => {
        if (!lines.delete(line)) return;
        off();
        res.end();
      };
      const line = {
        say: (...words) => { res.write(JSON.stringify(words) + "\n"); },
        check: () => { if (!alive()) end(); },
      };
      const off = watch(end);
      lines.add(line);
      res.once("close", end);
      await look();
      if (lines.has(line)) line.say("at", at());
      next();
    },
  };
}
