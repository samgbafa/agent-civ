// What every manner of the map draws with: paths that are made once, and a few tools over the canvas.
import { icon } from "/hud/icons.js";
import { hexPath } from "/strategic/ink.js";
import { alpha } from "./palettes.js";

const TAU = Math.PI * 2;

const GLYPHS = {
  workshop: "hammer", theater: "pen", library: "scroll", observatory: "search", watchtower: "seal", monument: "star",
  aqueduct: "M3 6.500h18M5 6.500V19M19 6.500V19M9 19v-5.500a3 3 0 0 1 6 0V19",
  granary: "M5 6.500c0-1.700 3.100-3 7-3s7 1.300 7 3-3.100 3-7 3-7-1.300-7-3ZM5 6.500v11c0 1.700 3.100 3 7 3s7-1.300 7-3v-11M5 12c0 1.700 3.100 3 7 3s7-1.300 7-3",
  market: "M4 4h8l8.500 8.500-8 8L4 12ZM8.300 8.200v.1",
  farm: "M5 20.500C5 11 10 5 19.500 4.500 20 14 15.500 18.500 7.500 16.500M5 20.500c2-5 5-8 9-10.500",
  town: "town", settler: "settler", scout: "compass", trader: "trader", city: "seal",
};
const glyphs = new Map();
function glyph(name) {
  if (!glyphs.has(name)) glyphs.set(name, new Path2D(GLYPHS[name].startsWith("M") ? GLYPHS[name] : icon(GLYPHS[name]).firstChild.getAttribute("d")));
  return glyphs.get(name);
}

export const isLand = (t) => t.kind !== "sea" && t.kind !== "shore";

const shapes = new WeakMap(); // paths that do not change with the colours
export function once(d, name, make) {
  if (!shapes.has(d)) shapes.set(d, new Map());
  const all = shapes.get(d);
  if (!all.has(name)) all.set(name, make());
  return all.get(name);
}
export const hexes = (d, name, test, size, round) => once(d, name, () => {
  const path = new Path2D();
  for (const t of d.tiles) if (test(t)) path.addPath(hexPath(size, round, t.x, t.y));
  return path;
});
export const free = (d, t) => !d.built.has(t.x.toFixed(2) + t.y) && !d.towns.some((o) => Math.hypot(o.x - t.x, o.y - t.y) < 0.5);
export const round = (path, x, y, r) => { path.moveTo(x + r, y); path.arc(x, y, r, 0, TAU); };

/** A hexagon that stands on its tip and fills a square of 1 by 1, with corners cut off by a share of each side. */
export function hexPoints(share) {
  const all = [[0.5, 0], [1, 0.25], [1, 0.75], [0.5, 1], [0, 0.75], [0, 0.25]], to = (a, b) => a.map((v, i) => (v + (b[i] - v) * share).toFixed(3)).join(" ");
  return all.map((p, n) => `${n ? "L" : "M"}${to(p, all[(n + 5) % 6])}Q${p.join(" ")} ${to(p, all[(n + 1) % 6])}`).join("") + "Z";
}

/** @param px device pixels in one unit of the plane */
export function tools(c, px, dpr) {
  const it = {
    fill(path, color) { c.fillStyle = color; c.fill(path); },
    line(path, color, width, least = 1) { c.strokeStyle = color; c.lineWidth = Math.max(width, (least * dpr) / px); c.stroke(path); },
    disc(x, y, r, fill, edge, width = 0.08) {
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      if (fill) { c.fillStyle = fill; c.fill(); }
      if (edge) { c.strokeStyle = edge; c.lineWidth = width; c.stroke(); }
    },
    sign(name, x, y, color, size = 0.9, width = 1.9) {
      const k = size / 24;
      c.save();
      c.translate(x - 12 * k, y - 12 * k);
      c.scale(k, k);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke(glyph(name));
      c.restore();
    },
    dashed(pattern, draw) { c.setLineDash(pattern); draw(); c.setLineDash([]); },
    glow(x, y, r, color, a) {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, alpha(color, a));
      g.addColorStop(0.4, alpha(color, a * 0.42));
      g.addColorStop(1, alpha(color, 0));
      c.fillStyle = g;
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    },
    shaded(blur, y, color, draw) {
      c.save();
      c.shadowColor = color;
      c.shadowBlur = blur * px;
      c.shadowOffsetY = y * px;
      draw();
      c.restore();
    },
  };
  return it;
}
