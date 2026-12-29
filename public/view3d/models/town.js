// Towns, from a hamlet of tents to a walled capital. Fronts face +z.
import { PAL, Sculpt, assemble, barrel, bush, column, crate, once, person, tree, turret } from "./kit.js";

const TAU = Math.PI * 2;
const PLAN = [
  null,
  { yard: 0.56 },
  { yard: 0.64, reach: 0.59, core: [0.17, 0.15], fill: 0.72, marks: 0 },
  { yard: 0.74, reach: 0.57, core: [0.19, 0.17], fill: 0.86, marks: 1, wall: 0.67, wallH: 0.09, sides: 7 },
  { yard: 0.8, reach: 0.65, core: [0.21, 0.19], fill: 0.93, marks: 2, wall: 0.75, wallH: 0.12, sides: 8 },
  { yard: 0.83, reach: 0.67, core: [0.28, 0.23], fill: 0.93, marks: 3, wall: 0.76, wallH: 0.13, sides: 9 },
];
const MARKS = [[0.4, -0.3], [-0.42, 0.18], [-0.38, -0.36]];
const CORE_Z = -0.12;
const WALLS = [PAL.cream, PAL.stone, PAL.ochre, "#ecd2b0"];
const ROOFS = [PAL.terracotta, "#cf7a55", "#b3573f", "#c97c4e", PAL.terracotta, "#a9563f", PAL.slate];

function house(s, x, z, w, d, h, ry) {
  const wall = s.pick(WALLS), roof = s.pick(ROOFS);
  s.at(x, 0, z, ry, () => {
    const across = d > w * 0.9;
    s.box(0, -0.05, 0, w, h + 0.05, d, wall, { top: false, lo: -0.01, hi: h * 1.1 });
    const rise = Math.min(w, d) * s.rnd(0.62, 0.85);
    if (across) s.roof(0, h, 0, d, rise, w, roof, { ry: Math.PI / 2, over: 0.013, wall });
    else s.roof(0, h, 0, w, rise, d, roof, { over: 0.013, wall, hip: s.rnd() < 0.25 ? w * 0.22 : 0 });
    const n = w > 0.13 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const px = w * ((i + 0.5) / n - 0.5);
      if (i === 0) s.panel(px, 0, d / 2, 0.02, 0.036, PAL.timber);
      else s.panel(px, h * 0.45, d / 2, 0.018, 0.026, PAL.glass);
    }
    if (h > 0.1) s.panel(0, h * 0.72, d / 2, w * 0.96, 0.009, PAL.timber);
    if (s.rnd() < 0.3) s.box(w * 0.28, h, -d * 0.16, 0.02, rise * 1.15, 0.022, PAL.brick, { lo: -0.05 });
  });
}

function tent(s, x, z, ry, k, c) {
  s.at(x, 0, z, ry, () => {
    const n = 6, r = 0.085;
    s.lathe(0, 0, 0, [[r, 0], [r * 0.93, 0.045], [0.012, 0.15]], n, PAL.ivory, { smooth: false });
    s.lathe(0, 0, 0, [[r * 0.965, 0.044], [r * 0.79, 0.066]], n, c, { smooth: false, lo: -1 });
    s.at(0, 0, 0, Math.PI / n, () => s.face([[-0.026, 0.002, r * 0.93], [0.026, 0.002, r * 0.93], [0, 0.085, r * 0.62]], PAL.dark, { out: [0, 0, 1] }));
    s.beam([0, 0.14, 0], [0, 0.18, 0], 0.01, PAL.timber);
  }, { s: k });
}

