// The ten buildings a worker can put on a tile. Fronts face +z.
import { hash } from "../../world.js";
import { PAL, Sculpt, assemble, barrel, bush, column, crate, mix, once, person, sack, tree, turret } from "./kit.js";

const TAU = Math.PI * 2;

const timbered = (s, x, z, w, h, d) => {
  if (s.raising) return;
  for (const px of [-0.5, -0.17, 0.17, 0.5]) s.panel(x + px * (w - 0.02), 0, z + d / 2, 0.018, h, PAL.timber);
  s.panel(x, h * 0.5, z + d / 2 + 0.001, w, 0.018, PAL.timber);
  for (const side of [1, -1]) s.panel(x + (side * w) / 2, h * 0.5, z, d, 0.018, PAL.timber, { nx: side, nz: 0 });
};
const windows = (s, x, y, z, w, n, k = 0.035, c = PAL.glass) => {
  for (let i = 0; i < n; i++) {
    const px = x + w * ((i + 0.5) / n - 0.5);
    s.panel(px, y - 0.008, z, k * 1.5, k * 1.75, PAL.ivory);
    s.panel(px, y, z + 0.002, k, k * 1.4, c);
  }
};

const KIND = {
  workshop: {
    cut: 0.17,
    build(s, L, c) {
      s.yard(0.58, 0.5, PAL.earth, { z: 0.02 });
      s.box(0, 0.004, 0.33, 0.98, 0.016, 0.13, PAL.water, { topColor: PAL.water });
      for (const z of [0.25, 0.41]) s.box(0, -0.05, z, 1, 0.085, 0.03, PAL.rock, { bevel: 0.008 });
      const h = 0.17 + L * 0.025;
      s.volume();
      s.box(-0.05, 0, -0.03, 0.54, h, 0.34, PAL.cream, { top: false, bevel: 0.001 });
      s.box(-0.05, -0.06, -0.03, 0.58, 0.1, 0.38, PAL.rock, { bevel: 0.012 });
      timbered(s, -0.05, -0.03, 0.54, h, 0.34);
      s.roof(-0.05, h, -0.03, 0.54, 0.25, 0.34, PAL.terracotta, { over: 0.045, bands: 4, trim: PAL.timber });
      s.panel(-0.2, 0.04, 0.14, 0.12, 0.13, PAL.dark);
      s.panel(-0.2, 0.04, 0.142, 0.07, 0.09, "#f0a040", { lit: 1.2 });
      s.volume();
      s.lathe(-0.27, 0, -0.17, [[0.085, -0.05], [0.075, 0.1], [0.052, 0.56], [0.07, 0.58], [0.07, 0.63], [0.04, 0.63], [0.03, 0.58, PAL.dark]], 8, PAL.brick, { hi: 0.6 });
      s.puff(-0.27, 0.62, -0.17, { count: 7, size: 0.05, rise: 0.42, rate: 0.16 });
      const r = 0.19 + L * 0.012;
      s.box(0.2, 0, 0.2, 0.06, r + 0.04, 0.05, PAL.timber, { bevel: 0.01 });
      s.part("spin", 0.2, r + 0.03, 0.325, (p) => waterWheel(p, r, 0.09), { speed: -0.8 });
      for (let i = 0; i < 3; i++) s.beam([-0.5, 0.035 + (i === 2) * 0.05, -0.02 + (i === 2 ? 0.03 : i * 0.06)], [-0.36, 0.035 + (i === 2) * 0.05, 0.08 + (i === 2 ? 0.03 : i * 0.06)], 0.055, PAL.log, { cap: true });
      if (L > 1) {
        s.volume();
        s.box(0.34, -0.05, -0.12, 0.26, 0.19, 0.28, PAL.stone, { top: false });
        s.roof(0.34, 0.14, -0.12, 0.28, 0.17, 0.26, PAL.slate, { ry: Math.PI / 2, over: 0.03, bands: 3, trim: PAL.timber });
        windows(s, 0.34, 0.05, 0.02, 0.2, 2);
      }
      if (L > 2) {
        s.lathe(0.42, 0, -0.27, [[0.07, 0], [0.045, 0.5], [0.06, 0.52], [0.06, 0.56], [0.03, 0.56]], 8, PAL.brick);
        s.puff(0.42, 0.55, -0.27, { count: 6, size: 0.045, rise: 0.36, rate: 0.18 });
        s.box(-0.05, 0.3, -0.03, 0.13, 0.17, 0.2, PAL.cream, { top: false });
        s.roof(-0.05, 0.47, -0.03, 0.2, 0.1, 0.13, PAL.terracotta, { ry: Math.PI / 2, trim: c });
      }
      crate(s, -0.42, 0.16);
      crate(s, 0.02, 0.17, 0.045);
      s.flag(0.21, h + 0.14, -0.03, 0.26, c);
      tree(s, -0.5, -0.24, 1.1);
    },
  },

  theater: {
    cut: 0.15,
    build(s, L, c) {
      s.yard(0.62, 0.56, PAL.paving);
      const tiers = 4 + (L > 1), z = 0.06, from = Math.PI * 0.94, arc = Math.PI * 1.12, seg = 14;
      const r0 = 0.17, dr = 0.072, dh = 0.058;
      s.volume();
      const R = r0 + tiers * dr, H = tiers * dh + 0.04;
      const bowl = [[R + 0.03, 0], [R + 0.03, H], [R, H, PAL.ivory], [R, tiers * dh]];
      for (let i = tiers - 1; i >= 0; i--)
        bowl.push([r0 + i * dr, (i + 1) * dh, i % 2 ? PAL.stone : PAL.ivory], [r0 + i * dr, i * dh, PAL.rock]);
      s.lathe(0, 0, z, bowl, seg, PAL.stone, { from, arc });
      for (const t of [from, from + arc])
        for (let i = 0; i <= tiers; i++) {
          const a = r0 + i * dr, b = i === tiers ? R + 0.03 : a + dr, y = i === tiers ? H : (i + 1) * dh;
          const at = (r, yy) => [r * Math.cos(t), yy, z + r * Math.sin(t)];
          s.face([at(a, 0), at(b, 0), at(b, y), at(a, y)], PAL.stone, { out: [0, 0, 1], hi: H });
        }
      for (const k of [0.22, 0.5, 0.78]) {
        const t = from + arc * k;
        for (let i = 0; i < tiers && !s.raising; i++)
          s.box(Math.cos(t) * (r0 + (i + 0.5) * dr), (i + 1) * dh, z + Math.sin(t) * (r0 + (i + 0.5) * dr), dr, 0.007, 0.055, c, { ry: -t, lo: -1 });
      }
      s.lathe(0, 0.012, z, [[r0, 0], [0, 0.002]], 16, "#e8c98c");
      s.volume();
      s.box(0, -0.05, 0.31, 0.62, 0.12, 0.2, PAL.plank, { bevel: 0.012 });
      s.panel(0, 0, 0.41, 0.5, 0.05, PAL.dark);
      for (const x of [-0.27, 0, 0.27]) column(s, x, 0.07, 0.39, 0.17, 0.016);
      for (const x of [-0.27, 0.27]) column(s, x, 0.07, 0.24, 0.23, 0.016);
      if (!s.raising) awning(s, 0, 0.24, 0.32, 0.64, 0.2, 0.06, c, 10);
      person(s, -0.08, 0.36, 0, "#7b4bb0", 1.4, 0.07);
      person(s, 0.1, 0.35, 0.4, PAL.red, 1.4, 0.07);
      s.flag(-R * 0.72, H * 0.9, z - R * 0.72, 0.2, c);
      s.flag(R * 0.72, H * 0.9, z - R * 0.72, 0.2, c);
      if (L > 2) {
        for (let i = 0; i < 9; i++) {
          const t = from + arc * ((i + 0.5) / 9);
          column(s, Math.cos(t) * (R + 0.012), H, z + Math.sin(t) * (R + 0.012), 0.12, 0.02);
        }
        if (!s.raising) s.lathe(0, H + 0.12, z, [[R + 0.05, 0], [R + 0.05, 0.035], [R - 0.03, 0.055, PAL.terracotta], [R - 0.03, 0], [R + 0.05, 0]], seg, PAL.ivory, { from, arc });
      }
      if (L > 1) for (const x of [-0.52, 0.52]) bush(s, x, 0.3, 0.045);
    },
  },

  library: {
    cut: 0.2,
    build(s, L, c) {
      s.yard(0.6, 0.55, PAL.paving);
      const w = 0.56 + L * 0.04;
      s.box(0, -0.06, -0.06, w + 0.16, 0.09, 0.62, PAL.stone, { bevel: 0.01 });
      s.box(0, 0.03, -0.07, w + 0.08, 0.03, 0.55, PAL.ivory, { bevel: 0.01 });
      const y = 0.06, h = 0.2;
      s.volume();
      s.box(0, y, -0.12, w, h, 0.36, PAL.stone, { lo: -0.06, hi: 0.26 });
      windows(s, 0, y + 0.05, 0.06, w * 0.8, 4, 0.04);
      s.panel(0, y, 0.064, 0.1, 0.15, PAL.timber);
      s.volume();
      for (let i = 0; i < 6; i++) column(s, (i / 5 - 0.5) * (w - 0.04), y, 0.16, h, 0.021);
      if (!s.raising) {
        s.box(0, y + h, -0.02, w + 0.05, 0.04, 0.42, PAL.ivory, { bevel: 0.008, lo: -0.1 });
        s.box(0, y + h + 0.024, 0.19, w + 0.052, 0.012, 0.005, c);
      }
      s.roof(0, y + h + 0.04, -0.02, 0.42, 0.13, w + 0.02, PAL.terracotta, { ry: Math.PI / 2, over: 0.02, bands: 3, wall: PAL.ivory, trim: PAL.ivory });
      const r = 0.135 + L * 0.015;
      if (!s.raising) {
        s.lathe(0, 0.3, -0.12, [[r, 0], [r, 0.14], [r * 1.12, 0.15], [r * 1.12, 0.175], [r, 0.175]], 12, PAL.ivory);
        for (let i = 0; i < 12; i += 1) s.at(0, 0.33, -0.12, (i / 12) * TAU + 0.26, () => s.panel(0, 0, r * 0.97, 0.03, 0.08, PAL.glass));
        s.lathe(0, 0.475, -0.12, [[r, 0], [r * 0.93, r * 0.45], [r * 0.68, r * 0.8], [r * 0.34, r * 1.0], [0, r * 1.06]], 12, PAL.patina, { soft: true });
        s.lathe(0, 0.47 + r, -0.12, [[0.03, 0], [0.026, 0.05], [0.036, 0.055], [0, 0.11]], 6, PAL.brass);
      }
      book(s, 0, 0.42, L > 1 ? 1.25 : 1.05, c);
      for (const x of [-1, 1]) s.banner(x * (w / 2 - 0.05), y + h - 0.01, 0.185, 0.045, 0.12, c);
      if (L > 1)
        for (const x of [-1, 1]) {
          s.volume();
          s.box(x * (w / 2 + 0.07), -0.05, -0.16, 0.16, 0.24, 0.3, PAL.stone, { top: false });
          s.roof(x * (w / 2 + 0.07), 0.19, -0.16, 0.16, 0.1, 0.3, PAL.terracotta, { hip: 0.07, bands: 3 });
        }
      if (L > 2 && !s.raising)
        for (const x of [-1, 1]) {
          s.box(x * 0.3, 0, 0.32, 0.07, 0.09, 0.07, PAL.stone, { bevel: 0.01 });
          statue(s, x * 0.3, 0.09, 0.32, 0.13, PAL.brass);
        }
      for (const x of [-0.45, 0.45]) tree(s, x, 0.28, 0.9);
    },
  },

  observatory: {
    cut: 0.24,
    build(s, L, c) {
      s.yard(0.52, 0.5, PAL.paving);
      s.lathe(0, 0, 0, [[0.4, -0.08], [0.4, 0.03], [0.38, 0.045], [0.34, 0.045], [0.34, 0.08], [0.2, 0.08]], 12, PAL.stone);
      const r = 0.24 + L * 0.012, h = 0.26 + L * 0.03;
      s.volume();
      s.lathe(0, 0.07, 0, [[r * 1.02, 0], [r * 0.94, h], [r * 1.12, h + 0.02], [r * 1.12, h + 0.055], [r, h + 0.055]], 14, PAL.stone);
      for (let i = 0; i < 9; i++) s.at(0, 0.18, 0, (i / 9) * TAU + 0.35, () => {
        s.panel(0, 0, r * 0.97, 0.05, 0.12, PAL.ivory);
        s.panel(0, 0.008, r * 0.97 + 0.003, 0.03, 0.095, PAL.glass);
      });
      s.panel(0, 0.08, r, 0.09, 0.13, PAL.timber);
      s.box(0, 0, 0.36, 0.17, 0.05, 0.12, PAL.ivory, { bevel: 0.01 });
      if (!s.raising) {
        const y = 0.125 + h, d = r * 1.03;
        s.lathe(0, y - 0.03, 0, [[d * 1.1, 0], [d * 1.1, 0.028]], 14, c);
        s.lathe(0, y, 0, [[d, 0], [d * 0.97, d * 0.28], [d * 0.82, d * 0.6], [d * 0.56, d * 0.84], [d * 0.25, d * 0.97], [0, d]], 14, "#47699a", { soft: true });
        // Turned side on, so the telescope breaks the outline of the dome.
        s.at(0, y, 0, -0.95, () => {
          const rib = (k, w, col, wide) => {
            for (let i = 0; i < 6; i++) {
              const a = 0.05 + i * 0.24, b = a + 0.24, R = d * k;
              const p = (t, x) => [x, R * Math.sin(t), R * Math.cos(t)];
              s.face([p(a, wide - w), p(a, wide + w), p(b, wide + w), p(b, wide - w)], col, { out: [0, Math.sin(a + 0.12), Math.cos(a + 0.12)], lit: 1.1 });
            }
          };
          rib(1.02, 0.062, PAL.dark, 0);
          rib(1.05, 0.016, PAL.brass, -0.07);
          rib(1.05, 0.016, PAL.brass, 0.07);
          const u = [0, Math.sin(0.62), Math.cos(0.62)], at = (t) => [0, 0.03 + u[1] * t, u[2] * t];
          s.beam(at(0.1), at(0.38), 0.085, PAL.brass);
          s.beam(at(0.35), at(0.39), 0.115, PAL.timber, { cap: true });
          s.beam(at(0.39), at(0.56), 0.092, PAL.brass, { cap: true, end: 0.115 });
          s.beam(at(0.555), at(0.563), 0.08, "#9fd4e8", { cap: true });
        });
        s.blob(0, y + d * 1.02, 0, 0.022, PAL.brass);
      }
      if (L > 1) {
        s.volume();
        s.box(-0.36, -0.05, 0.06, 0.24, 0.22, 0.24, PAL.cream, { top: false });
        s.roof(-0.36, 0.17, 0.06, 0.24, 0.13, 0.24, PAL.terracotta, { over: 0.03, bands: 3 });
        windows(s, -0.36, 0.05, 0.18, 0.2, 2);
        if (!s.raising) armillary(s, 0.38, 0.3, 0.085);
      }
      if (L > 2) {
        s.volume();
        s.lathe(0.36, 0, -0.18, [[0.12, -0.05], [0.11, 0.3], [0.13, 0.32], [0.13, 0.345], [0.115, 0.345]], 10, PAL.stone);
        if (!s.raising) s.lathe(0.36, 0.345, -0.18, [[0.115, 0], [0.1, 0.06], [0.055, 0.105], [0, 0.12]], 10, PAL.brass, { soft: true });
      }
      s.flag(-0.3, 0, -0.26, 0.5, c);
      tree(s, 0.4, 0.12, 0.8);
      bush(s, -0.22, 0.4);
    },
  },

  watchtower: {
    cut: 0.36,
    build(s, L, c) {
      s.yard(0.42 + L * 0.05, 0.4 + L * 0.05, PAL.earth);
      const H = 0.46 + L * 0.07, w = 0.22 + L * 0.012;
      s.box(0, -0.08, 0, w + 0.13, 0.17, w + 0.13, PAL.rock, { bevel: 0.025, taper: 0.9 });
      s.volume();
      s.box(0, 0.05, 0, w + 0.04, H, w + 0.04, PAL.stone, { taper: 0.78, hi: H });
      for (const [y, x] of [[0.2, -0.02], [0.36, 0.03], [0.5, -0.03]]) s.panel(x, y, w * 0.5 - y * 0.045 + 0.016, 0.026, 0.07, PAL.dark);
      s.panel(0, 0.09, w / 2 + 0.017, 0.08, 0.12, PAL.timber);
      if (!s.raising) {
        const y = 0.05 + H, p = w + 0.1;
        for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) s.beam([a * w * 0.36, y - 0.09, b * w * 0.36], [a * p * 0.46, y + 0.01, b * p * 0.46], 0.026, PAL.timber);
        s.box(0, y, 0, p, 0.03, p, PAL.timber, { bottom: true, bevel: 0.005 });
        for (const sx of [-1, 1]) {
          s.box(sx * (p / 2 - 0.012), y + 0.03, 0, 0.024, 0.055, p, PAL.plank);
          s.box(0, y + 0.03, sx * (p / 2 - 0.012), p, 0.055, 0.024, PAL.plank);
          for (const t of [-1, 0, 1]) {
            s.box(sx * (p / 2 - 0.012), y + 0.085, t * p * 0.38, 0.026, 0.035, 0.06, PAL.plank);
            s.box(t * p * 0.38, y + 0.085, sx * (p / 2 - 0.012), 0.06, 0.035, 0.026, PAL.plank);
          }
        }
        s.lathe(0, y + 0.03, 0, [[0.03, 0], [0.025, 0.07], [0.085, 0.13], [0.095, 0.155], [0.07, 0.155], [0, 0.13, "#ff8b2b"]], 8, PAL.brass);
        s.fire(0, y + 0.18, 0, 0.075);
        s.puff(0, y + 0.36, 0, { count: 4, size: 0.04, rise: 0.3, rate: 0.2, color: "#8f8579", alpha: 0.32 });
        s.banner(0, 0.05 + H * 0.93, w * 0.41, 0.09, 0.2, c);
        s.flag(p * 0.45, y + 0.06, -p * 0.45, 0.26, c, { w: 0.15, t: 0.09 });
      }
      const wall = (x0, z0, x1, z1, h = 0.12) => {
        s.volume();
        const l = Math.hypot(x1 - x0, z1 - z0), ry = -Math.atan2(z1 - z0, x1 - x0);
        s.at((x0 + x1) / 2, 0, (z0 + z1) / 2, ry, () => {
          s.box(0, -0.07, 0, l, h + 0.07, 0.05, PAL.stone, { lo: 0 });
          const n = Math.round(l / 0.085);
          for (let i = 0; i < n; i++) s.box(l * ((i + 0.5) / n - 0.5), h, 0, l / n * 0.55, 0.035, 0.05, PAL.stone, { lo: -0.08 });
        });
      };
      if (L > 1) {
        wall(-0.42, 0.28, -0.12, 0.38);
        wall(-0.42, 0.28, -0.42, -0.12);
        turret(s, -0.42, 0.28, 0.06, 0.2);
      }
      if (L > 2) {
        wall(0.12, 0.38, 0.42, 0.28);
        wall(0.42, 0.28, 0.42, -0.12);
        turret(s, 0.42, 0.28, 0.06, 0.2);
        s.volume();
        s.box(0.27, -0.05, -0.1, 0.2, 0.19, 0.2, PAL.cream, { top: false });
        s.roof(0.27, 0.14, -0.1, 0.2, 0.13, 0.2, PAL.slate, { bands: 3, over: 0.03 });
      }
      for (let i = 0; i < 4; i++) s.beam([0.26 + i * 0.022, 0, 0.17], [0.22 + i * 0.022, 0.17, 0.1], 0.012, PAL.timber);
      barrel(s, -0.24, 0.12, 0.034);
      tree(s, -0.27, -0.25, 1);
    },
  },

  aqueduct: {
    cut: 0.26,
    build(s, L, c) {
      s.yard(0.66, 0.34, PAL.earth, { z: 0.02, n: 16 });
      const h = 0.27, two = L > 1, top = two ? 0.52 : 0.33, z = -0.1, d = 0.12;
      s.at(0, 0, z, 0, () => {
        s.volume();
        for (let i = 0; i < 3; i++) arch(s, -0.44 + i * 0.29, -0.06, 0.29, h + 0.06, d, 0.1);
        s.box(-0.15, h, 0, 0.92, 0.025, d + 0.03, PAL.ivory, { bevel: 0.006, bottom: true, lo: -0.1 });
        if (two && !s.raising) {
          for (let i = 0; i < 5; i++) arch(s, -0.5 + i * 0.174, h + 0.025, 0.174, 0.2, d * 0.75, 0.062);
          s.box(-0.15, h + 0.225, 0, 0.9, 0.022, d + 0.01, PAL.ivory, { bevel: 0.006, bottom: true, lo: -0.1 });
        }
        if (!s.raising) {
          const y = top - 0.035;
          for (const k of [-1, 1]) s.box(-0.13, y, k * 0.045, 0.92, 0.055, 0.022, PAL.stone, { lo: -0.1 });
          s.box(-0.13, y + 0.004, 0, 0.92, 0.036, 0.07, PAL.water);
          s.banner(-0.295, h + 0.015, d / 2 + 0.013, 0.06, 0.15, c);
          s.banner(0, h + 0.015, d / 2 + 0.013, 0.06, 0.15, c);
        }
      });
      // The water falls from the end of the channel into the cistern.
      const cx = 0.42, cz = 0.02, r = 0.2;
      s.volume();
      s.lathe(cx, 0, cz, [[r + 0.02, -0.08], [r + 0.02, 0.1], [r + 0.035, 0.115], [r + 0.035, 0.145], [r - 0.02, 0.145], [r - 0.02, 0.05]], 14, PAL.stone);
      if (!s.raising) {
        s.lathe(cx, 0.11, cz, [[r - 0.02, 0], [r * 0.5, 0.004], [0, 0.003]], 14, PAL.water);
        const x = 0.335, fall = [[x, top, z - 0.03], [x, top, z + 0.03], [x + 0.055, top - 0.05, z + 0.035], [x + 0.055, top - 0.05, z - 0.035]];
        s.face(fall, PAL.foam, { out: [1, 1, 0] });
        for (const [o, n] of [[[1, 0, 0], 0.055], [[0, 0, 1], 0]]) {
          if (n) s.face([[x + n, top - 0.05, z - 0.035], [x + n, top - 0.05, z + 0.035], [x + 0.085, 0.11, z + 0.05], [x + 0.085, 0.11, z - 0.05]], "#8fd6dc", { out: o, lo: 0, hi: top });
          else s.face([[x, top, z + 0.032], [x + 0.055, top - 0.05, z + 0.035], [x + 0.085, 0.11, z + 0.05], [x + 0.03, 0.11, z + 0.045]], "#bfe9ea", { out: o, lo: 0, hi: top });
        }
        s.puff(x + 0.08, 0.13, z + 0.03, { count: 5, size: 0.04, rise: 0.1, rate: 0.7, grow: 1.6, color: "#ffffff", alpha: 0.5, spread: 0.03 });
        s.flag(cx + 0.12, 0.12, cz - 0.16, 0.32, c);
      }
      if (L > 2) {
        s.volume();
        turret(s, -0.57, z, 0.08, 0.56, { roof: PAL.terracotta, trim: c, cone: 2.3 });
        s.lathe(0.02, 0, 0.27, [[0.13, -0.05], [0.13, 0.05], [0.105, 0.05], [0.105, 0.03]], 10, PAL.ivory);
        s.lathe(0.02, 0.035, 0.27, [[0.105, 0], [0, 0.002]], 10, PAL.water);
        s.lathe(0.02, 0.03, 0.27, [[0.02, 0], [0.014, 0.09], [0.05, 0.11], [0, 0.112, PAL.foam]], 6, PAL.ivory);
      }
      for (const [x, k] of [[-0.42, 1], [0.12, 0.8]]) tree(s, x, 0.16 - (k < 1) * 0.02 - L * 0.01, k);
      bush(s, -0.2, 0.14, 0.035);
    },
  },

  granary: {
    cut: 0.22,
    build(s, L, c) {
      s.yard(0.54 + L * 0.03, 0.48, PAL.earth);
      const silos = [[-0.2, -0.1, 0.165, 0.34], [0.19, -0.14, 0.18, 0.44], [0.03, 0.17, 0.12, 0.22], [-0.44, 0.1, 0.11, 0.24]].slice(0, L > 1 ? 4 : 3);
      silos.forEach(([x, z, r, h], i) => {
        s.volume();
        s.lathe(x, 0, z, [[r * 0.96, -0.08], [r * 0.96, 0.05, PAL.rock], [r * 1.05, 0.055], [r * 1.02, 0.08], [r * 1.05, 0.055 + h * 0.5], [r, 0.055 + h]], 12, i % 2 ? PAL.cream : PAL.ochre);
        if (s.raising) return;
        for (const k of [0.3, 0.74]) s.lathe(x, 0.055 + h * k, z, [[r * 1.07, 0], [r * 1.07, 0.02]], 12, PAL.timber);
        const y = 0.055 + h;
        s.lathe(x, y, z, [[r * 1.3, -0.035], [r * 1.28, -0.015], [r * 0.86, r * 0.45], [r * 0.4, r * 0.95], [r * 0.12, r * 1.25], [0, r * 1.36]], 12, PAL.thatch);
        s.lathe(x, y + r * 1.2, z, [[r * 0.15, 0], [r * 0.17, 0.025], [0, 0.06]], 6, i === 1 ? PAL.brass : PAL.timber);
        s.at(x, 0, z, i === 0 ? -0.2 : 0.1, () => {
          s.panel(0, 0.06, r * 1.04, 0.075, 0.11, PAL.timber);
          s.panel(0, 0.05 + h * 0.62, r * 1.045, 0.045, 0.045, PAL.dark);
        });
      });
      if (!s.raising) s.beam([0.19, 0.03, 0.12], [0.19, 0.33, 0.035], 0.02, PAL.timber);
      s.flag(0.19, 0.055 + 0.44 + 0.18 * 1.3, -0.14, 0.2, c);
      for (const [x, z, y] of [[0.24, 0.26, 0], [0.31, 0.24, 0], [0.275, 0.3, 0], [0.27, 0.25, 0.055], [-0.18, 0.24, 0], [-0.13, 0.27, 0]]) sack(s, x, z, 0.04, y);
      s.lathe(0.38, 0, 0.12, [[0.075, 0], [0.05, 0.05], [0, 0.085]], 7, PAL.crop);
      if (L > 2) {
        s.volume();
        s.box(0.44, -0.05, -0.14, 0.22, 0.23, 0.34, PAL.cream, { top: false });
        s.roof(0.44, 0.18, -0.14, 0.34, 0.16, 0.22, PAL.terracotta, { ry: Math.PI / 2, bands: 3, over: 0.03, trim: c });
        s.panel(0.44, 0, 0.03, 0.1, 0.13, PAL.timber);
      }
      crate(s, -0.28, 0.3, 0.06);
      tree(s, -0.42, -0.24, 1);
    },
  },

  market: {
    cut: 0.13,
    build(s, L, c) {
      s.yard(0.58, 0.52, PAL.paving);
      const teal = "#2f8f97", stalls = [[-0.3, 0.17, 0.35, c], [0.3, 0.2, -0.3, "#e0a526"], [-0.33, -0.17, 0.9, teal], [0.32, -0.16, -0.75, PAL.red], [0, 0.36, 0, teal]];
      const goods = ["#d9622f", "#e8bd3a", "#7da23c", "#a33c4c", "#f1e2c0"];
      stalls.slice(0, L > 1 ? 5 : 4).forEach(([x, z, ry, color]) => s.at(x, 0, z, ry, () => {
        const w = 0.27, d = 0.18;
        s.volume();
        for (const [a, b] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) s.beam([(a * w) / 2, 0, (b * d) / 2], [(a * w) / 2, b > 0 ? 0.15 : 0.21, (b * d) / 2], 0.014, PAL.timber);
        s.box(0, 0, 0.03, w * 0.92, 0.065, 0.09, PAL.plank, { bevel: 0.008 });
        if (s.raising) return;
        for (let i = 0; i < 4; i++) s.blob((i - 1.5) * 0.058, 0.075, 0.035, 0.026, s.pick(goods), { sy: 0.8 });
        awning(s, 0, 0.16, 0.02, w + 0.04, d + 0.07, 0.07, color, 6);
      }));
      if (L < 3) {
        s.lathe(0, 0, -0.02, [[0.13, -0.05], [0.13, 0.05], [0.105, 0.05], [0.105, 0.03]], 10, PAL.stone);
        s.lathe(0, 0.036, -0.02, [[0.105, 0], [0, 0.003]], 10, PAL.water);
        s.lathe(0, 0.03, -0.02, [[0.03, 0], [0.02, 0.13], [0.05, 0.15], [0.02, 0.16], [0, 0.22, PAL.brass]], 6, PAL.ivory);
      } else {
        s.volume();
        for (const x of [-0.13, 0, 0.13]) for (const z of [-0.16, 0.1]) column(s, x, 0, z, 0.2, 0.02);
        if (!s.raising) s.box(0, 0.2, -0.03, 0.34, 0.03, 0.34, PAL.ivory, { bottom: true, bevel: 0.006, lo: -0.1 });
        s.roof(0, 0.23, -0.03, 0.34, 0.15, 0.34, PAL.terracotta, { hip: 0.12, bands: 3, over: 0.03, trim: c });
        if (!s.raising) {
          s.box(0, 0.33, -0.03, 0.08, 0.13, 0.08, PAL.cream, { top: false });
          s.panel(0, 0.385, 0.01, 0.05, 0.05, PAL.brass);
          s.roof(0, 0.46, -0.03, 0.08, 0.12, 0.08, PAL.slate, { hip: 0.04, over: 0.02 });
        }
      }
      for (let i = 0; i < 3 + L; i++) crate(s, s.rnd(-0.2, 0.2), s.rnd(0.18, 0.3), s.rnd(0.03, 0.05));
      barrel(s, 0.14, 0.1);
      barrel(s, 0.47, 0.02);
      person(s, 0.08, 0.24, 2.6, "#7b4bb0", 1.35);
      person(s, -0.1, 0.18, 0.6, PAL.red, 1.35);
      person(s, 0.17, 0.02, -0.8, teal, 1.35);
      s.flag(-0.48, 0, 0.02, 0.4, c);
      s.flag(0.48, 0, 0.06, 0.4, c);
      tree(s, 0.02, -0.38, 1.1);
    },
  },

  farm: {
    cut: 0.16,
    build(s, L, c) {
      s.yard(0.66, 0.58, "#a39a50", { n: 16 });
      const field = (x, z, w, d, ry, crop, rows) => s.at(x, 0, z, ry, () => {
        s.box(0, -0.04, 0, w, 0.058, d, "#8a6238", { bevel: 0.006, lo: -0.06, hi: 0 });
        for (let i = 0; i < rows; i++) {
          const px = w * ((i + 0.5) / rows - 0.5);
          s.box(px, 0.016, 0, (w / rows) * 0.62, s.raising ? 0.014 : crop[1], d * 0.92, s.raising ? "#6f4c2b" : crop[0], { taper: 0.72, lo: -0.02 });
        }
      });
      const wheat = [PAL.crop, 0.06], green = ["#76a33c", 0.035], beet = ["#4f8a45", 0.045];
      field(0.29, 0.25, 0.44, 0.36, 0.08, wheat, 6);
      field(-0.24, 0.3, 0.42, 0.28, -0.1, green, 6);
      if (L > 1) field(0.42, -0.14, 0.26, 0.34, 0.05, beet, 4);
      s.volume();
      s.at(0.08, 0, -0.17, -0.25, () => {
        const w = 0.24, d = 0.32, h = 0.15;
        s.box(0, -0.05, 0, w, h + 0.05, d, PAL.red, { top: false, lo: -0.02 });
        s.roof(0, h, 0, d, 0.17, w, PAL.slate, { ry: Math.PI / 2, over: 0.03, bands: 3, wall: PAL.red, trim: PAL.ivory });
        s.panel(0, 0, d / 2, 0.12, 0.12, PAL.ivory);
        s.panel(0, 0, d / 2 + 0.002, 0.095, 0.105, "#7d2c22");
        s.panel(0, 0.17, d / 2 + 0.03, 0.05, 0.05, PAL.ivory);
      });
      s.volume();
      const k = 1 + (L > 2) * 0.12;
      s.at(-0.33, 0, -0.16, 0.18, () => {
        s.lathe(0, 0, 0, [[0.125, -0.06], [0.12, 0.05], [0.082, 0.36], [0.1, 0.375], [0.1, 0.395], [0.08, 0.395]], 8, PAL.cream);
        s.panel(0, 0.02, 0.115, 0.06, 0.1, PAL.timber);
        s.panel(0, 0.23, 0.09, 0.035, 0.05, PAL.glass);
        if (!s.raising) s.lathe(0, 0.395, 0, [[0.105, 0], [0.085, 0.06], [0, 0.14]], 8, PAL.terracotta);
        s.beam([0, 0.4, 0], [0, 0.4, 0.13], 0.025, PAL.timber);
        s.part("spin", 0, 0.4, 0.14, (p) => sails(p, 0.29), { speed: 0.7 });
      }, { s: k });
      for (let i = 0; i < 2 + L; i++) s.lathe(-0.1 + i * 0.09, 0, 0.09 - (i % 2) * 0.03, [[0.036, 0], [0.04, 0.03], [0, 0.08]], 6, PAL.crop);
      if (L > 2) {
        s.volume();
        s.lathe(0.27, 0, -0.33, [[0.075, -0.05], [0.075, 0.3]], 10, PAL.ochre);
        if (!s.raising) s.lathe(0.27, 0.3, -0.33, [[0.09, -0.01], [0.07, 0.05], [0, 0.09]], 10, PAL.slate);
      }
      for (let i = 0; i < 6; i++) {
        const a = [-0.5 + i * 0.085, 0.47 - Math.abs(i - 2.5) * 0.012];
        s.box(a[0], 0, a[1], 0.014, 0.06, 0.014, PAL.plank);
      }
      if (!s.raising) s.beam([-0.5, 0.042, 0.445], [-0.075, 0.042, 0.445], 0.012, PAL.plank);
      s.flag(0.08, 0.28, -0.17, 0.2, c);
      tree(s, -0.12, -0.42, 1.2);
      tree(s, -0.55, 0.06, 0.9);
    },
  },

  monument: {
    cut: 0.44,
    build(s, L, c) {
      s.yard(0.5, 0.48, PAL.paving);
      const b = 0.5 + L * 0.05;
      s.box(0, -0.08, 0, b, 0.12, b, PAL.stone, { bevel: 0.012 });
      s.box(0, 0.04, 0, b * 0.76, 0.045, b * 0.76, PAL.ivory, { bevel: 0.012 });
      s.box(0, 0.085, 0, b * 0.54, 0.045, b * 0.54, PAL.stone, { bevel: 0.012 });
      s.volume();
      if (L < 3) {
        const H = 0.4 + L * 0.1, w = 0.15 + L * 0.01;
        s.box(0, 0.13, 0, w * 1.5, 0.12, w * 1.5, PAL.ivory, { bevel: 0.016 });
        s.banner(0, 0.235, w * 0.75, 0.1, 0.075, c);
        s.box(0, 0.25, 0, w, H, w, PAL.stone, { taper: 0.62, top: s.raising });
        if (!s.raising) {
          s.lathe(0, 0.25 + H, 0, [[w * 0.62 * 0.72, 0], [0, w * 0.95]], 4, PAL.brass, { ry: Math.PI / 4, smooth: false, lo: -0.1 });
          for (const k of [0.3, 0.72]) s.box(0, 0.25 + H * k, 0, w * (1 - 0.38 * k) + 0.012, 0.02, w * (1 - 0.38 * k) + 0.012, PAL.brass);
          for (let i = 0; i < 3; i++) s.panel(0, 0.25 + H * (0.38 + i * 0.1), w * 0.41 - i * 0.004 + 0.002, w * 0.36, 0.018, PAL.rock);
        }
      } else {
        s.lathe(0, 0.13, 0, [[0.16, 0], [0.15, 0.1], [0.175, 0.115], [0.175, 0.14], [0, 0.14]], 10, PAL.ivory);
        s.banner(0, 0.235, 0.155, 0.1, 0.075, c);
        if (s.raising) for (const x of [-0.05, 0.05]) s.box(x, 0.13, 0, 0.07, 0.4, 0.08, PAL.patina);
        else colossus(s, 0, 0.27, 0);
      }
      const corners = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
      for (const [x, z] of corners.slice(0, L > 1 ? 4 : 2)) {
        s.lathe(x * b * 0.43, 0.04, z * b * 0.43, [[0.03, 0], [0.018, 0.02], [0.018, 0.09], [0.04, 0.12], [0.03, 0.125], [0, 0.115, "#ff8b2b"]], 6, PAL.brass);
        s.fire(x * b * 0.43, 0.17, z * b * 0.43, 0.028);
      }
      for (let i = 0; i < 3 && !s.raising; i++) s.box(0, 0.012, b / 2 + 0.07 - i * 0.03, 0.2, 0.012 + i * 0.012, 0.03, PAL.ivory);
      for (const [x, z] of [[-0.44, 0.02], [0.44, -0.02], [-0.4, -0.2], [0.4, -0.22]]) tree(s, x, z, 0.75);
      s.flag(-0.38, 0, 0.26, 0.36, c);
      s.flag(0.34, 0, 0.28, 0.36, c);
    },
  },
};

