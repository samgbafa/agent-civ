// Notes on how the page is used: which screen, for how long, what did not work. No word of the player's is in them, see
// usage-list.js. They are collected here and go out together now and then, without waiting for an answer. What gets lost is lost.
// Nearly all of it is seen from outside, by what is tapped and what is on the screen. The rest of the page only calls what is
// exported here, and nothing that goes wrong in here may reach it.
import { ASKS, BOXES, CONTROLS, SCREENS } from "../usage-list.js";

const EVERY_MS = 30_000, MOST = 40; // notes at once: less than 4 KB, so that an answer that leaves with the page still fits beside them
const IDLE_MS = 120_000; // who has touched nothing for so long is not looking any more
const AWAY_MS = 60_000; // coming back after this counts as opening the app
const SEEN_MS = 1000; // a card in view for less was only scrolled past
const SLOW_MS = 1000;
const TAP_MS = 600, TAP_PX = 10, CLICK_MS = 500, QUICK_MS = 700, WAY_MS = 1500;

/** The name of a place, see SCREENS. place: as in route.js. sel: what is selected on the map */
export function screenOf({ view, id, page, item }, sel) {
  if (view === "map") return sel ? "map-" + sel.type : "map";
  if (page === "decisions") return item ? "decision" : page;
  if (page === "reports") return item ? "report" : page;
  if (page === "history") return item ? "past" : page;
  if (page === "research") return item ? "finding" : page;
  return page ?? (id ? "talk" : "list");
}
/** What an address asks for, or null when that is not on the list. */
export function askOf(url) {
  const [, name] = /^(?:https?:\/\/[^/]+)?\/(?:api|auth)\/([a-z]+)/.exec(url) ?? [];
  return ASKS.includes(name) ? name : null;
}

const PRESSABLE = "button, a[href], summary, label, [role=button]", USABLE = PRESSABLE + ", input, textarea, select, canvas, img, #map, #labels";
/** Where a control stands, for those whose own name (data-k) says nothing or is somebody's ID. */
const PLACES = [
  ["button.back", "back"], [".switch", "switch"], [".to-map", "switch"], [".items", "entry"], [".pinned", "pinned"], [".found", "hit"], [".advisors", "advisor"], [".rows", "governor"], [".turn", "turn"], [".chips", "chip"], ["#toasts", "toast"], ["#labels", "label"],
  [".chart", "chart"], [".strip", "town"], [".access-account", "devices"], [".history-link", "history"], [".mic", "microphone"], [".clip", "clip"], [".shot, .viewer", "picture"], [".jump", "jump"],
  [".version", "version"], [".renew", "reload"], [".who", "who"], ["a.web", "link"], [".copy", "copy"], ["a[href^='/terminal']", "terminals"], ["input, textarea, select", "field"], ["#map", "map"], ["summary", "unfold"],
  ["dialog", "dialog"], ["a[data-go]", "go"], ["#dock", "dock"],
];
export function controlOf(el) {
  const name = el.closest("[data-k]")?.dataset.k.split(":")[0];
  return CONTROLS.includes(name) ? name : PLACES.find(([where]) => el.closest(where))?.[1] ?? "other";
}
/** Buttons that are meant to be tapped again and again. */
const REPEATS = ["closer", "wider", "map", "chart", "field", "jump", "before", "after", "town", "label", "picture", "terminals"];
const DIALOGS = [["#found", "found"], ["#abandon", "abandon"], [".access-panel", "devices"], [".vote-sheet", "why"], [".model-sheet", "model"], [".later-sheet", "later"], [".viewer", "picture"]];

const ticks = () => performance.now();
const since = (at) => Math.max(0, Math.round(ticks() - at));
/** Nothing in here may ever stop what the player is doing. */
const quietly = (fn) => (...all) => { try { return fn(...all); } catch { /* that note is lost */ } };

const visit = globalThis.crypto?.getRandomValues(new Uint32Array(1))[0] ?? 0;
let page = null; // what watch was given. Until then, and in the demo, nothing is noted
let queue = [], timer = null, here = null; // here: the screen
let opening = 0, first = 0; // when the app was opened, until something new was there and until the first tap. null: over
let asked = 0; // answers that were timed

