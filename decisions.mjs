// The decisions agents need from the player: read from what they write, and kept until something settles them for certain.
import { refuse } from "./refusal.mjs";
import { isAskTool } from "./permission.mjs";
import { isLoose, printOf } from "./reading.mjs";
import { isFirst as isBrief, stopOf } from "./public/hud/said.js";
import { groupAnswer } from "./public/hud/grouped.js";
import { PICTURE, isPicture, picturesIn, previewOf, pyramid } from "./public/hud/pyramid.js";
import { linkIn } from "./public/hud/card-links.js";
import { CHANGED, FALLBACK, MAX_SEND_AGE, WAITED_A_DAY, contextText, planText, withoutFallback } from "./public/hud/standing.js";
import { asksPlayer, become, isStuck, laterLimit, laterUntil, letterLife, onServer, requestLife } from "./public/hud/life.js";
import { condense, digest, shorten, squeeze } from "./text.mjs";
import { BACKGROUND, IN_WORDS, lacks } from "./cards.mjs";
import { readReports } from "./reports.mjs";

const MAX_QUESTION = 300;
const MAX_ANSWER = 15_000;
const MAX_CLOSED = 200;
const KEEP_MS = 30 * 86_400_000; // as long as the receipts of messages
const SHOWN_MS = 7 * 86_400_000;
const REPEAT_MS = 3 * 86_400_000; // how long an answer counts as "in the last days"
const OLD_MS = 6 * 3_600_000; // after this, a card that waits may not be true any more. Also how long an agent has peace after such a question
const isNight = (at) => new Date(at).getUTCHours() >= 22 || new Date(at).getUTCHours() < 6; // the player's clock is an hour or two ahead
/** Whether nobody is bothered now with something from `since`: at night, unless the player has opened the map after that. */
export const isQuiet = (at, since, opened) => isNight(at) && !(opened >= since);
/** Whether something is due before this night is over. */
export const isDueTonight = (at, due) => isNight(at) && due > at && due - at < 8 * 3_600_000 && isNight(due);
const OLD = "old:"; // what `noted` needs to know of a card that was asked about for its age
const MAX_SHOWN = 50; // settled ones
const MAX_LATE = 5;
const MAX_HEARD = 50;
const MAX_VERSIONS = 5; // earlier ones of a card
const MAX_COMMENTS = 40; // on a card
const MAX_REPLY = 4000;
export const APPROVE = "approve";
const DISMISSED = "You put it aside";
const ANEW = "It was asked anew";
const URGENCY = ["permission", "request", "plan", "question"]; // request: a question asked with a tool, see asking.mjs. Its agent stands still
const STOPS = ["permission", "request"]; // what Paseo waits for

const CODE = /(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g;
const EMPHASIS = /(?<![\p{L}\p{N}*_])(\*{1,3}|_{1,3}|~~)(?=[^\s*_])(.{1,1000}?)(?<=\S)\1(?![\p{L}\p{N}*_])/gu;
/** One line without markup. What stands in code keeps its signs and its spaces. */
function plain(text) {
  const codes = [], strip = (t) => t.replace(EMPHASIS, "$2");
  const bare = strip(strip(text.replace(CODE, (all, mark, code) => (codes.push(code), "\uE000")).replace(/\[([^[\]\n]{1,300})\]\([^()\n]{0,2000}\)/g, "$1")));
  return bare.replace(/\s+/g, " ").trim().replace(/\uE000/g, () => codes.shift() ?? "");
}
/** What two ways to write the same question have in common. */
export const sameness = (text) => plain(text).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// ---- What agents write

const EXACT = "2:"; // how these fingerprints are made. One from before says nothing about a new one
const PLAN = "Plan for approval";
const NUMBERED = /^( {0,3})(?:[-*+•]|\d+[.)])(\s+(?:\*\*|__))/gm;
/** The number a question has in the list does not count. */
const unnumbered = (text) => text.replace(NUMBERED, "$1-$2");
const NAMED_PLAN = new RegExp(`^${PLAN}(?: ?:(?: (\\S.*))?)?$`, "i");

const TITLE = /^ {0,3}(?:#{1,6}[ \t]+)?(?:\*\*|__)?your decisions?:?(?:\*\*|__)?:?\s*$/i;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const BULLET = /^(\s*)(?:[-*+•]|\d+[.)])\s+(\S.*)$/;
const MARKER = /^\s*(?:[-*+•]|\d+[.)])\s+/;
export const CLOSING = /^\s*(?:(?:[-*+•]|\d+[.)])\s+)?[*_]*(settled|withdrawn)[*_]*\s*:[*_]*\s*(\S.*)$/i;
const SUGGESTED = /\s*\(suggested\)/i;
const WAS = /^\s*was:\s+(\S.*)$/i;
const TOPIC = /^Topic:[ \t]+(\S.{0,59})$/i;
const DEADLINE = /^By:[ \t]+(\d{4}-\d\d-\d\dT\d\d:\d\dZ)[ \t]+[—–-][ \t]+(\S.{0,239})$/i;
const width = (margin) => margin.replaceAll("\t", "    ").length;

/**
 * Code and quotes stay in the context but never give instructions. Indentation is relative to the list item, so
 * a nested option is not a code block. An unclosed fence runs to the end of the message.
 */
function codeLines() {
  let fence = null, limit = 4;
  return (line, indent, contentIndent = 0) => {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (indent < limit && mark && !mark[2] && mark[1][0] === fence[0] && mark[1].length >= fence.length) fence = null;
      return true;
    }
    if (indent >= contentIndent + 4 || /^\s*>/.test(line)) return true;
    if (!mark || mark[1][0] === "`" && mark[2].includes("`")) return false;
    limit = (indent >= contentIndent ? contentIndent : 0) + 4;
    fence = mark[1];
    return true;
  };
}

/** What a bullet asks: { question, rest, plan }, or null when its first words are not a question or a plan in bold. */
function askedIn(text) {
  const [all, , inside] = /^(\*\*|__)(?=\S)(.*?\S)\1(?![\p{L}\p{N}*_])/u.exec(text.replace(CODE, (code) => "x".repeat(code.length))) ?? [];
  if (!all) return null;
  const bold = plain(text.slice(2, 2 + inside.length)), rest = text.slice(all.length), named = NAMED_PLAN.exec(bold);
  if (named) return { question: named[1] ? bold : plain(bold + " " + rest), rest: rest.trimStart(), plan: true };
  const behind = /^[?？؟]/.exec(rest)?.[0] ?? "";
  return behind || /[?？؟][^\p{L}\p{N}]*$/u.test(bold) ? { question: bold + behind, rest: rest.slice(behind.length).trimStart() } : null;
}

/**
 * The options in what belongs to a question: the one list in which exactly one line has the mark "(suggested)", each
 * option a line of its own. Any other list is something the agent wants to say. at: the lines they stand on. opinions: the only
 * list there is holds the options, and none of them has to be suggested.
 */
function optionsOf(lines, skip, base, opinions = false) {
  const lists = [[]];
  for (const [n, line] of lines.entries()) {
    if (!line.trim() || (!skip[n] && linkIn(line))) continue; // a link of the card is never an option, also as a bullet beside them
    const [, margin, text] = (!skip[n] && BULLET.exec(line)) || [], list = lists.at(-1), level = list[0]?.level;
    const indent = width(/^\s*/.exec(line)[0]);
    if (list.length && indent > level) list.simple = false; // something belongs to an option
    else if (margin !== undefined && indent > base) (list.length && indent < level ? lists[lists.push([]) - 1] : list).push({ n, text, level: indent });
    else if (list.length) lists.push([]);
  }
  const marked = lists.filter((list) => list.some((o) => opinions || SUGGESTED.test(o.text))), [list] = marked;
  if (marked.length !== 1 || list.simple === false || list.length < 2 || list.length > 6 || !opinions && list.filter((o) => SUGGESTED.test(o.text)).length !== 1) return null;
  const shots = list.map((o) => picturesIn(o.text)[0]);
  // A picture of an option stands before or after its words, or instead of them.
  const labels = list.map((o, n) => plain(o.text.replace(SUGGESTED, "").replace(PICTURE, "").replace(/^\s*[—–:-]\s+|\s+[—–:-]\s*$/g, "")) || shots[n]?.alt);
  if (labels.some((l) => !l || l.length > 200) || new Set(labels.map((l) => l.toLowerCase())).size < labels.length) return null;
  return { at: list.map((o) => o.n), options: labels.map((label, n) => ({ id: String(n + 1), label, ...(SUGGESTED.test(list[n].text) && { suggested: true }), ...(shots[n] && { picture: shots[n].src }) })) };
}

/** The line that names what a question was called before: { n, title }. Only what can be a title counts, so "Was: 5 MB" stays a line of text. */
function calledBefore(lines, skip) {
  for (const [n, line] of lines.entries()) {
    const title = !skip[n] && plain(WAS.exec(line)?.[1] ?? "");
    if (title && (/[?？؟][^\p{L}\p{N}]*$/u.test(title) || NAMED_PLAN.test(title))) return { n, title };
  }
  return null;
}

const QUESTION = /^Question( for all)?:[ \t]+(\S.{0,199})$/i;
const SEVERAL = /^Answer:[ \t]+several\.?$/i;
const MAX_QUESTIONS = 6, MAX_POINTS = 12; // on a card, and on one with pictures between them
/**
 * Indented question blocks at the top of one card, with the pictures they are about between them. Invalid groups never offer a partial set
 * of choices. gallery: those pictures, [{ src, alt }]. A question that stands below one picture is about that one (`about`, its src). Below
 * several, above the first one or as "Question for all:" it is about the whole.
 */
