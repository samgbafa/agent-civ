// Reports: what agents finished or found, apart from the decisions. A report asks for nothing.
import { choiceGestures, game } from "./game.js";
import { h, linked, live, markdown, plural } from "./dom.js";
import { icon } from "./icons.js";
import { cmd, fault, run } from "./ui.js";
import { post } from "./link.js";
import { HELD, inboxAt, reportsAt } from "./route.js";
import { artOf, goTo, markNew, officeLine, talkTo } from "./decision.js";
import { cardTop, linkLines } from "./card-top.js";
import { tally } from "./tally.js";
import { lifeOfReport, listenerOf, nameOf, newReports, reportOf, reports } from "./decisions.js";
import { bringBack, putAway } from "./dismissed.js";
import { gallery, shot } from "./pictures.js";
import { pyramid } from "./pyramid.js";
import { cardTalk } from "./card-talk.js";
import { LOOK, PARTS } from "./report-parts.js";
import { stamp, when } from "./said.js";
import { waited } from "./standing.js";
import { cardEnd, votesOn } from "./votes.js";

const READ_MS = 1000; // so long its end has to be in sight until it counts as read

const partOf = ({ text }) => pyramid({ kind: "report", context: text });
/**
 * @param whole on a page of its own: all there is to read is open
 * @param opened the parts whose details are open, by their key
 */
