// Paints a rectangle of the atlas sheet: seas, land, rivers, woods and ranges, fog.
// Everything repeats every WIDTH, so a rectangle can be painted once and shown at any copy.
import { BOTTOM, COLS, DIRS, HEIGHT, LEFT, NORTH, ROWS, TOP, WIDTH, center, hash, hexAt, isWater, key, nearX, worldNoise } from "../world.js";
import { ART, INK, PALETTE as P, alpha, makeCanvas, mix, paperGrain, pen } from "./ink.js";

const HALF = Math.sqrt(3) / 2;
/** The sheet of paper ends this far beyond the poles. */
export const MARGIN = 3;

// Shapes --------------------------------------------------------------------
// Hex corners sit on an integer lattice (ix * HALF, iy / 2). Every edge is one
// hand-drawn stroke shared by both of its tiles, so shores and seams agree.

const CORNERS = [[1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1], [0, -2]];
const STEPS = 10;
const strokes = new Map();
const wobble = (n, s) => hash(n, s, 77) * 2 - 1;

function strokeBetween(ix, iy, slant) {
  const col = ((ix % (2 * COLS)) + 2 * COLS) % (2 * COLS), id = (iy + 256) * 2048 + col * 4 + slant + 1;
  let s = strokes.get(id);
  if (s) return s;
  const jitter = (x, y) => {
    const w = ((x % (2 * COLS)) + 2 * COLS) % (2 * COLS);
    return [0.055 * wobble(w, y * 2), 0.055 * wobble(w, y * 2 + 1)];
  };
  const ex = slant * HALF, ey = slant ? 0.5 : 1;
  const [ax, ay] = jitter(ix, iy), [bx, by] = jitter(ix + slant, iy + (slant ? 1 : 2));
  s = { clean: [], torn: [] };
  for (let n = 0; n <= STEPS; n++) {
    const t = n / STEPS, swell = Math.sin(Math.PI * t);
    const off = swell * (0.07 * wobble(id, 1) + 0.05 * wobble(id, 2) * Math.cos(Math.PI * t) + 0.028 * wobble(id, 10 + n));
    const x = ax + (ex + bx - ax) * t - ey * off, y = ay + (ey + by - ay) * t + ex * off;
    const rip = n % STEPS ? 0.045 * wobble(id, 30 + n) : 0;
    s.clean.push(x, y);
    s.torn.push(x - ey * rip, y + ex * rip);
  }
  strokes.set(id, s);
  return s;
}

/** Adds edge i of a tile to a path, running from corner i to corner i + 1. */
function traceEdge(path, q, r, i, kind, start) {
  const a = CORNERS[i], b = CORNERS[(i + 1) % 6], bx = 2 * q + r, by = 3 * r;
  const down = b[1] > a[1], from = down ? a : b;
  const slant = down ? b[0] - a[0] : a[0] - b[0];
  const pts = strokeBetween(bx + from[0], by + from[1], slant)[kind];
  const ox = (bx + from[0]) * HALF, oy = (by + from[1]) / 2;
  for (let n = start ? 0 : 1; n <= STEPS; n++) {
    const k = (down ? n : STEPS - n) * 2;
    path[start && !n ? "moveTo" : "lineTo"](ox + pts[k], oy + pts[k + 1]);
  }
}
export function traceTile(path, q, r, kind = "clean") {
  for (let i = 0; i < 6; i++) traceEdge(path, q, r, i, kind, i === 0);
  path.closePath();
}

// Symbols -------------------------------------------------------------------

