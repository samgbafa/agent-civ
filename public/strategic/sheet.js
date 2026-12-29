// The atlas sheet as a pyramid of cached squares. Each level cuts the world into
// n columns, so a square painted once serves every trip around the cylinder.
import { BOTTOM, TOP, WIDTH, center, nearX, parse } from "../world.js";
import { MARGIN, paintSheet } from "./terrain.js";
import { makeCanvas } from "./ink.js";

const SIZE = 512;
const LEVELS = [3, 5, 7, 10, 13, 20, 27, 40, 53, 80, 106, 160, 212];
const BUDGET_MS = 7, RESTING_BUDGET_MS = 28;
const FAR = 6.5, NEAR = 27; // CSS pixels per plane unit where the drawing gains detail

export class Sheet {
  constructor(world, size = SIZE) {
    Object.assign(this, { world, size, explored: new Set(), seen: new Set(), cleared: new Set() });
    this.squares = new Map();
    this.level = LEVELS[0];
    this.clock = 0;
  }
  /** Device pixels per plane unit of the level in use. */
  get resolution() {
    return (this.level * this.size) / WIDTH;
  }

  /** Paper and the land that shows through it. Neither depends on the camera. */
  setStyle(paper, lands) {
    if (this.paper !== paper) {
      for (const s of this.squares.values()) if (s.canvas) s.canvas.width = 0;
      this.squares.clear();
      this.level = LEVELS[0];
    } else {
      if (!paper || this.lands === lands) return;
      for (const s of this.squares.values()) s.stale = true;
    }
    this.paper = paper;
    this.lands = lands;
    this.veil = null;
  }

  /** Takes new facts and marks the squares they change. Returns whether anything did. */
  update(facts) {
    const changed = [];
    for (const name of ["explored", "seen", "cleared"]) {
      const a = this[name], b = facts[name];
      if (a === b) continue;
      for (const k of a) if (!b.has(k)) changed.push(k);
      for (const k of b) if (!a.has(k)) changed.push(k);
      this[name] = b;
    }
    if (!changed.length) return false;
    const at = changed.map((k) => center(...parse(k)));
    for (const s of this.squares.values()) {
      const half = WIDTH / s.n / 2, cx = (s.i + 0.5) * half * 2, cy = (s.j + 0.5) * half * 2;
      s.stale ||= at.some((c) => Math.abs(nearX(c.x, cx) - cx) < half + 1.6 && Math.abs(c.y - cy) < half + 1.9);
    }
    return true;
  }

  levelAt(scale) {
    const want = scale * WIDTH / this.size;
    return LEVELS.find((n) => n >= want * 0.97) || LEVELS.at(-1);
  }

  /** Paints the visible part. Returns true while squares are still missing or out of date. */
  draw(ctx, view) {
    this.dpr = view.dpr;
    this.clock++;
    const base = LEVELS[0];
    if (view.zooming && this.paper && this.squares.size) {
      // The soft overview is baked while the map is still. Don't paint squares during a pinch or wheel tween.
      if (this.level !== base && !this.complete(view, this.level)) this.lay(ctx, view, base);
      this.lay(ctx, view, this.level);
      return false;
    }
    if (view.zooming && !this.paper) {
      // Keep using the settled engraving instead of baking a new level at every scale. The broad atlas fills any
      // newly visible ground. Full detail is queued again on the first frame after the gesture or tween ends.
      if (this.level !== base && !this.complete(view, this.level)) {
        this.seed(view, base);
        this.lay(ctx, view, base);
      } else if (this.level === base) this.seed(view, base);
      this.lay(ctx, view, this.level);
      return false;
    }
    this.level = this.levelAt(view.scale);
    const todo = [];
    let gaps = false;
    this.each(view, this.level, 0, (n, i, j) => {
      const s = this.squares.get(this.id(n, i, j));
      if (!s) gaps = true;
      if (!s || s.stale) todo.push([n, i, j]);
    });
    const start = performance.now(), mid = (t) => {
      const side = (view.scale * WIDTH) / t[0];
      return Math.hypot((t[1] + 0.5) * side + view.ox - view.width / 2, (t[2] + 0.5) * side + view.oy - view.height / 2);
    };
    // A missing square is blurred, a stale one is only behind.
    const missing = (t) => !this.squares.has(this.id(...t));
    todo.sort((a, b) => missing(b) - missing(a) || mid(a) - mid(b));
    const budget = this.paper ? (view.moving ? 4 : 12) : (view.moving ? BUDGET_MS : RESTING_BUDGET_MS);
    // On the first frame there may be no fallback. Draw the centre first instead of baking the whole distant atlas.
    while (todo.length && performance.now() - start < budget) this.paint(...todo.shift());
    if (!todo.length) {
      // Seed the low-detail fallback near the camera without making a zoom gesture wait for it.
      if (this.paper && this.level !== base && !view.moving) {
        this.each(view, base, 1, (n, i, j) => {
          const s = this.squares.get(this.id(n, i, j));
          if (!s || s.stale) todo.push([n, i, j]);
        });
        if (todo.length && performance.now() - start < BUDGET_MS / 2) this.paint(...todo.shift());
      }
      const ring = [];
      this.each(view, this.level, 1, (n, i, j) => this.squares.has(this.id(n, i, j)) || ring.push([n, i, j]));
      if (ring.length && performance.now() - start < BUDGET_MS / 2) this.paint(...ring.shift());
      if (ring.length) todo.push(...ring);
    }
    if (gaps && this.paper) {
      if (this.level !== base) this.lay(ctx, view, base);
    } else if (gaps) {
      const others = [...new Set([...this.squares.values()].map((s) => s.n))].filter((n) => n !== this.level);
      others.sort((a, b) => Math.abs(Math.log(b / this.level)) - Math.abs(Math.log(a / this.level)));
      for (const n of others) this.lay(ctx, view, n);
    }
    this.lay(ctx, view, this.level);
    this.forget();
    return todo.length > 0;
  }

