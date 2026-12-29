// Holds the two views of the world, one of them live, and moves the camera
// so that what matters stays clear of the panels.
import { center, passable } from "/world.js";
import { look, onLook } from "/look.js";
import { agentOf, aiming, consider, game, onRender, render, sitesFor, unitOf } from "./game.js";
import { h } from "./dom.js";
import { placeOf } from "./orders.js";

const LOADERS = {
  strategic: () => import("/strategic.js"),
  world: () => import("/view3d/index.js"),
};
const root = document.getElementById("map");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia("(max-width: 700px)");
const views = {};
export const stage = { mode: "strategic", view: null, busy: false, phone, handlers: null, onChange() {}, onFail() {} };
onLook((next) => {
  views.strategic?.view.setLook(next);
  views.world?.view.setLook(next);
});

const recall = () => { try { return localStorage.getItem("view"); } catch { return null; } };
const remember = (mode) => { try { localStorage.setItem("view", mode); } catch { /* private browsing */ } };

async function open(mode) {
  if (views[mode]) return views[mode];
  const { createView } = await LOADERS[mode]();
  const el = h("div", { class: "view off" });
  root.append(el);
  try {
    const live = (fn) => (...args) => stage.mode === mode && stage.handlers[fn](...args);
    const view = createView(el, game.world, { onHover: live("onHover"), onPick: live("onPick"), onCommand: live("onCommand"), onFrame: live("onFrame") });
    view.setLook?.(look());
    return (views[mode] = { view, el });
  } catch (e) {
    el.remove();
    throw e;
  }
}

/** Shows a view, keeping place and selection. Falls back to Strategic when it cannot run. */
export async function show(mode) {
  if (stage.busy) return;
  stage.busy = true;
  stage.onChange();
  const from = views[stage.mode];
  try {
    const to = await open(mode);
    const camera = stage.view?.getCamera();
    to.view.setState(game.map);
    if (camera) to.view.setCamera(camera, { animate: false });
    stage.view = to.view;
    stage.mode = mode;
    signature = "";
    point();
    if (!resting) to.view.start();
    to.el.classList.remove("off");
    if (from && from !== to) {
      from.el.classList.add("off");
      from.view.stop();
    }
    remember(mode);
  } catch (e) {
    console.warn(e);
    if (mode === "strategic") root.replaceChildren(h("p", { class: "fault" }, "The map could not be drawn. Reload the page to try again."));
    else await fail();
  } finally {
    stage.busy = false;
    stage.onChange();
    render();
  }
}
let resting = false;
/** Lets the map rest while nobody sees it, or wakes it. */
export function rest(on) {
  if (resting === on) return;
  resting = on;
  if (stage.busy) return; // show asks when it is done
  if (on) stage.view?.stop();
  else stage.view?.start();
}
/** Drops the 3D view and carries on in Strategic. */
async function fail() {
  const broken = views.world;
  delete views.world;
  stage.busy = false;
  stage.onFail();
  await show("strategic");
  try { broken?.view.destroy(); } catch { /* already gone */ }
  broken?.el.remove();
}
const from3d = (text) => /\/(view3d|vendor)\//.test(text || "");
addEventListener("error", (e) => views.world && from3d(e.filename) && fail());
addEventListener("unhandledrejection", (e) => views.world && from3d(e.reason?.stack) && fail());
root.addEventListener("webglcontextlost", () => views.world && fail(), true);

/** The part of the screen that panels leave free. */
function clearing() {
  const box = { left: 0, top: document.getElementById("bar").offsetHeight, right: innerWidth, bottom: innerHeight };
  const panel = document.getElementById("panel");
  if (phone.matches) {
    if (!panel.hidden && panel.offsetHeight) box.bottom -= panel.offsetHeight;
    else box.bottom -= 130;
  } else if (!panel.hidden) box.left = panel.offsetLeft + panel.offsetWidth;
  return box;
}

/** Plane distance for a distance on screen, near the middle of the view. */
function onPlane(dx, dy) {
  const { view } = stage, c = view.getCamera();
  const o = view.projectPoint(c.x, c.y), a = view.projectPoint(c.x + 1, c.y), b = view.projectPoint(c.x, c.y + 1);
  const ax = a.x - o.x, ay = a.y - o.y, bx = b.x - o.x, by = b.y - o.y;
  const det = ax * by - ay * bx || 1;
  return { x: (dx * by - dy * bx) / det, y: (dy * ax - dx * ay) / det };
}
/** Brings a plane point to the middle of the free part of the screen. */
export function fly(point, span) {
  if (!stage.view) return;
  const camera = stage.view.getCamera(), box = clearing();
  const off = onPlane((box.left + box.right) / 2 - innerWidth / 2, (box.top + box.bottom) / 2 - innerHeight / 2);
  const zoom = (span || camera.span) / camera.span;
  stage.view.setCamera({ x: point.x - off.x * zoom, y: point.y - off.y * zoom, span: span || camera.span }, { animate: !calm.matches });
}
export const flyTo = (hex, span) => fly(center(hex.q, hex.r), span);
/** Moves the camera only if the hex is hidden or behind a panel. */
export function reveal(hex) {
  const p = stage.view?.project(hex.q, hex.r), box = clearing(), pad = phone.matches ? 36 : 60;
  if (p && !(p.visible && p.x > box.left + pad && p.x < box.right - pad && p.y > box.top + pad && p.y < box.bottom - pad)) flyTo(hex);
}
/** A comfortable distance: a town and its surroundings fill the free part of the screen. */
export const homeSpan = () => (phone.matches ? 13 : Math.min(26, innerWidth / 56));
export function pan(dx, dy) {
  const { view } = stage, c = view.getCamera(), d = onPlane(dx, dy);
  view.setCamera({ x: c.x + d.x, y: c.y + d.y, span: c.span }, { animate: !calm.matches });
}

// What is lit up on the map
const everywhere = (() => {
  let targets, known;
  return () => {
    if (known !== game.explored) {
      known = game.explored;
      targets = new Set([...known].filter((k) => passable(game.world.tiles.get(k))));
    }
    return targets;
  };
})();
/** The piece that is selected, by the name the views know it by. */
const chosenPiece = (sel) =>
  sel?.type === "agent" ? agentOf(sel.id)?.unit?.id || sel.id : ["unit", "trader"].includes(sel?.type) ? sel.id : null;
let signature = "";
function point() {
  if (!stage.view) return;
  const aim = aiming(), { sel } = game;
  const at = game.cursor || placeOf(sel);
  const goal = game.hover || (aim?.type === "found" ? game.spot : null);
  const plan = aim && goal ? consider(aim, goal) : null;
  const unit = aim && unitOf(aim.id);
  const out = {
    hex: at ? { q: at.q, r: at.r } : null,
    moverId: chosenPiece(sel),
    townId: ["town", "city"].includes(sel?.type) ? sel.id : null,
    path: plan?.path || null,
    sites: aim?.type === "found" ? sitesFor(unit) : null,
    targets: aim?.type === "move" ? everywhere() : null,
    bad: plan && !plan.ok ? goal : null,
  };
  const now = JSON.stringify({ ...out, targets: aim && [aim, game.explored.size, game.state.towns.length] });
  if (now === signature) return;
  signature = now;
  stage.view.setSelection(out);
}
onRender(point);
let drawn = null;
onRender(() => {
  if (stage.view && drawn !== game.state) {
    drawn = game.state;
    stage.view.setState(game.map);
  }
});
export const start = () => show(recall() === "world" ? "world" : "strategic").then(() => stage.view);
