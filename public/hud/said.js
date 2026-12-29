// Makes a conversation out of what was said: what is a report and what only a word on the way, what is new, and when.
const NOTE = 220; // longer than this, it is a report
const LATEST = 3; // so many of the last messages are never folded away
const BRIEFS = [/^You are (?:.{1,40}, )?the governor of /, /^You are a scout in Agent Civ/, /^You are .{1,40}, an advisor in Agent Civ/, /^You are .{1,40}, the chancellor in Agent Civ/];
/** Whether it is what an agent was told at its start. */
export const isFirst = (text) => BRIEFS.some((b) => b.test(text));
const APP = "[Map] "; // what the app itself says to an advisor
const VISITED = /^\[Map\] The report of your visit "(.*)" to (.+?)(?:, tile -?\d+,-?\d+)? \(visit ID: ([\w-]+)\)\..*\n\n/;
const ERRAND = /^The player sends you to (.+?)(?:, tile -?\d+,-?\d+)?(?:: "(.*)")?\.$/;
const LINE = 160; // letters of the last words in a list
const HOUR = 3_600_000;
const PICTURE = /!\[[^\]]*\]\(file:[^)]*\)/g; // a screenshot the agent looked at. No browser can open it

/** Whether the words of an error speak of a usage limit. */
export const isLimit = (error) => /\brate_limit_error\b|\b429\b/i.test(error);
const CHECKS = [
  "(?:Codex error event: )?This (?:content was flagged for possible cybersecurity risk|request was blocked by our safety systems)\\b",
  "Codex error event: (?:(?!\\(code=| partial=)[^])*\\(code=(?:cyber_policy|misalignment_policy_violation)\\)",
  "Refusal(?:: | \\([^()\\n]{1,60}\\)(?:: |\\s*$|\\s+\\())", "Content flagged by safety filters\\b", "Provider finish_reason: content_filter\\b", "Request blocked by Google \\(",
  "Generation failed with finish reason: (?:SAFETY|PROHIBITED_CONTENT|BLOCKLIST|SPII|RECITATION|IMAGE_SAFETY|IMAGE_PROHIBITED_CONTENT|IMAGE_RECITATION)\\b",
];
const IS_CHECK = new RegExp(`^\\s*\\[System Error\\] (?:${CHECKS.join("|")})`);
/**
 * Whether a provider's automatic safety check stopped the turn. Only how the provider's error begins counts. An error can quote what
 * the model had written until then (`partial=`), and an answer can talk about such checks.
 */
export const isSafetyStop = (text) => IS_CHECK.test(text);
/** What Paseo writes into a conversation when a turn fails, in plain words. Null for what an agent said itself. */
export const stopOf = (text) => (!text?.startsWith("[System Error] ") ? null : isSafetyStop(text) ? "Stopped by the model's safety check" : isLimit(text) ? "Stopped at a usage limit" : "Stopped by an error");

