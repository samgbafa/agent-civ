// The chancellor's city. The office keeps its name and its place. Whatever draws, lists or divides land gets it as a town like any other.
import { CITY_DISTANCE, MIN_TOWN_DISTANCE, TOWN_RADIUS, center, disk, distance, habitable, key, nearX } from "./world.js";
import { cityRoutes, tradeRoutes } from "./motion.js";

export const CAPITAL_COLOR = "#7d1f43"; // no town has it, and it shows on sand, grass and snow
export const CAPITAL_NAME = "The Capital";

/** The office with all that a town has. built: nobody builds there, so it stands at the size of a grown town and stays so. */
const asTown = (c) => ({ ...c, ...c.capital, color: CAPITAL_COLOR, charter: c.summary, regions: [], workers: [], improvements: [], built: 9, capacity: { used: 0, max: 0 } });
/** The capital as a town, or null. */
export const capitalOf = ({ chancellor }) => (chancellor?.capital ? asTown(chancellor) : null);
/** The state for the map: the capital is the first of the towns. In the state itself `towns` are those that can be given work. */
export function withCapital(state) {
  if (!state.chancellor) return state;
  const chancellor = asTown(state.chancellor);
  return { ...state, chancellor, towns: chancellor.capital ? [chancellor, ...state.towns] : state.towns };
}
/** Whether the capital has no place, or something else stands too close to it. */
export const isCrowded = (capital, others) => !capital || others.some((o) => distance(o, capital) < MIN_TOWN_DISTANCE);

/** Free land closest to where the capital was, or else to the middle of the towns. Existing regions, roads and pieces keep their places. */
export function capitalSite(world, state, cities = state.cities ?? []) {
  const { towns } = state, was = state.chancellor?.capital, anchor = center((towns[0] ?? world.start).q, (towns[0] ?? world.start).r);
  const middle = was ? center(was.q, was.r) : towns.length ? towns.reduce((sum, t) => {
    const p = center(t.q, t.r);
    sum.x += nearX(p.x, anchor.x) / towns.length;
    sum.y += p.y / towns.length;
    return sum;
  }, { x: 0, y: 0 }) : anchor;
  const claims = [...towns, ...state.units.flatMap((u) => u.founding ? [u.plan?.at(-1) ?? u.founding] : []), ...state.finds.filter((f) => !f.prepared?.blocked)];
  const routes = { towns, cities, trades: state.trades ?? [] };
  const roads = [...tradeRoutes(routes, world), ...cityRoutes(routes, world)].flatMap((r) => r.path ?? []);
  const occupied = [...state.units, ...state.units.flatMap((u) => u.plan ?? [])];
  let best = null, score = Infinity;
  for (const tile of world.tiles.values()) {
    if (!habitable(tile)) continue;
    const p = center(tile.q, tile.r), cost = (nearX(p.x, middle.x) - middle.x) ** 2 + (p.y - middle.y) ** 2;
    if (cost >= score || claims.some((t) => distance(t, tile) <= TOWN_RADIUS + 2) || cities.some((c) => c.q !== null && distance(c, tile) < CITY_DISTANCE) || occupied.some((t) => distance(t, tile) < 3) || roads.some((t) => distance(t, tile) < 2)) continue;
    if (disk(tile.q, tile.r, 1).some(([q, r]) => !habitable(world.tiles.get(key(q, r))))) continue;
    best = { q: tile.q, r: tile.r };
    score = cost;
  }
  return best;
}