function waterWheel(p, r, d) {
  const n = 10, at = (i, k) => [Math.cos((i / n) * TAU) * r * k, Math.sin((i / n) * TAU) * r * k];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = at(i, 1), [bx, by] = at(i + 1, 1), [cx, cy] = at(i, 0.8), [dx, dy] = at(i + 1, 0.8);
    for (const z of [-d / 2, d / 2]) {
      const s = Math.sign(z);
      p.face([[ax, ay, z], [bx, by, z], [dx, dy, z], [cx, cy, z]], PAL.timber, { out: [0, 0, s] });
      p.face([[ax, ay, z], [bx, by, z], [bx, by, z - s * 0.02], [ax, ay, z - s * 0.02]], PAL.plank, { out: [ax + bx, ay + by, 0] });
    }
    const [ox, oy] = at(i, 1.1), [ix, iy] = at(i, 0.72);
    p.cloth([[ix, iy, -d / 2], [ox, oy, -d / 2], [ox, oy, d / 2], [ix, iy, d / 2]], undefined, PAL.plank, i % 2 ? 1 : 1.15);
  }
  for (let i = 0; i < 4; i++) {
    const [x, y] = [Math.cos((i / 4) * Math.PI) * r * 0.82, Math.sin((i / 4) * Math.PI) * r * 0.82];
    p.beam([-x, -y, d / 2], [x, y, d / 2], 0.022, PAL.plank);
  }
  p.beam([0, 0, -d], [0, 0, d * 0.75], 0.05, PAL.log, { cap: true });
}

