// The rich manners of the map: the painted land, the buildings, the walled towns and the medallions of the Strategic view, with
// Pebble's borders, plates and colours. The land comes from the app's own cache of painted squares, once for all of them.
import { DIRS, WIDTH, center, corner, key, nearX } from "/world.js";
import { shapeOf } from "/city.js";
import { visible } from "/rules.js";
import { ART, INK, hexPath, makeCanvas } from "/strategic/ink.js";
import { CITY, citySprite } from "/strategic/city-state.js";
import { mapStyle } from "/strategic/map-style.js";
import { Sheet } from "/strategic/sheet.js";
import { PLATE, TOKEN, TOWN, improvementSprite, tokenSprite, townSprite } from "/strategic/symbols.js";
import { hexes, isLand, once } from "./drawing.js";
import { alpha, mix } from "./palettes.js";

const COARSE = 3; // the first level of the app's squares: the whole world in a few of them, blurred

/** The painted land of this world. */
const landOf = (d) => once(d, "atlas", () => {
  const { world, whole } = d, sheet = new Sheet(world), at = (h) => key(h.q, h.r);
  sheet.update({ explored: new Set(whole.explored), seen: visible(world, whole), cleared: new Set([...whole.towns, ...whole.cities, ...whole.towns.flatMap((t) => t.improvements)].map(at)) });
  return sheet;
});
/** Puts the land on the canvas. Returns whether some of it is still missing. */
function land(c, d, view) {
  const sheet = landOf(d), was = c.getTransform();
  c.setTransform(1, 0, 0, 1, 0, 0);
  sheet.seed(view, COARSE);
  const coming = sheet.draw(c, view);
  c.setTransform(was);
  return coming;
}

const own = (d) => once(d, "own", () => { const path = new Path2D(); for (const t of d.lands) path.addPath(t.area); return path; });
const wild = (d) => once(d, "wild", () => { const path = new Path2D(own(d)); path.rect(d.home.x - 90, d.home.y - 90, 180, 180); return path; });
/** What nobody has seen yet, as far as the map can be moved. */
const unknown = (d) => once(d, "unknown", () => {
  const path = new Path2D(), known = new Set(d.whole.explored);
  for (const t of d.world.tiles.values()) {
    const c = center(t.q, t.r), x = nearX(c.x, d.home.x);
    if (!known.has(t.key) && Math.abs(x - d.home.x) < 52 && Math.abs(c.y - d.home.y) < 62) path.addPath(hexPath(1.02, 0, x, c.y));
  }
  return path;
});

