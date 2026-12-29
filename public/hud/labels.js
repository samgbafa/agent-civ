// Names, markers and hints that float over the map.
import { KINDS, key, site } from "/world.js";
import { look, onLook } from "/look.js";
import { movers } from "/motion.js";
import { turnsLeft } from "/rules.js";
import { h, live, plural, sentence } from "./dom.js";
import { crest, icon, titleOf } from "./icons.js";
import { shield } from "./colors.js";
import {
  aiming,
  cityAt,
  consider,
  findAround,
  game,
  landName,
  onRender,
  ownerAt,
  sitesFor,
  taken,
  tileAt,
  townAt,
  townOf,
  unitName,
  unitOf,
} from "./game.js";
import { stage } from "./stage.js";
import { callOf } from "./decisions.js";
import { tokens } from "./visits.js";
import { cityLabels } from "./city-label.js";

export const STATUS = {
  town: { starting: "Taking office", working: "Working", idle: "Awaiting orders", waiting: "Needs your answer", held: "Paused at the usage limit", checked: "Stopped by a safety check", paused: "Paused by you", error: "In trouble", gone: "Gone" },
  worker: { starting: "Setting out", working: "Building", idle: "Resting", left: "Turn finished", lost: "Nobody knows how this ended", waiting: "Needs your answer", held: "Paused at the usage limit", paused: "Paused by you", error: "In trouble", gone: "Gone home" },
  scout: { starting: "Setting out", working: "Researching", idle: "Resting", waiting: "Needs your answer", held: "Paused at the usage limit", paused: "Paused by you", error: "In trouble", gone: "Gone" },
  building: { planned: "Waiting for a worker", building: "Under construction", rests: "Under construction, but nobody is at work", done: "Built", failed: "Abandoned" },
};
/** left: its turn is over, but something it started still runs. lost: nobody can say how it ended. */
export const standingOf = (worker) => (worker.lost ? "lost" : worker.status === "idle" && worker.waits ? "left" : worker.status);
/** The same for whoever holds an office. */
export const officeState = ({ status, safetyStop }) => STATUS.town[status === "held" && safetyStop ? "checked" : status];
export const standingAt = (site) => (site.rests ? "rests" : site.status);
/** What an agent left running and whom it waits for, in words, or null. */
export function waitsFor({ status = "idle", waits }) {
  if (status !== "idle" || !waits) return null;
  const { things, count, agents } = waits, unnamed = count - agents - things.length;
  const runs = [...things.map((t) => t.what), unnamed > 0 && plural(unnamed, things.length ? "other program" : "program")].filter(Boolean);
  return [runs.length && "Still running: " + runs.join(", "), agents > 0 && "Waits to hear from " + plural(agents, "other agent")].filter(Boolean).join(". ") || null;
}
export const STATUS_ICON = { starting: "hourglass", working: "hammer", building: "hammer", idle: "rest", left: "hourglass", lost: "minus", rests: "rest", waiting: "speech", held: "hourglass", paused: "rest", error: "flame", gone: "minus", planned: "hourglass", done: "check", failed: "flame" };
/** When an agent at its usage limit goes on, as near as anybody knows. safetyStop: it waits for another model, because a safety check stopped it. */
export function goesOn({ continues, safetyStop }) {
  if (continues === null) return safetyStop ? "Goes on when another model has room" : "Goes on when an account has room";
  const left = continues - Date.now(), at = new Date(continues);
  if (!(left > 60_000)) return "Goes on in a moment";
  return "Goes on around " + at.toLocaleString([], { ...(left > 20 * 3_600_000 && { weekday: "long" }), hour: "2-digit", minute: "2-digit" });
}
export const CALL_ICON = { decide: "choice", permission: "seal", error: "flame", maybe: "speech", report: "scroll", unit: "settler" };
export const stars = (n) => h("span", { class: "stars", role: "img", "aria-label": plural(n, "star") }, [1, 2, 3].map((i) => i <= n && icon("star", 13)));

const layer = document.getElementById("labels"), bar = document.getElementById("bar");
const items = new Map(); // id -> { el, at(), size, rank }
let top = 0;
const watchTop = new ResizeObserver(() => {
  const edge = Math.ceil(bar.getBoundingClientRect().bottom);
  if (edge === top) return;
  top = edge;
  if (!game.away) place();
});
watchTop.observe(bar);
let act; // what a click on a label does
export const onLabel = (fn) => (act = fn);

