// The big button: the next thing that needs the player, or the end of the turn. It goes on until everything is settled or put off.
// Also the stack of calls above it, and the news that arrives between two looks.
import { TURN_MS, travelling } from "/rules.js";
import {
  advisorOf,
  agentOf,
  choiceGestures,
  game,
  onRender,
  render,
  townOf,
  unitName,
  unitOf,
} from "./game.js";
import { h, live, plural } from "./dom.js";
import { icon } from "./icons.js";
import { CALL_ICON } from "./labels.js";
import { answer, away, select } from "./orders.js";
import { keep } from "./keep.js";
import { bringBack, restingReport } from "./dismissed.js";
import { restingNo } from "./refusals.js";
import { restingChoice } from "./held.js";
import { createRound } from "./round.js";
import { laterButton, offersLater } from "./later.js";
import { stage } from "./stage.js";
import { outbox, post } from "./link.js";
import {
  REST_MS,
  calls,
  decisionOf,
  isAsked,
  lifeOf,
  mineOf,
  refreshOrder,
  saidOn,
  takeBack,
  talks,
  waitingCount,
} from "./decisions.js";
import { tally } from "./tally.js";
import { choiceOf } from "./life.js";
import { parse } from "./route.js";
import { cmd, dare, isBusy, toast } from "./ui.js";

const root = document.getElementById("next");
const RING = 2 * Math.PI * 45;
const dial = document.createElementNS("http://www.w3.org/2000/svg", "svg");
dial.setAttribute("viewBox", "0 0 120 120");
dial.setAttribute("class", "dial");
dial.setAttribute("aria-hidden", "true");
for (const [name, r] of [["rim", 58], ["notches", 53], ["well", 48], ["clock", 45], ["face", 41]]) {
  const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  for (const [k, v] of Object.entries({ cx: 60, cy: 60, r, class: name })) ring.setAttribute(k, v);
  dial.append(ring);
}
const clock = dial.querySelector(".clock"), notches = dial.querySelector(".notches");
clock.style.strokeDasharray = RING;
const chips = h("ul", { class: "chips", "aria-label": "Also new" }), aside = h("div", { class: "aside-turn" });
const face = h("span", { class: "face-icon" }), label = h("span", { class: "label" }), sign = h("span", { class: "sign" });
const button = h("button", { type: "button", class: "turn", onclick: press }, dial, sign, face, label);
root.append(chips, aside, button);
// The same button as a bar, where the big one has no room: below a decision, a conversation, and on a phone below the panel.
const dock = h("section", { id: "dock", "aria-label": "Next", hidden: true });
document.body.append(dock);

const round = createRound(keep);
let at = null, going = false, mapNext = null; // at: what we last led to; mapNext: what the button actually shows
const CHECK_MS = 500;
let checked, finished;

/** Whether the bar offers to undo the answer to a card. */
const letsUndo = (d) => Boolean(d) && mineOf(d)?.path === "decision/answer" && lifeOf(d).can.includes("undo");
export const foldsIntoUndo = (d) => letsUndo(d) && outbox.safe(mineOf(d).id) && Date.now() >= mineOf(d).at + CHECK_MS;
/** What was answered last and can still be undone: { key, text, until, undo }, or null. So can a No to a request for access, see refusals.js, and a choice about held-back feedback, see held.js. */
function undoOf() {
  const m = outbox.all().findLast((m) => m.path === "decision/answer" && letsUndo(decisionOf(m.body.decisions[0].id))), no = restingNo(), held = restingChoice(), gone = restingReport();
  if (gone && !(Math.max(m?.at ?? 0, no?.at ?? 0, held?.at ?? 0) > gone.at)) return { ...gone, undo: () => dare("undo:" + gone.id, () => bringBack(gone.id)) };
  if (held && !(Math.max(m?.at ?? 0, no?.at ?? 0) > held.at)) return held;
  if (no && !(m?.at > no.at)) return { key: "no:" + no.id + no.at, text: no.text, until: no.until, undo: () => dare("undo:" + no.id, no.undo) };
  if (!m) return null;
  const d = decisionOf(m.body.decisions[0].id);
  return { key: m.id, text: choiceOf(m)?.label || (d.questions ? "Your answers" : saidOn(d)?.text) || "Your answer", until: m.until, undo: () => undo({ d, m }) };
}
function undo({ d, m }) {
  if (!letsUndo(d) || mineOf(d).id !== m.id) return;
  const { page, item } = parse(location.hash);
  takeBack(d);
  checked = finished = null;
  if (page === "decisions" && !item) document.dispatchEvent(new CustomEvent("card-undone", { detail: { id: d.id } })); // it goes back to its place there
  else if (at) lead({ id: "decide:" + d.id, decision: d.id, type: "decide" });
  else away.decide(d.id);
  render();
}

