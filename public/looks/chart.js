// The map of the demo world in many manners. The plain ones are drawn here, in the plane of world.js. The rich ones are in
// atlas.js, on the painted land of the Strategic view, and "engraved" is that view itself.
import { TOWN_RADIUS, borders, center, disk, hash, hexAt, isWater, key, nearX, slot } from "/world.js";
import { withCapital } from "/capital.js";
import { settled } from "/city.js";
import { tradeRoutes } from "/motion.js";
import { Camera, gestures } from "/strategic/camera.js";
import { hexPath } from "/strategic/ink.js";
import { road, territories } from "/strategic/realm.js";
import { createView } from "/strategic.js";
import { townStep } from "/strategic/symbols.js";
import { ATLAS } from "./atlas.js";
import { free, hexes, isLand, once, round, tools } from "./drawing.js";
import { alpha, mix, on } from "./palettes.js";

const TAU = Math.PI * 2;
const still = matchMedia("(prefers-reduced-motion: reduce)");

// ---- What is on the map, the same for every manner

export function survey(world, state) {
  const whole = withCapital(state), cities = settled(state.cities), home = center(state.towns[0].q, state.towns[0].r);
  const owner = borders(world, whole.towns, cities), at = (h) => { const c = center(h.q, h.r); return { x: nearX(c.x, home.x), y: c.y }; };
  const number = new Map([...state.towns.map((t, n) => [t.id, n]), [whole.towns[0].id, 4]]); // in the order of the palettes
  const tiles = state.explored.map((k) => world.tiles.get(k)).map((t) => ({
    ...at(t), q: t.q, r: t.r, owner: owner.get(t.key), town: number.get(owner.get(t.key)) ?? -1, relief: t.relief, wood: t.feature === "forest" || t.feature === "jungle",
    kind: ["ocean", "ice"].includes(t.terrain) ? "sea" : isWater(t) ? "shore" : ["desert", "plains"].includes(t.terrain) ? "dry" : ["snow", "tundra"].includes(t.terrain) ? "cold" : "land",
  })).sort((a, b) => a.y - b.y || a.x - b.x);
  const lands = territories([...whole.towns, ...cities], owner).map((t) => ({ ...t, id: t.town.id, town: number.get(t.town.id) ?? -1 }));
  const works = state.towns.flatMap((t) => t.improvements.map((i) => ({ ...at(i), q: i.q, r: i.r, kind: i.kind, status: i.status, rests: i.rests, level: i.level, done: i.status === "done", town: number.get(t.id) })));
  const workers = state.towns.flatMap((t) => t.workers.map((w) => ({ ...at(w), kind: w.kind, town: number.get(t.id) })));
  const towns = whole.towns.map((t) => ({ ...at(t), id: t.id, name: t.name, capital: Boolean(t.capital), step: townStep(t), town: number.get(t.id) }));
  const routes = tradeRoutes(state, world).filter((r) => r.path?.length > 1), roads = routes.map((r) => road(world, r.path, []));
  const units = [...state.units.map((u) => ({ ...at(u), kind: u.type })), ...routes.slice(0, 1).map((r) => ({ ...at(r.path[Math.floor(r.path.length / 2)]), kind: "trader" }))]
    .filter((u) => !towns.some((t) => t.x === u.x && t.y === u.y)); // a town would be under one that just leaves it
  const known = new Set(state.explored), rivers = world.rivers.flatMap((path) => { // only as far as somebody has seen them
    const parts = [[]];
    for (const h of path) known.has(key(h.q, h.r)) ? parts.at(-1).push(h) : parts.at(-1).length && parts.push([]);
    return parts.filter((part) => part.length > 1).map((part) => { const { land, sea } = road(world, part, []); land.addPath(sea); return land; });
  });
  return { world, whole: { ...whole, cities }, home, tiles, lands, works, workers, towns, cities: cities.map((c) => ({ ...at(c), id: c.id, name: c.name })), units, roads, rivers, built: new Set(works.map((w) => w.x.toFixed(2) + w.y)) };
}
/** Three crowns for each wood, never at quite the same place. */
const crowns = (d, r) => once(d, "crowns" + r, () => {
  const path = new Path2D();
  for (const t of d.tiles) if (t.wood && free(d, t)) for (const n of [0, 1, 2]) {
    const a = n * 2.1 + hash(t.q, t.r, n) * 0.9;
    round(path, t.x + Math.cos(a) * 0.4, t.y + Math.sin(a) * 0.36, r * (0.8 + 0.45 * hash(t.q, t.r, n + 5)));
  }
  return path;
});
/** The two sides of each mountain, and its snow. */
const peaks = (d) => once(d, "peaks", () => {
  const lit = new Path2D(), dim = new Path2D(), snow = new Path2D();
  for (const t of d.tiles) if (t.relief === "mountain") for (const [dx, dy, k] of [[-0.3, 0.1, 0.72], [0.18, 0.34, 1]]) {
    const x = t.x + dx, y = t.y + dy;
    lit.addPath(new Path2D(`M${x - 0.62 * k} ${y + 0.22 * k}L${x} ${y - 0.85 * k}L${x + 0.08 * k} ${y + 0.22 * k}Z`));
    dim.addPath(new Path2D(`M${x + 0.62 * k} ${y + 0.22 * k}L${x} ${y - 0.85 * k}L${x + 0.08 * k} ${y + 0.22 * k}Z`));
    snow.addPath(new Path2D(`M${x} ${y - 0.85 * k}L${x + 0.21 * k} ${y - 0.49 * k}L${x + 0.06 * k} ${y - 0.55 * k}L${x - 0.06 * k} ${y - 0.42 * k}L${x - 0.21 * k} ${y - 0.49 * k}Z`));
  }
  return { lit, dim, snow };
});
const knolls = (d) => once(d, "knolls", () => {
  const path = new Path2D();
  for (const t of d.tiles) if (t.relief === "hills" && !t.wood && free(d, t)) path.addPath(new Path2D(`M${t.x - 0.5} ${t.y + 0.2}q.3-.5.62-.02M${t.x - 0.02} ${t.y + 0.36}q.24-.42.52 0`));
  return path;
});

