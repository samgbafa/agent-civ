// Short forms of what agents and the player write.
import { createHash } from "node:crypto";
import { bare, stopOf } from "./public/hud/said.js";

export const shorten = (text, max) => (text.length > max ? text.slice(0, max - 1).toWellFormed().trimEnd() + "…" : text);
/** A short name for all of it: the same for the same parts. */
export const digest = (...parts) => createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 20);
export const time = (iso, fallback) => Date.parse(iso) || fallback;
export const firstLine = (text) => shorten(text.trim().split("\n")[0].trim(), 80);
/** Whether a text ends inside a code block. */
const inCode = (text) => (text.match(/^[ \t]*```/gm) ?? []).length % 2 === 1;
/** Closes a code block that is still open, so that it does not swallow what comes after the text. */
const closed = (text) => (inCode(text) ? text + "\n```" : text);
/** Leaves out the middle: what a text ends with can matter more than what comes before. */
export function squeeze(text, max) {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2) - 5, line = text.indexOf("\n", text.length - half) + 1;
  const from = line && line < text.length - half + 200 ? line : text.length - half; // better at a new line, if one is near
  const start = text.slice(0, half).toWellFormed(), cut = /\S/.test(text[half]) && /https?:\/\/\S*$/i.test(start) ? "…" : ""; // half an address leads nowhere, and this shows it
  return closed(start.trimEnd() + cut) + "\n\n…\n\n" + (inCode(text.slice(0, from)) ? "```\n" : "") + text.slice(from).toWellFormed();
}

/** What says something exact: numbers, code, quoted words, paths and addresses, names, the words that turn a meaning around, amounts in words, and what destroys, spends or gets out. In doubt a sentence stays. Nothing here may look at the same letters again and again: agents write the text, and it can be long. */
const EXACT = /\d|`|["“”]|[/\\~]\S|[\w-]\.\w{2}|\p{Lu}(?<=[\p{L}\p{N},;:)]\s{1,20}\p{Lu})/u;
const TURNS = /\b(?:no|not|never|none|nothing|only|without|except|instead|unless|until|before|after|delete\w*|remov\w*|drop\w*|keep\w*|replac\w*|all|any|every)\b|n['’]t\b/i;
const AMOUNTS = /\b(?:(?:twen|thir|for|fif|six|seven|eigh|nine)ty|(?:thir|four|fif|six|seven|eigh|nine)teen|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundreds?|thousands?|millions?|billions?|dozens?|half|halves|quarters?|thirds?|once|twice|doubl\w*|tripl\w*|both|dollars?|euros?|cents?|pounds?|francs?|per ?cent|costs?|prices?|fees?|budgets?|free|money)\b/i;
const ACTS = new RegExp("\\b(?:" + [
  "wip(?:e|es|ed|ing)", "eras\\w*", "destr[ou]\\w*", "purg\\w*", "truncat\\w*", "overwr[io]t\\w*", "reset\\w*", "clear(?:s|ed|ing)?", "discard\\w*", "los(?:e|es|ing|t)", "br(?:eak|oke)\\w*",
  "kill\\w*", "stop\\w*", "terminat\\w*", "shut\\w*", "disabl\\w*", "revok\\w*", "cancel\\w*", "uninstall\\w*", "archiv\\w*", "revert\\w*", "roll\\w*", "forc(?:e|es|ed|ing)", "restart\\w*", "reboot\\w*", "migrat\\w*", "renam\\w*", "rotat\\w*",
  "pa(?:y|id)\\w*", "sp(?:end|ent)\\w*", "b(?:uy|ought)\\w*", "s(?:ell|old)\\w*", "purchas\\w*", "order\\w*", "subscri\\w*", "charg\\w*", "bill\\w*", "refund\\w*", "donat\\w*", "transfer\\w*", "sign\\w*",
  "publi\\w*", "sen(?:d|t)\\w*", "deploy\\w*", "releas\\w*", "ship\\w*", "launch\\w*", "push\\w*", "merg\\w*", "install\\w*", "post(?:s|ed|ing)?", "e?mail\\w*", "upload\\w*", "shar(?:e|es|ed|ing)", "grant\\w*", "expos\\w*", "announc\\w*", "invit\\w*",
].join("|") + ")\\b", "i");
const KEPT = [EXACT, TURNS, AMOUNTS, ACTS];
/**
 * A long text without the sentences that say nothing exact. "…" stands for each gap. All numbers, names and commands stay, as
 * long as there is room for them. When there is not, whole lines go from the middle, and it says how many.
 */
export function condense(text, max, whole = 4000) {
  if (text.length <= Math.min(max, whole)) return text;
  let code = false, last; // last: the one before that is not blank
  const lines = text.split("\n").map((line) => {
    const fence = /^\s*(?:`{3,}|~{3,})/.test(line);
    if (fence) code = !code;
    if (fence || code || !line.trim() || /^\s*#/.test(line)) return line;
    const [lead] = /^\s*(?:[-*+•]\s+|\d+[.)]\s+)?/.exec(line);
    const kept = line.slice(lead.length).split(/(?<=[.!?…])\s+/).map((s) => (KEPT.some((words) => words.test(s)) ? s : "…"));
    return lead + kept.filter((s, n) => s !== "…" || kept[n - 1] !== "…").join(" ");
  }).filter((line) => {
    const again = line === "…" && last === "…";
    if (line.trim()) last = line;
    return !again;
  });
  const size = (list) => list.reduce((sum, line) => sum + line.length + 1, 0);
  if (size(lines) <= max) return lines.join("\n");
  const end = [];
  for (let room = max * 0.4; lines.length && lines.at(-1).length < room; ) room -= end.unshift(lines.pop()) && end[0].length + 1;
  const start = [];
  for (let room = max * 0.6 - 60; lines.length && lines[0].length < room; ) room -= start.push(lines.shift()) && start.at(-1).length + 1;
  return [...start, `… (${lines.length} lines are left out here)`, ...end].join("\n");
}
const plain = (text) => bare(text).replace(/\s+/g, " ").trim();
/** The first two sentences, without markup. The number of a heading or of an item is no sentence. */
export const opening = (text) => {
  const words = stopOf(text) ?? plain(text).replace(/^(?:\d+\.)*\d+[.)]\s+(?=\S)/, "");
  return shorten(/^.+?[.!?](?=\s|$)(?:\s(?!(?:\d+\.)*\d+[.)](?:\s|$)).+?[.!?](?=\s|$))?/.exec(words)?.[0] ?? words, 240);
};