export function reportCard(id, { whole = false, opened = new Set() } = {}) {
  let r = reportOf(id), before = null, edition = null, fresh = false, inSight = false, timer = null, sent = 0, galleries = [];
  const titleId = "report-" + id;
  let detailed = [], holds = null; // the parts that have details, and how much these are
  if (whole) for (const part of r.parts) opened.add(part.key);
  const who = h("div", { class: "asker" }), sign = h("p", { class: "card-routing" }), title = h("h2", { id: titleId, class: "asks" }), parts = h("div", { class: "parts" }), asks = h("div", { class: "asks-about" }), foot = h("div", { class: "report-foot" });
  const until = h("p", { class: "soft", hidden: true });
  const top = !whole && cardTop(parts, { question: () => r.title, full: reportsAt(id), isOpen: () => detailed.every((key) => opened.has(key)),
    turn: (open) => stay(() => { for (const key of detailed) open ? opened.add(key) : opened.delete(key); }) });
  const el = h("article", { class: "decision report" + (whole ? " whole" : ""), "data-id": id, "aria-labelledby": titleId }, who, sign, title, until, top ? top.el : parts, asks);
  function stay(go) {
    const here = el.contains(document.activeElement);
    go();
    update();
    if (here && !el.contains(document.activeElement)) foot.querySelector("button")?.focus({ preventScroll: true });
  }
  const talk = cardTalk(id, { current: () => reportOf(id), speaks: true, label: () => "Write to " + listenerOf(r), stay,
    more: () => talkTo(r) && goTo(talkTo(r), { class: "btn plain quiet" }, "Read all of it in the conversation") });
  const votes = votesOn(id);
  el.append(cardEnd(talk.el, votes), foot);

  /** Read is what the player had on the screen down to its end. */
  const eye = new IntersectionObserver(([{ isIntersecting }]) => { inSight = isIntersecting; look(); });
  eye.observe(foot);
  function look() {
    if (!inSight || document.hidden || !lifeOfReport(r).can.includes("read") || sent >= r.news) {
      clearTimeout(timer);
      timer = null;
    } else timer ??= setTimeout(() => {
      timer = null;
      const { news } = r;
      sent = news;
      post("report/mark", { id, seen: news }).catch(() => { sent = 0; }); // the next look tries again
    }, READ_MS);
  }

  /** The large pictures of a part. What the player says about a spot goes with a comment. */
  function shown(key, large) {
    const el = gallery(id + key, large, r.pictures, [], { card: id, can: () => Boolean(r.to), asks: () => reportOf(id)?.to ? id : null });
    galleries.push(el);
    return el;
  }
  function drawPart({ key, text }) {
    const { lead, details, links, gallery: large } = partOf({ text }), old = before?.find((p) => p.key === key)?.text ?? "";
    const picture = (src, alt) => shot(r.pictures.find((p) => p.src === src), alt), isOpen = opened.has(key);
    const prose = (words) => {
      const drawn = h("div", { class: "prose" }, markdown(words, picture));
      if (before && old !== text) markNew(drawn, h("div", null, markdown(old, () => h("span"))));
      return drawn;
    };
    return h("section", { class: "part", "data-part": key },
      key !== LOOK && h("header", null, h("h3", null, PARTS[key]), r.to && h("button", { type: "button", class: "btn plain on-this", "data-k": "about:" + key, title: "Write about this part", "aria-label": `Write about “${PARTS[key]}”`, onclick: () => talk.begin(key) }, icon("speech", 18))),
      lead && prose(lead),
      large && shown(key, large),
      links && h("div", { class: "card-links" }, linkLines(links)),
      details && h("button", { type: "button", class: "unfold", "data-k": "more:" + key, "aria-expanded": String(isOpen), onclick: () => stay(() => { isOpen ? opened.delete(key) : opened.add(key); }) }, icon("down", 18), h("span", null, "Details"),
        h("small", null, plural(details.split("\n").filter((line) => line.trim()).length, "line"))),
      details && isOpen && h("div", { class: "part-details" }, prose(details)));
  }

  function update() {
    r = reportOf(id) ?? r;
    // What was new when the card was opened stays marked while it is read.
    const { phase, can, archivedAt } = lifeOfReport(r), archived = archivedAt != null;
    if (edition !== r.edition || phase === "new") {
      if (edition !== r.edition || r.before) before = r.before;
      if (phase === "new") fresh = true;
      edition = r.edition;
    }
    const name = nameOf(r), to = talkTo(r), time = r.changedAt ?? r.at, asked = waited(Date.now() - time);
    el.dataset.state = phase;
    live(who, [name, r.from, asked, to, game.rev], () => {
      const inside = [h("span", { class: "art" }, artOf(r, 40)), h("span", { class: "name" }, h("strong", null, name), officeLine(r))];
      return [to ? goTo(to, { class: "who", "data-k": "who", title: "Talk to " + name }, inside) : h("div", { class: "who" }, inside), h("time", { datetime: new Date(time).toISOString(), title: when(time) }, asked)];
    });
    const changed = before ? r.parts.filter((p) => before.find((o) => o.key === p.key)?.text !== p.text).map((p) => PARTS[p.key] ?? "the pictures") : [];
    live(sign, [fresh, changed, archived], () => [
      h("span", { class: "card-topic" }, r.parts[0].key === LOOK ? "To look at" : "Report"),
      !archived && fresh && h("strong", null, changed.length ? "Updated. New: " + changed.join(", ") : r.talk.at(-1)?.mine === false && r.news === r.talk.at(-1).at ? "New reply" : "New"),
    ]);
    if (title.textContent !== r.title) title.replaceChildren(...linked(r.title));
    until.hidden = archived || r.until == null;
    live(until, [r.until], () => r.until != null && ["Moves to History at ", h("time", { datetime: new Date(r.until).toISOString() }, stamp(r.until))]);
    live(parts, [r.parts, r.pictures, before, r.to, [...opened]], () => {
      const more = r.parts.map((part) => [part.key, partOf(part).details]).filter(([, details]) => details);
      detailed = more.map(([key]) => key);
      holds = more.length ? plural(more.flatMap(([, details]) => details.split("\n")).filter((line) => line.trim()).length, "line") : null;
      galleries = [];
      return r.parts.map(drawPart);
    });
    for (const it of galleries) it.refresh();
    if (top) top.update(holds);
    live(asks, [r.asks], () => r.asks.map((d) => goTo(inboxAt(d.id), { class: "background" }, icon("choice", 18), h("span", null, "Your decision: ", d.question))));
    talk.update(r, listenerOf(r), true);
    votes.update(r.version, r.vote);
    live(foot, [phase, can, game.rev], () => [archived
      ? h("p", { class: "soft" }, icon(phase === "expired" ? "hourglass" : "check", 16), phase === "expired" ? " Expired. It is in History." : " Done. It is in History.")
      : can.includes("done") && cmd("done", "Done", () => putAway(r), { symbol: "check" }),
      can.includes("bringBack") && cmd("undone", "Bring it back", () => run("report:" + id, () => bringBack(id)), { cls: "plain" }), fault("report:" + id)]);
    look();
  }
  update();
  return { el, update, opened, stop() { eye.disconnect(); clearTimeout(timer); } };
}