function put(id, tag, cls, signature, build, at, rank, sel) {
  let item = items.get(id);
  if (!item) {
    const el = h(tag, tag === "button" ? { type: "button", onclick: () => act(items.get(id).sel) } : null);
    layer.append(el);
    items.set(id, (item = { el, size: {}, fit: "" }));
  }
  const all = JSON.stringify([cls, signature]);
  if (item.signature !== all) {
    item.signature = all;
    item.cls = cls;
    item.size = {};
    item.el.className = cls + item.fit;
    live(item.el, all, build);
  }
  Object.assign(item, { at, rank, sel, fresh: true });
  if (tag === "button") item.el.setAttribute("aria-pressed", String(!!game.sel && !!sel && game.sel.type === sel.type && game.sel.id === sel.id));
  return item;
}

function sync() {
  const { state } = game, atlas = stage.mode === "strategic";
  for (const item of items.values()) item.fresh = false;
  for (const t of game.towns) {
    const call = callOf(t.id);
    const { fill, ink } = shield(t.color), status = t.governor.status;
    const { used, max } = t.capacity, crowded = used > max;
    const item = put("town:" + t.id, "button", "banner", [t.name, t.color, status, used, max, call?.type, !!t.capital], () => [
      h("span", { class: "ribbon" }, crest(t, 24), h("b", null, titleOf(t, 13))),
      h("span", { class: "plaque" },
        h("span", { class: "governor-state" }, icon(STATUS_ICON[status], 14)),
        h("span", { class: "population" + (crowded ? " crowded" : "") }, crowded && icon("crowd", 16), max ? `${used}/${max}` : String(used))),
      call && h("span", { class: "mark " + call.type }, icon(CALL_ICON[call.type], 14)),
    ], () => stage.view.project(t.q, t.r, atlas ? 0.72 : 0.95), 3, { type: "town", id: t.id });
    item.el.style.setProperty("--fill", fill);
    item.el.style.setProperty("--on", ink);
    item.el.setAttribute("aria-label", `${t.name}. ${t.capital ? "Capital. Chancellor" : "Governor"} ${t.governor.name}: ${officeState(t.governor)}. ${max ? `${used} of ${max}` : "No"} workers.${crowded ? " Crowded." : ""}${call ? " " + call.title + "." : ""}`);
  }
  for (const u of state.units) {
    const calls = state.attention.some((a) => a.unitId === u.id && a.type !== "permission"), turns = turnsLeft(u);
    const text = u.study ? (u.study.done ? "Looking for land" : u.agent.status === "idle" ? "Has a question" : STATUS.scout[u.agent.status])
      : turns ? plural(turns, "turn") : u.founding ? "Settling in" : u.exploring && !u.stuck ? "Exploring" : unitName(u);
    const item = put("unit:" + u.id, "button", "flag" + (calls ? " calls" : ""), [text, u.type], () => [icon(u.type, 15), h("span", null, text)],
      () => spotOf(u.id, atlas ? 0.62 : 1.15), 2, { type: "unit", id: u.id });
    item.el.setAttribute("aria-label", unitName(u) + (u.founding ? ", founding " + u.founding.name : "") + ". " + text);
    const goal = u.founding && u.plan?.at(-1);
    if (goal) put("goal:" + u.id, "button", "flag site", [u.founding.name, turns], () => [icon("town", 15), h("span", null, `${u.founding.name} in ${plural(turns, "turn")}`)],
      () => stage.view.project(goal.q, goal.r, 0.9), 1, { type: "unit", id: u.id });
  }
  for (const f of state.finds) {
    if (f.prepared?.blocked) continue;
    const calls = state.attention.some((a) => a.findId === f.id);
    const name = f.founding?.name ?? f.name, kind = f.founding ? "Founding" : f.prepared ? "Prepared" : "";
    put("find:" + f.id, "button", "flag find" + (calls ? " calls" : ""), [name, kind], () => [icon("flag", 15), h("span", null, name, kind && " · " + kind)],
      () => stage.view.project(f.q, f.r, atlas ? 0.9 : 0.7), 2, { type: "find", id: f.id })
      .el.setAttribute("aria-label", name + (f.prepared ? `, ${kind.toLowerCase()} town. ` : ", an area a scout has researched. ") + f.purpose);
  }
  for (const { id, q, r, onTile, sign, build, label } of tokens())
    put("visits:" + id, "button", "looker", sign, build, () => stage.view.project(q, r, atlas ? (onTile ? 0 : 0.55) : 0.9), 2, { type: "visits", id }).el.setAttribute("aria-label", label);
  for (const { id, q, r, cls, sign, build, label } of cityLabels())
    put("city:" + id, "button", cls, sign, build, () => stage.view.project(q, r, atlas ? 1.25 : 1.35), 2, { type: "city", id }).el.setAttribute("aria-label", label);
  // The atlas marks workers in trouble in its own drawing.
  for (const t of atlas ? [] : state.towns)
    for (const w of t.workers)
      if (w.status === "error")
        put("worker:" + w.id, "button", "flag calls only", [w.status], () => [icon(STATUS_ICON[w.status], 15)], () => spotOf(w.id, 1), 0, { type: "agent", id: w.id })
          .el.setAttribute("aria-label", w.title + ": " + STATUS.worker[w.status]);
  const aim = aiming();
  if (aim?.type === "found")
    for (const s of sitesFor(unitOf(aim.id)))
      put("site:" + key(s.q, s.r), "button", "flag site", [s.turns], () => h("span", null, s.turns ? plural(s.turns, "turn") : "Right here"),
        () => stage.view.project(s.q, s.r, -0.44), 1, { type: "site", q: s.q, r: s.r })
        .el.setAttribute("aria-label", `Site for a town, ${plural(s.stars, "star")}, ${plural(s.turns, "turn")} away. ${sentence(s.reasons)}`);
  for (const [id, item] of items)
    if (!item.fresh) {
      item.el.remove();
      items.delete(id);
    }
}
onRender(sync);
const remeasure = () => { for (const item of items.values()) item.size = {}; };
onLook(remeasure);
document.fonts.addEventListener("loadingdone", remeasure);

