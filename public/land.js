// The land: continents laid out by hand, their coasts and climates by noise, and the old world kept in its place.
import {
  COLS, DIRS, NORTH, Queue, ROWS, SEED, WEST, center, hash, isWater, slot, unpack, worldNoise,
} from "./world.js";
import { oldClimate, oldGround, oldRivers } from "./old-world.js";

/** Continents as ovals: column and row of the middle, how far they reach, and how much they lean. */
const LANDS = [
  [1, -5, 18, 15, 0.1], [-7, 6, 12, 8, 0], // north of the old homeland
  [31, -5, 15, 15, -0.15], [28, 10, 12, 12, 0.2], // the east, down to the cape
  [-40, 9, 21, 13, 0.15], [-37, 25, 17, 11, -0.1], // the west
  [-39, -17, 20, 9, -0.1], // the north-west
  [12, -22, 20, 4.5, 0], [-36, 35, 17, 3.5, 0], [8, 36, 9, 2, 0], // cold shores
  [-20, 19, 2.5, 2.5, 0.4], [-15, -21, 3, 2, 0], [47, -2, 2, 3, 0.5], [44, 14, 4, 3, -0.4], [40, 28, 2, 1.5, 0], // islands
];
const SEAS = [
  [-37, 13, 6, 4, 0.5], [4, 0, 5, 4, -0.3], [32, 3, 5, 3.5, 0.9], [-44, -16, 4, 2.5, 0.3], [-34, 26, 3, 2, 0], // inland
  [-15.5, 12, 2.6, 13, 0.25], [-20, -16, 2, 12, 0.15], [18, -1, 2, 19, 0.12], [20, -20, 2.2, 8, 0.2], // between the continents
  [-38, -6, 22, 1.6, 0.1], [2, -16.5, 20, 1.5, 0.02], [47, 6, 1.6, 24, 0.1], [42, 3, 6, 1.4, 0.2],
  [-14, 1, 6, 2.5, 0], [-57, 10, 6, 2.5, 0.3], [-28, 20, 5, 1.6, -0.4], [40, 17, 4, 2, 0], // gulfs
];
/** Mountain ranges, as lines through columns and rows. */
const RANGES = [
  [[-12, -12], [-9, -4], [-8, 4], [-5, 12]], [[8, -12], [11, -6], [12, 3]],
  [[37, -14], [39, -4], [36, 6], [31, 14], [27, 19]], [[22, -10], [25, -3]],
  [[-53, 3], [-48, 9], [-47, 18], [-42, 27], [-36, 31]], [[-27, 3], [-25, 11], [-28, 19]],
  [[-54, -18], [-45, -15], [-36, -18], [-28, -14]],
];
const LEVEL = 0.07; // raises all of the land out of the sea
const BLEND = 5; // how many tiles the kept ground reaches into the new

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The short way round the world. */
const short = (d) => (d > COLS / 2 ? d - COLS : d < -COLS / 2 ? d + COLS : d);
/** 1 in the middle of the nearest oval, 0 on its rim, below zero outside. */
function inside(ovals, c, r) {
  let best = 99;
  for (let i = 0; i < ovals.length; i++) {
    const o = ovals[i], dx = short(c - o[0]), dy = r - o[1];
    const a = (dx - o[4] * dy) / o[2], b = (dy + o[4] * dx) / o[3], d = a * a + b * b;
    if (d < best) best = d;
  }
  return 1 - Math.sqrt(best);
}
/** How many tiles to the nearest range. */
function toRange(c, r) {
  let best = 9999;
  for (const range of RANGES)
    for (let i = 1; i < range.length; i++) {
      const a = range[i - 1], b = range[i], x = short(c - a[0]), y = r - a[1], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.min(1, Math.max(0, (x * dx + y * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, (x - dx * t) ** 2 + (y - dy * t) ** 2);
    }
  return Math.sqrt(best);
}
/** What the climate of a kind of ground is like: heat, moisture. */
const CLIMATE = { snow: [0.12, 0.5], tundra: [0.27, 0.5], desert: [0.8, 0.34], plains: [0.62, 0.46], grass: [0.6, 0.58] };

/** @param {string} land more ground of the old world to keep, as pack() writes it: what a player had seen beyond the usual */
export function generate(land = "") {
  const grid = [], beside = [], kept = new Uint8Array(COLS * ROWS);
  for (let r = NORTH; r < NORTH + ROWS; r++)
    for (let c = WEST; c < WEST + COLS; c++) {
      const q = c - Math.floor(r / 2), old = oldGround(q, r);
      const keep = old?.kept ? old : null;
      kept[grid.length] = Boolean(keep);
      grid.push({
        q, r, key: q + "," + r, terrain: keep?.terrain ?? "ocean", relief: keep?.relief ?? "flat",
        feature: keep?.feature ?? null, dry: keep?.dry ?? false, river: keep?.river ?? false, elevation: 0, moisture: 0,
      });
      const around = [];
      for (const [a, b] of DIRS) {
        const i = slot(q + a, r + b);
        if (i >= 0) around.push(i);
      }
      beside.push(around);
    }

  // Near the kept ground, the new is like it: land meets land, and a desert goes on as one.
  const pull = new Float64Array(grid.length), like = [0, 1, 2, 3].map(() => new Float64Array(grid.length));
  for (const [i, t] of grid.entries()) {
    if (!kept[i] || beside[i].every((n) => kept[n])) continue;
    const wet = isWater(t), [heat, moist] = CLIMATE[t.terrain] ?? [0, 0];
    for (let a = -BLEND; a <= BLEND; a++)
      for (let b = Math.max(-BLEND, -a - BLEND); b <= Math.min(BLEND, -a + BLEND); b++) {
        const n = slot(t.q + a, t.r + b);
        if (n < 0 || kept[n]) continue;
        const far = (Math.abs(a) + Math.abs(b) + Math.abs(a + b)) / 2, w = (1 - far / (BLEND + 1)) ** 3 / far;
        pull[n] += w;
        like[0][n] += wet ? -w : w;
        if (wet) continue;
        like[1][n] += w;
        like[2][n] += w * heat;
        like[3][n] += w * moist;
      }
  }

  for (const [i, t] of grid.entries()) {
    if (kept[i]) continue;
    const { q, r } = t, { x, y } = center(q, r);
    const lat = Math.abs((2 * (r - NORTH)) / (ROWS - 1) - 1); // 0 at the equator, 1 at the poles
    const c = q + r / 2 + 9 * (worldNoise(x, y, 13, SEED + 7, 3) - 0.5) + 3 * (worldNoise(x, y, 44, SEED + 8, 2) - 0.5);
    const d = r + 8 * (worldNoise(x, y, 13, SEED + 17, 3) - 0.5) + 3 * (worldNoise(x, y, 44, SEED + 18, 2) - 0.5);
    const near = Math.min(1, pull[i] * 1.6), pulled = near * (like[0][i] / (pull[i] || 1));
    const rough = worldNoise(x, y, 19, SEED + 23, 3) - 0.5;
    let height = LEVEL + 0.34 * Math.max(-0.6, Math.min(0.6, inside(LANDS, c, d))) + 0.8 * rough + 0.22 * (worldNoise(x, y, 60, SEED + 29, 2) - 0.5) - 0.6 * smooth(-0.15, 0.4, inside(SEAS, c, d));
    height = height * (1 - near) + 0.3 * pulled - 0.5 * smooth(0.93, 1, lat);
    if (beside[i].some((n) => kept[n] && grid[n].terrain === "lake")) height = 1;
    if (beside[i].some((n) => kept[n] && grid[n].terrain === "ocean")) height = -1;

    const mild = like[1][i] ? near * Math.min(1, (2 * like[1][i]) / pull[i]) : 0;
    const wet = 0.5 + 1.25 * (worldNoise(x, y, 19, SEED + 53, 3) - 0.5), belt = 0.16 * smooth(0.16, 0.3, lat) * (1 - smooth(0.42, 0.56, lat)) - 0.1 * (1 - smooth(0.05, 0.2, lat));
    const moist = (wet - belt) * (1 - mild) + mild * ((like[3][i] || 0) / (like[1][i] || 1) + 0.6 * (wet - 0.5));
    const heat = (1 - lat * 0.95 + 0.3 * (worldNoise(x, y, 23, SEED + 71, 2) - 0.5)) * (1 - mild) + mild * ((like[2][i] || 0) / (like[1][i] || 1));
    t.moisture = moist;
    t.dry = moist < 0.5;
    t.elevation = 0;
    if (height < 0) {
      t.terrain = lat > 0.975 || (lat > 0.9 && hash(q, r, SEED + 2) > (0.98 - lat) * 11) ? "ice" : "ocean";
      continue;
    }
    const range = toRange(c, d) - 1.6 * (worldNoise(x, y, 50, SEED + 31, 2) - 0.5), roll = hash(q, r, SEED + 5);
    const knoll = 1 - Math.abs(2 * worldNoise(x, y, 21, SEED + 37, 2) - 1);
    const crag = Math.max(0.75 * smooth(2.6, 0.3, range), 0.7 * smooth(0.86, 1, knoll)) + 0.35 * roll;
    t.relief = crag > 0.86 && height > 0.02 ? "mountain" : crag > 0.52 ? "hills" : "flat";
    t.terrain = heat < 0.2 ? "snow" : heat < 0.33 ? "tundra" : heat > 0.56 && moist < 0.4 ? "desert" : moist < 0.49 ? "plains" : "grass";
    t.elevation = Math.min(1, height + (t.relief === "mountain" ? 0.5 : t.relief === "hills" ? 0.2 : 0));
    const luck = hash(q, r, SEED + 11), woods = worldNoise(x, y, 30, SEED + 91, 2) + 0.35 * (moist - 0.5) + 0.3 * (luck - 0.5);
    if (t.relief === "mountain") continue;
    if (t.terrain === "desert") t.feature = t.relief === "flat" && luck > 0.95 ? "oasis" : null;
    else if (t.terrain !== "snow" && woods > 0.54) t.feature = heat > 0.82 && t.terrain === "grass" ? "jungle" : "forest";
    else if (t.terrain === "grass" && t.relief === "flat" && luck > 0.95) t.feature = "marsh";
  }

  // Small bodies of water cut off from the sea are lakes, and the smallest specks of land are none.
  const seen = new Set();
  for (const first of grid.keys()) {
    if (seen.has(first)) continue;
    const wet = isWater(grid[first]), body = [first];
    seen.add(first);
    for (const i of body)
      for (const n of beside[i])
        if (isWater(grid[n]) === wet && !seen.has(n)) {
          seen.add(n);
          body.push(n);
        }
    if (body.some((i) => kept[i])) continue;
    if (wet && body.length < 9) for (const i of body) grid[i].terrain = "lake";
    if (!wet && body.length < 2) Object.assign(grid[first], { terrain: "ocean", relief: "flat", feature: null, elevation: 0 });
  }
  const shore = (i) => {
    if (!kept[i] && grid[i].terrain === "ocean" && beside[i].some((n) => !isWater(grid[n]))) grid[i].terrain = "coast";
  };
  for (const i of grid.keys()) shore(i);

  const rivers = [...oldRivers(), ...flow(grid, beside, kept)];
  if (land) {
    // Laid over the finished land, so that nothing else in it moves.
    for (const k of unpack(land)) {
      const i = slot(...k.split(",").map(Number)), { kept: _, ...old } = oldGround(grid[i].q, grid[i].r) ?? {};
      if (!old.terrain) continue;
      Object.assign(grid[i], old);
      kept[i] = 1;
    }
    for (const i of grid.keys()) shore(i);
  }
  for (let i = 0; i < grid.length; i++) if (kept[i]) Object.assign(grid[i], oldClimate(grid[i].q, grid[i].r, grid[i]));
  const courses = rivers.flatMap((path) => whole(path, grid));
  return { grid, tiles: new Map(grid.map((t) => [t.key, t])), heritage: kept, rivers: courses, land, start: { q: -6, r: 23 } };
}

/** The parts of a river that are there. The land can end it early, where other ground was laid over it. */
function whole(path, grid) {
  const parts = [[]];
  for (const h of path) {
    const t = grid[slot(h.q, h.r)], part = parts.at(-1);
    if (t?.river || (part.length && isWater(t))) part.push({ q: t.q, r: t.r });
    if (!t?.river && part.length) parts.push([]);
  }
  return parts.filter((part) => part.length > 1);
}

/** Lets the rain run down to the sea. Where enough of it comes together is a river. Marks its tiles, returns the courses. */
function flow(grid, beside, kept) {
  const far = new Float64Array(grid.length).fill(Infinity), down = new Int32Array(grid.length).fill(-1);
  const open = new Queue(), done = new Uint8Array(grid.length);
  // Few places on a coast are good for a mouth, so that waters meet on the way there.
  for (const [i, t] of grid.entries()) if (isWater(t) && t.terrain !== "ice") {
    const { x, y } = center(t.q, t.r);
    far[i] = 110 * Math.abs(worldNoise(x, y, 26, SEED + 43, 2) - 0.5) + 8 * hash(t.q, t.r, SEED + 9);
    open.push(far[i], i);
  }
  const steep = grid.map((t, i) => {
    if (kept[i] || isWater(t)) return Infinity;
    const { x, y } = center(t.q, t.r), valley = Math.abs(2 * worldNoise(x, y, 17, SEED + 41, 2) - 1);
    return 0.4 + 9 * valley + hash(t.q, t.r, SEED + 9) + (t.relief === "mountain" ? 6 : t.relief === "hills" ? 1.5 : 0);
  });
  while (open.size) {
    const i = open.pop();
    if (done[i]) continue;
    done[i] = 1;
    for (const n of beside[i]) {
      const d = far[i] + steep[n];
      if (d >= far[n]) continue;
      far[n] = d;
      down[n] = i;
      open.push(d, n);
    }
  }
  const wet = { grass: 1.1, plains: 0.8, tundra: 0.7, snow: 0.6, desert: 0.3 };
  const rain = grid.map((t) => (t.relief === "mountain" ? 2.4 : t.relief === "hills" ? 1.3 : wet[t.terrain] ?? 0));
  const land = [...grid.keys()].filter((i) => down[i] >= 0).sort((a, b) => far[b] - far[a]);
  for (const i of land) rain[down[i]] += rain[i];
  const fed = new Set();
  const runs = (i) => rain[i] > 8 && grid[i].relief !== "mountain";
  for (const i of land) if (runs(i)) fed.add(down[i]);
  const paths = [];
  for (const source of land) {
    if (!runs(source) || fed.has(source) || grid[source].river) continue;
    const path = [source];
    for (let i = source; !isWater(grid[i]); ) {
      path.push((i = down[i]));
      if (grid[i].river) break;
    }
    if (path.length < 4 && isWater(grid[path.at(-1)])) continue;
    for (const i of path) if (!isWater(grid[i])) grid[i].river = true;
    paths.push(path.map((i) => ({ q: grid[i].q, r: grid[i].r })));
  }
  return paths;
}
