// Where the reading of a conversation stopped, and how that place is found again. Paseo can give its messages new IDs when it
// starts again, and some have none. So a place is what was said there and before it: a trail of [key, print], oldest first.
// Only the agent's words and the player's are in it, because the one read that reaches any distance brings no others.

import { createHash } from "node:crypto";

const RUN = 5; // as many messages in a row have to be the same where no ID says so
export const TRAIL = 8; // as long as that takes, with some to spare

const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 24);
const prints = new WeakMap();
/** The same for the same words, whatever Paseo calls them. */
export const printOf = (m) => prints.get(m) ?? prints.set(m, hash(m.role + (m.mark ?? "") + m.text.replace(/\s+/g, " ").trim())).get(m);
/** Paseo had no ID for it, so bridge.mjs made one of its text. Two that say the same have the same one. */
export const isLoose = (m) => m.key === hash(m.text);

const own = (m) => !m.from;
export const trailOf = (messages, length) => messages.filter(own).slice(-length).map((m) => [m.key, printOf(m)]);

/**
 * The number of the last message that has been read, or null when the trail does not lead into these messages. A message
 * that has another text now has to be read again, so it does not count. renamed gets [old key, new key] for those that were renamed.
 */
export function placeOf(messages, trail, renamed) {
  const said = messages.flatMap((m, n) => (own(m) ? [n] : [])), last = trail.length - 1;
  if (last < 0) return null;
  const same = (i, t) => i >= 0 && t >= 0 && (trail[t][1] === undefined || printOf(messages[said[i]]) === trail[t][1]);
  const run = (i) => { let n = 0; while (n < RUN && same(i - 1 - n, last - 1 - n)) n++; return n; }; // what matches before it
  const named = said.findLastIndex((n, i) => messages[n].key === trail[last][0] && !isLoose(messages[n]) && (same(i, last) || !last || run(i) > 0));
  if (named >= 0) return same(named, last) ? said[named] : said[named] - 1;
  if (trail[last][1] === undefined) return null; // from the version before, which noted the ID alone
  const alike = said.findLastIndex((_, i) => same(i, last) && run(i) >= Math.min(RUN - 1, last));
  if (alike < 0) return null;
  for (let n = 0; same(alike - n, last - n); n++) if (messages[said[alike - n]].key !== trail[last - n][0]) renamed?.push([trail[last - n][0], messages[said[alike - n]].key]);
  return said[alike];
}