function hamlet(s, c) {
  s.at(0, 0, -0.1, 0.12, () => {
    s.box(0, -0.06, 0, 0.42, 0.09, 0.25, PAL.rock, { bevel: 0.012 });
    s.box(0, 0.03, 0, 0.37, 0.12, 0.2, PAL.cream, { top: false });
    for (const x of [-0.18, -0.06, 0.06, 0.18]) s.panel(x, 0.03, 0.1, 0.016, 0.12, PAL.timber);
    s.panel(0, 0.03, 0.102, 0.075, 0.1, PAL.timber);
    for (const x of [-0.12, 0.12]) s.panel(x, 0.07, 0.1, 0.035, 0.045, PAL.glass);
    s.roof(0, 0.15, 0, 0.37, 0.23, 0.2, PAL.terracotta, { over: 0.045, bands: 4, trim: c });
    s.roof(0, 0.16, 0.075, 0.14, 0.13, 0.12, PAL.terracotta, { ry: Math.PI / 2, over: 0.03, bands: 2, trim: c });
    for (const e of [-1, 1]) {
      s.beam([e * 0.215, 0.35, 0.03], [e * 0.24, 0.43, -0.02], 0.014, PAL.brass);
      s.beam([e * 0.215, 0.35, -0.03], [e * 0.24, 0.43, 0.02], 0.014, PAL.brass);
      s.banner(e * 0.125, 0.15, 0.13, 0.05, 0.09, c);
    }
    s.box(0.1, 0.2, -0.05, 0.045, 0.2, 0.045, PAL.rock, { bevel: 0.006 });
    s.flag(0, 0.37, 0, 0.27, c, { w: 0.19, t: 0.11, pole: 0.014 });
  });
  s.puff(0.1, 0.4, -0.16, { count: 5, size: 0.032, rise: 0.28, rate: 0.2 });
  tent(s, -0.36, 0.05, 0.6, 1.15, c);
  tent(s, 0.35, 0.09, -0.5, 1.05, c);
  tent(s, -0.24, 0.3, 0.3, 0.95, c);
  tent(s, 0.35, -0.27, -0.9, 0.9, c);
  well(s, 0.13, 0.26);
  for (let i = 0; i < 5; i++) s.beam([-0.03 + Math.cos(i * 1.26) * 0.04, 0.005, 0.2 + Math.sin(i * 1.26) * 0.04], [-0.03, 0.045, 0.2], 0.014, PAL.log);
  s.fire(-0.03, 0.05, 0.2, 0.028);
  person(s, -0.1, 0.22, 1.6, PAL.red, 1.3);
  person(s, 0.05, 0.16, -2.4, "#4f7196", 1.3);
  crate(s, 0.24, 0.0);
  barrel(s, -0.22, 0.06);
  for (const [x, z, k] of [[-0.4, -0.22, 1.2], [-0.31, -0.33, 0.9], [0.08, -0.36, 1.1], [0.44, 0.27, 0.9]]) tree(s, x, z, k);
  bush(s, 0.22, 0.4);
}

function well(s, x, z) {
  s.lathe(x, 0, z, [[0.05, -0.03], [0.05, 0.05], [0.036, 0.05], [0.036, 0.03], [0, 0.03, PAL.water]], 8, PAL.stone);
  for (const e of [-1, 1]) s.beam([x + e * 0.045, 0.04, z], [x + e * 0.045, 0.12, z], 0.012, PAL.timber);
  s.roof(x, 0.115, z, 0.09, 0.05, 0.07, PAL.terracotta);
}

function stall(s, x, z, ry, c) {
  s.at(x, 0, z, ry, () => {
    s.box(0, 0, 0, 0.075, 0.03, 0.04, PAL.plank);
    for (let i = 0; i < 4; i++) {
      const a = -0.05 + i * 0.025;
      s.face([[a, 0.088, -0.03], [a + 0.025, 0.088, -0.03], [a + 0.025, 0.062, 0.04], [a, 0.062, 0.04]], i % 2 ? PAL.ivory : c, { out: [0, 1, 0], lit: 1.15 });
    }
    for (const e of [-1, 1]) s.beam([e * 0.045, 0, 0.035], [e * 0.045, 0.064, 0.035], 0.007, PAL.timber);
  });
}

function chapel(s, x, z, ry, k) {
  s.at(x, 0, z, ry, () => {
    s.box(0, -0.05, -0.05, 0.11, 0.18, 0.2, PAL.stone, { top: false });
    s.roof(0, 0.13, -0.05, 0.2, 0.11, 0.11, PAL.slate, { ry: Math.PI / 2, bands: 3, wall: PAL.stone });
    s.box(0, -0.05, 0.075, 0.085, 0.31, 0.085, PAL.ivory, { lo: 0 });
    s.panel(0, 0.19, 0.117, 0.03, 0.045, PAL.glass);
    s.panel(0, 0, 0.117, 0.036, 0.06, PAL.timber);
    s.box(0, 0.255, 0.075, 0.1, 0.014, 0.1, PAL.ivory);
    s.roof(0, 0.272, 0.075, 0.088, 0.24, 0.088, PAL.slate, { hip: 0.044, over: 0.008, bands: 3 });
    s.blob(0, 0.52, 0.075, 0.012, PAL.brass);
  }, { s: k });
}