const token = (g, u, fill, ink, edge) => { g.disc(u.x, u.y, 0.5, fill, edge, 0.09); g.sign(u.kind, u.x, u.y, ink, 0.62, 2.1); };

// ---- The manners. Each gets the context in the plane, the tools, what is on the map and the colours

const MANNERS = {
  /** White tiles on pale water, like a model of card. All the colour belongs to the towns. */
  plan(c, g, d, p, dark) {
    for (const [kind, size] of [["sea", 1.01], ["shore", 1.01]]) g.fill(hexes(d, kind + size, (t) => t.kind === kind, size, 0), p[kind]);
    const all = hexes(d, "plan", isLand, 0.955, 0.2);
    g.shaded(0.12, 0.05, dark ? "#00000080" : "#5a646c40", () => g.fill(all, p.land));
    for (const kind of ["dry", "cold"]) g.fill(hexes(d, "plan-" + kind, (t) => t.kind === kind, 0.955, 0.2), p[kind]);
    for (const r of d.rivers) g.line(r, p.shore, 0.2, 2);
    g.fill(crowns(d, 0.2), p.wood);
    g.line(knolls(d), p.rock, 0.07, 1.2);
    const { lit, dim } = peaks(d);
    g.fill(lit, mix(p.rock, p.land, 0.35));
    g.fill(dim, p.rock);
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      g.fill(t.area, alpha(color, dark ? 0.24 : 0.13));
      g.line(t.edge, color, 0.1, 2.5);
    }
    g.dashed([0.001, 0.24], () => d.roads.forEach((r) => { g.line(r.land, p.way, 0.1, 2.4); g.line(r.sea, p.way, 0.1, 2.4); }));
    for (const w of d.works) {
      const color = p.towns[w.town], tile = hexPath(0.66, 0.2, w.x, w.y);
      g.fill(tile, w.done ? color : p.raised);
      if (!w.done) g.line(tile, color, 0.07, 1.6);
      g.sign(w.kind, w.x, w.y, w.done ? on(color) : mix(color, p.ink, 0.25), 0.72);
    }
    for (const t of d.towns) {
      const color = p.towns[t.town];
      g.shaded(0.3, 0.1, "#00000040", () => g.disc(t.x, t.y, 0.9, p.land));
      g.disc(t.x, t.y, 0.78, color);
      g.sign("town", t.x, t.y, on(color), 1, 2);
    }
    for (const u of d.cities) token(g, { ...u, kind: "city" }, p.soft, p.bg, p.land);
    for (const u of d.units) token(g, u, p.ink, p.bg, p.land);
  },

  /** The land at night. What is lit is built. */
  lights(c, g, d, p, dark) {
    for (const kind of ["sea", "shore", "land", "dry", "cold"]) g.fill(hexes(d, kind + 1.01, (t) => t.kind === kind, 1.01, 0), p[kind]);
    g.fill(hexes(d, "lights-wood", (t) => t.wood, 1.01, 0), p.wood);
    g.line(hexes(d, "lights-grid", isLand, 1, 0), p.grid, 0.02, 0.8);
    const { lit, dim } = peaks(d);
    g.fill(lit, mix(p.rock, p.ink, 0.12));
    g.fill(dim, p.rock);
    for (const r of d.rivers) g.line(r, p.shore, 0.16, 1.6);
    c.globalCompositeOperation = dark ? "lighter" : "multiply";
    for (const t of d.towns) g.glow(t.x, t.y, 5.4, p.towns[t.town], dark ? 0.3 : 0.22);
    c.globalCompositeOperation = "source-over";
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      g.line(t.edge, alpha(color, 0.12), 0.62);
      g.line(t.edge, alpha(color, 0.24), 0.3);
      g.line(t.edge, color, 0.07, 1.8);
    }
    g.dashed([0.001, 0.19], () => d.roads.forEach((r) => { g.line(r.land, p.way, 0.085, 1.8); g.line(r.sea, alpha(p.way, 0.45), 0.07, 1.6); }));
    const lamps = (x, y, n, reach, seed, color) => {
      const some = new Path2D();
      for (let i = 0; i < n; i++) {
        const a = hash(i, seed, 1) * TAU, far = Math.sqrt(hash(i, seed, 2)) * reach;
        round(some, x + Math.cos(a) * far, y + Math.sin(a) * far * 0.82, 0.028 + 0.035 * hash(i, seed, 3));
      }
      g.fill(some, color);
    };
    d.works.forEach((w, n) => {
      const color = p.towns[w.town];
      if (w.done) {
        g.glow(w.x, w.y, 0.95, p.glow, dark ? 0.55 : 0.8);
        lamps(w.x, w.y, 12, 0.8, n + 40, alpha(p.glow, 0.85));
        g.disc(w.x, w.y, 0.47, p.glow);
        g.sign(w.kind, w.x, w.y, "#2a1a08", 0.62, 2.2);
      } else {
        g.disc(w.x, w.y, 0.47, p.bg, color, 0.055);
        g.sign(w.kind, w.x, w.y, color, 0.6, 2);
      }
    });
    d.towns.forEach((t, n) => {
      g.glow(t.x, t.y, 1.9, p.glow, 0.95);
      lamps(t.x, t.y, 70, 1.15, n + 7, dark ? "#fff3d8" : "#a35a00");
      g.disc(t.x, t.y, 0.62, dark ? "#fff6e2" : "#4a2a05");
      g.sign("town", t.x, t.y, dark ? "#2a1a08" : "#ffdf9f", 0.84, 2.1);
    });
    for (const u of d.cities) token(g, { ...u, kind: "city" }, p.ink, p.bg);
    for (const u of d.units) token(g, u, p.surface, p.ink, p.ink);
  },

  /** The kind of map a phone has: soft coasts, white roads, round pins. */
  shallows(c, g, d, p, dark) {
    const all = hexes(d, "all1.02", () => true, 1.02, 0), coast = hexes(d, "coast", isLand, 1.01, 0);
    g.fill(all, p.sea);
    c.save();
    c.clip(all);
    g.line(coast, mix(p.sea, p.shore, 0.45), 2);
    g.line(coast, p.shore, 1.15);
    g.line(coast, p.land, 0.34);
    c.restore();
    g.fill(coast, p.land);
    for (const kind of ["dry", "cold"]) {
      const some = hexes(d, kind + 0.95, (t) => t.kind === kind, 0.95, 0.3);
      g.fill(some, p[kind]);
      g.line(some, p[kind], 0.42);
    }
    for (const r of d.rivers) g.line(r, p.shore, 0.24, 2.4);
    g.line(hexes(d, "coast-grid", isLand, 1, 0), alpha(p.grid, dark ? 0.45 : 0.6), 0.03, 0.8);
    g.fill(crowns(d, 0.4), p.wood);
    g.fill(crowns(d, 0.2), mix(p.wood, dark ? p.land : "#ffffff", 0.22));
    g.line(knolls(d), mix(p.rock, p.land, 0.2), 0.09, 1.4);
    const { lit, dim, snow } = peaks(d);
    g.fill(lit, mix(p.rock, "#ffffff", dark ? 0.12 : 0.4));
    g.fill(dim, p.rock);
    g.fill(snow, "#ffffff");
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      g.fill(t.area, alpha(color, dark ? 0.22 : 0.15));
      g.line(t.edge, dark ? p.bg : "#ffffff", 0.26, 5);
      g.line(t.edge, color, 0.13, 2.6);
    }
    for (const r of d.roads) {
      g.line(r.land, alpha(p.ink, 0.16), 0.27, 4);
      g.line(r.land, p.way, 0.18, 2.8);
      g.dashed([0.16, 0.2], () => g.line(r.sea, p.way, 0.1, 2));
    }
    for (const w of d.works) {
      const color = p.towns[w.town];
      g.shaded(0.16, 0.07, "#06212a50", () => g.disc(w.x, w.y, 0.56, "#ffffff"));
      if (w.done) g.disc(w.x, w.y, 0.47, color);
      else g.disc(w.x, w.y, 0.49, null, color, 0.07);
      g.sign(w.kind, w.x, w.y, w.done ? on(color) : mix(color, "#141216", 0.3), 0.62, 2.1);
    }
    for (const t of d.towns) houses(g, t.x, t.y, p.towns[t.town], "#ffffff", "#cfd9dc", 1.12);
    for (const u of d.cities) token(g, { ...u, kind: "city" }, "#ffffff", "#141216", p.soft);
    for (const u of d.units) token(g, u, p.ink, p.bg, "#ffffff");
  },

  /** A town is its colour, tile by tile. Water is only dots. */
  mosaic(c, g, d, p, dark) {
    const ink = "#141216";
    const dots = once(d, "dots", () => { const path = new Path2D(); for (const t of d.tiles) if (!isLand(t)) round(path, t.x, t.y, t.kind === "sea" ? 0.13 : 0.24); return path; });
    g.fill(dots, p.shore);
    for (const kind of ["land", "dry", "cold"]) g.fill(hexes(d, "mosaic-" + kind, (t) => t.kind === kind && t.town < 0 && !t.wood && t.relief !== "mountain", 0.92, 0.36), p[kind]);
    g.fill(hexes(d, "mosaic-wood", (t) => t.wood && t.town < 0 && t.relief !== "mountain", 0.92, 0.36), p.wood);
    g.fill(hexes(d, "mosaic-rock", (t) => t.relief === "mountain" && t.town < 0, 0.92, 0.36), p.rock);
    p.towns.forEach((color, n) => {
      g.fill(hexes(d, "mosaic" + n, (t) => t.town === n && isLand(t), 0.94, 0.36), color);
      g.fill(hexes(d, "mosaic-w" + n, (t) => t.town === n && isLand(t) && (t.wood || t.relief === "mountain"), 0.94, 0.36), mix(color, ink, 0.16));
      g.line(hexes(d, "mosaic-s" + n, (t) => t.town === n && !isLand(t), 0.7, 0.3), color, 0.06, 1.4);
    });
    g.fill(crowns(d, 0.17), alpha(dark ? "#ffffff" : ink, 0.2));
    const { lit, dim } = peaks(d);
    g.fill(lit, alpha(dark ? "#ffffff" : ink, 0.22));
    g.fill(dim, alpha(dark ? "#ffffff" : ink, 0.36));
    g.dashed([0.001, 0.3], () => d.roads.forEach((r) => { g.line(r.land, p.bg, 0.26, 5); g.line(r.land, p.way, 0.15, 3); g.line(r.sea, p.way, 0.15, 3); }));
    for (const w of d.works) {
      const color = p.towns[w.town], tile = hexPath(0.94, 0.36, w.x, w.y);
      g.fill(tile, w.done ? mix(color, "#ffffff", 0.32) : dark ? mix(color, ink, 0.72) : mix(color, "#ffffff", 0.78));
      g.sign(w.kind, w.x, w.y, w.done ? ink : dark ? mix(color, "#ffffff", 0.2) : mix(color, ink, 0.5), 0.9, 2.2);
    }
    for (const t of d.towns) {
      g.fill(hexPath(1.24, 0.46, t.x, t.y), p.bg);
      g.fill(hexPath(1.12, 0.42, t.x, t.y), ink);
      g.sign("town", t.x, t.y, p.towns[t.town], 1.2, 2);
    }
    for (const u of d.cities) token(g, { ...u, kind: "city" }, "#ffffff", ink, p.bg);
    for (const u of d.units) token(g, u, "#ffffff", ink, p.bg);
  },

  /** A map for walking: the height of the land in lines, houses as they stand. */
  contours(c, g, d, p) {
    const all = hexes(d, "all1.02", () => true, 1.02, 0), coast = hexes(d, "coast", isLand, 1.01, 0);
    g.fill(all, p.sea);
    c.save();
    c.clip(all);
    for (const w of [1.9, 1.35, 0.85]) { g.line(coast, mix(p.shore, p.ink, 0.1), w); g.line(coast, p.sea, w - 0.05); }
    g.line(coast, p.ink, 0.24);
    g.line(coast, p.land, 0.19);
    c.restore();
    g.fill(coast, p.land);
    const dry = hexes(d, "dry0.95", (t) => t.kind === "dry", 0.95, 0.3);
    g.fill(dry, p.dry);
    g.line(dry, p.dry, 0.42);
    g.fill(crowns(d, 0.62), p.wood);
    c.save();
    c.clip(coast);
    const { thin, thick } = once(d, "heights", () => heights(d));
    g.line(thin, alpha(p.rock, 0.62), 0.025, 0.8);
    g.line(thick, alpha(p.rock, 0.95), 0.045, 1.3);
    c.restore();
    for (const r of d.rivers) g.line(r, mix(p.shore, "#1d6f8a", 0.45), 0.09, 1.5);
    for (const r of d.roads) { g.line(r.land, p.ink, 0.17, 3); g.line(r.land, p.raised, 0.1, 1.8); g.dashed([0.14, 0.14], () => g.line(r.sea, p.ink, 0.04, 1.2)); }
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      g.fill(t.area, alpha(color, 0.09));
      g.line(t.edge, alpha(color, 0.22), 0.34);
      g.dashed([0.42, 0.16, 0.05, 0.16], () => g.line(t.edge, color, 0.085, 2));
    }
    for (const w of d.works) {
      const color = p.towns[w.town];
      g.disc(w.x, w.y, 0.52, w.done ? color : p.raised);
      if (!w.done) g.dashed([0.12, 0.1], () => g.disc(w.x, w.y, 0.52, null, color, 0.06));
      g.sign(w.kind, w.x, w.y, w.done ? on(color) : mix(color, p.ink, 0.3), 0.6, 1.9);
    }
    d.towns.forEach((t, n) => {
      const plots = once(d, "plots" + n, () => {
        const path = new Path2D();
        const turn = new DOMMatrix().translate(t.x, t.y).rotate(18 - 9 * n);
        for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { // streets at right angles, and the edge as it grew
          const x = i * 0.24, y = j * 0.21, far = Math.hypot(x, y);
          if (far < 0.46 || far > 0.98 - 0.2 * hash(i, j, n) || hash(i, j, n + 9) < 0.14) continue;
          const w = 0.06 + 0.04 * hash(i, j, n + 3), k = 0.05 + 0.03 * hash(i, j, n + 5);
          path.addPath(new Path2D(`M${x - w} ${y - k}H${x + w}V${y + k}H${x - w}Z`), turn);
        }
        return path;
      });
      g.disc(t.x, t.y, 1.14, alpha(p.raised, 0.75));
      g.fill(plots, p.ink);
      g.disc(t.x, t.y, 0.4, p.towns[t.town], p.raised, 0.1);
      g.sign("town", t.x, t.y, on(p.towns[t.town]), 0.5, 2.3);
    });
    for (const u of d.cities) token(g, { ...u, kind: "city" }, p.raised, p.ink, p.ink);
    for (const u of d.units) token(g, u, p.ink, p.bg, p.raised);
  },
};

