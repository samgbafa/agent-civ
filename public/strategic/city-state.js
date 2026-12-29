// A city state on the atlas: a round city of white stone and slate, with gold on its towers. No town of the player's looks like it. What stands in
// its middle tells one from another: a dome, a spire or steps, see shapeOf.
import { INK, alpha, makeCanvas, pen } from "./ink.js";

const WHITE = "#f9f6f0", SHADE = "#c6c3ce", SLATE = "#565470", DEEP = "#33314a", GOLD = "#eac264";
export const CITY = [-72, -90, 72, 60];

function hall(g, x, y, k) {
  g.at(x, y, k, () => {
    g.path("M-15 0h30v-16h-30z", WHITE, INK, 1.2);
    g.path("M6 0h9v-16H6z", SHADE, null);
    g.path("M-11 0v-10a2.500 2.500 0 0 1 5 0V0zM-2.500 0v-10a2.500 2.500 0 0 1 5 0V0zM6 0v-10a2.500 2.500 0 0 1 5 0V0z", DEEP, null);
    g.path("M-18-16h36v-4h-36z", GOLD, INK, 1);
    g.path("M-16-20Q-16-41 0-43 16-41 16-20z", SLATE, INK, 1.3);
    g.path("M4-42Q16-39 16-20H7Q9-33 4-42z", DEEP, null);
    g.line("M-10-22q1-11 7-17M-3-22v-18", "#a5a3bd", 1);
    g.line("M0-43v-10", INK, 2.600);
    g.line("M0-43v-10", GOLD, 1.400);
    g.oval(0, -55, 3, 3, GOLD, INK, 1);
  });
}
function tower(g, x, y, k) {
  g.at(x, y, k, () => {
    g.path("M-6.500 0h13v-21h-13z", WHITE, INK, 1.2);
    g.path("M2 0h4.500v-21H2z", SHADE, null);
    g.path("M-1.500-8h3v-6h-3z", DEEP, null);
    g.path("M-8-20Q-8-31 0-32 8-31 8-20z", GOLD, INK, 1.2);
    g.path("M2-31.500Q8-30 8-20H4Q5-27 2-31.500z", "#b98a34", null);
  });
}
function spire(g, x, y, k) {
  g.at(x, y, k, () => {
    g.path("M-13 0h26v-15h-26z", WHITE, INK, 1.2);
    g.path("M5 0h8v-15H5z", SHADE, null);
    g.path("M-3 0v-8a3 3 0 0 1 6 0V0z", DEEP, null);
    g.path("M-15-15h30v-4h-30z", GOLD, INK, 1);
    g.path("M-8-19H8L5-54H-5z", WHITE, INK, 1.2);
    g.path("M2-19h6L5-54H2z", SHADE, null);
    g.path("M-7-33H7l-.5-5h-13z", SLATE, INK, 1);
    g.path("M-9-54H9v-4H-9z", GOLD, INK, 1);
    g.path("M-6-58Q-6-68 0-72 6-68 6-58z", SLATE, INK, 1.2);
    g.line("M0-72v-6", INK, 2);
    g.oval(0, -78, 2.600, 2.600, GOLD, INK, 1);
  });
}
function steps(g, x, y, k) {
  g.at(x, y, k, () => {
    for (const [w, h] of [[23, 0], [17, 10], [11, 20]]) {
      g.path(`M${-w} ${-h}h${2 * w}v-10h${-2 * w}z`, WHITE, INK, 1.2);
      g.path(`M${w - 6} ${-h}h6v-10h-6z`, SHADE, null);
      g.path(`M${-w - 1} ${-h - 10}h${2 * w + 2}v-2.500h${-2 * w - 2}z`, SLATE, INK, 0.8);
    }
    g.path("M-5 0H5L3-32h-6z", GOLD, INK, 1);
    g.path("M-6-32H6v-9H-6z", WHITE, INK, 1.1);
    g.path("M-2-32v-6h4v6z", DEEP, null);
    g.path("M-9-41H9L0-53z", GOLD, INK, 1.2);
  });
}
const MIDDLE = { dome: (g) => hall(g, 0, 12, 1.280), spire: (g) => spire(g, 0, 12, 1.150), steps: (g) => steps(g, 0, 12, 1.150) };
function round(ctx, px, shape) {
  const g = pen(ctx, px);
  g.shadow(4, 27, 58, 24, 0.28);
  g.oval(0, 17, 56, 25, "#ece7da", alpha(INK, 0.7), 1.3);
  g.oval(0, 17, 52.500, 23, null, SLATE, 1.6);
  g.oval(0, 8, 47, 20, SHADE, INK, 1.4);
  g.oval(0, 11, 43, 17.500, "#e6e1d6", alpha(INK, 0.5), 0.8);
  for (const x of [-22, 22]) tower(g, x, -4, 1.050);
  MIDDLE[shape](g);
  for (const x of [-28, 28]) hall(g, x, 13, 0.620);
  const at = (t) => [47 * Math.cos(t), 8 + 20 * Math.sin(t)];
  g.path("M-47 8v13A47 20 0 0 0 47 21V8A47 20 0 0 1-47 8z", WHITE, INK, 1.4);
  g.path("M20 26v13Q43 34 47 21V8Q43 21 20 26z", SHADE, null);
  g.path("M-47 13A47 20 0 0 0 47 13v3.500A47 20 0 0 1-47 16.500z", SLATE, null);
  for (let i = 0; i <= 18; i++) {
    const [x, y] = at((Math.PI * i) / 18);
    g.path(`M${(x - 2.1).toFixed(1)} ${(y + 1).toFixed(1)}v-5h4.200v5z`, i < 7 ? SHADE : WHITE, INK, 0.9);
  }
  for (const t of [1, 0.770, 0.230, 0]) {
    const [x, y] = at(Math.PI * t);
    tower(g, x, y + 13, 1);
  }
  g.path("M-9 42V25a9 9 0 0 1 18 0v17z", SLATE, INK, 1.3);
  g.path("M-5.500 42V27a5.500 5.500 0 0 1 11 0v15z", GOLD, INK, 1);
}

const cache = new Map();
/** A canvas that covers CITY at `px` device pixels per art unit. */
export function citySprite(px, shape) {
  const id = px + shape;
  if (!cache.has(id)) {
    if (cache.size > 20) cache.clear();
    const c = makeCanvas((CITY[2] - CITY[0]) * px, (CITY[3] - CITY[1]) * px), ctx = c.getContext("2d");
    ctx.setTransform(px, 0, 0, px, -CITY[0] * px, -CITY[1] * px);
    round(ctx, px, shape);
    cache.set(id, c);
  }
  return cache.get(id);
}
/** The same as a picture in the interface, that many pixels wide. */
export function cityIcon(size, shape) {
  const px = (size * Math.max(2, window.devicePixelRatio || 1)) / (CITY[3] - CITY[1]), from = citySprite(px, shape), c = makeCanvas(from.width, from.height);
  c.getContext("2d").drawImage(from, 0, 0);
  c.style.height = size + "px";
  c.style.width = Math.round((size * from.width) / from.height) + "px";
  c.setAttribute("aria-hidden", "true");
  return c;
}