let place = null, unfolded = new Map(); // how far down the player was, and what was open there: report -> the keys of its parts
/** @param back whether the player returns from something they opened here */
export function reportFeed(back) {
  const list = h("div", { class: "asked" }), empty = h("div"), cards = new Map();
  const body = h("div", { class: "body inbox", tabindex: 0, role: "region", "aria-label": "Reports" }, list, empty);
  if (!back) unfolded = new Map();
  let landed = !back || place === null, sweepTimer;
  function update() {
    if (choiceGestures.held()) return;
    clearTimeout(sweepTimer);
    const entries = reports().map((r) => ({ r, life: lifeOfReport(r) }));
    const ended = new Set(entries.filter(({ life }) => life.archivedAt != null).map(({ r }) => r.id));
    const gone = [...cards].filter(([id]) => ended.has(id) || !reportOf(id));
    // Whatever was put away, here or on another device, or has expired, goes. Keep an editor in use, and the nearest visible card at the same height.
    const ready = choiceGestures.calm(300) && !(list.contains(document.activeElement) && document.activeElement.matches("textarea"));
    const anchor = [...list.children].find((slot) => !gone.some(([, card]) => slot.contains(card.el)) && slot.getBoundingClientRect().bottom > body.getBoundingClientRect().top);
    const before = anchor?.getBoundingClientRect().top;
    if (gone.length && !ready) sweepTimer = setTimeout(update, 350);
    else for (const [id, card] of gone) {
      if (card.el.contains(document.activeElement)) body.focus({ preventScroll: true });
      card.stop();
      card.el.parentElement.remove();
      cards.delete(id);
    }
    if (gone.length && ready) choiceGestures.pauseAnswers([...cards.keys()]); // the next one may have come under the finger
    const fresh = entries.filter(({ r, life }) => !cards.has(r.id) && life.archivedAt == null).sort((a, b) => (b.life.phase === "new") - (a.life.phase === "new") || b.r.news - a.r.news);
    const first = cards.size === 0, tall = body.scrollHeight;
    for (const { r: { id } } of first ? fresh : fresh.reverse()) {
      const card = reportCard(id, { opened: unfolded.get(id) }), slot = h("div", { class: "decision-slot" }, card.el);
      cards.set(id, card);
      if (first) list.append(slot); else list.prepend(slot);
    }
    if (anchor && body.scrollTop > 0) body.scrollTop += anchor.getBoundingClientRect().top - before;
    else if (!first && fresh.length && body.scrollTop > 0) body.scrollTop += body.scrollHeight - tall;
    for (const card of cards.values()) card.update();
    live(empty, [cards.size], () => cards.size === 0 && h("div", { class: "empty" }, h("h2", null, "No reports"), h("p", null, "When an agent has finished or found something you should know, it appears here. Nothing here waits for you.")));
    if (!landed) {
      landed = true;
      body.scrollTop = place;
    }
  }
  return { body, update, stop() {
    place = body.scrollTop;
    unfolded = new Map([...cards].map(([id, card]) => [id, card.opened]));
    clearTimeout(sweepTimer);
    for (const card of cards.values()) card.stop();
  } };
}
export const reportsNote = () => newReports().length ? "Something new" : reports().some((r) => lifeOfReport(r).archivedAt == null) ? "All read" : "";
/** The kinds of cards, above each other's list. What was held back has a number of its own: it is not among what agents ask. */
export function cardTabs(page, waiting, heldSign) {
  const el = h("nav", { class: "card-tabs", "aria-label": "Cards" });
  return { el, update() {
    const open = waiting(), fresh = newReports().length > 0;
    const held = heldSign() ?? (page === "held" && { n: 0 });
    el.hidden = !game.state.reports && !held; // an older server
    live(el, [page, open, fresh, held], () => [["decisions", "Decisions", inboxAt(), tally(open)], game.state.reports && ["reports", "Reports", reportsAt(), tally(0, fresh && "New")], held && ["held", "Held back", HELD, held.n > 0 ? h("small", { class: "own-count" }, held.n) : held.says && tally(0, held.says)]].filter(Boolean).map(([key, words, to, sign]) =>
      goTo(to, { "data-k": "tab:" + key, "aria-current": key === page ? "page" : null }, words, sign)));
  } };
}
