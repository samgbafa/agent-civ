// What is painted on the strategic canvases. The terrain and the pieces themselves are shared.
import { FIND_COLOR } from "../world.js";
import { ART, INK, PALETTE as P, alpha, hexPath, mix } from "./ink.js";
import { TABLE, traceTile } from "./terrain.js";

// Amount of page colour over explored land away from town borders.
const MIST_TERRAIN_FADE = 0.62;
const ivory = "#fff3d2", brass = "#f0c25c";
const torn = new Path2D();
traceTile(torn, 0, 0, "torn");
const softReveal = hexPath(1, 0.18);
const engravedSize = { town: 30, plate: 7.5, tokenFloor: (type) => type === "worker" ? 9 : 11.5 };
const mistSize = { town: 20, plate: 4, tokenFloor: (type, scale) => Math.min(engravedSize.tokenFloor(type), 1.75 + 1.22 * scale) };

function ellipsePath(cx, cy, rx, ry) {
  const p = new Path2D();
  p.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  return p;
}

const siteHalo = ellipsePath(0, -1 / ART, 38 / ART, 38 / ART);
const siteHaloLength = (2 * Math.PI * 38) / ART;

function softWash(ctx, cx, cy, rx, ry, inner, mid, outer) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  const grad = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.62, mid);
  grad.addColorStop(1, outer);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function engravedBorder(ctx, line, { town: { color }, area, edge, inner }, scale) {
  ctx.fillStyle = alpha(color, scale < 14 ? 0.36 : 0.15);
  ctx.fill(area);
  ctx.save();
  ctx.clip(area);
  line(ctx, edge, alpha(color, 0.12), 0.95);
  line(ctx, edge, alpha(color, 0.2), 0.5);
  ctx.restore();
  line(ctx, edge, mix(color, INK, 0.72), 0.17, 4);
  line(ctx, edge, color, 0.115, 2.6);
  line(ctx, edge, alpha(mix(color, "#ffffff", 0.55), 0.8), 0.022, 0.5);
  if (scale > 16) line(ctx, inner, mix(color, INK, 0.25), 0.035, 1);
}

function mistBorder(lift, casing, dark) {
  return (ctx, line, { town: { color }, edge, area, inner }, scale) => {
    const rim = lift ? mix(color, "#ffffff", lift) : color;
    ctx.fillStyle = alpha(color, scale < 14 ? (dark ? 0.16 : 0.13) : (dark ? 0.045 : 0.032));
    ctx.fill(area);
    line(ctx, inner, alpha(rim, dark ? 0.18 : 0.14), 0.22, 2.6);
    line(ctx, edge, casing, 0.128, 2.4);
    line(ctx, edge, rim, 0.082, 1.85);
  };
}

const today = {
  table: TABLE,
  size: engravedSize,
  border: engravedBorder,
  find: { fill: alpha(FIND_COLOR, 0.26), edge: [alpha(INK, 0.8), 0.15, 3.6], rim: [FIND_COLOR, 0.085, 2.1] },
  roads: { land: [[alpha("#f3e3b8", 0.6), 0.15, 2.4], ["#4c3626", 0.075, 1.4, [0.001, 0.17]]],
    sea: [[alpha("#133f50", 0.8), 0.085, 2, [0.13, 0.13]], ["#f3ecd2", 0.045, 1, [0.13, 0.13]]] },
  reveal: { path: torn, fill: P.parchment, line: "#b08a55" },
  progress: { path: hexPath(47 / ART, 7 / ART), length: 4.75, edge: INK, light: "#ffe08a" },
  focus: { light: ivory, edge: INK, accent: brass, town: "#fff6dc", hover: "rgba(255,250,232,.95)", hex: "#fff6d8", fill: "rgba(255,250,230,.12)" },
  path: { light: ivory, edge: INK, text: "#fffaf0", font: "Georgia, serif", plan: ivory, flag: P.brass },
  sites: {
    halo: "rgba(255,226,140,.26)", edge: INK, accent: brass, plaque: P.navy, stars: "#ffd76a",
    range: "rgba(255,246,210,.2)", rangeEdge: "rgba(35,34,44,.4)", close: "rgba(255,244,205,.95)", far: "rgba(255,246,214,.4)",
    wrong: "rgba(178,42,32,.3)", hatch: "rgba(150,26,20,.55)", alert: "#e2503f",
    shape: (w) => new Path2D(`M${-w} -.25H${w}L${w + 0.13} 0 ${w} .25H${-w}L${-w - 0.13} 0z`),
  },
  chart: { field: P.parchment, rim: ivory, edge: INK, box: ivory, boxEdge: "rgba(16,24,36,.75)", city: "#f7f4ee", unit: "#fff8e2", memory: "#c0ab84", tint: 0.62, round: 0 },
};