/** A town as a few houses on a round of its own colour, the tallest in the middle. */
function houses(g, x, y, color, wall, dim, k = 1) {
  const deep = mix(color, "#141216", 0.34), roof = mix(color, "#141216", 0.06);
  g.shaded(0.16, 0.06, "#00000059", () => g.disc(x, y, 0.98 * k, "#ffffff"));
  g.disc(x, y, 0.88 * k, mix(color, "#ffffff", 0.58));
  for (const [dx, foot, w, high, up] of [[-0.42, 0.1, 0.2, 0.3, 0.3], [0.42, 0.1, 0.2, 0.3, 0.3], [0, 0.28, 0.25, 0.68, 0.42], [-0.36, 0.52, 0.2, 0.26, 0.28], [0.36, 0.52, 0.2, 0.26, 0.28]]) {
    const m = x + dx * k, low = y + foot * k, top = low - high * k, half = w * k, turn = m + half * 0.35;
    g.fill(new Path2D(`M${m - half} ${top}H${turn}V${low}H${m - half}Z`), wall);
    g.fill(new Path2D(`M${turn} ${top}H${m + half}V${low}H${turn}Z`), dim);
    g.fill(new Path2D(`M${m - half - 0.05 * k} ${top + 0.02 * k}L${m - half * 0.2} ${top - up * k}L${turn} ${top + 0.02 * k}Z`), roof);
    g.fill(new Path2D(`M${turn} ${top + 0.02 * k}L${m - half * 0.2} ${top - up * k}L${m + half + 0.05 * k} ${top + 0.02 * k}Z`), deep);
  }
}
/** Lines of equal height, by marching over a grid. The height is a soft sum of the tiles around a point. */
function heights(d) {
  const { grid } = d.world, STEP = 0.2, REACH = disk(0, 0, 2).map(([q, r]) => ({ q, r, ...center(q, r) }));
  const xs = d.tiles.map((t) => t.x), ys = d.tiles.map((t) => t.y), x0 = Math.min(...xs) - 1, y0 = Math.min(...ys) - 1;
  const w = Math.ceil((Math.max(...xs) + 1 - x0) / STEP), h = Math.ceil((Math.max(...ys) + 1 - y0) / STEP), field = new Float32Array(w * h);
  const tall = (t) => (!t || isWater(t) ? -0.35 : t.relief === "mountain" ? 1.5 : t.relief === "hills" ? 0.72 : 0.16) + (t && !isWater(t) ? 0.22 * hash(t.q, t.r, 91) : 0);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = x0 + i * STEP, y = y0 + j * STEP, at = hexAt(x, y), c = center(at.q, at.r), dx = nearX(c.x, x) - x, dy = c.y - y;
      let sum = 0, all = 0;
      for (const o of REACH) {
        const n = slot(at.q + o.q, at.r + o.r), k = Math.exp(-((dx + o.x) ** 2 + (dy + o.y) ** 2) * 0.62);
        sum += k * tall(grid[n]);
        all += k;
      }
      field[j * w + i] = sum / all;
    }
  const thin = new Path2D(), thick = new Path2D();
  for (let n = 1; n <= 11; n++) {
    const level = n * 0.115, path = n % 4 ? thin : thick;
    for (let j = 0; j < h - 1; j++)
      for (let i = 0; i < w - 1; i++) {
        const a = field[j * w + i] - level, b = field[j * w + i + 1] - level, e = field[(j + 1) * w + i + 1] - level, f = field[(j + 1) * w + i] - level;
        if (a > 0 === b > 0 && b > 0 === e > 0 && e > 0 === f > 0) continue;
        const cut = [];
        if (a > 0 !== b > 0) cut.push([i + a / (a - b), j]);
        if (b > 0 !== e > 0) cut.push([i + 1, j + b / (b - e)]);
        if (e > 0 !== f > 0) cut.push([i + f / (f - e), j + 1]);
        if (f > 0 !== a > 0) cut.push([i, j + a / (a - f)]);
        for (let k = 0; k + 1 < cut.length; k += 2) {
          path.moveTo(x0 + cut[k][0] * STEP, y0 + cut[k][1] * STEP);
          path.lineTo(x0 + cut[k + 1][0] * STEP, y0 + cut[k + 1][1] * STEP);
        }
      }
  }
  return { thin, thick };
}

