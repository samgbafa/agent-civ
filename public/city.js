// What the server, the demo and both views know of a city state: somebody outside whom one of the player's towns talks to.
import { CITY_DISTANCE, distance, findLand, habitable, key } from "./world.js";

/** What one can be, with the sign that stands on its label. */
export const SIGNS = { bot: "Somebody’s assistant", people: "People", service: "A service" };
/** White stone and slate. No town has these colours. */
export const CITY_COLOR = "#565470";
export const ENVOY_SPEED = 0.35; // hexes per second. It walks once for a message, and then it is gone
const NEAR = 6; // hexes to the town that talks to it
/** Those that have a place on the map, with what sets their land apart from that of a town. */
export const settled = (cities) => (cities ?? []).filter((c) => Number.isInteger(c.q)).map((c) => ({ ...c, color: CITY_COLOR, apart: CITY_DISTANCE }));
/** Which of three cities stands there. It comes from the ID alone, so it never changes. */
export const shapeOf = ({ id }) => ["dome", "spire", "steps"][[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 3];

/**
 * Free land for one: explored, on nobody's ground, near its town and away from the others. The same world gives the same place. Null when there is none.
 * @param land { claims, towns, finds, explored, cities }. claims: towns, also those on their way
 */
export function cityPlace(world, { claims, towns, finds, explored, cities }, home) {
  const researched = findLand(world, towns, finds), built = new Set(towns.flatMap((t) => t.improvements.map((i) => key(i.q, i.r))));
  let best = null, cost = Infinity;
  for (const k of explored) {
    const t = world.tiles.get(k);
    if (!habitable(t) || researched.has(k) || built.has(k)) continue;
    const gaps = claims.filter((c) => c !== home).map((c) => distance(c, t)), other = Math.min(9, ...gaps), away = distance(home ?? world.start, t);
    if (Math.min(away, other) < CITY_DISTANCE || cities.some((c) => distance(c, t) < CITY_DISTANCE)) continue;
    const mine = 3 * Math.abs(away - NEAR) - other + (t.relief === "flat" ? 0 : 1) + (t.feature ? 1 : 0);
    if (mine < cost) [best, cost] = [t, mine];
  }
  return best && { q: best.q, r: best.r };
}
