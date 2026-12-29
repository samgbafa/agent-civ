// One question of the research view with its report: the main point first, then each part with its first words, which opens when it is
// wanted. So a long report is read quickly, and nothing of it is drawn before.
import { STATES, partsOf } from "/research.js";
import { mayAskAgain, noAnswer, townOf } from "./game.js";
import { h, linked, live, markdown } from "./dom.js";
import { icon } from "./icons.js";
import { cardTalk } from "./card-talk.js";
import { goTo, talkTo } from "./decision.js";
import { listenerOf, research, researchOf } from "./decisions.js";
import { finding, post } from "./link.js";
import { beginAsking } from "./research-ask.js";
import { shot } from "./pictures.js";
import { medal, originOf, stateLine } from "./research-tree.js";
import { researchAt, talkAt } from "./route.js";
import { bare, date } from "./said.js";
import { cmd } from "./ui.js";

const READ_MS = 1000; // so long it has to be in sight until it counts as read
const SHORT = 2400, BRIEF = 320; // letters: a report that needs no folding, and a part that can stand open in any
const opened = new Map(), places = new Map(); // ID -> the parts that are open, and how far down the player was

/** The first words of a part. Of links there is only the number, because their addresses say little. */
function glimpse(text) {
  const words = bare(text.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, "").replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, "").replace(/ ?\[\d{1,3}\](?!\()/g, "")).replace(/https?:\/\/(?:www\.)?([^\s/]+)\S*/g, "$1").replace(/[\s|]+/g, " ").trim();
  return words.length > 170 ? words.slice(0, 169).trimEnd() + "…" : words;
}

/** The numbered sources of a report: number -> a copy of what stands there, each time anew. Null when it has none. */
function sourcesOf(sections) {
  const items = markdown(sections.findLast((s) => /^(?:sources|references)\b/i.test(s.title))?.text ?? "").filter((el) => el.tagName === "OL").flatMap((list) => [...list.children].map((li, n) => [(list.start ?? 1) + n, li]));
  return items.length ? { has: (n) => items.some(([m]) => m === n), get: (n) => [...items.find(([m]) => m === n)[1].cloneNode(true).childNodes] } : null;
}
/** Marks a table whose words need more room than a phone has. */
function stack(box) {
  const rows = [...box.querySelectorAll("tr")].map((tr) => [...tr.children]), widths = rows[0].map((_, n) => Math.max(...rows.map((cells) => Math.min(24, cells[n]?.textContent.length ?? 0))));
  if (widths.reduce((sum, w) => sum + w + 2, 0) <= 42) return;
  box.classList.add("stacked");
  for (const cells of rows.slice(1)) cells.forEach((td, n) => n && td.setAttribute("data-of", rows[0][n]?.textContent ?? ""));
}