const PINES = [["#2f5f3e", "#4f8350"], ["#2b5546", "#4c7f68"], ["#3c6236", "#6a8f4b"], ["#29503a", "#3f7549"]];
function pine(g, v) {
  const [deep, light] = PINES[v % 4];
  g.shadow(5, 0, 10, 3, 0.3);
  g.path("M-1.500-8h3V1h-3z", P.timber, INK, 0.7);
  g.path("M0-36l4 9 3 3-2 1 5 8-2 1 5 8-5 2-5-1-3 1-4-1-5 1-4-3 5-8-2 0 5-8-2-1 3-4z", deep, "#1d3328", 1.1);
  g.path("M0-34l-1 9 2 4-4 0-1 6 3 0-2 6 1 2-5 0-3-2 5-8-2 0 5-8-2-1 3-4z", light, null);
  g.line("M3-22l2 4M3-14l4 5M-4-9l2-3M1-28l1 5", "#1d3328", 0.7);
}
const LEAVES = [["#3f6f39", "#6f9c4b"], ["#4a7a3a", "#86ab52"], ["#376847", "#5c9358"], ["#66803a", "#a0a951"]];
function broadleaf(g, v) {
  const [deep, light] = LEAVES[v % 4];
  g.shadow(5, 0, 12, 3.500, 0.3);
  g.path("M-2-10h4l1 11h-6z", P.timber, INK, 0.7);
  g.path("M-10-9q-7-3-4-9-1-7 5-8 2-7 9-6 7-2 9 5 6 2 4 9 3 6-4 9-3 4-9 2-6 2-10-2z", deep, "#20341f", 1.1);
  g.path("M-9-11q-5-2-2-7-1-6 5-6 2-6 7-5 3 3-1 6 3 3-2 6 2 4-3 5-2 2-4 1z", light, null);
  g.line("M5-24q4 1 4 5M7-14q3 0 4-3M-1-12q3 1 5-1M1-19q2 1 4-1", "#20341f", 0.8);
}
function palm(g, v) {
  const [deep, light] = [["#1f6f45", "#4fa05a"], ["#267a4a", "#66ac58"], ["#1d6350", "#45947a"]][v % 3];
  g.shadow(5, 0, 10, 3, 0.3);
  g.path("M-2 1q4-12 0-22l3 0q4 11 1 22z", "#9a7144", INK, 0.8);
  g.path("M0-22q-9-6-16 3 7-3 11 0-7 1-8 9 6-7 13-8 6 2 9 10 1-8-5-11 6-1 10 3-3-11-13-7 3-6 9-7-9-4-12 5-3-7-11-5 9 2 13 8z", deep, "#17352a", 1);
  g.path("M0-22q-8-5-14 1 8-2 12 1-6 1-8 6 5-4 10-5z", light, null);
}
function shrub(g, v) {
  const c = ["#547a3b", "#6b8742", "#4a7247"][v % 3];
  g.line("M-5 0q0-4-3-6M-1 0q-1-5 0-9M2 0q1-5 5-7M5 1q1-2 4-3", mix(c, INK, 0.35), 1.1);
  g.line("M-3 1q0-3-1-6", "#c3d183", 0.8);
}
function straw(g, v) {
  const c = ["#94782f", "#a78534", "#86702f"][v % 3];
  g.line("M-7 1q0-6-2-9M-3 0q0-7 0-12M1 1q1-6 3-10M5 1q1-5 4-7", c, 1.1);
  g.line("M-3-12l-2-2M-3-12l2-3M4-9l0-3M4-9l3-2M-9-8l-2-1", "#f1dc8c", 1.4);
}
function furrows(g) {
  g.path("M-26 4L-4-12 26-4 6 12z", "#d8b552", alpha("#7a5c22", 0.7), 0.9);
  g.line("M-21 5L1-10.500M-15 6.500L7-9M-9 8L13-7.500M-3 9.500L19-6M3 11L24-4.500", "#93712a", 1);
  g.line("M-18 5.500L4-10M-12 7L10-8.500M-6 8.500L16-7M0 10L22-5.500", "#f0d683", 0.9);
}
function stones(g, v) {
  g.path("M-6 1l2-5 5-1 4 4-3 3z", ["#a9a491", "#b8ad93", "#9aa08f"][v % 3], alpha(INK, 0.8), 0.8);
  g.line("M-3-3l4 0", "#e2dcc4", 0.8);
}
function dune(g, v) {
  const s = v % 2 ? 1 : 0.8;
  g.path(`M${-20 * s} 4Q${-6 * s}-9 ${4 * s}-7 ${8 * s}-2 ${20 * s} 5 ${4 * s} 0 ${-20 * s} 4z`, "#d9b878", null);
  g.line(`M${-20 * s} 4Q${-6 * s}-9 ${4 * s}-7 ${8 * s}-2 ${20 * s} 5M${2 * s}-6Q${1 * s}-2 ${6 * s} 2`, "#9a7440", 1);
  g.line(`M${-13 * s} 0q4-4 9-5`, "#f8e9bd", 1.2);
}
function reeds(g) {
  g.line("M-10 2h8M0 4h11M-4-2h7", "#cfe3cf", 1.1);
  g.line("M-6 1v-10M-3 1q0-8 2-13M4 3q0-8-1-11M7 3q1-6 4-9", "#3d5f3c", 1.1);
  g.line("M-1-12v4M3-8v3M-6-9v3", "#7a4f2c", 2);
}
function drift(g) {
  g.line("M-12 2q7-5 14-2 6 2 11-1M-5-4q5-3 9-1", "#a9c1cc", 1);
}
function wave(g, v) {
  const [a, b] = v % 2 ? [15, 5] : [11, 4];
  g.line(`M${-a} 1q${a / 2}-${b} ${a} 0 ${a / 2} ${b - 1} ${a}-1`, alpha("#12404f", 0.75), 1.2);
  g.line(`M${-a + 4} 4q${a / 3}-${b - 1} ${a * 0.8} 0`, alpha("#d3efe6", 0.6), 1.1);
}
function floe(g, v) {
  const d = ["M-14 1l5-7 11-2 9 5-3 6-12 2z", "M-9 1l3-6 9 0 6 4-4 4-9 1z", "M-6 0l4-4 7 1 1 4-7 2z"][v % 3];
  g.at(0.8, 2.500, 1, () => g.path(d, "#8fb6c4", null));
  g.path(d, "#f0f6f4", alpha("#33586a", 0.8), 0.9);
}
function oasis(g) {
  g.path("M-22 6q-2-11 15-13 24-2 28 9-1 12-20 12-21 0-23-8z", "#8fb258", null);
  g.path("M-13 6q1-8 13-8 14 1 14 8-3 7-14 7-12-1-13-7z", "#4fa9bf", INK, 1);
  g.line("M-7 5q5-3 10 0M1 9q4-2 8 0", "#d3efe6", 1);
  g.at(-15, 5, 0.9, () => palm(g, 0));
  g.at(16, 2, 0.8, () => palm(g, 1));
  g.at(-5, -4, 0.7, () => palm(g, 1));
}