function sails(p, r) {
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + 0.4, u = [Math.cos(a), Math.sin(a)], v = [-u[1], u[0]];
    const at = (t, k, z) => [u[0] * t + v[0] * k, u[1] * t + v[1] * k, z];
    p.beam([0, 0, 0], at(r, 0, 0), 0.018, PAL.timber);
    p.cloth([at(r * 0.24, 0.004, 0.006), at(r, 0.004, 0.006), at(r, 0.085, 0.022), at(r * 0.24, 0.075, 0.022)], undefined, PAL.ivory, 1.1);
    for (const t of [0.24, 0.62, 1]) p.beam(at(r * t, 0, 0.01), at(r * t, 0.088, 0.027), 0.01, PAL.timber);
  }
  p.blob(0, 0, 0.012, 0.028, PAL.brass);
}

function awning(s, x, y, z, w, d, drop, c, stripes) {
  const back = z - d / 2, front = z + d / 2, mid = z + d * 0.1;
  for (let i = 0; i < stripes; i++) {
    const a = x + w * (i / stripes - 0.5), b = a + w / stripes, col = i % 2 ? PAL.ivory : c;
    const hy = y + drop, my = y + drop * 0.42;
    s.face([[a, hy, back], [b, hy, back], [b, my, mid], [a, my, mid]], col, { out: [0, 1, 0], lit: 1.12 });
    s.face([[a, my, mid], [b, my, mid], [b, y, front], [a, y, front]], col, { out: [0, 1, 0], lit: 1.04 });
    s.face([[a, y, front], [b, y, front], [b, y - 0.024, front], [(a + b) / 2, y - 0.04, front], [a, y - 0.024, front]], col, { out: [0, 0, 1], lit: 0.9 });
  }
  s.face([[x - w / 2, y + drop - 0.004, back], [x + w / 2, y + drop - 0.004, back], [x + w / 2, y - 0.004, front], [x - w / 2, y - 0.004, front]], PAL.ochre, { out: [0, -1, 0], lit: 0.6 });
  s.face([[x - w / 2, y + drop, back], [x + w / 2, y + drop, back], [x + w / 2, y, back], [x - w / 2, y, back]], c, { out: [0, 0, -1] });
}