document.addEventListener("card-answered", ({ detail: { id } }) => {
  const d = decisionOf(id), here = { id: "decide:" + id, decision: id, type: "decide" };
  if (!d || !game.away) return;
  const follows = at === here.id && away.isAt(here), step = { id };
  checked = step;
  setTimeout(function advance() {
    if (checked !== step) return;
    if (choiceGestures.held()) return void setTimeout(advance, 50);
    checked = null;
    if (follows && at === here.id && away.isAt(here)) {
      refreshOrder();
      const { next, rest } = plan();
      const other = [next, ...rest].find((item) => item?.decision && item.decision !== id);
      if (other) { choiceGestures.pauseAnswers(other.decision); lead(other); }
      else if (next?.decision !== id) finished = here;
    }
    render();
  }, CHECK_MS);
  render();
});
/**
 * What waits, with the conversations that have something new before the errands on the map. Those follow only where the player reads anyway.
 * count: the number, see waitingCount. more: whether anything else calls. later: whether something was put off.
 */
function plan() {
  const waiting = calls(), isErrand = (a) => a.type === "unit", { next, rest, later } = round.plan([...waiting.filter((a) => !isErrand(a)), ...talks(waiting), ...waiting.filter(isErrand)], game.state.turn, game.state.timedLater), counts = (a) => a && a.type !== "talk";
  const own = [next, ...rest].filter(counts), all = game.away ? [next, ...rest].filter(Boolean) : own;
  const count = waitingCount(), off = Math.min(later, waiting.length - own.length) > 0;
  return { next: all[0] ?? null, rest: all.slice(1), later: off, count, more: waiting.length > count };
}
/** Where the big button leads now, for a page that is done: { label, symbol, go }, or null when nothing is left. */
export function ahead() {
  const { next } = plan();
  return next && { label: next.decision ? "Next card" : labelOf(next), symbol: next.decision ? "forward" : iconOf(next), go: onward };
}
const who = (a) => advisorOf(a.advisorId) ? advisorOf(a.advisorId).name : a.chancellor || agentOf(a.agentId)?.chancellor ? game.state.chancellor?.governor.name ?? "the chancellor" : agentOf(a.agentId)?.governs ? agentOf(a.agentId).agent.name : agentOf(a.agentId)?.unit ? "the scout" : "a worker";
const iconOf = (a) => (a.type === "talk" ? "speech" : a.modelOffer ? "gauge" : a.messageId || a.notice ? "scroll" : a.type === "unit" ? unitOf(a.unitId)?.type || "settler" : a.findId || a.prepared ? "flag" : CALL_ICON[a.type]);
const labelOf = (a) => a.modelOffer || a.former || a.prepared || a.notice === "office" || (a.type === "error" && a.findId) ? a.title : ({
  decide: { permission: "Allow or deny", plan: "Read a plan" }[a.kind] ?? (a.stuck ? "Comment stuck" : a.replied ? who(a) + " replied" : "Answer " + who(a)),
  talk: "Read " + who(a),
  permission: "Permission requested",
  maybe: who(a) + " may ask",
  error: a.notice ? "Messages set aside" : a.messageId ? "Message stuck" : a.advisorId || a.chancellor ? "Look at " + who(a) : unitOf(a.unitId) ? unitName(unitOf(a.unitId)) + " in trouble" : agentOf(a.agentId)?.governs === false ? "Worker in trouble" : "Governor in trouble",
  report: a.findId ? "New area found" : a.unitId ? "Hear the scout" : "Read " + who(a),
  unit: (unitOf(a.unitId) ? unitName(unitOf(a.unitId)) : "Unit") + " needs orders",
})[a.type];

