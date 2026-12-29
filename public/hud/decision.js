// One decision, in the inbox or on its own page.
import { advisorOf, agentOf, game, townOf } from "./game.js";
import {
  codeBlock,
  copyLine,
  h,
  linked,
  live,
  markdown,
  plural,
} from "./dom.js";
import { building, icon, unit as unitArt } from "./icons.js";
import { toCopy } from "./code-block.js";
import { linkIn } from "./card-links.js";
import { cardTop, linkLines } from "./card-top.js";
import { face } from "./faces.js";
import { apart } from "/files.js";
import { fileList, warning } from "./attach.js";
import { cmd, toast } from "./ui.js";
import { uploads } from "./link.js";
import { cardFate, then } from "./card-fate.js";
import { cardTalk } from "./card-talk.js";
import { writingDesk } from "./desk.js";
import {
  address,
  inboxAt,
  reportsAt,
  talkAt,
  workerAt,
} from "./route.js";
import { doing, officeOf } from "./town.js";
import { portrait, specialtyOf } from "./advisors.js";
import { OFFICE, chiefArt, chiefOffice } from "./chancellor.js";
import { when } from "./said.js";
import {
  answer,
  decisionOf,
  draftOf,
  earlierOf,
  isBegun,
  isLeft,
  lastRead,
  lifeOf,
  mineOf,
  nameOf,
  noteSeen,
  partsOf,
  priorityOf,
  putAside,
  recall,
  saidOn,
  takesComments,
} from "./decisions.js";
import { gallery, shot, withPicture } from "./pictures.js";
import { picturesIn, previewOf, pyramid } from "./pyramid.js";
import { deadlineLabel } from "./priority.js";
import { waited, withoutFallback } from "./standing.js";
import { CARD_LINK } from "./withheld.js";
import { unsent as recorded } from "./tapes.js";
import { holdsBack, isComing, isListening } from "./voice.js";
import { optionLabel, questionGroup } from "./question-group.js";
import { laterButton, offersLater } from "./later.js";
import { cardEnd, votesOn } from "./votes.js";

const MAX_ANSWER = 15_000; // letters, with the lines that name the files. The server has the same limit

document.addEventListener("choice-moved", ({ detail: { card } }) => {
  toast("The view moved. Tap your choice again.", { bad: true });
  const el = card && document.querySelector(`article.decision[data-id="${CSS.escape(card)}"]`); // and shows where
  el?.classList.remove("again");
  el?.offsetWidth;
  el?.classList.add("again");
});

/** A link to a place in the view with the governors. governors.js follows it. */
export const goTo = (place, props, ...kids) => h("a", { href: address(place), "data-go": address(place), ...props }, ...kids);
/** Where to talk to whoever asks, or null when that is gone. */
export function talkTo(d) {
  const found = agentOf(d.agentId);
  if (found?.chancellor) return talkAt(OFFICE);
  if (advisorOf(d.advisorId)) return talkAt(d.advisorId);
  return !found ? null : found.governs ? talkAt(found.town.id) : found.unit ? talkAt(found.unit.id) : workerAt(found.town.id, d.agentId);
}
export function artOf(d, size) {
  const found = agentOf(d.agentId), town = townOf(d.townId), advisor = advisorOf(d.advisorId);
  if (found?.chancellor) return chiefArt(found.chancellor, size);
  if (advisor) return portrait(advisor, size);
  if (found?.governs || (!found && town)) return face(town, size, !!doing({ agent: town.governor, town }));
  return found?.unit ? unitArt("scout", size, found.unit.color) : found ? building(found.agent.kind, size, found.town.color) : icon("choice", size * 0.6);
}
/** What whoever asks is, below the name. */
export function officeLine(d) {
  const found = agentOf(d.agentId), town = townOf(d.townId), advisor = advisorOf(d.advisorId);
  if (found?.chancellor) return chiefOffice();
  if (advisor) return specialtyOf(advisor);
  return found?.governs ? officeOf(town) : h("span", { class: "office" }, h("span", null, found?.unit ? "Scout" : partsOf(d)[1] ?? (town ? "Works in " + town.name : "")));
}
const saysIn = (v) => withoutFallback(v).split("\n").filter((line) => !linkIn(line)).join("\n"), linksIn = (v) => (pyramid(v).links ?? []).map((l) => [l.words, l.address, l.note]);
/** What is new since the version that this device has shown: { at, what: [string], before }, or null. */
function newsOf(d, seen) {
  const before = seen < d.edition && (d.versions.find((v) => v.edition === seen) ?? d.versions[0]);
  if (!before) return null;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), ids = (pictures = []) => pictures.map((p) => p.id ?? p.src);
  return { at: d.changedAt, before, what: [
    before.question !== d.question && "the question", saysIn({ kind: d.kind, ...before }) !== saysIn(d) && "the text", !same(linksIn({ kind: d.kind, ...before }), linksIn(d)) && "the link", (before.after ?? "") !== (d.after ?? "") && "what was said after it",
    (before.fallback ?? null) !== (d.fallback ?? null) && "what happens without an answer",
    !same(before.options.map((o) => [o.label, o.suggested]), d.options.map((o) => [o.label, o.suggested])) && "the choices",
    !same(before.questions ?? null, d.questions ?? null) && "the questions",
    !same(ids(before.pictures), ids(d.pictures)) && "the pictures", (before.topic ?? null) !== (d.topic ?? null) && "the topic",
    !same(before.deadline ?? null, d.deadline ?? null) && "the deadline"].filter(Boolean) };
}
const textsOf = ({ lead, details, excerpt }) => [!excerpt && lead, details].filter(Boolean);
/** Marks the parts of a text that did not stand in the one before. */
export function markNew(el, before) {
  const parts = (root) => [...root.querySelectorAll("p, li, h3, h4, pre, tr")].filter((p) => !p.querySelector("p, li"));
  const old = new Set(parts(before).map((p) => p.textContent.trim()));
  for (const p of parts(el)) if (!old.has(p.textContent.trim())) p.classList.add("fresh");
}

