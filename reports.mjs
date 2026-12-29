// Report cards: what an agent has finished or found, in four short parts with details of their own. They ask for nothing, so they
// stand apart from the decisions and never count as waiting. What an agent writes becomes one, see `readReports`.
import { refuse } from "./refusal.mjs";
import { CLOSING, sameness, talkOf } from "./decisions.mjs";
import { linesOf, pyramid } from "./public/hud/pyramid.js";
import { reportLife } from "./public/hud/life.js";
import { LOOK, PARTS } from "./public/hud/report-parts.js";
import { saysMore } from "./rewording.mjs";
import { digest, shorten, squeeze } from "./text.mjs";

const MAX_TITLE = 200;
const MAX_PART = 20_000; // letters, with its details
const MAX_DONE = 200;
const KEEP_MS = 30 * 86_400_000; // as long as decisions
const SHOWN_MS = 7 * 86_400_000;
const UNTIL = /^Until:[ \t]+(\d{4}-\d\d-\d\dT\d\d:\d\dZ)$/i;
const MAX_SHOWN = 50; // done ones

/** A line that is a title: { name, rest }, with what stands behind the bold words. */
function titleIn(line) {
  const [, hash, , strong, rest] = /^ {0,3}(#{1,6}[ \t]+)?(?:(\*\*|__)(.+?)\2)?(.*)$/.exec(line.trimEnd());
  return strong ? { name: strong.trim(), rest: rest.trim() } : hash ? { name: rest.trim(), rest: "" } : null;
}
const keyOf = ({ name }) => {
  const words = name.replace(/^\d[.)]\s*/, "").replace(/[:.]$/, "").toLowerCase();
  return Object.keys(PARTS).find((key) => PARTS[key].toLowerCase() === words);
};
/**
 * The reports in a message: { reports: [{ title, parts: [{ key, text }] }], without }. One begins with the line
 * "**Report: <title>**" and has at least two of the four headings, or none of them and pictures to look at. It goes on to the next one, to "**Your decisions**" or to the end.
 * without: the message without them. Lines that close a decision stay in there.
 */
export function readReports(text) {
  if (!/report:/i.test(text)) return { reports: [], without: text };
  const all = [{ lines: [] }];
  for (const [line, code] of linesOf(text)) {
    const title = !code && titleIn(line), last = all.at(-1);
    const named = title && (!title.rest || title.name.endsWith(":")) && /^report:\s+(\S.*)$/i.exec(`${title.name} ${title.rest}`.trim())?.[1];
    if (named) all.push({ title: named, lines: [line], kept: [], parts: new Map(), loose: [] });
    else if (!last.title || (title && !title.rest && /^your decisions?:?$/i.test(title.name))) (last.title ? all[all.push({ lines: [] }) - 1] : last).lines.push(line);
    else {
      last.lines.push(line);
      const key = title && keyOf(title);
      if (!code && CLOSING.test(line)) last.kept.push(line);
      else if (key && !last.parts.has(key)) last.parts.set(key, [title.rest.replace(/^:\s*/, "")]);
      else ([...last.parts.values()].at(-1) ?? last.loose).push(line);
    }
  }
  const reports = [];
  const rest = all.flatMap(({ title, lines, kept, parts, loose }) => {
    if (!title) return lines;
    const metadata = loose.findIndex((line) => line.trim()), stamp = UNTIL.exec(loose[metadata]?.trim())?.[1], time = stamp && Date.parse(stamp);
    const until = Number.isFinite(time) && new Date(time).toISOString().slice(0, 16) + "Z" === stamp &&
      !loose.slice(metadata + 1).some((line) => /^Until:/i.test(line.trim())) ? time : null;
    if (until !== null) loose.splice(metadata, 1);
    const [first] = parts.values();
    first?.unshift(...loose); // anything other than valid metadata stays with the first part
    const said = Object.keys(PARTS).filter((key) => parts.has(key)).map((key) => ({ key, text: squeeze(parts.get(key).join("\n").trim(), MAX_PART) })).filter((p) => p.text);
    const look = loose.join("\n").trim();
    if (!parts.size && pyramid({ kind: "report", context: look }).gallery) said.push({ key: LOOK, text: squeeze(look, MAX_PART) });
    else if (said.length < 2) return lines;
    reports.push({ title: shorten(title, MAX_TITLE), parts: said, ...(until !== null && { until }) });
    return kept;
  });
  return { reports, without: reports.length ? rest.join("\n") : text };
}

