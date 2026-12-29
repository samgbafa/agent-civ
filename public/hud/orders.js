// What selecting, aiming and clicking mean.
import { key } from "/world.js";
import {
  agentOf,
  cityAt,
  cityOf,
  deskOf,
  aiming,
  consider,
  findOf,
  game,
  render,
  same,
  townAt,
  townOf,
  unitOf,
} from "./game.js";
import { post } from "./link.js";
import { flyTo, homeSpan, reveal, stage } from "./stage.js";
import { dare, toast } from "./ui.js";
import { askToFound } from "./dialogs.js";
import { placeOfVisits } from "./visits.js";

/** Where a selection stands on the map, or null. */
export function placeOf(sel) {
  if (!sel) return null;
  if (sel.type === "tile") return sel;
  if (sel.type === "town") return townOf(sel.id);
  if (sel.type === "unit") return unitOf(sel.id);
  if (sel.type === "find") {
    const find = findOf(sel.id);
    return find?.prepared?.blocked ? null : find;
  }
  if (sel.type === "agent") return agentOf(sel.id)?.place;
  if (sel.type === "visits") return placeOfVisits(sel.id);
  if (sel.type === "city") return cityOf(sel.id)?.q == null ? null : cityOf(sel.id);
  return null;
}
/**
 * What the view with the governors does instead, while it is open: open shows a selection there and says whether it could,
 * talk opens the conversation with a town, decide what waits for the player.
 * visit opens what a call is about and says whether it could, isAt whether that is on the screen, map shows the map.
 */
export const away = { open: () => false, talk() {}, decide() {}, report() {}, research() {}, held() {}, prepared() {}, visit: () => false, isAt: () => false, map: (then) => then?.() };

/** Selects something. The camera goes there with fly, otherwise it moves only when the thing is hidden. */
export function select(sel, { fly = false } = {}) {
  if (["advisor", "chancellor"].includes(sel?.type)) return away.talk(sel.id);
  if (sel?.type === "decision") return away.decide(sel.id);
  if (sel?.type === "held") return away.held();
  if (sel?.type === "report") return away.report(sel.id);
  if (sel?.type === "research") return away.research(sel.id);
  if (sel && away.open(sel, fly)) return;
  Object.assign(game, { sel, aim: null, spot: null, hover: null, cursor: null });
  render();
  queueMicrotask(() => queueMicrotask(() => {
    const place = placeOf(sel);
    if (place) fly ? flyTo(place, stage.view && Math.min(stage.view.getCamera().span, homeSpan() * 1.25)) : reveal(place);
  }));
}
export function aimAt(aim) {
  Object.assign(game, { aim, spot: null, hover: null });
  render();
  // On a phone the sheet leaves or returns, so the middle of the map moves.
  if (stage.phone.matches) queueMicrotask(() => queueMicrotask(() => {
    const place = placeOf(game.sel);
    if (place) flyTo(place);
  }));
}
/** Steps back: first out of an order, then out of the selection. */
export function back() {
  if (game.aim) aimAt(null);
  else if (game.spot) {
    game.spot = null;
    render();
  } else if (game.cursor || game.sel) select(null);
  else return false;
  return true;
}

export function chooseSpot(hex) {
  game.spot = { q: hex.q, r: hex.r };
  render();
  reveal(hex);
}
export async function walk(id, hex) {
  const plan = consider({ type: "move", id }, hex);
  if (!plan.ok) return toast(plan.reason, { bad: true });
  if (!plan.turns) return;
  aimAt(null);
  await dare("move", () => post("unit/move", { id, q: hex.q, r: hex.r }));
}

export function pick(hex, mover) {
  const aim = aiming();
  if (aim?.type === "move") return walk(aim.id, hex);
  const town = townAt(hex), find = game.state.finds.find((f) => !f.prepared?.blocked && same(f, hex));
  if (aim?.type === "found" && !(mover && mover.id !== aim.id) && !town && !game.built.has(key(hex.q, hex.r))) {
    const plan = consider(aim, hex);
    if (!plan.ok) return toast(plan.reason, { bad: true });
    // Without a pointer to hover with, the first tap shows the journey and the second agrees to it.
    if (game.touch && !same(game.spot, hex)) return chooseSpot(hex);
    game.spot = { q: hex.q, r: hex.r };
    return askToFound(aim.id, hex);
  }
  if (mover?.type === "worker") return select({ type: "agent", id: mover.id });
  if (mover?.type === "envoy") return select({ type: "city", id: mover.ref.city.id });
  if (mover) return select({ type: mover.type === "trader" ? "trader" : "unit", id: mover.id });
  if (town) return select({ type: "town", id: town.id });
  if (cityAt(hex)) return select({ type: "city", id: cityAt(hex).id });
  if (find) return select(game.sel?.id === find.id ? null : { type: "find", id: find.id });
  const again = game.sel?.type === "tile" && same(game.sel, hex);
  select(again ? null : { type: "tile", q: hex.q, r: hex.r });
}
export function command(hex) {
  const unit = game.sel?.type === "unit" && unitOf(game.sel.id);
  if (unit && !unit.founding) walk(unit.id, hex);
}
export function chooseLabel(sel) {
  if (sel.type === "site") return pick(sel, null);
  if (game.aim || (sel.type === "find" && aiming()?.type === "found")) {
    const place = placeOf(sel);
    if (place) return pick({ q: place.q, r: place.r }, null);
  }
  select(sel);
}

/** Goes to where a call can be settled: a decision, a conversation, or a thing on the map. then runs once the player is there. */
export function answer(item, then = () => {}) {
  if (away.visit(item, then)) return;
  const wagon = item.townId && game.state.units.find((u) => u.founding?.id === item.townId);
  const sel = item.findId ? { type: "find", id: item.findId } : unitOf(item.unitId) ? { type: "unit", id: item.unitId } : wagon ? { type: "unit", id: wagon.id }
    : agentOf(item.agentId) ? deskOf(item.agentId) : townOf(item.townId) && { type: "town", id: item.townId };
  away.map(() => {
    if (sel) select(sel, { fly: true });
    if (item.findId && item.type === "report") dismiss(item); // all of it is on the panel
    then();
  });
}
export async function dismiss(item) {
  game.state.attention = game.state.attention.filter((a) => a.id !== item.id);
  render();
  if (await dare("ack:" + item.id, () => post("ack", { id: item.id })) || game.state.attention.some((a) => a.id === item.id)) return;
  game.state.attention = [...game.state.attention, item]; // it still calls. The server sends only what has changed there
  render();
}
/** The town after or before the current one, in the order of the bar. */
export function neighbour(step) {
  const { towns } = game;
  if (!towns.length) return;
  const at = towns.findIndex((t) => t.id === game.sel?.id || same(t, placeOf(game.sel)));
  select({ type: "town", id: towns[(at < 0 ? (step > 0 ? 0 : towns.length - 1) : at + step + towns.length) % towns.length].id }, { fly: true });
}
