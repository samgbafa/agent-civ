// The engraver's tools: palette, a pen that draws SVG path strings on canvas, paper grain.
import { hash } from "../world.js";

export const INK = "#2b2a33";
export const PALETTE = {
  ocean: "#1f5f7a", coast: "#3fa3a8", grass: "#7fa648", plains: "#c9b45c", desert: "#e6cf94",
  tundra: "#a3a88e", snow: "#eef2ef", forest: "#2f6a3a", jungle: "#1f7a4a", rock: "#8d8478",
  ivory: "#efe3c6", stone: "#cdb68e", timber: "#8a5a34", brass: "#d8ab54", parchment: "#e8d9b5",
  sepia: "#7d6340", navy: "#10263b", terracotta: "#c8553a",
};
/** Art is drawn in units of 1/ART hex radii. */
export const ART = 57.5;
/** Bounded, half-octave quantized raster density (device pixels per art unit) so sprites stay sharp without zoom churn or giant bitmaps. */
export const spritePx = (px) => Math.min(6, Math.pow(2, Math.ceil(Math.log2(Math.max(0.125, px)) * 2) / 2));

const channels = new Map();
function rgb(hex) {
  let c = channels.get(hex);
  if (!c) channels.set(hex, (c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))));
  return c;
}
const toHex = (c) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => {
  const p = rgb(a), q = rgb(b);
  return toHex(p.map((v, i) => v + (q[i] - v) * t));
};
export const alpha = (hex, a) => `rgba(${rgb(hex).join(",")},${a})`;
export const grey = (hex) => {
  const [r, g, b] = rgb(hex), l = r * 0.3 + g * 0.59 + b * 0.11;
  return toHex([l * 0.86 + 18, l * 0.85 + 17, l * 0.82 + 17]);
};

export function makeCanvas(w, h = w) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

const paths = new Map();
function shape(d) {
  let p = paths.get(d);
  if (!p) paths.set(d, (p = new Path2D(d)));
  return p;
}

/**
 * A pen over a context already scaled to art units. `px` is device pixels per art unit:
 * no line gets thinner than a hairline. `tone` recolours everything, for ghosts and ruins.
 */
export function pen(ctx, px, tone = (c) => c) {
  let scale = 1;
  const stroke = (color, width) => {
    ctx.strokeStyle = tone(color);
    ctx.lineWidth = Math.max(width, 0.7 / (px * scale));
  };
  ctx.lineCap = ctx.lineJoin = "round";
  const g = {
    ctx,
    path(d, fill, color = INK, width = 1) {
      const p = typeof d === "string" ? shape(d) : d;
      if (fill) {
        ctx.fillStyle = tone(fill);
        ctx.fill(p);
      }
      if (color) {
        stroke(color, width);
        ctx.stroke(p);
      }
    },
    line(d, color = INK, width = 0.8) {
      g.path(d, null, color, width);
    },
    oval(x, y, rx, ry, fill, color = null, width = 1) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      if (fill) {
        ctx.fillStyle = tone(fill);
        ctx.fill();
      }
      if (color) {
        stroke(color, width);
        ctx.stroke();
      }
    },
    shadow(x, y, rx, ry, a = 0.22) {
      ctx.save();
      ctx.globalAlpha *= a;
      g.oval(x, y, rx, ry, "#1d2430");
      ctx.restore();
    },
    at(x, y, k, draw) {
      const outer = scale;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(k, k);
      scale *= k;
      draw(g);
      scale = outer;
      ctx.restore();
    },
  };
  return g;
}

/** Pointy-top hexagon with rounded corners, centred on the origin. */
export function hexPath(radius, round = 0, x = 0, y = 0) {
  const p = new Path2D();
  const pts = [...Array(6)].map((_, i) => {
    const a = (Math.PI / 180) * (60 * i - 90);
    return [x + Math.cos(a) * radius, y + Math.sin(a) * radius];
  });
  const t = round / radius;
  pts.forEach((b, i) => {
    const a = pts[(i + 5) % 6], c = pts[(i + 1) % 6];
    p[i ? "lineTo" : "moveTo"](b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t);
    p.quadraticCurveTo(b[0], b[1], b[0] + (c[0] - b[0]) * t, b[1] + (c[1] - b[1]) * t);
  });
  p.closePath();
  return p;
}

let grain, grinding;
const GRAIN_SIZE = 256;

/** The live map can finish the grain at once; a still picture can prepare it in shorter batches. */
function grainRows(count) {
  const n = GRAIN_SIZE;
  if (!grinding) {
    const canvas = makeCanvas(n), ctx = canvas.getContext("2d");
    grinding = { canvas, ctx, img: ctx.createImageData(n, n), row: 0 };
  }
  const { canvas, ctx, img, row } = grinding, until = Math.min(row + count, n);
  const s = (t) => t * t * (3 - 2 * t);
  const value = (x, y, cells, seed) => {
    const fx = (x / n) * cells, fy = (y / n) * cells, i = Math.floor(fx), j = Math.floor(fy);
    const u = s(fx - i), v = s(fy - j), at = (a, b) => hash(a % cells, b % cells, seed);
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
    return top + (at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u - top) * v;
  };
  for (let y = row; y < until; y++)
    for (let x = 0; x < n; x++) {
      const m = 0.4 * value(x, y, 4, 1) + 0.28 * value(x, y, 11, 2) + 0.16 * value(x, y, 37, 3) + 0.16 * hash(x, y, 4);
      const o = (y * n + x) * 4, v = 205 + 62 * m;
      img.data[o] = v;
      img.data[o + 1] = v - 1;
      img.data[o + 2] = v - 5;
      img.data[o + 3] = 255;
    }
  if (until === n) {
    ctx.putImageData(img, 0, 0);
    grain = canvas;
    grinding = null;
  } else grinding.row = until;
  return grain;
}

/** Seamless mottled wash, multiplied over paint so flat colour looks brushed on paper. */
export const paperGrain = () => grain ?? grainRows(GRAIN_SIZE);

export async function warmPaperGrain(idle) {
  while (!grain) {
    await idle();
    if (!grain) grainRows(16);
  }
}
