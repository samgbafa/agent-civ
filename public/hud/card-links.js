// The links that the player needs for a decision. They stand on the card itself, so nobody has to open its details for one. Touches no page.
import { addressAt } from "./addresses.js";

export const MOST_LINKS = 3; // on a card. More of them stay in its text
const MARK = String.raw`^\s*(?:(?:[-*+•]|\d+[.)])\s+)?`;
const NAMED = new RegExp(MARK + String.raw`(\*\*|__)?link(?::\1|\1:)\s*(\S.*)$`, "i");
const WORDS = /^\[((?:[^[\]]|\[[^[\]]*\])+)\]\(\s*(?:<([^<>\s]+)>|((?:[^\s()<>]|\([^\s()]*\))+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/; // [words](address "title")
const tidy = (words) => words.replace(/\*\*|`/g, "").trim();
const siteOf = (address) => new URL(address).host;
/** The link that a text begins with, and what follows it: { words, address, rest }. words: null when only the address stands there. Null for anything but a web page. */
export function linkAt(text) {
  const [all, words, long, short] = WORDS.exec(text) ?? [];
  if (all) return /^https?:/i.test(long ?? short) && URL.canParse(long ?? short) ? { words: tidy(words) || null, address: long ?? short, rest: text.slice(all.length) } : null;
  const at = text[0] === "<" ? 1 : 0, found = /^<?https?:/i.test(text) && addressAt(text, at);
  return found ? { words: null, address: found.address, rest: text.slice(found.end).replace(/^>/, "") } : null;
}
const noteOf = (rest) => rest.replace(/^(?:\*\*|__)?[\s.,;:!—–-]*/, "").trim().replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) || null;

/** A line "Link: [words](https://…) more" as { words, address, note }, or null. note: what stands behind the link, such as a code to type there. */
export function linkIn(line) {
  const link = linkAt((NAMED.exec(line)?.[2] ?? "").replace(/^(\*\*|__)(\[.*\)|<?https?:\S+?)\1/, "$2"));
  return link && { words: link.words ?? "Open " + siteOf(link.address), address: link.address, note: noteOf(link.rest) };
}
/** The links that lines name, as linesOf in pyramid.js has them. The same address counts once. */
export function linksIn(lines) {
  const links = new Map();
  for (const [line, code] of lines) {
    const link = code ? null : linkIn(line);
    if (link && !links.has(link.address) && links.size < MOST_LINKS) links.set(link.address, link);
  }
  return [...links.values()];
}
/** The same lines without those that name one of these links. */
export const withoutLinks = (lines, links) => (links.length ? lines.filter(([line, code]) => code || !links.some((l) => l.address === linkIn(line)?.address)) : lines);

const OPENING = /^(?:open|go to|visit|approve|tap|sign in|log in)(?:\s(?:(?!\b(?:is|are|was|were|has|have)\b)[^.!?:]){0,24})?\s$/i; // what stands before a link that is to be opened
const CALLED = /^[^.!?:]{0,40}\b(?:sign[- ]?in|log[- ]?in|approv\w*|link)\b[^.!?:]{0,20}:\s*$/i; // or what it is
const LONG = 160;
/**
 * The link that an agent put first under its details because there was no other place for it, or null. Only when the first line is made of
 * it, or tells the player to open it: a link to evidence stays where it is.
 */
export function firstLink(details) {
  const line = details.slice(0, 4000).trimStart().split("\n", 1)[0].replace(new RegExp(MARK), "").replace(/^(?:\*\*|__)(?=\S)/, ""), at = line.search(/!?\[[^\]]*\]\(|<?https?:\/\//i);
  const link = at >= 0 ? linkAt(line.slice(at)) : null, before = line.slice(0, at), alone = link && !noteOf(link.rest);
  if (!link) return null;
  if (OPENING.test(before)) return { words: before + (link.words ?? siteOf(link.address)), address: link.address, note: link.rest.length <= LONG ? noteOf(link.rest) : null };
  if (!alone || (before && !CALLED.test(before))) return null;
  return { words: link.words ?? (before ? before.replace(/:\s*$/, "") : "Open " + siteOf(link.address)), address: link.address, note: null };
}