function rotunda(s, x, z, c, k) {
  s.at(x, 0, z, 0, () => {
    s.lathe(0, 0, 0, [[0.095, -0.05], [0.095, 0.03], [0.075, 0.03], [0.075, 0.16], [0.09, 0.165], [0.09, 0.18], [0.075, 0.18]], 10, PAL.ivory);
    for (let i = 0; i < 6; i++) s.at(0, 0.06, 0, (i / 6) * TAU, () => s.panel(0, 0, 0.074, 0.022, 0.07, PAL.glass));
    s.lathe(0, 0.18, 0, [[0.079, 0], [0.066, 0.045], [0.034, 0.074], [0, 0.082]], 10, PAL.patina, { soft: true });
    s.lathe(0, 0.258, 0, [[0.012, 0], [0.01, 0.02], [0, 0.05]], 5, PAL.brass);
  }, { s: k });
}

/** The building the town is known by. Sizes 2 to 4. */
function keep(s, size, c) {
  const h = 0.13 + size * 0.02, w = 0.24 + size * 0.02;
  s.box(0, -0.06, 0, w + 0.06, 0.1, 0.26, PAL.rock, { bevel: 0.012 });
  s.box(0, 0, 0, w, h, 0.18, PAL.stone, { top: false });
  for (let i = 0; i < 4; i++) s.panel(w * ((i + 0.5) / 4 - 0.5), h * 0.52, 0.09, 0.024, 0.05, PAL.glass);
  s.panel(0, 0.03, 0.092, 0.055, 0.075, PAL.timber);
  s.roof(0, h, 0, w, 0.15, 0.18, PAL.terracotta, { over: 0.025, bands: 3, trim: c });
  const tx = -w / 2 + 0.03, th = 0.26 + size * 0.075;
  s.box(tx, 0, 0.03, 0.12, th, 0.12, PAL.ivory, { lo: 0, taper: 0.92 });
  for (const y of [0.55, 0.8]) s.panel(tx, th * y, 0.086, 0.03, 0.045, PAL.glass);
  s.box(tx, th, 0.03, 0.14, 0.02, 0.14, c, { bottom: true });
  s.roof(tx, th + 0.025, 0.03, 0.125, 0.15 + size * 0.015, 0.125, PAL.slate, { hip: 0.0625, bands: 3, over: 0.018 });
  s.flag(tx, th + 0.15 + size * 0.015, 0.03, 0.17, c, { w: 0.18, t: 0.1, pole: 0.014 });
  s.banner(w * 0.2, h - 0.01, 0.09, 0.05, 0.1, c);
  if (size > 2) turret(s, w / 2 + 0.01, 0.05, 0.05, 0.27 + size * 0.02, { roof: c, trim: PAL.brass });
  if (size > 3) {
    turret(s, w / 2 - 0.02, -0.1, 0.05, 0.42, { roof: PAL.slate, trim: c });
    turret(s, -w / 2 - 0.02, -0.1, 0.045, 0.32, { roof: c, trim: PAL.brass });
    s.box(0.03, h * 0.7, -0.09, 0.16, 0.2, 0.12, PAL.stone, { top: false });
    s.roof(0.03, h * 0.7 + 0.2, -0.09, 0.16, 0.13, 0.12, PAL.terracotta, { bands: 3, trim: c });
  }
}

function terrace(s, c) {
  s.box(0, -0.08, 0, 0.54, 0.14, 0.44, PAL.rock, { bevel: 0.014, lo: 0 });
  s.box(0, 0.06, 0, 0.48, 0.03, 0.38, PAL.ivory, { bevel: 0.01 });
  for (let i = 0; i < 4; i++) s.box(0, 0, 0.29 - i * 0.02, 0.16, 0.02 + i * 0.02, 0.03, PAL.ivory);
  for (const e of [-1, 1]) {
    bush(s, e * 0.13, 0.25, 0.03);
    s.banner(e * 0.2, 0.05, 0.222, 0.05, 0.05, c);
  }
}

