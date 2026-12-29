// What advisors and their visits write, taken apart for the page. Nothing in here touches the page.

// ---- Visits

const RUNNING = ["starting", "looking"];
export const isRunning = (visit) => RUNNING.includes(visit.state);
/** Newest first, by the last thing that happened to it. */
const lastOf = (visit) => visit.endedAt ?? visit.startedAt ?? visit.askedAt;

/**
 * Visits that run now, by the place where they show on the map: { id, q, r, townId, all:[{ advisor, visit }] }. That is the
 * tile when it is known, and otherwise the town. Several at one place share it.
 */
export function posts(advisors, towns) {
  const out = new Map();
  for (const advisor of advisors) for (const visit of advisor.visits) {
    const town = isRunning(visit) && towns.find((t) => t.id === visit.townId);
    if (!town) continue;
    const { q, r } = visit.q == null ? town : visit, id = visit.q == null ? town.id : `${q},${r}`;
    if (!out.has(id)) out.set(id, { id, q, r, townId: town.id, all: [] });
    out.get(id).all.push({ advisor, visit });
  }
  return [...out.values()];
}
/** All visits to a town, newest first: [{ advisor, visit }]. */
export const visitsTo = (townId, advisors) => advisors.flatMap((advisor) => advisor.visits.filter((v) => v.townId === townId).map((visit) => ({ advisor, visit })))
  .sort((a, b) => isRunning(b.visit) - isRunning(a.visit) || lastOf(b.visit) - lastOf(a.visit));

/** What a visit did outside its bounds, in a few words, or null. */
export function strayed({ outside = [] }) {
  if (!outside.length) return null;
  const network = outside.some((o) => /: (?:network|non-public network|public web reading)$/.test(o)), files = outside.some((o) => /outside the allowed/.test(o));
  return [network && "used the network", files && "read outside its folders"].filter(Boolean).join(" and ") || "went outside its bounds";
}

/** A report without the caveat about its model that the app ends it with. The page shows that once for each advisor. */
export const withoutCaveat = (text, caveat) => (caveat && text.trimEnd().endsWith(caveat) ? text.trimEnd().slice(0, -caveat.length).trimEnd() : text);
/** The report as the visit wrote it. The app also adds a line with what it saw outside, which has a mark of its own. */
export const READING_WARNING = "This visit’s file and network limits are instructions, not a sandbox.";
export const reportOnly = (text, caveat) => withoutCaveat(text, caveat ?? READING_WARNING).replace(/\n\nObserved outside access: [^\n]*\s*$/, "").trim();

/**
 * What advisors may call for, among everything else that calls. That one has said something is a dot in the list and no call.
 * All that is wrong with one advisor is one call, until the player has dealt with all of it. Its `about` has the IDs.
 */
export function quieter(calls) {
  const wrong = new Map(), out = [];
  for (const call of calls) {
    if (!call.advisorId || call.type === "maybe") out.push(call);
    else if (call.type === "report") continue;
    else if (wrong.has(call.advisorId)) wrong.get(call.advisorId).about.push(call.id);
    else out.push(wrong.set(call.advisorId, { ...call, id: "advisor:" + call.advisorId, about: [call.id] }).get(call.advisorId));
  }
  return out;
}

// ---- Lessons

/** The lessons in a file as an advisor writes it: [{ date, text, case }]. */
export const lessonsIn = (file) => file.replace(/\r\n?/g, "\n").split(/^[-*] +/m).slice(1).map((raw) => {
  const [, date = null, rest] = /^(?:(\d{4}-\d\d-\d\d):\s*)?(.*)$/.exec(raw.replace(/\s+/g, " ").trim());
  const [, text = rest, taught = null] = /^(.+?)\s+Case:\s*(.+)$/.exec(rest) ?? [];
  return { date, text, case: taught };
});
/**
 * What each version of the lessons changed: [{ at, used, first, total, added:[text], gone:[text] }], newest first. One that was
 * not used changed nothing, and the next one is compared with the last that was. One without a change is left out.
 */
export function lessonChanges(history) {
  let before = null;
  const out = [];
  for (const { at, used, text } of history.toReversed()) {
    const now = lessonsIn(text).map((l) => l.text);
    if (used) {
      const old = before ?? [], added = now.filter((l) => !old.includes(l)), gone = old.filter((l) => !now.includes(l));
      if (added.length || gone.length) out.push({ at, used, first: before === null, total: now.length, added, gone });
      before = now;
    } else out.push({ at, used, first: false, total: now.length, added: [], gone: [] });
  }
  return out.reverse();
}

// ---- Jobs