function mist({ page, ink, tile, rule, shade, lift, edge, accent, alert, rim, dark }) {
  const casing = dark ? alpha("#0c1412", 0.74) : alpha("#f8f9f7", 0.64);
  const radii = (footprint) => [28 * footprint, 12.5 * Math.min(1.08, 0.72 + 0.28 * footprint)];
  const planned = (g, color, footprint = 1) => {
    const tone = lift ? mix(color, "#ffffff", lift) : color;
    const [rx, ry] = radii(footprint);
    if (dark) softWash(g.ctx, 0, 2, 34, 30, alpha("#dce8e0", 0.12), alpha("#dce8e0", 0.04), alpha("#dce8e0", 0));
    softWash(g.ctx, 0, 14, rx + 5, ry + 3, dark ? alpha("#293832", 0.54) : alpha("#f5f1e4", 0.62), dark ? alpha("#1f2b27", 0.26) : alpha("#f5f1e4", 0.32), alpha("#f5f1e4", 0));
    g.ctx.setLineDash([4.5, 4]);
    g.oval(0, 14, rx + 2, ry + 1.5, null, alpha(tone, dark ? 0.88 : 0.8), 1.45);
    g.ctx.setLineDash([]);
  };
  const draw = (g, color, _ground, status, footprint = 1) => {
    if (status === "planned") return planned(g, color, footprint);
    const [rx, ry] = radii(footprint);
    if (status === "building") {
      if (dark) softWash(g.ctx, 0, 2, 35, 31, alpha("#f3e6c6", 0.11), alpha("#e4d9bc", 0.04), alpha("#e4d9bc", 0));
      softWash(g.ctx, 0, 15, rx + 8, ry + 4, dark ? alpha("#6e6348", 0.52) : alpha("#e7d4aa", 0.78), dark ? alpha("#5c533c", 0.28) : alpha("#e7d4aa", 0.44), alpha("#e7d4aa", 0));
      g.shadow(3.5, 17.5, rx * 0.88, ry * 0.72, dark ? 0.36 : 0.16);
      g.ctx.setLineDash([3.5, 3.8]);
      g.oval(0, 15, rx + 3, ry + 1.5, null, dark ? alpha("#ffd97d", 0.5) : alpha("#8a6830", 0.42), 1);
      g.ctx.setLineDash([]);
      return;
    }
    if (status === "rests") {
      if (dark) softWash(g.ctx, 0, 2, 35, 31, alpha("#d4dfe6", 0.11), alpha("#c8d6df", 0.04), alpha("#c8d6df", 0));
      softWash(g.ctx, 0, 15, rx + 7, ry + 3.5, dark ? alpha("#4c565c", 0.54) : alpha("#d7d3c6", 0.74), dark ? alpha("#3c464c", 0.28) : alpha("#d7d3c6", 0.38), alpha("#d7d3c6", 0));
      g.shadow(3.5, 17.5, rx * 0.86, ry * 0.7, dark ? 0.38 : 0.17);
      g.ctx.setLineDash([2.5, 4]);
      g.oval(0, 15, rx + 2.5, ry + 1.4, null, dark ? alpha("#b5c4ce", 0.58) : alpha("#68747c", 0.5), 1.05);
      g.ctx.setLineDash([]);
      return;
    }
    if (status === "failed") {
      if (dark) softWash(g.ctx, 0, 2, 34, 30, alpha("#e4dcd8", 0.1), alpha("#dcd4d0", 0.03), alpha("#dcd4d0", 0));
      softWash(g.ctx, 0, 15, rx + 5, ry + 3, dark ? alpha("#3a3734", 0.62) : alpha("#c9c1b2", 0.65), dark ? alpha("#3a3734", 0.28) : alpha("#c9c1b2", 0.3), alpha("#c9c1b2", 0));
      g.shadow(3, 17.5, rx * 0.85, ry * 0.68, dark ? 0.4 : 0.2);
      return;
    }
    // Feathered organic clearing + grounded directional cast shadow (no hard oval coaster).
    if (dark) {
      softWash(g.ctx, 0, 2, 36, 32, alpha("#e4efe8", 0.13), alpha("#dce8e0", 0.05), alpha("#dce8e0", 0));
      softWash(g.ctx, 0, 15, rx + 6, ry + 3.5, alpha("#968e76", 0.32), alpha("#6c6b5c", 0.14), alpha("#6c6b5c", 0));
      g.shadow(4.5, 17.5, rx * 0.88, ry * 0.72, 0.46);
    } else {
      softWash(g.ctx, 0, 15, rx + 7, ry + 3.8, alpha("#f6edd8", 0.74), alpha("#efe2c3", 0.38), alpha("#efe2c3", 0));
      g.shadow(4.5, 17.5, rx * 0.86, ry * 0.7, 0.22);
    }
  };
  return {
    table: page,
    frameKnown: true,
    size: mistSize,
    terrain: { page, shade, fade: MIST_TERRAIN_FADE, dark },
    border: mistBorder(lift, casing, dark),
    find: { fill: alpha(ink, 0.045), edge: [alpha(page, 0.7), 0.125, 3], rim: [alpha(ink, 0.6), 0.065, 1.5] },
    roads: {
      land: [[alpha(ink, dark ? 0.46 : 0.36), 0.072, 1.25, [0.001, 0.2]]],
      sea: [[alpha(ink, dark ? 0.46 : 0.36), 0.072, 1.25, [0.04, 0.21]]],
    },
    plate: { id: `mist-ground:${dark ? "dark" : "light"}:`, grounded: true, dark, lift, draw, planned },
    reveal: { path: softReveal, fill: page, line: rule },
    progress: { path: siteHalo, length: siteHaloLength, edge: dark ? "#141c18" : "#664d1b", light: dark ? "#ffd972" : "#eba926" },
    tokenRim: rim,
    focus: { light: rim, edge, accent, town: rim, hover: rim, hex: rim, fill: alpha(rim, 0.15), selectedFill: alpha(accent, dark ? 0.18 : 0.15) },
    path: { light: rim, edge, text: "#ffffff", font: "system-ui, sans-serif", plan: rim, flag: rim },
    sites: {
      halo: alpha(accent, 0.22), edge, accent, plaque: tile, stars: accent,
      range: alpha(accent, 0.13), rangeEdge: alpha(edge, 0.4), close: alpha(accent, 0.9), far: alpha(accent, 0.52),
      wrong: alpha(alert, 0.22), hatch: alpha(alert, 0.64), alert,
      shape(w) { const path = new Path2D(); path.roundRect(-w - 0.11, -0.25, 2 * w + 0.22, 0.5, 0.25); return path; },
    },
    chart: { field: page, rim, edge, box: ink, boxEdge: alpha(page, 0.85), city: rim, unit: rim, memory: page, tint: 0.66, fade: MIST_TERRAIN_FADE, round: 1.2 },
  };
}

const modes = {
  light: mist({ page: "#f8f9f7", ink: "#1b211e", tile: "#ffffff", rim: "#ffffff", rule: "#dde3dd", edge: "#1b211e", accent: "#a5680f", alert: "#c62d20", dark: false }),
  dark: mist({ page: "#0f1413", ink: "#ecf1ee", tile: "#26312d", rim: "#dce9e2", rule: "#2f3a36", shade: "#7b8d98", lift: 0.22, edge: "#141c18", accent: "#ffc973", alert: "#ff7766", dark: true }),
};

export const mapStyle = ({ id, mode }) => id === "mist" ? modes[mode] : today;