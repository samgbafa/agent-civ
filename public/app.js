// Agent Civ: wires the map views, the interface and the keyboard together.
import {
  DIRS,
  HEIGHT,
  TOP,
  WIDTH,
  center,
  hexAt,
  key,
  nearX,
  wrapQ,
} from "/world.js";
import { movers } from "/motion.js";
import { onLook } from "/look.js";
import { h, live, plural } from "./hud/dom.js";
import { crest, icon, titleOf } from "./hud/icons.js";
import { paintCouncilLine, switcher } from "./hud/governors.js";
import { computeSign } from "./hud/compute.js";
import {
  aiming,
  claims,
  consider,
  demo,
  game,
  onRender,
  render,
  unitOf,
} from "./hud/game.js";
import { connect, isAway, post } from "./hud/link.js";
import { near } from "./hud/said.js";
import { canKeep, ticket } from "/copy.js";
import {
  flyTo,
  homeSpan,
  fly,
  pan,
  rest,
  show,
  stage,
  start,
} from "./hud/stage.js";
import { hint, onLabel, place } from "./hud/labels.js";
import {
  aimAt,
  back,
  chooseLabel,
  command,
  neighbour,
  pick,
  placeOf,
  select,
} from "./hud/orders.js";
import { cmd, dare, toast } from "./hud/ui.js";
import { askToFound } from "./hud/dialogs.js";
import { undelivered } from "./hud/messages.js";
import { taped } from "./hud/tapes.js";
import { arrive } from "./hud/carry.js";
import { mapMenu } from "./hud/start.js";
import { putAway, takeUp } from "./hud/spot.js";
import { callOf, decisionOf, reportOf } from "./hud/decisions.js";
import { tally } from "./hud/tally.js";
import { parse } from "./hud/route.js";
import { endTurn, press } from "./hud/turn.js";
import { KIND } from "./hud/device.js";
import { screenOf, usable, watch } from "./hud/usage.js";
import { researchSign } from "./hud/research-tree.js";
import { foldTowns } from "./hud/towns-fold.js";
import "./hud/install.js";
import "./hud/panel.js";
import "./hud/devices.js";

const $ = (id) => document.getElementById(id);
const map = $("map"), bar = $("bar"), corner = $("corner"), prompt = $("prompt"), notices = $("notices"), nextTurn = $("next");

// Top bar
let shown = null; // the town marked in the strip
const stats = h("div", { class: "stats" }), towns = h("nav", { class: "strip", id: "towns", "aria-label": "Towns" }), line = h("span", { class: "link wait", role: "status" }, h("span", null, "Connecting"));
const mapLine = document.getElementById("map-line");
const townsToggle = h("button", { type: "button", class: "towns-toggle", "data-k": "town", "aria-controls": "towns", "aria-expanded": "false", title: "Towns", hidden: true }); // on a phone only
const rows = h("ul"), entries = new Map(); // a town keeps its entry, so that nothing goes away under a finger
function entryOf({ id }) {
  if (!entries.has(id)) entries.set(id, h("li", null, h("button", { type: "button", "data-k": id, onclick: () => select({ type: "town", id }, { fly: true }) })));
  return entries.get(id);
}
bar.append(h("div", { class: "brand" }, icon("town", 24), h("span", null, "Agent Civ")), switcher(), stats, townsToggle, towns,
  ...(demo !== null ? [h("span", { class: "demo" }, "Demo world")] : []), line, mapMenu.el);
const townsFold = foldTowns(townsToggle, towns, () => {
  const c = stage.view?.getCamera();
  if (shown || !c) return entries.get(shown);
  let nearest, distance = Infinity;
  for (const t of game.towns) {
    const p = center(t.q, t.r), d = (nearX(p.x, c.x) - c.x) ** 2 + (p.y - c.y) ** 2;
    if (d < distance) [nearest, distance] = [t.id, d];
  }
  return entries.get(nearest);
}, stage.phone, { notices });

