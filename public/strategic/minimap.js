// The whole cylinder, unrolled to fill a small canvas: x LEFT..LEFT + WIDTH, y TOP - 1..BOTTOM + 1.
import { COLS, FIND_COLOR, HEIGHT, LEFT, TOP, WIDTH, borders, center, findLand, nearX } from "../world.js";
import { visible } from "../rules.js";
import { look } from "../look.js";
import { hexPath, makeCanvas, mix } from "./ink.js";
import { mapStyle } from "./map-style.js";
import { survey, traceTile } from "./terrain.js";

const bases = new WeakMap(); // canvas -> { mark, img, ground, drawn }

/** Plane x at the left edge, so that the homeland sits in the middle of the chart. */
export const chartWest = (world) => center(world.start.q, world.start.r).x - WIDTH / 2;

export function drawMinimap(canvas, world, state, view) {
  const { width: w, height: h } = canvas, ctx = canvas.getContext("2d");
  if (!w || !h) return;
  const sx = w / WIDTH, sy = h / (HEIGHT + 2), dot = Math.max(1, Math.min(w, h) / 130), style = mapStyle(look()).chart;
  let base = bases.get(canvas);
  if (base?.world !== world || base.ground.width !== w || base.ground.height !== h)
    bases.set(canvas, (base = { world, mark: null, img: makeCanvas(w, h), ground: makeCanvas(w, h), drawn: new Map() }));
  if (base.style !== style) {
    base.style = style;
    base.mark = null;
    base.drawn.clear();
  }
  if (base.mark === null || base.state !== state) {
    base.state = state;
    const mark = [state.explored.length, state.finds.map((f) => [f.id, f.q, f.r]), state.units.map((u) => [u.q, u.r, u.type]), state.cities.map((c) => [c.id, c.q, c.r]),
      state.towns.map((t) => [t.id, t.color, t.q, t.r, t.improvements.map((i) => [i.q, i.r, i.status])])].join();
    if (base.mark !== mark) {
      base.mark = mark;
      paint(base, state, w, h, sx, sy, dot);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const west = chartWest(world), cut = Math.round(((((west - LEFT) % WIDTH) + WIDTH) % WIDTH) * sx);
  ctx.drawImage(base.img, -cut, 0);
  ctx.drawImage(base.img, w - cut, 0);

  const camera = view.getCamera(), tall = camera.span * view.aspect;
  ctx.lineJoin = "round";
  const y0 = Math.max(0, (camera.y - TOP - tall / 2 + 1) * sy), y1 = Math.min(h, (camera.y - TOP + tall / 2 + 1) * sy);
  if (camera.span >= WIDTH * 0.999) {
    ctx.strokeStyle = style.box;
    ctx.lineWidth = 1.5 * dot;
    ctx.strokeRect(1, y0 + 1, w - 2, Math.max(0, y1 - y0 - 2));
    return;
  }
  for (const off of [-WIDTH, 0, WIDTH]) {
    const box = [(camera.x - west + off - camera.span / 2) * sx, y0, camera.span * sx, y1 - y0];
    if (box[0] > w || box[0] + box[2] < 0) continue;
    ctx.strokeStyle = style.boxEdge;
    ctx.lineWidth = 3.500 * dot;
    ctx.strokeRect(...box);
    ctx.strokeStyle = style.box;
    ctx.lineWidth = 1.500 * dot;
    ctx.strokeRect(...box);
  }
}

function paint({ world, img, ground, drawn, style }, state, w, h, sx, sy, dot) {
  let ctx = ground.getContext("2d");
  const seen = visible(world, state), owner = borders(world, state.towns, state.cities);
  const colors = new Map([...state.towns, ...state.cities].map((t) => [t.id, t.color])), { color } = survey(world);
  for (const [k, id] of findLand(world, state.towns, state.finds, state.cities)) owner.set(k, id);
  for (const f of state.finds) colors.set(f.id, FIND_COLOR);
  if (!drawn.size) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = style.field;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.setTransform(sx, 0, 0, sy, -LEFT * sx, (1 - TOP) * sy);
  const hex = (t, x) => {
    const p = new Path2D();
    traceTile(p, t.q + Math.round((x - center(t.q, t.r).x) / WIDTH) * COLS, t.r);
    return p;
  };
  for (const k of state.explored) {
    const t = world.tiles.get(k);
    if (!t) continue;
    let c = t.relief === "mountain" ? mix(color.get(k), "#6d675f", 0.5) : color.get(k);
    if (!seen.has(k)) c = mix(c, style.memory, 0.45);
    if (owner.has(k)) c = mix(c, colors.get(owner.get(k)), style.tint);
    else if (style.fade) c = mix(c, style.field, style.fade);
    if (drawn.get(k) === c) continue; // the land hardly ever changes
    drawn.set(k, c);
    ctx.fillStyle = ctx.strokeStyle = c;
    ctx.lineWidth = 0.12;
    const { x } = center(t.q, t.r);
    for (const at of x < LEFT + 2 ? [x, x + WIDTH] : x > LEFT + WIDTH - 2 ? [x, x - WIDTH] : [x]) {
      const p = hex(t, at);
      ctx.fill(p);
      ctx.stroke(p);
    }
  }
  ctx = img.getContext("2d");
  ctx.drawImage(ground, 0, 0);
  const spot = (at, draw) => {
    const c = center(at.q, at.r);
    ctx.save();
    ctx.translate((nearX(c.x, LEFT + WIDTH / 2) - LEFT) * sx, (c.y - TOP + 1) * sy);
    draw();
    ctx.restore();
  };
  ctx.strokeStyle = style.edge;
  ctx.lineWidth = dot;
  const town = hexPath(3.600 * dot, style.round * dot);
  for (const t of state.towns)
    spot(t, () => {
      ctx.fillStyle = t.color;
      ctx.lineWidth = 2.600 * dot;
      ctx.strokeStyle = style.edge;
      ctx.stroke(town);
      ctx.strokeStyle = style.rim;
      ctx.lineWidth = 1.400 * dot;
      ctx.stroke(town);
      ctx.fill(town);
    });
  for (const c of state.cities)
    spot(c, () => {
      ctx.beginPath();
      ctx.arc(0, 0, 3 * dot, 0, 7);
      ctx.fillStyle = c.color;
      ctx.strokeStyle = style.city;
      ctx.lineWidth = 2 * dot;
      ctx.stroke();
      ctx.fill();
    });
  for (const u of state.units)
    spot(u, () => {
      ctx.beginPath();
      ctx.arc(0, 0, 1.900 * dot, 0, 7);
      ctx.fillStyle = style.unit;
      ctx.strokeStyle = style.edge;
      ctx.lineWidth = 1.200 * dot;
      ctx.stroke();
      ctx.fill();
    });
}