let viewportWidth = innerWidth, resizeFrame = null;
function resized() {
  resizeFrame = null;
  if (look().id !== "mist") return;
  remeasure();
  if (!game.away) place();
}
addEventListener("resize", () => {
  if (innerWidth === viewportWidth) return;
  viewportWidth = innerWidth;
  if (resizeFrame === null && look().id !== "mist") return;
  if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
  // WebKit can report the new viewport before viewport-relative CSS sizes have updated.
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = requestAnimationFrame(resized);
  });
});

let positions = new Map();
const spotOf = (id, lift) => {
  const m = positions.get(id);
  return m ? stage.view.projectPoint(m.x, m.y, lift) : { visible: false };
};

function hide(item, hidden) {
  if (item.hidden !== hidden) item.el.hidden = item.hidden = hidden;
}

function fit(item, cls) {
  if (item.fit !== cls) {
    item.fit = cls;
    item.el.className = item.cls + cls;
  }
  if (item.size[cls]) return item.size[cls];
  hide(item, false);
  return (item.size[cls] = { w: item.el.offsetWidth, h: item.el.offsetHeight });
}
/** Runs after every drawn frame: moves labels with transforms and keeps them off each other. */
export function place() {
  const { state } = game;
  if (!state || !stage.view) return;
  positions = new Map(movers(state, game.world).map((m) => [m.id, m]));
  const hex = innerWidth / stage.view.getCamera().span, overview = hex < 9; // at world scale crests take the place of banners
  const taken = [];
  const clash = (box) => taken.find((b) => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h);
  const shown = [];
  for (const item of items.values()) {
    const p = item.at();
    const selected = item.el.getAttribute("aria-pressed") === "true";
    if (!p.visible || p.y <= top || (overview && !selected && item.sel.type !== "town")) hide(item, true);
    else shown.push({ item, p, selected });
  }
  const weight = ({ item, selected }) => item.rank + (selected ? 10 : 0);
  shown.sort((a, b) => weight(b) - weight(a) || b.p.y - a.p.y);
  for (const { item, p, selected } of shown) {
    const town = item.sel.type === "town";
    let size = fit(item, town ? (overview && !selected ? " far tiny overview" : hex < 30 ? " far" : "") : hex < 21 && !selected ? " only" : "");
    // Labels stand on their point and make way upward. Sites hang below their stars and make way downward.
    const hangs = item.sel.type === "site";
    // Include the touch halo at world scale. A compact crest must not sit inside another button's hit area.
    const halo = overview ? (town ? 8 : 9) : 0, side = overview ? 4 : 0;
    const target = () => ({ x: p.x - size.w / 2 - side, y: (hangs ? p.y : p.y - size.h) - halo,
      w: size.w + 2 * side, h: size.h + 2 * halo });
    const settle = (tries) => {
      const box = target();
      for (let hit; tries-- && (hit = clash(box)); ) box.y = hangs ? hit.y + hit.h + 2 : hit.y - box.h - 2;
      return box;
    };
    let box = settle(3);
    if (Math.abs(target().y - box.y) > 46 || clash(box)) {
      size = fit(item, town ? (overview && !selected ? " far tiny overview" : " far tiny") : " only");
      box = settle(overview ? taken.length : 2);
    }
    const y = Math.round(box.y + halo), covered = y < top;
    hide(item, covered);
    if (covered) continue;
    taken.push(box);
    const where = `translate3d(${Math.round(box.x + side)}px,${y}px,0)`;
    if (item.where !== where) item.el.style.transform = item.where = where;
  }
}
layer.addEventListener("wheel", (e) => stage.view?.zoomBy(Math.exp(e.deltaY * 0.0015)), { passive: true });