/** Wall of width w with one round-headed opening of radius r. */
function arch(s, x, y, w, h, d, r) {
  const n = 5, spring = h - r - 0.045;
  const pt = (i) => [Math.cos(Math.PI * (1 - i / n)) * r, spring + Math.sin(Math.PI * (1 - i / n)) * r];
  s.at(x, y, 0, 0, () => {
    const o = { lo: -0.02, hi: h };
    for (const k of [1, -1]) {
      const z = (k * d) / 2, out = [0, 0, k];
      for (const e of [1, -1]) s.face([[e * r, 0, z], [(e * w) / 2, 0, z], [(e * w) / 2, h, z], [e * r, h, z]], PAL.stone, { out, ...o });
      for (let i = 0; i < n; i++) {
        const [ax, ay] = pt(i), [bx, by] = pt(i + 1);
        s.face([[ax, ay, z], [bx, by, z], [bx, h, z], [ax, h, z]], PAL.stone, { out, ...o });
        const g = 1.2;
        if (k > 0) s.face([[ax, ay, z + 0.004], [bx, by, z + 0.004], [bx * g, spring + (by - spring) * g, z + 0.004], [ax * g, spring + (ay - spring) * g, z + 0.004]], PAL.ivory, { out, lit: 1.12 });
      }
    }
    for (let i = 0; i < n; i++) {
      const [ax, ay] = pt(i), [bx, by] = pt(i + 1);
      s.face([[ax, ay, d / 2], [bx, by, d / 2], [bx, by, -d / 2], [ax, ay, -d / 2]], PAL.stone, { out: [-ax - bx, -1, 0], lit: 0.75 });
    }
    for (const e of [1, -1]) {
      s.face([[e * r, 0, d / 2], [e * r, 0, -d / 2], [e * r, spring, -d / 2], [e * r, spring, d / 2]], PAL.stone, { out: [-e, 0, 0], lit: 0.85, ...o });
      s.face([[(e * w) / 2, 0, d / 2], [(e * w) / 2, 0, -d / 2], [(e * w) / 2, h, -d / 2], [(e * w) / 2, h, d / 2]], PAL.stone, { out: [e, 0, 0], ...o });
    }
  });
}

