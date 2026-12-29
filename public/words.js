// Compares what was said with what was written. The server decides with it what may be deleted, so when in doubt it says no.
import { withoutFillers } from "./fillers.js";

const ENOUGH = 0.9; // of all the words that were said
const RUN = 2; // so many words in a row are hardly a coincidence, once a text is known to come from there

// Notes and drafts from before filler removal can stand on either side of the comparison.
const wordsOf = (text) => withoutFillers(text).normalize("NFC").replaceAll("’", "'").toLowerCase().match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];

/** How many words two lists have in common in the same order: the length of their longest common subsequence. */
function inOrder(a, b) {
  const numbers = new Map();
  const number = (word) => numbers.get(word) ?? (numbers.set(word, numbers.size), numbers.size - 1);
  const wanted = Int32Array.from(b, number), row = new Uint32Array(b.length + 1);
  for (const word of a) {
    const mine = number(word);
    for (let j = 0, corner = 0; j < wanted.length; j++) {
      const above = row[j + 1];
      row[j + 1] = wanted[j] === mine ? corner + 1 : Math.max(above, row[j]);
      corner = above;
    }
  }
  return row[b.length];
}
/** Whether nearly all of what was said is in a text, in its order. The player may have corrected a word here and there. */
export function holds(text, said) {
  const wanted = wordsOf(said), there = wordsOf(text), enough = ENOUGH * wanted.length;
  return wanted.length > 0 && there.length >= enough && inOrder(wanted, there) >= enough;
}
/**
 * Stronger proof for immediate deletion: a single passage with both ends intact and at most one word substituted in ten.
 * A short or sparse transcript is not reliable proof, even when it matches exactly.
 */
export function certain(text, said, seconds) {
  const wanted = wordsOf(said), n = wanted.length;
  if (n < 3 || n + 2 < seconds || new Set(wanted).size < 3) return false;
  const there = wordsOf(text);
  if (there.length < n) return false;
  const edits = Math.floor(n / 10);
  if (!edits) return ` ${there.join(" ")} `.includes(` ${wanted.join(" ")} `);
  for (let at = 0; at <= there.length - n; at++) {
    if (there[at] !== wanted[0] || there[at + n - 1] !== wanted[n - 1]) continue;
    let differences = 0, i = 0;
    for (; i < n; i++) if (there[at + i] !== wanted[i] && ++differences > edits) break;
    if (i === n) return true;
  }
  return false;
}
/** Whether some of what was said is in a text: a few words in a row, or all when there are no more. */
export function touches(text, said) {
  const wanted = wordsOf(said), there = " " + wordsOf(text).join(" ") + " ", run = Math.min(RUN, wanted.length);
  return run > 0 && wanted.some((_, i) => i + run <= wanted.length && there.includes(" " + wanted.slice(i, i + run).join(" ") + " "));
}
