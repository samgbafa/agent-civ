// Small helpers for building the interface. Text always goes in as text nodes.
import { BEGINS, addressAt, beginningOf, opens } from "./addresses.js";
import { FENCE, indent, linesOf, looksLikeKey, nameAbove, outdent, takeFence } from "./code-block.js";
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked") el[k] = v;
    else if (k === "vars") for (const [n, x] of Object.entries(v)) el.style.setProperty("--" + n, x);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(3).filter((n) => n != null && n !== false));
  return el;
}

/** Puts text on the clipboard. The clipboard proper is only there on secure pages. */
export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The box would make every line end the same.
    const whole = (e) => { e.clipboardData.setData("text/plain", text); e.preventDefault(); };
    const box = h("textarea", { value: text, readonly: true, class: "offstage", oncopy: whole }), focused = document.activeElement;
    document.body.append(box);
    box.select();
    const done = document.execCommand("copy");
    box.remove();
    focused?.focus({ preventScroll: true });
    return done;
  }
}

const COPIED_MS = 2000;
/** Copies a text and says so itself, in the same room. When that fails, the text stands selected below, in what is around the button. */
function copyButton(text, words, title) {
  let timer;
  return h("button", { type: "button", class: "btn copy", "aria-label": title, onclick: async ({ currentTarget: button }) => {
    const done = await copy(text), place = button.closest(".code-block, .to-copy");
    place.querySelector(".by-hand")?.remove();
    if (!done) return byHand(place, text);
    button.classList.add("copied");
    button.setAttribute("aria-label", "Copied");
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.classList.remove("copied");
      button.setAttribute("aria-label", title);
    }, COPIED_MS);
  } }, h("span", null, words), h("span", { class: "says" }, "Copied"));
}
function byHand(place, text) {
  const box = h("textarea", { value: text, readonly: true, rows: Math.min(10, text.split("\n").length + 1), "aria-label": "The text to copy" });
  place.append(h("div", { class: "by-hand" }, h("p", { role: "alert" }, "The browser did not let the map copy this. It is selected here: hold it, then choose Copy."), box));
  box.focus({ preventScroll: true });
  box.setSelectionRange(0, box.value.length);
  box.scrollIntoView({ block: "nearest" });
}
const AS_KEY = "It looks like a password or a key, so the map does not copy it.";
/** A block of code with its button. named: what its agent calls it, see nameAbove */
export function codeBlock(text, named) {
  return h("div", { class: "code-block" }, h("div", { class: "code-head" }, named && h("span", null, named.name[0].toUpperCase() + named.name.slice(1)), named?.go && web(named.go.address, named.go.words),
    text.trim() && (named && looksLikeKey(text) ? h("span", null, AS_KEY) : copyButton(text, "Copy", "Copy " + (named?.name ?? "this text")))),
  h("pre", { tabindex: 0 }, h("code", null, linked(text.replace(/\r\n/g, "\n"), true))));
}
/** The same for the short view of a card, from toCopy. */
export const copyLine = ({ name, text, go }) => [looksLikeKey(text) ? h("p", { class: "soft" }, `Here would be ${name} to copy. ${AS_KEY}`) : copyButton(text, "Copy " + name, "Copy " + name), go && web(go.address, go.words)];