/** An open book on a lectern, the library's sign. */
function book(s, x, z, k, c) {
  if (s.raising) return;
  s.box(x, -0.04, z, 0.14 * k, 0.1, 0.09 * k, PAL.stone, { bevel: 0.01 });
  s.at(x, 0.075, z, 0, () => {
    for (const e of [1, -1]) {
      const page = (w, y, d) => [[0, y, d], [e * w, y + 0.028, d], [e * w, y + 0.028, -d], [0, y, -d]];
      s.face(page(0.125, 0.004, 0.09), c, { out: [0, 1, 0] });
      s.face([[0, 0, 0.09], [e * 0.125, 0.03, 0.09], [e * 0.125, 0.005, 0.09], [0, -0.03, 0.09]], c, { out: [0, 0, 1] });
      s.face(page(0.112, 0.02, 0.078), PAL.ivory, { out: [0, 1, 0], lit: 1.25 });
      s.face([[0, 0.02, 0.078], [e * 0.112, 0.048, 0.078], [e * 0.112, 0.03, 0.078], [0, 0, 0.078]], PAL.cream, { out: [0, 0, 1] });
      for (let i = 0; i < 3; i++) {
        const t = -0.045 + i * 0.042;
        s.face([[e * 0.02, 0.028, t], [e * 0.095, 0.0465, t], [e * 0.095, 0.0465, t + 0.012], [e * 0.02, 0.028, t + 0.012]], PAL.timber, { out: [0, 1, 0] });
      }
    }
  }, { s: k, rx: 0.5 });
}

