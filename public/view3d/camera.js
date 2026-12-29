// The tilted camera and everything the player's hands do to it.
import * as THREE from "../vendor/three.js";
import { BOTTOM, HEIGHT, TOP, WIDTH, nearX } from "../world.js";
import { overviewSpan } from "../map-overview.js";

const FOV = 30, GROUND = 0.12;
const MIN_SPAN = 7, MAX_SPAN = WIDTH;
const DRAG_PX = 6, HOLD_MS = 500;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const typing = () => document.activeElement?.closest?.("input, textarea, select, [contenteditable]");
const ARROWS = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};

export function createCamera(element, { calm, onClick, onCommand, onHover }) {
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 1000); // place() sets how far it sees
  const view = { x: 0, y: (TOP + BOTTOM) / 2, span: 26 };
  let width = 1, height = 1, inset = 0, overview = null;
  const maxSpan = () => Math.min(MAX_SPAN, overviewSpan(overview, width, height));
  const verticalSpan = (span) => {
    const overhead = THREE.MathUtils.smoothstep(span / WIDTH, 0.64, 1);
    const full = overview && inset ? (HEIGHT + 8) * height / Math.max(1, height - inset) : HEIGHT + 8;
    return { overhead, visible: Math.max(span / camera.aspect, overhead * full) };
  };
  let flight = null, zoom = null;
  let glide = { x: 0, y: 0 };
  const ray = new THREE.Vector3();

  function place() {
    view.x = ((view.x % WIDTH) + WIDTH) % WIDTH;
    // Stop where the pole fills the edge of the screen, not where it reaches the middle.
    const margin = Math.min(HEIGHT / 2, (view.span / camera.aspect) * 0.3);
    view.y = clamp(view.y, TOP + margin, BOTTOM - margin);
    const far = clamp(Math.log(view.span / 8) / Math.log(MAX_SPAN / 8), 0, 1);
    // The diorama rises to an overhead view as it fits the cylinder, rather than clipping the far pole.
    const { overhead, visible } = verticalSpan(view.span);
    const pitch = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(41 + 23 * far, 89.99, overhead));
    const distance = visible / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    camera.position.set(view.x, GROUND + distance * Math.sin(pitch), view.y + distance * Math.cos(pitch));
    camera.lookAt(view.x, GROUND, view.y);
    camera.near = distance * 0.2;
    camera.far = distance * 4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    camera.userData.distance = distance;
  }

  /** Unit direction from the camera through a pixel. */
  const through = (px, py) =>
    ray.set((px / width) * 2 - 1, 1 - (py / height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  function ground(px, py) {
    const d = through(px, py), t = (GROUND - camera.position.y) / Math.min(d.y, -0.05);
    return { x: camera.position.x + d.x * t, y: camera.position.z + d.z * t };
  }
  /** Moves the camera so that a plane point lies under a pixel. */
  function pin(point, px, py) {
    const at = ground(px, py);
    view.x += nearX(point.x, at.x) - at.x;
    view.y += point.y - at.y;
    place();
  }
  function zoomAt(factor, px, py) {
    flight = null;
    zoom = { span: clamp((zoom?.span ?? view.span) * factor, MIN_SPAN, maxSpan()), px, py };
  }

  const pointers = new Map();
  const keys = new Set();
  let press = null, pinch = null, hovering = null;
  const local = (e) => {
    const box = element.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const middle = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const release = () => {
    clearTimeout(press?.timer);
    press = null;
  };

  const on = {
    pointerdown(e) {
      if (e.button !== 0) return;
      const p = local(e);
      element.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, p);
      flight = zoom = null;
      glide = { x: 0, y: 0 };
      release();
      if (pointers.size === 2) {
        const m = middle();
        pinch = { gap: m.gap, span: view.span, at: ground(m.x, m.y) };
      } else if (pointers.size === 1) {
        press = { ...p, at: ground(p.x, p.y), dragging: false, time: performance.now() };
        const held = press;
        // After a slow frame the timer can beat a release that already happened. Input always arrives before the next frame.
        if (e.pointerType !== "mouse")
          press.timer = setTimeout(() => requestAnimationFrame(() => {
            if (press !== held || held.dragging) return;
            press = null;
            onCommand(held.x, held.y);
          }), HOLD_MS);
      }
    },
    pointermove(e) {
      const p = local(e);
      if (!pointers.has(e.pointerId)) {
        if (e.pointerType === "mouse") hovering = p;
        return;
      }
      pointers.set(e.pointerId, p);
      if (pinch && pointers.size === 2) {
        const m = middle();
        view.span = clamp((pinch.span * pinch.gap) / m.gap, MIN_SPAN, maxSpan());
        place();
        pin(pinch.at, m.x, m.y);
      } else if (press) {
        if (!press.dragging && Math.hypot(p.x - press.x, p.y - press.y) < DRAG_PX) return;
        if (!press.dragging) {
          press.dragging = true;
          clearTimeout(press.timer);
          onHover(null);
        }
        const from = { x: view.x, y: view.y }, now = performance.now(), dt = Math.max(4, now - press.time) / 1000;
        pin(press.at, p.x, p.y);
        const mix = Math.min(1, dt * 18);
        glide.x += ((nearX(view.x, from.x) - from.x) / dt - glide.x) * mix;
        glide.y += ((view.y - from.y) / dt - glide.y) * mix;
        press.time = now;
      }
    },
    pointerup(e) {
      if (!pointers.delete(e.pointerId)) return;
      if (press && !press.dragging) onClick(press.x, press.y);
      if (calm || !press?.dragging || performance.now() - press.time > 80) glide = { x: 0, y: 0 };
      release();
      if (pointers.size < 2) pinch = null;
      // A finger left after a pinch keeps dragging from where it is.
      for (const p of pointers.values()) press = { ...p, at: ground(p.x, p.y), dragging: true, time: performance.now() };
    },
    pointercancel(e) {
      pointers.delete(e.pointerId);
      pinch = null;
      release();
    },
    pointerleave() {
      hovering = null;
      onHover(null);
    },
    wheel(e) {
      e.preventDefault();
      const p = local(e), step = e.deltaY * (e.deltaMode ? 16 : 1) * (e.ctrlKey ? 5 : 1);
      zoomAt(Math.exp(clamp(step, -240, 240) * 0.0016), p.x, p.y);
    },
    contextmenu(e) {
      e.preventDefault();
      if (e.pointerType === "touch") return;
      const p = local(e);
      onCommand(p.x, p.y);
    },
  };
  const keydown = (e) => {
    if (!ARROWS[e.code] || typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    keys.add(e.code);
    flight = null;
    if (e.code.startsWith("Arrow")) e.preventDefault();
  };
  const keyup = (e) => keys.delete(e.code);
  const blur = () => keys.clear();

  for (const [name, f] of Object.entries(on)) element.addEventListener(name, f, { passive: false });
  addEventListener("keydown", keydown);
  addEventListener("keyup", keyup);
  addEventListener("blur", blur);

  return {
    camera, view, through,
    resize(w, h) {
      [width, height] = [w, h];
      camera.aspect = w / h;
      place();
    },
    limitTo(frame) {
      overview = frame;
      if (!frame) inset = 0;
    },
    fitWorld(x, top) {
      const span = maxSpan();
      if (overview) {
        inset = Math.max(0, top || 0);
        const { visible } = verticalSpan(span);
        const shift = (inset / 2) * visible / Math.max(1, height);
        const cx = span < MAX_SPAN || overview.w < WIDTH - 4 ? overview.x : x;
        const cy = span < MAX_SPAN ? overview.y : Math.min(TOP + HEIGHT / 2, overview.y);
        this.set({ x: cx, y: cy - shift, span }, false);
      } else {
        inset = 0;
        this.set({ x, y: TOP + HEIGHT / 2, span }, false);
      }
    },
    set(to, animate) {
      const goal = {
        x: nearX(to.x ?? view.x, view.x), y: clamp(to.y ?? view.y, TOP, BOTTOM),
        span: clamp(to.span ?? view.span, MIN_SPAN, maxSpan()),
      };
      zoom = null;
      glide = { x: 0, y: 0 };
      if (animate && !calm) flight = { from: { ...view }, to: goal, t: 0 };
      else {
        flight = null;
        Object.assign(view, goal);
        place();
      }
    },
    zoomBy: (factor) => zoomAt(factor, width / 2, height / 2),
    update(dt) {
      if (flight) {
        const { from, to } = flight;
        flight.t = Math.min(1, flight.t + dt / 0.8);
        const e = 1 - (1 - flight.t) ** 3;
        view.x = from.x + (to.x - from.x) * e;
        view.y = from.y + (to.y - from.y) * e;
        view.span = from.span * (to.span / from.span) ** e;
        if (flight.t === 1) flight = null;
      }
      if (zoom) {
        const at = ground(zoom.px, zoom.py);
        view.span *= (zoom.span / view.span) ** (calm ? 1 : 1 - Math.exp(-dt * 13));
        place();
        pin(at, zoom.px, zoom.py);
        if (Math.abs(Math.log(zoom.span / view.span)) < 0.001) zoom = null;
      }
      if (!press && Math.hypot(glide.x, glide.y) > view.span * 0.002) {
        view.x += glide.x * dt;
        view.y += glide.y * dt;
        const slow = Math.exp(-dt * 4.5);
        glide.x *= slow;
        glide.y *= slow;
      }
      for (const code of keys) {
        view.x += ARROWS[code][0] * view.span * 0.8 * dt;
        view.y += ARROWS[code][1] * view.span * 0.8 * dt;
      }
      place();
      if (hovering && !pointers.size) onHover(hovering);
    },
    destroy() {
      release();
      for (const [name, f] of Object.entries(on)) element.removeEventListener(name, f);
      removeEventListener("keydown", keydown);
      removeEventListener("keyup", keyup);
      removeEventListener("blur", blur);
    },
  };
}