// ---- The chart on the page

const SPAN = 14.5, NEAREST = 7, FARTHEST = 44;
/**
 * @param el where it goes. Its size is taken as it stands on the screen, also when the page shows it smaller
 * @param {{ placed?: (project: (x:number, y:number) => {x:number, y:number}, scale:number) => void, touch?: boolean, at?: number, span?: number }} options
 * at: how far down the first town stands, from 0 to 1
 */
export function createChart(el, d, { placed = () => {}, touch = true, at = 0.5, span = SPAN, tap = () => {} } = {}) {
  const canvas = document.createElement("canvas"), camera = new Camera({ q: 0, r: 0 }, () => still.matches);
  let manner = null, colors = null, mode = "light", view = null, frame = 0, last = 0, factor = 1, homed = false;
  const box = document.createElement("div");
  box.className = "chart-ground";
  box.append(canvas);
  el.prepend(box);
  const c = canvas.getContext("2d", { alpha: false });
  function home() {
    camera.set({ x: d.home.x, y: d.home.y + ((0.5 - at) * camera.height) / (camera.width / span), span }, false);
  }
  function hold() {
    camera.span = Math.min(FARTHEST, Math.max(NEAREST, camera.span));
    camera.x = Math.min(d.home.x + 26, Math.max(d.home.x - 26, camera.x));
    camera.y = Math.min(d.home.y + 26, Math.max(d.home.y - 22, camera.y));
  }
  const project = (x, y) => ({ x: ((x - camera.x) * camera.scale + camera.width / 2) / factor, y: ((y - camera.y) * camera.scale + camera.height / 2) / factor });
  // The land is painted on a sheet that is larger than the view. A finger only moves the sheet, so every manner follows it at once.
  const MARGIN = touch ? 0.3 : 0, sharpness = () => Math.min(2, devicePixelRatio || 1);
  let sheet = null, settles = 0, here = {};
  function paint(t, busy) {
    const dpr = sharpness(), s = camera.scale * dpr, it = sheet?.canvas ?? document.createElement("canvas"), on = it.getContext("2d", { alpha: false });
    const w = Math.round(canvas.width * (1 + 2 * MARGIN)), h = Math.round(canvas.height * (1 + 2 * MARGIN));
    if (it.width !== w || it.height !== h) [it.width, it.height] = [w, h];
    on.setTransform(1, 0, 0, 1, 0, 0);
    on.fillStyle = colors.fog;
    on.fillRect(0, 0, w, h);
    const ox = Math.round(w / 2 - camera.x * s), oy = Math.round(h / 2 - camera.y * s); // whole pixels, or the painted land is blurred
    on.setTransform(s, 0, 0, s, ox, oy);
    on.lineCap = on.lineJoin = "round";
    const g = tools(on, s, dpr), dark = mode === "dark";
    let coming = false;
    if (ATLAS[manner]) coming = ATLAS[manner](on, g, d, colors, dark, { scale: s, ox, oy, dpr, moving: busy, zooming: false, width: w, height: h });
    else MANNERS[manner](on, g, d, colors, dark);
    sheet = { canvas: it, x: (w / 2 - ox) / s, y: (h / 2 - oy) / s, s, stale: false, coming, at: t };
  }
  /** Whether the sheet reaches over all of the view at a size of k. */
  function covers(s, k) {
    const spare = (size, all, off) => off * s + size / 2 <= (all / 2) * k + 1;
    return spare(canvas.width, sheet.canvas.width, Math.abs(camera.x - sheet.x)) && spare(canvas.height, sheet.canvas.height, Math.abs(camera.y - sheet.y));
  }
  function draw(t) {
    frame = 0;
    const moving = camera.step(Math.min(64, t - last || 16));
    last = t;
    if (touch) hold();
    if (!view && manner && manner !== "engraved") { // that one draws itself
      const busy = camera.x !== here.x || camera.y !== here.y; // the hand moves it, or it glides
      here = { x: camera.x, y: camera.y };
      const s = camera.scale * sharpness(), sized = sheet && Math.abs(s / sheet.s - 1) < 0.001;
      // The painted land comes in squares. What is still missing is added at once while the map rests, and now and then while it moves.
      const adds = sheet?.coming && sized && (!busy || t - sheet.at > 120);
      if (!sheet || sheet.stale || adds || !covers(s, s / sheet.s) || (!sized && !moving && settles && t > settles)) paint(t, busy);
      if (sheet.coming) wake();
      const k = s / sheet.s, w = sheet.canvas.width * k, h = sheet.canvas.height * k;
      const x = canvas.width / 2 + (sheet.x - camera.x) * s - w / 2, y = canvas.height / 2 + (sheet.y - camera.y) * s - h / 2;
      if (Math.abs(k - 1) < 0.001) {
        settles = 0;
        c.drawImage(sheet.canvas, Math.round(x), Math.round(y));
      } else { // another size: the old sheet, stretched, until the fingers rest
        if (!settles || moving) settles = t + 90;
        c.drawImage(sheet.canvas, x, y, w, h);
        wake();
      }
    }
    placed(project, camera.scale / factor);
    if (moving) wake();
  }
  const wake = () => { if (!frame && box.clientWidth) frame = requestAnimationFrame(draw); };
  function resize() {
    const { width, height } = box.getBoundingClientRect();
    if (!width || !height) return;
    const dpr = sharpness();
    factor = width / box.clientWidth;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    camera.resize(width, height);
    if (!homed || !touch) home();
    homed = true;
    if (sheet) sheet.stale = true;
    cancelAnimationFrame(frame);
    draw(performance.now()); // a canvas with a new size is empty until it is drawn
  }
  new ResizeObserver(resize).observe(box);
  const seen = () => { const at = view.getCamera(); camera.span = at.span; camera.x = nearX(at.x, d.home.x); camera.y = at.y; };
  /** The town that somebody meant who tapped there. */
  function picked({ x, y }) {
    const [far, town] = d.towns.map((t) => [Math.hypot(t.x - nearX(x, t.x), t.y - y), t]).sort((a, b) => a[0] - b[0])[0];
    if (far < TOWN_RADIUS) tap(town);
  }
  if (touch) {
    canvas.style.touchAction = "none";
    gestures(canvas, camera, { move() {}, leave() {}, changed: wake, command() {}, pick(x, y) { picked(camera.toPlane(x, y)); } });
  }
  return {
    set(next, paint, light) {
      [manner, colors, mode] = [next, paint, light];
      if (!homed) resize(); // where the map begins depends on the room it has
      if ((next === "engraved") !== Boolean(view)) {
        if (view) {
          view.destroy();
          view = null;
        } else {
          const it = createView(box, d.world, { onFrame() { if (!view) return; seen(); placed(project, camera.scale / factor); }, onPick: (hex) => picked(center(hex.q, hex.r)) });
          it.setState(d.whole);
          it.start();
          it.setCamera({ x: camera.x, y: camera.y, span: camera.span }, { animate: false });
          view = it;
        }
        canvas.hidden = Boolean(view);
      }
      if (view) return;
      if (sheet) sheet.stale = true;
      if (canvas.width > 1) wake();
    },
    refit: resize,
    /** For one that nobody moves: what it shows. */
    frame(to) {
      if (at === to.at && span === to.span) return;
      ({ at, span } = to);
      if (homed) resize();
    },
    zoom(k) {
      if (view) return view.zoomBy(k);
      camera.zoomTo(k);
      wake();
    },
    home() {
      const to = { x: d.home.x, y: d.home.y + ((0.5 - at) * camera.height) / (camera.width / span), span };
      if (view) return view.setCamera(to);
      camera.set(to, true);
      wake();
    },
    go(t) {
      const to = { x: t.x, y: t.y + ((0.5 - at) * camera.height) / camera.scale };
      if (view) return view.setCamera(to);
      camera.set(to, true);
      wake();
    },
  };
}