function statue(s, x, y, z, h, c) {
  s.lathe(x, y, z, [[h * 0.2, 0], [h * 0.13, h * 0.45], [h * 0.19, h * 0.74], [0, h * 0.84]], 6, c);
  s.blob(x, y + h * 0.9, z, h * 0.1, c);
  s.beam([x + h * 0.12, y + h * 0.7, z], [x + h * 0.28, y + h * 1.05, z + h * 0.08], h * 0.08, c);
}

function colossus(s, x, y, z) {
  const c = PAL.patina, dark = mix(c, PAL.dark, 0.25);
  s.at(x, y, z, 0, () => {
    for (const e of [1, -1]) {
      s.beam([e * 0.06, 0, e * 0.02], [e * 0.042, 0.24, 0], 0.046, c, { end: 0.07 });
      s.box(e * 0.062, 0, e * 0.02 + 0.015, 0.055, 0.025, 0.095, dark);
    }
    s.lathe(0, 0.17, 0, [[0.108, 0], [0.062, 0.12], [0.088, 0.235], [0.05, 0.27], [0.026, 0.28], [0.026, 0.33]], 8, c);
    s.lathe(0, 0.28, 0, [[0.074, 0], [0.074, 0.022]], 8, PAL.brass);
    s.blob(0, 0.515, 0.004, 0.05, mix(c, PAL.ivory, 0.15), { sy: 1.15 });
    s.blob(0, 0.508, 0.054, 0.012, c, { sy: 1.4 });
    for (const e of [1, -1]) s.panel(e * 0.02, 0.518, 0.044, 0.016, 0.009, PAL.dark);
    for (let i = 0; i < 7; i++) {
      const a = (i / 6) * Math.PI;
      s.beam([Math.cos(a) * 0.04, 0.54 + Math.sin(a) * 0.03, 0], [Math.cos(a) * 0.09, 0.55 + Math.sin(a) * 0.075, 0], 0.014, PAL.brass, { end: 0.003 });
    }
    s.beam([0.09, 0.4, 0], [0.15, 0.49, 0.02], 0.045, c);
    s.beam([0.15, 0.48, 0.02], [0.155, 0.62, 0.03], 0.038, c);
    s.lathe(0.155, 0.61, 0.03, [[0.014, 0], [0.018, 0.04], [0.045, 0.07], [0, 0.065, "#ff8b2b"]], 6, PAL.brass);
    s.fire(0.155, 0.7, 0.03, 0.04);
    s.beam([-0.09, 0.4, 0], [-0.14, 0.29, 0.03], 0.043, c);
    s.beam([-0.14, 0.3, 0.03], [-0.08, 0.27, 0.09], 0.036, c);
    s.lathe(-0.1, 0.27, 0.105, [[0, -0.075], [0.075, 0], [0, 0.075]], 8, PAL.brass, { ry: 0 });
    s.face([[-0.1, 0.42, -0.06], [0.1, 0.42, -0.06], [0.13, 0.04, -0.12], [-0.13, 0.04, -0.12]], dark, { out: [0, 0, -1], hi: 0.4 });
    s.face([[-0.1, 0.42, -0.055], [0.1, 0.42, -0.055], [0.13, 0.04, -0.115], [-0.13, 0.04, -0.115]], dark, { out: [0, 0, 1], hi: 0.4 });
  });
}