const textOf = (r) => r.parts.map((p) => p.text).join("\n\n");
/**
 * The message that takes a comment on a report to an agent. On a decision a comment settles nothing. Here nothing waits for a yes, so it is
 * the player's word like any other. other: whoever gets it did not write the report.
 */
export function reportComment(r, part, text, { other = false } = {}) {
  const seen = other ? r.parts : r.parts.filter((p) => !part || p.key === part);
  const quote = [`**${r.title}**`, ...seen.map((p) => `${p.key === LOOK ? "" : `**${PARTS[p.key]}** `}${shorten(pyramid({ kind: "report", context: p.text }).lead, 1500)}`)].join("\n\n");
  return `About ${other ? "the" : "your"} report "${r.title}"${part ? `, the part "${PARTS[part]}"` : ""}. This is a comment on its card. Take it like any message from the player to you: if it reads as an order, it is one, so go and do it. If it asks something, answer it.\n\n${text}\n\n` +
    `[Map] What the player saw${r.by?.hears ? ", from the map, about a check of rules that you know" : other ? ", from an agent that is gone, so this comes to you" : ""}:\n${quote.replace(/^(?=.)/gm, "> ").replace(/^$/gm, ">")}`;
}

/**
 * Names what a report says, whatever its words: a vote belongs to that. As long as it is only worded anew, it goes by the fingerprint of the
 * first of these wordings (`same`). of: the wording that this was noted for. An older version changes the words without it, and then it says nothing.
 */
export const versionOf = (r) => (r.same?.of === r.exact ? r.same.version : r.exact);
/** What of a report can be news. Why it was written is none. */
const newsIn = (parts) => parts.filter((p) => p.key !== "why").map((p) => p.text).join("\n");
const MAX_WAS = 10;
/**
 * Keeps reports in `all`, a list that belongs to the saved world: { id, agentId, by, title, parts, exact, key, at, changedAt?, edition,
 * before?, pictures?, talk?, readTo, doneTo, doneAt?, former?, seen?, was?, rewordedAt?, same? }. A report is new, read or done. That is not kept, but
 * follows from up to when the player has seen its news (readTo) and put it away (doneTo): with something new in it, or a reply, it is new
 * again by itself. One that only says the same in other words stays where the player has it, see rewording.mjs.
 * before: the parts as the player had read them last. seen: the same while newer wordings said nothing new. was: the fingerprints of earlier
 * ones, which can be read again. talk: as in decisions.mjs, which also follows the replies.
 */