  id(n, i, j) {
    return ((n * 4096 + (((i % n) + n) % n)) * 4096) + j + 256;
  }
  each(view, n, extra, visit) {
    const side = (view.scale * WIDTH) / n;
    const top = Math.floor(((TOP - MARGIN) * n) / WIDTH), bottom = Math.floor(((BOTTOM + MARGIN) * n) / WIDTH);
    const i1 = Math.floor((view.width - view.ox) / side) + extra, j1 = Math.min(bottom, Math.floor((view.height - view.oy) / side) + extra);
    for (let j = Math.max(top, Math.floor(-view.oy / side) - extra); j <= j1; j++)
      for (let i = Math.floor(-view.ox / side) - extra; i <= i1; i++) visit(n, i, j, side);
  }
  complete(view, level) {
    let full = true;
    this.each(view, level, 0, (n, i, j) => { full &&= this.squares.has(this.id(n, i, j)); });
    return full;
  }
  seed(view, level) {
    this.each(view, level, 0, (n, i, j) => this.squares.has(this.id(n, i, j)) || this.paint(n, i, j));
  }
  lay(ctx, view, n) {
    this.each(view, n, 0, (_, i, j, side) => {
      const s = this.squares.get(this.id(n, i, j));
      if (!s) return;
      s.used = this.clock;
      const x = Math.round(i * side), y = Math.round(j * side), w = Math.round((i + 1) * side) - x, h = Math.round((j + 1) * side) - y;
      if (s.canvas) ctx.drawImage(s.canvas, x + view.ox, y + view.oy, w, h);
      else {
        ctx.fillStyle = this.paper.page;
        ctx.fillRect(x + view.ox, y + view.oy, w, h);
      }
    });
  }
  paint(n, column, j) {
    const i = ((column % n) + n) % n, id = this.id(n, i, j);
    const size = this.size, s = this.squares.get(id) || { n, i, j, canvas: null };
    s.canvas ??= makeCanvas(size);
    const px = (n * size) / WIDTH, side = WIDTH / n, ctx = s.canvas.getContext("2d");
    const css = px / this.dpr;
    ctx.setTransform(px, 0, 0, px, -i * size, -j * size);
    if (this.paper && !this.veil) this.veil = veil(this.paper, this.lands);
    const painted = paintSheet(ctx, this, { x0: i * side, y0: j * side, x1: (i + 1) * side, y1: (j + 1) * side }, px, css < FAR ? 0 : css < NEAR ? 1 : 2);
    if (painted === false) {
      s.canvas.width = 0;
      s.canvas = null;
    }
    s.stale = false;
    s.used = this.clock;
    this.squares.set(id, s);
  }
  forget() {
    const spare = [...this.squares.values()].filter((s) => s.used < this.clock - 1 && s.n !== LEVELS[0]);
    if (this.squares.size < 110 || !spare.length) return;
    spare.sort((a, b) => a.used - b.used);
    for (const s of spare.slice(0, this.squares.size - 100)) {
      this.squares.delete(this.id(s.n, s.i, s.j));
      if (s.canvas) s.canvas.width = 0;
    }
  }
}

function veil({ page, fade }, lands) {
  const y = TOP - MARGIN, height = BOTTOM + MARGIN - y, canvas = makeCanvas(WIDTH * 4, height * 4);
  const ctx = canvas.getContext("2d"), near = new Path2D();
  for (const land of lands) {
    const x = ((land.x % WIDTH) + WIDTH) % WIDTH;
    const add = (dx) => near.addPath(land.area, new DOMMatrix([1, 0, 0, 1, dx, 0]));
    add(x - land.x);
    if (x < 9) add(x - land.x + WIDTH);
    if (x > WIDTH - 9) add(x - land.x - WIDTH);
  }
  ctx.setTransform(canvas.width / WIDTH, 0, 0, 4, 0, -y * 4);
  ctx.fillStyle = page;
  ctx.globalAlpha = fade;
  ctx.fillRect(0, y, WIDTH, height);
  ctx.globalCompositeOperation = "destination-out";
  ctx.lineJoin = "round";
  ctx.globalAlpha = 0.26;
  for (const width of [4, 3.2, 2.4, 1.6, 0.8]) {
    ctx.lineWidth = width;
    ctx.stroke(near);
  }
  ctx.globalAlpha = 0.8;
  ctx.fill(near);
  return { canvas, y, height };
}