function domedPalace(s, c) {
  terrace(s, c);
  const y = 0.09, h = 0.19;
  s.box(0, y, -0.02, 0.4, h, 0.28, PAL.stone, { lo: -0.08, hi: h });
  for (const r of [0.03, 0.11]) for (let i = 0; i < 6; i++) s.panel((i - 2.5) * 0.062, y + r, 0.12, 0.024, 0.048, PAL.glass);
  for (const e of [-1, 1]) for (let i = 0; i < 3; i++) s.panel(e * 0.2, y + 0.07, -0.1 + i * 0.075, 0.026, 0.06, PAL.glass, { nx: e, nz: 0 });
  s.box(0, y + h, -0.02, 0.43, 0.022, 0.31, PAL.ivory, { bottom: true, bevel: 0.006 });
  s.box(0, y + h + 0.004, 0.137, 0.432, 0.014, 0.004, c);
  for (let i = 0; i < 4; i++) column(s, (i - 1.5) * 0.052, y, 0.165, h - 0.02, 0.013);
  s.box(0, y + h - 0.02, 0.15, 0.2, 0.02, 0.06, PAL.ivory, { bottom: true });
  s.roof(0, y + h, 0.12, 0.11, 0.06, 0.19, PAL.terracotta, { ry: Math.PI / 2, over: 0.008, wall: PAL.ivory, trim: PAL.brass });
  const r = 0.13, base = y + h + 0.02;
  s.lathe(0, base, -0.02, [[r, 0], [r, 0.12], [r * 1.12, 0.13], [r * 1.12, 0.15], [r, 0.15]], 14, PAL.ivory);
  s.lathe(0, base + 0.128, -0.02, [[r * 1.14, 0], [r * 1.14, 0.014]], 14, c, { lo: -1 });
  for (let i = 0; i < 10; i++) s.at(0, base + 0.03, -0.02, (i / 10) * TAU, () => s.panel(0, 0, r * 0.98, 0.028, 0.075, PAL.glass));
  const dome = [[r * 1.02, 0], [r * 1.02, 0.045], [r * 0.9, 0.1], [r * 0.64, 0.148], [r * 0.32, 0.175], [0.02, 0.185]];
  s.lathe(0, base + 0.15, -0.02, dome, 14, "#4f73a0", { soft: true });
  for (let i = 0; i < 7; i++) s.at(0, base + 0.15, -0.02, (i / 7) * TAU, () => {
    for (let k = 0; k < dome.length - 1; k++) {
      const [a, ay] = dome[k], [b, by] = dome[k + 1];
      s.face([[-0.006, ay, a + 0.003], [0.006, ay, a + 0.003], [0.005, by, b + 0.003], [-0.005, by, b + 0.003]], PAL.brass, { out: [0, 0.6, 1] });
    }
  });
  s.lathe(0, base + 0.33, -0.02, [[0.034, 0], [0.028, 0.055], [0.04, 0.062], [0.024, 0.09], [0, 0.17]], 8, PAL.brass);
  s.flag(0, base + 0.47, -0.02, 0.19, c, { w: 0.2, t: 0.11, pole: 0.014 });
  for (const [x, z, th] of [[-0.21, 0.12, 0.36], [0.21, 0.12, 0.36], [-0.21, -0.16, 0.44], [0.21, -0.16, 0.6]])
    turret(s, x, z, 0.043, th, { roof: c, trim: PAL.brass, cone: 3 });
}

