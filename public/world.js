// Shared rules of the world: hex math, terrain, borders, settling, placement.
// Pure ES module. The server, both map views and the HUD all import it.
// Pointy-top hexes, circumradius 1, axial (q, r). Plane is x right, y south.
// The world is a cylinder: walking COLS tiles east brings you back. Every tile
// has one canonical key, and plane x repeats every WIDTH.
import { generate } from "./land.js";
import { oldName } from "./old-world.js";

export { generate };

const SQ3 = Math.sqrt(3);
export const COLS = 106;
export const ROWS = 66;
// The first column and row are not 0: when the map grew, the tiles that were there kept their names. See old-world.js.
export const WEST = -59;
export const NORTH = -28;
export const WIDTH = SQ3 * COLS;
export const HEIGHT = 1.5 * (ROWS - 1);
/** Plane x of the first column, and plane y of the first row and the last. */
export const LEFT = SQ3 * WEST;
export const TOP = 1.5 * NORTH;
export const BOTTOM = TOP + HEIGHT;
export const SEED = 1;
export const MAX_WORKERS = 10;
export const TOWN_RADIUS = 3;
export const MIN_TOWN_DISTANCE = 4;
/** A city state has its own tile and the ring around it, and never more. New towns stay so far away that their land can't reach it. */
export const CITY_RADIUS = 1;
export const CITY_DISTANCE = CITY_RADIUS + TOWN_RADIUS + 1;

export const KINDS = {
  workshop: { name: "Workshop", work: "features and implementation" },
  theater: { name: "Theater", work: "design, frontend and websites" },
  library: { name: "Library", work: "documentation and writing" },
  observatory: { name: "Observatory", work: "research and investigation" },
  watchtower: { name: "Watchtower", work: "review, testing and security" },
  aqueduct: { name: "Aqueduct", work: "infrastructure, CI and deployment" },
  granary: { name: "Granary", work: "data, storage and migrations" },
  market: { name: "Market", work: "product, billing and growth" },
  farm: { name: "Farm", work: "maintenance, upgrades and chores" },
  monument: { name: "Monument", work: "releases and milestones" },
};

export const TOWN_COLORS = [
  "#c8402f", "#2f7fc1", "#e0a526", "#7b4bb0", "#2a9d7c",
  "#d9713c", "#3b4fa0", "#b8437a", "#6f8f2f", "#4aa3b5",
];

/** How many tiles a hex lies east of the first column, 0 to COLS - 1. */
export const column = (q, r) => ((((q + Math.floor(r / 2) - WEST) % COLS) + COLS) % COLS);
/** Canonical q for a row. */
export const wrapQ = (q, r) => column(q, r) + WEST - Math.floor(r / 2);
/** Where a hex stands in world.grid and in every map with one cell per tile, row by row. -1 beyond the poles. */
export const slot = (q, r) => (r < NORTH || r >= NORTH + ROWS ? -1 : (r - NORTH) * COLS + column(q, r));
export const key = (q, r) => wrapQ(q, r) + "," + r;
export const parse = (k) => k.split(",").map(Number);
export const center = (q, r) => ({ x: SQ3 * (q + r / 2), y: 1.5 * r });
/** The copy of plane coordinate x closest to ref. */
export const nearX = (x, ref) => x + Math.round((ref - x) / WIDTH) * WIDTH;
export const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
/** Corner i and i+1 bound the edge that faces DIRS[i]. */
export const corner = (q, r, i) => {
  const c = center(q, r);
  const a = (Math.PI / 180) * (60 * i - 30);
  return { x: c.x + Math.cos(a), y: c.y + Math.sin(a) };
};
export const neighbors = (q, r) => DIRS.map(([a, b]) => [wrapQ(q + a, r + b), r + b]);
export function distance(a, b) {
  const dr = a.r - b.r, dq = wrapQ(a.q, a.r) - wrapQ(b.q, b.r);
  let best = Infinity;
  for (const turn of [-COLS, 0, COLS])
    best = Math.min(best, (Math.abs(dq + turn) + Math.abs(dr) + Math.abs(dq + turn + dr)) / 2);
  return best;
}

/** Canonical hex under a plane point. */
export function hexAt(x, y) {
  const r = (2 / 3) * y;
  const q = x / SQ3 - r / 2;
  let rq = Math.round(q), rr = Math.round(r);
  const rs = Math.round(-q - r);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs + q + r);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return { q: wrapQ(rq, rr) + 0, r: rr + 0 };
}