function groupOf(lines, skip, base, plan) {
  const deep = (n) => width(/^[ \t]*/.exec(lines[n])[0]), shows = (n) => !skip[n] && deep(n) >= base && isPicture(lines[n]);
  const titleAt = (n) => !skip[n] && deep(n) === base && QUESTION.exec(plain(lines[n]));
  const asks = lines.findIndex((line, n) => n > 0 && titleAt(n));
  if (asks < 0 || lines.slice(1, asks).some((line, n) => skip[n + 1] || /^(?:\*\*|__)details/i.test(line.trim()))) return null;
  const early = lines.findIndex((line, n) => n > 0 && shows(n)), first = early > 0 && early < asks ? early : asks;
  const questions = [], gallery = [];
  let i = first, above = [], asked = false; // above: the pictures right above. asked: whether a question stands below them already
  const show = (line) => {
    if (asked) above = [];
    asked = false;
    for (const it of picturesIn(line)) {
      above.push(it.src);
      if (!gallery.some((p) => p.src === it.src)) gallery.push(it);
    }
  };
  for (; i < lines.length; ) {
    const [, forAll, words] = titleAt(i) || [];
    if (!words) {
      if (shows(i)) show(lines[i]);
      // Words between a picture and its question belong to its caption, unless they route the card.
      else if (lines[i].trim() && !(i < asks && ROUTES.test(lines[i]))) {
        if (asked || !gallery.length || skip[i] || deep(i) < base || BULLET.test(lines[i]) || /^(?:\*\*|__)/.test(lines[i].trim())) break;
        const it = gallery.at(-1);
        it.alt = [it.alt, plain(lines[i])].filter(Boolean).join(". ");
      }
      i++;
      continue;
    }
    const start = ++i;
    while (i < lines.length && (!lines[i].trim() || deep(i) > base)) i++;
    const inside = Array.from({ length: i - start }, (_, n) => start + n).filter((n) => lines[n].trim() && shows(n) && !BULLET.test(lines[n]));
    if (inside.length) for (const n of inside) show(lines[n]);
    asked = true;
    const rows = lines.slice(start, i).map((row, n) => inside.includes(start + n) ? "" : row), hidden = skip.slice(start, i), top = rows.findIndex((row) => row.trim());
    const mode = top >= 0 && !hidden[top] && plain(rows[top]), multi = SEVERAL.test(mode), free = IN_WORDS.test(mode) || top < 0;
    const choices = optionsOf(rows, hidden, base, true);
    if (rows.some((row, n) => row.trim() && (hidden[n] || !(n === top && (free || multi)) && !choices?.at.includes(n))) || (free ? choices : !choices)) return { questions: null };
    questions.push({ title: words, options: choices?.options ?? [], ...(multi && { multi: true }), ...(!forAll && above.length === 1 && { about: above[0] }) });
  }
  // The same question for each picture is several questions. Each needs a name of its own.
  const same = (q, o) => sameness(q.title) === sameness(o.title), twice = questions.filter((q) => questions.some((o) => o !== q && same(q, o)));
  for (const q of twice) q.title = `${q.title} (${gallery.find((p) => p.src === q.about)?.alt.slice(0, 60) || "for all"})`;
  const fits = gallery.length ? questions.length <= MAX_POINTS : questions.length >= 2 && questions.length <= MAX_QUESTIONS;
  const left = lines.slice(i).findIndex((line, n) => titleAt(i + n)), details = lines.slice(i).findIndex((line) => /^(?:\*\*|__)details/i.test(line.trim()));
  if (plan || !fits || left >= 0 && (details < 0 || left < details) || questions.some((q, n) => questions.some((o, m) => m < n && same(q, o)))) return { questions: null };
  return { questions, first, end: i, gallery };
}

const ROUTES = /^\s*(?:was|topic|by|answer|background|link|without an answer):[ \t]/i;
/** Only the top of a card can supply routing hints. In details or code these are ordinary terms. */
function routingOf(lines, skip, base) {
  const hints = [], recognized = { topic: [], deadline: [], free: [], background: [], fallback: [] };
  for (let n = 1; n < lines.length; n++) {
    const line = lines[n], text = line.trim();
    if (!text) continue;
    if (skip[n] || width(/^[ \t]*/.exec(line)[0]) <= base) break;
    if (WAS.test(line) || isPicture(line) || linkIn(line)) continue; // links stay in the text: they are terms of the card, and older pages show them there
    const topic = TOPIC.exec(text);
    if (topic) { recognized.topic.push({ n, value: topic[1] }); continue; }
    if (IN_WORDS.test(text)) { recognized.free.push({ n, value: true }); continue; }
    const background = BACKGROUND.exec(text);
    if (background) { recognized.background.push({ n, value: plain(background[1]) }); continue; }
    const fallback = FALLBACK.exec(line);
    if (fallback) { recognized.fallback.push({ n, value: fallback[1].trim() }); continue; }
    const match = DEADLINE.exec(text);
    if (!match) break;
    const at = Date.parse(match[1]);
    if (!Number.isFinite(at) || new Date(at).toISOString().slice(0, 16) + "Z" !== match[1]) break;
    recognized.deadline.push({ n, value: { at, consequence: match[2] } });
  }
  const routing = {};
  for (const [key, list] of Object.entries(recognized)) if (list.length === 1) {
    routing[key] = list[0].value;
    // Unlike routing hints, this is a term of the card. Older pages also show it in the text.
    if (key !== "fallback") hints.push(list[0].n);
  }
  return { routing, hints };
}

/**
 * The questions in a report and the ones it closes. docs/CONTRACT.md has the form, and there are no others: the title
 * alone on its line, and under it bullets that begin with a question in bold. All that follows such a bullet belongs to
 * it, unchanged, up to the next one or a heading. rest: the text without these questions. A paragraph or another bullet
 * after them that stands no deeper than they do is in there too, as it may be about something else. Reports are cards of their own, and in
 * none of this.
 * @returns {{questions:{question:string, context:string, options:object[], plan?:boolean, was?:string}[], closings:{word:string, text:string}[], rest:string}}
 */