function spiredPalace(s, c) {
  terrace(s, c);
  const y = 0.09, h = 0.2;
  s.box(0, y, -0.02, 0.4, h, 0.2, PAL.stone, { top: false, lo: -0.08, hi: h });
  s.roof(0, y + h, -0.02, 0.4, 0.18, 0.2, PAL.slate, { over: 0.02, bands: 4, trim: c, wall: PAL.stone });
  for (let i = 0; i < 6; i++) s.panel((i - 2.5) * 0.066, y + 0.05, 0.08, 0.026, 0.1, PAL.glass);
  for (const e of [-1, 1]) {
    s.box(e * 0.12, y, 0.09, 0.1, h * 0.9, 0.1, PAL.cream, { top: false });
    s.roof(e * 0.12, y + h * 0.9, 0.08, 0.13, 0.13, 0.1, PAL.terracotta, { ry: Math.PI / 2, bands: 3, trim: PAL.brass });
    s.banner(e * 0.12, y + h * 0.82, 0.14, 0.045, 0.11, c);
  }
  const t = 0.15, th = 0.52;
  s.box(0, y, 0.04, t, th - y, t, PAL.ivory, { lo: -0.05, hi: th, taper: 0.9 });
  s.panel(0, y, 0.12, 0.06, 0.1, PAL.timber);
  for (const k of [0.3, 0.5, 0.7]) s.panel(0, k * th + 0.03, 0.118 - k * 0.012, 0.035, 0.07, PAL.glass);
  s.box(0, th, 0.04, t * 1.1, 0.03, t * 1.1, c, { bottom: true, bevel: 0.006 });
  s.roof(0, th + 0.035, 0.04, t * 0.95, 0.34, t * 0.95, PAL.slate, { hip: t * 0.475, over: 0.014, bands: 4 });
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s.lathe(a * t * 0.48, th - 0.05, 0.04 + b * t * 0.48, [[0.014, 0], [0.018, 0.08], [0.022, 0.085], [0, 0.17]], 5, PAL.brass);
  s.flag(0, th + 0.35, 0.04, 0.15, c, { w: 0.2, t: 0.11, pole: 0.014 });
  for (const [x, z, k] of [[-0.21, 0.1, 0.4], [0.21, 0.1, 0.4], [-0.2, -0.15, 0.6], [0.2, -0.15, 0.48]])
    turret(s, x, z, 0.043, k, { roof: c, trim: PAL.brass, cone: 3.2 });
}

/** Curtain wall with towers and a gatehouse on +z. */
function ramparts(s, { wall, wallH: h, sides }, c, size) {
  const step = TAU / sides;
  const v = Array.from({ length: sides }, (_, i) => {
    const a = Math.PI / 2 + step * (i + 0.5), k = wall * (i === 0 || i === sides - 1 ? 0.99 : s.rnd(0.94, 1.03));
    return [Math.cos(a) * k, Math.sin(a) * k];
  });
  for (let i = 0; i < sides; i++) {
    const [ax, az] = v[i], [bx, bz] = v[(i + 1) % sides], l = Math.hypot(bx - ax, bz - az);
    const gate = i === sides - 1;
    s.at((ax + bx) / 2, 0, (az + bz) / 2, -Math.atan2(bz - az, bx - ax), () => {
      s.box(0, -0.12, 0, l, h + 0.12, 0.038, PAL.stone, { lo: 0.08 });
      const n = Math.round(l / 0.07);
      for (let k = 0; k < n; k++) s.box(l * ((k + 0.5) / n - 0.5), h, 0, (l / n) * 0.55, 0.026, 0.04, PAL.ivory, { lo: -0.06 });
      if (!gate && i % 2) s.panel(0, 0.02 + h * 0.3, -0.019, 0.05, h * 0.55, c, { nz: -1 });
    });
    turret(s, ax, az, 0.048, h + 0.065, size > 3 && i % 2 ? { roof: PAL.slate, trim: c, cone: 2 } : { trim: c });
    if (gate) {
      const z = (az + bz) / 2;
      for (const e of [-1, 1]) turret(s, e * 0.085, z, 0.042, h + 0.1, { roof: c, trim: PAL.brass, cone: 2.2 });
      s.box(0, -0.08, z, 0.12, h + 0.12, 0.07, PAL.ivory, { lo: 0 });
      s.panel(0, 0, z + 0.035, 0.07, h * 0.8, PAL.dark);
      s.banner(0, h + 0.03, z + 0.036, 0.05, 0.035, c);
    }
  }
}