/** Leads to something that waits. */
function lead(item) {
  finished = null;
  at = item.id;
  going = true;
  answer(item, () => { going = false; render(); });
}
/** Leads to the next thing, or back to the map when there is none for now. */
function onward() {
  refreshOrder();
  const { next } = plan();
  if (next) return lead(next);
  at = null;
  away.map(() => select(null));
}
function putOff(item, cls, go) {
  if (!item) return null;
  if (game.state.timedLater) {
    if (item.decision) return laterButton(decisionOf(item.decision), { cls, after: go });
    if (item.approval) return null;
  }
  return cmd("later", "Later", () => { round.putOff(item.id, game.state.turn); go(); }, { cls, title: "Put this off until the next turn" });
}
const laterKey = (item) => item?.decision && game.state.timedLater ? offersLater(decisionOf(item.decision)) : null;
export async function endTurn() {
  if (!game.state || isBusy("turn")) return;
  at = null;
  away.map(() => select(null));
  notches.style.transform = `rotate(${(game.state.turn + 1) * 30}deg)`;
  button.classList.remove("passing");
  button.offsetWidth;
  button.classList.add("passing");
  await dare("turn", () => post("turn"));
}
export function press() {
  if (!game.state || isBusy("turn")) return;
  if (!game.away) {
    const { next } = plan();
    if (next?.id !== mapNext?.id) return render();
    return next ? lead(next) : endTurn();
  }
  refreshOrder();
  const { next } = plan();
  return next ? lead(next) : endTurn();
}

/** What was answered a moment ago, and the button that takes it back. The line on it shows how long it is there. */
function takeBackBar(it) {
  const left = it.until - Date.now(), button = cmd("undo:" + it.key, "Undo", it.undo, { symbol: "undo", cls: "main undo", title: `Undo: ${it.text}` });
  button.append(h("i", { class: "rest", vars: { left: left + "ms", from: left / REST_MS } }));
  return [h("span", { class: "dock-said", role: "status" }, icon("check", 18), h("span", null, it.text)), button];
}
const endButton = () => cmd("end-turn", "End turn", endTurn, { cls: "plain", title: "End the turn now. What waits stays (Shift+Enter)" });
onRender(() => {
  if (!game.away) refreshOrder();
  const { units } = game.state, { next: item, rest, later: put, count, more } = plan(), moving = units.some(travelling);
  if (!game.away) mapNext = item;
  const text = item ? labelOf(item) : "Next Turn", symbol = item ? iconOf(item) : "arrow";
  live(face, [symbol], () => icon(symbol, stage.phone.matches ? 36 : 44));
  live(label, [text, !item && put], () => [text, !item && put && h("small", null, "Something waits")]);
  live(sign, [more], () => tally(0, more && "Something new")); // the number stands beside "Governors", and this button says who is next
  button.classList.toggle("calls", ["decide", "permission", "error"].includes(item?.type));
  button.classList.toggle("news", ["maybe", "report", "unit"].includes(item?.type));
  button.title = item ? item.title + " (Enter)" : moving ? "End the turn now (Enter)" : "End the turn (Enter)";
  button.setAttribute("aria-label", text);
  clock.style.visibility = moving ? "" : "hidden";
  live(aside, [item?.id, laterKey(item), game.state.timedLater], () => item && [endButton(), putOff(item, "plain", () => { if (at === item.id) select(null); at = null; render(); })]);
  const few = stage.phone.matches ? 3 : 5, others = rest.filter((a) => !isAsked(a)).slice(0, few);
  live(chips, [others], () => [
    others.reverse().map((a) => h("li", null, h("button", { type: "button", "data-k": a.id, title: a.detail, "aria-label": a.title + ". " + a.detail, onclick: () => lead(a) },
      h("span", null, a.title), h("span", { class: "mark " + a.type }, icon(iconOf(a), 17))))),
  ]);

  // The bar. It goes when the player has gone back to the map alone.
  if (!going && !game.away && !game.sel) at = null;
  const here = at && [...calls(), ...talks()].find((a) => a.id === at && away.isAt(a));
  const place = game.away && parse(location.hash), held = place.page === "held", cards = held || ["decisions", "reports"].includes(place.page) || (place.page === "history" && place.item);
  const undone = ((cards || here) && undoOf()) || null, final = finished && !here && away.isAt(finished);
  const list = stage.phone.matches && place && !place.id && !place.page; // it has a bar of its own, which leads there too
  const shown = !game.aim && !list && Boolean((at && !held && (game.away || (stage.phone.matches && game.sel))) || (game.away && undone));
  dock.hidden = !shown;
  document.body.classList.toggle("docked", shown);
  if (!shown) return;
  const isOne = Boolean(here) && isAsked(here), left = count - isOne, after = item && item.id !== here?.id ? item : rest[0];
  const dockParts = undone ? [undone.key, undone.text, undone.until] : [here?.id, item?.id, after?.id, after && labelOf(after), left, put, checked?.id, final, laterKey(here), game.state.timedLater];
  live(dock, dockParts, () => undone ? takeBackBar(undone) : [
    final ? h("strong", { role: "status" }, "That was everything") : endButton(),
    checked ? h("span", { class: "soft dock-final", role: "status" }, "Answer saved")
      : final ? (after && !after.decision && cmd("dock", labelOf(after), onward, { symbol: iconOf(after), cls: "end dock-final" }))
      : [h("span", { class: "soft", role: "status" }, left ? null : here && !after ? "The last one" : after ? "Something new" : "All settled"),
        here ? putOff(here, "end", onward)
          : item ? cmd("dock", item.decision ? "Next card" : labelOf(item), onward, { symbol: item.decision ? "forward" : iconOf(item), cls: "main" }) : cmd("dock", "Next Turn", endTurn, { symbol: "arrow", cls: "main" })],
  ]);
});
// While the player writes on a phone, the keyboard needs the room of the bar. It comes back a moment after, or it would
// push the button away on which a thumb is just coming down. No event tells when the box itself goes, so this looks.
let wrote = 0;
function room() {
  if (document.activeElement?.matches("textarea, input:not([type=radio], [type=checkbox], [type=file])")) wrote = Date.now();
  document.body.classList.toggle("typing", Date.now() - wrote < 500);
}
addEventListener("focusin", room);