const ground = (d, size, round) => hexes(d, `ground${size},${round}`, () => true, size, round);
/** The outline of each town without its corners, like a stone in water. */
const shores = (d) => once(d, "shores", () => d.lands.map(({ id, town }) => {
  const path = new Path2D(), next = new Map(), name = (p) => p.x.toFixed(2) + "," + p.y.toFixed(2);
  const mine = new Map(d.tiles.filter((t) => t.owner === id).map((t) => [key(t.q, t.r), t]));
  for (const t of mine.values()) DIRS.forEach(([a, b], i) => {
    if (mine.has(key(t.q + a, t.r + b))) return;
    const shift = t.x - center(t.q, t.r).x, [from, to] = [corner(t.q, t.r, i), corner(t.q, t.r, (i + 1) % 6)].map((p) => ({ x: p.x + shift, y: p.y }));
    next.set(name(from), { from, to });
  });
  while (next.size) {
    let points = [], at = next.keys().next().value;
    while (next.has(at)) {
      const { from, to } = next.get(at);
      next.delete(at);
      points.push(from, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
      at = name(to);
    }
    const near = (n) => points[(n + points.length) % points.length], between = (a, b) => [(a.x + b.x) / 2, (a.y + b.y) / 2];
    for (let n = 0; n < 5; n++) points = points.map((p, i) => ({ x: (near(i - 1).x + 2 * p.x + near(i + 1).x) / 4, y: (near(i - 1).y + 2 * p.y + near(i + 1).y) / 4 }));
    path.moveTo(...between(near(-1), points[0]));
    points.forEach((p, i) => path.quadraticCurveTo(p.x, p.y, ...between(p, near(i + 1))));
    path.closePath();
  }
  return { path, town };
}));

/** A soft veil over the land. Away from the towns it is as thick as `far`, over them it is gone. What nobody has seen is all veil.
 * It is drawn small, once for each colour, and laid over the land: large, it is as soft as it should be. */
function veil(c, d, color, far, hem) {
  const w = 104, h = 124, k = 6, x = d.home.x - w / 2, y = d.home.y - h / 2;
  const it = once(d, ["veil", color, far, hem].join(), () => {
    const small = makeCanvas(w * k, h * k), v = small.getContext("2d");
    v.setTransform(k, 0, 0, k, -x * k, -y * k);
    v.lineJoin = "round";
    v.fillStyle = v.strokeStyle = color;
    v.globalAlpha = far;
    v.fillRect(x, y, w, h);
    v.globalAlpha = 1;
    v.fill(unknown(d));
    v.globalAlpha = 0.3;
    for (const wide of [1.8, 0.9]) { v.lineWidth = wide; v.stroke(unknown(d)); }
    v.globalCompositeOperation = "destination-out";
    v.globalAlpha = 0.24;
    for (let wide = hem; wide > 0.2; wide -= hem / 7) { v.lineWidth = wide; v.stroke(own(d)); }
    v.globalAlpha = 1;
    v.fill(own(d));
    return small;
  });
  c.drawImage(it, x, y, w, h);
}
/** Evening: the land darkens, and what belongs to a town less. */
function night(c, d, outside, inside) {
  c.globalCompositeOperation = "multiply";
  c.fillStyle = outside;
  c.fill(wild(d), "evenodd");
  c.fillStyle = inside;
  c.fill(own(d));
  c.globalCompositeOperation = "source-over";
}
/** A soft shadow around a town, a little to the south. In strokes, because a blurred one takes longer than all the rest. */
function shade(c, g, path, color, width) {
  c.translate(0, 0.16);
  for (const more of [0.5, 0.36, 0.22, 0.1]) g.line(path, alpha(color, 0.11), width + more);
  c.translate(0, -0.16);
}
/** A lighter land. */
function wash(c, d, outside, inside) {
  c.fillStyle = outside;
  c.fill(wild(d), "evenodd");
  c.fillStyle = inside;
  c.fill(own(d));
}

const edges = new Map();
/** The outline of a drawing, `r` device pixels wide and in one colour, as if it had been cut out. */
function cutout(img, id, r, color) {
  const name = `${id}|${img.width}|${r}|${color}`;
  let it = edges.get(name);
  if (!it) {
    if (edges.size > 60) edges.clear();
    const c = (it = makeCanvas(img.width + 2 * r, img.height + 2 * r)).getContext("2d");
    for (let n = 0; n < 24; n++) c.drawImage(img, r + r * Math.cos((n * Math.PI) / 12), r + r * Math.sin((n * Math.PI) / 12));
    c.globalCompositeOperation = "source-in";
    c.fillStyle = color;
    c.fillRect(0, 0, it.width, it.height);
    edges.set(name, it);
  }
  return it;
}

/**
 * The drawings on the land, from north to south. colors: of the towns.
 * base: the plate of a building, or that of today. free: no plate, and the building is cut out with an edge of this colour. edge: { color, width } of what
 * is cut out. dark: at night the medallions step back, or they are brighter than the buildings
 */
function pieces(c, d, p, { base, edge, dark, ring, size = 1, free }) {
  const px = landOf(d).resolution;
  const put = (img, box, x, y, k) => c.drawImage(img, x + (box[0] * k) / ART, y + (box[1] * k) / ART, ((box[2] - box[0]) * k) / ART, ((box[3] - box[1]) * k) / ART);
  const cut = (img, id, box, x, y, k, color = edge.color) => {
    const one = ((box[2] - box[0]) * k) / ART / img.width, r = Math.max(2, Math.round(edge.width / one)), out = cutout(img, id, r, color);
    c.drawImage(out, x + (box[0] * k) / ART - r * one, y + (box[1] * k) / ART - r * one, out.width * one, out.height * one);
    put(img, box, x, y, k);
  };
  const all = [
    ...d.works.map((w) => ({ y: w.y - 0.01, draw: () => {
      const img = improvementSprite(w, p.towns[w.town], (px * size) / ART, base);
      free ? cut(img, [w.kind, w.status, w.level, p.towns[w.town]].join(), PLATE, w.x, w.y, size, free) : put(img, PLATE, w.x, w.y, size);
    } })),
    ...d.towns.map((t) => ({ y: t.y, draw: () => cut(townSprite(t.step, p.towns[t.town], px / ART), "town" + t.town + t.step + p.towns[t.town], TOWN, t.x, t.y + 0.12, 1.02) })),
    ...d.cities.map((t) => ({ y: t.y, draw: () => cut(citySprite((px * 0.86) / ART, shapeOf(t)), "city" + shapeOf(t), CITY, t.x, t.y + 0.12, 0.86) })),
  ].sort((a, b) => a.y - b.y);
  for (const it of all) it.draw();
  const colorOf = (color) => (dark ? mix(color, INK, 0.42) : color);
  const token = (u, x, y, r) => {
    if (ring) {
      c.beginPath();
      c.arc(x, y, r + ring.width, 0, 7);
      c.fillStyle = ring.color;
      c.fill();
    }
    put(tokenSprite(u.type, u.kind, colorOf(p.towns[u.town ?? 0]), px / ART, dark ? mix(p.raised, "#ffffff", 0.16) : "#ffffff"), TOKEN, x, y, (r * ART) / 43);
  };
  for (const w of d.workers) token({ ...w, type: "worker" }, w.x + 0.5, w.y + (dark ? 0.5 : 0.46), dark ? 0.28 : 0.32);
  for (const u of d.units) token({ type: u.kind }, u.x, u.y, 0.42);
}

/** A plate that is drawn here instead of the one of today. */
const plate = (id, draw) => ({ id, draw });
const soft = hexPath(45, 15), rounder = hexPath(47, 7), inner = hexPath(38.5, 5);
const dots = (g, d, casing, color, width = 0.12) => {
  if (casing) for (const r of d.roads) { g.line(r.land, casing, width * 2.1, 4); g.line(r.sea, casing, width * 2.1, 4); }
  g.dashed([0.001, width * 2.2], () => d.roads.forEach((r) => { g.line(r.land, color, width, 2.4); g.line(r.sea, color, width, 2.4); }));
};

export const ATLAS = {
  /** The land and the buildings as they are today. Pebble draws the borders and the rings. */
  painted(c, g, d, p, dark, view) {
    const coming = land(c, d, view);
    if (dark) night(c, d, "#56658c", "#8e97b4");
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      g.fill(t.area, alpha(color, dark ? 0.2 : 0.17));
      g.line(t.edge, dark ? "#0b0d12b0" : "#ffffff", 0.3, 6);
      g.line(t.edge, color, 0.15, 3.2);
    }
    dots(g, d, alpha(INK, 0.4), "#ffffff");
    // At night a plate is not as bright as a lamp.
    const base = !dark ? undefined : plate("painted", (s, color) => { s.path(rounder, mix(color, INK, 0.12), mix(color, INK, 0.7), 2); s.path(inner, mix(color, "#2a2c38", 0.62), mix(color, INK, 0.6), 1.3); });
    pieces(c, d, p, { base, edge: { color: "#ffffff", width: 0.07 }, dark });
    return coming;
  },

  /** The same drawings. The land goes pale where no town is, down to the colour of the page. */
  mist(c, g, d, p, dark, view) {
    const coming = land(c, d, view);
    if (dark) night(c, d, "#4c5a72", "#76819c");
    else wash(c, d, "#ffffff40", "#ffffff73");
    veil(c, d, p.bg, 0.8, 2.3);
    const casing = dark ? alpha("#0c1412", 0.74) : alpha("#f8f9f7", 0.64);
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      g.fill(t.area, alpha(color, dark ? 0.05 : 0.035));
      g.line(t.inner, alpha(color, dark ? 0.18 : 0.14), 0.22, 2.6);
      g.line(t.edge, casing, 0.128, 2.4);
      g.line(t.edge, alpha(color, 0.94), 0.082, 1.85);
    }
    dots(g, d, null, alpha(p.ink, dark ? 0.46 : 0.36), 0.072);
    const base = mapStyle({ id: "mist", mode: dark ? "dark" : "light" }).plate;
    pieces(c, d, p, { base, edge: { color: dark ? alpha(p.bg, 0.8) : "#ffffff", width: 0.09 }, dark });
    return coming;
  },

  /** One dark line around everything, with the colour of the town inside it. */
  outline(c, g, d, p, dark, view) {
    const coming = land(c, d, view), line = p.ink;
    if (dark) night(c, d, "#46506c", "#6d7690");
    else wash(c, d, "#ffffff3d", "#ffffff80");
    g.fill(unknown(d), alpha(p.bg, 0.86));
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      c.save();
      c.clip(t.area);
      g.line(t.edge, color, 0.62, 10);
      c.restore();
      g.line(t.area, line, 0.1, 2.6);
    }
    for (const r of d.roads) for (const [color, w] of [[line, 0.2], [dark ? "#5b5b58" : "#ffffff", 0.1]]) { g.line(r.land, color, w, w * 26); g.dashed([0.2, 0.2], () => g.line(r.sea, color, w, w * 26)); }
    const base = plate("outline" + line + dark, (s, color, ground) => { s.path(soft, dark ? mix(color, "#1c1c1c", 0.62) : mix(ground, "#ffffff", 0.7), line, 4.6); });
    pieces(c, d, p, { base, edge: { color: line, width: 0.05 }, dark, ring: dark ? null : { color: line, width: 0.03 } });
    return coming;
  },

  /** Every town is one smooth piece that lies on the land, and its buildings stand on round stones. */
  stones(c, g, d, p, dark, view) {
    const coming = land(c, d, view), rim = dark ? "#d9d6cf" : "#ffffff";
    if (dark) night(c, d, "#505c7c", "#7a84a0");
    else wash(c, d, "#ffffff40", "#ffffff33");
    g.fill(unknown(d), p.fog);
    for (const t of d.lands) {
      const color = p.towns[t.town] ?? p.soft;
      shade(c, g, t.area, dark ? "#000000" : "#2a241c", 0.34);
      g.fill(t.area, alpha(dark ? mix(color, "#16181d", 0.6) : mix(color, "#ffffff", 0.66), 0.84)); // the land can still be felt below it
      g.line(t.area, rim, 0.24, 5);
    }
    dots(g, d, null, dark ? "#ffffffb0" : "#ffffff", 0.17);
    const base = plate("stones" + dark, (s, color) => {
      s.at(0, 3.5, 1, () => s.oval(0, 0, 46, 44, alpha(mix(color, INK, 0.5), 0.45)));
      s.oval(0, 0, 46, 44, dark ? mix(color, "#22242a", 0.35) : "#ffffff");
      s.oval(0, 0, 41, 39, dark ? mix(color, "#1c1e24", 0.55) : mix(color, "#ffffff", 0.8));
    });
    pieces(c, d, p, { base, edge: { color: rim, width: 0.1 }, dark });
    return coming;
  },

  /** The painted land, cut into rounded tiles. A town is a group of tiles in its colour. */
  tiles(c, g, d, p, dark, view) {
    const coming = land(c, d, view), all = ground(d, 0.915, 0.27), works = once(d, "tiles-works", () => { const path = new Path2D(); for (const w of d.works) path.addPath(hexPath(0.915, 0.27, w.x, w.y)); return path; });
    if (dark) night(c, d, "#56658a", "#7f8aa8");
    else wash(c, d, "#ffffff1f", "#ffffff4d");
    const gaps = once(d, "gaps", () => { const path = new Path2D(all); path.rect(d.home.x - 90, d.home.y - 90, 180, 180); return path; });
    p.towns.forEach((color, n) => g.fill(hexes(d, "tiles" + n, (t) => t.town === n && isLand(t), 0.93, 0.27), alpha(color, 0.3)));
    c.fillStyle = p.bg;
    c.fill(gaps, "evenodd");
    g.fill(works, dark ? mix(p.surface, "#ffffff", 0.06) : "#ffffff");
    p.towns.forEach((color, n) => {
      g.line(hexes(d, "rims" + n, (t) => t.town === n, 0.875, 0.25), color, 0.085, 2);
    });
    g.line(hexes(d, "rims-1", (t) => t.town === -1 && t.owner, 0.875, 0.25), p.soft, 0.07, 1.8);
    dots(g, d, alpha(INK, 0.3), "#ffffff", 0.11);
    pieces(c, d, p, { base: plate("bare", () => {}), size: 1.08, edge: { color: dark ? p.bg : "#ffffff", width: 0.1 }, dark });
    return coming;
  },

  /** No tiles at all: a town has a smooth shore, and its buildings stand free on the land. */
  afloat(c, g, d, p, dark, view) {
    const coming = land(c, d, view), rim = dark ? "#e4e8dc" : "#ffffff";
    if (dark) night(c, d, "#54627f", "#8b93ad");
    else wash(c, d, "#ffffff2b", "#ffffff2b");
    g.fill(unknown(d), alpha(p.fog, 0.9));
    for (const { path, town } of shores(d)) {
      const color = p.towns[town] ?? p.soft;
      shade(c, g, path, dark ? "#000000" : "#2c301f", 0.52);
      g.fill(path, alpha(dark ? mix(color, "#20242c", 0.35) : mix(color, "#ffffff", 0.45), dark ? 0.5 : 0.55));
      g.line(path, rim, 0.52, 9);
      g.line(path, color, 0.24, 4.4);
    }
    dots(g, d, null, rim, 0.14);
    pieces(c, d, p, { base: plate("bare", () => {}), free: dark ? "#20261c" : rim, size: 1.04, edge: { color: rim, width: 0.07 }, dark });
    return coming;
  },
};