export function openReports({ all, now, pictures: copied = () => [] }) {
  const find = (id) => all.find((r) => r.id === id);
  /** When something last changed on it that the player should see. busy: whether an agent is still at its reply. */
  const newsOf = (r, busy = () => false) => Math.max(r.changedAt ?? r.at, ...(r.talk ?? []).map((t) => (t.reply && !(t.to && busy(t.to)) ? t.reply.at : 0)));
  const lifeOf = (r, news = newsOf(r)) => reportLife(r, now(), news);
  const isCalled = (title) => (r) => sameness(r.title) === sameness(title);

  function put(agentId, by, m, at, { title, parts, until = null }) {
    const exact = digest(title, ...parts.flatMap((p) => [p.key, p.text]), ...(until !== null ? [until] : [])), r = all.findLast((r) => r.agentId === agentId && isCalled(title)(r));
    if (r?.exact === exact) return void (r.key = m.key);
    if (r?.was?.includes(exact)) return;
    const id = digest("report", agentId, m.key, exact), pictures = copied(agentId, textOf({ parts }));
    const item = { title, parts, exact, key: m.key, pictures, until };
    if (!r) {
      all.push({ id, agentId, by, at, edition: 0, readTo: 0, doneTo: 0, ...item });
      const done = all.map((r) => ({ r, at: lifeOf(r).archivedAt })).filter((it) => it.at != null).sort((a, b) => b.at - a.at);
      for (const [n, { r, at }] of done.entries()) if (n >= MAX_DONE || now() - at > KEEP_MS) all.splice(all.indexOf(r), 1);
      return;
    }
    const { phase } = lifeOf(r), known = r.seen ?? r.parts, had = new Set((r.pictures ?? []).map((p) => p.id ?? p.src));
    const says = pictures.some((p) => !had.has(p.id ?? p.src)) || saysMore(newsIn(known), newsIn(parts)), quiet = !says && ["read", "done"].includes(phase);
    const was = [...(r.was ?? []), r.exact].slice(-MAX_WAS), rest = { by, former: null, edition: r.edition + 1, was, same: says ? null : { of: exact, version: versionOf(r) } };
    if (quiet) Object.assign(r, item, rest, { seen: known, rewordedAt: at });
    else {
      Object.assign(r, item, rest, { before: phase === "new" ? r.before : known, changedAt: Math.max(at, newsOf(r) + 1) });
      delete r.seen;
      delete r.rewordedAt;
    }
  }

  return {
    find,
    /** One that the app writes itself. by.hears: { agentId, townId } of whoever gets what the player says about it. */
    put,
    /** Reads what an agent said, from message number `from` on. again: some of it may have been read before, so an older wording changes nothing. */
    read(agentId, by, messages, { from, at, again = false }) {
      for (const [n, m] of [...messages.entries()].slice(from)) if (m.role === "assistant") for (const report of readReports(m.text).reports) {
        const known = again && all.findLast((r) => r.agentId === agentId && isCalled(report.title)(r));
        if (!known || messages.findIndex((o) => o.key === known.key) < n) put(agentId, by, m, at, report);
      }
    },
    /** The player has read it, up to the news of that time. done: true puts it away, false takes it back. */
    mark(id, seen, done) {
      const r = find(id) ?? refuse("That report is gone", 404);
      if (!Number.isFinite(seen)) refuse("Reload the page. It does not say what you have read");
      const life = lifeOf(r);
      if (life.phase === "expired" || done === false && !life.can.includes("bringBack")) return;
      seen = Math.min(seen, newsOf(r));
      r.readTo = Math.max(r.readTo, seen);
      if (done === true) Object.assign(r, { doneTo: seen, doneAt: now() });
      if (done === false) r.doneTo = 0;
    },
    /** The report that a decision names as its background: the newest with that title from the same agent or town. */
    named: (title, { agentId, by }) => all.findLast((r) => isCalled(title)(r) && (r.agentId === agentId || (by.townId && r.by.townId === by.townId))),
    /** The report that a message holds under this title, or null. */
    titled: (agentId, key, title) => (all.findLast((r) => r.key === key && isCalled(title)(r)) ?? all.findLast((r) => r.agentId === agentId && isCalled(title)(r)))?.id ?? null,
    /** A new governor takes over what the one before reported, with the comments on it. */
    succeed(agentId, heir, name) {
      for (const r of all) if (r.agentId === agentId) Object.assign(r, { agentId: heir, former: r.former ?? name });
    },
    rename(now) {
      for (const r of all) r.key = now(r.key);
    },
    pictures: () => all.flatMap((r) => r.pictures ?? []).flatMap((p) => p.id ?? []),
    /** For the player, newest first. to: who gets a comment, or null. asks: the decisions that name it as their background. */
    view({ fate, from, busy, to, asks }) {
      const shown = all.map((r) => { const news = newsOf(r, busy); return { r, news, life: lifeOf(r, news) }; }).sort((a, b) => b.news - a.news);
      const done = shown.filter(({ life }) => life.archivedAt != null && now() - life.archivedAt < SHOWN_MS)
        .sort((a, b) => b.life.archivedAt - a.life.archivedAt).slice(0, MAX_SHOWN);
      return [...shown.filter(({ life }) => life.archivedAt == null), ...done].map(({ r, news, life }) => ({
        id: r.id, kind: "report", state: life.phase === "expired" ? "done" : life.phase, news, agentId: r.agentId, ...r.by, from: from(r), former: r.former ?? null, to: to(r), title: r.title,
        parts: r.parts, version: versionOf(r), before: life.phase === "new" && r.before ? r.before : null, source: r.key, at: r.at, changedAt: r.changedAt ?? null, edition: r.edition,
        doneAt: life.archivedAt ?? null, ...(r.rewordedAt && { rewordedAt: r.rewordedAt }), ...(r.until != null && { until: r.until, life: { phase: life.phase, can: life.can } }), talk: talkOf(r, { fate, busy }), asks: asks(r),
        pictures: (r.pictures ?? []).map(({ src, alt, id, width, height, why }) => ({ src, alt, id, ...(id ? { width, height } : { why }) })),
      }));
    },
  };
}