/** Rows of houses along gently bent lanes, broken by an avenue, a square, landmarks and gardens. */
function streets(s, plan, size, c) {
  const { reach, core, fill } = plan;
  const fits = (x, z, r) => Math.hypot(Math.abs(x) + r, Math.abs(z) + 0.05) < reach;
  const free = (x, z, r) =>
    !(Math.abs(x) < core[0] + r && Math.abs(z - CORE_Z) < core[1] + r + 0.02) &&
    !(Math.abs(x) < 0.045 + r && z > 0) &&
    !(Math.abs(x) < 0.13 + r && z > 0.05 && z < 0.3) &&
    MARKS.slice(0, plan.marks).every(([a, b]) => Math.hypot(x - a, z - b) > 0.1 + r);
  const pitch = 0.156;
  for (let row = -5; row <= 5; row++) {
    const phase = row * 1.3 + s.rnd();
    for (let x = -reach; x < reach;) {
      const w = s.rnd(0.095, 0.165), cx = x + w / 2, z = row * pitch + 0.03 * Math.sin(cx * 4 + phase);
      const ry = -Math.atan(0.12 * Math.cos(cx * 4 + phase));
      if (free(cx, z, w * 0.42)) {
        const near = 1 - Math.hypot(cx, z) / reach;
        if (!fits(cx, z, w * 0.42)) {
          if (Math.hypot(cx, z) < reach - 0.02) tree(s, cx, z, s.rnd(0.6, 0.85));
        } else if (s.rnd() < fill) house(s, cx, z, w, s.rnd(0.08, 0.1), 0.055 + near * 0.05 + s.rnd(0, 0.035) + size * 0.004, ry + s.rnd(-0.06, 0.06));
        else if (s.rnd() < 0.6) tree(s, cx, z, s.rnd(0.8, 1.05));
        else garden(s, cx, z, w * 0.9);
      }
      x += w + s.rnd(0.004, 0.022);
    }
  }
}

function garden(s, x, z, w) {
  s.box(x, 0, z, w, 0.02, 0.07, "#7c5a34", { topColor: "#8aa545" });
  for (let i = 0; i < 3; i++) bush(s, x + w * (i / 3 - 0.33), z + s.rnd(-0.015, 0.015), 0.017);
}

/** size 1 to 5. seed gives each town its own streets. */
export function buildTown({ color, size, seed = 0 }) {
  return assemble(once(["town", color, size, seed].join("|"), () => {
    const s = new Sculpt(seed * 31 + size * 7 + 1), plan = PLAN[size], c = color;
    s.yard(plan.yard, plan.yard * 0.97, size > 2 ? PAL.paving : PAL.earth, { n: 18, wobble: 0.08 });
    s.at(0, 0, 0, s.rnd(-0.3, 0.3), () => {
      if (size === 1) return hamlet(s, c);
      s.at(0, 0, CORE_Z, 0, () => {
        if (size < 5) keep(s, size, c);
        else if (seed % 2) spiredPalace(s, c);
        else domedPalace(s, c);
      }, { s: size < 5 ? 1 : 1.08 });
      streets(s, plan, size, c);
      if (plan.marks > 0) chapel(s, ...MARKS[0], 0.15, 0.8 + size * 0.05);
      if (plan.marks > 1) rotunda(s, ...MARKS[1], c, 1);
      if (plan.marks > 2) chapel(s, ...MARKS[2], -0.2, 0.85);
      // The square: a well or fountain with stalls around it.
      well(s, 0.0, 0.2);
      stall(s, -0.09, 0.14, 0.3, c);
      stall(s, 0.09, 0.15, -0.3, "#e0a526");
      if (size > 2) stall(s, -0.09, 0.24, 1.2, PAL.red);
      for (const [x, z] of [[0.05, 0.25], [-0.04, 0.13], [0.03, 0.4]]) person(s, x, z, s.rnd(0, 6), s.pick([PAL.red, "#4f7196", "#7b4bb0", c]), 1);
      if (plan.wall) ramparts(s, plan, c, size);
      const rim = plan.wall ? plan.wall + 0.045 : plan.yard * 0.93;
      for (let i = 0; i < 5 + size; i++) {
        const a = s.rnd(0, TAU);
        if (Math.abs(Math.sin(a) - 1) > 0.05) tree(s, Math.cos(a) * rim, Math.sin(a) * rim, s.rnd(0.55, 0.85));
      }
      s.puff(0.3, 0.2, 0.05, { count: 4, size: 0.022, rise: 0.22, rate: 0.17, alpha: 0.4 });
      if (size > 3) s.puff(-0.35, 0.2, 0.0, { count: 4, size: 0.022, rise: 0.22, rate: 0.15, alpha: 0.4 });
    });
    return s.recipe();
  }));
}