export function disk(q, r, n) {
  const out = [];
  for (let a = -n; a <= n; a++)
    for (let b = Math.max(-n, -a - n); b <= Math.min(n, -a + n); b++)
      out.push([wrapQ(q + a, r + b), r + b]);
  return out;
}

/** Stable pseudo-random number in [0, 1) for integer coordinates. */
export function hash(a, b = 0, c = 0) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Smooth value noise. With a period, x repeats after that many lattice cells. */
export function noise(x, y, seed = SEED, period = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const west = period ? ((xi % period) + period) % period : xi, east = west + 1 === period ? 0 : west + 1;
  const a = hash(west, yi, seed), b = hash(east, yi, seed);
  const c = hash(west, yi + 1, seed), d = hash(east, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, seed = SEED, octaves = 4, period = 0) {
  let sum = 0, amp = 0.5, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x, y, seed + i * 101, period);
    total += amp;
    amp /= 2;
    x *= 2;
    y *= 2;
    period *= 2;
  }
  return sum / total;
}
/** Noise over the plane that joins up across the seam. cells = lattice cells around the world. */
export const worldNoise = (x, y, cells, seed = SEED, octaves = 4) =>
  fbm((x / WIDTH) * cells, (y / WIDTH) * cells, seed, octaves, cells);

const WATER = new Set(["ice", "ocean", "coast", "lake"]);
export const isWater = (t) => WATER.has(t?.terrain);
/** Land a town or an improvement can stand on. */
export const habitable = (t) => !!t && !isWater(t) && t.relief !== "mountain";
/** Units walk on land and cross open water by boat. */
export const passable = (t) => !!t && t.terrain !== "ice" && t.relief !== "mountain";

/**
 * @typedef {{q:number,r:number,key:string,
 *  terrain:'ice'|'ocean'|'coast'|'lake'|'grass'|'plains'|'desert'|'tundra'|'snow',
 *  relief:'flat'|'hills'|'mountain', feature:null|'forest'|'jungle'|'marsh'|'oasis',
 *  elevation:number, moisture:number, dry:boolean, river:boolean}} Tile
 */
export function canSettle(world, towns, hex) {
  const t = world.tiles.get(key(hex.q, hex.r));
  if (!t) return { ok: false, reason: "Beyond the edge of the map" };
  if (!habitable(t)) return { ok: false, reason: t.relief === "mountain" ? "Mountains cannot hold a town" : "Towns need land" };
  const near = towns.find((c) => distance(c, hex) < (c.apart ?? MIN_TOWN_DISTANCE));
  if (near) return { ok: false, reason: "Too close to " + near.name };
  return { ok: true, reason: "" };
}

/** Appraises a place for a town: { score 0-100, stars 0-3, reasons:[string] }. */
export function site(world, towns, hex) {
  if (!canSettle(world, towns, hex).ok) return { score: 0, stars: 0, reasons: [] };
  const tile = ([q, r]) => world.tiles.get(key(q, r));
  const here = tile([hex.q, hex.r]);
  const near = disk(hex.q, hex.r, TOWN_RADIUS).map(tile).filter(Boolean);
  const beside = neighbors(hex.q, hex.r).map(tile);
  const count = (test) => near.filter(test).length;
  const free = count((t) => habitable(t) && !towns.some((c) => distance(c, t) <= TOWN_RADIUS)) - 1;
  const green = count((t) => t.terrain === "grass" || t.terrain === "plains");
  const frozen = count((t) => t.terrain === "snow" || t.terrain === "tundra");
  const peaks = count((t) => t.relief === "mountain");
  const fresh = here.river || beside.some((t) => t?.terrain === "lake");
  const port = beside.some((t) => t?.terrain === "coast");
  const reasons = ["Room for " + free + " buildings"];
  if (fresh) reasons.push("Fresh water");
  if (port) reasons.push("Harbor");
  if (here.relief === "hills") reasons.push("High ground");
  if (peaks) reasons.push("Mountains nearby");
  const score = Math.round(Math.max(0, Math.min(100,
    free * 1.5 + green * 0.5 - frozen * 0.8 + (fresh ? 16 : 0) + (port ? 9 : 0) +
    (here.relief === "hills" ? 5 : 0) + Math.min(peaks, 3) * 2)));
  return { score, stars: score >= 86 ? 3 : score >= 72 ? 2 : score >= 52 ? 1 : 0, reasons };
}