const ROCKS = { grass: ["#b9b2a2", "#77747a"], plains: ["#bfae92", "#7d7168"], desert: ["#d0a877", "#8d6549"], tundra: ["#b4b3ab", "#70747d"], snow: ["#c5cbcf", "#77838f"] };
/** A peak is generated: jagged flanks, a wandering ridge, hatching on the side away from the sun. */
function peak(g, v, terrain) {
  const rnd = (n) => hash(v, n, 501), [lit, dark] = ROCKS[terrain] || ROCKS.grass;
  const top = -50 - rnd(1) * 14, wide = 30 + rnd(2) * 7, lean = (rnd(3) - 0.5) * 12, rows = 7;
  const L = [], M = [], R = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows, y = top + (8 - top) * t, jag = i && i < rows ? 1 : 0;
    L.push([lean - wide * t ** 0.86 + jag * (rnd(10 + i) - 0.5) * 6, y - 2 * t + jag * (rnd(20 + i) - 0.5) * 4]);
    R.push([lean + wide * t ** 0.82 + jag * (rnd(30 + i) - 0.5) * 6, y - 3 * t + jag * (rnd(40 + i) - 0.5) * 4]);
    M.push([lean + 9 * t + jag * (i % 2 ? 3.500 : -3.500) * (0.5 + rnd(50 + i)), y + 5 * t]);
  }
  const at = (line, t) => {
    const f = Math.min(rows - 0.001, Math.max(0, t * rows)), i = Math.floor(f), a = line[i], b = line[i + 1];
    return [a[0] + (b[0] - a[0]) * (f - i), a[1] + (b[1] - a[1]) * (f - i)];
  };
  const poly = (pts) => "M" + pts.map((p) => p.map((n) => n.toFixed(1)).join(" ")).join("L");
  g.path(poly([...L, ...[...M].reverse()]) + "z", lit, null);
  g.path(poly([...R, ...[...M].reverse()]) + "z", dark, null);
  const cap = terrain === "desert" ? 0.13 : terrain === "snow" || terrain === "tundra" ? 0.62 : 0.4 + rnd(4) * 0.1;
  const edge = (line, other, t0, white) => {
    const pts = [at(line, 0)];
    for (let t = 0.1; t < t0; t += 0.1) pts.push(at(line, t));
    for (let k = 0; k <= 6; k++) {
      const a = at(line, t0), b = at(other, t0), f = k / 6;
      pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f + (k % 2 ? 6 : -4) * (0.5 + rnd(60 + k))]);
    }
    for (let t = t0; t > 0; t -= 0.1) pts.push(at(other, t));
    g.path(poly(pts) + "z", white, null);
  };
  edge(L, M, cap, "#fbfaf1");
  edge(R, M, cap * 0.85, "#b7c8d3");
  let hatch = "", light = "";
  for (let t = 0.2; t < 1; t += 0.085) {
    const a = at(M, t), b = at(R, Math.min(1, t + 0.13)), k = 0.45 + 0.5 * hash(v, Math.round(t * 100), 9);
    hatch += poly([[a[0] + 1.500, a[1]], [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k + 2]]);
    if (t > 0.45) {
      const c = at(L, t), d = at(M, Math.min(1, t + 0.05));
      light += poly([[c[0] + 2, c[1] + 1], [c[0] + (d[0] - c[0]) * 0.32, c[1] + (d[1] - c[1]) * 0.32 + 3]]);
    }
  }
  g.line(hatch, mix(dark, INK, 0.55), 0.9);
  g.line(light, mix(lit, INK, 0.4), 0.8);
  g.line(poly(M), mix(dark, INK, 0.7), 1);
  g.line(poly(L), INK, 1.700);
  g.line(poly(R), INK, 1.700);
}
function hill(g, v, color) {
  const s = [1, 0.88, 1.12][v % 3], lean = [-3, 2, 5][v % 3];
  const d = `M${-29 * s} 8q${12 * s}-3 ${17 * s}-14Q${(-5 + lean) * s} ${-21 * s} ${(3 + lean) * s} ${-20 * s}q${10 * s} 2 ${15 * s} 15 ${4 * s} 9 ${12 * s} 13`;
  g.path(`${d}Q0 15 ${-29 * s} 8z`, mix(color, "#fff3c4", 0.16), null);
  g.path(`M${(3 + lean) * s} ${-20 * s}q${10 * s} 2 ${15 * s} 15 ${4 * s} 9 ${12 * s} 13-${10 * s} 3-${17 * s} 4 ${4 * s}-16-${10 * s}-32z`, mix(color, "#3d4a34", 0.34), null);
  g.line(`M${(9 + lean) * s} ${-14 * s}q3 9 1 19M${(13 + lean) * s} ${-10 * s}q4 8 3 16M${(17 + lean) * s} ${-3 * s}q4 5 5 10M${(5 + lean) * s} ${-16 * s}q3 8 1 15`, mix(color, INK, 0.6), 0.9);
  g.line(`M${-15 * s} 1q4-4 5-8M${-8 * s} 3q3-4 4-9`, mix(color, INK, 0.35), 0.8);
  g.line(d, mix(color, INK, 0.82), 1.400);
}

const BOX = { peak: [-46, -70, 46, 18], hill: [-36, -28, 40, 18], dune: [-24, -12, 24, 9], furrows: [-29, -15, 29, 15], oasis: [-30, -40, 34, 18] };
const DRAW = { pine, broadleaf, palm, shrub, straw, furrows, stones, dune, reeds, drift, wave, floe, oasis, peak, hill };
const VARIANTS = { peak: 9, hill: 3, pine: 4, broadleaf: 4, palm: 3 };
const stamps = new Map();
function stamp(name, v, arg, px) {
  const n = v % (VARIANTS[name] || 3), id = `${name}|${n}|${arg}|${px}`;
  let s = stamps.get(id);
  if (!s) {
    if (stamps.size > 700) stamps.clear();
    const box = BOX[name] || [-20, -40, 22, 8], k = px / ART;
    const c = makeCanvas((box[2] - box[0]) * k, (box[3] - box[1]) * k), ctx = c.getContext("2d");
    ctx.setTransform(k, 0, 0, k, -box[0] * k, -box[1] * k);
    DRAW[name](pen(ctx, k), n, arg);
    stamps.set(id, (s = { c, x: box[0] / ART, y: box[1] / ART, w: c.width / px, h: c.height / px }));
  }
  return s;
}

// Fixed facts of a world ------------------------------------------------------