export const note = quietly((what, fields = {}) => {
  if (!page || page.allowed() === false) return void (queue = []);
  // Of what was held back, only that the page was opened, and which button.
  if (what !== "held" && (here === "held" || fields.screen === "held") && !(what === "screen" && here === fields.screen)) return;
  if (queue.length >= MOST) flush();
  if (queue.length >= MOST) return;
  queue.push([what, ticks(), fields]);
  if (!document.hidden) timer ??= setTimeout(flush, EVERY_MS); // a hidden page has no timer, and wakes nobody
});
const flush = quietly(() => {
  clearTimeout(timer);
  timer = null;
  if (!page.allowed() || !queue.length) return; // before the first state nobody knows whether they are wanted
  const notes = queue.map(([what, at, fields]) => [what, since(at), fields]);
  if (asked) notes.push(["asked", 0, { n: asked }]);
  [queue, asked] = [[], 0];
  navigator.sendBeacon("/api/usage", new Blob([JSON.stringify({ v: visit, notes })], { type: "application/json" }));
});

// ---- Time that the player is there: the page is in sight, and something was touched not long ago
let spent = 0, touched = 0, awake = true;
const present = () => spent + (awake ? Math.min(ticks() - touched, IDLE_MS) : 0);
function touch() {
  spent = present();
  touched = ticks();
}