/** The best explored places for a town near a unit, spread apart, best first. */
export function bestSites(world, towns, explored, from, limit = 5, range = 14) {
  const known = new Set(explored);
  const all = [];
  for (const [q, r] of disk(from.q, from.r, range)) {
    if (!known.has(key(q, r))) continue;
    const s = site(world, towns, { q, r });
    if (s.stars) all.push({ q, r, ...s, value: s.score - distance(from, { q, r }) });
  }
  all.sort((a, b) => b.value - a.value);
  const out = [];
  for (const s of all) {
    if (out.length === limit) break;
    if (out.every((o) => distance(o, s) >= MIN_TOWN_DISTANCE)) out.push(s);
  }
  return out;
}

// ---- Finds: areas a scout has researched. A town founded inside one starts with its notes.

export const FIND_COLOR = "#f1e6c8";
/** The find whose area holds a hex. Areas never overlap. */
export const findNear = (finds, hex) => finds.find((f) => !f.prepared?.blocked && distance(f, hex) <= TOWN_RADIUS);
export const findFits = (world, towns, finds, hex) =>
  canSettle(world, towns, hex).ok && finds.every((f) => distance(f, hex) > 2 * TOWN_RADIUS);
/** The best explored place for a find, near its scout or near the existing towns. */
export function findPlace(world, towns, finds, explored, from) {
  if (Array.isArray(from)) {
    let best = null, score = -Infinity;
    for (const k of explored) {
      const h = world.tiles.get(k);
      if (!h || !findFits(world, towns, finds, h) || towns.some((t) => t.improvements?.some((i) => key(i.q, i.r) === k))) continue;
      const appraisal = site(world, towns, h);
      if (!appraisal.stars) continue;
      const value = appraisal.score - 2 * from.reduce((d, anchor) => Math.min(d, distance(anchor, h)), Infinity);
      if (value > score) [best, score] = [h, value];
    }
    return best && { q: best.q, r: best.r };
  }
  for (const range of [14, COLS / 2]) {
    const spot = bestSites(world, towns, explored, from, Infinity, range).find((s) => findFits(world, towns, finds, s));
    if (spot) return { q: spot.q, r: spot.r };
  }
  return null;
}
/** Map of tile key to find id. Land that a town or a city state holds stays with it. */
export function findLand(world, towns, finds, cities) {
  const held = borders(world, towns, cities), out = new Map();
  for (const f of finds.filter((f) => !f.prepared?.blocked))
    for (const [q, r] of disk(f.q, f.r, TOWN_RADIUS)) {
      const k = key(q, r);
      if (world.tiles.has(k) && !held.has(k)) out.set(k, f.id);
    }
  return out;
}

/** Lowest number first, and of equal ones the first that came. */
export class Queue {
  #items = [];
  #count = 0;
  get size() {
    return this.#items.length;
  }
  push(cost, what) {
    const items = this.#items, item = { cost, turn: this.#count++, what };
    let i = items.length;
    for (let up; i && before(item, items[(up = (i - 1) >> 1)]); i = up) items[i] = items[up];
    items[i] = item;
  }
  pop() {
    const items = this.#items, first = items[0], item = items.pop();
    if (!items.length) return first.what;
    let i = 0;
    for (let down; (down = 2 * i + 1) < items.length; i = down) {
      if (down + 1 < items.length && before(items[down + 1], items[down])) down++;
      if (!before(items[down], item)) break;
      items[i] = items[down];
    }
    items[i] = item;
    return first.what;
  }
}
const before = (a, b) => a.cost < b.cost || (a.cost === b.cost && a.turn < b.turn);

/** Easiest journey as [{q,r}...] including both ends, or null. */
export function findPath(world, from, to) {
  return searchPath(world.grid, from, to, slot, distance);
}

/** Shared by the current world and the original cylinder; locate indexes its own grid. */
export function searchPath(grid, from, to, locate, apart) {
  const start = locate(from.q, from.r), goal = locate(to.q, to.r);
  if (!passable(grid[goal]) || !grid[start]) return null;
  const cost = (t) => 1 + (isWater(t) ? 0.5 : 0) + (t.relief === "hills" ? 0.4 : 0) + (t.feature ? 0.3 : 0);
  const done = new Map([[start, 0]]), prev = new Map(), open = new Queue();
  open.push(0, start);
  while (open.size) {
    const at = open.pop();
    if (at === goal) {
      const path = [];
      for (let n = goal; n !== undefined; n = prev.get(n)) path.push({ q: grid[n].q, r: grid[n].r });
      return path.reverse();
    }
    const { q, r } = grid[at], here = done.get(at);
    for (const [dq, dr] of DIRS) {
      const n = locate(q + dq, r + dr), t = grid[n];
      if (!passable(t)) continue;
      const g = here + cost(t);
      if (g >= (done.get(n) ?? Infinity)) continue;
      done.set(n, g);
      prev.set(n, at);
      open.push(g + apart(t, to), n);
    }
  }
  return null;
}