const HEAD = /^\s*---\r?\n([^]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
/** A profile or a job: { name, specialty, summary, when, model, neverOnClaude, instructions }, as far as it says so. The server reads it the same way. */
export function profileOf(text) {
  const head = HEAD.exec(text), said = {};
  for (const line of head?.[1].split(/\r?\n/) ?? []) {
    const [, field, value] = /^(name|specialty|summary|when|model|never-on-claude):\s*(.*?)\s*$/i.exec(line) ?? [];
    if (!value && !/^when$/i.test(field)) continue; // an empty "when" clears it
    if (/^never/i.test(field)) said.neverOnClaude = /^true$/i.test(value);
    else if (field) said[field.toLowerCase()] = value.replace(/^(["'])(.*)\1$/, "$2");
  }
  return { ...said, instructions: (head ? text.slice(head[0].length) : text).trim() };
}
const flatten = (text) => text.replace(/\s+/g, " ").trim();
/** The text of a job for the server. What stands above it is what the player wrote in fields of their own. */
export const jobOf = ({ specialty, when, instructions }) =>
  `---\n${flatten(specialty) && `specialty: ${flatten(specialty)}\n`}when: ${flatten(when)}\n---\n${instructions.trim()}\n`;

export const isSecurity = (specialty) => /secur/i.test(specialty ?? "");
/** Whether a model may work for an advisor that is never on Claude. The server decides, by the same rule. */
export const isApart = (model) => !/claude|anthropic|opus|sonnet|haiku|fable|mythos/i.test(model) && /^(?:antigravity\/gemini-[\w.-]+|omp(?:-[\w-]+)?\/openai-codex\/gpt-[\w.-]+)$/.test(model);

// ---- What is said in a conversation

const DEEDS = ["visit", "letter", "lessons", "job", "tool"];
const FIELD = /^(town|tile|work|to|visit|player):[ \t]*(.*)$/i;
/**
 * What an advisor asks the app to do stands in blocks of its message. Returns the message without them, and them:
 * { words, deeds:[{ kind, text, town?, to?, work? }] }. One that is still being written has text: null.
 */
export function deedsIn(message) {
  const words = [], deeds = [];
  let open = null;
  for (const line of message.split(/\r?\n/)) {
    const [, fence, info] = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/.exec(line) ?? [];
    if (!open) {
      if (fence) open = { kind: line[0] === "`" && DEEDS.includes(info) ? info : null, fence, lines: [] };
      if (!open?.kind) words.push(line);
      continue;
    }
    if (!open.kind) words.push(line);
    if (fence?.startsWith(open.fence) && !info && (!open.kind || line[0] === "`")) {
      if (open.kind) deeds.push(read(open));
      open = null;
    } else if (open.kind) open.lines.push(line);
  }
  if (open?.kind) deeds.push({ kind: open.kind, text: null });
  return { words: words.join("\n").replace(/\n{3,}/g, "\n\n").trim(), deeds };
}
function read({ kind, lines }) {
  const deed = { kind }, rest = lines.join("\n").trim().split("\n");
  if (kind === "visit" || kind === "letter")
    for (let m; (m = FIELD.exec(rest[0] ?? "")); rest.shift()) deed[m[1].toLowerCase()] = m[2].trim();
  return { ...deed, text: rest.join("\n").trim() };
}
/** Who wrote a message that is not the player's, and what: { who, text }, or null. The app marks the letters of advisors, the reports of visits and its own notes. */
export function noteOf({ id, body }) {
  if (!id?.startsWith("advisornote") || !body?.prompt) return null;
  const { prompt } = body, [, name] = /\[Map\] From (.+?), an advisor of the player\./.exec(prompt) ?? [];
  if (name) return { who: name + ", your advisor", text: letterOf(prompt).text };
  const [, chief, words] = /^\[Map\] A direction from (.{1,40}?), the chancellor\. Number \d+\.[^\n]*\n\n([^]*)\n\n\[Map\] Follow it like a priority of the player /.exec(prompt) ?? [];
  if (chief) return { who: chief + ", your chancellor", text: words };
  const [head] = /^\[Map\] The report of your visit .*\n\n/.exec(prompt) ?? [];
  return head ? { who: "A visit", text: prompt.slice(head.length) } : { who: "The app", text: prompt.replace(/^\[Map\] /, "") };
}
/** A letter from an advisor as its governor gets it, without what the app says about it: { text, player }. player: words of the player that came along. */
export function letterOf(text) {
  const [letter, ...notes] = text.split(/\n\n\[Map\] /), quoted = notes.find((n) => n.startsWith("The player wrote"));
  return { text: letter, player: quoted?.split("\n").slice(1).map((l) => l.replace(/^> ?/, "")).join("\n").trim() || null };
}
