// Camera and gestures: drag with inertia, wheel and pinch zoom, keys, click, long press.
import { BOTTOM, HEIGHT, TOP, WIDTH, center, nearX } from "../world.js";
import { overviewSpan } from "../map-overview.js";

const LONG_PRESS = 500;
const KEYS = {
  ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0],
  ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1],
};
const typing = () => {
  const e = document.activeElement;
  return e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName));
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** x runs on without limit while panning; everything outside sees it wrapped. */
export class Camera {
  constructor(at, calm) {
    const c = center(at.q, at.r);
    Object.assign(this, { x: c.x, y: c.y, span: 26, width: 1, height: 1, inset: 0, calm });
    this.stopMotion();
    this.held = new Set();
  }
  stopMotion() {
    this.flight = this.zoom = this.drift = null;
  }
  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.clamp();
  }
  get scale() {
    return this.width / this.span;
  }
  get worldSpan() {
    return Math.max(WIDTH, (HEIGHT + 4) * this.width / Math.max(1, this.height - this.inset));
  }
  get maxSpan() {
    return Math.min(this.worldSpan, overviewSpan(this.overview, this.width, this.height));
  }
  clamp() {
    this.span = clamp(this.span, Math.min(WIDTH, this.width / 170), this.maxSpan);
    this.y = clamp(this.y, TOP, BOTTOM);
  }
  toPlane(px, py) {
    return { x: this.x + (px - this.width / 2) / this.scale, y: this.y + (py - this.height / 2) / this.scale };
  }
  get() {
    return { x: ((this.x % WIDTH) + WIDTH) % WIDTH, y: this.y, span: this.span };
  }
  set(to, animate) {
    const goal = { x: nearX(to.x ?? this.x, this.x), y: clamp(to.y ?? this.y, TOP, BOTTOM), span: clamp(to.span ?? this.span, this.width / 170, this.maxSpan) };
    this.stopMotion();
    if (!animate || this.calm()) {
      Object.assign(this, goal);
      this.clamp();
    } else this.flight = { from: { x: this.x, y: this.y, span: this.span }, goal, t: 0, ms: 650 };
  }
  /** Fits known land or both polar edges, below the top bar. */
  fitWorld(x, top) {
    this.inset = top;
    const span = this.maxSpan;
    if (span < this.worldSpan) {
      const area = this.overview, shift = Math.max(0, top - this.height * 0.16);
      this.set({ x: area.x, y: area.y - shift * span / this.width, span }, false);
    } else {
      const mid = TOP + HEIGHT / 2, y = Math.min(mid, TOP - 2 + (this.height / 2 - top) * span / this.width);
      this.set({ x, y, span }, false);
    }
  }
  /** Zooms so the plane point under (px, py) stays there. */
  zoomAt(span, px, py) {
    const at = this.toPlane(px, py);
    this.span = span;
    this.clamp();
    const now = this.toPlane(px, py);
    this.x += at.x - now.x;
    this.y += at.y - now.y;
    this.clamp();
  }
  zoomTo(factor, px = this.width / 2, py = this.height / 2) {
    const span = clamp((this.zoom?.span ?? this.span) * factor, this.width / 170, this.maxSpan);
    this.flight = this.drift = null;
    if (this.calm()) this.zoomAt(span, px, py);
    else this.zoom = { span, px, py };
  }
  pan(dx, dy) {
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
    this.clamp();
  }
  /** Advances all motion by dt ms. Returns whether the camera is still moving. */
  step(dt) {
    if (this.flight) {
      const f = this.flight, { from, goal } = f;
      f.t = Math.min(1, f.t + dt / f.ms);
      const e = 1 - (1 - f.t) ** 3;
      this.x = from.x + (goal.x - from.x) * e;
      this.y = from.y + (goal.y - from.y) * e;
      this.span = from.span * (goal.span / from.span) ** e;
      if (f.t === 1) this.flight = null;
    }
    if (this.zoom) {
      const { span, px, py } = this.zoom, k = 1 - Math.exp(-dt / 70);
      const next = this.span * (span / this.span) ** k;
      const done = Math.abs(Math.log(span / next)) < 0.002;
      this.zoomAt(done ? span : next, px, py);
      if (done) this.zoom = null;
    }
    if (this.drift) {
      const d = this.drift, k = Math.exp(-dt / 260);
      this.pan(d.x * dt, d.y * dt);
      d.x *= k;
      d.y *= k;
      if (Math.hypot(d.x, d.y) < 0.015) this.drift = null;
    }
    if (this.held.size) {
      let x = 0, y = 0;
      for (const k of this.held) {
        x += KEYS[k][0];
        y += KEYS[k][1];
      }
      this.pan(-x * dt * 0.9, -y * dt * 0.9);
    }
    return !!(this.flight || this.zoom || this.drift || this.held.size);
  }
}

