// Finds what a governor may want from the player in words that are no decision: a question in the middle of a report, or
// "tell me when". It only ever makes the map say "may be asking you something". A wrong guess costs the player a tap, a
// missed one stays unseen, so in doubt this says yes. What counts as a decision is in decisions.mjs, and has nothing to do with it.
import { isCommand } from "./bridge.mjs";
import { readDecisions, sameness } from "./decisions.mjs";
import { stopOf } from "./public/hud/said.js";
import { shorten } from "./text.mjs";

/** What a sentence says when it wants something and is no question. */
const WANTS = [
  /\b(?:I|we)(?: still| also| just| only)? need (?:your|you to)\b/i,
  /\bneeds? your (?:\w+ )?(?:yes|OK|okay|approval|answers?|decision|go-ahead|help|input|word)\b/i,
  /\b(?:wait(?:s|ing)?|awaiting|holding(?: off)?)\b[^,;:]{0,60}\b(?:you|your|the player)\b/i,
  /\buntil you (?:say|tell|decide|confirm|answer|choose|approve)\b/i,
  /\b(?:tell|let) (?:me|us)\b/i,
  /\bsay ["“'*]*(?:go|yes|so|which)\b/i,
  /\bplease (?!note\b)\w+/i,
  /\bdecisions? (?:for|awaiting) (?:you|the player)\b/i,
];
/** What takes that back: nothing is wanted, or not now, or it is about what others said. */
const NOT = /\b(?:nothing|no (?:decision|answer|action)s?)\b.{0,30}\bneed|\b(?:don['’]t|do not|won['’]t) need\b|\b(?:has|have|had|was|were|been)(?: \w+)? (?:told|asked)\b|\b(?:told|tells|asked) me\b|\bI['’]ll (?:ask|tell|bring|let)\b/i;

const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[^]*?(?:^ {0,3}\1[^\n]*$|(?![^]))/gm;
/** The sentences of a text as the player reads them, without code, quoted lines and tables. */
export const sentences = (text) => text.replace(FENCE, "\n").split("\n")
  .filter((line) => !/^(?: {4}|\t| {0,3}>|\s*\|)/.test(line))
  .map((line) => line.replace(/^\s*(?:#+|[-*+]|\d+[.)])\s+/, "").replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1").trim())
  .flatMap((line) => line.split(/(?<=[.!?…]["”’)]*)\s+(?=\S)/)).filter(Boolean);

/** A question mark inside quotation marks is somebody else's question, "a ??" is code, and one that is closed is none. */
const asks = (sentence) => !/^(?:settled|withdrawn):/i.test(sentence) && /[^\s?]\?+["”’)*_]*$/.test(sentence.replace(/"[^"]*"|“[^”]*”/g, "x"));
const wants = (sentence) => !NOT.test(sentence) && WANTS.some((form) => form.test(sentence));

/** The sentences in which a governor may want something from the player: its questions, or else the last one that says so. */
export function requestsIn(text) {
  if (stopOf(text)) return [];
  const all = sentences(text);
  // "Should I?" says nothing without what stands before it.
  const questions = all.flatMap((s, n) => (!asks(s) ? [] : s.length < 30 && n && !asks(all[n - 1]) ? all[n - 1] + " " + s : s));
  const said = questions.length ? -1 : all.findLastIndex(wants);
  if (said < 0) return questions;
  // A heading like "Waiting for you" says what it means below.
  return [/:$/.test(all[said]) || all[said].length < 30 ? all.slice(said, said + 6).map((s) => s.replace(/[^.:!?…]$/, "$&.")).join(" ") : all[said]];
}

const wordsIn = (text) => new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
/** Whether a sentence asks again what a card asks already, in much the same words. */
export function isAbout(sentence, question) {
  const said = wordsIn(sentence), asked = wordsIn(question), both = [...asked].filter((w) => said.has(w)).length;
  return both >= 3 && both >= 0.6 * Math.min(said.size, asked.size);
}

/** The player's answers to decisions, as decisions.mjs writes them. They say nothing about anything else. */
const ANSWER = /^(?:From my TinyCloud feed: )?(?:My answer to|I changed my answer to|I approve|About) your /;
/**
 * What a governor may still want from the player: { key, asks }, the newest such message since the player's last own words.
 * What it says on the way, before the end of a turn, does not count, and neither does what other agents told it meanwhile.
 * What it asks in the agreed form is a decision, so there only the other questions of that message count. One that has asked in
 * another form that the map shows (`asked`) has all it needs. Undefined: the player's last words are not in here.
 */
export function wishIn(messages) {
  const from = messages.findLastIndex((m) => m.role === "user" && !m.from && !m.byMap && !isCommand(m.text) && !ANSWER.test(m.text));
  const said = messages.slice(from + 1).filter((m) => m.role === "assistant"), reports = said.filter((m, n) => said[n + 1]?.turn !== m.turn);
  for (const { key, text, asked } of reports.reverse()) {
    if (asked) return null;
    const { questions, rest } = readDecisions(text), found = requestsIn(rest)
      .filter((s) => !questions.length || (asks(s) && !questions.some((q) => sameness(s).endsWith(sameness(q.question)))));
    if (questions.length && !found.length) return null;
    if (found.length) return { key, asks: found.slice(0, 20).map((s) => shorten(s, 300)) };
  }
  return from < 0 ? undefined : null;
}
