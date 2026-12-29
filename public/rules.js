// How time passes. The server and the demo run the same turn.
//
// A turn moves every travelling piece one leg. While anything is travelling
// the clock ends turns by itself; the player can end one sooner or skip a
// whole journey. When nothing travels, time waits for the player.
import { TOWN_RADIUS, disk, distance, findPath, key, neighbors, parse, passable } from "./world.js";

export const TURN_MS = 20000;
export const UNITS = {
  // Half as far again as when the world was 64 tiles around, so that crossing it takes as long as it did.
  settler: { name: "Settler", moves: 3, sight: 2 },
  scout: { name: "Scout", moves: 6, sight: 3 },
};
export const TOWN_SIGHT = 5;
const LEG_MS = 4000; // a skipped journey is still seen, just quickly

export const travelling = (u) => u.plan?.length > 1 || (u.exploring && !u.stuck);
export const turnsLeft = (u) =>
  u.plan?.length > 1 ? Math.ceil((u.plan.length - 1) / UNITS[u.type].moves) : 0;

function reveal(world, state, q, r, radius, known = new Set(state.explored)) {
  for (const [a, b] of disk(q, r, radius)) {
    const k = key(a, b);
    if (world.tiles.has(k) && !known.has(k)) {
      known.add(k);
      state.explored.push(k);
    }
  }
}
export const revealTown = (world, state, town) => reveal(world, state, town.q, town.r, TOWN_SIGHT);
export const revealFind = (world, state, find) => reveal(world, state, find.q, find.r, TOWN_RADIUS);

/** Tiles someone can see right now. Explored tiles outside it are remembered, not watched. */
export function visible(world, state) {
  const out = new Set();
  const look = (q, r, n) => {
    for (const [a, b] of disk(q, r, n)) if (world.tiles.has(key(a, b))) out.add(key(a, b));
  };
  for (const t of state.towns) look(t.q, t.r, TOWN_SIGHT);
  for (const u of state.units) look(u.q, u.r, UNITS[u.type].sight);
  return out;
}

/** Nearest reachable tile that borders the unknown, away from where other scouts are headed. */
function frontier(world, state, unit) {
  const known = new Set(state.explored);
  const taken = state.units.filter((u) => u !== unit && u.exploring && u.plan?.length).map((u) => u.plan.at(-1));
  const seen = new Set([key(unit.q, unit.r)]);
  let ring = [key(unit.q, unit.r)], fallback = null;
  while (ring.length) {
    const next = [];
    for (const k of ring) {
      const [q, r] = parse(k);
      for (const [a, b] of neighbors(q, r)) {
        const n = key(a, b);
        if (seen.has(n) || !passable(world.tiles.get(n))) continue;
        seen.add(n);
        if (!known.has(n)) {
          const goal = { q: a, r: b };
          if (taken.every((t) => distance(t, goal) > 6)) return goal;
          fallback ||= goal;
        } else next.push(n);
      }
    }
    ring = next;
  }
  return fallback;
}

/** Plans a journey. Returns false when there is no way there. */
export function sendUnit(world, unit, to) {
  const plan = findPath(world, unit, to);
  if (!plan) return false;
  unit.plan = plan;
  unit.exploring = false;
  return true;
}

function step(world, state, unit, moves, now) {
  const leg = unit.plan.slice(0, moves + 1), known = new Set(state.explored);
  for (const h of leg) reveal(world, state, h.q, h.r, UNITS[unit.type].sight, known);
  Object.assign(unit, { q: leg.at(-1).q, r: leg.at(-1).r, path: leg, movedAt: now, moveMs: LEG_MS });
  unit.plan = unit.plan.slice(leg.length - 1);
  if (unit.plan.length < 2) unit.plan = null;
}

/** Finishes a journey at once. */
export function skipJourney(world, state, unit, now) {
  if (unit.plan?.length > 1) step(world, state, unit, unit.plan.length, now);
}

/** Ends the current turn. */
export function endTurn(world, state, now) {
  state.turn++;
  state.turnAt = now;
  for (const u of state.units) {
    if (u.exploring && !u.plan) {
      const goal = frontier(world, state, u);
      u.stuck = !goal;
      if (goal) u.plan = findPath(world, u, goal);
    }
    if (u.plan?.length > 1) step(world, state, u, UNITS[u.type].moves, now);
  }
}

/** Ends every turn whose time has run out. Returns whether anything changed. */
export function runClock(world, state, now) {
  if (!state.units.some(travelling)) return false;
  let ended = 0;
  while (now - state.turnAt >= TURN_MS && ended < 400 && state.units.some(travelling)) {
    endTurn(world, state, state.turnAt + TURN_MS);
    ended++;
  }
  return ended > 0;
}

/** A journey begun after a long quiet spell starts with a full turn, not a backlog. */
export function wakeClock(state, now) {
  if (!state.units.some(travelling)) state.turnAt = now;
}