// In short landscape the right-hand shortcuts can rise into the Towns row.
const shortLandscape = matchMedia("(orientation: landscape) and (max-height: 599px)");
function fitTownsRail() {
  let inset = 0;
  if (stage.phone.matches && shortLandscape.matches && getComputedStyle(nextTurn).visibility === "visible") {
    const row = towns.getBoundingClientRect();
    // The chip button slides in; its list item already occupies the final spot.
    for (const control of nextTurn.querySelectorAll(".chips > li, .aside-turn button, .turn")) {
      const r = control.getBoundingClientRect();
      if (r.top < row.bottom && r.bottom > row.top) inset = Math.max(inset, Math.ceil(innerWidth - r.left + 8));
    }
  }
  const was = towns.style.getPropertyValue("--towns-rail");
  if (inset && was !== `${inset}px`) towns.style.setProperty("--towns-rail", `${inset}px`);
  else if (!inset && was) towns.style.removeProperty("--towns-rail");
}

// Keep the phone notice lane clear of visible lower controls, insetting past side controls on short screens and capping height otherwise.
let noticesFrame = 0;
function fitNotices() {
  noticesFrame = 0;
  notices.style.removeProperty("--notice-left");
  notices.style.removeProperty("--notice-right");
  const cs = getComputedStyle(notices);
  if (!stage.phone.matches || document.body.classList.contains("council") || cs.position !== "fixed") {
    notices.style.removeProperty("--notice-bottom");
    notices.classList.remove("scrolls");
    return;
  }
  const rect = notices.getBoundingClientRect(), vw = innerWidth, vh = innerHeight;
  const outerLeft = parseFloat(cs.left) || 0, outerRight = parseFloat(cs.right) || 0;
  const maxW = parseFloat(cs.maxWidth) || vw;
  const gap = 10, minH = 110, minW = 160;
  const laneFor = (leftInset, rightInset) => {
    const avail = Math.max(0, vw - leftInset - rightInset), w = Math.min(avail, maxW), pad = (avail - w) / 2;
    return { left: leftInset + pad, right: leftInset + pad + w };
  };
  const boxes = [];
  for (const el of document.querySelectorAll("#corner .toggle, #corner .chart, #corner .tools .btn, #next .turn, #next .aside-turn, #next .chips button, #prompt")) {
    if (el.hidden || (el.checkVisibility ? !el.checkVisibility({ visibilityProperty: true }) : getComputedStyle(el).visibility === "hidden")) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= rect.top) continue;
    boxes.push({ r, side: el.closest("#corner") ? "left" : el.closest("#next") ? "right" : "" });
  }
  let insetLeft = outerLeft, insetRight = outerRight;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const { r, side } of boxes) {
      if (!side || r.top - gap >= rect.top + minH) continue;
      const lane = laneFor(insetLeft, insetRight);
      if (r.right <= lane.left || r.left >= lane.right) continue;
      if (side === "left") {
        const next = Math.max(insetLeft, Math.ceil(r.right + gap));
        if (next > insetLeft && vw - next - insetRight >= minW) { insetLeft = next; moved = true; }
      } else {
        const next = Math.max(insetRight, Math.ceil(vw - r.left + gap));
        if (next > insetRight && vw - insetLeft - next >= minW) { insetRight = next; moved = true; }
      }
    }
    if (!moved) break;
  }
  if (insetLeft > outerLeft) notices.style.setProperty("--notice-left", insetLeft + "px");
  if (insetRight > outerRight) notices.style.setProperty("--notice-right", insetRight + "px");
  const lane = laneFor(insetLeft, insetRight);
  let floor = vh;
  for (const { r } of boxes) {
    if (r.right > lane.left && r.left < lane.right) floor = Math.min(floor, r.top - gap);
  }
  const bottom = Math.max(0, Math.ceil(vh - floor)) + "px";
  if (notices.style.getPropertyValue("--notice-bottom") !== bottom) notices.style.setProperty("--notice-bottom", bottom);
  notices.classList.toggle("scrolls", notices.scrollHeight > notices.clientHeight + 1);
}
const scheduleNotices = () => {
  if (!noticesFrame) noticesFrame = requestAnimationFrame(() => {
    fitTownsRail();
    fitNotices();
  });
};
const watchLower = new ResizeObserver(scheduleNotices);
for (const el of [corner, nextTurn, prompt]) watchLower.observe(el);
const watchTree = new MutationObserver(scheduleNotices);
watchTree.observe(notices, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });
watchTree.observe(towns, { attributes: true, attributeFilter: ["class"] });
watchTree.observe(nextTurn, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });
watchTree.observe(prompt, { attributes: true, attributeFilter: ["hidden", "class"] });
watchTree.observe(document.body, { attributes: true, attributeFilter: ["class"] });
stage.phone.addEventListener("change", scheduleNotices);
addEventListener("resize", scheduleNotices);
onLook(scheduleNotices);
onRender(scheduleNotices);
// Every link to the terminals: they are a page of their own, and nothing of them is ever kept.
addEventListener("click", (e) => {
  if (!e.target.closest?.("a[href^='/terminal.html']") || !isAway()) return;
  e.preventDefault();
  toast("Terminals need a connection, and there is none right now.");
}, true);
onRender(() => {
  if (game.away) return townsFold.close();
  mapMenu.update();
  const { state, sel } = game;
  const busy = state.towns.reduce((n, t) => n + t.capacity.used, 0);
  const traders = state.trades ? movers(state, game.world).filter((m) => m.type === "trader").length : null;
  const mail = undelivered(), tapes = taped();
  const sign = computeSign();
  live(stats, [game.towns.length, busy, traders, state.turn, sel?.type, mail, tapes, sign, researchSign.of()], () => [
    h("span", { class: "stat", title: "Towns" }, icon("town"), h("b", null, game.towns.length), h("span", null, game.towns.length === 1 ? "town" : "towns")),
    h("span", { class: "stat", title: "Workers building" }, icon("hammer"), h("b", null, busy), h("span", null, busy === 1 ? "worker" : "workers")),
    h("button", { type: "button", class: "stat", "data-k": "trades", title: "Messages between towns", "aria-pressed": String(sel?.type === "trades"), "aria-label": traders === null ? "Open trade" : plural(traders, "trader") + " on the road. Open trade", onclick: () => select(sel?.type === "trades" ? null : { type: "trades" }) },
      icon("trader"), h("b", null, traders ?? "—"), h("span", null, traders === 1 ? "trader" : "traders")),
    h("span", { class: "stat", title: "Turn" }, icon("hourglass"), h("span", null, "Turn"), h("b", null, state.turn)),
    researchSign.draw(),
    // After the numbers, so that they stay where they are when it comes.
    sign && h("a", { class: "stat compute-sign", "data-go": "#governors/compute", href: "#governors/compute", title: sign.text, "aria-label": sign.text + ". Open account usage" }, icon("gauge"), h("span", null, sign.short)),
    mail.count > 0 && h("button", { type: "button", class: "stat" + (mail.asks ? " asks" : ""), "data-k": "messages", title: "Messages that have not arrived", "aria-pressed": String(sel?.type === "messages"),
      "aria-label": (mail.asks ? "Messages that did not arrive" : "Messages on their way") + ". Open them", onclick: () => select(sel?.type === "messages" ? null : { type: "messages" }) },
      icon("scroll"), h("span", null, mail.asks ? "not delivered" : "on the way"), tally(0, mail.asks > 0 && "Look at them", true)),
    tapes.all > 0 && h("button", { type: "button", class: "stat", "data-k": "recordings", title: "Recordings", "aria-pressed": String(sel?.type === "recordings"),
      "aria-label": (tapes.unsent ? "Recordings not sent" : "Recordings") + ". Open them", onclick: () => select(sel?.type === "recordings" ? null : { type: "recordings" }) },
      icon("mic"), h("span", null, tapes.unsent ? "not sent" : "recordings"), tally(0, tapes.unsent && "Look at them", tapes.bad)),
  ]);
  const here = placeOf(sel), at = sel?.type === "town" || sel?.type === "agent" ? game.towns.find((t) => t.id === sel.id || t.workers.some((w) => w.id === sel.id) || t === here)?.id : null;
  live(towns, [Math.min(2, game.towns.length)], () => game.towns.length > 0 && [
    game.towns.length > 1 && cmd("before", null, () => neighbour(-1), { symbol: "back", cls: "square plain", title: "Previous town ([)" }),
    rows,
    game.towns.length > 1 && cmd("after", null, () => neighbour(1), { symbol: "forward", cls: "square plain", title: "Next town (])" }),
  ]);
  const ids = new Set(game.towns.map((t) => t.id));
  for (const [id, entry] of entries) if (!ids.has(id)) { entry.remove(); entries.delete(id); }
  let fresh = false, next = rows.firstChild;
  for (const t of game.towns) {
    const entry = entryOf(t), button = entry.firstChild, calls = !!callOf(t.id);
    if (entry !== next) rows.insertBefore(entry, next);
    next = entry.nextSibling;
    fresh ||= calls;
    live(button, [t.name, t.color, t.capital, calls], () => [crest(t, 24), h("span", null, titleOf(t, 13)), tally(0, calls && "Something new")]);
  }
  if (!game.towns.length) townsFold.close();
  townsToggle.hidden = !game.towns.length;
  live(townsToggle, [fresh], () => {
    townsToggle.setAttribute("aria-label", "Towns" + (fresh ? ". Something new" : ""));
    return [icon("town", 24), tally(0, fresh && "Something new")];
  });
  if (at !== shown) {
    entries.get(shown)?.firstChild.removeAttribute("aria-current");
    const entry = entries.get(at);
    entry?.firstChild.setAttribute("aria-current", "true");
    if (!stage.phone.matches) entry?.scrollIntoView({ block: "nearest", inline: "nearest" });
    shown = at;
  }
});
const LINE = { up: ["", "Connected"], rest: ["down", "Slow connection. The rest is coming…"], away: ["down", "Paseo is not answering"], down: ["down", "Connection lost, trying again"],
  back: ["wait", "Back in a moment"],
  full: ["down", "The app cannot write to its disk"],
  chart: ["wait", "The map has changed. Reload the page"] };
