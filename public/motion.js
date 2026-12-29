// Where every moving piece is right now. Both map views draw what this returns,
// so a settler or a caravan stays in place when the player switches views.
import { CITY_COLOR, ENVOY_SPEED } from "./city.js";
import { oldPath } from "./old-world.js";
import { center, distance, findPath, isWater, key, nearX, slot } from "./world.js";

const WORKER_SPEED = 0.35; // hexes per second
const TRADER_SPEED = 0.6;
export const TRADE_ACTIVE_MS = 30 * 60 * 1000;

const paths = new Map();
let pathWorld;
export function route(world, a, b) {
  if (pathWorld !== world) {
    paths.clear();
    pathWorld = world;
  }
  const id = key(a.q, a.r) + ">" + key(b.q, b.r);
  if (!paths.has(id)) {
    const back = paths.get(key(b.q, b.r) + ">" + key(a.q, a.r));
    const kept = (h) => world.heritage[slot(h.q, h.r)];
    const prior = !back && kept(a) && kept(b) ? oldPath(a, b) : null;
    const intact = prior?.every((h, i) => kept(h) && (!i || distance(prior[i - 1], h) === 1));
    paths.set(id, back ? [...back].reverse() : intact ? prior : findPath(world, a, b));
  }
  return paths.get(id);
}

/** Point at distance d (in hexes) along a path. Crosses the seam without a jump. */
function along(world, path, d) {
  const i = Math.max(0, Math.min(Math.floor(d), path.length - 2));
  const a = center(path[i].q, path[i].r), b = center(path[i + 1].q, path[i + 1].r);
  const t = Math.max(0, Math.min(1, d - i));
  const dx = nearX(b.x, a.x) - a.x, dy = b.y - a.y;
  const under = path[t < 0.5 ? i : i + 1];
  return {
    x: a.x + dx * t, y: a.y + dy * t, heading: Math.atan2(dy, dx),
    afloat: isWater(world.tiles.get(key(under.q, under.r))),
  };
}
const still = (world, h) => ({
  ...center(h.q, h.r), heading: Math.PI / 2, afloat: isWater(world.tiles.get(key(h.q, h.r))),
});

const tradeCache = new WeakMap();
/** One entry per pair of towns that ever traded. path is null when nothing connects them. */
export function tradeRoutes(state, world) {
  const cached = tradeCache.get(state);
  if (cached?.world === world) return cached.routes;
  const routes = new Map(), towns = new Map(state.towns.map((t) => [t.id, t]));
  for (const t of state.trades ?? []) {
    const from = towns.get(t.from), to = towns.get(t.to);
    if (!from || !to || from === to) continue;
    const [a, b] = from.founded <= to.founded ? [from, to] : [to, from];
    const id = a.id + ":" + b.id;
    const r = routes.get(id) || { id, a, b, count: 0, last: 0, latest: null, path: route(world, a, b) };
    r.count++;
    if (t.at >= r.last) {
      r.last = t.at;
      r.latest = t;
    }
    routes.set(id, r);
  }
  const all = [...routes.values()];
  tradeCache.set(state, { world, routes: all });
  return all;
}

const cityCache = new WeakMap();
/** One entry for every city state on the map with the town that talks to it: { city, town, path }. path is null when nothing connects them. */
export function cityRoutes(state, world) {
  if (cityCache.get(state)?.world === world) return cityCache.get(state).routes;
  const routes = (state.cities ?? []).flatMap((city) => {
    const town = city.q === null ? null : state.towns.find((t) => t.id === city.townId);
    return town ? [{ city, town, path: route(world, town, city) }] : [];
  });
  cityCache.set(state, { world, routes });
  return routes;
}

/**
 * x is within one world width of the canonical range. Views place it with nearX.
 * afloat means it is on water right now and should be drawn as a boat.
 * @returns {{id:string,type:'settler'|'scout'|'worker'|'trader'|'envoy',townId:string|null,color:string,
 *  x:number,y:number,heading:number,moving:boolean,afloat:boolean,status:string,kind?:string,
 *  q:number,r:number,ref:object}[]}
 */
export function movers(state, world, now = Date.now()) {
  const out = [];
  for (const u of state.units) {
    const legs = (u.path?.length || 0) - 1;
    const d = legs > 0 ? ((now - u.movedAt) / u.moveMs) * legs : 0;
    const moving = legs > 0 && d < legs;
    out.push({
      id: u.id, type: u.type, townId: u.fromTown, color: u.color,
      ...(moving ? along(world, u.path, d) : still(world, u)),
      moving, status: u.founding ? "founding" : u.study ? u.agent.status : u.exploring ? "exploring" : u.plan ? "travelling" : "ready",
      q: u.q, r: u.r, ref: u,
    });
  }
  for (const town of state.towns)
    for (const w of town.workers) {
      const path = route(world, town, w);
      const d = ((now - w.startedAt) / 1000) * WORKER_SPEED;
      const moving = path?.length > 1 && d < path.length - 1;
      out.push({
        id: w.id, type: "worker", townId: town.id, color: town.color, kind: w.kind,
        ...(moving ? along(world, path, d) : still(world, w)),
        moving, status: w.status, q: w.q, r: w.r, ref: w,
      });
    }
  for (const t of tradeRoutes(state, world)) {
    if (!t.path || t.path.length < 2 || now - t.last > TRADE_ACTIVE_MS) continue;
    // Back and forth, with a short stop at each town.
    const legs = t.path.length - 1, rest = 1.5, loop = 2 * (legs + rest);
    const d = (Math.max(0, now - t.last) / 1000) * TRADER_SPEED % loop;
    const outbound = d < legs + rest;
    const from = t.latest.from === t.a.id ? outbound : !outbound;
    const step = Math.min(legs, outbound ? d : d - legs - rest);
    out.push({
      id: "trade:" + t.id, type: "trader", townId: t.latest.from, color: (from ? t.a : t.b).color,
      ...along(world, from ? t.path : route(world, t.b, t.a), step),
      moving: step < legs, status: "trading", q: t.a.q, r: t.a.r, ref: t,
    });
  }
  // One way for one message, and then it is gone.
  for (const { city, town, path } of cityRoutes(state, world)) for (const trip of city.trips) {
    const d = ((now - trip.at) / 1000) * ENVOY_SPEED;
    if (!(path?.length > 1) || d < 0 || d >= path.length - 1) continue;
    out.push({
      id: "envoy:" + trip.id, type: "envoy", townId: town.id, color: CITY_COLOR,
      ...along(world, trip.out ? path : route(world, city, town), d),
      moving: true, status: "travelling", q: city.q, r: city.r, ref: { city, town, out: trip.out },
    });
  }
  return out;
}