function tick() {
  room();
  if (game.state && clock.style.visibility !== "hidden") {
    const left = Math.max(0, 1 - (Date.now() - game.state.turnAt) / TURN_MS);
    clock.style.strokeDashoffset = RING * (1 - left);
  }
}
setInterval(tick, 200);

// News: compares each state with the one before. Nothing is news the first time.
let before = null;
onRender(() => {
  const { state } = game;
  if (before === state) return;
  const old = before;
  before = state;
  if (!old) return;
  for (const t of state.towns) if (t.foundingNotice && !old.towns.some((o) => o.id === t.id))
    toast(t.foundingNotice, { symbol: "town" });
  if (game.away) return; // the list of governors tells it better
  const stood = new Map(old.towns.flatMap((t) => t.improvements).map((i) => [i.id, i.status]));
  const news = [];
  for (const t of state.towns) {
    if (!old.towns.some((o) => o.id === t.id)) founded(t);
    for (const i of t.improvements)
      if (i.status !== stood.get(i.id) && (i.status === "done" || i.status === "failed"))
        news.push({ text: i.status === "done" ? `${t.name} finished ${i.title}` : `${t.name} gave up on ${i.title}`, symbol: i.status === "done" ? "hammer" : "flame", go: () => select({ type: "tile", q: i.q, r: i.r }, { fly: true }) });
  }
  const told = old.trades && state.trades && new Set(old.trades.map((t) => t.id)), called = new Set(old.attention.map((a) => a.id));
  for (const t of told ? state.trades : []) {
    const from = townOf(t.from), to = townOf(t.to);
    if (!told.has(t.id) && from && to) news.push({ text: `A trader set out from ${from.name} to ${to.name}`, symbol: "trader", go: () => select({ type: "trades" }) });
  }
  for (const a of state.attention)
    if (!called.has(a.id) && a.type === "report" && !a.advisorId && !news.some((n) => n.text.startsWith(townOf(a.townId)?.name + " finished")))
      news.push({ text: a.title, symbol: iconOf(a), go: () => lead(a) });
  if (news.length > 3) toast(plural(news.length, "piece") + " of news from your towns", { symbol: "scroll" });
  else for (const n of news) toast(n.text, n);
});
function founded(town) {
  const banner = h("div", { class: "founding", role: "status" }, h("div", null, h("h2", null, town.name), h("p", null, "is founded")));
  document.body.append(banner);
  setTimeout(() => banner.remove(), 3300);
}