// ---- Opening
const open = (how) => {
  if (opening === null) return;
  note("open", { device: page.device, app: navigator.standalone === true || matchMedia("(display-mode: standalone)").matches ? "home" : "browser", how, screen: here, ms: since(opening) });
  opening = null;
};
let settled = false;
/** The page shows something that can be used. Only now this module begins to observe, so that nobody waits for that. */
export const usable = quietly(() => {
  if (!page || settled) return;
  settled = true;
  requestAnimationFrame(quietly(() => {
    look();
    if (opening === 0) open("new");
    if (globalThis.PerformanceObserver) new PerformanceObserver(quietly((list) => list.getEntries().forEach(timed))).observe({ type: "resource", buffered: true });
    if (globalThis.IntersectionObserver) eye = new IntersectionObserver(judge, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    watchCards();
  }));
});

// ---- Screens
let entered = 0, last = { on: "start", at: 0 }; // last: what was tapped or pressed
function look() {
  const dialog = document.querySelector("dialog[open]"), now = (dialog && DIALOGS.find(([which]) => dialog.matches(which))?.[1]) ?? page.screen();
  if (now === here || !Object.hasOwn(SCREENS, now)) return;
  const way = here === null ? "start" : ticks() - last.at < WAY_MS ? last.on : "self";
  leave();
  here = now;
  entered = present();
  note("screen", now === "held" ? { screen: now } : { screen: now, way });
}
/** The end of a stay, by going elsewhere or by putting the page away. */
function leave() {
  if (here === null) return;
  const ms = Math.round(present() - entered);
  entered = present();
  if (ms > 0) note("stay", { screen: here, ms });
  for (const [field, { box, at }] of begun) if (field.value.trim()) note("wrote", { box, screen: here, how: "left", ms: since(at) });
  begun.clear();
}

// ---- Boxes that the player writes in. Whether something stands in one counts, and never what
const begun = new Map(); // element -> { box, at }
function boxOf(field) {
  const draft = field.dataset.draft ?? field.dataset.groupDraft, name = draft ? draft.split(":")[0] : field.closest("#found") ? "found" : field.closest(".renaming") ? "rename" : null;
  return BOXES.includes(name) ? name : null;
}
function sent(test) {
  for (const [field, { box, at }] of begun) if (test(field, box)) {
    begun.delete(field);
    note("wrote", { box, screen: here, how: "sent", ms: since(at) });
  }
}

// ---- Cards
const cards = new Map(); // ID -> { since, first, details }. since: in view from then on, or null. All in the time of present()
const cardOf = (id) => cards.get(id) ?? cards.set(id, { since: null, first: null, details: 0 }).get(id);
const known = (id) => ({ kind: page.kind(id), ...(!id.startsWith("approval:") && { card: id }) });
function outOfSight(id) {
  const c = cardOf(id), ms = c.since === null ? 0 : Math.round(present() - c.since);
  if (ms >= SEEN_MS) {
    c.first ??= c.since;
    note("card", { ...known(id), ms });
  }
  c.since = null;
}
let eye = null;
function watchCards() {
  if (eye) for (const el of document.querySelectorAll("article.decision[data-id]")) if (!watched.has(el)) watched.add(el), eye.observe(el);
}
const watched = new WeakSet(), inSight = new Set(); // cards that are in view, also while the page is hidden
const judge = quietly((entries) => {
  for (const { target, isIntersecting, intersectionRatio, intersectionRect, rootBounds } of entries) {
    const { id } = target.dataset, is = isIntersecting && (intersectionRatio >= 0.5 || intersectionRect.height >= (rootBounds?.height ?? innerHeight) / 2);
    if (is === inSight.has(id)) continue;
    if (!is) inSight.delete(id), outOfSight(id);
    else {
      inSight.add(id);
      Object.assign(cardOf(id), { since: awake ? present() : null }, target.matches(".whole") && { details: 1 });
    }
  }
});
/** The player has decided about a card. how: see "chose" in usage-list.js */
export const chose = quietly((id, how) => {
  if (!page) return;
  const c = cardOf(id), from = c.first ?? c.since;
  note("chose", { ...known(id), how, details: c.details, ...(from !== null && { ms: Math.round(present() - from) }) });
  if (["words", "both", "questions"].includes(how)) sent((field, box) => box === "answer");
});

// ---- Taps
let down = null, tapped = null, run = { n: 0 }, wantsClick = null; // run: taps on the same spot, one right after the other
function endRun() {
  if (run.n > 2 && !REPEATS.includes(run.on)) note("again", { screen: run.screen, on: run.on, n: run.n });
  run = { n: 0 };
}
function onDown(e) {
  touch();
  if (!e.isPrimary || e.button) return void (down = null);
  down = { x: e.clientX, y: e.clientY, at: ticks(), writes: document.activeElement?.matches("input, textarea") };
}
function onUp(e) {
  const from = down;
  down = null;
  if (!from || !e.isPrimary || ticks() - from.at > TAP_MS || Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_PX) return;
  const el = e.target.closest?.(USABLE);
  if (!el) {
    // Nothing is there to tap. To leave a text box or mark a word is no mistake, and beside a dialog neither.
    if (!from.writes && !e.target.matches?.("dialog, html") && getSelection().isCollapsed) note("tap", { screen: here, on: "other", how: "nothing" });
    return;
  }
  const on = controlOf(el);
  if (run.on === on && ticks() - run.at < QUICK_MS && Math.hypot(e.clientX - run.x, e.clientY - run.y) < 30) run.n++;
  else endRun(), run = { on, n: 1, screen: here };
  Object.assign(run, { at: ticks(), x: e.clientX, y: e.clientY });
  if (el.matches(":disabled, [aria-disabled=true]")) return note("tap", { screen: here, on, how: "off" });
  if (!el.matches("button, a[href], summary")) return;
  clearTimeout(wantsClick);
  const screen = here;
  wantsClick = setTimeout(() => note("tap", { screen, on, how: "lost" }), CLICK_MS);
}
function onClick(e) {
  if (!e.isTrusted) return;
  clearTimeout(wantsClick);
  const el = e.target.closest?.(USABLE);
  if (!el || el.matches(":disabled, [aria-disabled=true]")) return;
  const on = controlOf(el), id = el.closest("article.decision[data-id]")?.dataset.id, name = el.closest("[data-k]")?.dataset.k ?? "";
  last = { on: here === "held" ? "other" : on, at: ticks() };
  if (first !== null) {
    note("first", { screen: here, on, ms: since(first) });
    first = null;
  }
  if (here === "held" && on === "option") note("held", { how: name.split(":")[1] });
  else if (id) {
    if ((on === "details" || on === "more") && el.getAttribute("aria-expanded") === "false") {
      cardOf(id).details = 1;
      note("details", known(id));
    }
    if (name === "doorway:" + id.slice(id.indexOf(":") + 1) || on === "approval") chose(id, on === "approval" ? "no" : "allow"); // the other doorway only lets the map add secrets
    if (on === "done") chose(id, "done");
  }
  setTimeout(quietly(look), 300); // a dialog opens without the page being drawn anew
}

// ---- The server
/** What the server said no to, by its number. An address that is not on the list is not noted. */
export const refused = quietly((url, code) => { const at = askOf(url); if (at) note("error", { at, code }); });
let line = null, hiddenUntil = 0; // line: { how, at } while it is down
function endLine() {
  if (line) note("line", { how: line.how, ms: since(line.at) });
  line = null;
}
/** How the line to the server is, said with each answer. */
export const lineIs = quietly((how) => {
  if (!page) return;
  if (opening !== null && opening > 0 && ["up", "away", "full"].includes(how)) open("back");
  if (line?.how === how || (how === "up" && !line)) return;
  endLine();
  if (how !== "up") line = { how, at: ticks() };
});
function timed({ initiatorType, name, startTime, duration }) {
  const at = initiatorType === "fetch" && startTime >= hiddenUntil ? askOf(name) : null;
  if (!at || ["news", "upload", "voice", "transcribe", "terminals"].includes(at)) return; // they take their time, and have notes of their own
  asked++;
  if (duration >= SLOW_MS) note("slow", { at, ms: Math.round(duration) });
}

// ---- Speaking
/** @param box the name of its draft. Of one about something that was held back, nothing is noted */
export const speech = quietly((box, how, ms = 0) => {
  const [name] = box.split(":");
  if (name !== "held") note("speech", { ...(BOXES.includes(name) && { box: name }), how, ms: Math.round(ms) });
});

/**
 * Begins to take notes.
 * @param {{screen:()=>string, allowed:()=>boolean|undefined, device?:string, kind?:(id:string)=>string|undefined, onRender?:(fn:()=>void)=>void, taps?:boolean}} options
 * screen: see SCREENS. allowed: whether the server wants notes, undefined while it has not said. kind: of a card. taps: false for
 * a page of which only the time spent there is noted
 */
export const watch = quietly(({ taps = true, onRender = () => {}, ...given }) => {
  page = { kind: () => undefined, ...given };
  awake = !document.hidden;
  touched = ticks();
  if (document.hidden) opening = first = null; // nobody waits for a page that opens out of sight
  look();
  onRender(quietly(() => {
    if (document.hidden) return;
    look();
    watchCards();
  }));
  function sleep() {
    if (!awake) return;
    endRun();
    leave();
    for (const id of inSight) outOfSight(id);
    endLine();
    spent = present();
    awake = false;
    opening = first = null;
    hiddenUntil = Infinity;
    page.left = Date.now(); // the other clock can stand still while a phone sleeps
    flush();
  }
  function wake() {
    if (awake || document.hidden) return;
    awake = true;
    touched = hiddenUntil = ticks();
    entered = present();
    for (const id of inSight) cardOf(id).since = present();
    if (Date.now() - page.left >= AWAY_MS) opening = first = touched;
  }
  document.addEventListener("visibilitychange", quietly(() => (document.hidden ? sleep() : wake())));
  addEventListener("pagehide", quietly(sleep));
  addEventListener("pageshow", quietly(wake));
  const hear = (type, fn) => addEventListener(type, quietly(fn), { capture: true, passive: true });
  hear("pointerdown", taps ? onDown : touch);
  hear("scroll", touch);
  hear("keydown", (e) => { touch(); if (["Enter", "Escape", "Home", "[", "]"].includes(e.key)) last = { on: "key", at: ticks() }; });
  if (!taps) return;
  hear("pointerup", onUp);
  hear("pointercancel", () => { down = null; });
  hear("click", onClick);
  hear("popstate", () => { if (ticks() - last.at > WAY_MS) last = { on: "browser", at: ticks() }; });
  hear("input", (e) => {
    if (!e.isTrusted || begun.has(e.target)) return;
    const box = boxOf(e.target);
    if (box) begun.set(e.target, { box, at: ticks() });
  });
  hear("submit", (e) => sent((field) => e.target.contains(field)));
  hear("error", (e) => { if (e.message && !e.message.startsWith("ResizeObserver")) note("fault", { screen: here }); }); // without a message, a picture did not load
  hear("unhandledrejection", () => note("fault", { screen: here }));
  document.addEventListener("choice-moved", quietly(() => note("tap", { screen: here, on: "option", how: "moved" })));
});