/**
 * @param whole on a page of its own: all there is to read is open. Otherwise it is one of several
 * @param head whether it says who asks. Not where that stands above it already
 * @param open whether its details are open from the start
 * @returns {{el:HTMLElement, update:()=>void, open:boolean}}
 */
export function decisionCard(id, { whole = false, head = true, urgency = priorityOf(id), open = false } = {}) {
  let d = decisionOf(id), changing = false, writing = false, beforeOpen = false, detailsOpen = open, summary = false, holds = null; // holds: how much the details have
  const key = "decision:" + id, titleId = "asks-" + id;
  // How often it had been written anew when this device showed it before. Another one may have, so a card that is new here says it too.
  const seen = lastRead(id) ?? Math.max(0, (d.edition ?? 0) - 1);
  const who = h("div", { class: "asker" }), fresh = h("div", { class: "update", role: "status" }), title = h("h2", { id: titleId, class: "asks" }), why = h("div", { class: "why" }), large = h("div"), more = h("div", { class: "more" }), links = h("div", { class: "card-links" }), background = h("div", { class: "asks-about" });
  const routing = h("p", { class: "card-routing", hidden: true });
  const warningLine = h("p", { class: "later-note", role: "status" }), options = h("div"), foot = h("div"), under = h("div", { class: "under-choices" });
  const fallback = h("p", { class: "soft card-fallback", hidden: true });
  const later = h("div", { class: "decision-later" }), copying = h("div", { class: "to-copy" });
  const finalNote = d.kind === "permission" && h("p", { class: "permission-note", role: "note", id: key + "-final" }, icon("hourglass", 16), h("span", null, "You can undo this for a few seconds. Then it is final"));
  const news = cardFate(id, { whole, stay, change: () => { changing = true; } });
  const choices = h("div", { class: "choices", role: "group", "aria-labelledby": titleId }, options, news.el, foot), mine = h("div", { class: "mine" }), pen = h("div");
  const group = d.kind === "question" ? questionGroup(id, { whole, asks: () => currentTerms(),
    send: (terms, how) => terms === d.terms && give(null, d, summary, how) }) : null;
  const top = !whole && cardTop(more, { question: () => d.question, full: inboxAt(id), answer: () => [copying, links, group?.el, choices],
    isOpen: () => detailsOpen, turn: (open) => { detailsOpen = open; update(); } });
  const el = h("article", { class: "decision" + (whole ? " whole" : ""), "data-id": id, "aria-labelledby": titleId },
    who, title, routing, why, whole ? [links, large, fallback, background, warningLine, fresh, more, copying] : [fallback, warningLine, fresh, top.el, large, background, copying, links],
    group && group.el, choices, finalNote, pen, later, mine, under);
  draftOf(d); // before the box looks for it
  const over = h("p", { class: "soft", role: "status" });
  const mayAnswer = (card = d) => { const { phase } = lifeOf(card); return phase === "open" || (changing && phase === "settled"); };
  /** The last dictated words may finish while another page is open. Never send them against a newer card. */
  const currentTerms = () => { const current = decisionOf(id); return current && mayAnswer(current) ? current.terms : null; };
  const desk = d.kind === "permission" ? null : writingDesk("answer:" + id, {
    label: () => (d.kind === "plan" ? "Say what to change" : d.options.length ? "Answer in your own words" : "Write to " + nameOf(d)),
    open: () => currentTerms() === d.terms, most: MAX_ANSWER, go: () => give(null), below: over, asks: currentTerms,
  });
  const talk = cardTalk(id, { current: () => decisionOf(id), speaks: ["question", "plan"].includes(d.kind), label: () => "Comment, not an answer", stay,
    more: () => talkTo(d) && goTo(talkTo(d), { class: "btn plain quiet" }, "Read all of it in the conversation") });
  const votes = votesOn(id);
  el.append(cardEnd(talk.el, votes));
  const unsent = () => { const draft = draftOf(d); return Boolean(draft.text.trim() || draft.files.length); };

  /** Does something that takes away the button it was done with. Whoever uses a keyboard stays with this decision. */
  function stay(go) {
    const here = el.contains(document.activeElement), slot = el.closest(".decision-slot"), height = slot?.getBoundingClientRect().height, tall = el.getBoundingClientRect().height;
    const result = go();
    if (slot && lifeOf(d).phase === "resting") slot.style.minHeight = height + "px";
    if (lifeOf(d).phase === "resting") el.style.minHeight = tall + "px"; // the arrows at its end stay under the thumb
    update();
    if (here && !el.contains(document.activeElement)) choices.querySelector("button, a")?.focus({ preventScroll: true });
    return result;
  }
  function give(option, shown = d, isSummary = summary, { partial = false } = {}) {
    if (currentTerms() !== shown.terms || (option && d.words && holdsBack(draftOf(d)))) return false;
    return stay(() => {
      const written = answer(shown, option, { summary: isSummary, partial });
      if (written) {
        changing = writing = false;
        document.dispatchEvent(new CustomEvent("card-answered", { detail: { id, option } }));
      }
      return written;
    });
  }
  function write() {
    writing = true;
    update();
    desk.text.focus();
  }

  const picture = (of = d) => (src, alt) => shot(of.pictures?.find((p) => p.src === src), alt);
  const prose = (text, cls = "") => text && h("div", { class: ("prose " + cls).trim() }, markdown(text, picture()));
  /** How much there is to read in the details, in a word or two. */
  function sizeOf(text) {
    const pictures = picturesIn(text).length;
    return pictures ? plural(pictures, "picture") : plural(text.split("\n").filter((line) => line.trim()).length, "line");
  }
  /** That the agent wrote the card anew, and what is new in it. */
  function updated(news, earlier, name) {
    const said = earlier && [earlier.option, earlier.text && apart(earlier.text).words].filter(Boolean).join(". "), quoted = said && (said.length > 80 ? said.slice(0, 80) + "…" : said);
    return [
      news && h("button", { type: "button", class: "before-toggle", "data-k": "before", "aria-expanded": String(beforeOpen), onclick: () => { beforeOpen = !beforeOpen; update(); } },
        icon("pen", 17), h("span", null, h("b", null, "Updated"), ` ${when(news.at)}${news.what.length ? ". New: " + news.what.join(" and ") : ""}`), h("small", null, "Before")),
      news && beforeOpen && h("div", { class: "before" }, news.before.question !== d.question && h("p", null, h("b", null, news.before.question)),
          news.what.includes("the topic") && h("p", null, `Topic: ${news.before.topic ?? "None"}`),
          news.what.includes("what happens without an answer") && h("p", null, news.before.fallback ? `Without an answer: ${news.before.fallback}` : "No consequence was given"),
          news.what.includes("the deadline") && h("p", null, news.before.deadline ? `${new Date(news.before.deadline.at).toISOString().slice(0, 16)}Z — ${news.before.deadline.consequence}` : "No deadline"),
          textsOf(pyramid({ kind: d.kind, ...news.before })).map((text) => h("div", { class: "prose" }, markdown(text, picture(news.before)))),
          pyramid({ kind: d.kind, ...news.before }).gallery?.map((p) => picture(news.before)(p.src, p.alt)),
          news.before.after && h("div", { class: "after" }, h("h3", null, "What was said after it"), h("div", { class: "prose" }, markdown(news.before.after, picture(news.before)))),
          news.before.options.length && h("ul", null, news.before.options.map((o) => h("li", null, o.label))),
          news.what.includes("the questions") && news.before.questions?.map(({ title, options }) => h("div", null, h("strong", null, title),
            options.length && h("ul", null, options.map((o) => h("li", null, o.label)))))),
      earlier && h("p", null, earlier.arrived ? `${name} got your answer to the version before${quoted ? `, “${quoted}”` : ""}.`
        : earlier.uncertain ? `${name} may already have got your answer to the version before${quoted ? `, “${quoted}”` : ""}. It won't be sent again.`
        : `Your answer${quoted ? ` “${quoted}”` : ""} was not sent, because this has changed since.`, " Answer again if it still holds."),
    ];
  }

  /** What has happened since it was asked. A hint, because only whoever asked knows whether that settles it. */
  function since(name) {
    // In a change of model alone, the new governor keeps the name.
    const same = d.former === name;
    if (d.former && d.kind === "plan") return `${same ? "This plan is from before the governor changed" : d.former + " wrote this plan and has left"}, so it cannot be approved any more. Ask ${name} to write it anew.`;
    if (d.former && !same) return `${d.former} asked this and has left. ${name} gets your answer.`;
    if (d.reportedAt && d.wroteAt) return `You and ${name} have both written since. It is still open.`;
    if (d.reportedAt) return `${name} has reported since, and did not mention it.`;
    return d.wroteAt ? `You have written to ${name} since. It is still open.` : null;
  }

  function update() {
    d = decisionOf(id) ?? d;
    if (recall(d)) talk.hush();
    const st = lifeOf(d), { phase } = st, name = nameOf(d), can = mayAnswer(), m = mineOf(d);
    // Where somebody else was first, what counts is theirs.
    const lateHere = st.by === "mine" && d.state === "answered", said = phase === "open" ? null : lateHere ? { ...saidOn(d), option: d.options.find((o) => o.id === d.answer?.option) ?? null } : saidOn(d);
    if (phase !== "settled" || d.fixed) changing = false;
    draftOf(d); // words of an answer that came back
    const command = d.kind === "permission" && d.options.some((o) => o.id === "allow");
    const review = command && !whole && (d.context.length > 110 || d.context.includes("\n"));
    const card = command ? { lead: review ? "" : d.context, details: review ? d.context : "" } : whole ? pyramid(d) : previewOf(d);
    const { lead, details } = card, after = d.after || "", earlier = can ? earlierOf(d) : null;
    summary = !whole && !detailsOpen && Boolean(details || after);
    const revision = can ? newsOf(d, seen) : null;
    const to = head && talkTo(d), asked = waited(Date.now() - d.askedAt);
    el.dataset.phase = can ? "open" : phase;
    live(who, [head, name, d.from, asked, to, head && agentOf(d.agentId)?.agent.status, townOf(d.townId)?.governor], () => {
      const time = h("time", { datetime: new Date(d.askedAt).toISOString(), title: "Asked " + when(d.askedAt) }, h("span", { class: "sr" }, "Has waited "), asked);
      if (!head) return h("p", { class: "soft" }, asked === "now" ? "Asked just now" : `Asked ${asked} ago`);
      const inside = [h("span", { class: "art" }, artOf(d, 40)), h("span", { class: "name" }, h("strong", null, name), officeLine(d))];
      return [to ? goTo(to, { class: "who", "data-k": "who", title: "Talk to " + name }, inside) : h("div", { class: "who" }, inside), time];
    });
    if (title.textContent !== d.question) title.replaceChildren(...linked(d.question)); // the rest of a very long one is in its context
    const reason = urgency?.reason || (d.state === "open" && d.kind === "permission" ? "Permission needed" : d.state === "open" && d.kind === "request" ? "Agent stopped" : "");
    const time = d.deadline && deadlineLabel(d.deadline, Date.now());
    const groupLabel = el.parentElement ? el.parentElement.dataset.groupLabel : urgency?.group?.label;
    const topic = (whole || groupLabel !== d.topic) && d.topic;
    routing.hidden = !reason && !time && !topic;
    live(routing, [reason, time, d.deadline?.consequence, topic], () => [
      topic && h("span", { class: "card-topic" }, topic),
      reason && h("strong", null, reason),
      time && h("span", { class: "cutoff" }, h("strong", null, time), ` — ${d.deadline.consequence}`),
    ]);
    live(fresh, [revision, earlier, name, beforeOpen], () => updated(revision, earlier, name));
    const before = revision && (whole ? pyramid : previewOf)({ kind: d.kind, ...revision.before });
    const marked = (build, old) => {
      const drawn = h("div", null, build());
      if (revision) markNew(drawn, h("div", null, old.map((text) => markdown(text, () => h("span")))));
      return [...drawn.childNodes];
    };
    live(why, [lead, command, card.excerpt, d.pictures, revision?.before], () => lead && (command ? codeBlock(lead)
      : !(whole && card.excerpt) && marked(() => prose(lead, "lead"), before ? textsOf(before) : [])));
    live(large, [!d.questions && card.gallery, card.gallery && d.pictures], () => card.gallery && !d.questions && gallery(id, card.gallery, d.pictures, [], d.kind === "question" ? { card: id, can: () => takesComments(d), asks: () => { const now = decisionOf(id); return now && takesComments(now) ? id : null; } } : null));
    large.firstChild?.refresh?.();
    fallback.hidden = !d.fallback;
    live(fallback, [d.fallback], () => d.fallback && [h("strong", null, "Without an answer:"), " ", d.fallback]);
    live(background, [d.background], () => d.background && (d.background.id ? goTo(reportsAt(d.background.id), { class: "background", "data-k": "background" }, icon("scroll", 18), h("span", null, "Background: ", d.background.title)) : h("p", { class: "soft" }, "Background: ", d.background.title)));
    live(warningLine, [!whole && Boolean(after)], () => !whole && after && [
      h("strong", null, "Changed since you last looked."), " Later words in Details.",
    ]);
    live(more, [details, after, d.pictures, detailsOpen, name, d.former, revision?.before], () => {
      holds = details || after ? sizeOf([details, after].filter(Boolean).join("\n\n")) : null;
      return (whole || detailsOpen) && [details && (command ? codeBlock(details) : marked(() => prose(details, "details"), before ? textsOf(before) : [])),
      after && h("section", { class: "after" }, h("h3", null, `After ${d.kind === "plan" ? "this plan" : "this"}, ${d.former ?? name} wrote`),
        marked(() => prose(after), [revision?.before.after ?? ""]))];
    });
    if (top) top.update(holds, Boolean(d.questions));
    const missing = d.context.includes(CARD_LINK);
    live(links, [card.links, missing], () => [card.links && linkLines(card.links), missing && h("p", { class: "soft", role: "note" }, "This card has a link. It is not kept on this device and needs a connection.")]);
    links.classList.toggle("past", !can && whole);

    const offers = ["question", "plan"].includes(d.kind) && [lead, details].filter(Boolean).join("\n\n");
    live(copying, [offers], () => {
      const found = offers && toCopy(offers);
      return found && copyLine(found);
    });

    // Everything stays where it is once it is answered, so that nothing moves under the thumb.
    const offered = d, isSummary = summary, draft = draftOf(d), speaks = d.words && isComing(draft);
    const free = can && !isLeft(d) && !speaks, heard = offered.talk?.findLast((t) => !t.mine)?.id;
    live(options, [d.options, d.pictures, d.terms, free, said?.option, review, isSummary, heard], () => d.options.map((o) => withPicture(free && review && o.id === "allow"
      ? goTo(inboxAt(id), { class: "choice", "data-k": "option:" + o.id, "data-terms": offered.terms }, icon("scroll", 22), h("span", null, "Review command to allow"))
      : h("button", {
        type: "button", class: "choice", "data-k": "option:" + o.id, "data-terms": offered.terms,
        "aria-pressed": said ? String(o.id === said.option?.id && o.label === said.option?.label) : null,
        "aria-disabled": free ? null : "true", onclick: () => free && give(o.id, offered, isSummary),
      }, h("i", { class: "ring" }, icon("check", 15)), h("span", null, optionLabel(o.label)), o.suggested && h("small", null, "Suggested")), o, d.pictures)));
    group?.update(d, draft, { can: free && Boolean(game.state.grouped), changesAnswer: changing,
      waitingToUndo: ["resting", "returning"].includes(phase), answer: m?.body.decisions?.[0]?.group ?? d.answer?.group });

    news.update({ d, st, name, said, review, can });
    const files = m?.files;
    const showAnswer = whole || phase !== "resting";
    live(mine, [showAnswer, said?.text, said?.files, files && uploads.signature(files)], () => showAnswer && (said?.text || said?.files?.length > 0)
      && [h("div", { class: "said user prose", "aria-label": "Your answer" }, said.text && markdown(said.text), fileList(said.files)), files && warning(files)]);
    mine.hidden = !mine.childElementCount;

    const words = can && d.words && !d.questions, kept = desk && !d.questions && isBegun(draft);
    const pencil = Boolean(kept || (words && (writing || recorded("answer:" + id, draftOf(d)).some((r) => !r.done || r.text))));
    const final = can && d.kind === "permission", nameless = can && d.kind === "request" && !d.words;
    if (finalNote) {
      finalNote.hidden = !final;
      if (final) choices.setAttribute("aria-describedby", finalNote.id);
      else choices.removeAttribute("aria-describedby");
    }
    live(foot, [words, pencil, nameless, d.kind, d.options.length > 0], () =>
      nameless ? talkTo(d) && (head || whole) && goTo(talkTo(d), { class: "choice own", "data-k": "talk" }, icon("speech", 22), h("span", null, "Open the conversation"))
      : words && !pencil && h("button", { type: "button", class: "choice own", "data-k": "own", onclick: write }, icon("pen", 22), h("span", null, d.kind === "plan" ? "Say what to change" : d.options.length ? "In your own words" : "Write an answer")));
    if (pencil !== (pen.childElementCount > 0)) pen.replaceChildren(...(pencil ? [desk.form] : []));
    if (pencil) desk.update();
    over.textContent = kept && !can ? "Not sent. It stays here until you delete it." : "";

    // A hint that has been answered keeps its place, or everything below would jump up.
    const spent = !whole && !changing && phase !== "open" && under.childElementCount > 0, hint = phase === "open" && since(name);
    under.classList.toggle("spent", spent);
    const along = can && !isLeft(d) && pencil && (speaks || unsent()) && d.options.length > 0;
    const how = along && (speaks
      ? isListening(draftOf(d)) ? "Stop first. Then a tap on a choice sends your words along." : "Writing the last words. Then a tap on a choice sends them along."
      : "A tap on a choice sends these words along.");
    if (!spent) live(under, [hint, changing, how, d.late], () => [
      how && h("p", { class: "soft" }, how),
      changing && cmd("keep", "Keep my answer", () => stay(() => { changing = writing = false; }), { cls: "plain quiet" }),
      hint && h("p", { class: "soft" }, hint),
      d.late.map((l) => h("p", { class: "soft" }, "At TinyCloud One you also wrote “", linked(l.text), `”, ${then(l.at)}. It came later and was not passed on.`)),
    ]);
    choices.hidden = !options.childElementCount && !news.el.childElementCount && !foot.childElementCount;
    const offerLater = offersLater(d), offerAside = st.can.includes("aside"), aside = () => stay(() => putAside(d));
    live(later, [offerLater, offerAside, d.terms], () => offerLater ? laterButton(d, { aside })
      : offerAside && h("button", { type: "button", class: "btn plain", "data-k": "aside", title: "Close it without telling anybody", onclick: aside }, "Put aside"));
    if (el.isConnected && !document.hidden) {
      const { top, bottom } = el.getBoundingClientRect(), bounds = el.closest(".body")?.getBoundingClientRect();
      const above = Math.max(bounds?.top ?? 0, 0), below = Math.min(bounds?.bottom ?? innerHeight, innerHeight);
      if (top < below && bottom > above) noteSeen(d, can && !summary && top >= above && bottom <= below);
    }

    talk.update(d, name, phase === "open");
    votes.update(d.terms, d.vote);
    if (phase !== "resting") el.style.minHeight = "";
  }
  update();
  return { el, update, get open() { return detailsOpen && holds !== null; } };
}
