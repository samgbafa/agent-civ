// A small modelling kit: solids go in, one flat vertex-painted geometry comes out.
// Every model in the game shares the two materials below.
import * as THREE from "/vendor/three.js";
import { hash } from "../../world.js";

const TAU = Math.PI * 2;
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export const PAL = {
  stone: "#efe3c6", cream: "#f4e8cc", ochre: "#e3c48c", rock: "#a89c88", dark: "#4c4238",
  terracotta: "#c6654a", brick: "#a9634a", slate: "#5c7389", thatch: "#d9ab4e", timber: "#8a5a34",
  plank: "#b98650", log: "#6e4527", brass: "#e0ab45", ivory: "#f8eed6", glass: "#2f4258",
  earth: "#a98a5c", paving: "#cbb58a", water: "#3fa3b8", foam: "#d8f0ee", leaf: "#5d8c3a",
  pine: "#3c7040", crop: "#e2bd4a", patina: "#5fa08a", skin: "#d99a6c", red: "#b8402e",
};

/** Seconds, shared by every model's shader. animateModel advances it. */
export const clock = { value: 0 };

export const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
solid.onBeforeCompile = (shader) => {
  shader.uniforms.uClock = clock;
  shader.vertexShader = "attribute vec4 sway;\nuniform float uClock;\nvarying vec3 vSpot;\n" + shader.vertexShader.replace(
    "#include <begin_vertex>",
    "#include <begin_vertex>\nvSpot = position;\ntransformed += sway.xyz * sin(uClock * 5.0 + sway.w);",
  );
  // Uneven brushwork, so large flat faces do not look like plastic.
  shader.fragmentShader = `
    varying vec3 vSpot;
    float speck(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5); }
    float brush(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      vec4 low = vec4(speck(i), speck(i + vec3(1, 0, 0)), speck(i + vec3(0, 1, 0)), speck(i + vec3(1, 1, 0)));
      vec4 high = vec4(speck(i + vec3(0, 0, 1)), speck(i + vec3(1, 0, 1)), speck(i + vec3(0, 1, 1)), speck(i + vec3(1, 1, 1)));
      vec4 m = mix(low, high, f.z);
      return mix(mix(m.x, m.y, f.x), mix(m.z, m.w, f.x), f.y);
    }
  ` + shader.fragmentShader.replace(
    "#include <color_fragment>",
    `#include <color_fragment>
    float stroke = 0.6 * brush(vSpot * vec3(26.0, 44.0, 26.0)) + 0.4 * brush(vSpot * 95.0);
    diffuseColor.rgb *= mix(vec3(0.74, 0.76, 0.84), vec3(1.2, 1.17, 1.08), stroke);`,
  );
};