export function readDecisions(message) {
  const { reports, without: text } = readReports(message);
  const raw = text.split("\n"), lines = raw.map((line) => line.trimEnd()), items = [], closings = [], rest = [], omitted = new Set(), inCode = codeLines();
  let inside = false, item = null, blank = false, apart = false;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n], indent = width(/^\s*/.exec(line)[0]);
    const skipped = inCode(line, indent, item?.contentIndent);
    if (!skipped) {
      const [, word, said] = (indent < 4 && CLOSING.exec(line)) || [];
      if (word) closings.push({ word: word.toLowerCase(), text: said });
      if (TITLE.test(line) || HEADING.test(line)) {
        inside = TITLE.test(line);
        item = null;
        if (!inside) rest.push(raw[n]);
        continue;
      }
      const [, margin, bullet] = (inside && BULLET.exec(line)) || [];
      if (margin !== undefined && indent < 4 && (!item || indent <= item.base)) {
        let words = bullet, last = n, asked = askedIn(words);
        // A long question can go on in the next lines, but never across the start of another block.
        while (!asked && /^(\*\*|__)/.test(words) && last < n + 5) {
          const next = lines[last + 1];
          if (!next?.trim() || /^(?: {4}|\s*(?:\t|>|`{3,}|~{3,}))/.test(next) || HEADING.test(next) || BULLET.test(next)) break;
          asked = askedIn((words += " " + lines[++last].trim()));
        }
        if (asked) {
          blank = apart = false;
          items.push((item = { ...asked, base: indent, contentIndent: width(line.slice(0, line.length - bullet.length)),
            opening: raw.slice(n, last + 1).join("\n"), from: last, lines: [asked.rest + raw[last].slice(lines[last].length)], skip: [false] }));
          n = last;
          continue;
        }
      }
    }
    if (line.trim()) apart ||= Boolean(item) && !skipped && indent <= item.base && (blank || BULLET.test(line));
    blank = !line.trim();
    if (!item || apart) rest.push(raw[n]);
    item?.lines.push(raw[n]);
    item?.skip.push(skipped);
  }
  const questions = items.map(({ question, base, contentIndent, opening, from, lines, skip, plan }) => {
    const group = groupOf(lines, skip, contentIndent, plan);
    const found = group ? null : optionsOf(lines, skip, base), short = shorten(question, MAX_QUESTION), before = calledBefore(lines, skip);
    const { routing, hints } = routingOf(lines, skip, base);
    for (const n of hints) omitted.add(from + n);
    const keep = (_, n) => !found?.at.includes(n) && n !== before?.n && !hints.includes(n);
    const content = lines.filter(keep), start = content.findIndex((line) => line.trim()), end = content.findLastIndex((line) => line.trim());
    const prefix = short !== question ? question + "\n" : "", below = start < 0 ? "" : content.slice(start, end + 1).join("\n").replace(/\r$/, "");
    const offset = (n) => Math.min(below.length, content.slice(start, lines.slice(0, n).filter(keep).length).reduce((sum, line) => sum + line.length + 1, 0)) + prefix.length;
    // The bullet itself, "2." or "1.", and how far that moves the lines below it, are not part of what is asked.
    const terms = lines.filter((_, n) => !hints.includes(n)), more = terms.slice(1, terms.findLastIndex((line) => line.trim()) + 1);
    const deep = Math.min(contentIndent, ...more.filter((line) => line.trim()).map((line) => /^ */.exec(line)[0].length));
    return { question: short, context: prefix && !below ? question : prefix + below, options: found?.options ?? [],
      exact: EXACT + digest(opening.replace(MARKER, ""), more.map((line) => line.slice(deep)).join("\n")), ...(plan && { plan }), ...(before && { was: before.title }), ...routing,
      ...(group?.questions && { questions: group.questions, groupRange: [offset(group.first), offset(group.end)], ...(group.gallery.length && { gallery: group.gallery }) }) };
  });
  return { questions, closings, reports: reports.length, rest: questions.length ? rest.join("\n") : text, ...((omitted.size || reports.length > 0) && { withoutRouting: raw.filter((_, n) => !omitted.has(n)).join("\n") }) };
}

// The live version's plan recognizer. Use it only to recover a button the saved world says was waiting.
const OLD_TITLE = /(?<!^ *>.*\n|^(?!#).*[\p{L}\p{N},] *\n)^ {0,3}(?:#{1,6} +[*_]{0,3}(?:\d+[.)] +)?)?[*_]{0,3}(?:\p{Extended_Pictographic}\uFE0F? *)?[*_]{0,3}(?:(?:revised|updated|new) )?Plan for approval[*_]{0,3}(?: *$|:| *[—–]| --? | \(|(?<dot>\.)(?=[\s*_]|$))(?<more>.*)$/gimu;
const OLD_SETTLED = "approved|accepted|settled|superseded|rejected|declined|cancell?ed|withdrawn";
const OLD_OVER = OLD_SETTLED + "|replaced|dropped|obsolete|outdated|postponed|done|finished|already|not?|none|nothing|never|later|soon|tomorrow|pending|waiting|tbd|to follow|on hold";
const OLD_TITLE_OVER = new RegExp("\\b(?:" + OLD_OVER + "|once|until)\\b|^\\W*(?:I|you|we|it|this|that|there)\\b", "i");
const OLD_TEXT_OVER = new RegExp("^\\W*(?:" + OLD_OVER + ")\\b|\\b(?:is|was|been|you) (?:now |already )?(?:" + OLD_SETTLED + ")\\b"
  + "|\\bI(?: have)? (?:take|took|taken)\\b[^.\\n]{0,80}\\bback\\b|\\bI(?:['’]ll| will) (?:write|send|make) (?:it|one|the plan)\\b", "i");
function oldPlan(text) {
  const inCode = codeLines();
  const own = text.split(/\r?\n/).map((line) => inCode(line.trimEnd(), width(/^\s*/.exec(line)[0])) ? (/^ *>/.test(line) ? ">" : "") : line).join("\n");
  const title = [...own.matchAll(OLD_TITLE)].at(-1);
  if (!title) return false;
  const { dot, more } = title.groups;
  if (OLD_TITLE_OVER.test(more) || (!dot && /[.!?…][*_)\s]*$/.test(more))) return false;
  const below = (dot ? more + "\n" : "") + own.slice(title.index + title[0].length).replace(/^#.*$/gm, "");
  const [first] = below.trim().split(/\n\s*\n/);
  return !OLD_TEXT_OVER.test(first.replace(/\b(?:once|until|unless|when|after|if)\b[^.;\n]*/gi, "")) &&
    below.split(/(?<=[.!?\n])/).some((part) => !part.endsWith("?") && /\p{L}{2}\P{L}+\p{L}{2}/u.test(part));
}

/** Whether all of a message is on cards: it asks, closes, reports, or holds a plan, and says nothing else. */
export function isOnCards(text) {
  const { questions, closings, reports, rest } = readDecisions(text);
  return questions.some((q) => q.plan) || (questions.length + closings.length + reports > 0 && !rest.split("\n").some((line) => line.trim() && !CLOSING.test(line)));
}
const parsed = new WeakMap();
const readCards = (m) => parsed.get(m) ?? parsed.set(m, readDecisions(m.text)).get(m);
const wordsOf = (m) => readCards(m).withoutRouting ?? m.text;
/** What an agent went on to say in the turn in which it wrote this message, or null. Repeating the same words or changing routing alone adds no terms. */
export function afterwards(message, messages) {
  const terms = unnumbered(wordsOf(message));
  return messages.slice(messages.indexOf(message) + 1).filter((m) => m.turn === message.turn && m.role === "assistant" && !stopOf(m.text)
    && unnumbered(wordsOf(m)) !== terms).map((m) => readCards(m).rest.trim()).filter(Boolean).join("\n\n") || null;
}

/** What was said on a card, for the player. busy: until an agent rests, what it says may only be a word on the way. */
export const talkOf = ({ talk = [] }, { fate, busy }) => talk.flatMap(({ id, text, part, at, arrived, to, reply }) => {
  const told = arrived ? { state: "delivered" } : fate(id) ?? { state: "unsure" }, atWork = Boolean(to) && busy(to);
  const mine = { id, mine: true, text, ...(part && { part }), at, ...told, life: letterLife(told), ...(atWork && { reading: true }) };
  return !reply || atWork ? [mine] : [mine, { id: reply.key, mine: false, text: reply.text, at: reply.at, ...(reply.cut && { cut: true }) }];
});

/** What the player says about its options and in words, as one text for the agent. */
const spoken = ({ d, option, text }) =>
  [option && `"${labelOf(d, option)}"`, text].filter(Boolean).join(option && text?.includes("\n") ? "\n\n" : ". ");
const labelOf = (d, option) => d.options.find((o) => o.id === option)?.label ?? null;
const answerOf = (d) => labelOf(d, d.answer.option) ?? d.answer.text;
/** Whether the player typed something with an answer. To a card with several questions, the map makes a text also of mere taps. */
const hasWords = (answer) => Boolean(answer?.group ? answer.group.some((it) => it.text) : answer?.text);

/** How a message begins that the player wrote in the feed, where others can write too. */
export const FROM_FEED = "From my TinyCloud feed: ";

const MAX_QUOTE = 12_000; // for all that one message quotes
/** What has to fit into one message with answers, with what it quotes. */
export const MAX_ANSWERS = 45_000;
/**
 * A choice on a plan, whatever it is called, counts only for the agent that wrote the plan. So the choice names that agent
 * (`writer`) in the message that carries it, and `plans.send` in game.mjs asks this right before every message leaves. It
 * does not need the decision for that: that one may have changed hands, or be gone with a world that was put back.
 */
export const isForAnother = (given, agentId) => given.some(({ writer }) => writer && writer !== agentId);
const writerOf = (d) => d.writer ?? d.agentId;
/** An answer as its message carries it. */
export const carried = ({ d, option, text, shown, group }, more) => ({ id: d.id, option, text, shown, ...more, ...(group && { group }), ...(d.kind === "plan" && option !== null && { writer: writerOf(d) }) });
const GUARD = "This answers what is quoted here. If it has changed since, don't act on it, and ask again.";
/**
 * What the player had in front of them, for the agent to compare with what holds now: an answer can be late, and the look
 * before it leaves can miss something. beside: the words of the message itself. Each line is quoted, so that nothing in it can
 * pass for a line of the map. A question asked with a tool is closed by then, and nobody can have changed it. sights: decision ->
 * { folded, summary, heard }, what was folded and the last reply to a comment that was on the screen.
 */
export function quoteText(decisions, beside, sights) {
  const asked = decisions.filter((d) => d.kind !== "request"), room = Math.min(MAX_QUOTE, Math.max(1000, Math.floor((44_000 - Buffer.byteLength(beside)) / 3)));
  if (!asked.length) return "";
  const text = termsText(asked, room, sights);
  const summary = asked.some((d) => sights?.get(d)?.summary);
  return `[Map] What the player saw${text.includes("…") ? ' ("…" stands for words left out)' : ""}:\n${text.replace(/^(?=.)/gm, "> ").replace(/^$/gm, ">")}\n\n${GUARD}${summary ? " Do not act on terms that were only in Details. Put those in the short part and ask again." : ""}`;
}
const MAX_TALK = 1500; // of what was said on a card, in a quote
/** The pictures of a card, for the agent to compare with its files. Of a copy it can only tell whether it is the same. */
const picturesText = (pictures) => pictures.length > 0 && [
  pictures.some((p) => p.id) && "Pictures on the card: " + pictures.filter((p) => p.id).map((p) => `"${p.alt || "no title"}" (${p.src}, its SHA-256 began with ${p.id.slice(0, 16)})`).join(", "),
  pictures.some((p) => !p.id) && "Not shown: " + pictures.filter((p) => !p.id).map((p) => `${p.src} (${p.why})`).join(", "),
].filter(Boolean).join("\n");
/** What was said on a card up to the reply that the player had seen, the end of it. */
function talkText({ talk = [] }, heard) {
  const at = talk.findLastIndex((t) => t.reply?.key === heard), lines = heard && at >= 0 ? talk.slice(0, at + 1) : [];
  const said = lines.slice(-2).flatMap((t) => ["The player: " + shorten(t.text, MAX_TALK / 6), t.reply && "You: " + shorten(t.reply.text, MAX_TALK / 3)]).filter(Boolean);
  return said.length > 0 && "Said on the card before:\n" + said.join("\n");
}
/** Questions and plans as they were asked, shortened to fit. sights: see quoteText. */
export function termsText(asked, room = 30_000, sights = new Map()) {
  const each = Math.max(200, Math.floor(room / asked.length));
  return asked.map((d) => {
    const { folded = false, summary = false, heard = null } = sights.get(d) ?? {};
    const card = summary ? previewOf(d) : pyramid(d), hides = summary || (folded && card.parted);
    const after = !summary && d.after && "After that you wrote:\n" + squeeze(d.after, Math.floor(each / 2));
    const options = d.options.some((o) => o.id !== APPROVE) && d.options.map((o) => "- " + o.label + (o.suggested ? " (suggested)" : "")).join("\n");
    const content = d.fallback ? { ...d, context: withoutFallback(d) } : d;
    const text = hides ? card.lead : d.kind === "plan" ? planText(content) : contextText(content);
    const named = hides && picturesIn(pictureTextOf({ context: text, after: summary ? "" : d.after })).map((p) => p.src).concat((card.gallery ?? []).map((p) => p.src), [d, ...(d.questions ?? [])].flatMap((q) => q.options.map((o) => o.picture)));
    const rest = hides ? d.pictures?.filter((p) => !named.includes(p.src)) ?? [] : [];
    const more = [hides && card.links && "Links on the card: " + card.links.map((l) => `“${l.words}” (${new URL(l.address).host})`).join(", "),
      summary ? "(The answer was given from the short view. Details are not quoted as seen.)"
      : hides && `(Below stood details of ${card.details.length} letters. The player did not open them.)`,
      summary && d.after && "(The player was told that you wrote more after the question; those words were in Details.)",
      d.fallback && `Without an answer: ${d.fallback}`, hides && d.groupRange && d.context.slice(...d.groupRange).trimEnd(),
      options, picturesText((d.pictures ?? []).filter((p) => !named || named.includes(p.src))),
      summary && rest.length > 0 && "In Details, not quoted as seen — " + picturesText(rest), after, talkText(d, heard)].filter(Boolean).join("\n\n");
    return [`**${d.question}**`, condense(text.trim(), Math.max(200, each - more.length)), more].filter(Boolean).join("\n\n");
  }).join("\n\n---\n\n");
}

/** The message that takes answers to an agent. It names every question, because more than one may be open. */
export function answerText(given, ambiguous) {
  const lines = given.map(({ d, option, text }) => {
    const context = d.context && d.kind !== "request" && ambiguous(d) ? ` (context: "${shorten(d.context.trimStart(), 160).replace(/\r?\n/g, " ")}")` : "";
    const what = `your ${d.kind === "request" ? "question" : d.kind} "${d.question}"${context}`, files = text?.startsWith("[Map]"), said = spoken({ d, option, text });
    const then = files || text?.includes("\n") ? "\n\n" : " ";
    if (d.state === "answered") return `I changed my answer to ${what}. It was "${shorten(answerOf(d) ?? "", 200)}". Now it is:${then}${said}`;
    if (option === APPROVE) return `I approve ${what}. Go ahead with it.${text ? then + text : ""}`;
    return `My answer to ${what}:${then}${said}`;
  });
  const said = lines.join("\n\n");
  return [said, quoteText(given.map((g) => g.d), said, new Map(given.map((g) => [g.d, g])))].filter(Boolean).join("\n\n");
}
/** The message that takes a comment to an agent. It says first that nothing is decided, because the comment can sound like it. */
export function commentText(d, text, ambiguous, replacement) {
  const context = d.context && ambiguous(d) ? ` (context: "${shorten(d.context.trimStart(), 160).replace(/\r?\n/g, " ")}")` : "";
  const { state, answer } = d.moot ?? d;
  const settled = answer && [labelOf(d, answer.option), answer.text?.replace(/\s*\n\s*/g, " ")].filter(Boolean).join(". ");
  const status = d.replacedBy || d.moot?.replacedBy ? `It has been replaced${replacement ? ` by “${replacement.question}”` : ""}.`
    : state === "open" ? "The card stays open."
    : state === "answered" ? `${answer?.messageId && !answer.delivered ? "The card has an answer on its way" : "The card was settled"}${settled ? `: “${shorten(settled, 400)}”` : ""}.`
    : state === "withdrawn" ? "The card was withdrawn."
    : "The card is closed.";
  return `About your ${d.kind} "${d.question}"${context}. This is a comment on its card. It is no answer and no approval, whatever it says. ${status}\n\n${text}`;
}

// ---- What is open

/**
 * Names all that the player has in front of them when they answer. A page sends it along with the answer, so that an
 * answer never counts for anything else than what was on the screen.
 */
const termsOf = (d) => digest(d.question, d.context, JSON.stringify(d.options), d.after ?? "", ...(d.pictures?.length ? [namesOf(d.pictures)] : []));
/** What pictures show, to compare them. */
const namesOf = (pictures = []) => JSON.stringify(pictures.map(({ src, id }) => [src, id]));
const pictureTextOf = (d) => [d.context, ...(d.options ?? []).filter((o) => o.picture).map((o) => `![${o.label.replace(/[[\]]/g, "").slice(0, 300)}](<${o.picture}>)`), d.after].filter(Boolean).join("\n\n");
/** A question asked with a tool, by what Paseo tells of it: { asks, call }, see permission.mjs. */
const toolQuestion = ({ asks, call }) => (asks ? {
  question: asks, call, nameless: false,
  context: "It was asked with a tool, and Paseo passes on no more than its first line. If there is more to it, open the conversation in Paseo. Your answer goes out as a message.",
} : {
  question: "A question that only Paseo can show", call: null, nameless: true,
  context: "Paseo does not say which question this is, so it cannot be answered here. Open the conversation in Paseo and answer it there.",
});

/**
 * Keeps decisions in `all`, a list that belongs to the saved world: { id, kind, agentId, by, key, question, context, after,
 * options, askedAt, state, answer, ... }. key and print name the message that asks, alsoIn one that asks it again in the same turn, exact fingerprints its terms.
 * ended: the turn in which it was asked is over, so after is complete. first: key names the first message of that turn that asks
 * it. pictures: the copies of what it shows, see pictures.mjs. talk: the player's comments on it, each with the agent's reply. versions: what
 * it said before its agent wrote it anew, names: its earlier titles, earlier: an answer to an earlier version, which came back.
 * former, writer: the name and ID of who asked it, when that was a governor that has been replaced since. Its conversation has ended, so nothing about it changes any more. unseen: the conversation does not show it any more, or not where that turn began, so that something may be missing.
 * background: the title of the report that it names. free: its agent says that it needs the player's own words. mayAsk: the map may still ask its agent, once, to complete it.
 * fixed: why the player's answer can't be changed any more. proposal: the fingerprint of the current job proposal, distinct from the stable card ID.
 * wroteAt, spoken: when the player wrote to its agent since it was asked or last written anew, and whether that was to the one before. Without either, no agent can say that the player settled it.
 * wroteTo: (agentId, at) is told that the player wrote to an agent in Paseo itself.
 * pictures: (agentId, text) => the copies of the pictures that a text names. Reports, research and requests own their cards, but their comments
 * are followed here too. touchTalk notes a change that the owner's store has to save. commentRecipient looks up a delivery in the outbox.
 */
export function openDesk({ all, reports = [], research = [], approvalCards = () => [], touchTalk = () => {}, commentRecipient = () => null,
  now, pictures: copied = () => [], voided = [], cancel = () => "waiting", wroteTo = () => {} }) {
  const voidIds = new Set(voided);
  const find = (id) => all.find((d) => d.id === id);
  /** The open questions and plans of an agent. */
  const words = (agentId) => all.filter((d) => d.agentId === agentId && d.state === "open" && !STOPS.includes(d.kind));

  function add(d) {
    all.push({
      context: "", after: null, options: [], state: "open", answer: null, closedAt: null, reason: null, replacedBy: null, wroteAt: null, reportedAt: null, sent: [], ...d,
    });
    const old = all.filter((o) => o.state !== "open").sort((a, b) => b.closedAt - a.closedAt)
      .filter((o, n) => n >= MAX_CLOSED || now() - o.closedAt > KEEP_MS);
    for (const o of old) all.splice(all.indexOf(o), 1);
    for (const o of all) if (o.state !== "open" && now() - o.closedAt > SHOWN_MS) {
      Object.assign(o, { context: "", after: null }); // a plan can be long
      for (const more of ["pictures", "talk", "versions", "earlier"]) delete o[more];
    }
  }
  function close(d, state, more = {}) {
    Object.assign(d, { closedAt: now() }, more, { state: become("card", d.state, state) });
    delete d.laterUntil;
  }
  /** It waits for the player again. */
  const unsettle = (d, more = {}) => Object.assign(d, { closedAt: null }, more, { state: become("card", d.state, "open") });
  /** Whether its answer has not left yet. */
  const pending = (d) => d.state === "answered" && Boolean(d.answer.messageId) && !d.answer.delivered;
  /** The agent ends it. An answer that has not left yet must not reach it any more, see `moot`. */
  const waits = (d) => !STOPS.includes(d.kind) && (d.state === "open" || pending(d));
  const end = (d, state, more) => pending(d) ? (d.moot = { state, ...more }) : close(d, state, more);
  function rememberVoid(id) {
    if (voidIds.has(id)) return;
    voidIds.add(id);
    voided.push(id);
  }
  /** An answer that has not left yet was given to something else than what stands there now. The card is open again, and its page shows the answer. */
  function giveBack(d) {
    if (!pending(d)) return;
    const { messageId } = d.answer, from = cancel(messageId);
    if (from === "delivered") return;
    rememberVoid(messageId);
    // One envelope can answer more than one card. None of those answers reaches the agent.
    for (const other of all) if (pending(other) && other.answer.messageId === messageId) {
      const { option, text, at, via, voices, group } = other.answer, uncertain = ["sending", "checking", "unsure"].includes(from);
      const earlier = { option: labelOf(other, option), text, at, via, messageId, ...(uncertain && { uncertain }), ...(voices && { voices }), ...(group && { group }) };
      unsettle(other, { reason: null, answer: null, moot: null, earlier });
    }
  }
  /** What stood on a card before the agent wrote it anew. */
  function revise(d, at) {
    const { question, context, options, topic = null, deadline = null, fallback = null, after = null, questions = null, groupRange = null, gallery = null } = d;
    const version = { edition: d.edition ?? 0, at: d.changedAt ?? d.askedAt, question, context, options, after, topic, deadline, fallback, questions, groupRange, ...(gallery && { gallery }), ...(d.pictures && { pictures: d.pictures }) };
    Object.assign(d, { changedAt: at, edition: version.edition + 1, versions: [...(d.versions ?? []), version].slice(-MAX_VERSIONS) });
  }
  function show(d, pictures) {
    if (pictures.length) d.pictures = pictures;
    else delete d.pictures;
  }
  /** Images are live only at re-asking or checking an answer. What the browser displayed is always an immutable copy. */
  function checkPictures(d) {
    if (!d.pictures?.length) return;
    const pictures = copied(d.agentId, pictureTextOf(d));
    if (namesOf(d.pictures) === namesOf(pictures)) return;
    giveBack(d);
    revise(d, now());
    show(d, pictures);
    return true;
  }
  function shortenLater(d) {
    if (d.laterUntil == null) return;
    const until = laterUntil(d, now());
    if (until == null) delete d.laterUntil;
    else d.laterUntil = until;
  }
  function keepLater(d, until, save) {
    const before = d.laterUntil;
    if (until == null) delete d.laterUntil;
    else d.laterUntil = until;
    try {
      save();
    } catch (error) {
      if (before == null) delete d.laterUntil;
      else d.laterUntil = before;
      throw error;
    }
  }
  /** The agent wrote a card anew. It stays the same one, in its place and with what was said on it. */
  function update(d, item, m, at, pictures, id) {
    const { question } = d;
    revise(d, at);
    giveBack(d);
    show(d, pictures);
    Object.assign(d, item, {
      origin: d.origin ?? d.key,
      key: m.key, print: printOf(m), alsoIn: null, first: false, ended: false, unseen: false, after: null, former: null, writer: null, reportedAt: null, wroteAt: null, spoken: false,
      names: [...new Set([...(d.names ?? []), sameness(question)])].slice(-20), made: [...(d.made ?? []), id].slice(-20),
    });
    shortenLater(d);
  }

  /** When something that Paseo waited for was settled for good, or null as long as it may still wait. */
  const overAt = (d) => (d?.state !== "answered" ? null : d.kind === "permission" ? d.closedAt : d.answer.arrivedAt ?? null);
  /** The questions and plans that still count, and may have more said after them in the same turn. ended: also the others. A job is the app's question, so no message shows it. */
  const unended = (agentId, ended = false) => all.filter((d) => d.agentId === agentId && !d.job && waits(d) && !d.former && (ended || !d.ended));
  const requests = (agentId) => all.filter((d) => d.agentId === agentId && STOPS.includes(d.kind));
  const isFrom = (agentId, d) => !STOPS.includes(d.kind) && [d.agentId, d.writer].includes(agentId);
  const isNamed = (d, words) => sameness(d.question) === words || Boolean(d.names?.includes(words));

  /** What a message asks. Compare the original wording, not its rendering as button labels and context. */
  function wording(m, { plan, exact, was, topic = null, deadline = null, background = null, fallback = null, questions = null, groupRange = null, gallery = null, ...item }) {
    const context = plan ? wordsOf(m) : item.context;
    if (plan && !item.options.length) item.options = [{ id: APPROVE, label: "Approve" }];
    return { kind: plan ? "plan" : "question", exact: plan ? EXACT + digest(unnumbered(context)) : exact, ...item, context, topic, deadline, background, fallback, questions, groupRange, gallery, ...(was && { was }) };
  }
  const sameTerms = (a, b) => a.exact?.startsWith(EXACT) && b.exact?.startsWith(EXACT) ? a.exact === b.exact :
    a.question === b.question && a.context === b.context && JSON.stringify(a.options) === JSON.stringify(b.options);
  const questionsIn = (m) => readCards(m).questions.map((q) => wording(m, q));
  /**
   * The latest writing of this card. If Paseo renamed the message, find it by what it says.
   */
  function sourceOf(d, messages) {
    const said = (test) => messages.findLast((m) => m.role === "assistant" && test(m)), asks = (m) => questionsIn(m).some((q) => q.kind === d.kind && sameTerms(d, q));
    const found = said((m) => m.key === d.key && (!d.print || printOf(m) === d.print)) ?? (d.print && said((m) => printOf(m) === d.print)) ?? said(asks);
    return found;
  }
  /** Whether nothing that asks it stood before that message in the same turn, also when there is more before these messages. */
  const isFirst = (d, source, messages) => (d.first && source.key === d.key && !isLoose(source)) ||
    messages.slice(0, messages.indexOf(source)).some((m) => m.turn < source.turn || (m.role === "user" && !m.resumes));
  function ask(agentId, by, m, at, { was, ...item }, again, messages, order, mayAsk) {
    const { kind, exact } = item, isCalled = (title) => (d) => d.agentId === agentId && d.kind === kind && (sameness(d.question) === sameness(title) || Boolean(d.names?.includes(sameness(title))));
    const mine = all.filter(isCalled(item.question));
    let pictures = null;
    const look = () => (pictures ??= copied(agentId, pictureTextOf(item)));
    // The plan of a governor who has left is never the same one, so that no choice on it counts for this one.
    const own = mine.filter((d) => kind !== "plan" || !d.former);
    const same = own.findLast((d) => d.state === "open" && sameTerms(d, item)) ?? own.findLast((d) => sameTerms(d, item));
    if (same) {
      if (again) return; // read before, and nobody knows what came since
      const matches = () => {
        if ([same.key, same.alsoIn].includes(m.key)) return true;
        const named = new Set(picturesIn(pictureTextOf({ ...same, after: null })).map((p) => p.src));
        return namesOf(look()) === namesOf((same.pictures ?? []).filter((p) => named.has(p.src)));
      };
      const { topic, deadline } = item, routingChanged = (same.topic ?? null) !== topic || same.deadline?.at !== deadline?.at || same.deadline?.consequence !== deadline?.consequence;
      const source = () => ({ origin: same.origin ?? same.key, key: m.key, print: printOf(m), alsoIn: null, ended: false, first: false, topic, deadline, background: item.background, ...(!same.order && order && { order }) });
      if (same.state === "open" && matches()) {
        if (same.key === m.key) return;
        const after = afterwards(m, messages);
        if (routingChanged || same.after !== after && same.after) revise(same, at);
        Object.assign(same, { former: null, writer: null, exact, reportedAt: null, wroteAt: null, spoken: false, ...source() });
        return shortenLater(same);
      }
      if (same.state === "answered" && same.answer.messageId && !same.answer.heard && !same.moot && matches()) {
        if (pending(same) && same.key !== m.key) {
          const newTerms = same.after !== afterwards(m, messages);
          if (newTerms) giveBack(same);
          if (newTerms || routingChanged) {
            revise(same, at);
            Object.assign(same, source());
          }
        }
        return; // written before the answer came; routing alone never gives it back
      }
      if (same.reason === DISMISSED) return;
    }
    let id = digest(kind, agentId, m.key, exact);
    const isMade = (id) => all.some((d) => d.id === id || d.made?.includes(id));
    if (isMade(id) && !isLoose(m)) return;
    // Without an ID from Paseo, another message with the same words has the same key. The one before is settled, or it would be `same`.
    for (let n = 2; isMade(id); n++) id = digest(kind, agentId, m.key, exact, n);
    if (again && mine.some((d) => messages.indexOf(sourceOf(d, messages)) > messages.indexOf(m))) return; // it was asked anew since
    const isOld = (d) => d.key !== m.key && d.alsoIn !== m.key && (d.state === "open" || pending(d)) && !d.moot && !d.job;
    let old = mine.filter(isOld);
    if (!old.length && was) old = all.filter(isCalled(was)).filter(isOld);
    const [d] = old.length === 1 ? old : []; // with more of them, nobody can say which
    if (d && !(d.former && kind === "plan")) return update(d, { ...item, ...(!d.order && order && { order }) }, m, at, look(), id);
    if (d) end(d, "outdated", { reason: ANEW, replacedBy: id }); // a choice on the plan of a governor who has left never counts for this one
    const talk = d?.talk?.filter((t) => t.arrived).map(({ to, ...t }) => ({ ...structuredClone(t), copied: true }));
    add({ id, agentId, by, key: m.key, print: printOf(m), askedAt: at, ...item, ...(order && { order }), ...(look().length && { pictures }), ...(talk && { talk }), ...(mayAsk && { mayAsk }) });
  }

  /** Closes the open question that a line names word by word, of those it can mean. Without a match it stays open. */
  function closeNamed(agentId, { word, text }, means) {
    const said = sameness(text) + " ", mine = all.filter((d) => d.agentId === agentId &&
      (d.job ? d.state === "open" && word === "withdrawn" : waits(d)) && means(d)); // an advisor cannot say what the player decided about its job
    const named = mine.filter((d) => said.startsWith(sameness(d.question) + " ")).sort((a, b) => b.question.length - a.question.length);
    const [d, other] = named.filter((d, _, [first]) => sameness(d.question) === sameness(first.question)).sort((a, b) => (b.state === "open") - (a.state === "open"));
    if (!d || other?.state === "open") return; // two that ask the same: in doubt both stay
    const parts = text.split(/\s+/), from = parts.findIndex((_, n) => sameness(parts.slice(0, n + 1).join(" ")) === sameness(d.question)) + 1;
    const answer = plain(parts.slice(from).join(" ")).replace(/^[\s:.,;"”'–—-]+/, "");
    if (word === "withdrawn") return end(d, "withdrawn", { reason: "The agent does not need it any more", ...(answer && { note: shorten(answer, 300) }) });
    end(d, "answered", { reason: "It was answered in the conversation", answer: { option: null, text: shorten(answer, 1000) || null, via: "conversation", at: now() } });
  }

  /** The agent has a message. */
  const hear = (messageId) => {
    for (const d of all) {
      if (d.answer?.messageId === messageId) Object.assign(d.answer, { heard: true, delivered: true, arrivedAt: d.answer.arrivedAt ?? now() });
      if (d.earlier?.messageId === messageId) d.earlier.arrived = true;
    }
  };
  // ---- Comments. Each is { id, text, at }, with the ID of the message that takes it to the agent. arrived: the agent has it.
  // sentTo: the recorded recipient. to: the open turn in that conversation. reply: the last of what the agent said on that turn.
  const cards = () => [...all, ...reports, ...research, ...approvalCards()];
  const recipient = (t, d) => commentRecipient(t.id, d.id, Boolean(d.need && t.accepted)) ?? t.sentTo;
  const hasRemark = (d, id) => Boolean(id && d.talk?.some((t) => t.id === id));
  const remarkBy = (id, agentId) => id && cards().find((d) => d.talk?.some((t) => !t.copied && t.id === id && (!agentId || recipient(t, d) === agentId)));
  const isRemark = (id, agentId) => Boolean(remarkBy(id, agentId));
  function changeRemarks(test, change) {
    for (const d of cards()) for (const t of d.talk ?? []) if (!t.copied && test(t, d)) {
      change(t, d);
      touchTalk(d);
    }
  }
  /** Follows a conversation, one message after the other. */
  function overhear(agentId, m, at, about, commentId) {
    if (m.role === "user") {
      if (m.resumes) return; // the turn that was cut short goes on
      changeRemarks((t) => t.to === agentId, (t) => { delete t.to; });
      if (about) changeRemarks((t, d) => d === about && t.id === m.mark, (t) => Object.assign(t, { arrived: true, sentTo: agentId, to: agentId }));
      return;
    }
    const text = readDecisions(m.text).rest.split("\n").filter((line) => !CLOSING.test(line)).join("\n").trim();
    // Require that the comment starts this turn, even when the previous read left a turn open.
    changeRemarks((t) => t.to === agentId, (t, d) => {
      if (d !== about || t.id !== commentId) delete t.to;
      else if (text && !stopOf(m.text)) t.reply = { key: m.key, text: shorten(text, MAX_REPLY), at: t.reply?.key === m.key ? t.reply.at : at, ...(text.length > MAX_REPLY && { cut: true }) };
    });
  }
  const check = (d) => d ?? refuse("That decision is gone", 404);
  const remember = (d, response) => {
    d.responses = [...(d.responses ?? []).filter((r) => r !== response), response].slice(-MAX_HEARD);
  };
  /** The player said something else. Words cannot tell whether it is an answer. The agent can, and is asked to (see charter.mjs). */
  const wrote = (agentId, at = now(), about = () => true, afterTelegram = () => false) => {
    for (const d of all) if (d.agentId === agentId && waits(d) && about(d)) {
      d.wroteAt = at;
      delete d.directed;
      if (afterTelegram(d)) { delete d.telegram; d.telegramWas = true; }
    }
  };
  /** Queueing is durable before Paseo can see a Telegram prompt. Its turn cannot provide evidence of approval. */
  function fromTelegram(agentId, mark, seen = false) {
    for (const d of all) if (d.agentId === agentId && waits(d)) {
      if (!seen || !d.telegram || d.telegram.mark === mark) d.telegram = { mark, seen };
    }
  }
  /** The chancellor has written to an agent since. Until the player does, "Settled" on its cards can only be his word, and that answers none. */
  const directed = (agentId) => {
    for (const d of all) if (d.agentId === agentId && waits(d)) d.directed = true;
  };

  return {
    find, wrote, fromTelegram, isRemark,
    remarkText: (id, agentId) => remarkBy(id, agentId)?.talk.find((t) => !t.copied && t.id === id).text,
    /** The newest proposal stays on the open job card. An accepted answer takes effect before the agent hears it and must stand. */
    offer({ id: proposal, ...item }) {
      const jobs = all.filter((d) => d.job && d.key === item.key);
      const known = jobs.findLast((d) => (d.proposal ?? d.id) === proposal);
      if (known?.state === "open") return true;
      if (known && (known.fixed || known.state === "answered" || known.reason === DISMISSED)) return false;
      const open = jobs.find((d) => d.state === "open");
      if (open) {
        revise(open, now());
        Object.assign(open, item, { proposal });
      } else if (known) {
        unsettle(known, { ...item, proposal, reason: null, replacedBy: null, askedAt: now() });
      } else {
        let id = proposal;
        for (let n = 2; find(id); n++) id = digest("job-card", proposal, n); // this ID can belong to a card that moved on
        add({ kind: "question", askedAt: now(), ...item, id, proposal });
      }
      return true;
    },
    /** Those that propose another job for an advisor. */
    jobs: () => all.filter((d) => d.job),
    /** The card that a message holds under this title, or null. Also when it has another one by now, or belongs to the next governor. */
    titled(agentId, key, title) {
      const words = sameness(title), named = all.filter((d) => isFrom(agentId, d) && isNamed(d, words));
      return (named.findLast((d) => [d.key, d.origin, d.alsoIn].includes(key)) ?? named.at(-1))?.id ?? null;
    },
    /** The title of the card that a line "Settled: <words>" of this agent is about, or null. */
    closes(agentId, words) {
      const said = sameness(words) + " ";
      return all.filter((d) => isFrom(agentId, d) && said.startsWith(sameness(d.question) + " ")).sort((a, b) => b.question.length - a.question.length)[0]?.question ?? null;
    },
    /** The plan in a message. */
    planIn: (agentId, key) => all.find((d) => d.agentId === agentId && d.kind === "plan" && d.key === key),
    /** The questions and plans that wait for the player. */
    open: words,
    /** The IDs of the cards that this one stands for now: it replaced them, or their agent took them back within the day before and asks again under the same title. */
    before: (d) => all.filter((o) => o !== d && (o.replacedBy === d.id || !STOPS.includes(d.kind) && o.agentId === d.agentId && o.kind === d.kind && ["outdated", "withdrawn"].includes(o.state) &&
      o.reason !== DISMISSED && d.askedAt - o.closedAt < 86_400_000 && isNamed(o, sameness(d.question)))).map((o) => o.id),
    /**
     * A new governor takes over what the one before asked: the player's answers go to it, and it can settle or ask anew what is open.
     * A choice on a plan stays with who wrote it, see isForAnother, so the player can only say something about that.
     */
    succeed(agentId, heir, name) {
      for (const d of all) if (d.agentId === agentId && !STOPS.includes(d.kind))
        Object.assign(d, { agentId: heir, former: d.former ?? name, writer: writerOf(d), unseen: false, spoken: Boolean(d.wroteAt) || Boolean(d.spoken), ...(d.state === "open" && { reportedAt: null, wroteAt: null }) });
    },
    /**
     * What the map would ask an agent about its open cards, once for each: those that lack something, those on a topic that the
     * player has just answered, and those that have waited for hours. opened: when the player last opened the map. At night
     * nobody is asked about age, unless they have opened it since. marks: what to tell `noted`.
     */
    toNote(agentId, opened) {
      const waiting = words(agentId), cards = waiting.filter((d) => d.mayAsk && !d.former && !d.unseen), at = now();
      const lacking = cards.filter((d) => lacks(d).length), repeated = cards.flatMap((d) => {
        const before = d.topic && all.filter((o) => o !== d && o.agentId === agentId && o.topic && o.state === "answered" && sameness(o.topic) === sameness(d.topic) &&
          o.answer.at <= d.askedAt && d.askedAt - o.answer.at < REPEAT_MS && answerOf(o)).sort((a, b) => b.answer.at - a.answer.at)[0];
        return before ? [{ d, before: before.question, said: shorten([labelOf(before, before.answer.option), before.answer.text].filter(Boolean).join(". ").replace(/\s+/g, " "), 300) }] : [];
      });
      const young = new Set([...lacking, ...repeated.map(({ d }) => d)]), peace = all.some((d) => d.agentId === agentId && at - d.checkedAt < OLD_MS);
      const old = peace ? [] : waiting.filter((d) => {
        const due = Math.max(d.askedAt, d.changedAt ?? 0) + OLD_MS;
        return !young.has(d) && !d.job && !d.unseen && !d.checkedAt && !(d.laterUntil > at) && at >= due && !isQuiet(at, due, opened);
      });
      return { lacking, repeated, old, open: waiting.map((d) => d.question), marks: [...[...young].map((d) => d.id), ...old.map((d) => OLD + d.id)] };
    },
    /** The map has asked their agent, or cannot. It never does again. */
    noted(marks) {
      for (const mark of marks) {
        const old = mark.startsWith(OLD), d = find(old ? mark.slice(OLD.length) : mark);
        if (d && old) d.checkedAt = now();
        else delete d?.mayAsk;
      }
    },
    /** The questions an agent waits with, as it wrote them. */
    waiting: (agentId) => words(agentId).map((d) => d.question),
    ambiguous: (d) => all.some((o) => o !== d && o.agentId === d.agentId && o.kind === d.kind && o.question === d.question &&
      (o.state === "open" || now() - o.closedAt < SHOWN_MS)),
    restorePlan(agentId, by, messages, at) {
      const last = messages.at(-1), m = messages.findLast((m) => m.turn === last.turn && m.role === "assistant" && oldPlan(m.text));
      if (!m || all.some((d) => d.agentId === agentId && d.kind === "plan" && d.key === m.key) ||
          readDecisions(m.text).questions.some((q) => q.plan)) return;
      ask(agentId, by, m, at, wording(m, { plan: true, question: PLAN, options: [], after: afterwards(m, messages) }), false, messages);
    },

    /**
     * What has to be in sight before an answer can count: the questions whose turn may still go on. all: also those that
     * the conversation did not show the last time.
     */
    inSight: (agentId, messages, all) => unended(agentId).every((d) => {
      const source = sourceOf(d, messages);
      return (d.unseen && !all) || (source && isFirst(d, source, messages));
    }),
    /** Something the agent said may have been missed, so nothing is certain about its questions until they are seen again. */
    doubt(agentId) {
      for (const d of unended(agentId, true)) d.ended = false;
    },
    /** The numbers of the messages with its open questions, as far as they are here. */
    places: (agentId, messages) => unended(agentId).map((d) => messages.indexOf(sourceOf(d, messages))).filter((n) => n >= 0),

    /**
     * Reads what was said in a conversation, from message number `from` on and up to `to`. at: when the last of it was said.
     * again: some of it may have been read before. Then only a question that was never seen opens, and a line closes only
     * what was asked before it. limited: something before these messages may not have been read, so a question may have been
     * asked before in the same turn. whole: these are all there are. toMap: whether a message answers the map's note about cards.
     * directs: whether the chancellor wrote a message. byApp: whether the map did, and not the player.
     */
    read(agentId, by, messages, { from, to = messages.length, at, again = false, limited = false, whole = !limited, orderOf = () => null, workOrder = null, toMap = () => false, directs = () => false, byApp = () => false }) {
      const sure = new Set();
      let order = workOrder, telegram = null;
      const telegramSeen = new Set(), bySource = new Map(), isPlayers = (m) => !m.from && !m.byMap && !m.telegram && !byApp(m) && !isBrief(m.text);
      const player = (m, marked) => isPlayers(m) && !(marked || m.mark && all.some((d) => d.sent.includes(m.mark)));
      let about = null, marked = false, commentId, aboutTurn;
      function connect(m) {
        if (m.role === "assistant") bySource.set(m, order);
        else if (!m.resumes) {
          commentId = m.mark;
          // Even without a receipt, a comment cannot be used as the player's answer.
          marked = Boolean(commentId && cards().some((d) => hasRemark(d, commentId)));
          about = marked && isPlayers(m) ? remarkBy(commentId, agentId) : null;
          aboutTurn = m.turn;
          if (m.telegram) { telegram = m.mark; telegramSeen.add(m.mark); }
          else if (player(m, marked)) { telegram = null; order = orderOf(m) ?? workOrder; }
        }
      }
      for (let n = 0; n < from; n++) connect(messages[n]);
      for (const m of messages.slice(again ? 0 : from)) if (m.mark) hear(m.mark);
      for (const [n, m] of [...messages.entries()].slice(from, to)) {
        connect(m);
        const saidAbout = aboutTurn === m.turn ? about : null;
        overhear(agentId, m, at, saidAbout, commentId);
        const earlier = (d) => { const at = messages.indexOf(sourceOf(d, messages)); return at >= 0 && at < n; };
        if (m.role === "user") {
          const before = (d) => !again || earlier(d), fromPlayer = player(m, marked), own = !marked && !fromPlayer && all.filter((d) => d.sent.includes(m.mark));
          const afterTelegram = (d) => Boolean(d.telegram && (telegramSeen.has(d.telegram.mark) || d.telegram.seen && from > 0 && !again));
          if (m.telegram) fromTelegram(agentId, m.mark, true);
          else if (fromPlayer) wrote(agentId, at, before, afterTelegram); // only observed order in the conversation clears the guard
          else if (own && isPlayers(m) && own.some((d) => hasWords(d.answer))) wrote(agentId, at, (d) => before(d) && !own.includes(d), afterTelegram);
          else if (directs(m)) directed(agentId);
          if (isPlayers(m) && !m.mark && !again) wroteTo(agentId, at);
          continue;
        }
        const replies = saidAbout || toMap(m);
        for (const d of words(agentId)) if (!replies && sourceOf(d, messages)?.turn !== m.turn) d.reportedAt = at;
        const { questions, closings } = readCards(m);
        // Only the player's word settles a card: he has to have written since, and the chancellor not after him.
        if (!telegram) for (const c of closings) closeNamed(agentId, c, (d) =>
          !d.telegram && (!again || !d.telegramWas && earlier(d)) && !(c.word === "settled" && (aboutTurn === m.turn && marked || d.directed || !(d.wroteAt || d.spoken))));
        const asked = questions.map((q) => wording(m, q)), known = (q) => all.some((d) => d.agentId === agentId && d.kind === q.kind && d.state === "open" && sameTerms(d, q));
        // Those that stay the same first, so that what is left tells which one a changed one replaces.
        for (const q of [...asked.filter(known), ...asked.filter((q) => !known(q))]) ask(agentId, by, m, at, q, again, messages, order, !again && !toMap(m));
        const here = unended(agentId).filter((d) => d.key === m.key);
        if (telegram) for (const d of here) d.telegram ??= { mark: telegram, seen: true };
        const [plan, another] = here.filter((d) => d.kind === "plan");
        if (plan && !another) for (const d of here) d.planId = plan.id;
        if (!limited) for (const d of here) sure.add(d); // all before it is known
      }
      // Also below a question whose answer has not left yet: it was given without these words.
      for (const d of unended(agentId)) {
        const source = sourceOf(d, messages), first = Boolean(source) && (sure.has(d) || isFirst(d, source, messages) || whole);
        d.unseen = !first;
        if (!source) continue;
        d.order ??= bySource.get(source) ?? null;
        const after = afterwards(source, messages);
        if (after !== d.after) {
          if (!d.moot) giveBack(d); // it was answered without these words
          if (d.after || after && picturesIn(after).length) show(d, copied(agentId, pictureTextOf({ ...d, after })));
        }
        Object.assign(d, { key: source.key, print: printOf(source), first, after, ended: first && messages.at(-1).turn > source.turn });
      }
    },

    /** Whether a request was settled only after `at`. A look that began then may still have seen it. */
    settledSince: (agentId, key, at) => requests(agentId).some((d) => d.key === key && (overAt(d) ?? -1) >= at),
    /** What is known of a question that an agent asked with a tool and still waits with: { asks, call }, or null. */
    askedAs(agentId, key) {
      const d = requests(agentId).find((d) => d.key === key && d.call && overAt(d) === null);
      return d ? { asks: d.question, call: d.call } : null;
    },
    /** Paseo does not wait for this question any more, and it was not Agent Civ that closed it. */
    settledElsewhere: (d) => end(d, "outdated", { reason: "It was settled in Paseo before your answer got there" }),
    /** The tool calls whose question belongs to a request already. */
    calls: (agentId) => requests(agentId).map((d) => d.call).filter(Boolean),

    /**
     * What Paseo waits for right now, from a look that saw everybody: [{ id, by, permissions, at }]. One that is gone
     * was decided somewhere else, or its agent stopped.
     */
    permissions(agents) {
      const waiting = new Set();
      for (const { id: agentId, by, permissions, at } of agents) for (const p of permissions) {
        // Another command under the same ID is another request: an answer to the old one must not allow it.
        const asks = isAskTool(p.tool), first = digest("permission", agentId, p.id, ...(asks ? [] : [p.tool, p.description ?? ""]));
        let id = first;
        // Settled, and Paseo waits for it again: the player decides again.
        for (let n = 2; overAt(find(id)) !== null; n++) id = digest(first, n);
        const known = find(id);
        waiting.add(id);
        for (const d of all) if (d.kind === "permission" && d.agentId === agentId && d.key === p.id && d.id !== id && d.state === "open")
          close(d, "outdated", { reason: ANEW, replacedBy: id, trying: null });
        if (known?.state === "outdated") unsettle(known, { reason: null });
        if (known) {
          known.trying = null;
          if (p.asks && known.nameless) Object.assign(known, toolQuestion(p));
        } else if (asks) add({ id, kind: "request", agentId, by, key: p.id, askedAt: at, ...toolQuestion(p) });
        else add({
          id, kind: "permission", agentId, by, key: p.id, question: `Allow ${p.tool}?`, askedAt: at,
          context: p.description ?? "Paseo gives no details of this request. Open it in Paseo to allow it.",
          options: [...(p.description ? [{ id: "allow", label: "Allow" }] : []), { id: "deny", label: "Deny" }],
        });
      }
      for (const d of all) if (STOPS.includes(d.kind) && d.state === "open" && !waiting.has(d.id)) {
        if (d.trying) close(d, "answered", { answer: { ...d.trying, delivered: true }, trying: null }); // Paseo did it, but never said so
        else close(d, "outdated", { reason: "Paseo does not wait for it any more" });
      }
    },

    /** Checks an answer before anybody acts on it. shown: the `terms` the player saw. repeat: it has been given like this already. */
    given({ id, option = null, text = null, group = null, partial = false, change = false, shown, folded = false, summary = false, heard = null }) {
      const d = check(find(id));
      if (group !== null || d.questions) {
        if (shown !== termsOf(d)) refuse(CHANGED, 409);
        const answer = d.questions && option === null && groupAnswer(d, group, { partial: partial === true });
        if (!answer) refuse("Answer each question before sending");
        ({ text, group } = answer);
      }
      if (!(option === null || typeof option === "string") || !(text === null || typeof text === "string")) refuse("This answer is damaged");
      text = text?.trim() || null;
      if (option !== null && !d.options.some((o) => o.id === option)) refuse("Choose one of the options");
      if (d.job && option === null) refuse("Use the Change the job or Keep the job as it is button");
      if (option === null && (!text || d.kind === "permission")) refuse(d.kind === "permission" ? "Choose to allow or deny" : "Choose an option or write an answer");
      if (d.nameless) refuse("Paseo does not say which question this is. Answer it in Paseo");
      if (text?.length > MAX_ANSWER) refuse(`That is too long. Keep it under ${MAX_ANSWER} characters.`);
      const repeat = d.state === "answered" && d.answer.option === option && d.answer.text === text;
      if (d.fixed && !repeat) refuse(d.fixed, 409);
      if (d.state !== "open" && !repeat && !(change && d.state === "answered" && d.kind !== "permission"))
        refuse(d.state === "answered" ? `That is settled already${answerOf(d) ? `, with "${shorten(answerOf(d), 200)}"` : ""}` : (d.reason ?? "That decision is closed") + ". It cannot be answered now", 409);
      // A "Deny" does no harm, whatever it was given to.
      if (!repeat && shown !== termsOf(d) && !(d.kind === "permission" && option === "deny"))
        refuse(shown === undefined ? "Reload the page. It is too old to say what you saw" : CHANGED, 409);
      return { d, option, text, group, repeat, shown, folded: folded === true, summary: summary === true, heard: typeof heard === "string" ? heard : null };
    },
    /** What names the message with these answers, so that giving them twice is one message. */
    letter: (given) => digest("answer", ...given.flatMap(({ d, option, text }) => [d.id, option, text, d.sent.length])),
    /** voices: the recordings that its words came from. They come back along with them. */
    settle(given, { via, messageId = null, response = null, voices }) {
      for (const { d, option, text, heard, group } of given) {
        if (messageId && d.sent.includes(messageId)) continue;
        const before = d.state === "answered" ? d.answer : null;
        close(d, "answered", { answer: { option, text, via, at: now(), messageId, ...(group && { group }), ...(response && { response }), ...(voices?.length && { voices }), ...(before && { before }) }, trying: null, earlier: null });
        if (heard) d.heard = heard;
        if (messageId) d.sent.push(messageId);
        if (response) remember(d, response);
      }
    },
    terms: (id) => termsOf(find(id)),
    /** A decision with what stood on it when its terms were these, also before it was written anew. Null when nobody knows that any more. */
    asSeen(id, terms) {
      const d = find(id), seen = d && [d, ...(d.versions ?? []).toReversed()].find((v) => termsOf(v) === terms);
      return seen ? { ...d, topic: seen.topic, question: seen.question, context: seen.context, options: seen.options, questions: seen.questions, after: seen.after, pictures: seen.pictures } : null;
    },
    /** Why answers that have not left yet are not wanted any more, or undefined. */
    moot: (given) => given.map(({ id, shown }) => {
      const d = find(id);
      return d && (d.moot?.reason ?? (shown === termsOf(d) ? null : CHANGED));
    }).find(Boolean),
    /** Whether every question that a message answers was closed before it got there, so that nobody needs it any more. */
    isLate: ({ id: messageId, state, body }) => isStuck(state) && state !== "unsure" && Boolean(body?.decisions?.length) && body.decisions.every(({ id }) => {
      const d = find(id);
      return d && (d.moot || (d.state !== "open" && d.answer?.messageId !== messageId));
    }),
    /** Whether the cards say what became of a message that needs the player, so that nothing else has to. */
    says({ id: messageId, body }) {
      if (body?.comment) {
        const { id, kind } = body.comment, d = kind === "approval" ? approvalCards().find((r) => r.id === id) : find(id);
        return d?.talk?.some((t) => t.id === messageId) && (kind === "approval" ? asksPlayer(requestLife(d)) : d.state === "open");
      }
      return Boolean(body?.decisions?.length) && body.decisions.every(({ id }) => [find(id)?.answer?.messageId, find(id)?.earlier?.messageId].includes(messageId));
    },
    delivered(ids, messageId) {
      for (const d of ids.map(find)) {
        if (d?.answer?.messageId === messageId) Object.assign(d.answer, { delivered: true, arrivedAt: now() });
        if (d?.earlier?.messageId === messageId) d.earlier.arrived = true;
      }
    },
    /** A returned answer never leaves again, even if the card returns to identical terms. */
    isVoid: (id) => voidIds.has(id),
    rememberVoid(id) {
      rememberVoid(id); // a world written before there were durable voids
      cancel(id);
    },
    /** Recover the draft if the process stopped after voiding the outbox entry but before saving the card. */
    recover(id) {
      const d = all.find((d) => d.answer?.messageId === id && pending(d));
      if (d) giveBack(d);
    },
    checkPictures(given) {
      let changed = false;
      for (const { id } of given) {
        const d = find(id);
        if (d && !d.moot && checkPictures(d)) changed = true;
      }
      return changed;
    },
    /** Older versions kept the ID on the card and the recipient in the receipt, but did not link them. */
    restoreCommentReceipts(restore) {
      const remarks = new Map();
      for (const d of [...all, ...reports, ...research]) for (const t of d.talk ?? []) if (!t.copied) {
        // If an older version noted the same ID on two cards, its receipt cannot tell us which one it was for.
        remarks.set(t.id, remarks.has(t.id) ? null : { card: d.id, t });
      }
      if (!remarks.size) return;
      for (const [id, to] of restore((id) => remarks.get(id)?.card)) {
        const { t } = remarks.get(id);
        if (!t.sentTo) Object.assign(t, { arrived: true, sentTo: to });
      }
    },
    /** The player says something about a card, and it stays open. The same message twice is one comment. */
    comment(id, { messageId, text, at, part, accepted }) {
      const d = check(cards().find((d) => d.id === id)), was = d.talk?.find((t) => t.id === messageId);
      if (!was) {
        d.talk = [...(d.talk ?? []), { id: messageId, text, at, ...(part && { part }), ...(d.need && accepted && { accepted }) }].slice(-MAX_COMMENTS);
        touchTalk(d);
      } else if (d.need && accepted && !was.copied && !was.accepted) {
        was.accepted = true;
        touchTalk(d);
      }
    },
    /** One that was taken back before it had left. */
    uncomment(messageId) {
      for (const d of cards()) if (d.talk?.some((t) => t.id === messageId && !t.arrived)) {
        d.talk = d.talk.filter((t) => t.id !== messageId);
        touchTalk(d);
      }
    },
    /** The agent has come to rest, so what it said is its reply. One that is woken again goes on about other things. */
    rested(agentId) {
      changeRemarks((t) => t.to === agentId && t.reply, (t) => { delete t.to; });
    },
    arrived(messageId, card, to) {
      changeRemarks((t, d) => d.id === card && t.id === messageId && (!t.arrived || t.sentTo !== to), (t) => Object.assign(t, { arrived: true, sentTo: to }));
    },
    /** Whether a card shows this as the reply to a comment, all of it. On one that was answered the player had seen it. */
    isReply: (agentId, key) => cards().some((d) => {
      const always = reports.includes(d) || research.includes(d) || Boolean(d.need); // requests keep their talk in History
      return (always || d.agentId === agentId && (d.state === "open" || d.heard === key)) && d.talk?.some((t) => t.reply?.key === key && !t.reply.cut && (!t.sentTo || t.sentTo === agentId));
    }),
    /** Paseo has given messages new IDs. */
    rename(agentId, now, receiptGone) {
      // Only an existing reply can use the card's author when the receipt has expired.
      changeRemarks((t, d) => t.reply && now(t.reply.key) !== t.reply.key &&
        (recipient(t, d) ?? (receiptGone(t.id) ? d.agentId : null)) === agentId, ({ reply }) => { reply.key = now(reply.key); });
    },
    /** The IDs of all pictures that a card shows, or showed before. */
    pictures: () => new Set(all.flatMap((d) => [d, ...(d.versions ?? [])]).flatMap((d) => d.pictures ?? []).flatMap((p) => p.id ?? [])),
    /** Takes back an answer that never went out. What was answered before counts again, or else the question is open. */
    reopen(messageId) {
      for (const d of all) if (messageId && d.answer?.messageId === messageId && !d.answer.delivered) {
        const { answer: { before = null }, moot } = d;
        Object.assign(d, { answer: before, moot: null });
        if (before) continue;
        unsettle(d);
        if (moot) close(d, moot.state, moot);
        else if (d.fixed) close(d, "outdated", { reason: d.fixed });
        else if (d.job) {
          const newer = all.find((o) => o !== d && o.job && o.key === d.key && o.state === "open");
          if (newer) close(d, "outdated", { reason: ANEW, replacedBy: newer.id });
        }
      }
    },
    /** Until then it stays open, but doesn't wait for the player. */
    defer(id, shown, delay, save) {
      const d = check(find(id)), at = now(), limit = laterLimit(d, at);
      if (shown !== termsOf(d)) refuse(CHANGED, 409);
      if (limit == null || laterUntil(d, at) != null) refuse("This card cannot be put off now", 409);
      if (!Number.isSafeInteger(delay) || delay < 1 || at + delay > limit) refuse("Choose an earlier time to bring this card back", 409);
      keepLater(d, at + delay, save);
    },
    bringNow(id, save) {
      const d = check(find(id));
      if (d.laterUntil != null) keepLater(d, null, save);
    },
    /** The player does not want to answer it. */
    dismiss(id, shown, age = 0) {
      if (typeof age !== "number" || !(age >= 0)) refuse("This choice is damaged");
      if (age > MAX_SEND_AGE) refuse(WAITED_A_DAY, 410);
      const d = check(find(id));
      if (shown !== undefined && shown !== termsOf(d)) refuse(CHANGED, 409);
      if (d.kind === "permission") refuse("The agent waits for this. Allow or deny it");
      if (d.kind === "request") refuse(d.nameless ? "The agent waits for this. Answer it in Paseo" : "The agent waits for this. Write an answer");
      if (d.state === "open") close(d, "withdrawn", { reason: DISMISSED, earlier: null });
    },
    /** Answers whose message has not been seen to arrive. */
    unsure: () => all.filter((d) => d.answer?.messageId && !d.answer.delivered),
    gone(test, reason) {
      for (const d of all) if (d.state === "open" && test(d)) close(d, "outdated", { reason });
    },
    /** What the player has answered stays as it is from now on. */
    fix(test, reason) {
      for (const d of all) if (d.state === "answered" && test(d)) d.fixed ??= reason;
    },
    /** Whether an answer from elsewhere has settled this already, now or before a later one did. */
    took: (id, response) => Boolean(find(id)?.responses?.includes(response)),
    /** An answer that came when it was settled. The player sees it, and nobody else hears of it. */
    late(id, { option = null, text = null, at }, response) {
      const d = find(id);
      if (d.late?.some((l) => l.response === response)) return;
      d.late = [...(d.late ?? []), { at, text: [labelOf(d, option), text].filter(Boolean).join(". "), response }].slice(-MAX_LATE);
    },
    /** What tells whether anything here has changed. */
    signature: () => all.map((d) => d.id + d.state + (d.answer?.messageId ?? "") + (d.after ? digest(d.after) : "") + (d.changedAt ?? "") + (d.laterUntil ?? "")).join(),
    /** For the player. fate tells what became of a message, { state, reason }, card whether the question is in the feed too, from who asks, busy whether an agent is at work, background which report a card names, hears whether it is still there. */
    view: ({ fate, card, from, busy = () => false, background = (d) => ({ title: d.background, id: null }), hears = () => true }) => {
      const shows = (pictures = []) => pictures.map(({ src, alt, id, width, height, why }) => ({ src, alt, id, ...(id ? { width, height } : { why }) }));
      const order = (a, b) => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) || Boolean(a.by.advisorId) - Boolean(b.by.advisorId) || a.askedAt - b.askedAt;
      const at = now(), history = all.filter((d) => d.state !== "open" && !pending(d) && at - d.closedAt < SHOWN_MS).sort((a, b) => b.closedAt - a.closedAt).slice(0, MAX_SHOWN);
      const plans = new Map(), planIds = new Map();
      for (const d of all) if (d.kind === "plan") {
        const key = d.agentId + ":" + d.key, plan = { id: d.id, label: d.question.replace(/^Plan for approval:?\s*/i, "") || "Same plan" };
        planIds.set(d.id, plan);
        plans.set(key, plans.has(key) ? null : plan);
      }
      return [...all.filter((d) => d.state === "open").sort(order), ...all.filter(pending), ...history].map((d) => ({
        id: d.id, kind: d.kind, agentId: d.agentId, ...d.by, from: from(d), former: d.former ?? null, question: d.question, context: d.context, after: d.after,
        source: STOPS.includes(d.kind) || d.job ? null : d.key,
        ...(d.origin && d.origin !== d.key && { origin: d.origin }),
        options: d.former && d.kind === "plan" && d.state === "open" ? [] : d.options, words: d.kind !== "permission" && !d.nameless && !d.job, terms: termsOf(d),
        fixed: Boolean(d.fixed), askedAt: d.askedAt, state: d.state, wroteAt: d.wroteAt, reportedAt: d.reportedAt, closedAt: d.closedAt, reason: d.reason ?? d.moot?.reason ?? null, replacedBy: d.replacedBy ?? d.moot?.replacedBy ?? null, moot: Boolean(d.moot),
        note: d.note ?? d.moot?.note ?? null, pictures: shows(d.pictures), talk: talkOf(d, { fate, busy }), changedAt: d.changedAt ?? null, edition: d.edition ?? 0,
        topic: d.topic ?? null, deadline: d.deadline ?? null, fallback: d.fallback ?? null, order: d.order ?? null, background: d.background ? background(d) : null,
        ...(d.questions && { questions: d.questions, groupRange: d.groupRange, ...(d.gallery && { gallery: d.gallery }) }),
        ...(d.laterUntil > at && { laterUntil: d.laterUntil }),
        planGroup: planIds.get(d.planId) ?? plans.get(d.agentId + ":" + d.key) ?? null,
        versions: waits(d) ? (d.versions ?? []).map(({ pictures, ...v }) => ({ ...v, pictures: shows(pictures) })) : [],
        earlier: d.state === "open" || !d.earlier?.arrived ? d.earlier ?? null : null,
        answer: d.answer && {
          option: d.answer.option, text: d.answer.text, via: d.answer.via, at: d.answer.at, changed: Boolean(d.answer.before),
          messageId: d.answer.messageId ?? null, delivery: d.answer.messageId && !d.answer.delivered ? fate(d.answer.messageId)?.state ?? null : "delivered",
          ...(d.answer.group && { group: d.answer.group }),
        },
        late: (d.late ?? []).map(({ at, text }) => ({ at, text })), card: card && !STOPS.includes(d.kind) ? card(d.id) : null,
      })).map((d) => Object.assign(d, { life: onServer(d, { reason: fate(d.answer?.messageId)?.reason, hears: hears(d.agentId), now: at }) }));
    },
  };
}
