// A card from the top down: what is asked, why in a few lines, the details, and what was said after it. The page draws with
// these, and the server quotes with them what the player had on the screen, so that the two never differ.
import { contextText, planParts, withoutFallback } from "./standing.js";
import { withoutQuestions } from "./grouped.js";
import { firstLink, linksIn, withoutLinks } from "./card-links.js";

/** Letters that can be read in passing, between other cards. */
export const SHORT = 800;
const LEAD = 400; // how long the first lines of a text can be that nobody has parted
const DETAILS = /^\s*(\*\*|__)details:?\1:?\s*$/i;
const FENCE = /^\s*(`{3,}|~{3,})/;
/** The lines of a text, each with whether it is code: [[line, isCode]]. A fence that nobody closes runs to the end. */
export function linesOf(text) {
  let fence = null;
  return text.split("\n").map((line) => {
    const mark = FENCE.exec(line)?.[1], was = fence;
    if (fence) fence = mark?.[0] === fence[0] && mark.length >= fence.length && line.trim() === mark ? null : fence;
    else if (mark) fence = mark;
    return [line, Boolean(was || mark)];
  });
}
const isProse = (block) => !/^\s*(?:#|\||>|[-*+]\s|\d+[.)]\s|`{3}|~{3}|\*\*[^*]+\*\*:?\s*$|!\[)/.test(block);

/** A line that is only a picture, or several. */
const ONLY_PICTURES = /^\s*(?:(?:[-*+•]|\d+[.)])\s+)?(?:!\[[^\]\n]{0,300}\]\((?:<[^<>\n]{1,1000}>|[^()\n]{1,1000})\)\s*)+$/;
export const isPicture = (line) => ONLY_PICTURES.test(line);
/** Lines as linesOf has them, without those that are only pictures, and these pictures: { rest, gallery }. */
function apart(lines, before = []) {
  const shown = ([line, code]) => !code && isPicture(line);
  return { rest: lines.filter((it) => !shown(it)), gallery: [...before, ...picturesIn(lines.filter(shown).map(([line]) => line).join("\n"))] };
}

const detailsAt = (lines) => lines.findIndex(([line, code]) => !code && DETAILS.test(line));
const join = (some) => some.map(([line]) => line).join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
/**
 * { lead, details, parted, links?, gallery? }. links: those that the player needs, [{ words, address, note }], see card-links.js. They have lines of
 * their own on the card, so they are not in the lead. gallery: the pictures on lines of their own above the details, [{ src, alt }], shown large. Those among the
 * questions of a card are in d.gallery already. parted: the agent itself says what are details, with the line "**Details**". Then the player can
 * answer without opening them. Of a long text that nobody has parted, only its first lines are the lead, and the details are all of
 * it (excerpt).
 */
export function pyramid(d) {
  const card = d.groupRange ? { ...d, context: withoutQuestions(d) } : d;
  const content = d.fallback ? { ...card, context: withoutFallback(card) } : card;
  const plan = d.kind === "plan" ? planParts(content) : null, text = plan ? plan.text : contextText(content);
  if (["permission", "request"].includes(d.kind)) return { lead: text, details: "", parted: false };
  const above = (lines) => { const at = detailsAt(lines); return at < 0 ? lines : lines.slice(0, at); };
  // Of a plan, only what stands beside its question can have them. The lines among the questions of a card have left its text already.
  const links = linksIn(plan ? linesOf(plan.lead) : above(linesOf(d.groupRange ? contextText(d) : text))), more = links.length && { links };
  if (plan?.lead) return { lead: links.length ? join(withoutLinks(linesOf(plan.lead), links)) : plan.lead, details: text, parted: false, ...more };
  const lines = linesOf(text), at = detailsAt(lines);
  if (at >= 0 && !plan) {
    const details = join(lines.slice(at + 1)), { rest, gallery } = apart(withoutLinks(lines.slice(0, at), links), d.gallery ?? []);
    return { lead: join(rest), details, parted: Boolean(details), ...more, ...(gallery.length && { gallery }) };
  }
  const own = withoutLinks(lines, links), { rest, gallery } = plan ? { rest: own, gallery: [] } : apart(own, d.gallery ?? []), all = links.length ? join(own) : text, short = gallery.length ? join(rest) : all;
  if (short.length <= SHORT) return { lead: short, details: "", parted: false, ...more, ...(gallery.length && { gallery }) };
  const first = all.split(/\n\s*\n/).find((block) => block.trim() && isProse(block)) ?? "";
  return { lead: first.length <= LEAD ? first.trim() : first.slice(0, LEAD).replace(/\s+\S*$/, "") + "…", details: all, parted: false, excerpt: true, ...more };
}
/**
 * The short reading and exactly what it leaves for the details. Links in a sentence and blocks belong there, not in the lead. A card without
 * links of its own has the one that its agent put first under the details, which stays there too.
 */
export function previewOf(d) {
  const { lead, details, parted, excerpt, gallery, links = parted ? [firstLink(details)].filter(Boolean) : [] } = pyramid(d), text = excerpt ? details.trim() : lead.trim();
  const first = text.split("\n", 1)[0], inline = /!?\[|<https?:|https?:\/\/|`/u.exec(first);
  const plain = isProse(first) ? first.slice(0, inline?.index).trimEnd() : "";
  const limit = 110, ends = [];
  for (const mark of plain.matchAll(/(?:[.!?](?=\s|$)|[。！？])/gu)) {
    if (mark.index >= limit) break;
    ends.push(mark.index + 1);
    if (ends.length === 2) break;
  }
  // Put the whole sentence containing a link or code into the details, not a fragment on each side.
  const end = ends[1] ?? (inline ? (ends[0] ?? 0) : plain.length <= limit ? plain.length
    : ends[0] ?? Math.max(0, plain.slice(0, limit + 1).search(/\s+\S*$/u)));
  return { lead: plain.slice(0, end), details: [text.slice(end).trim(), !excerpt && details].filter(Boolean).join("\n\n"), ...(links.length && { links }), ...(gallery && { gallery }) };
}

export const PICTURE = /!\[([^\]\n]{0,300})\]\((?:<([^<>\n]{1,1000})>|([^()\n]{1,1000}))\)/g;
/** The pictures that a text names, outside of code, each once: [{ src, alt }]. src: as it is written. */
export function picturesIn(text) {
  const found = new Map();
  for (const [line, code] of linesOf(text)) if (!code)
    for (const [, alt, long, short] of line.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, "").matchAll(PICTURE)) {
      const src = (long ?? short).trim();
      if (!found.has(src)) found.set(src, { src, alt: alt.trim() });
    }
  return [...found.values()];
}