/** Without a connection: from when that is what stands there, or that there is nothing. */
function without() {
  if (game.state) return ["wait", `${game.failed ? "No connection" : "Connecting…"}${game.failed ? "." : ""} This is from ${near(game.asOf)}`];
  return canKeep() && !ticket() ? ["down", "No connection, and nothing is kept on this device"] : LINE.down;
}
function onStatus(status) {
  const [cls, text] = status !== "down" ? LINE[status] : game.restarts ? LINE.back : game.asOf || !game.state ? without() : LINE.down;
  line.className = "link " + cls;
  line.title = game.said = text;
  live(line, [text], () => h("span", null, text));
  mapLine.hidden = !cls;
  if (cls) {
    mapLine.className = "link " + cls;
    live(mapLine, [text], () => h("span", null, text));
  }
  paintCouncilLine(); // the first request can fail before the world is there to render
  const opening = map.querySelector(":scope > .fault");
  if (opening && !stage.busy) opening.textContent = status === "chart" ? text : game.state ? "Drawing the map…" : canKeep() && !ticket() ? "There is no connection, and nothing is kept on this device to show without one. Trying again…" : "Can't reach Agent Civ. Trying again…";
}

// Lower left: chart, view and zoom
const ZOOM = 1.35; // a factor above 1 shows more of the map
const CHART_WIDTH = 500;
const chart = h("canvas", { width: CHART_WIDTH, height: Math.round(CHART_WIDTH * (HEIGHT + 2) / WIDTH), "aria-label": "Chart of the world. Click to travel.", role: "img" });
function fit() {
  if (!stage.view) return;
  const x = center(game.world.start.q, game.world.start.r).x;
  const top = towns.inert ? bar.offsetHeight : Math.max(bar.offsetHeight, towns.getBoundingClientRect().bottom);
  stage.view.fitWorld(x, top);
}
const toggle = h("button", { type: "button", class: "toggle", onclick: swap });
corner.append(
  h("div", { class: "tools" }, toggle,
    cmd("closer", null, () => stage.view?.zoomBy(1 / ZOOM), { symbol: "plus", cls: "square", title: "Zoom in (+)" }),
    cmd("wider", null, () => stage.view?.zoomBy(ZOOM), { symbol: "minus", cls: "square", title: "Zoom out (-)" }),
    cmd("fit", null, fit, { symbol: "fit", cls: "square", title: "Fit the world (Home)" })),
  h("div", { class: "chart" }, chart));