const WASH = { ice: "#e3eeee", ocean: "#23657f", coast: "#3b98a2", lake: "#4a9dbb", grass: "#8bb356", plains: "#cfbc68", desert: "#e8d29a", tundra: "#acb296", snow: "#edf1ee" };
const surveys = new WeakMap();
/** Mixes the colour of a tile when somebody asks for it. */
class Colors extends Map {
  constructor(tiles) {
    super();
    this.tiles = tiles;
  }
  get(k) {
    if (!this.has(k)) this.set(k, this.mixed(this.tiles.get(k)));
    return super.get(k);
  }
  mixed(t) {
    const { x, y } = center(t.q, t.r), broad = worldNoise(x, y, 23, 900, 2) - 0.5;
    let c = WASH[t.terrain];
    if (t.feature === "forest") c = mix(c, P.forest, 0.5);
    if (t.feature === "jungle") c = mix(c, P.jungle, 0.58);
    if (t.feature === "marsh") c = mix(c, "#4b8f80", 0.42);
    if (t.relief === "mountain") c = mix(c, P.rock, 0.5);
    if (t.relief === "hills") c = mix(c, "#7b7440", 0.13);
    const v = broad * 0.62 + (hash(t.q, t.r, 8) - 0.5) * 0.07;
    return v > 0 ? mix(c, "#fff0b8", v) : mix(c, isWater(t) ? "#0f3c55" : "#46602f", -v);
  }
}
/** Colours and river courses, worked out once per world. */
export function survey(world) {
  let s = surveys.get(world);
  if (s) return s;
  s = { color: new Colors(world.tiles), rivers: [], banks: new Map() };
  for (const course of world.rivers) {
    const pts = [];
    for (const h of course) {
      const c = center(h.q, h.r), wet = isWater(world.tiles.get(key(h.q, h.r)));
      const x = c.x + (wet ? 0 : (hash(h.q, h.r, 61) - 0.5) * 0.8), y = c.y + (wet ? 0 : 0.12 + (hash(h.q, h.r, 62) - 0.5) * 0.6);
      pts.push([pts.length ? nearX(x, pts.at(-1)[0]) : x, y]);
    }
    const line = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b, c, d] = [pts[i - 1] || pts[i], pts[i], pts[i + 1], pts[i + 2] || pts[i + 1]];
      for (let n = 0; n < 12; n++) {
        const t = n / 12, f = (k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
        const at = hexAt(f(0), f(1)), k = key(at.q, at.r);
        const meander = Math.sin((i + t) * 5.500 + course[0].q) * 0.045;
        line.push([f(0) + meander, f(1) + meander]);
        if (isWater(world.tiles.get(k))) {
          i = pts.length;
          break;
        }
        if (!s.banks.has(k)) s.banks.set(k, []);
        s.banks.get(k).push(line.at(-1));
      }
    }
    const width = (n) => 0.022 + Math.min(0.075, 0.0016 * n);
    const bank = (extra) => {
      const p = new Path2D(), side = [];
      line.forEach(([x, y], n) => {
        const a = line[Math.max(0, n - 1)], b = line[Math.min(line.length - 1, n + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], w = (width(n) + extra) / (Math.hypot(dx, dy) || 1);
        p[n ? "lineTo" : "moveTo"](x - dy * w, y + dx * w);
        side.push([x + dy * w, y - dx * w]);
      });
      for (const [x, y] of side.reverse()) p.lineTo(x, y);
      p.closePath();
      return p;
    };
    const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
    s.rivers.push({ ink: bank(0.022), water: bank(0), x0: Math.min(...xs) - 0.2, x1: Math.max(...xs) + 0.2, y0: Math.min(...ys) - 0.2, y1: Math.max(...ys) + 0.2 });
  }
  surveys.set(world, s);
  return s;
}
const nearRiver = (s, k, x, y, d) => s.banks.get(k)?.some((p) => Math.hypot(nearX(p[0], x) - x, p[1] - y) < d);

// Paint -----------------------------------------------------------------------

const LAND_SYMBOL = {
  grass: ["shrub", 0.4], plains: ["straw", 0.44], desert: ["dune", 0.4], tundra: ["stones", 0.2], snow: ["drift", 0.4],
};

