// What the player's screen knows: the world, the latest state, what is selected,
// and what the next click on the map would do.
import { bestSites, borders, canSettle, findNear, findPath, generate, key, site } from "/world.js";
import { UNITS, turnsLeft, visible } from "/rules.js";
import { protectChoices } from "./choice-gesture.js";
import { withCapital } from "/capital.js";
import { settled } from "/city.js";

export const demo = new URLSearchParams(location.search).get("demo");
let land = demo === null ? undefined : "", world = null, map, seen, owner, built;
export const game = {
  get world() { return world ?? (land === undefined ? null : (world = generate(land))); },
  state: null,
  /** {type:'town'|'unit'|'agent'|'trader'|'find'|'visits'|'city', id} | {type:'tile', q, r} | {type:'trades'} | {type:'messages'} | {type:'recordings'} | null */
  sel: null,
  /** {type:'move', id} | null. A settler without orders aims by itself. */
  aim: null,
  spot: null, // where the selected settler is asked to found its town
  hover: null,
  cursor: null, // keyboard position on the map
  touch: false,
  away: false, // the player is with the governors, and the map is out of sight
  talk: null, // the agent whose conversation is open there
  explored: new Set(),
  /** The state as the map has it. towns: the capital is the first of them, and state.towns are those that can be given work. cities: city states that have a place. */
  get map() { return (map ??= { ...withCapital(game.state), cities: settled(game.state.cities) }); },
  get towns() { return game.map.towns; },
  get seen() { return (seen ??= visible(game.world, game.map)); },
  get owner() { return (owner ??= borders(game.world, game.towns, cities())); },
  get built() {
    if (!built) {
      built = new Map();
      for (const town of game.state.towns) for (const i of town.improvements) built.set(key(i.q, i.r), { town, improvement: i });
    }
    return built;
  },
  rev: 0,
  line: null, // connection status, including 'chart' when this page needs reloading
  said: "", // the same in words
  restarts: false, // the line is down because the app is restarting
  asOf: null, // from when the state is, on this device's clock
  isKept: false, // it comes from this device, and the server has not answered yet
  failed: false, // the server did not answer the last time
};

/**
 * For a page that asks for something of its own. When nobody answered (or the session was over), it keeps noAnswer(error), and asks again once
 * mayAskAgain says so: when the page has heard from the server since. So it stands still without a connection, and comes back by itself.
 */
export const noAnswer = (error) => (error.status && error.status !== 401 ? null : { asOf: game.asOf });
export const mayAskAgain = (lost) => Boolean(lost) && lost.asOf !== game.asOf;

let queued = false;
const painters = [];
export const choiceGestures = protectChoices(document, window, render, (card) => document.dispatchEvent(new CustomEvent("choice-moved", { detail: { card } })));
export const onRender = (fn) => painters.push(fn);
export function render() {
  if (queued || choiceGestures.held()) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    if (game.state && !choiceGestures.held()) for (const paint of painters) paint();
  });
}

let charted = null;
export function receive(state) {
  // Remember which land to make, but don't draw it for someone opening the feed.
  land ??= state.land ?? "";
  game.state = state;
  if (state.explored !== charted) game.explored = new Set((charted = state.explored));
  map = seen = owner = built = null;
  render();
}

