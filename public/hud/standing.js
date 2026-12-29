// The texts of a card, as they are shown. How it stands is in life.js.

/** Why nobody can agree any more to what a governor planned who has left. Also the server's words. */
export const DEPARTED = "That plan was written by the departing governor. Ask the new governor about it";
/** Why an answer does not count: what the player read is not what stands there now. Also the server's words. */
export const CHANGED = "It has changed since you read it";
/** An unsent message or choice to put a card aside cannot go out on its own after this long. */
export const MAX_SEND_AGE = 86_400_000, WAITED_A_DAY = "It waited for more than a day";

const ITS_SECTION = /\n\*\*Your decisions\*\*[ \t]*\r?\n/gi;
export const FALLBACK = /^[ \t]+Without an answer:[ \t]+(\S.{0,159})$/i;

/** The fallback stays in the saved text for the terms and older pages. New pages give it a line of its own. */
export function withoutFallback({ kind, context, fallback }) {
  if (!fallback) return context;
  const from = kind === "plan" ? [...context.matchAll(ITS_SECTION)].at(-1)?.index ?? 0 : 0;
  const lines = context.slice(from).split("\n"), at = lines.findIndex((line) => FALLBACK.exec(line.trimEnd())?.[1] === fallback);
  if (at < 0) return context;
  lines.splice(at, 1);
  return context.slice(0, from) + lines.join("\n");
}
const PLAN_CHOICE = /^[ \t]+(?:[-*+•]|\d+[.)])[ \t]+(.+)$/;
/** A plan without the last lines that ask for approval, and what those say besides its name: { text, lead }. */
export function planParts({ context: whole, question, options = [] }) {
  const context = whole.trimEnd(), found = [...context.matchAll(ITS_SECTION)].at(-1);
  if (!found) return { text: context, lead: "" };
  const lines = context.slice(found.index + found[0].length).split(/\r?\n/), starts = (line) => /^(?:[-*+•]|\d+[.)])[ \t]+/.test(line);
  const title = `**${question}**`, [line, ...item] = lines;
  if (!line || !starts(line) || !line.replace(/^\S+[ \t]+/, "").startsWith(title) || item.some(starts)) return { text: context, lead: "" };
  const lead = line.slice(line.indexOf(title) + title.length).trim();
  const choices = options.filter((o) => o.id !== "approve");
  const kept = item.filter((line) => {
    const label = PLAN_CHOICE.exec(line)?.[1]?.replace(/\s+\(suggested\)\s*$/i, "").trim();
    return !/^\s+Was:\s/i.test(line) && !choices.some((o) => o.label === label);
  });
  return { text: context.slice(0, found.index).trimEnd(), lead: contextText({ context: [lead, ...kept].join("\n") }).trim() };
}
/** The same as one text. */
export function planText(d) {
  const { text, lead } = planParts(d);
  return [text, lead].filter(Boolean).join("\n\n");
}

/** What belongs to a question stands deeper than its bullet. Here it begins at the edge, so that only code is deeper than the rest. */
export function contextText({ context }) {
  const [first, ...rest] = context.split("\n"), deep = Math.min(...[...(/^\s/.test(first) ? [first] : []), ...rest].filter((l) => l.trim()).map((l) => l.search(/\S/)));
  return Number.isFinite(deep) && deep ? context.replace(RegExp("^[ \\t]{" + deep + "}", "gm"), "") : context;
}

/** How long something has waited, in a word or two. */
export function waited(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return minutes + " min";
  if (minutes < 1440) return Math.floor(minutes / 60) + " h";
  return minutes < 2880 ? "1 day" : Math.floor(minutes / 1440) + " days";
}