stage.onChange = () => live(toggle, [stage.mode, stage.busy], () => {
  toggle.setAttribute("aria-disabled", String(stage.busy));
  toggle.title = "Switch between Strategic and 3D view (V)";
  toggle.setAttribute("aria-label", (stage.mode === "world" ? "3D view" : "Strategic view") + ". Switch view");
  return [h("span", { class: stage.mode === "strategic" ? "on" : null }, icon("atlas", 18), "Strategic"), h("span", { class: stage.mode === "world" ? "on" : null }, icon("mountain", 20), "3D")];
});
stage.onChange();
stage.onFail = () => toast("The 3D view could not run here. Back to Strategic.", { bad: true });
function swap() {
  if (game.state && !stage.busy) show(stage.mode === "world" ? "strategic" : "world");
}
let atlas, charted = "";
function drawChart() {
  if (!atlas) return;
  const c = stage.view.getCamera(), sign = [c.x.toFixed(1), c.y.toFixed(1), c.span.toFixed(1), innerWidth, innerHeight].join();
  if (charted === sign && drawChart.state === game.state) return;
  charted = sign;
  drawChart.state = game.state;
  atlas.drawMinimap(chart, game.world, game.map, { getCamera: () => stage.view.getCamera(), aspect: innerHeight / innerWidth });
}
onLook(() => {
  charted = "";
  drawChart();
  if (stage.mode === "world" && !game.away) place(); // a still 3D view will not get a strategic frame
});

