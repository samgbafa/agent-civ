// Reads a conversation back from a place in it, a page at a time. Paseo keeps all of it, also what its agent has long forgotten.
import { forReading, isRest, wordsIn } from "./bridge.mjs";
import { reach } from "./paseo-line.mjs";
import { refuse } from "./refusal.mjs";

const COUNT = 40, LETTERS = 60_000; // how much goes to the player's device at once
const ENTRIES = 200; // Paseo's own page. Most entries are tool calls
const SEARCH = 25; // so many of them are looked through for a message that is still on the page
const PATIENCE_MS = 2500; // then what was found goes out, however little it is
const LIFE_MS = 20_000, LONGEST = 100 * 1024 * 1024; // the longest that Paseo sends
const TIME_MS = 5000; // how long to look for the time of one call, all pages together
const PLACE = /^@(\d{1,15}):([!-~]{1,200})$/;

/** A line to the conversation of an agent. page gives the entries before a place in it, or the last ones. */
async function open(id, life) {
  const daemon = await reach(AbortSignal.timeout(life), { client: "history", permissions: ["workspace.read"], longest: LONGEST });
  let limit = ENTRIES;
  return {
    async page(cursor) {
      while (true) {
        const got = await daemon.request("fetch_agent_timeline", { agentId: id, direction: cursor ? "before" : "tail", ...(cursor && { cursor }), limit, projection: "projected" });
        if (/too large/i.test(got.error) && limit > 1) limit = Math.ceil(limit / 4);
        else if (got.error || !Array.isArray(got.entries) || (got.hasOlder && !got.startCursor)) throw Error("Paseo could not read the conversation back");
        else if (got.reset || got.staleCursor || got.gap) refuse("Paseo has put this conversation in order anew", 409);
        else return got;
      }
    },
    close: () => daemon.close(),
  };
}

/** Full-fidelity search for a pending reply's anchor, even beyond the CLI's normal tail. Tool output is not needed here. */
export async function transcriptTo(id, holds, reaches) {
  const line = await open(id, LIFE_MS);
  try {
    let cursor;
    const pages = [], seen = [];
    do {
      const got = await line.page(cursor);
      const entries = got.entries.map(({ item }) => item?.type === "tool_call" && !item.agentMessage && !String(item.callId).startsWith("paseo-")
        ? { type: item.type, callId: item.callId } : item);
      pages.push(entries);
      seen.push(...wordsIn(entries, holds).messages);
      cursor = got.hasOlder && got.startCursor;
    } while (cursor && !reaches(seen));
    return wordsIn(pages.reverse().flat(), holds).messages;
  } finally { line.close(); }
}

/**
 * When Paseo last wrote something about a tool call, or null when that is not among the last `most` entries. For one that was moved to the
 * background, that is when this happened. Reading an OMP conversation in anew, Paseo takes the times from OMP's own file, so an old call stays old.
 * since: nobody needs to know more exactly how old a call is that began before. Then this gives a time before `since` at which it had begun.
 */
export async function writtenAt(id, callId, { since, most }) {
  const line = await open(id, TIME_MS);
  try {
    for (let seen = 0, cursor; seen < most;) {
      const { entries, startCursor, hasOlder } = await line.page(cursor);
      const call = entries.findLast(({ item }) => item?.callId === callId), at = Date.parse(call?.timestamp);
      if (call) return Number.isNaN(at) ? null : at;
      // It stands before all of these, so it began before any of them was written.
      const early = entries.map((e) => Date.parse(e.timestamp)).find((time) => time < since);
      if (early !== undefined) return early;
      if (!hasOlder) break;
      seen += entries.length;
      cursor = startCursor;
    }
    return null;
  } finally {
    line.close();
  }
}

/**
 * What was said before a place in a conversation, oldest first: { messages, before, whole }. Messages are like those of
 * activity in bridge.mjs, with `at`, when Paseo heard them.
 * @param before the key of a message, or what the page after this one gave as `before`
 * before (returned) is null when there is nothing older. Then `whole` tells whether the conversation begins here, or whether Paseo
 * does not have its beginning.
 */
export async function older(id, before, holds, { count = COUNT, letters = LETTERS, now = () => performance.now(), leaveOut } = {}) {
  const [, seq, epoch] = PLACE.exec(before) ?? [], start = now();
  const line = await open(id, LIFE_MS);
  try {
    let cursor = seq && { epoch, seq: Number(seq) }, sought = !cursor, pages = 0, got, entries = [], found = []; // found: { m, seq }
    const size = () => found.reduce((sum, { m }) => sum + m.text.length, 0);
    do {
      got = await line.page(cursor);
      cursor = got.startCursor;
      // All of them at once, because a message can begin on one page and go on on the next.
      entries = [...got.entries.map(({ item, timestamp, seqStart }) => ({ ...item, at: Date.parse(timestamp), seq: seqStart })), ...entries];
      let { messages: said } = wordsIn(entries, holds);
      if (!seq) {
        const at = said.findLastIndex((m) => m.key === before);
        if (at < 0) {
          if (!got.hasOlder || ++pages >= SEARCH) refuse("This place in the conversation is not there any more", 409);
          continue;
        }
        sought = false;
        said = said.slice(0, at);
      }
      found = forReading(said, leaveOut).map((m, n) => ({ m, seq: said[n].seq }));
    } while (sought || (got.hasOlder && found.length < count && size() < letters && now() - start < PATIENCE_MS));
    const least = got.hasOlder && isRest(got.entries) && found.length > 1 ? 1 : 0; // the first can lack its beginning
    let from = found.length, room = letters;
    while (from > least && found.length - from < count && room > 0) room -= found[--from].m.text.length;
    const next = from > 0 ? { seq: found[from].seq, epoch: got.epoch } : got.hasOlder ? cursor : null, first = got.entries[0]?.item;
    return {
      messages: found.slice(from).map(({ m }) => m),
      before: next && `@${next.seq}:${next.epoch}`,
      ...(!next && { whole: !first || first.type === "user_message" || Boolean(first.agentMessage) }),
    };
  } finally {
    line.close();
  }
}