function armillary(s, x, z, r) {
  s.lathe(x, 0, z, [[0.05, -0.04], [0.045, 0.06], [0.02, 0.07], [0.015, 0.11]], 6, PAL.stone);
  s.at(x, 0.11 + r, z, 0.5, () => {
    for (const [rx, rz] of [[0, 0], [Math.PI / 2, 0], [0.4, 1.2]])
      s.at(0, 0, 0, 0, () => s.lathe(0, 0, 0, [[r, -0.008], [r, 0.008], [r * 0.86, 0.008], [r * 0.86, -0.008], [r, -0.008]], 10, PAL.brass), { rx, rz });
    s.blob(0, 0, 0, r * 0.32, "#47699a");
  });
}

const PLOTS = { theater: "round", observatory: "round", granary: "round", aqueduct: "long" };

/** Pegs, rope, chalk and the first pile of timber. */
function plot(s, kind, c) {
  const shape = PLOTS[kind], rx = shape === "long" ? 0.6 : 0.46, rz = shape === "long" ? 0.24 : 0.4;
  s.yard(rx + 0.1, rz + 0.12, PAL.earth, { wobble: 0.16 });
  const n = shape === "round" ? 8 : 4;
  const pegs = Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) / n) * TAU, k = shape === "round" ? 1 : Math.SQRT2;
    return [Math.cos(a) * rx * k, Math.sin(a) * rz * k];
  });
  pegs.forEach(([x, z], i) => {
    const [bx, bz] = pegs[(i + 1) % n];
    s.beam([x, -0.03, z], [x + s.rnd(-0.01, 0.01), 0.15, z], 0.028, PAL.timber, { cap: true });
    const mx = (x + bx) / 2, mz = (z + bz) / 2;
    s.beam([x, 0.12, z], [mx, 0.085, mz], 0.012, PAL.cream);
    s.beam([mx, 0.085, mz], [bx, 0.12, bz], 0.012, PAL.cream);
    const l = 0.74;
    s.beam([x * l, 0.014, z * l], [bx * l, 0.014, bz * l], 0.03, PAL.ivory);
  });
  s.flag(0, 0, -0.04, 0.46, c, { w: 0.2, t: 0.12, pole: 0.018 });
  s.lathe(0, 0, -0.04, [[0.06, 0], [0.03, 0.035], [0, 0.04]], 6, PAL.rock);
  for (let i = 0; i < 4; i++) s.beam([0.12, 0.03 + (i > 2) * 0.03, 0.08 + (i % 3) * 0.036], [0.36, 0.03 + (i > 2) * 0.03, 0.05 + (i % 3) * 0.036], 0.03, PAL.plank, { cap: true });
  for (const [x, z, y] of [[-0.24, 0.1, 0], [-0.17, 0.12, 0], [-0.2, 0.11, 0.05]]) s.box(x, y, z, 0.065, 0.05, 0.05, PAL.stone, { ry: s.rnd(-0.2, 0.2), bevel: 0.006 });
}