export const townOf = (id) => game.towns.find((t) => t.id === id);
export const unitOf = (id) => game.state.units.find((u) => u.id === id);
/** City states that stand on the map. A server from before them has none. */
export const cities = () => game.map.cities;
export const cityOf = (id) => game.state.cities?.find((c) => c.id === id);
export const cityAt = (hex) => cities().find((c) => c.q === hex.q && c.r === hex.r);
export const findOf = (id) => game.state.finds.find((f) => f.id === id);
export const advisorOf = (id) => game.state.advisors.find((a) => a.id === id);
/** The player's chancellor, under the one ID that his office has. A server from before has none. */
export const chancellorOf = (id) => (id === "chancellor" && game.map.chancellor) || undefined;
/** A town, or the chancellor's office: whatever has somebody who can be renamed, replaced or moved to another model. */
export const seatOf = (id) => townOf(id) ?? chancellorOf(id);
/** The researched area a hex lies in, unless a town already holds that land. */
export const findAround = (hex) => (game.owner.has(key(hex.q, hex.r)) ? undefined : findNear(game.state.finds, hex));
export const townAt = (hex) => game.towns.find((t) => same(t, hex));
/** The town or city state that owns a tile. */
export const ownerAt = (hex) => { const id = game.owner.get(key(hex.q, hex.r)); return townOf(id) ?? cities().find((c) => c.id === id); };
export const tileAt = (hex) => game.world.tiles.get(key(hex.q, hex.r));
export const same = (a, b) => !!a && !!b && a.q === b.q && a.r === b.r;
/** An agent and where it stands: { agent, place, town, governs } or, for a scout, { agent, place, unit }. An advisor and the chancellor stand nowhere: { agent, advisor }, { agent, chancellor }. */
export function agentOf(id) {
  const { chancellor } = game.map, before = chancellor?.formerGovernors.find((g) => g.id === id);
  if (chancellor && id && chancellor.governor.id === id) return { agent: chancellor.governor, chancellor };
  if (before) return { agent: { ...before, title: before.name, status: "gone", permissions: [] }, chancellor, former: true };
  for (const town of game.state.towns) {
    if (town.governor?.id === id) return { agent: town.governor, place: town, town, governs: true };
    const agent = town.workers.find((w) => w.id === id);
    if (agent) return { agent, place: agent, town, governs: false };
    const former = town.formerGovernors?.find((g) => g.id === id);
    if (former) return { agent: { ...former, title: former.name, status: "gone", permissions: [] }, place: town, town, former: true };
  }
  const unit = game.state.units.find((u) => u.agent?.id && u.agent.id === id);
  if (unit) return { agent: unit.agent, place: unit, unit };
  const advisor = game.state.advisors.find((a) => a.agent.id && a.agent.id === id);
  return advisor ? { agent: advisor.agent, advisor } : null;
}
/** What to select to speak to an agent: a governor is spoken to through its town, and an advisor by its own ID. */
export function deskOf(id) {
  const found = agentOf(id);
  return found && (found.chancellor && !found.former ? { type: "chancellor", id: "chancellor" } : found.advisor ? { type: "advisor", id: found.advisor.id } : found.governs ? { type: "town", id: found.town.id } : { type: "agent", id });
}
/** Whether somebody is looking at this page. */
export const present = () => !document.hidden && document.hasFocus();
/** Whom a message is for. A governor goes by the name it has now, also in what this device wrote down before. */
export function addressee(m) {
  const to = agentOf(m.to);
  return to?.advisor?.name ?? (to?.governs || to?.chancellor ? to.agent.name : m.name);
}
export const attentionFor = (test) => game.state.attention.filter(test);

/** Towns that stand, and places promised to settlers on the road. */
export const claims = () => [
  ...game.towns,
  ...game.state.units.filter((u) => u.founding).map((u) => ({ id: u.founding.id, name: u.founding.name, ...(u.plan?.at(-1) || { q: u.q, r: u.r }) })),
];

/** What a new town has to keep away from. */
export const taken = () => [...claims(), ...cities()];

/** The unit that a click on the map would give an order to. */
export function aiming() {
  if (game.aim) return game.aim;
  const unit = game.sel?.type === "unit" && unitOf(game.sel.id);
  return unit?.type === "settler" && !unit.founding ? { type: "found", id: unit.id } : null;
}

function memo(sign, make) {
  let last, value;
  return (...args) => {
    const now = sign(...args);
    if (now !== last) {
      value = make(...args);
      last = now;
    }
    return value;
  };
}
const claimed = () => taken().map((c) => key(c.q, c.r)).join();
export const sitesFor = memo(
  (u) => [key(u.q, u.r), game.explored.size, claimed()].join(";"),
  (u) => bestSites(game.world, taken(), game.explored, u).map((s) => ({ ...s, turns: journey(u, s)?.turns })).filter((s) => s.turns != null),
);

const journeys = new Map();
/** The way for a unit to a hex and how many turns it takes, or null. */
export function journey(unit, hex) {
  const id = [unit.type, key(unit.q, unit.r), key(hex.q, hex.r)].join(">");
  if (!journeys.has(id)) {
    if (journeys.size > 400) journeys.clear();
    const path = findPath(game.world, unit, hex);
    journeys.set(id, path && { path, turns: turnsLeft({ type: unit.type, plan: path }) });
  }
  return journeys.get(id);
}

/** What the current order would do at a hex: { ok, reason, path?, turns?, site? }. */
export function consider(aim, hex) {
  const unit = unitOf(aim.id), known = game.explored.has(key(hex.q, hex.r));
  if (aim.type === "found") {
    if (!known) return { ok: false, reason: "Nobody has seen this place yet" };
    const can = canSettle(game.world, taken(), hex);
    if (!can.ok) return can;
  }
  const way = journey(unit, hex);
  if (!way) return { ok: false, reason: known ? "No way to get there" : "Unknown land" };
  return { ok: true, reason: "", ...way, site: aim.type === "found" ? site(game.world, taken(), hex) : null };
}
export const unitName = (u) => UNITS[u.type].name;

const LAND = { ice: "Pack ice", ocean: "Open sea", coast: "Coast", lake: "Lake", grass: "Grassland", plains: "Plains", desert: "Desert", tundra: "Tundra", snow: "Snow" };
export function landName(tile) {
  if (tile.relief === "mountain") return "Mountain";
  const name = LAND[tile.terrain] + (tile.relief === "hills" ? " hills" : "");
  const extra = [tile.feature && { forest: "forest", jungle: "jungle", marsh: "marsh", oasis: "an oasis" }[tile.feature], tile.river && "a river"].filter(Boolean);
  return extra.length ? name + " with " + extra.join(" and ") : name;
}
