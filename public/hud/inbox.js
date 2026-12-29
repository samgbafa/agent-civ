// The decisions that wait for the player. What became of the others is in history-list.js.
import { choiceGestures, game } from "./game.js";
import { h, linked, live } from "./dom.js";
import { icon } from "./icons.js";
import { face } from "./faces.js";
import { cmd, fault, run } from "./ui.js";
import { outbox, post } from "./link.js";
import { artOf, decisionCard, goTo } from "./decision.js";
import { bringNow } from "./later.js";
import { HELD, historyAt, inboxAt } from "./route.js";
import { heldSign } from "./held.js";
import { approvalList } from "./approvals.js";
import {
  calls,
  decisionOf,
  decisions,
  laterCards,
  leftBehind,
  noteLeft,
  lifeOf,
  lost,
  needsCard,
  orderedWaiting,
  priorityOf,
  rankWaiting,
  refreshOrder,
  sendAgain,
  talks,
  waiting,
  waitingCount,
} from "./decisions.js";
import { choiceOf } from "./life.js";
import { detailOf, hunch } from "./hunch.js";
import { answer } from "./orders.js";
import { ahead, foldsIntoUndo } from "./turn.js";
import { row } from "./town.js";
import { CALL_ICON } from "./labels.js";
import { leftOpen } from "./spot.js";
import { stamp, when } from "./said.js";

let place = null; // which card was at the top, and how far down
const FOLD_MS = 220;
const CALM_MS = 1800, STILL_MS = 300; // how long the player has to pause before cards fold up: when they can see another choice to go to, and when not
const dayOf = (at) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(at);

/** How the copy at tinycloud.one is doing: [text, whether somebody has to do something]. */
const FEED = {
  starting: () => ["Connecting to TinyCloud One"],
  ok: (_, missing) => [missing ? `In step with TinyCloud One, but it did not take ${missing === 1 ? "one question" : missing + " questions"}. Answer here.` : "In step with TinyCloud One"],
  away: () => ["TinyCloud One is out of reach. What you answer here still counts."],
  ended: ({ until }) => [`The permission for TinyCloud One ended${until && until < Date.now() ? " on " + dayOf(until) : ""}. Answers you give there wait until it is renewed.`, true],
  old: () => ["TinyCloud One is not in step. Its program on the server is too old.", true],
  missing: () => ["TinyCloud One is not in step. Its program is missing on the server.", true],
};
const notThere = () => waiting().filter((d) => d.card === "refused").length;
function feedLine(feed) {
  const [text, bad] = FEED[feed.state]?.(feed, notThere()) ?? [];
  return text && h("p", { class: "feed" + (bad ? " bad" : ""), "data-state": feed.state }, bad && icon("flame", 16), text);
}

/** Answers from when there was no connection that did not go out, all in one place: what is different now, and one button for those that still hold. */
function leftBehindBox(list) {
  const still = list.filter((it) => it.send), over = list.filter((it) => it.over).map(({ d }) => d.id);
  return h("section", { class: "left-behind", "aria-labelledby": "left-behind" }, h("h2", { id: "left-behind" }, `${list.length === 1 ? "One answer" : list.length + " answers"} did not go out by ${list.length === 1 ? "itself" : "themselves"}`),
    h("ul", null, list.map(({ d, said, why }) => h("li", null, goTo((needsCard(d) ? inboxAt : historyAt)(d.id), { "data-k": "left:" + d.id }, h("strong", null, d.question), said && h("span", null, "You said: ", said), h("small", null, why.replace(/\.$/, "") + "."))))),
    (still.length > 0 || over.length > 0) && h("div", { class: "actions" }, still.length > 0 && cmd("send-all", still.length === 1 ? "Send the one that can go as it is" : `Send the ${still.length} that can go as they are`, () => still.forEach(({ d }) => sendAgain(d)), { cls: "main" }),
      over.length > 0 && cmd("left-noted", "Understood", () => noteLeft(over), { cls: "plain", title: "Take the closed ones off this list. History keeps them" })));
}