/** Rebuilds an element only when the data behind it changed, and keeps keyboard focus (`data-k`). */
const signatures = new WeakMap();
export function live(el, data, build) {
  const signature = JSON.stringify(data);
  if (signatures.get(el) === signature) return;
  signatures.set(el, signature);
  const focused = el.contains(document.activeElement) && document.activeElement.dataset.k;
  el.replaceChildren(...[build()].flat(3).filter((n) => n != null && n !== false));
  if (focused) el.querySelector(`[data-k="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

export function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const [n, unit] = s < 3600 ? [s / 60, "minute"] : s < 86400 ? [s / 3600, "hour"] : [s / 86400, "day"];
  return Math.floor(n) + " " + unit + (Math.floor(n) === 1 ? "" : "s") + " ago";
}
export const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
/** "Fresh water", "High ground" -> "Fresh water, high ground" */
export const sentence = (parts) => parts.map((p, i) => (i ? p[0].toLowerCase() + p.slice(1) : p)).join(", ");

/** Where a link leads, when its words don't say it: an agent, or whoever it quotes, can give a link any words. */
function hostOf(to, words) {
  const plain = [words].flat(9).map((w) => w.textContent ?? w).join("").trim(), host = to.host || to.pathname; // mailto: has only a path
  if (to.protocol === "http:" && /^https:\/\//i.test(plain)) return to.origin; // the words promise a safe line, and the link takes none
  return plain.replace(/^(?:https?:\/\/|mailto:)/i, "").split(/[/?#]/)[0].toLowerCase() === host.toLowerCase() ? null : host;
}
/** The place on this map that an address names, or false. It stays in this page: a second one would start the whole app again. */
export const isHere = (to) => to.origin === globalThis.location?.origin && to.pathname === "/" && !to.search && to.hash;
export const wayTo = (here) => (here ? { "data-go": here } : { target: "_blank", rel: "noopener noreferrer" });
/** A link that leaves the map, in a page of its own. Without words, it shows its address, a long one only as far as one needs to know it. Copied, it is whole. */
function web(address, words, whole = false) {
  const start = words || whole ? address : beginningOf(address), rest = address.slice(start.length), to = new URL(address);
  const here = isHere(to), host = words && !here && hostOf(to, words);
  return h("a", { href: address, class: "web" + (!words && rest ? " cut" : ""), ...wayTo(here) },
    words ? [words, host && h("span", { class: "host" }, ` (${host})`)] : [start, rest && h("span", { class: "rest", "aria-hidden": "true" }, rest)]);
}
const BEGIN = new RegExp(BEGINS, "giu");
/** A plain text with its addresses as links. whole: they are not shortened */
export function linked(text, whole = false) {
  const out = [];
  let done = 0;
  for (const { index } of text.matchAll(BEGIN)) {
    const found = index >= done && addressAt(text, index);
    if (!found) continue;
    out.push(text.slice(done, index), web(found.address, null, whole));
    done = found.end;
  }
  return [...out, text.slice(done)];
}

// What stands for itself: a sign with a stroke before it, code, a footnote, a link or picture with words, and an address. Marks
// inside of one mean nothing around it.
const WHOLE = new RegExp("\\\\(?<sign>[\\p{P}\\p{S}])|(?<fence>`+)(?<code>[^]+?)\\k<fence>(?!`)|(?<br><br ?/?>)|\\[\\^(?<note>[^\\]\\s]+)\\]"
  + "|!\\[(?<alt>[^\\]\\n]*)\\]\\((?<file>[^()<>\"\\n]+)\\)" // ![what it shows](file), also one with spaces in its name
  + "|!?\\[(?<words>(?:[^\\[\\]]|\\[[^\\[\\]]*\\])*)\\]\\(\\s*(?:<(?<long>[^<>]+)>|(?<short>(?:[^\\s()<>]|\\([^\\s()]*\\))+))(?:\\s+(?:\"[^\"]*\"|'[^']*'))?\\s*\\)" // [words](address "title")
  + "|<(?<bare>(?:https?|mailto):[^\\s<>]+)>|" + BEGINS, "giu");
const HELD = "\uFFFC"; // holds the place of one of them, while the marks around it are read
/** @param apart whether links stay links. Inside one, there is no other */
function inline(text, apart = true, picture) {
  const held = [];
  let flat = "", done = 0;
  for (let at = 0; ; ) {
    WHOLE.lastIndex = at; // it is also used for what is inside
    const m = WHOLE.exec(text);
    if (!m) break;
    const { index, 0: all, groups: { sign, code, br, note, alt, file, words = alt, long, short, bare } } = m;
    const to = file ?? long ?? short, found = /^[hm]/i.test(all) && addressAt(text, index);
    let it, end = at = index + all.length;
    if (sign) it = sign;
    else if (code) it = h("code", null, linkedIf(apart, code.replace(/\n/g, " ").replace(/^ (.*`.*) $/, "$1")));
    else if (br) it = h("br");
    else if (note) it = h("sup", null, note);
    else if (to && all[0] === "!") it = picture ? picture(to.trim(), words.trim()) : h("span", { class: "named", title: to }, words.trim() || to.split("/").at(-1));
    else if (to && !(apart && opens(to))) it = h("span", { title: to }, words ? inline(words, false) : to.split("/").at(-1)); // a file over there, which no browser can open
    else if (to) it = web(to, words.trim() && words !== to ? inline(words, false) : null);
    else if (bare && opens(bare)) it = apart ? web(bare) : bare;
    else if (found) [it, end] = [apart ? web(found.address) : found.address, found.end];
    else continue;
    flat += text.slice(done, index).replaceAll(HELD, "") + HELD;
    held.push(it);
    done = at = end;
  }
  return emphasis(flat + text.slice(done).replaceAll(HELD, ""), held);
}
const linkedIf = (apart, text) => (apart ? linked(text) : text);
const WORD = /[\p{L}\p{N}_]/u, DEEPEST = 12; // marks inside of marks
/**
 * Reads the marks in a text: *slanted*, **bold**, both, and ~~struck out~~. One that nothing closes stays a sign, and so does
 * one inside a word or a number, like snake_case or 2*3*4. held: what its places are for, in their order
 */
