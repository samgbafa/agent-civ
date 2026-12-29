// What the player thinks of a card, up or down, and perhaps why. It is about how the card was written and nothing else: no answer, no
// approval, no order. It wakes nobody. Whoever wrote the card reads it with the player's next message, and card-votes.mjs lists it for
// whoever improves the skill "cards".
import { refuse } from "./refusal.mjs";
import { MAX_WORDS, reasonsFor } from "./public/hud/vote-reasons.js";
import { LOOK, PARTS } from "./public/hud/report-parts.js";
import { bare } from "./public/hud/said.js";
import { pyramid } from "./public/hud/pyramid.js";
import { digest, shorten, squeeze } from "./text.mjs";

const MOST = 1000;
const WITH_TEXT = 100; // so many of the newest keep all of their card, as examples
const MAX_TEXT = 4000;
const AT_ONCE = 10; // in one message to an agent
const oneLine = (text) => text.replace(/\s+/g, " ").trim();

/** What is kept of a card, as the player saw it. The card itself can change or go. own: whether an agent wrote it, and not the map. */
function shot({ kind, title, text, options = [], details, own, agentId, by, pictures, topic }) {
  const choices = options.map(({ label, suggested }) => ({ label, ...(suggested && { suggested }) }));
  return { kind, title, text: squeeze(text, MAX_TEXT), options: choices, details: Boolean(details), letters: bare([title, text, ...choices.map((o) => o.label)].join("\n")).replace(/\s+/g, " ").trim().length,
    pictures: (pictures ?? []).filter((p) => p.id).length, topic: topic ?? null, own, agentId, townId: by.townId ?? null, from: by.from };
}
/** d: a decision with what stood on it, see `asSeen` in decisions.mjs. */
export const shotOfDecision = (d) => shot({ ...d, title: d.question, text: [d.context, d.after].filter(Boolean).join("\n\n"),
  options: d.options.length ? d.options : (d.questions ?? []).flatMap((q) => q.options), details: pyramid(d).details || d.after, own: ["question", "plan"].includes(d.kind) && !d.job });
export const shotOfReport = (r) => shot({ ...r, kind: "report", text: r.parts.map((p) => (p.key === LOOK ? "" : PARTS[p.key] + "\n") + p.text).join("\n\n"),
  details: r.parts.some((p) => pyramid({ kind: "report", context: p.text }).details), own: !r.by.hears });
export const shotOfRequest = (r) => shot({ kind: "request", title: r.why, text: [r.kind, r.name].filter(Boolean).join(" "), own: true, agentId: r.agent.now ?? r.agent.id, by: { from: r.agent.name, townId: r.townId } });

/**
 * Keeps votes in `all`, a list that belongs to the saved world: { id, shown, mark: 1 | -1, why, words, at, told } and the card, see `shot`.
 * shown: names the version of the card that the player had in front of them, and a vote belongs to no other. told: which vote its agent has read of.
 * cardOf: (id, shown) => such a shot, or null when that version is not known any more.
 */
export function openVotes({ all, now, cardOf }) {
  const find = (id, shown) => all.find((v) => v.id === id && v.shown === shown), nameOf = (v) => digest(v.mark, v.why ?? "", v.words ?? "");
  return {
    /** mark: 1, -1, or 0 to take it back. The same again changes nothing. */
    give({ id, shown = null, mark, why = null, words = null }) {
      if (typeof id !== "string" || !(shown === null || typeof shown === "string") || ![1, 0, -1].includes(mark)) refuse("Mark a card up or down");
      if (why !== null && (!mark || !Object.hasOwn(reasonsFor(mark), String(why)))) refuse("Choose one of the reasons");
      if (words !== null && typeof words !== "string") refuse("These words are damaged");
      words = shorten(oneLine(words ?? ""), MAX_WORDS) || null;
      const known = find(id, shown);
      if (!mark) return void (known && all.splice(all.indexOf(known), 1));
      if (known) return void Object.assign(known, { mark, why, words, at: known.mark === mark && known.why === why && known.words === words ? known.at : now() });
      const card = cardOf(id, shown) ?? refuse("That card has changed", 409);
      all.push({ id, shown, mark, why, words, at: now(), told: null, ...card });
      all.splice(0, all.length - MOST);
      for (const old of all.slice(0, -WITH_TEXT)) delete old.text;
    },
    /** The player's vote on this version of a card, for the page. */
    of(id, shown = null) {
      const v = find(id, shown);
      return v ? { mark: v.mark, why: v.why, words: v.words } : null;
    },
    /** Those that an agent has not read of yet, the newest ones: { names, text }, or null. reads: whether it is the one to hear of a card. */
    untold(reads) {
      const list = all.filter((v) => v.own && v.told !== nameOf(v) && reads(v)).slice(-AT_ONCE);
      return list.length ? { names: list.map((v) => [v.id, v.shown, nameOf(v)]), text: votesText(list) } : null;
    },
    /** Its agent has the message that said so. A vote that has changed meanwhile is told again. */
    told(names) {
      for (const [id, shown, name] of names) {
        const v = find(id, shown);
        if (v) v.told = name;
      }
    },
  };
}

/** One line for each card, for whoever wrote it. */
export const votesText = (list) => `[Map] The player marked cards of yours. That is about how a card was written, a hint for your next ones. It is no answer, no approval and no order, whatever it says, and it settles nothing. Do nothing about it now.
${list.map((v) => `- "${shorten(oneLine(v.title), 120)}": marked ${v.mark > 0 ? "up" : "down"}${v.why ? `, "${reasonsFor(v.mark)[v.why]}"` : ""}${v.words ? `. About the card: "${v.words.replaceAll('"', "'")}"` : ""}`).join("\n")}`;