/**
 * Connects an element to a camera. `on` has move(px, py), leave(), pick(px, py),
 * command(px, py) and changed(), called whenever the camera must be drawn again.
 */
export function gestures(el, camera, on) {
  const touching = new Map(), off = new AbortController(), opt = { signal: off.signal };
  let press = null, timer = 0, trail = [];
  const local = (e) => {
    const b = el.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const cancelPress = () => {
    clearTimeout(timer);
    press = null;
  };
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    el.setPointerCapture(e.pointerId);
    const p = local(e);
    touching.set(e.pointerId, p);
    camera.stopMotion();
    trail = [];
    clearTimeout(timer);
    if (touching.size > 1) {
      press = null;
      if (touching.size === 2) on.changed();
      return;
    }
    press = { ...p, slack: e.pointerType === "mouse" ? 5 : 11 };
    if (e.pointerType !== "mouse")
      timer = setTimeout(() => {
        const at = press;
        press = null;
        touching.clear();
        if (at) on.command(at.x, at.y);
      }, LONG_PRESS);
  }, opt);
  el.addEventListener("pointermove", (e) => {
    const p = local(e), was = touching.get(e.pointerId);
    if (!was) return e.pointerType === "mouse" && on.move(p.x, p.y);
    if (touching.size === 2) {
      const other = [...touching].find(([id]) => id !== e.pointerId)[1];
      const mid = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
      camera.pan((p.x - was.x) / 2, (p.y - was.y) / 2);
      const before = Math.hypot(was.x - other.x, was.y - other.y), after = Math.hypot(p.x - other.x, p.y - other.y);
      if (before > 1 && after > 1) camera.zoomAt((camera.span * before) / after, mid.x, mid.y);
      touching.set(e.pointerId, p);
      return on.changed();
    }
    if (press) {
      if (Math.hypot(p.x - press.x, p.y - press.y) < press.slack) return;
      cancelPress();
      on.leave();
    }
    camera.pan(p.x - was.x, p.y - was.y);
    touching.set(e.pointerId, p);
    trail.push({ ...p, t: e.timeStamp });
    if (trail.length > 6) trail.shift();
    on.changed();
  }, opt);
  el.addEventListener("pointerup", (e) => {
    const pinching = touching.size > 1;
    if (!touching.delete(e.pointerId)) return;
    if (pinching) {
      trail = [];
      on.changed();
    }
    if (press) {
      const at = press;
      cancelPress();
      return on.pick(at.x, at.y);
    }
    const recent = trail.filter((p) => e.timeStamp - p.t < 90), a = recent[0], b = recent.at(-1);
    if (!touching.size && recent.length > 1 && b.t > a.t && !camera.calm()) {
      camera.drift = { x: (b.x - a.x) / (b.t - a.t), y: (b.y - a.y) / (b.t - a.t) };
      on.changed();
    }
  }, opt);
  el.addEventListener("pointercancel", (e) => {
    const pinching = touching.size > 1;
    touching.delete(e.pointerId);
    cancelPress();
    if (pinching) on.changed();
  }, opt);
  el.addEventListener("pointerleave", () => on.leave(), opt);
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (e.pointerType === "touch") return;
    const p = local(e);
    on.command(p.x, p.y);
  }, opt);
  el.addEventListener("wheel", (e) => {
    e.preventDefault();
    const lines = e.deltaMode === 1 ? 18 : 1, p = local(e);
    camera.zoomTo(Math.exp(clamp(e.deltaY * lines, -120, 120) * (e.ctrlKey ? 0.012 : 0.0024)), p.x, p.y);
    on.changed();
  }, { ...opt, passive: false });

  const name = (e) => (e.key.length === 1 ? e.key.toLowerCase() : e.key);
  return {
    get dragging() { return touching.size === 1 && !press; },
    get pinching() { return touching.size > 1; },
    listen(active) {
      camera.held.clear();
      if (!active) {
        touching.clear();
        cancelPress();
      }
      this.quiet?.abort();
      if (!active) return;
      this.quiet = new AbortController();
      const live = { signal: this.quiet.signal };
      addEventListener("keydown", (e) => {
        const k = name(e);
        if (!KEYS[k] || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing()) return;
        e.preventDefault();
        camera.flight = camera.drift = null;
        camera.held.add(k);
        on.changed();
      }, live);
      addEventListener("keyup", (e) => camera.held.delete(name(e)), live);
      addEventListener("blur", () => camera.held.clear(), live);
    },
    destroy() {
      this.quiet?.abort();
      off.abort();
      clearTimeout(timer);
    },
  };
}