function emphasis(text, held) {
  const open = [{ kids: [] }]; // marks that nothing has closed yet, each with what came after it
  const put = (plain) => plain.split(/(\uFFFC|\n)/).forEach((part) => part && open.at(-1).kids.push(part === HELD ? held.shift() : part === "\n" ? h("br") : part));
  /** The marks above this one were only signs. */
  const drop = (level) => { while (open.length > level) { const { sign, size, kids } = open.pop(); open.at(-1).kids.push(sign.repeat(size), ...kids); } };
  let done = 0;
  for (const { 0: run, index } of text.matchAll(/\*+|_+|~~/g)) {
    const [sign] = run, before = text[index - 1] ?? " ", after = text[index + run.length] ?? " ", loose = sign !== "_" && run.length > 1;
    let left = run.length;
    put(text.slice(done, index));
    done = index + left;
    if (/\S/.test(before) && (loose || !WORD.test(after))) while (left) {
      const level = open.findLastIndex((o) => o.sign === sign && (o.size === left || o.size > 2 || left > 2));
      if (level < 1) break;
      drop(level + 1);
      const from = open[level], size = Math.min(from.size, left) > 1 ? 2 : 1;
      const it = h(sign === "~" ? "del" : size > 1 ? "strong" : "em", null, from.kids);
      left -= size;
      from.size -= size;
      if (from.size) from.kids = [it];
      else open.pop(), open.at(-1).kids.push(it);
    }
    if (!left) continue;
    if (left < 4 && open.length <= DEEPEST && /\S/.test(after) && (loose || !WORD.test(before))) open.push({ sign, size: left, kids: [] });
    else open.at(-1).kids.push(sign.repeat(left));
  }
  put(text.slice(done));
  drop(1);
  return open[0].kids;
}
/** The cells of a line in a table. A stroke in code, or behind a \, belongs to the text. */
const cells = (line) => line.replace(/(`+)[^`]+\1|\\\|/g, (whole) => whole.replace(/\\?\|/g, "\uFFFB")).trim().replace(/^\||\|$/g, "").split("|")
  .map((c) => inline(c.trim().replaceAll("\uFFFB", "|")));
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/; // below the head of a table
const sideOf = (rule) => (/^\s*:-+:\s*$/.test(rule) ? "middle" : /-:\s*$/.test(rule) ? "right" : null);