// The map
const cell = (hex) => hex && { q: hex.q, r: hex.r };
stage.handlers = {
  onFrame() {
    place();
    drawChart();
  },
  onHover(hex, mover, at) {
    const last = game.hover;
    game.hover = game.touch ? null : cell(hex);
    if (aiming() && (last?.q !== hex?.q || last?.r !== hex?.r)) render();
    hint(hex, mover, at);
  },
  onPick(hex, mover) {
    game.cursor = null;
    hint(null);
    pick(cell(hex), mover);
  },
  onCommand: (hex) => command(cell(hex)),
};
addEventListener("pointerdown", (e) => (game.touch = e.pointerType !== "mouse"), true);
map.addEventListener("pointerleave", () => stage.handlers.onHover(null, null, null));
document.addEventListener("gesturestart", (e) => e.preventDefault());
onLabel(chooseLabel);

// What the map is waiting for, and the opening scene
onRender(() => {
  if (game.away) return;
  const { state } = game, aim = game.aim, first = !state.towns.length && !aim && !game.sel && state.units.find((u) => u.type === "settler" && !u.founding && !u.plan);
  document.body.classList.toggle("aiming", !!aim);
  document.body.classList.toggle("hailing", !!first);
  map.classList.toggle("aiming", !!aiming());
  $("panel").classList.toggle("away", !!aim);
  townsFold.syncVisibility(!!aim || !!first);
  prompt.hidden = !aim && !first;
  prompt.classList.toggle("hail", !!first);
  live(prompt, [aim, first && [first.id, first.q, first.r], claims().length], () => {
    if (aim) return [h("p", null, "Choose where to go."), cmd("cancel", "Cancel", () => aimAt(null), { title: "Cancel (Esc)" })];
    if (!first) return null;
    const here = consider({ type: "found", id: first.id }, first);
    return [
      h("h2", null, "The land is quiet"),
      h("p", null, "Your people have come this far with one wagon and a scout. Raise a town here, or walk on and find a better place."),
      h("div", { class: "actions" },
        cmd("first", "Found your first town", () => askToFound(first.id, first), { symbol: "town", cls: "main", disabled: !here.ok, title: here.reason }),
        cmd("onward", "Move", () => { select({ type: "unit", id: first.id }); aimAt({ type: "move", id: first.id }); }, { symbol: "walk" })),
    ];
  });
});