/** Scaffolding, stores and a crane around whatever the cut left standing. */
function site(s, cut, c) {
  let x0 = 0, x1 = 0, z0 = 0, z1 = 0;
  for (let i = 0; i < s.position.length; i += 3) {
    if (s.position[i + 1] < 0.1) continue;
    x0 = Math.min(x0, s.position[i]); x1 = Math.max(x1, s.position[i]);
    z0 = Math.min(z0, s.position[i + 2]); z1 = Math.max(z1, s.position[i + 2]);
  }
  s.limit = Infinity;
  const h = cut + 0.14, off = 0.045;
  x0 = Math.max(x0, -0.42) - off; x1 = Math.min(x1, 0.52); z0 = Math.max(z0, -0.42); z1 = Math.min(z1, 0.42) + off;
  const run = (ax, az, bx, bz, n) => {
    const at = (t) => [ax + (bx - ax) * t, az + (bz - az) * t];
    for (let i = 0; i <= n; i++) {
      const [x, z] = at(i / n);
      s.beam([x, 0, z], [x, h + s.rnd(-0.02, 0.05), z], 0.018, PAL.timber);
    }
    for (const y of [h * 0.48, h * 0.9]) {
      const [cx, cz] = at(0.5);
      s.box(cx, y, cz, Math.hypot(bx - ax, bz - az) + 0.05, 0.014, 0.055, PAL.plank, { ry: -Math.atan2(bz - az, bx - ax), bottom: true, lo: -0.05 });
    }
    s.beam([ax, 0.02, az], [...[at(1 / n)[0], h * 0.9, at(1 / n)[1]]], 0.012, PAL.plank);
  };
  run(x0, z0 + 0.06, x0, z1 - 0.04, 3);
  run(x0 + 0.05, z1, x0 + (x1 - x0) * 0.5, z1, 2);
  const mx = Math.min(x1 + 0.02, 0.44), mz = Math.max(z0 + 0.02, -0.3), top = Math.max(0.62, cut + 0.36);
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s.beam([mx + a * 0.055, 0, mz + b * 0.055], [mx + a * 0.018, top, mz + b * 0.018], 0.018, PAL.timber);
  for (const k of [0.3, 0.6]) s.box(mx, top * k, mz, 0.1 - k * 0.05, 0.014, 0.1 - k * 0.05, PAL.plank, { bottom: true });
  s.part("crane", mx, top, mz, (p) => {
    p.box(0, 0, 0, 0.06, 0.035, 0.06, PAL.brass, { bottom: true });
    p.beam([0.13, -0.02, 0], [-0.4, 0.14, 0], 0.032, PAL.plank, { cap: true, end: 0.022 });
    p.beam([0, 0.03, 0], [0, 0.16, 0], 0.018, PAL.timber);
    p.beam([0, 0.155, 0], [-0.38, 0.135, 0], 0.008, PAL.cream);
    p.beam([0, 0.155, 0], [0.12, -0.01, 0], 0.008, PAL.cream);
    p.box(0.13, -0.07, 0, 0.07, 0.075, 0.07, PAL.rock, { bottom: true, bevel: 0.008 });
    p.beam([-0.38, 0.13, 0], [-0.38, -0.1, 0], 0.008, PAL.cream);
    p.box(-0.38, -0.17, 0, 0.09, 0.07, 0.07, PAL.stone, { bottom: true, bevel: 0.008 });
    p.flag(0, 0.12, 0, 0.17, c, { w: 0.12, t: 0.07 });
  });
  for (const [x, z, y] of [[0.3, 0.38, 0], [0.38, 0.37, 0], [0.34, 0.38, 0.055]]) s.box(x, y, z, 0.075, 0.055, 0.055, PAL.stone, { bevel: 0.006, ry: s.rnd(-0.2, 0.2) });
}

/** Fallen beams and rubble around a scorched shell. */
function ruin(s) {
  s.limit = Infinity;
  for (let i = 0; i < 5; i++) {
    const a = s.rnd(0, TAU), r = s.rnd(0.12, 0.3), x = Math.cos(a) * r, z = Math.sin(a) * r;
    s.beam([x, 0.01, z], [x + s.rnd(-0.2, 0.2), s.rnd(0.12, 0.34), z + s.rnd(-0.15, 0.15)], 0.024, PAL.timber, { cap: true });
  }
  for (let i = 0; i < 9; i++) {
    const a = s.rnd(0, TAU), r = s.rnd(0.3, 0.48);
    s.box(Math.cos(a) * r, -0.01, Math.sin(a) * r, s.rnd(0.03, 0.08), s.rnd(0.025, 0.05), 0.05, PAL.stone, { ry: a * 3, bevel: 0.006 });
  }
  s.puff(-0.05, 0.12, 0, { count: 6, size: 0.05, rise: 0.5, rate: 0.13, color: "#4a4440", alpha: 0.42, spread: 0.1, force: true });
}

/** seed picks one of a few variants, so a town's ten workshops still share buffers. */
export function buildImprovement({ kind, status = "done", level = 1, color, seed = 0 }) {
  const variant = Math.floor(hash(seed, 3) * 4);
  return assemble(once(["improvement", kind, status, status === "planned" ? 0 : level, color, variant].join("|"), () => {
    const { cut, build } = KIND[kind];
    const half = status === "building" ? cut : status === "failed" ? cut * 0.75 : Infinity;
    const s = new Sculpt(variant * 91 + kind.length, { cut: half, burnt: status === "failed" });
    const turn = [0.1, -0.12, 0.2, -0.05][variant];
    s.at(0, 0, 0, turn, () => {
      if (status === "planned") plot(s, kind, color);
      else build(s, level, color);
    }, { sx: variant % 2 ? -1 : 1 });
    if (status === "building") site(s, cut, color);
    if (status === "failed") ruin(s);
    return s.recipe();
  }));
}