const ITEM = /^( *)([-*+]|\d+[.)])\s+/;
const NOTE = /^\[\^([^\]\s]+)\]:\s+/; // what a footnote says
const PLAIN = /^(?!\s*$|\s*(?:\*\*|__)?[Cc]opy:|#{1,6}\s|\s*(?:`{3}|~{3})|\s*[-*+]\s|\s*\d+[.)]\s|\s*>|\s*\||\[\^[^\]\s]+\]:\s)/; // goes on with the line before
/** Takes a list off the front of lines, with everything that is indented below its items. */
function list(lines, picture, nesting) {
  const [, { length: depth }, sign] = ITEM.exec(lines[0]), counted = /\d/.test(sign), items = [];
  const goesOn = (line = "") => {
    const m = ITEM.exec(line);
    return m && m[1].length === depth && /\d/.test(m[2]) === counted;
  };
  while (goesOn(lines[0])) {
    const [mark] = ITEM.exec(lines[0]), own = [lines.shift().slice(mark.length)];
    while (lines.length) {
      const next = lines[0].trim() ? lines[0] : lines[1] ?? "";
      if (!(indent(next) > depth) && !(next === lines[0] && PLAIN.test(next))) break;
      own.push(outdent(lines.shift(), mark.length));
    }
    const [, task] = /^\[([ xX])\]\s+/.exec(own[0]) ?? [];
    if (task) own[0] = own[0].slice(3).trimStart();
    const [first, ...rest] = markdownAt(own.join("\n"), picture, nesting + 1);
    items.push(h("li", { class: task && "task" }, task && h("span", { class: "ticked", role: "img", "aria-label": task === " " ? "Open" : "Done" }, task === " " ? "" : "✓"),
      first?.tagName === "P" ? [...first.childNodes] : first, rest));
    if (!lines[0]?.trim() && goesOn(lines[1])) lines.shift();
  }
  return h(counted ? "ol" : "ul", counted && parseInt(sign) !== 1 ? { start: parseInt(sign) } : null, items);
}

/**
 * Paragraphs, headings, lists, code, tables, links and emphasis. Never parses HTML.
 * @param picture draws a picture that the text names, by where it says the file is: (src, alt) => element. Those that follow each
 *   other stand side by side. Without it, only their names stand there
 */
export function markdown(text, picture) {
  return markdownAt(text, picture, 0);
}

function markdownAt(text, picture, nesting) {
  const lines = linesOf(String(text)), out = [];
  if (nesting === 16) return [h("p", null, lines.map((line, i) => [i ? h("br") : null, line]))];
  const shots = (found) => {
    if (!found.length) return;
    if (out.at(-1)?.className !== "shots") out.push(h("div", { class: "shots" }));
    out.at(-1).append(...found);
  };
  const take = (re) => {
    const got = [];
    while (lines.length && re.test(lines[0])) got.push(lines.shift());
    return got;
  };
  while (lines.length) {
    const line = lines[0];
    const named = nameAbove(lines);
    if (named) lines.splice(0, named.size);
    if (!line.trim()) lines.shift();
    else if (named || FENCE.test(line)) out.push(codeBlock(takeFence(lines).text, named));
    else if (/^#{1,6}\s/.test(line)) out.push(h(/^##?\s/.test(line) ? "h3" : "h4", null, inline(lines.shift().replace(/^#+\s*|\s+#+\s*$/g, ""))));
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      lines.shift();
      out.push(h("hr"));
    } else if (ITEM.test(line)) out.push(list(lines, picture, nesting));
    else if (/^ {4}/.test(line)) out.push(codeBlock(take(/^ {4}/).map((l) => l.slice(4)).join("\n")));
    else if (/^\s*>/.test(line)) out.push(h("blockquote", null, markdownAt(take(/^\s*>/).map((l) => l.replace(/^\s*>\s?/, "")).join("\n"), picture, nesting + 1)));
    else if (/^\s*\|/.test(line) || (line.includes("|") && lines[1]?.includes("|") && RULE.test(lines[1]))) {
      const all = take(/^\s*\|/.test(line) ? /^\s*\|/ : /\|/), sides = (all.find((l) => RULE.test(l)) ?? "").trim().replace(/^\||\|$/g, "").split("|").map(sideOf);
      const [head, ...rows] = all.filter((l) => !/^[\s|:-]+$/.test(l)), row = (tag, l) => h("tr", null, cells(l).map((c, n) => h(tag, { class: sides[n] }, c)));
      if (head) out.push(h("div", { class: "table", tabindex: 0, role: "region", "aria-label": "Table" }, h("table", null, row("th", head), rows.map((r) => row("td", r)))));
    } else if (/^\s*\*\*[^*]+\*\*:?\s*$/.test(line)) out.push(h("h4", null, inline(lines.shift().replace(/\*\*/g, "").trim()))); // a title by another name
    else {
      const [mark, name] = NOTE.exec(line) ?? [];
      const said = [lines.shift().slice(mark?.length ?? 0), ...take(PLAIN)].join("\n"); // together, because marks can go on in the next line
      const found = [], words = inline(said, true, picture && ((src, alt) => {
        found.push(picture(src, alt));
        return "";
      }));
      if (name || !found.length || words.some((word) => (word.textContent ?? word).trim())) out.push(h("p", { class: name && "footnote" }, name && h("sup", null, name), words));
      shots(found);
    }
  }
  return out;
}
