// A still atlas for the start page. No view, camera, inputs, or animations are started.
import { withCapital } from "../capital.js";
import { settled } from "../city.js";
import { look } from "../look.js";
import { visible } from "../rules.js";
import { borders, center, grown, key } from "../world.js";
import { makeCanvas, warmPaperGrain } from "./ink.js";
import { mapStyle } from "./map-style.js";
import { territories } from "./realm.js";
import { Sheet } from "./sheet.js";
import { survey } from "./terrain.js";

const SPAN = 14.5, SQUARE = 192, SLICE_MS = 9;
const pictures = new WeakMap(); // one requested picture per world, including work in progress

const idle = () => new Promise((go) => {
  if (globalThis.requestIdleCallback) globalThis.requestIdleCallback(go, { timeout: 200 });
  else requestAnimationFrame(() => setTimeout(go, 0));
});

const sameGround = (a, b) => a === b || (a.length === b.length && a.every((k, i) => k === b[i]));
function places(state, anchor) {
  let mark = key(anchor.q, anchor.r);
  for (const t of state.towns) {
    mark += `|${key(t.q, t.r)}:${grown(t)}`;
    for (const i of t.improvements) mark += `;${key(i.q, i.r)}`;
  }
  for (const c of state.cities ?? []) if (c.q !== null) mark += `|c:${key(c.q, c.r)}`;
  for (const f of state.finds) if (!f.prepared?.blocked) mark += `|f:${key(f.q, f.r)}`;
  return mark;
}

/** A shared, read-only canvas. Pass the server state (without an added capital); width and height are CSS pixels. */
export function capitalBackdrop(world, state, { width, height, dpr, mode }) {
  const chosen = look(), style = mapStyle({ id: chosen.id, mode: mode ?? chosen.mode });
  const anchor = state.chancellor?.capital ?? world.start, mark = places(state, anchor);
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  const old = pictures.get(world);
  if (old?.style === style && old.w === w && old.h === h && old.dpr === dpr && old.mark === mark
    && old.exploredCount === state.explored.length && sameGround(old.explored, state.explored)) return old.canvas;
  const canvas = paint(world, state, anchor, style, w, h, dpr);
  pictures.set(world, { style, w, h, dpr, mark, explored: state.explored, exploredCount: state.explored.length, canvas });
  return canvas;
}

async function paint(world, state, anchor, style, w, h, dpr) {
  await idle();
  const map = withCapital(state), { towns } = map, cities = settled(state.cities);
  const sheet = new Sheet(world, SQUARE);
  sheet.dpr = dpr;
  const standing = (t) => key(t.q, t.r);
  const cleared = new Set([...towns.map(standing), ...cities.map(standing)]);
  for (const t of towns) for (const i of t.improvements) cleared.add(standing(i));
  for (const f of state.finds) if (!f.prepared?.blocked) cleared.add(standing(f));
  sheet.update({ explored: new Set(state.explored), seen: visible(world, map), cleared });
  if (style.terrain) sheet.setStyle(style.terrain, territories([...towns, ...cities], borders(world, towns, cities)));
  const { x, y } = center(anchor.q, anchor.r), scale = w / SPAN;
  const view = { width: w, height: h, scale, ox: Math.round(w / 2 - x * scale), oy: Math.round(h / 2 - y * scale) };
  const level = sheet.levelAt(scale), tiles = [];
  sheet.each(view, level, 0, (n, i, j) => tiles.push([n, i, j]));
  await idle();
  survey(world);
  await warmPaperGrain(idle);
  try {
    for (let at = 0; at < tiles.length;) {
      const deadline = await idle(), end = performance.now() + Math.min(SLICE_MS, deadline?.timeRemaining() ?? SLICE_MS);
      do sheet.paint(...tiles[at++]); while (at < tiles.length && performance.now() < end);
    }
    await idle();
    const canvas = makeCanvas(w, h), ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = style.table;
    ctx.fillRect(0, 0, w, h);
    sheet.lay(ctx, view, level);
    return canvas;
  } finally {
    for (const tile of sheet.squares.values()) if (tile.canvas) tile.canvas.width = 0;
  }
}