/** @param back whether the player returns from something they opened here */
export function inbox(back) {
  const unfolded = back ? place?.unfolded ?? [] : leftOpen(); // whose details were open
  const top = h("div"), hint = h("p", { class: "feed-hint", role: "status" }), requests = approvalList(), list = h("div", { class: "asked" }), rest = h("div", { class: "beyond" });
  const later = h("details", { class: "later-list", hidden: true }), laterLabel = h("summary"), laterList = h("ul", { class: "settled" });
  later.append(laterLabel, laterList);
  const body = h("div", { class: "body inbox", tabindex: 0, role: "region", "aria-label": "Decisions" }, top, hint, requests.el, list, later, rest);
  const cards = new Map(), heads = new Map(), arrived = new Map(), before = new Map(); // before: which card came after one that has folded up
  let undone = null; // the card whose answer was just taken back
  const isNew = decisions().filter((d) => d.state === "answered").length < 5; // whether to say how answering works. Settled on opening, so that no card moves for it
  const edge = () => body.getBoundingClientRect().top;
  const visible = () => [...list.children].find((slot) => slot.getBoundingClientRect().bottom > edge() + 40);
  const matters = (d) => d && needsCard(d) && !foldsIntoUndo(d);
  // A card can still be in the deck while its answer already no longer counts as waiting.
  const opening = rankWaiting([...waiting(), ...decisions().filter((d) => ["resting", "returning"].includes(lifeOf(d).phase) && matters(d))]);
  let seen = opening.map((entry) => entry.id), landed = !back || !place, above = null, sweepTimer, wakeTimer, folding, stopped = false;
  let asleep = new Set(laterCards().map((d) => d.id));
  refreshOrder(opening);

  /** Folds up the cards that are done, all in one go, once the player pauses. What they may be aiming at stays where it is until then. */
  function sweep() {
    clearTimeout(sweepTimer);
    sweepTimer = null;
    if (!body.isConnected || folding) return;
    const ids = seen.filter((id) => !matters(decisionOf(id)));
    if (!ids.length) return;
    // Those above the edge go unseen. When one in sight goes, everything below it moves up.
    const inSight = ids.filter((id) => cards.get(id).slot.getBoundingClientRect().bottom >= edge()), below = inSight.length ? seen.slice(seen.indexOf(inSight[0]) + 1) : [];
    const tempts = below.some((id) => !ids.includes(id) && [...cards.get(id).slot.querySelectorAll(".choice")].some((el) => el.getBoundingClientRect().bottom < innerHeight));
    if (choiceGestures.held() || !choiceGestures.calm(tempts ? CALM_MS : STILL_MS) || (list.contains(document.activeElement) && document.activeElement.matches("textarea")))
      return void (sweepTimer = setTimeout(sweep, 120));
    for (const id of ids) cards.get(id).slot.style.minHeight = "";
    const remove = () => {
      sweepTimer = null;
      if (stopped) return;
      if (choiceGestures.held()) return void (sweepTimer = setTimeout(remove, 180));
      const gone = ids.filter((id) => !matters(decisionOf(id))), anchor = gone.length > inSight.length && [...list.children].find((slot) => !gone.some((id) => cards.get(id).slot === slot) && slot.getBoundingClientRect().bottom > edge() + 40);
      const was = anchor && anchor.getBoundingClientRect().top;
      for (const fold of folding ?? []) fold.cancel();
      folding = null;
      for (const id of gone) takeOut(id);
      if (below.length) choiceGestures.pauseAnswers(below);
      if (anchor) body.scrollTop += anchor.getBoundingClientRect().top - was;
      update();
    };
    if (!inSight.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return remove();
    choiceGestures.pauseAnswers(below, FOLD_MS);
    folding = inSight.map((id) => {
      const { slot } = cards.get(id);
      return slot.animate([{ height: slot.getBoundingClientRect().height + "px" }, { height: 0, opacity: 0 }], { duration: FOLD_MS, easing: "ease-out", fill: "forwards" });
    });
    Promise.all(folding.map((fold) => fold.finished)).then(remove, remove);
  }
  function takeOut(id) {
    const { slot, group } = cards.get(id), next = seen[seen.indexOf(id) + 1];
    if (slot.contains(document.activeElement)) (cards.get(next)?.slot.querySelector(".choice") ?? body).focus({ preventScroll: true });
    before.set(id, next);
    arrived.delete(id);
    cards.delete(id);
    seen = seen.filter((other) => other !== id);
    const heading = group && heads.get(group.key);
    if (heading) {
      const left = [...cards.values()].filter((it) => it.group?.key === group.key);
      if (left.length < 2) {
        heading.remove();
        heads.delete(group.key);
        if (left.length) delete left[0].slot.dataset.groupLabel;
      } else if (heading.parentNode === slot) left[0].slot.prepend(heading);
    }
    slot.remove();
  }

  function update() {
    if (choiceGestures.held()) return;
    const field = document.activeElement, anchor = !folding && (list.contains(field) && field.matches("textarea") ? field : visible());
    const topBefore = anchor && anchor.getBoundingClientRect().top;
    clearTimeout(wakeTimer);
    const snoozed = laterCards().map((d) => ({ d, until: lifeOf(d).until })).sort((a, b) => a.until - b.until);
    let open = orderedWaiting();
    const woke = new Set(open.filter((d) => asleep.has(d.id)).map((d) => d.id));
    if (woke.size && (folding || !choiceGestures.calm(STILL_MS))) return void (wakeTimer = setTimeout(update, 120));
    let rank;
    if (woke.size) {
      rank = rankWaiting(open);
      refreshOrder(rank);
      open = orderedWaiting();
    }
    asleep = new Set(snoozed.map(({ d }) => d.id));
    const all = decisions(), others = calls().filter((a) => !a.decision && !a.approval);
    requests.update();
    // Anything new goes below the current cards until the player opens the inbox again or advances.
    const fresh = above ? open.filter((d) => !seen.includes(d.id)) : [];
    if (fresh.length) for (const entry of rankWaiting(fresh)) arrived.set(entry.id, { ...entry, group: null });
    for (const { id } of all.filter((d) => matters(d) && !seen.includes(d.id))) {
      const old = seen.findIndex((o) => decisionOf(o)?.replacedBy === id);
      let after = before.get(id); // back to where it was
      while (after && !seen.includes(after)) after = before.get(after);
      if (woke.has(id)) after = rank.slice(rank.findIndex((entry) => entry.id === id) + 1).find((entry) => seen.includes(entry.id))?.id;
      seen.splice(after ? seen.indexOf(after) : old < 0 ? seen.length : old + 1, 0, id);
    }
    for (const [n, id] of seen.entries()) {
      const known = cards.get(id), d = decisionOf(id);
      if (known) {
        if (!d) continue;
        if (!folding) {
          const keepHeight = !matters(d) || ["resting", "returning"].includes(lifeOf(d).phase);
          if (keepHeight && !known.slot.style.minHeight) known.slot.style.minHeight = known.slot.getBoundingClientRect().height + "px";
          if (!keepHeight) known.slot.style.minHeight = "";
        }
        known.card.update();
      } else {
        const entry = priorityOf(id) ?? arrived.get(id), group = !above && entry?.group;
        const heading = group && !heads.has(group.key) && h("h2", { class: "feed-group" }, group.label);
        const card = decisionCard(id, { urgency: entry, open: !above && unfolded.includes(id) }), slot = h("div", { class: "decision-slot", "data-group-label": group?.label }, heading, card.el);
        if (heading) heads.set(group.key, heading);
        cards.set(id, { slot, card, group });
        list.insertBefore(slot, list.children[n] ?? null);
        if (card.open) card.update(); // now that it knows what scrolls
      }
    }
    const { feed = null } = game.state;
    above ??= { feed: ["ended", "old", "missing"].includes(feed?.state) && feed };
    const urgent = open.filter(({ id }) => arrived.get(id)?.band < 2).length;
    const hintText = urgent ? (urgent === 1 ? "New urgent card. It will move up." : `${urgent} new urgent cards. They will move up.`)
      : isNew && seen.length ? (seen.some((id) => decisionOf(id)?.questions) ? "Send the answers together. You can undo for a moment." : "One tap answers. You can undo it for a moment.") : "";
    if (hint.textContent !== hintText) hint.textContent = hintText;
    hint.classList.toggle("new-urgent", urgent > 0);
    const behind = leftBehind();
    live(top, [behind.map(({ d, ...it }) => [d.id, d.question, it]), heldSign(), requests.el.hidden, seen.length || others.length || game.state.towns.map(({ governor: g }) => [g.id, g.status, g.unread])], () => [
      above.feed && feedLine(above.feed),
      behind.length > 0 && leftBehindBox(behind),
      !behind.length && !seen.length && !others.length && requests.el.hidden && nothing(),
    ]);
    later.hidden = !snoozed.length;
    const label = `${snoozed.length} for later`;
    if (laterLabel.textContent !== label) laterLabel.textContent = label;
    live(laterList, snoozed.map(({ d, until }) => [d.id, d.question, until]), () => snoozed.map(({ d, until }) => h("li", null,
      goTo(inboxAt(d.id), { "data-k": "later-card:" + d.id }, h("span", { class: "grow" }, h("strong", null, d.question), h("span", { class: "came" }, "Back at " + stamp(until)))),
      game.state.timedLater && cmd("now:" + d.id, "Bring back now", () => bringNow(d.id), { cls: "plain quiet" }))));
    paintRest(open, others, feed);
    if (!landed) {
      landed = true;
      const el = cards.get(place.id)?.slot;
      if (el) body.scrollTop += el.getBoundingClientRect().top - edge() - place.top;
    } else if (anchor?.isConnected) body.scrollTop += anchor.getBoundingClientRect().top - topBefore;
    if (undone && cards.has(undone) && matters(decisionOf(undone))) {
      body.scrollTop += cards.get(undone).slot.getBoundingClientRect().top - edge() - 12;
      undone = null;
    }
    if (!folding && sweepTimer == null && seen.some((id) => !matters(decisionOf(id)))) sweepTimer = setTimeout(sweep, 0);
  }

  function paintRest(open, others, feed) {
    const next = !open.length && !seen.length && !calls().some((a) => a.approval) && ahead(), gone = lost();
    // The next step after the last card is the first conversation with something new.
    const reads = (a) => ["report", "maybe"].includes(a.type), urgent = others.filter((a) => !reads(a)), toRead = [...others.filter(reads), ...talks()];
    const line = (a) => a.type === "maybe"
      ? h("div", { class: "guess" }, artOf({ ...a, from: "" }, 40), h("div", { class: "grow" }, h("strong", null, a.title.replace(/ may be asking.*/, "")), hunch(a, { show: () => answer(a) })))
      : h("ul", { class: "list" }, row(a.id, icon(a.modelOffer ? "gauge" : a.messageId || a.notice ? "scroll" : a.findId || a.prepared ? "flag" : a.type === "talk" ? "speech" : CALL_ICON[a.type], 26), a.title, h("small", null, detailOf(a)), () => answer(a)));
    live(rest, [open.length > 0, seen.length, others, toRead.map((a) => [a.id, a.title]), next?.label, feed, notThere(), gone, game.rev], () => [
      next && h("div", { class: "done" }, h("p", null, "Your cards are done."),
        cmd("onward", next.label, next.go, { symbol: next.symbol, cls: "main" })),
      urgent.length > 0 && h("section", { class: "also" }, h("h2", null, "Also waiting"), urgent.map(line)),
      toRead.length > 0 && h("section", { class: "also" }, h("h2", null, "Then to read"), toRead.map(line)),
      gone.map((m) => h("div", { class: "note-to" }, h("strong", null, m.question), h("p", null, m.state === "waiting"
        ? (m.receipt ? "Your answer was saved by the map." : m.trouble ?? "Your answer is on its way.")
        : `Your answer was not sent. ${m.reason}.`),
        choiceOf(m) && h("p", null, "Your choice: ", h("strong", null, choiceOf(m).label)),
        cmd("lost:" + m.id, "Forget it", () => outbox.drop(m.id), { cls: "plain" }))),
      feed?.stray.length > 0 && h("section", { class: "strays" }, h("h2", null, "Also from TinyCloud One"), feed.stray.map((s) => h("div", { class: "note-to" },
        h("div", null, h("p", null, "“", linked(s.text), "”"), h("p", { class: "soft" }, `${s.why}. Nobody has been told. ${when(s.at)}`)),
        cmd("stray:" + s.id, "Understood", () => run("stray:" + s.id, () => post("feed/ack", { id: s.id })), { cls: "plain" }), fault("stray:" + s.id)))),
      feed && feed.state !== above.feed?.state && feedLine(feed),
    ]);
  }

  function nothing() {
    const { towns } = game.state;
    return h("div", { class: "empty" }, towns.length > 0 && h("div", { class: "everybody" }, towns.slice(0, 5).map((t) => face(t, 56, t.workers.some((w) => w.status === "working")))),
      h("h2", null, heldSign()?.n ? "No decisions wait for you" : "Nothing waits for you"), heldSign()?.n > 0 && goTo(HELD, { class: "btn main" }, "Go through what was held back"), h("p", null, towns.length ? "Your governors have what they need. When one of them has a question, it appears here." : "When a governor has a question for you, it appears here."));
  }
  const onUndo = ({ detail: { id } }) => { undone = id; };
  document.addEventListener("card-undone", onUndo);
  return { body, update, stop() {
    stopped = true;
    document.removeEventListener("card-undone", onUndo);
    clearTimeout(sweepTimer);
    clearTimeout(wakeTimer);
    for (const fold of folding ?? []) fold.cancel();
    const first = visible();
    place = first ? { id: first.querySelector("article").dataset.id, top: first.getBoundingClientRect().top - edge(), unfolded: [...cards].filter(([, it]) => it.card.open).map(([id]) => id) } : null;
  } };
}
/** Below the title. How many there are stands on the tab. */
export const inboxNote = () => (waitingCount() ? "" : "No cards waiting");