// The hint beside the pointer
const tip = document.getElementById("tip");
let timer;
function describe(hex, mover) {
  if (mover?.type === "trader") {
    const { a, b, latest } = mover.ref, from = latest.from === a.id ? a : b, to = from === a ? b : a;
    return [h("strong", null, from.name + " writes to " + to.name), h("small", null, latest.text.slice(0, 180))];
  }
  if (mover?.type === "envoy") return [h("strong", null, mover.ref.out ? `A message from ${mover.ref.town.name} to ${mover.ref.city.name}` : `A message from ${mover.ref.city.name}`)];
  const city = cityAt(hex);
  if (city) return [h("strong", null, city.name), h("small", null, "A city state" + (townOf(city.townId) ? ". " + townOf(city.townId).name + " talks to it" : ""))];
  const aim = aiming();
  if (mover && !(aim && aim.id === mover.id)) {
    if (mover.type === "worker") return [h("strong", null, mover.ref.title), h("small", null, `${STATUS.worker[standingOf(mover.ref)]}, ${townOf(mover.townId)?.name}`)];
    const { study } = mover.ref;
    if (study) return [h("strong", null, "Scout: " + STATUS.scout[mover.status].toLowerCase()), h("small", null, study.question.slice(0, 180))];
    return [h("strong", null, unitName(mover.ref) + (mover.ref.founding ? " for " + mover.ref.founding.name : "")), h("small", null, mover.ref.plan ? "Arrives in " + plural(turnsLeft(mover.ref), "turn") : mover.status === "exploring" ? "Exploring" : "Without orders")];
  }
  const tile = tileAt(hex), k = key(hex.q, hex.r);
  if (!tile) return null;
  const known = game.explored.has(k), built = game.built.get(k), town = townAt(hex) || ownerAt(hex);
  const lines = [h("strong", null, known ? (townAt(hex)?.name || (built ? built.improvement.title : landName(tile))) : "Unexplored")];
  if (built) lines.push(h("small", null, `${KINDS[built.improvement.kind].name}, ${STATUS.building[standingAt(built.improvement)].toLowerCase()}`));
  if (known && town && !townAt(hex)) lines.push(h("small", null, "Land of " + town.name));
  const find = findAround(hex);
  if (find) lines.push(h("small", null, "Part of " + (find.founding?.name ?? find.name) + (find.prepared ? ", a prepared town" : ", found by a scout")));
  if (known && !game.seen.has(k)) lines.push(h("small", null, "Out of sight"));
  if (known && !built && aim?.type !== "found") {
    const { stars: rating } = site(game.world, taken(), hex);
    if (rating) lines.push(stars(rating));
  }
  if (aim) {
    const plan = consider(aim, hex);
    if (!plan.ok) lines.push(h("small", { class: "problem" }, plan.reason));
    else if (plan.path) {
      if (plan.site) lines.push(plan.site.stars ? stars(plan.site.stars) : h("small", null, "A poor place for a town"), h("small", null, sentence(plan.site.reasons)));
      lines.push(h("small", { class: "go" }, plan.turns ? "Arrives in " + plural(plan.turns, "turn") : "Already here"));
    } else lines.push(h("small", { class: "go" }, "Build here"));
  }
  return lines;
}
let draw; // writes the hint, again whenever the state changes
onRender(() => tip.hidden || draw());
export function hint(hex, mover, at) {
  clearTimeout(timer);
  tip.hidden = true;
  if (!hex || game.touch) return;
  draw = () => {
    const lines = describe(hex, mover && movers(game.state, game.world).find((m) => m.id === mover.id));
    if (!lines) return;
    tip.replaceChildren(...lines.filter(Boolean));
    tip.hidden = false;
    const w = tip.offsetWidth, t = tip.offsetHeight;
    const x = at.x + 18 + w > innerWidth ? at.x - w - 14 : at.x + 18, y = Math.min(at.y + 18, innerHeight - t - 8);
    tip.style.transform = `translate(${x}px,${y}px)`;
  };
  timer = setTimeout(draw, aiming() || mover ? 60 : 420);
}