export function researchPage(id) {
  const top = h("header", { class: "finding-head" }), lead = h("div", { class: "main-point" }), parts = h("div", { class: "finding-parts" }), ties = h("nav", { class: "ties", "aria-label": "What it stands beside" });
  const el = h("article", { class: "finding-page", "data-id": id }, top, lead, parts, ties), body = h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Research report" }, el);
  let report = null, trouble = null, got = null, lost = null, asking = false, timer = null, sent = 0, landed = false, r = researchOf(id);
  const open = opened.get(id) ?? opened.set(id, new Set()).get(id);
  const stay = (go) => { go(); update(); };
  const talk = cardTalk(id, { current: () => researchOf(id), speaks: true, label: () => "Write to " + listenerOf(r), stay,
    more: () => talkTo(r) && goTo(talkTo(r), { class: "btn plain quiet" }, "Read all of it in the conversation") });
  el.insertBefore(talk.el, ties);

  async function load() {
    const want = r.news;
    if (asking || (got === want && !mayAskAgain(lost)) || !["researched", "used"].includes(r.state) && !r.gist) return;
    [asking, got, lost, trouble] = [true, want, null, null];
    try {
      const { text, pictures } = await finding(id);
      report = { ...partsOf(text), pictures, short: text.length <= SHORT };
      report.sources = sourcesOf(report.sections);
    } catch (e) {
      trouble = e.message;
      lost = noAnswer(e);
    } finally {
      asking = false;
    }
    if (el.isConnected) update();
  }
  /** Read is what was opened and stood there for a moment. */
  function look() {
    if (!report || document.hidden || !r.isNew || sent >= r.news) {
      clearTimeout(timer);
      timer = null;
    } else timer ??= setTimeout(() => {
      timer = null;
      sent = r.news;
      post("research/read", { id, seen: sent }).catch(() => { sent = 0; });
    }, READ_MS);
  }
  const drawn = (text) => markdown(text, (src, alt) => shot(report.pictures.find((p) => p.src === src), alt));
  function prose(text) {
    const el = h("div", { class: "prose" }, drawn(text));
    for (const table of el.querySelectorAll(".table")) stack(table);
    if (report.sources) cite(el);
    return el;
  }
  /** Makes each number like [3] a button that shows this source right there, so that nobody loses their place. */
  function cite(el) {
    const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest("a, code, pre, button") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)), all = [];
    while (texts.nextNode()) if (/\[\d{1,3}\]/.test(texts.currentNode.data)) all.push(texts.currentNode);
    for (const node of all) node.replaceWith(...node.data.split(/(\[\d{1,3}\])/).map((bit) => {
      const n = Number(/^\[(\d+)\]$/.exec(bit)?.[1]);
      return report.sources.has(n) ? h("button", { type: "button", class: "cite", "data-k": "cite:" + n, "aria-label": "Source " + n, "aria-expanded": "false", onclick: (e) => show(e.currentTarget, n) }, bit) : bit;
    }));
  }
  function show(button, n) {
    const block = button.closest("p, li, .table"), was = block.nextElementSibling?.matches(".cited") ? block.nextElementSibling : block.lastElementChild?.matches(".cited") ? block.lastElementChild : null, same = was?.dataset.n === String(n);
    was?.remove();
    for (const other of block.querySelectorAll(".cite")) other.setAttribute("aria-expanded", "false");
    if (same) return;
    button.setAttribute("aria-expanded", "true");
    const note = h("div", { class: "cited", "data-n": n }, n + ". ", report.sources.get(n));
    block.matches("li") ? block.append(note) : block.after(note);
  }
  function part({ title, text }, n) {
    const isBrief = report.short || text.length <= BRIEF, isOpen = isBrief || open.has(n);
    if (isBrief) return h("section", null, h("h3", null, title), prose(text));
    return h("section", { class: "folds-up" }, h("h3", null, h("button", { type: "button", class: "part-title", "data-k": "part:" + n, "aria-expanded": String(isOpen), onclick: () => stay(() => { open.has(n) ? open.delete(n) : open.add(n); }) },
      h("span", null, title, !isOpen && h("small", null, glimpse(text))), icon("down", 20))), isOpen && prose(text));
  }
  const canAsk = () => r.state === "idea" && !r.to; // one that a report leads to, and that nobody has been asked about
  const tie = (title, nodes) => nodes.length > 0 && h("section", null, h("h3", null, title), h("ul", null, nodes.map((n) => h("li", null, goTo(researchAt(n.id), { "data-k": "node:" + n.id }, medal(n, 40), h("span", null, h("strong", null, n.title), h("small", null, STATES[n.state])))))));

  function update() {
    r = researchOf(id) ?? r;
    const { art, name } = originOf(r), town = townOf(r.townId), to = talkTo(r), used = townOf(r.usedBy);
    live(top, [r.title, r.question, r.area, r.state, r.status, r.at, stateLine(r), name, town?.color, r.sign, Boolean(to), used?.name], () => [
      medal(r, 64), h("p", { class: "area" }, r.area), h("h2", { class: "asks" }, r.title),
      r.question && r.question !== r.title && h("p", { class: "question" }, linked(r.question)),
      h("p", { class: "facts" }, h("span", { class: "state-of", "data-state": r.state }, r.state === "used" ? ["In use: ", used ? goTo(talkAt(used.id), {}, used.name) : linked(r.usedIn)] : stateLine(r)),
        to ? goTo(to, { class: "origin", "data-k": "who", title: "Talk to " + listenerOf(r) }, art, h("span", null, name)) : h("span", { class: "origin" }, art, h("span", null, name)), r.state === "used" && h("span", null, date(r.at))),
    ]);
    void load();
    live(lead, [Boolean(report), trouble, got, r.state, canAsk()], () => report ? report.lead && prose(report.lead)
      : trouble ? [h("p", { class: "problem", role: "alert" }, trouble), cmd("again", "Try again", () => { got = null; load(); })]
      : asking ? [h("div", { class: "ghost" }), h("div", { class: "ghost" })]
      : canAsk() ? [h("p", { class: "soft" }, "Nobody has looked into this yet."), goTo(researchAt(), { class: "btn main", "data-k": "find-out", onclick: () => beginAsking(r) }, icon("search", 18), "Ask to find this out")]
      : h("p", { class: "soft" }, r.state === "idea" ? "Nobody has looked into this yet." : r.scout ? "The scout writes down what it finds, and that comes here." : "The report comes here when it is done."));
    live(parts, [Boolean(report), got, [...open]], () => {
      if (!report) return null;
      const folds = report.short ? [] : report.sections.flatMap(({ text }, n) => (text.length > BRIEF ? [n] : [])), all = folds.every((n) => open.has(n));
      return [folds.length > 1 && cmd("fold", all ? "Close all parts" : "Open all parts", () => stay(() => { for (const n of folds) all ? open.delete(n) : open.add(n); }), { cls: "plain quiet" }), report.sections.map(part)];
    });
    talk.update(r, listenerOf(r), true);
    const from = r.buildsOn.map(researchOf).filter(Boolean), next = research().filter((n) => n.buildsOn.includes(id));
    live(ties, [[from, next].map((all) => all.map((n) => [n.id, n.title, n.state, n.sign]))], () => [tie("Builds on", from), tie("Leads to", next)]);
    look();
    if (report && !landed) {
      landed = true;
      body.scrollTop = places.get(id) ?? 0;
    }
  }
  document.addEventListener("visibilitychange", look);
  return { body, update, stop() {
    clearTimeout(timer);
    if (landed) places.set(id, body.scrollTop);
    document.removeEventListener("visibilitychange", look);
  } };
}