/** Every symbol standing in the rectangle, back to front. */
function scatter(scene, rect, big, lod) {
  const { world, cleared, paper } = scene, s = survey(world);
  const dx = WIDTH / (COLS * (big ? 3.5 : 5)), dy = big ? 0.42 : 0.3;
  const cells = Math.round(WIDTH / dx);
  const wrap = (i) => ((i % cells) + cells) % cells;
  const grow = big ? 1.4 : 1, out = [];
  const tileAt = (x, y) => {
    const h = hexAt(x, y);
    return world.tiles.get(key(h.q, h.r));
  };
  for (let j = Math.floor(rect.y0 / dy) - 1; lod && j <= rect.y1 / dy + 1; j++)
    for (let i = Math.floor(rect.x0 / dx) - 1; i <= rect.x1 / dx + 1; i++) {
      const c = wrap(i), roll = hash(c, j, 21), v = Math.floor(hash(c, j, 24) * 12);
      const x = (i + 0.5 + (hash(c, j, 22) - 0.5) * 0.85) * dx, y = (j + 0.5 + (hash(c, j, 23) - 0.5) * 0.85) * dy;
      const t = tileAt(x, y);
      if (!t) continue;
      const mid = center(t.q, t.r), ox = x - nearX(mid.x, x), oy = y - mid.y, edge = Math.hypot(ox, oy);
      const wooded = t.feature === "forest" || t.feature === "jungle";
      if (cleared.has(t.key)) {
        if (!paper) { if (edge < 0.86) continue; }
        else if (wooded ? edge < 0.72 || oy > 0.35 : edge < 0.62) continue;
      }
      const size = (cleared.has(t.key) && paper ? 0.68 : 0.86) + roll * (paper ? 0.28 : 0.3);
      if (wooded) {
        if (nearRiver(s, t.key, x, y, 0.15)) continue;
        if (edge > 0.78 && roll < 0.55) {
          const n = tileAt(x + ox * 0.4, y + oy * 0.4);
          if (n?.feature !== t.feature) continue;
        }
        const cold = t.terrain === "tundra" || worldNoise(x, y, 66, 950, 1) + (roll - 0.5) * 0.35 > 0.47;
        out.push({ y, x, name: t.feature === "jungle" ? (roll > 0.35 ? "palm" : "broadleaf") : cold ? "pine" : "broadleaf", v, k: 0.8 * grow * size });
        continue;
      }
      if (t.relief === "mountain") continue;
      if (isWater(t)) {
        if (t.terrain === "ice") continue;
        const polar = lod && [1, -1].some((d) => tileAt(x, y + d * 0.9)?.terrain === "ice");
        if (polar && roll > 0.62) out.push({ y, x, name: "floe", v, k: 0.9 * grow * size });
        else if (roll < (t.terrain === "ocean" ? 0.12 : 0.045) && edge < 0.8) out.push({ y: y - 9, x, name: "wave", v, k: grow * size });
        continue;
      }
      if (t.feature === "oasis" || nearRiver(s, t.key, x, y, 0.16)) continue;
      const [name, density] = t.feature === "marsh" ? ["reeds", 0.4] : LAND_SYMBOL[t.terrain];
      if (roll > density * (big ? 0.5 : 0.62)) continue;
      if (t.relief === "hills" && edge < 0.6) continue;
      out.push({ y, x, name: name === "shrub" && v === 3 ? "stones" : name, v, k: (name === "dune" ? 1 : 0.8) * grow * (0.8 + hash(c, j, 25) * 0.4) });
    }

  forTiles(rect, 1.4, (q, r, x, y) => {
    const t = world.tiles.get(key(q, r));
    if (!t) return;
    const h = (n) => hash(t.q, t.r, n), same = (i) => world.tiles.get(key(q + DIRS[i][0], r + DIRS[i][1]))?.relief === t.relief;
    const put = (dx2, dy2, name, k, n) => out.push({ x: x + dx2, y: y + dy2, name, v: Math.floor(h(n) * 97), k, arg: name === "peak" ? t.terrain : s.color.get(t.key) });
    if (cleared.has(t.key)) {
      if (paper && t.relief === "hills") {
        put(-0.48 + h(1) * 0.08, -0.36 + h(2) * 0.08, "hill", 0.56, 3);
        put(0.48 - h(4) * 0.08, -0.3 + h(5) * 0.08, "hill", 0.58, 6);
      }
      return;
    }
    if (t.relief === "mountain") {
      put((h(1) - 0.5) * 0.3, 0.3 + (h(2) - 0.5) * 0.16, "peak", 1.24 + h(3) * 0.3, 4);
      if (lod) {
        put(-0.5 + h(5) * 0.14, 0.46 + h(6) * 0.14, "peak", 0.66 + h(7) * 0.2, 8);
        put(0.46 - h(9) * 0.14, 0.52 + h(10) * 0.14, "peak", 0.58 + h(11) * 0.22, 12);
        put(0.3 + h(26) * 0.14, -0.24, "peak", 0.66 + h(27) * 0.2, 28);
        if (same(0)) put(0.866, 0.2 + (h(13) - 0.5) * 0.3, "peak", 0.86 + h(14) * 0.3, 15);
        if (same(1)) put(0.433, 0.86, "peak", 0.78 + h(16) * 0.25, 17);
        if (same(2)) put(-0.433, 0.9, "peak", 0.78 + h(18) * 0.25, 19);
      }
    } else if (t.relief === "hills") {
      put(-0.32 + h(1) * 0.1, -0.22 + h(2) * 0.1, "hill", 0.86, 3);
      put(0.34 - h(4) * 0.1, -0.02 + h(5) * 0.1, "hill", 0.92, 6);
      put(-0.14 + h(7) * 0.16, 0.42 + h(8) * 0.1, "hill", 1.05, 9);
      if (lod && same(0)) put(0.866, 0.14, "hill", 0.8, 10);
      if (lod && same(1)) put(0.433, 0.78, "hill", 0.8, 11);
    } else if (lod && t.feature === "oasis") put(0, 0.1, "oasis", 1.1, 1);
    else if (lod && t.terrain === "plains" && !t.feature && !t.river && h(40) > 0.62) {
      put((h(41) - 0.5) * 0.5, -0.24, "furrows", 0.8 + h(42) * 0.25, 43);
      if (h(44) > 0.4) put(0.1 - h(45) * 0.4, 0.36, "furrows", 0.75, 46);
    }
  });
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

function forTiles(rect, margin, visit) {
  for (let r = Math.floor((rect.y0 - margin) / 1.5); r <= Math.ceil((rect.y1 + margin) / 1.5); r++)
    for (let q = Math.floor((rect.x0 - margin) / (2 * HALF) - r / 2); q <= Math.ceil((rect.x1 + margin) / (2 * HALF) - r / 2); q++)
      visit(q, r, 2 * HALF * (q + r / 2), 1.5 * r);
}

function wash(ctx, path, cells, strength) {
  const img = paperGrain(), pattern = ctx.createPattern(img, "repeat"), k = WIDTH / cells / img.width;
  pattern.setTransform(new DOMMatrix([k, 0, 0, k, 0, 0]));
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = strength;
  ctx.fillStyle = pattern;
  if (path) ctx.fill(path);
  else ctx.fillRect(-9, TOP - 9, WIDTH + 18, HEIGHT + 18);
  ctx.restore();
}

/**
 * @param scene {world, explored:Set, seen:Set, cleared:Set}
 * @param rect plane rectangle {x0,y0,x1,y1}. ctx is already scaled and moved to it
 * @param px device pixels per plane unit
 * @param lod 0 flat regions, 1 bold symbols, 2 full engraving
 */
export function paintSheet(ctx, scene, rect, px, lod) {
  const { world, explored, seen, paper, veil } = scene, s = survey(world);
  const hair = 0.8 / px, thin = (w) => Math.max(w, hair);
  ctx.lineCap = ctx.lineJoin = "round";
  const known = [], unknown = new Path2D(), torn = new Path2D(), memory = new Path2D(), dim = new Path2D();
  if (paper) unknown.rect(rect.x0 - 2, rect.y0 - 2, rect.x1 - rect.x0 + 4, rect.y1 - rect.y0 + 4);
  let hidden = false, forgotten = false;
  forTiles(rect, 1.2, (q, r, x, y) => {
    const k = key(q, r), t = world.tiles.get(k), seenHere = seen.has(k);
    const around = DIRS.map(([a, b]) => key(q + a, r + b));
    if (!t || !explored.has(k)) {
      hidden = true;
      if (!paper) traceTile(unknown, q, r, "torn");
      if (!t || !around.some((n) => explored.has(n))) return;
    } else {
      if (paper) traceTile(unknown, q, r);
      around.forEach((n, i) => explored.has(n) || traceEdge(torn, q, r, i, paper ? "clean" : "torn", true));
      if (!seenHere) {
        forgotten = true;
        traceTile(memory, q, r);
        around.forEach((n, i) => seen.has(n) && traceEdge(dim, q, r, i, "clean", true));
      }
    }
    known.push({ q, r, x, y, t, around: around.map((n) => world.tiles.get(n)) });
  });

  if (known.length) {
    ctx.fillStyle = WASH.ocean;
    ctx.fillRect(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
    paintGround(ctx, scene, rect, s, known, px, lod, thin);
    if (forgotten) {
      ctx.save();
      ctx.globalCompositeOperation = "saturation";
      ctx.fillStyle = "rgba(128,128,128,.55)";
      ctx.fill(memory);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = paper ? alpha(paper.page, 0.15) : "rgba(205,178,130,.36)";
      ctx.fill(memory);
      ctx.strokeStyle = "rgba(96,74,44,.13)";
      for (const w of [0.62, 0.42, 0.22]) {
        ctx.lineWidth = w;
        ctx.stroke(dim);
      }
      ctx.restore();
    }
  }
  if (paper) {
    if (!known.length) return false; // these squares are just page colour and don't need a canvas
    if (paper.shade) {
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = paper.shade;
      ctx.fillRect(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.drawImage(veil.canvas, 0, veil.y, WIDTH, veil.height);
    if (hidden) {
      ctx.fillStyle = paper.page;
      ctx.fill(unknown, "evenodd");
      ctx.strokeStyle = alpha(paper.page, 0.34);
      for (const width of [1.35, 0.78, 0.38]) {
        ctx.lineWidth = thin(width);
        ctx.stroke(torn);
      }
    }
    return true;
  }
  if (hidden) paintParchment(ctx, scene, rect, s, unknown, torn, px, lod, thin);
  paintMargins(ctx, rect, thin);
}

function paintGround(ctx, scene, rect, s, known, px, lod, thin) {
  const { world, paper } = scene, water = known.filter((k) => isWater(k.t)), land = known.filter((k) => !isWater(k.t));
  const fill = (list) => {
    for (const { q, r, t } of list) {
      const p = new Path2D();
      traceTile(p, q, r);
      ctx.fillStyle = ctx.strokeStyle = s.color.get(t.key);
      ctx.lineWidth = Math.max(0.03, 1 / px);
      ctx.fill(p);
      ctx.stroke(p);
    }
  };
  const stroke = (path, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = thin(width);
    ctx.stroke(path);
  };
  const blendEdges = (list, a, w) => {
    for (const [q, r, i, color] of list) {
      const p = new Path2D();
      traceEdge(p, q, r, i, "clean", true);
      stroke(p, alpha(color, a), w);
    }
  };
  fill(water);
  const shore = new Path2D(), pack = new Path2D(), seaGrid = new Path2D(), landGrid = new Path2D(), blends = [], landBlends = [];
  for (const { q, r, t, around } of known)
    around.forEach((n, i) => {
      if (!n) return;
      const wet = isWater(t), ice = t.terrain === "ice";
      if (wet !== isWater(n)) wet || traceEdge(shore, q, r, i, "clean", true);
      else if (ice !== (n.terrain === "ice")) ice && traceEdge(pack, q, r, i, "clean", true);
      else if (i < 3) {
        traceEdge(wet ? seaGrid : landGrid, q, r, i, "clean", true);
        if (t.terrain !== n.terrain || t.feature !== n.feature)
          (!wet && paper ? landBlends : blends).push([q, r, i, mix(s.color.get(t.key), s.color.get(n.key), 0.5)]);
      }
    });
  if (lod) blendEdges(blends, 0.55, paper ? 0.22 : 0.2);
  stroke(seaGrid, alpha("#0d3a4c", paper ? (lod ? 0.11 : 0.05) : (lod ? 0.26 : 0.1)), paper ? 0.014 : 0.016);
  // Shallows step down from the shore in engraved water lines.
  const bands = lod ? [[0.56, "#46a3a8"], [0.38, "#58b1ae"], [0.21, "#75c3b8"]] : [[0.4, "#58b1ae"]];
  for (const [d, color] of bands) {
    if (lod) stroke(shore, alpha("#e4f6ea", 0.75), d * 2 + 0.05);
    stroke(shore, color, d * 2);
  }
  if (lod) {
    stroke(pack, alpha("#9cc6cf", 0.8), 0.34);
    stroke(pack, "#d3e6e8", 0.18);
  }
  fill(water.filter((k) => k.t.terrain === "ice"));
  stroke(pack, alpha("#2f5d70", 0.85), 0.028);
  if (lod) {
    const cracks = new Path2D();
    for (const { x, y, t } of water)
      if (t.terrain === "ice")
        for (let n = 0; n < 4; n++) {
          const a = hash(t.q, t.r, 70 + n) * 6.28, d = hash(t.q, t.r, 80 + n) * 0.6, b = a + 1 + hash(t.q, t.r, 90 + n);
          const px0 = x + Math.cos(a) * d, py0 = y + Math.sin(a) * d;
          cracks.moveTo(px0, py0);
          cracks.lineTo(px0 + Math.cos(b) * 0.2, py0 + Math.sin(b) * 0.16);
          cracks.lineTo(px0 + Math.cos(b + 0.7) * 0.42, py0 + Math.sin(b + 0.7) * 0.34);
        }
    stroke(cracks, alpha("#6fa0b2", 0.75), 0.02);
  }

  fill(land);
  if (land.length) {
    const ground = new Path2D();
    for (const { q, r } of land) traceTile(ground, q, r);
    ctx.save();
    ctx.clip(ground);
    if (lod && paper) blendEdges(landBlends, 0.42, 0.28);
    if (lod) stroke(landGrid, alpha("#3a3a22", paper ? 0.075 : 0.3), paper ? 0.013 : 0.02);
    stroke(shore, alpha("#f3e2ae", 0.55), 0.24);
    ctx.restore();
  }
  stroke(shore, "#26343a", lod ? 0.042 : 0.06);
  for (const river of s.rivers)
    for (const off of [-WIDTH, 0, WIDTH]) {
      if (river.x0 + off > rect.x1 || river.x1 + off < rect.x0 || river.y0 > rect.y1 || river.y1 < rect.y0) continue;
      ctx.save();
      ctx.translate(off, 0);
      if (lod) {
        ctx.fillStyle = "#2c4a55";
        ctx.fill(river.ink);
      }
      ctx.fillStyle = "#63b7c6";
      ctx.fill(river.water);
      if (!lod) stroke(river.water, "#4a9db0", 0.05);
      ctx.restore();
    }
  if (lod || !scene.paper) wash(ctx, null, 27, 0.75);

  for (const it of scatter(scene, { x0: rect.x0 - 0.9, x1: rect.x1 + 0.9, y0: rect.y0 - 0.3, y1: rect.y1 + 1.3 }, lod < 2, lod)) {
    if (lod === 0 && it.name !== "peak" && it.name !== "hill") continue;
    const y = it.name === "wave" ? it.y + 9 : it.y;
    const img = stamp(it.name, it.v, it.arg, px);
    ctx.drawImage(img.c, it.x + img.x * it.k, y + img.y * it.k, img.w * it.k, img.h * it.k);
  }
}

// The unknown -------------------------------------------------------------------

const across = (part) => LEFT + part * WIDTH;
const ROSES = [[across(0.2), 6], [across(0.69), -22], [across(0.93), 47]];
const BEASTS = [[across(0.05), 20, serpent], [across(0.42), -20, serpent], [across(0.36), 14, galleon], [across(0.86), -2, galleon]];

function paintParchment(ctx, scene, rect, s, unknown, torn, px, lod, thin) {
  const stroke = (path, color, width) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = thin(width);
    ctx.stroke(path);
  };
  ctx.save();
  ctx.translate(0.035, 0.055);
  for (const [w, a] of [[0.3, 0.12], [0.18, 0.16], [0.08, 0.26]]) stroke(unknown, `rgba(38,24,10,${a})`, w);
  ctx.restore();
  ctx.fillStyle = P.parchment;
  ctx.fill(unknown);
  ctx.save();
  ctx.clip(unknown);
  stroke(unknown, P.parchment, 0.03);
  for (const [w, a] of [[1.1, 0.07], [0.62, 0.1], [0.28, 0.14]]) stroke(torn, `rgba(140,92,40,${a})`, w);
  wash(ctx, unknown, 15, 0.9);
  wash(ctx, unknown, 5, 0.9);

  const lines = new Path2D();
  for (const [cx, cy] of ROSES)
    for (const off of [-2, -1, 0, 1, 2])
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI) / 8 + 0.0001, far = 1.2 * WIDTH, x = cx + off * WIDTH;
        if (i % 8 === 0 && off) continue;
        lines.moveTo(x, cy);
        lines.lineTo(x + Math.cos(a) * far, cy + Math.sin(a) * far);
      }
  stroke(lines, "rgba(130,88,44,.2)", 0.016);

  if (lod) {
    const grid = new Path2D();
    forTiles(rect, 1, (q, r) => {
      if (r < NORTH || r >= NORTH + ROWS) return;
      for (let i = 0; i < 3; i++) traceEdge(grid, q, r, i, "clean", true);
    });
    stroke(grid, "rgba(110,80,44,.13)", 0.014);
    const g = pen(ctx, px), sepia = alpha("#7b5630", 0.42);
    forTiles(rect, 1.2, (q, r, x, y) => {
      const t = scene.world.tiles.get(key(q, r));
      if (!t || scene.explored.has(t.key)) return;
      const roll = hash(t.q, t.r, 140);
      const sketch = (d, k = 1) => g.at(x + (roll - 0.5) * 0.4, y + 0.1, k / ART, () => g.line(d, sepia, 1.3));
      if (t.relief === "mountain" && roll < 0.6) sketch("M-28 14l9-15 5 4L0-28l8 16 4-3 16 28M0-28l-3 13 6 8-4 11M6-8l5 9M11-2l4 9M4 2l3 9M16 5l3 7");
      else if (t.relief === "hills" && roll < 0.3) sketch("M-26 8q8-2 12-12 6-8 13 1 7 8 12 9M2-2q8-13 16-2 4 8 9 10M8-3q3 4 3 9M13-3q3 4 4 8");
      else if (t.feature && roll < 0.24) sketch("M-12 8v-4M-12 4q-9-2-5-10 5-8 10 0 4 8-5 10M8 13v-5M8 8q-9-2-5-10 5-8 10 0 4 8-5 10");
      else if (isWater(t) && roll < 0.07) sketch("M-20 0q5-6 10 0t10 0 10 0M-8 8q5-6 10 0t10 0");
    });
  }
  const seal = pen(ctx, px);
  for (const off of [-WIDTH, 0, WIDTH]) {
    const near = (x, y, m) => x + off > rect.x0 - m && x + off < rect.x1 + m && y > rect.y0 - m && y < rect.y1 + m;
    for (const [x, y] of ROSES) if (near(x, y, 4)) seal.at(x + off, y, 1.5 / ART, rose);
    if (lod) for (const [x, y, draw] of BEASTS) if (near(x, y, 3)) seal.at(x + off, y, 1.65 / ART, draw);
  }
  ctx.restore();
  stroke(torn, "#fbf1d6", 0.05);
  ctx.save();
  ctx.clip(unknown);
  stroke(torn, "rgba(92,60,28,.55)", 0.02);
  ctx.restore();
}

function rose(g) {
  const c = alpha("#7b4f2a", 0.62), pale = alpha("#b98a4a", 0.35), red = alpha("#a5452c", 0.55);
  g.oval(0, 0, 62, 62, null, c, 1.2);
  g.oval(0, 0, 57, 57, null, c, 0.7);
  g.oval(0, 0, 30, 30, null, c, 0.8);
  for (let i = 0; i < 48; i++) {
    const a = (i * Math.PI) / 24;
    g.line(`M${Math.cos(a) * 57} ${Math.sin(a) * 57}L${Math.cos(a) * 62} ${Math.sin(a) * 62}`, c, 0.7);
  }
  const star = (size, turn, fill) => {
    for (let i = 0; i < 4; i++)
      g.at(0, 0, 1, () => {
        g.ctx.rotate(turn + (i * Math.PI) / 2);
        g.path(`M0 0L${-size * 0.16} ${-size * 0.17}L0 ${-size}z`, fill, c, 0.9);
        g.path(`M0 0L${size * 0.16} ${-size * 0.17}L0 ${-size}z`, alpha("#f6ead0", 0.7), c, 0.9);
      });
  };
  star(44, Math.PI / 8, pale);
  star(44, -Math.PI / 8, pale);
  star(60, Math.PI / 4, alpha("#8a6a3c", 0.5));
  star(82, 0, red);
  g.path("M-8-88q8-3 8-12 0 9 8 12-5 0-8 4-3-4-8-4z", red, c, 0.9);
}
function serpent(g) {
  const c = alpha("#6d4a28", 0.6), body = alpha("#a08a55", 0.35);
  g.path("M-34 6q-4-30 12-34 16-2 13 12l-9-3 1 5-8-1q-6 4 2 21z", body, c, 1.3);
  g.path("M-12 6q8-24 20-1l-7 1q-5-9-7 0z", body, c, 1.3);
  g.path("M16 6q7-18 16-1l-6 1q-4-6-5 0z", body, c, 1.3);
  g.path("M39 6q2-14 12-16l-2-7 9 6 6-4-3 9q-9 1-13 12z", body, c, 1.3);
  g.oval(-16, -21, 1.600, 1.600, c);
  g.line("M-25-26l-5-6M-20-28l-2-6M-30-20l-6-3M-24-10l5 1M-27-3l5 0M-3-8l4 3M22-6l3 3M-42 10q6-5 12 0t12 0 12 0 12 0 12 0 12 0 12 0M-30 17q6-5 12 0t12 0 12 0 12 0 12 0", c, 1.100);
}
function galleon(g) {
  const c = alpha("#6d4a28", 0.6), sail = alpha("#f8eed6", 0.6), hull = alpha("#9b7443", 0.4);
  g.path("M-30 2l8 1v5h34l5-8 12-2-9 19h-42z", hull, c, 1.300);
  g.line("M-14 7v-42M5 7v-50M17 2v-34", c, 1.600);
  g.path("M-24-7q8-10 0-20h18q8 10 0 20zM-7-7q9-12 0-23H14q9 11 0 23zM-3-32q5-4 0-8h13q5 4 0 8z", sail, c, 1.200);
  g.line("M5-43q5-4 9-1M-14-35q5-4 9-1M-24 12h40M-42 19q6-5 12 0t12 0 12 0 12 0 12 0 12 0M-28 26q6-5 12 0t12 0 12 0 12 0", c, 1.100);
}

/** Neat line and degree marks beyond the poles, then the edge of the paper. */
function paintMargins(ctx, rect, thin) {
  for (const [edge, out] of [[TOP - 1.9, -1], [BOTTOM + 1.9, 1]]) {
    if (edge < rect.y0 - 2 || edge > rect.y1 + 2) continue;
    const band = (from, to, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(rect.x0 - 1, Math.min(edge + out * from, edge + out * to), rect.x1 - rect.x0 + 2, Math.abs(to - from));
    };
    band(-0.24, -0.2, "#6b4a2a");
    band(-0.1, 0.32, "#6b4a2a");
    band(-0.06, 0.28, "#f1e4c3");
    const step = WIDTH / (2 * COLS);
    ctx.fillStyle = "#7d5a34";
    for (let i = Math.floor(rect.x0 / step) - 1; i <= rect.x1 / step + 1; i++)
      if (i % 2 === 0) ctx.fillRect(i * step, Math.min(edge + out * -0.06, edge + out * 0.28), step, 0.34);
    band(MARGIN - 1.9, MARGIN + 60, TABLE);
    band(MARGIN - 1.9, MARGIN - 1.9 + thin(0.05), "#8a6a3e");
  }
}
/** What the atlas lies on. */
export const TABLE = "#132a3d";