/** Soft camera-facing puffs that rise from a point: smoke, flames, spray. */
export const vapor = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  fog: true,
  uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uClock: clock },
  vertexShader: `
    #include <fog_pars_vertex>
    attribute vec2 corner; attribute vec4 tint; attribute vec4 rise; attribute float phase;
    uniform float uClock; varying vec2 vCorner; varying vec4 vTint;
    void main() {
      float life = fract(uClock * rise.y + phase);
      vec3 p = position;
      p.y += rise.x * life;
      p.x += rise.x * life * life * 0.35 + 0.02 * rise.x * sin(life * 9.0 + phase * 20.0);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      float size = rise.z * mix(1.0, rise.w, life) * length(modelMatrix[0].xyz);
      mv.xy += corner * size;
      vCorner = corner;
      vTint = tint;
      vTint.rgb *= 1.0 - 0.35 * life * step(rise.w, 1.0);
      vTint.a *= smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.45, 1.0, life));
      vec4 mvPosition = mv;
      gl_Position = projectionMatrix * mv;
      #include <fog_vertex>
    }`,
  fragmentShader: `
    #include <fog_pars_fragment>
    varying vec2 vCorner; varying vec4 vTint;
    void main() {
      float d = length(vCorner);
      float a = vTint.a * (1.0 - smoothstep(0.45, 1.0, d));
      if (a < 0.01) discard;
      gl_FragColor = vec4(vTint.rgb * (0.94 + 0.12 * vCorner.y), a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
});

const paints = new Map();
/** Hex string to linear [r, g, b]. Arrays pass through. */
function paint(c) {
  if (typeof c !== "string") return c;
  let rgb = paints.get(c);
  if (!rgb) paints.set(c, (rgb = new THREE.Color(c).toArray()));
  return rgb;
}
export function mix(a, b, t) {
  const p = paint(a), q = paint(b);
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
}
const CHAR = paint("#2a2422");

const ICO = (() => {
  const g = new THREE.IcosahedronGeometry(1, 0).getAttribute("position");
  return Array.from({ length: g.count / 3 }, (_, f) => [0, 1, 2].map((v) => new THREE.Vector3().fromBufferAttribute(g, f * 3 + v).toArray()));
})();

export class Sculpt {
  /**
   * cut: height at which a half-raised building stops, Infinity when finished.
   * burnt: scorch everything. local: a moving part, so no darkening near y = 0.
   */
  constructor(seed = 0, { cut = Infinity, burnt = false, local = false } = {}) {
    this.seed = seed;
    this.rolls = 0;
    this.cut = this.limit = cut;
    this.burnt = burnt;
    this.local = local;
    this.m = new THREE.Matrix4();
    this.position = [];
    this.normal = [];
    this.color = [];
    this.sway = [];
    this.puffs = [];
    this.parts = [];
  }

  rnd(a = 0, b = 1) {
    return a + (b - a) * hash(this.seed, this.rolls++, 77);
  }
  pick(list) {
    return list[Math.floor(this.rnd() * list.length)];
  }
  get raising() {
    return this.cut < Infinity;
  }
  /** Starts a new volume, which a half-raised building stops at its own height. */
  volume() {
    if (this.raising) this.limit = this.cut * this.rnd(0.72, 1.25);
  }

  /** Things a half-raised building has complete, such as trees. */
  whole(fn) {
    const saved = this.limit;
    this.limit = Infinity;
    fn();
    this.limit = saved;
  }

  at(x, y, z, ry, fn, { s = 1, sx = s, rx = 0, rz = 0 } = {}) {
    const saved = this.m;
    this.m = saved.clone().multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")),
      new THREE.Vector3(sx, s, s),
    ));
    fn();
    this.m = saved;
  }

  /** A separately moving mesh with its pivot at x, y, z. */
  part(motion, x, y, z, fn, extra) {
    if (this.raising && motion !== "crane") return;
    const p = new Sculpt(this.seed + this.parts.length + 1, { local: true });
    fn(p);
    this.parts.push({ motion, geometry: p.geometry(), matrix: this.m.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z)), ...extra });
  }

  /**
   * A convex polygon. Points are [x,y,z] or [x,y,z,nx,ny,nz]. out is the side that shows.
   * lo and hi are the heights painted darkest and lightest. sway holds one [dx,dy,dz,phase] per point.
   */
  face(points, color, { out, lo = 0, hi = 0, sway, lit = 1 } = {}) {
    const e = this.m.elements, smooth = points[0].length > 3;
    const dir = (x, y, z) => [e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z];
    let poly = points.map((p, i) => {
      const v = dir(p[0], p[1], p[2]);
      const n = smooth ? dir(p[3], p[4], p[5]) : [0, 0, 0];
      const w = sway ? dir(...sway[i]) : [0, 0, 0];
      return [v[0] + e[12], v[1] + e[13], v[2] + e[14], ...n, hi > lo ? clamp((p[1] - lo) / (hi - lo)) : 1, ...w, sway ? sway[i][3] : 0];
    });
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    nx /= len; ny /= len; nz /= len;
    const o = smooth ? poly[0].slice(3, 6) : dir(...out);
    if (nx * o[0] + ny * o[1] + nz * o[2] < 0) {
      poly.reverse();
      nx = -nx; ny = -ny; nz = -nz;
    }
    if (this.raising) poly = this.slice(poly, nx, nz, color);
    if (poly.length < 3) return;
    const shade = lit * (1 + (hash(this.seed, this.position.length, 5) - 0.5) * 0.16);
    this.emit(poly, [nx, ny, nz], smooth, paint(color), shade);
    if (this.raising) this.emit(poly.reverse(), [-nx, -ny, -nz], false, paint(color), shade * 0.45);
  }

  /** Cuts a polygon at the current height and gives the cut a wall-thick edge. */
  slice(poly, nx, nz, color) {
    const kept = [], edge = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (a[1] <= this.limit) kept.push(a);
      if (a[1] > this.limit !== b[1] > this.limit) {
        const t = (this.limit - a[1]) / (b[1] - a[1]);
        const c = a.map((v, k) => v + (b[k] - v) * t);
        kept.push(c);
        edge.push(c);
      }
    }
    if (edge.length === 2 && Math.hypot(nx, nz) > 0.5) {
      const inner = edge.map((p) => p.map((v, k) => (k === 0 ? v - nx * 0.022 : k === 2 ? v - nz * 0.022 : v)));
      const rim = [edge[0], edge[1], inner[1], inner[0]];
      const cross = (rim[1][2] - rim[0][2]) * (rim[2][0] - rim[0][0]) - (rim[1][0] - rim[0][0]) * (rim[2][2] - rim[0][2]);
      this.emit(cross < 0 ? rim.reverse() : rim, [0, 1, 0], false, paint(color), 1.12);
    }
    return kept;
  }

  emit(poly, n, smooth, base, shade) {
    const facing = n[1] > 0.5 ? 1.06 : n[1] < -0.3 ? 0.65 : 1;
    const painted = poly.map((v) => {
      const ao = this.local ? 1 : 0.62 + 0.38 * clamp(v[1] / 0.09);
      const k = (0.66 + 0.44 * v[6]) * ao * facing * shade;
      const cool = 1 - v[6] * ao;
      const c = [base[0] * k, base[1] * k * (1 - 0.03 * cool), base[2] * k * (0.96 + 0.16 * cool)];
      if (!this.burnt) return c;
      const soot = clamp(0.42 + 0.6 * hash(v[0] * 40, v[1] * 30, v[2] * 40) + v[1] * 0.8);
      return c.map((x, i) => x + (CHAR[i] - x) * soot * 0.9);
    });
    for (let i = 1; i < poly.length - 1; i++)
      for (const j of [0, i, i + 1]) {
        const v = poly[j];
        this.position.push(v[0], v[1], v[2]);
        if (smooth) this.normal.push(v[3], v[4], v[5]);
        else this.normal.push(n[0], n[1], n[2]);
        this.color.push(...painted[j]);
        this.sway.push(v[7], v[8], v[9], v[10]);
      }
  }

  /** Box standing on y. taper narrows the top, bevel is a lighter worn edge. */
  box(x, y, z, w, h, d, c, { ry = 0, bevel = 0, taper = 1, top = true, bottom = false, lo = 0, hi = h, topColor = c } = {}) {
    this.at(x, y, z, ry, () => {
      const W = w / 2, D = d / 2, t = [W * taper, D * taper], hb = h - bevel;
      const ring = (a, b, yy) => [[-a, yy, b], [a, yy, b], [a, yy, -b], [-a, yy, -b]];
      const low = ring(W, D, 0), mid = ring(t[0], t[1], hb), high = ring(t[0] - bevel, t[1] - bevel, h);
      const outs = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        this.face([low[i], low[j], mid[j], mid[i]], c, { out: outs[i], lo, hi });
        if (bevel) this.face([mid[i], mid[j], high[j], high[i]], c, { out: [outs[i][0], 1, outs[i][2]], lit: 1.2 });
      }
      if (top) this.face(high, topColor, { out: [0, 1, 0] });
      if (bottom) this.face(low, c, { out: [0, -1, 0], lit: 0.7 });
    });
  }

  /** Solid of revolution. Profile rows are [radius, y, color?]; the colour paints the band below. */
  lathe(x, y, z, profile, seg, c, { ry = 0, from = 0, arc = TAU, smooth = true, soft = false, lo, hi } = {}) {
    const ys = profile.map((p) => p[1]);
    lo ??= Math.min(...ys);
    hi ??= Math.max(...ys);
    const bands = profile.slice(1).map((b, i) => {
      const dr = b[0] - profile[i][0], dy = b[1] - profile[i][1], l = Math.hypot(dr, dy) || 1;
      return [dy / l, -dr / l];
    });
    const blend = (i) => {
      const a = bands[Math.max(0, i - 1)], b = bands[Math.min(bands.length - 1, i)];
      const l = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
      return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
    };
    this.at(x, y, z, ry, () => {
      for (let i = 0; i < bands.length; i++) {
        const a = profile[i], b = profile[i + 1];
        const na = soft ? blend(i) : bands[i], nb = soft ? blend(i + 1) : bands[i];
        for (let j = 0; j < seg; j++) {
          const t0 = from + (arc * j) / seg, t1 = from + (arc * (j + 1)) / seg, tm = (t0 + t1) / 2;
          const pt = (p, n, t) => {
            const v = [p[0] * Math.cos(t), p[1], p[0] * Math.sin(t)];
            return smooth ? [...v, n[0] * Math.cos(t), n[1], n[0] * Math.sin(t)] : v;
          };
          const pts = [pt(a, na, t0)];
          if (a[0] > 0) pts.push(pt(a, na, t1));
          if (b[0] > 0) pts.push(pt(b, nb, t1));
          pts.push(pt(b, nb, t0));
          this.face(pts, b[2] || c, { out: [bands[i][0] * Math.cos(tm), bands[i][1], bands[i][0] * Math.sin(tm)], lo, hi });
        }
      }
    });
  }

  /** Faceted ball. sy squashes it. */
  blob(x, y, z, r, c, { sy = 1, ry = 0, sx = 1 } = {}) {
    this.at(x, y, z, ry, () => {
      for (const tri of ICO)
        this.face(tri.map(([a, b, d]) => [a * r * sx, b * r * sy, d * r, a, b, d]), c, { lo: -r * sy, hi: r * sy });
    });
  }

  /** Square bar between two points. */
  beam(a, b, t, c, { cap = false, end = t } = {}) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d) || 1;
    d.forEach((v, i) => (d[i] = v / l));
    const up = Math.abs(d[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let u = cross(up, d);
    const ul = Math.hypot(...u);
    u = u.map((v) => v / ul);
    const v = cross(d, u);
    const corner = (p, i, w) => {
      const s = [1, -1, -1, 1][i] * w / 2, k = [1, 1, -1, -1][i] * w / 2;
      return [p[0] + u[0] * s + v[0] * k, p[1] + u[1] * s + v[1] * k, p[2] + u[2] * s + v[2] * k];
    };
    const outs = [v, u.map((n) => -n), v.map((n) => -n), u];
    const lo = Math.min(a[1], b[1]) - t, hi = Math.max(a[1], b[1]) + t;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.face([corner(a, i, t), corner(a, j, t), corner(b, j, end), corner(b, i, end)], c, { out: outs[i], lo, hi });
    }
    if (cap) {
      this.face([0, 1, 2, 3].map((i) => corner(b, i, end)), c, { out: d, lit: 1.15 });
      this.face([0, 1, 2, 3].map((i) => corner(a, i, t)), c, { out: d.map((n) => -n), lit: 1.1 });
    }
  }

  /**
   * Tiled roof on a w by d plan with its ridge along x, flared at the eaves.
   * hip pulls the ridge in from both ends; without it the ends are gables of the wall colour.
   */
  roof(x, y, z, w, h, d, c, { ry = 0, hip = 0, over = 0.02, bands = 2, wall = PAL.cream, trim } = {}) {
    if (this.raising) return this.rafters(x, y, z, w, h, d, ry);
    this.at(x, y, z, ry, () => {
      const W = w / 2 + over, D = d / 2 + over, drop = over * 0.7, thick = 0.014;
      const levels = [];
      for (let i = 0; i <= bands; i++) {
        const t = i / bands, rise = t * (0.72 + 0.28 * t);
        levels.push([W - (hip + (hip ? over : 0)) * t, -drop + thick + (h + drop) * rise, D * (1 - t)]);
      }
      for (const s of [1, -1]) {
        this.face([[-W, -drop, s * D], [W, -drop, s * D], [W, thick - drop, s * D], [-W, thick - drop, s * D]], trim || c, { out: [0, 0, s], lit: trim ? 1 : 0.72 });
        if (hip) this.face([[s * W, -drop, -D], [s * W, -drop, D], [s * W, thick - drop, D], [s * W, thick - drop, -D]], trim || c, { out: [s, 0, 0], lit: trim ? 1 : 0.72 });
      }
      for (let i = 0; i < bands; i++) {
        const [ax, ay, az] = levels[i], [bx, by, bz] = levels[i + 1];
        // Each course is dark where the one above overlaps it, like rows of tiles.
        const row = { lit: 0.95 + 0.17 * ((i + 1) / bands), lo: ay - (by - ay) * 0.35, hi: ay + (by - ay) * 0.9 };
        for (const s of [1, -1]) {
          this.face([[-ax, ay, s * az], [ax, ay, s * az], [bx, by, s * bz], [-bx, by, s * bz]], c, { out: [0, 1, s], ...row });
          if (hip) this.face([[s * ax, ay, -az], [s * ax, ay, az], [s * bx, by, bz], [s * bx, by, -bz]], c, { out: [s, 1, 0], ...row });
        }
      }
      if (hip) return;
      for (const s of [1, -1]) {
        const end = (k, dx) => [[s * (W + dx), -drop, D * k], ...levels.map(([, yy, zz]) => [s * (W + dx), -drop + (yy + drop) * k, zz * k]), ...levels.slice(0, -1).reverse().map(([, yy, zz]) => [s * (W + dx), -drop + (yy + drop) * k, -zz * k]), [s * (W + dx), -drop, -D * k]];
        this.face(end(1, 0), trim || c, { out: [s, 0, 0], lit: trim ? 1 : 0.7 });
        this.face(end(0.76, 0.003), wall, { out: [s, 0, 0], lit: 0.95 });
      }
    });
  }

  rafters(x, y, z, w, h, d, ry) {
    if (this.m.elements[13] + y > this.limit * 1.15) return;
    const foot = Math.min(y, this.limit);
    this.whole(() => this.at(x, foot, z, ry, () => {
      const n = Math.max(2, Math.round(w / 0.1));
      for (let i = 0; i <= n; i++) {
        const px = -w / 2 + (w * i) / n;
        if (this.burnt && this.rnd() < 0.45) continue;
        for (const s of [1, -1]) this.beam([px, 0, (s * d) / 2], [px, h, 0], 0.014, PAL.plank);
      }
      if (!this.burnt) this.beam([-w / 2, h, 0], [w / 2, h, 0], 0.016, PAL.plank);
    }));
  }

  /** Irregular ground slab with a skirt that sinks into uneven terrain. */
  yard(rx, rz, c, { n = 14, y = 0.012, x = 0, z = 0, wobble = 0.1 } = {}) {
    const rim = Array.from({ length: n }, (_, i) => {
      const a = (TAU * i) / n, k = 1 - wobble * this.rnd();
      return [x + Math.cos(a) * rx * k, z + Math.sin(a) * rz * k];
    });
    const lip = 0.003, verge = mix(c, "#87984a", 0.45);
    for (let i = 0; i < n; i++) {
      const a = rim[i], b = rim[(i + 1) % n];
      const inn = (p) => [x + (p[0] - x) * 0.86, y, z + (p[1] - z) * 0.86];
      this.face([[x, y, z], inn(a), inn(b)], c, { out: [0, 1, 0], lit: 1.45 });
      this.face([inn(a), inn(b), [b[0], lip, b[1]], [a[0], lip, a[1]]], verge, { out: [0, 1, 0], lit: 1.45 });
      this.face([[a[0], lip, a[1]], [b[0], lip, b[1]], [b[0], -0.1, b[1]], [a[0], -0.1, a[1]]], verge, { out: [a[0] - x, 0, a[1] - z] });
    }
  }

  /** Flat rectangle on a wall facing +z in the current frame, y at its foot. */
  panel(x, y, z, w, h, c, { nx = 0, nz = 1, lit = 1 } = {}) {
    if (this.raising && this.m.elements[13] + y + h > this.limit) return;
    const ux = nz * w / 2, uz = -nx * w / 2, px = x + nx * 0.004, pz = z + nz * 0.004;
    this.face([[px - ux, y, pz - uz], [px + ux, y, pz + uz], [px + ux, y + h, pz + uz], [px - ux, y + h, pz - uz]], c, { out: [nx, 0, nz], lo: y - h, hi: y + h, lit });
  }

  /** Both sides of a cloth strip. */
  cloth(points, sway, c, lit) {
    for (const s of [1, -1]) this.face(points, c, { out: this.clothOut(points, s), sway, lit });
  }
  clothOut([a, b, c], s) {
    const u = b.map((v, i) => v - a[i]), v = c.map((k, i) => k - a[i]);
    return [s * (u[1] * v[2] - u[2] * v[1]), s * (u[2] * v[0] - u[0] * v[2]), s * (u[0] * v[1] - u[1] * v[0])];
  }

  /** Pole with a swallow-tailed flag flying towards +x and slightly forward. */
  flag(x, y, z, h, c, { w = 0.13, t = 0.08, pole = 0.012 } = {}) {
    if (this.raising) return;
    this.beam([x, y, z], [x, y + h, z], pole, PAL.timber);
    this.blob(x, y + h, z, pole * 1.1, PAL.brass);
    const n = 3, phase = this.rnd(0, 6);
    const px = (i) => x + (w * i) / n, pz = (i) => z + (w * 0.35 * i) / n;
    const sw = (i) => [-0.035 * w * 7 * 0.3 * i / n, 0, 0.035 * w * 7 * i / n, phase - i * 1.5];
    for (let i = 0; i < n; i++) {
      const y1 = y + h - 0.006, sag = (k) => 0.008 * k, slim = (k) => t * (1 - 0.1 * k);
      const quad = [[px(i), y1 - sag(i), pz(i)], [px(i + 1), y1 - sag(i + 1), pz(i + 1)], [px(i + 1), y1 - sag(i + 1) - slim(i + 1), pz(i + 1)], [px(i), y1 - sag(i) - slim(i), pz(i)]];
      this.cloth(quad, [sw(i), sw(i + 1), sw(i + 1), sw(i)], c, 1.1 + 0.18 * (i % 2));
    }
  }

  /** Long banner hanging on a wall that faces +z. */
  banner(x, y, z, w, h, c) {
    if (this.raising) return;
    const f = z + 0.008, phase = this.rnd(0, 6), still = [0, 0, 0, 0], loose = [0, 0, 0.006, phase];
    this.face([[x - w / 2, y, f], [x + w / 2, y, f], [x + w / 2, y - h, f], [x, y - h * 1.22, f], [x - w / 2, y - h, f]], c, { out: [0, 0, 1], sway: [still, still, loose, loose, loose], lit: 1.15 });
    this.face([[x - w * 0.24, y - h * 0.42, f + 0.003], [x, y - h * 0.22, f + 0.003], [x + w * 0.24, y - h * 0.42, f + 0.003], [x, y - h * 0.62, f + 0.003]], PAL.brass, { out: [0, 0, 1], lit: 1.1 });
  }

  /** count puffs leaving x, y, z. grow is the final size relative to the first. */
  puff(x, y, z, { count = 5, size = 0.05, rise = 0.35, rate = 0.22, grow = 2.6, color = "#efe8dc", alpha = 0.55, spread = 0, force = false } = {}) {
    if (this.raising && !force) return;
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.m);
    for (let i = 0; i < count; i++)
      this.puffs.push({ x: p.x + this.rnd(-spread, spread), y: p.y, z: p.z + this.rnd(-spread, spread), size, rise, rate, grow, alpha, rgb: paint(color), phase: i / count });
  }
  fire(x, y, z, size = 0.05) {
    this.puff(x, y, z, { count: 5, size: size * 1.25, rise: size * 3.6, rate: 1.1, grow: 0.25, color: "#ff7a1c", alpha: 0.95, spread: size * 0.45 });
    this.puff(x, y, z, { count: 4, size: size * 0.8, rise: size * 2.6, rate: 1.4, grow: 0.2, color: "#ffe08a", alpha: 1, spread: size * 0.25 });
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    for (const [name, n] of [["position", 3], ["normal", 3], ["color", 3], ["sway", 4]])
      g.setAttribute(name, new THREE.Float32BufferAttribute(this[name], n));
    g.computeBoundingSphere();
    return g;
  }

  vaporGeometry() {
    if (!this.puffs.length) return null;
    const g = new THREE.BufferGeometry();
    const at = { position: [], corner: [], tint: [], rise: [], phase: [] }, index = [];
    this.puffs.forEach((p, i) => {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        at.position.push(p.x, p.y, p.z);
        at.corner.push(a, b);
        at.tint.push(...p.rgb, p.alpha);
        at.rise.push(p.rise, p.rate, p.size, p.grow);
        at.phase.push(p.phase);
      }
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    for (const [name, n] of [["position", 3], ["corner", 2], ["tint", 4], ["rise", 4], ["phase", 1]])
      g.setAttribute(name, new THREE.Float32BufferAttribute(at[name], n));
    g.setIndex(index);
    g.computeBoundingSphere();
    g.boundingSphere.radius += Math.max(...this.puffs.map((p) => p.rise + p.size * Math.max(1, p.grow)));
    return g;
  }

  /** What assemble() needs to make any number of copies sharing these buffers. */
  recipe() {
    return { body: this.geometry(), vapor: this.vaporGeometry(), parts: this.parts };
  }
}

const recipes = new Map();
/** Sculpts once per key, then every caller gets the same buffers. */
export function once(key, make) {
  let r = recipes.get(key);
  if (!r) recipes.set(key, (r = make()));
  return r;
}

function mesh(geometry) {
  const m = new THREE.Mesh(geometry, solid);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/** base stays on the ground while the rest of a unit bobs. */
export function assemble({ body, vapor: smoke, parts }, base) {
  const root = new THREE.Group();
  const rig = base ? new THREE.Group() : root;
  if (base) root.add(mesh(base), rig);
  rig.add(mesh(body));
  if (smoke) {
    const m = new THREE.Mesh(smoke, vapor);
    m.renderOrder = 5;
    rig.add(m);
  }
  const moving = parts.map(({ geometry, matrix, ...rest }) => {
    const m = mesh(geometry);
    matrix.decompose(m.position, m.quaternion, m.scale);
    rig.add(m);
    return { ...rest, mesh: m, x: m.rotation.x, y: m.rotation.y, z: m.rotation.z };
  });
  root.userData.model = { rig: base ? rig : null, parts: moving, phase: root.id * 1.7, gait: 0 };
  return root;
}

// Set dressing shared by towns and improvements.

export const tree = (s, x, z, k = 1) => s.whole(() => grow(s, x, z, k));
function grow(s, x, z, k) {
  if (s.rnd() < 0.35) {
    s.lathe(x, 0, z, [[0.012 * k, 0], [0.04 * k, 0.03 * k], [0.03 * k, 0.12 * k], [0, 0.22 * k]], 6, PAL.pine, { soft: true });
    return;
  }
  s.beam([x, 0, z], [x, 0.07 * k, z], 0.016 * k, PAL.log);
  const c = mix(PAL.leaf, s.pick(["#86a83e", "#3f7a3a", "#a8a53c"]), s.rnd(0, 0.6));
  s.blob(x, 0.095 * k, z, 0.05 * k, c, { sy: 0.95, ry: s.rnd(0, 6) });
  s.blob(x + 0.022 * k, 0.13 * k, z - 0.012 * k, 0.034 * k, c, { ry: s.rnd(0, 6) });
}
export const bush = (s, x, z, r = 0.025) =>
  s.whole(() => s.blob(x, r * 0.6, z, r, mix(PAL.leaf, "#8fae45", s.rnd()), { sy: 0.8, ry: s.rnd(0, 6) }));

export function crate(s, x, z, k = 0.05, c = PAL.plank, y = 0) {
  s.box(x, y, z, k, k, k, c, { ry: s.rnd(-0.5, 0.5), bevel: k * 0.12 });
}
export const barrel = (s, x, z, k = 0.03, y = 0) =>
  s.lathe(x, y, z, [[k * 0.8, 0], [k, k * 0.9, PAL.timber], [k * 0.8, k * 1.9, PAL.plank], [0, k * 1.9, PAL.plank]], 7, PAL.timber);
export const sack = (s, x, z, k = 0.035, y = 0) => {
  s.blob(x, y + k * 0.7, z, k, "#dcc08a", { sy: 0.85, ry: s.rnd(0, 6) });
  s.blob(x, y + k * 1.5, z, k * 0.35, "#c9a86c");
};

export const column = (s, x, y, z, h, r = 0.018, c = PAL.ivory) =>
  s.lathe(x, y, z, [[r * 1.5, 0], [r * 1.5, h * 0.06], [r, h * 0.09], [r * 0.85, h * 0.9], [r * 1.5, h * 0.95], [r * 1.5, h]], 6, c);

/** A small standing townsperson. */
export function person(s, x, z, ry, c, k = 1, y = 0) {
  if (s.raising) return;
  s.at(x, y, z, ry, () => {
    s.lathe(0, 0, 0, [[0.017, 0], [0.013, 0.03], [0.015, 0.042], [0, 0.05]], 5, c);
    s.blob(0, 0.058, 0, 0.0115, PAL.skin);
  }, { s: k });
}

/** Round tower with corbelled battlements, or a cone roof when roof is a colour. */
export function turret(s, x, z, r, h, { roof, trim, y = 0, wall = PAL.stone, seg = 8, cone = 3.2 } = {}) {
  s.lathe(x, y, z, [[r * 1.18, y ? 0 : -0.08], [r * 1.08, h * 0.12], [r * 0.94, h * 0.82], [r * 1.22, h * 0.9], [r * 1.22, h], [r * 0.9, h], [0, h - 0.004, PAL.rock]], seg, wall);
  if (trim && !s.raising) s.lathe(x, y + h * 0.9, z, [[r * 1.25, 0], [r * 1.25, h * 0.055]], seg, trim, { lo: -1, hi: 0 });
  if (roof) {
    if (!s.raising) s.lathe(x, y + h, z, [[r * 1.4, -0.01], [r * 1.36, 0.002], [r * 0.7, r * cone * 0.4], [0, r * cone]], seg, roof);
    return y + h + r * cone;
  }
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (TAU * (i + 0.5)) / n;
    s.box(x + Math.cos(a) * r * 1.04, y + h, z + Math.sin(a) * r * 1.04, r * 0.3, r * 0.46, r * 0.56, wall, { ry: -a, lo: -0.05 });
  }
  return y + h;
}
