// One quiet line for a card, where the words stood that asked for it. The card itself has a place of its own and says all the rest.
import { h, markdown, plural } from "./dom.js";
import { icon } from "./icons.js";
import { address, historyAt, inboxAt, reportsAt } from "./route.js";
import { decisionOf, decisions, lifeOf, lifeOfReport, needsCard, reportOf } from "./decisions.js";
import { asksPlayer, forLater } from "./life.js";

const KIND = { question: "Card", plan: "Plan", report: "Report" };
/** How a card stands, in a word or two. */
function standOf(d) {
  if (d.kind === "report") return lifeOfReport(d).phase;
  const life = lifeOf(d);
  return asksPlayer(life) ? "waits for you" : forLater(life) ? "for later" : d.state === "withdrawn" ? (d.reason === "You put it aside" ? "put aside" : "withdrawn") : d.state === "outdated" ? "closed" : "answered";
}
/**
 * What is known now of a card in a message: { kind, title, place, stand, text }. card: { kind, title, id, text? }. key: the message, for a card that
 * the server had not read when it sent the message. place: where it leads, or null when the card is gone. Then `text` is what it said.
 */
export function cardIn({ kind, title, id, text = null }, key) {
  const d = kind === "report" ? reportOf(id) : decisionOf(id) ?? decisions().find((d) => key && [d.source, d.origin].includes(key) && d.question === title);
  const name = title.replace(/^Plan for approval:\s*/i, "");
  if (!d) return { kind, title: name, place: null, stand: null, text };
  return { kind, title: name, place: address(kind === "report" ? reportsAt(d.id) : needsCard(d) || forLater(lifeOf(d)) ? inboxAt(d.id) : historyAt(d.id)), stand: standOf(d), text: null };
}
/** The line itself, from what cardIn says. One whose card is gone opens in place. */
export function cardLine({ kind, title, place, stand, text }) {
  const words = [icon(kind === "report" ? "scroll" : "choice", 16), h("span", null, KIND[kind] + ": ", title), stand && h("i", null, "· " + stand)];
  if (place) return h("a", { class: "card-line", href: place, "data-go": place, "data-k": "card:" + place, title }, words);
  return text ? h("details", { class: "card-line gone" }, h("summary", null, words), h("div", { class: "prose" }, markdown(text))) : h("p", { class: "card-line" }, words);
}
export const writingLine = () => h("p", { class: "card-line" }, icon("pen", 16), h("span", null, "Writing a card…"));

/** The one line about requests for which an agent stands still. No message of its conversation speaks of them. list: from asked(). */
export function stopLine(list) {
  const stops = list.filter((it) => it.agent || ["permission", "request"].includes(it.kind)), { length } = stops, [one] = stops;
  if (!length) return null;
  const to = address(inboxAt(length === 1 && !one.agent ? one.id : undefined));
  return h("a", { href: to, "data-go": to }, icon("seal", 16), `${plural(length, stops.every((it) => it.agent) ? "access request" : stops.every((it) => it.kind === "permission") ? "permission request" : "request")} ${length === 1 ? "waits" : "wait"} for you`, icon("forward", 13));
}
