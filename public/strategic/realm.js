// Shapes that follow the state: territory outlines and the lines between towns.
// Coordinates are unwrapped around the town or the start of the path.
import { DIRS, TOWN_RADIUS, center, corner, isWater, key, nearX } from "../world.js";

/** A hex path as plane points that never jump across the seam. */
export function unwrap(path) {
  const out = [];
  for (const h of path) {
    const c = center(h.q, h.r);
    if (out.length) c.x = nearX(c.x, out.at(-1).x);
    out.push(c);
  }
  return out;
}

/** Per town, city state or find: { town, x, y, area, edge, inner } with Path2D outlines pulled in from the hex edges. */
export function territories(towns, owner) {
  return towns.map((town) => {
    const home = center(town.q, town.r), mine = (q, r) => owner.get(key(q, r)) === town.id;
    const starts = new Map(), n = TOWN_RADIUS + 1;
    for (let a = -n; a <= n; a++)
      for (let b = -n; b <= n; b++) {
        const q = town.q + a, r = town.r + b;
        if (mine(q, r)) DIRS.forEach(([dq, dr], i) => mine(q + dq, r + dr) || starts.set(`${q},${r},${i}`, [q, r, i]));
      }
    const area = new Path2D(), edge = new Path2D(), inner = new Path2D();
    const loops = [];
    while (starts.size) {
      const loop = [];
      let [q, r, i] = starts.values().next().value;
      while (starts.delete(`${q},${r},${i}`)) {
        const p = corner(q, r, (i + 1) % 6), j = (i + 1) % 6, nq = q + DIRS[j][0], nr = r + DIRS[j][1];
        if (mine(nq, nr)) {
          const c = center(q + DIRS[i][0], r + DIRS[i][1]);
          loop.push([p.x, p.y, p.x - c.x, p.y - c.y]);
          [q, r, i] = [nq, nr, (i + 5) % 6];
        } else {
          const c = center(q, r);
          loop.push([p.x, p.y, c.x - p.x, c.y - p.y]);
          i = j;
        }
      }
      loops.push(loop);
    }
    const trace = (path, inset) => {
      for (const loop of loops) {
        const pts = loop.map(([x, y, dx, dy]) => [x + dx * inset, y + dy * inset]);
        pts.forEach((b, k) => {
          const a = pts[(k + pts.length - 1) % pts.length], c = pts[(k + 1) % pts.length], t = 0.2;
          path[k ? "lineTo" : "moveTo"](b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t);
          path.quadraticCurveTo(b[0], b[1], b[0] + (c[0] - b[0]) * t, b[1] + (c[1] - b[1]) * t);
        });
        path.closePath();
      }
    };
    trace(area, 0.02);
    trace(edge, 0.1);
    trace(inner, 0.225);
    return { town, x: home.x, y: home.y, area, edge, inner };
  });
}

/** A path with rounded turns as [{x, y, wet}] close enough together to draw as lines. */
function smooth(world, path) {
  const c = unwrap(path), out = [];
  const wet = path.map((h) => isWater(world.tiles.get(key(h.q, h.r))));
  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  c.forEach((p, i) => {
    if (!i || i === c.length - 1) return out.push({ ...p, wet: wet[i] });
    const a = lerp(p, c[i - 1], 0.3), b = lerp(p, c[i + 1], 0.3);
    if (wet[i] !== wet[i - 1]) out.push({ ...lerp(p, c[i - 1], 0.5), wet: wet[i - 1] || wet[i] });
    for (let n = 0; n <= 5; n++) out.push({ ...lerp(lerp(a, p, n / 5), lerp(p, b, n / 5), n / 5), wet: wet[i] });
  });
  return out;
}

/** Land and sea parts of a road, and `open`: the same line where no building covers it. */
export function road(world, path, covered) {
  const pts = smooth(world, path), land = new Path2D(), sea = new Path2D(), open = new Path2D();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], part = a.wet && b.wet ? sea : land;
    if (i === 1 || (a.wet && b.wet) !== (pts[i - 2].wet && a.wet)) part.moveTo(a.x, a.y);
    part.lineTo(b.x, b.y);
  }
  let down = false;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 0.08));
    for (let k = 0; k < n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
      const clear = !covered.some((c) => Math.hypot(nearX(c.x, x) - x, c.y - y) < c.size);
      if (clear) open[down ? "lineTo" : "moveTo"](x, y);
      down = clear;
    }
  }
  const xs = pts.map((p) => p.x);
  return { land, sea, open, x: pts[0].x, x0: Math.min(...xs), x1: Math.max(...xs) };
}