/** What to call an option: what stands before the dash, without what follows from it. */
export const choiceName = (label) => /^(.{1,60}?)\s+[–—]\s+\S/s.exec(label ?? "")?.[1] ?? label;
/** Whether a message has something for the player: words, or a card. */
export const speaks = (m) => isShown(m.text) || Boolean(m.cards?.length || m.writing);
const wordy = (text) => (text || "").replace(PICTURE, "").replace(/```[^]*?(```|$)/g, " ");
/** A text without markup, its lines as they were. An address keeps every letter, also those that look like marks. */
export const bare = (text) => wordy(text).replace(/^\s*(?:#+|>|[-*+]|\d+[.)])\s+/gm, "").replace(/\[([^\]]+)\]\([^)\n]*\)|(https?:\/\/(?:(?!\*\*|`)\S)+)|[*_]{2}|`/g, "$1$2")
  .replace(/(^|\s)[*_](\S[^*_\n]*)[*_](?=\W|$)/gm, "$1$2");
const TITLE = /^\s*(?:#{1,6}\s|\*\*[^*]*[^*.!?…]\*\*:?\s*$)/;
/** The first line of a text that says something, to read in a list. A title only when there is nothing else. */
export function oneLine(text) {
  const stop = stopOf(text);
  if (stop) return stop;
  const lines = wordy(text).split("\n").filter((l) => /[\p{L}\p{N}]/u.test(l));
  return bare(lines.find((l) => !TITLE.test(l)) ?? lines[0]).trim();
}
/** Whether something an agent said shows in a conversation at all. A screenshot alone does not. */
export const isShown = (text) => text.replace(PICTURE, "").trim() !== "";

// Words of trouble, or to the player
const MATTERS = /\b(?:you|yours?|can(?:no|['’])t|cannot|could(?:n['’]t| not)|unable|won['’]t|refus\w*|reject\w*|den(?:y|ied)|fail\w*|fault\w*|error\w*|wrong|broke\w*|problem\w*|lost|losing|missing|block\w*|stuck|stopp?\w*|need\w*|must|decision\w*|approv\w*|permission\w*|unless|except|however|instead|sorry)\b/i;
/**
 * Whether something an agent said is only a word on the way, like "The review is still running". The next one replaces it.
 * What is long, emphasised, in several parts, asks something, or sounds like trouble or like a word to the player is not.
 */
export const isNote = (text) => text.length <= NOTE && !MATTERS.test(text) && !/\?|\*\*|`{3}|\n\s*\n|^\s*([-*+#]|\d+[.)])\s/m.test(text);

/** What the map added to the player's words: { words, care, how }. */
function ordered(text) {
  const [words, ...rest] = text.split("\n\n[Map] ");
  const [, care, more] = /^Care: (\w+)\.([^]*)/.exec(rest[0] ?? "") ?? [];
  const kind = /wants an? ([\w ]+) \(/.exec(more)?.[1], tile = /chose tile/.test(more ?? "");
  const [, town, work] = rest.map((r) => ERRAND.exec(r)).find(Boolean) ?? [];
  const how = [care && (care === "standard" ? "Standard care" : care[0].toUpperCase() + care.slice(1)), kind, tile && "on a tile you chose", town && "Sent to " + town + (work ? ": " + work : "")].filter(Boolean);
  return { words, how: how.join(", ").replace(/^./, (c) => c.toUpperCase()) };
}
/** What a first message says to the agent itself, with the question a scout got. */
const asked = (text) => /\nThe player's question:\n([^]*?)\n\n(?:The player's repositories|There are no repositories)/.exec(text)?.[1];

function kindOf(m) {
  if (m.telegram && m.role === "user") return { type: "you", text: m.text, mark: m.mark, telegram: true, how: "Via Telegram" };
  if (m.role === "assistant") {
    const text = m.text.replace(PICTURE, "").trim(), { cards, writing } = m, more = { ...(cards && { cards }), ...(writing && { writing }) };
    return speaks(m) && { type: !cards && !writing && isNote(text) ? "note" : "report", text, ...more };
  }
  const [head, title, town, visit] = VISITED.exec(m.text) ?? [];
  // Anybody can write such a line. It is a report when that visit wrote it, or the app for one that has gone home.
  if (visit && (m.from ? m.from.visit === visit : m.mark?.startsWith("advisornote"))) return { type: "visited", title, town, visit, text: m.text.slice(head.length) };
  if (m.from) return { type: "letter", text: m.text, from: m.from, ...(m.direction && { direction: m.direction }) };
  if (m.text.startsWith(APP)) return { type: "app", text: m.text.slice(APP.length) };
  if (isFirst(m.text)) return { type: "brief", text: m.text, question: asked(m.text) };
  const { words, how } = ordered(m.text);
  return { type: "you", text: words, how, files: m.files, mark: m.mark };
}
const ANSWER = /^(?:My answer to|I changed my answer to) your (?:question|plan) "[^]*?"(?: \(context: "[^]*?"\))?(?:\. It was "[^]*?"\. Now it is)?:\s+([^]*)$/, YES = /^I approve your plan "[^]*?"(?: \(context: "[^]*?"\))?\. Go ahead with it\.\s*([^]*)$/;
/** What the player said with an answer, from the words that took it to the agent: { option, text }. For a card that is gone. Null for everything else, and for several answers in one. */
export function answerIn(text) {
  const [, given] = ANSWER.exec(text) ?? [], [, more] = YES.exec(text) ?? [];
  if (more !== undefined) return { option: "Approve", text: more };
  if (given === undefined || /\n\n(?:My answer to|I changed my answer to|I approve) your /.test(given)) return null;
  const [, option, rest = given] = /^"([^\n]*?)"(?:$|\. ([^]*)$|(?=\n\n)\s*([^]*)$)/.exec(given) ?? [];
  return option ? { option: choiceName(option), text: given.slice(option.length + 2).replace(/^\.?\s*/, "") } : { option: null, text: rest };
}

/**
 * The last words in a conversation, by the player or the agent, for a list: { you, text }, or null when there are none here.
 * What another agent or the app wrote is neither, nor is a turn that failed.
 * @param settled what the player said with a message that carries an answer, by its mark. Its text is written for the agent
 */
export function lastWords(said, settled = () => null) {
  for (const m of said.toReversed()) {
    const kind = !stopOf(m.text) && kindOf(m), you = kind?.type === "you";
    if (!you && !["note", "report"].includes(kind?.type)) continue;
    const text = oneLine((you && m.mark && settled(m.mark)) || kind.text) || (you && kind.files?.length ? "Sent a file" : "");
    if (text) return { you, text: text.length > LINE ? text.slice(0, LINE - 1).trimEnd() + "…" : text };
  }
  return null;
}
/** The line below a name in a list. An older server, and the demo, know only the last report. */
export function preview({ line, answered, unread, report }) {
  if (line) return (line.you ? "You: " : "") + line.text;
  return answered && !unread ? "You answered" : oneLine(report?.replace(/^After this plan, the governor wrote:\n/, ""));
}

/**
 * Which message is the first one the player has not read, or -1. `read` is the last one they have, with all before it.
 * When that is not here any more, everything here is new.
 */
export function firstNew(said, { read, unread }) {
  if (!unread) return -1;
  const at = said.findIndex((m) => m.key === read);
  return said.findIndex((m, i) => i > at && m.role === "assistant" && speaks(m));
}

/** How far the player has come: the last of these messages that was shown with every one before it, or null when that is nothing new. */
export function readUpTo(keys, read, shown) {
  const from = keys.indexOf(read);
  let at = from;
  while (at + 1 < keys.length && shown(keys[at + 1])) at++;
  return at > from ? keys[at] : null;
}

/** Whether two moments need a date between them. */
const apart = (a, b) => b - a > HOUR || new Date(a).toDateString() !== new Date(b).toDateString();

/**
 * What to show of a conversation, in order: [{ key, type, ... }].
 *   day { at }  new  you { text, how, files, mark }  report { text }  note { text }  notes { notes:[{ key, text }] }
 *   letter { text, from, direction? }  brief { text, question? }     direction: { n }, when it is one that the map delivered for the chancellor
 *   visited { text, title, town, visit }  app { text }   to an advisor: the report of a visit, and what the app says
 * Of several notes in a row only the last one stands, or none when a report follows. That is for what the player has read
 * and what lies further up: nothing new is ever folded away, nor any of the latest messages, nor one with a card.
 * @param said what /api/activity returns
 * @param options newKey: the first message that is new, or null. readKey: the last one the player had read when they came,
 *   or null, and then nothing is folded away
 */
export function arrange(said, { newKey = null, readKey = null } = {}) {
  const spoken = said.filter((m) => m.role === "assistant" && speaks(m)), latest = said.indexOf(spoken.at(-LATEST));
  const open = Math.min(said.findIndex((m) => m.key === readKey) + 1, latest);
  const out = [];
  let run = [], last = null;
  function fold(whole) {
    const kept = whole ? run : run.slice(0, -1);
    if (kept.length > 1) out.push({ key: "notes:" + kept[0].key, type: "notes", notes: kept.map(({ key, text }) => ({ key, text })) }, ...run.slice(kept.length));
    else out.push(...run);
    run = [];
  }
  for (const [n, m] of said.entries()) {
    const kind = kindOf(m), isNew = m.key === newKey;
    if (!kind) continue;
    const day = m.at && (last == null || apart(last, m.at));
    if (m.at) last = m.at;
    if (isNew || day) fold(false);
    if (isNew) out.push({ key: "new", type: "new" });
    if (day) out.push({ key: "day:" + m.key, type: "day", at: m.at });
    const item = { key: m.key, ...(m.at && { at: m.at }), ...kind };
    if (item.type === "note" && n < open) run.push(item);
    else {
      fold(item.type === "report");
      out.push(item);
    }
  }
  fold(false);
  return out;
}

const cycle = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hourCycle; // the player's clock, the app's language
const form = (options) => (at) => new Intl.DateTimeFormat("en-GB", options).format(at);
const clock = form({ hour: "numeric", minute: "2-digit", hourCycle: cycle });
const daysAgo = (at, now) => Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
export const date = (at, now = Date.now()) => form({ day: "numeric", month: "short", ...(new Date(at).getFullYear() !== new Date(now).getFullYear() && { year: "numeric" }) })(at);
/** When something was said, for a list: 14:02, Yesterday, Tue, 3 Dec. */
export function when(at, now = Date.now()) {
  const days = daysAgo(at, now);
  return days <= 0 ? clock(at) : days === 1 ? "Yesterday" : days < 7 ? form({ weekday: "short" })(at) : date(at, now);
}
/** The same above a part of a conversation: Today 14:02, Tuesday 9:12, 3 Dec, 9:12. */
export function dayOf(at, now = Date.now()) {
  const days = daysAgo(at, now);
  return (days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? form({ weekday: "long" })(at) : date(at, now) + ",") + " " + clock(at);
}
/** A moment before or after now, within a sentence: 14:02, Tuesday 9:12, 3 Dec, 9:12. */
export function near(at, now = Date.now()) {
  const days = Math.abs(daysAgo(at, now));
  return (!days ? "" : days < 7 ? form({ weekday: "long" })(at) + " " : date(at, now) + ", ") + clock(at);
}
const NEWS_MS = 24 * HOUR; // how long somebody on the main model is said to be there because of a safety check
/**
 * "On GPT-6.2 Sol since 9:07, back to Opus 5.6 at about 12:00", or null for somebody on the main model. After a safety check it says which one, for
 * a day also on the main model. it: a town, the chancellor's office or an advisor.
 */
export function awayText({ model, choice, away, stoppedBy, modelMovingTo, modelWish, governor, agent = governor }, nameOf, now = Date.now()) {
  if (modelMovingTo) return `Moving to ${nameOf(modelMovingTo)}. Messages wait.`;
  if (modelWish && !modelWish.error) return `Changes to ${nameOf(modelWish.model)} ${works(agent) ? "when this turn is over" : agent.status === "waiting" ? "when it has your answer and this turn is over" : agent.waits ? "when what it left running has ended" : "in a moment"}`;
  const why = stoppedBy && `because ${nameOf(stoppedBy.model)}'s safety check stopped the work`;
  if (!away) return why && now - stoppedBy.since < NEWS_MS ? `On ${nameOf(model)} since ${near(stoppedBy.since, now)}, ${why}` : null;
  const back = "back to " + nameOf(choice ?? model), on = `On ${nameOf(away.model)} since ${near(away.since, now)}, ${why ? why + ", " : ""}`;
  if (why && away.chosen) return on.slice(0, -2);
  return on + (away.chosen ? "until you change it"
    : away.held ? back + " when what it left running has ended"
      : !away.until ? back + " when it has room" : away.until - now > 60_000 ? `${back} at about ${near(away.until, now)}` : back + " soon");
}
/** When a version went live: 21:52, 25 Dec. */
export const stamp = (at, now = Date.now()) => clock(at) + ", " + date(at, now);

const works = ({ status }) => ["starting", "working"].includes(status);
/** When something last happened in the conversation with an agent: a word of either side, or its work. since: for one where nothing has. */
export const lastAt = (agent, since) => agent.lastAt ?? agent.reportAt ?? since ?? Date.parse(agent.updatedAt);
/** The same to read, in a list. */
export const lastly = (agent, at = lastAt(agent), now) => (works(agent) ? "working now" : when(at, now));
/** Sorts { agent, at }, the latest first. Among those at work now the one who spoke last leads, or they would change places all the time. */
export const byLast = (a, b) => works(b.agent) - works(a.agent) || (works(a.agent) ? (b.agent.saidAt ?? b.at) - (a.agent.saidAt ?? a.at) : b.at - a.at);
