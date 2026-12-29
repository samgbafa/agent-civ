// reads: nothing
// Whether a text that was written again says something new, or the same in other words. It compares sentence by sentence and
// understands none of it, so in doubt the answer is yes: who sees too much is better off than who misses something.
import { bare } from "./public/hud/said.js";

const SMALL = new Set("the and that this with from have has had was were are for you your our their they them its into onto over than then there here when where which while will would could should can may might been being but not all any some one also just only very more most still now yet already too".split(" "));
const EXACT = /https?:\/\/[^\s)>\]]+|`[^`\n]+`|[\p{L}\d_./~:-]*\d[\p{L}\d_./~%:-]*/gu; // addresses, code, and what has a number in it
const CLOCK = /^\d{1,2}[:.]\d\d$/; // when it was written is no news
const NOT = /\b(?:no|not|never|none|nobody|nothing|neither|nor|without|cannot|fail(?:s|ed|ure)?|refus(?:es|ed|al))\b|n['’]t\b/i;
const ALIKE = 0.5; // how much of two sentences has to be the same words
const HALVES = 0.6; // and how much of each half, when a sentence was made into two
const MOST = 200; // sentences. Longer texts are only compared letter by letter

const clean = (word) => word.toLowerCase().replace(/^[^\p{L}\d]+|[^\p{L}\d%]+$/gu, "");
const stem = (word) => word.replace(/(?:ing|edly|ed|ly|es|s|e)$/, "");
const wordsOf = (text) => new Set((text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).filter((w) => !SMALL.has(w)).map(stem));
const exactIn = (text) => (text.match(EXACT) ?? []).map(clean).filter((w) => w && !CLOCK.test(w));
/** Its sentences, rows and items, without titles. */
const sentencesOf = (text) => text.split("\n").filter((line) => !/^\s*(?:#|\*\*[^*]+\*\*:?\s*$|\|?[\s:|-]+$)/.test(line))
  .flatMap((line) => bare(line).split(/(?<=[.!?…])\s+/)).map((s) => s.trim()).filter(Boolean);
const shared = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
/** How alike two sets of words are, from 0 to 1. */
const alike = (a, b) => (a.size && b.size ? (2 * shared(a, b)) / (a.size + b.size) : 0);
/** Each sentence, and each two in a row, because one can be made of two. parts: the words of each. */
function unitsOf(sentences) {
  const all = sentences.map((s) => ({ words: wordsOf(s), not: NOT.test(s) }));
  return all.flatMap((s, n) => {
    const before = all[n - 1], one = { from: n, to: n, ...s, parts: [s.words] };
    return before ? [one, { from: n - 1, to: n, words: new Set([...before.words, ...s.words]), not: before.not || s.not, parts: [before.words, s.words] }] : [one];
  });
}

export function saysMore(before, after) {
  const had = before.toLowerCase(), numbers = new Set(exactIn(before));
  if (exactIn(after).some((w) => !numbers.has(w) && !had.includes(w))) return true;
  const earlier = sentencesOf(before), said = sentencesOf(after), found = new Set();
  if (earlier.length > MOST || said.length > MOST) return before !== after;
  const old = unitsOf(earlier);
  for (const { from, to, words, not, parts } of unitsOf(said))
    if (old.some((o) => o.not === not && alike(o.words, words) >= ALIKE && (parts.length < 2 || parts.every((p) => shared(p, o.words) >= HALVES * p.size)))) for (let n = from; n <= to; n++) found.add(n);
  return said.some((s, n) => !found.has(n) && wordsOf(s).size > 0);
}