const byReach = (world, town) => {
  const old = world.heritage[slot(town.q, town.r)] && oldName(town.q, town.r);
  const order = (h) => {
    const q = old && world.heritage[slot(h.q, h.r)] ? oldName(h.q, h.r).q : h.q;
    return hash(q, h.r, (old?.q ?? town.q) * 31 + town.r);
  };
  return (a, b) => distance(town, a) - distance(town, b) || order(a) - order(b);
};

/** Tiles near a town, closest first, that no nearer town would claim. */
function reach(world, towns, town) {
  return disk(town.q, town.r, TOWN_RADIUS)
    .map(([q, r]) => world.tiles.get(key(q, r)))
    .filter(Boolean)
    .filter((t) => !towns.some((o) =>
      o.id !== town.id &&
      (distance(o, t) < distance(town, t) || (distance(o, t) === distance(town, t) && o.founded < town.founded))))
    .sort(byReach(world, town));
}

/** How far a town has grown: its finished improvements. */
export const grown = (town) => town.built ?? town.improvements.filter((i) => i.status === "done").length;

/** Map of tile key to the id of the town or city state that owns it. The borders of a town grow with every finished improvement. A city state has what dry land is free around it. */
export function borders(world, towns, cities = []) {
  const owner = new Map();
  for (const town of towns)
    for (const t of reach(world, towns, town).slice(0, 7 + 2 * grown(town))) owner.set(t.key, town.id);
  for (const town of towns)
    for (const i of town.improvements) owner.set(key(i.q, i.r), town.id);
  for (const city of cities)
    for (const [q, r] of disk(city.q, city.r, CITY_RADIUS)) {
      const t = world.tiles.get(key(q, r));
      if (t && !isWater(t) && !owner.has(t.key)) owner.set(t.key, city.id);
    }
  return owner;
}

/** Tiles where a town may build, closest first. */
export function buildable(world, towns, town, cities = []) {
  const taken = new Set(towns.flatMap((t) => [key(t.q, t.r), ...t.improvements.map((i) => key(i.q, i.r))]));
  return reach(world, towns, town).filter((t) => habitable(t) && !taken.has(t.key) && !cities.some((c) => distance(c, t) <= CITY_RADIUS));
}

const WORDS = [
  ["library", /\b(docs?|documentation|readme|write|writing|guide|whitepaper|copy|blog|spec)\b/i],
  ["monument", /\b(release|launch|milestone|ship v|changelog|announce)/i],
  ["watchtower", /\b(review|test|qa|audit|security|verify|verification|lint|regression)/i],
  ["aqueduct", /\b(deploy|infra|ci|pipeline|docker|server|hosting|dns|build system|ops)\b/i],
  ["granary", /\b(data|database|storage|sql|kv|schema|migrat|cache|backup)/i],
  ["theater", /\b(design|ui|ux|css|frontend|site|landing|page|style|visual|animation)\b/i],
  ["market", /\b(billing|pricing|growth|market|product|payment|analytics|onboarding)/i],
  ["farm", /\b(chore|maintain|maintenance|upgrade|dependenc|cleanup|clean up|refactor|bump)/i],
  ["observatory", /\b(research|investigat|explor|scout|survey|analy|study|compare|find out)/i],
];
/** Reads the kind of building from a task title when nothing states it. */
export const kindOf = (text) => WORDS.find(([, re]) => re.test(text || ""))?.[0] || "workshop";

/** A set of tiles in few letters, for what is sent or kept often: one bit for each tile of the world. */
export function pack(keys) {
  const bytes = new Uint8Array(Math.ceil((COLS * ROWS) / 8));
  for (const k of keys) {
    const i = slot(...parse(k));
    if (i >= 0) bytes[i >> 3] |= 1 << (i & 7);
  }
  return btoa(String.fromCharCode(...bytes));
}
export function unpack(text) {
  const bytes = atob(text), keys = [];
  for (let i = 0; i < COLS * ROWS; i++) {
    if (!(bytes.charCodeAt(i >> 3) & (1 << (i & 7)))) continue;
    const r = Math.floor(i / COLS) + NORTH;
    keys.push(key((i % COLS) + WEST - Math.floor(r / 2), r));
  }
  return keys;
}