// Keyboard
const STEPS = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: null, ArrowDown: null };
function moveCursor(name) {
  const c = stage.view.getCamera();
  const at = game.cursor || cell(placeOf(game.sel)) || hexAt(c.x, c.y);
  const [dq, dr] = STEPS[name] || (name === "ArrowDown" ? DIRS[at.r % 2 ? 2 : 1] : DIRS[at.r % 2 ? 4 : 5]);
  if (!game.world.tiles.has(key(at.q + dq, at.r + dr))) return;
  game.cursor = game.hover = { q: wrapQ(at.q + dq, at.r + dr), r: at.r + dr };
  render();
  const p = stage.view.project(game.cursor.q, game.cursor.r);
  if (p.x < 460 || p.x > innerWidth - 260 || p.y < 140 || p.y > innerHeight - 260) flyTo(game.cursor);
  const q = stage.view.project(game.cursor.q, game.cursor.r);
  hint(game.cursor, null, q);
}
const zoomKeys = { "+": 1 / ZOOM, "=": 1 / ZOOM, "-": ZOOM, _: ZOOM };
addEventListener("keydown", (e) => {
  if (game.away || !game.state || !stage.view || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
  if (e.key === "Escape") {
    if (e.target.matches("input, textarea, select")) e.target.blur();
    if (back()) map.focus({ preventScroll: true });
    return;
  }
  if (e.target.matches("input, textarea, select")) return;
  const unit = game.sel?.type === "unit" && unitOf(game.sel.id);
  const k = e.key.toLowerCase();
  if (k === "v") swap();
  else if (e.key === "[") neighbour(-1);
  else if (e.key === "]") neighbour(1);
  else if (e.key === "Home") fit();
  else if (zoomKeys[e.key]) stage.view.zoomBy(zoomKeys[e.key]);
  else if (k === "m" && unit && !unit.founding) aimAt({ type: "move", id: unit.id });
  else if (k === "e" && unit?.type === "scout") dare("explore", () => post("unit/explore", { id: unit.id, on: !unit.exploring }));
  else if (e.key in STEPS && e.target === map) moveCursor(e.key);
  else if (e.key in STEPS && e.target === document.body) pan(...{ ArrowRight: [160, 0], ArrowLeft: [-160, 0], ArrowUp: [0, -160], ArrowDown: [0, 160] }[e.key]);
  else if (e.key === "Enter" && game.cursor && e.target === map) {
    const hex = game.cursor;
    game.cursor = null;
    game.byKeyboard = true;
    hint(null);
    pick(hex, null);
  } else if (e.key === "Enter" && !e.target.closest("button, a, summary")) {
    if (e.repeat) return;
    game.byKeyboard = true;
    e.shiftKey ? endTurn() : press();
  } else return;
  e.preventDefault();
});

// The on-screen keyboard. Some phones lay it over the page and move the page under it, so what stands at the bottom has to
// follow the part that can be seen.
function fitKeyboard() {
  const { height, offsetTop, scale } = visualViewport, { style } = document.documentElement, near = scale > 1.02;
  style.setProperty("--kb", (near ? 0 : Math.max(0, innerHeight - height - offsetTop)) + "px");
  style.setProperty("--seen-top", (near ? 0 : offsetTop) + "px");
  style.setProperty("--seen", near ? "100dvh" : height + "px");
  const typing = !near && document.documentElement.clientHeight - height > 120;
  document.body.classList.toggle("typing", typing);
  townsFold.syncVisibility(typing && document.body.classList.contains("sheeted"));
  scheduleNotices();
}
for (const change of ["resize", "scroll"]) visualViewport?.addEventListener(change, fitKeyboard);
if (visualViewport) fitKeyboard();

function travel(e) {
  const box = chart.getBoundingClientRect(), c = stage.view.getCamera();
  const at = { x: nearX(atlas.chartWest(game.world) + ((e.clientX - box.left) / box.width) * WIDTH, c.x), y: ((e.clientY - box.top) / box.height) * (HEIGHT + 2) + TOP - 1 };
  fly(at, c.span > 0.75 * WIDTH ? 2 * homeSpan() : undefined);
}
chart.addEventListener("pointerdown", (e) => {
  chart.setPointerCapture(e.pointerId);
  travel(e);
});
chart.addEventListener("pointermove", (e) => chart.hasPointerCapture(e.pointerId) && travel(e));

if (demo === null) watch({
  screen: () => screenOf(parse(location.hash), game.sel), allowed: () => game.state?.usage, device: KIND, onRender,
  kind: (id) => (id.startsWith("approval:") ? "access" : decisionOf(id)?.kind ?? (reportOf(id) && "report")),
});
onRender(() => game.away && usable());
await connect(onStatus);
let opening = false;
onRender(async () => {
  rest(game.away);
  if (opening || game.away) return; // nobody sees the map, so it is not drawn
  opening = true;
  const [view, charting] = await Promise.all([start(), import("/strategic/minimap.js").catch(() => null)]);
  if (!view) return;
  atlas = charting;
  chart.parentElement.hidden = !atlas;
  document.body.classList.add("ready");
  map.querySelector(":scope > .fault")?.remove();
  const { state } = game, was = takeUp("map");
  const home = game.towns[0] || state.units.find((u) => u.type === "settler") || state.units[0] || game.world.start;
  const at = center(home.q, home.r);
  view.setCamera({ x: at.x, y: at.y, span: homeSpan() }, { animate: false });
  if (placeOf(game.sel)) flyTo(placeOf(game.sel));
  else if (was) { // the page was started anew, and the player finds the map as they left it
    view.setCamera(was.camera, { animate: false });
    if (placeOf(was.sel)) select(was.sel);
  }
  addEventListener("pagehide", () => putAway("map", { camera: stage.view.getCamera(), sel: game.sel }));
  usable();
});
render();
arrive();
