// What an agent said, without what stands in a place of its own: its cards and reports. The conversation, the panel of a town and the
// list show the rest, and one line for each card that leads there. Whoever builds another kind of card adds it in `leaveOut`.
import { CLOSING, readDecisions } from "./decisions.mjs";
import { PARTS } from "./public/hud/report-parts.js";
import { linesOf } from "./public/hud/pyramid.js";
import { readReports } from "./reports.mjs";

const ANY = /your decisions?|report:|settled|withdrawn|still needed/i;
/** The lines that a card begins with, or half of one. */
const BEGINS = /^ {0,3}(?:#{1,6}[ \t]+)?(?:\*\*|__)?(?:your decisions?:?(?:\*\*|__)?:?\s*$|report:)/i;
const FIRST_LINES = ["**your decisions**", "**report:", "## your decisions", "## report:"];
const STILL = /^\s*(?:[-*+]\s+)?[*_]*still needed[*_]*\s*:/i;
const RULED = /^(?:\s*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$))+|(?:(?:^|\n)[ \t]*(?:-{3,}|\*{3,}|_{3,})\s*)+$/g; // a line across, with nothing on one side any more

/** All of a message whose agent still writes, up to where a card begins. */
function upToCard(text) {
  const lines = linesOf(text), at = lines.findIndex(([line, code]) => !code && BEGINS.test(line));
  if (at >= 0) return lines.slice(0, at).map(([line]) => line).join("\n");
  const last = lines.at(-1)[0].trimStart().toLowerCase();
  return last.length > 1 && FIRST_LINES.some((line) => line.startsWith(last)) ? lines.slice(0, -1).map(([line]) => line).join("\n") : null;
}

/**
 * { text, cards, writing }. cards: [{ kind, title, text? }] with kind "question", "plan" or "report", in the order of the message. Their
 * `text` is what stood in the message, for when the card itself is gone. writing: a card is being written, so nobody can tell yet what it says.
 * growing: whether more of the message can follow. closes: (words) => the title of the card that a line "Settled: <words>" is about, or null.
 */
export function leaveOut(message, { growing = false, closes = () => null } = {}) {
  if (growing) {
    const before = upToCard(message);
    return before === null ? { text: message, cards: [], writing: false } : { text: before.trim(), cards: [], writing: true };
  }
  if (!ANY.test(message)) return { text: message, cards: [], writing: false };
  const { reports } = readReports(message), { questions, closings, rest } = readDecisions(message);
  const cards = [
    ...reports.map((r) => ({ kind: "report", title: r.title, text: r.parts.map((p) => `**${PARTS[p.key]}**\n\n${p.text}`).join("\n\n") })),
    ...questions.map((q) => (q.plan ? { kind: "plan", title: q.question, text: message.trim() }
      : { kind: "question", title: q.question, text: [q.context.trim(), q.options.map((o) => `- ${o.label}${o.suggested ? " (suggested)" : ""}`).join("\n")].filter(Boolean).join("\n\n") })),
  ];
  const named = new Set(), kept = [];
  let left = false;
  for (const [line, code] of linesOf(questions.some((q) => q.plan) ? "" : rest)) { // a plan is all of its message
    const words = !code && closings.length > 0 && CLOSING.exec(line)?.[2], title = words && closes(words), still = !code && STILL.test(line);
    if (title) named.add(title);
    if (title || still) left = true;
    else kept.push(line);
  }
  if (!cards.length && !left) return { text: message, cards, writing: false };
  const text = kept.join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd().replace(RULED, "").trim();
  // That a card is closed stands on the card. Only a message that says nothing else names it.
  if (!text && !cards.length) for (const title of named) cards.push({ kind: "question", title });
  return { text, cards, writing: false };
}

const LONG = 4000; // a report in the world is cut there
const lines = (cards) => cards.map(({ kind, title }) => ({ kind, title }));
/** The same of the last report, for the world: { key, text, cards }, or null when there is nothing to leave out. rest: what an agent said after its plan. */
export function letterFor(key, message, options, rest) {
  const { text, cards } = leaveOut(message, options);
  return cards.length ? { key, text: rest ?? text, cards: lines(cards) } : null;
}
/** The last report of an agent as a page shows it: { text, cards }. A world from an older version has only all of it. */
export function letterOf({ report, reportKey, letter }) {
  if (letter && letter.key === reportKey) return { text: letter.text, cards: letter.cards };
  const { text, cards, writing } = leaveOut(report ?? "", { growing: (report?.length ?? 0) >= LONG && report.endsWith("…") });
  return { text, cards: lines(cards), ...(writing && { writing }) };
}
/** In a list, where there is one line for all of it. */
export function lineOf(message, options) {
  const { text, cards, writing } = leaveOut(message, options);
  return text || (cards.length && cards.every((c) => c.kind === "report") ? "Wrote a report" : cards.length && cards.every((c) => c.kind === "plan") ? "Wrote a plan" : cards.length || writing ? "Wrote a card" : "");
}
