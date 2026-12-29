// What the stored decisions tell about how well agents ask: figures alone, no word of any card. usage-report.mjs prints them.
import { isJob } from "./cards.mjs";
import { sameness } from "./decisions.mjs";
import { reasonsFor } from "./public/hud/vote-reasons.js";

const OWN = "You put it aside"; // the player closed it, and not its agent
// Group suggestions by their subject; outcomes are counted from the stored answers.
const PERMISSION = /^(?:may|could) (?:i|we)\b|\b(?:deploy|finish|merge|publish|released?|ship)\b|\bonline\b|\bgo live\b|\brepair round\b|\bpull request\b/i;
const asksPermission = ({ question }) => !/^(?:can|will) you\b/i.test(question) && PERMISSION.test(question);

/** What kind of card a vote is about. The first two are guesses by its wording. */
export function kindOfVote(v) {
  if (v.kind !== "question") return { plan: "plan", report: "report", request: "request for access" }[v.kind] ?? "stop of an agent";
  return isJob({ question: v.title, options: v.options }) ? "job for the player" : asksPermission({ question: v.title }) ? "permission" : "choice";
}

const part = (some, all) => `${some.length} of ${all.length}${all.length ? ` (${Math.round((100 * some.length) / all.length)}%)` : ""}`;

const ups = (list) => list.filter((v) => v.mark > 0), downs = (list) => list.filter((v) => v.mark < 0);
const middle = (list) => { const s = list.toSorted((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
/**
 * What the player's votes on cards say, without a word of any card or of theirs.
 * @param {object[]} votes, towns as the world has them
 * @returns {string[]} lines to print, none without a vote from `from` to `now`
 */
export function voteFigures(votes, { from, now, towns = [] }) {
  const all = votes.filter((v) => v.at >= from && v.at <= now), [up, down] = [ups(all), downs(all)];
  if (!all.length) return [];
  const by = (key) => [...Map.groupBy(all, key)].sort((a, b) => b[1].length - a[1].length).map(([name, some]) => `${name} ${ups(some).length} up, ${downs(some).length} down`).join("; ");
  const why = (list, mark) => [...Object.entries(reasonsFor(mark)).map(([key, label]) => [label.toLowerCase(), list.filter((v) => v.why === key).length]), ["no reason", list.filter((v) => !v.why).length]].filter(([, n]) => n).map(([label, n]) => `${label} ${n}`).join(", ") || "none";
  const names = new Map(towns.map((t) => [t.id, t.name]));
  return [
    `Votes: ${all.length}. Up: ${part(up, all)}. Down: ${part(down, all)}`,
    `By town: ${by((v) => names.get(v.townId) ?? "no town")}`,
    `By kind: ${by(kindOfVote)}. Permission and job are guessed from the wording`,
    `Length of the card, middle value: up ${up.length ? middle(up.map((v) => v.letters)) + " letters" : "unknown"}, down ${down.length ? middle(down.map((v) => v.letters)) + " letters" : "unknown"}`,
    `With Details: up ${part(up.filter((v) => v.details), up)}, down ${part(down.filter((v) => v.details), down)}`,
    `Why up: ${why(up, 1)}. Why down: ${why(down, -1)}. In words: ${all.filter((v) => v.words).length}`,
  ];
}

/**
 * @param {object[]} decisions as the world has them
 * @returns {string[]} lines to print, none when no card was asked or answered from `from` to `now`
 */
export function cardFigures(decisions, { from, now }) {
  const within = (at) => at >= from && at <= now, cards = decisions.filter((d) => ["question", "plan"].includes(d.kind) && !d.job);
  const asked = cards.filter((d) => within(d.askedAt) && !d.replacedBy), answered = cards.filter((d) => d.state === "answered" && within(d.answer?.at));
  if (!asked.length && !answered.length) return [];
  const suggests = answered.filter((d) => d.options.some((o) => o.suggested)), jobs = suggests.filter(isJob);
  const took = (list) => list.filter((d) => d.options.some((o) => o.suggested && o.id === d.answer.option));
  const withdrawn = asked.filter((d) => d.state === "withdrawn" && d.reason !== OWN);
  const topical = answered.filter((d) => d.topic), topics = Map.groupBy(topical, (d) => d.agentId + ":" + sameness(d.topic));
  return [
    `Cards asked: ${asked.length}. Answered: ${answered.length}`,
    `Answered cards that only ask for permission: ${part(answered.filter(asksPermission), answered)}. Guessed from their wording`,
    `Answers per job: ${topics.size ? (topical.length / topics.size).toFixed(1) : "none"}, from ${topical.length} answers on ${topics.size} topics. ${answered.length - topical.length} had no topic`,
    `Withdrawn by their agent: ${part(withdrawn, asked)}`,
    `The suggestion was taken: ${part(took(suggests), suggests)}`,
    `The same where the card gives the player a job: ${part(took(jobs), jobs)}`,
  ];
}
