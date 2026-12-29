// The pieces that move, each a painted miniature on a round base. Forward is +z.
import { PAL, Sculpt, assemble, barrel, crate, mix, once, sack } from "./kit.js";

const OX = "#8f5b3a", CAMEL = "#d1a35e", HOUND = "#7b5a3c";

const disc = (r, c) => once("disc|" + r + c, () => {
  const s = new Sculpt(3, { local: true });
  s.lathe(0, 0, 0, [[r, -0.03], [r, 0.014], [r * 0.95, 0.026]], 24, c);
  s.lathe(0, 0, 0, [[r * 0.95, 0.026], [r * 0.9, 0.026]], 24, PAL.brass);
  s.lathe(0, 0, 0, [[r * 0.9, 0.026], [r * 0.5, 0.027], [0, 0.028]], 24, "#9a9a58");
  return s.geometry();
});

const FLOOR = 0.028;

/** Two boots at one hip height, as separate left and right swinging legs. */
function legs(s, x, z, hip, gap, thick, c) {
  for (const e of [-1, 1])
    s.part("leg", x + e * gap, hip, z, (p) => {
      p.beam([0, 0, 0], [0, FLOOR - hip + 0.012, 0], thick, c);
      p.box(0, FLOOR - hip, thick * 0.25, thick * 1.15, thick * 0.75, thick * 1.6, PAL.log, { bevel: thick * 0.15 });
    }, { side: e });
}

/** Four hoofed or pawed legs trotting in diagonal pairs. */
function hooves(s, x, zs, hip, gap, thick, c) {
  zs.forEach((z, i) => {
    for (const e of [-1, 1])
      s.part("leg", x + e * gap, hip, z, (p) => {
        p.beam([0, 0.01, 0], [0, FLOOR - hip + thick * 0.4, 0], thick, c, { end: thick * 0.7 });
        p.box(0, FLOOR - hip, 0, thick * 0.95, thick * 0.5, thick, PAL.dark);
      }, { side: i ? -e : e });
  });
}

function head(s, x, y, z, r, { hair = PAL.log, beard } = {}) {
  s.blob(x, y, z, r, PAL.skin, { sy: 1.05 });
  s.blob(x, y + r * 0.22, z - r * 0.3, r * 0.98, hair);
  s.blob(x, y - r * 0.08, z + r * 0.98, r * 0.2, PAL.skin);
  for (const e of [-1, 1]) s.panel(x + e * r * 0.36, y + r * 0.08, z + r * 0.86, r * 0.18, r * 0.28, PAL.dark);
  if (beard) s.blob(x, y - r * 0.55, z + r * 0.5, r * 0.62, beard, { sy: 1.1 });
}

/** Robed walker with a stick, for wagons and caravans. */
function walker(s, x, z, h, robe, { hat, belt = PAL.log, apron } = {}) {
  s.lathe(x, FLOOR + h * 0.1, z, [[h * 0.2, 0], [h * 0.13, h * 0.42], [h * 0.16, h * 0.62], [h * 0.06, h * 0.72]], 8, robe);
  s.lathe(x, FLOOR + h * 0.48, z, [[h * 0.15, 0], [h * 0.15, h * 0.05]], 8, belt);
  if (apron) s.panel(x, FLOOR + h * 0.16, z + h * 0.165, h * 0.18, h * 0.32, apron);
  head(s, x, FLOOR + h * 0.86, z, h * 0.13);
  for (const e of [-1, 1]) {
    s.beam([x + e * h * 0.15, FLOOR + h * 0.68, z], [x + e * h * 0.21, FLOOR + h * 0.46, z + h * 0.1], h * 0.085, robe);
    s.blob(x + e * h * 0.21, FLOOR + h * 0.44, z + h * 0.11, h * 0.045, PAL.skin);
  }
  hat(x, FLOOR + h * 0.92, z, h * 0.13);
  for (const e of [-1, 1]) s.box(x + e * h * 0.08, FLOOR, z + h * (0.05 + e * 0.05), h * 0.1, h * 0.12, h * 0.17, PAL.dark);
}

const brim = (s, c, band) => (x, y, z, r) =>
  s.lathe(x, y, z, [[r * 1.75, -r * 0.05], [r * 1.7, r * 0.08], [r * 0.95, r * 0.2], [r * 0.95, r * 0.42, band || c], [r * 0.75, r * 0.95], [0, r * 1.0]], 9, c);
const turban = (s, c, gem) => (x, y, z, r) => {
  s.lathe(x, y, z, [[r * 0.95, -r * 0.1], [r * 1.3, r * 0.2], [r * 1.15, r * 0.6], [r * 0.5, r * 0.95], [0, r * 1.05]], 8, c, { soft: true });
  s.blob(x, y + r * 0.4, z + r * 1.2, r * 0.2, gem);
};

function wagon(s, c) {
  const z = -0.12, w = 0.17, l = 0.27, y = 0.105;
  s.box(0, y, z, w, 0.055, l, PAL.plank, { bottom: true, bevel: 0.006, taper: 1.1, lo: -0.02 });
  for (const k of [-0.3, 0, 0.3]) s.box(0, y + 0.004, z + l * k, w * 1.1 + 0.014, 0.046, 0.016, PAL.timber);
  // Hooped canvas, flared at both ends.
  const n = 7, hoops = [-0.56, -0.19, 0.19, 0.56], r = 0.105;
  const at = (i, t) => {
    const a = Math.PI * (i / n), flare = 1 + 0.55 * t * t, side = Math.cos(a);
    return [side * r * (1 + 0.1 * Math.sin(a)) * (0.96 + 0.04 * flare), y + 0.05 + Math.sin(a) * 0.15 * flare, z + l * t * (1 + 0.1 * Math.sin(a))];
  };
  for (let k = 0; k < hoops.length - 1; k++)
    for (let i = 0; i < n; i++) {
      const a = Math.PI * ((i + 0.5) / n), band = k === 1;
      s.face([at(i, hoops[k]), at(i + 1, hoops[k]), at(i + 1, hoops[k + 1]), at(i, hoops[k + 1])], band && (i === 0 || i === n - 1) ? c : PAL.ivory,
        { out: [Math.cos(a), Math.sin(a), 0], lo: y, hi: y + 0.2, lit: 1.05 + 0.1 * (k % 2) });
    }
  for (const t of [-0.56, 0.56]) {
    const rim = Array.from({ length: n + 1 }, (_, i) => at(i, t)), out = [0, 0, Math.sign(t)];
    s.face(rim.map(([a, b, d]) => [a * 0.95, y + 0.05 + (b - y - 0.05) * 0.94, d - Math.sign(t) * 0.012]), PAL.dark, { out });
    for (let i = 0; i < n; i++) {
      const slim = ([a, b, d]) => [a * 0.86, y + 0.05 + (b - y - 0.05) * 0.88, d];
      s.face([rim[i], rim[i + 1], slim(rim[i + 1]), slim(rim[i])], c, { out, lit: 1.05 });
    }
  }
  s.beam([0, y + 0.02, z + l / 2], [0, y + 0.015, 0.3], 0.018, PAL.timber);
  for (const dz of [-0.09, 0.1])
    s.part("wheel", 0, FLOOR + 0.062, z + dz, (p) => {
      p.beam([-w * 0.66, 0, 0], [w * 0.66, 0, 0], 0.018, PAL.log);
      for (const e of [-1, 1]) wheel(p, e * w * 0.66, 0.062);
    });
  barrel(s, w * 0.72, z - 0.01, 0.021, y - 0.02);
  s.flag(-0.055, y + 0.05, z - l / 2 - 0.02, 0.37, c, { w: 0.17, t: 0.105, pole: 0.014 });
}

function wheel(p, x, r) {
  const n = 8, out = Math.sign(x);
  const at = (i, k, dx) => [x + dx, Math.sin((i / n) * 6.2832) * r * k, Math.cos((i / n) * 6.2832) * r * k];
  for (let i = 0; i < n; i++) {
    p.face([at(i, 1, 0.009), at(i + 1, 1, 0.009), at(i + 1, 1, -0.009), at(i, 1, -0.009)], PAL.dark, { out: [0, at(i + 0.5, 1, 0)[1], at(i + 0.5, 1, 0)[2]] });
    p.face([at(i, 1, out * 0.009), at(i + 1, 1, out * 0.009), at(i + 1, 0.74, out * 0.009), at(i, 0.74, out * 0.009)], PAL.timber, { out: [out, 0, 0], lit: 1.05 });
  }
  for (let i = 0; i < 2; i++) p.beam(at(i * 2, 0.82, 0), at(i * 2 + 4, 0.82, 0), 0.013, PAL.plank);
  p.blob(x + out * 0.008, 0, 0, 0.014, PAL.brass);
}

function ox(s, z, c) {
  const y = 0.135;
  s.at(0, y, z, 0, () => {
    s.blob(0, 0, 0, 0.066, OX, { sx: 0.95, sy: 0.92 });
    s.blob(0, 0.012, 0.055, 0.062, OX, { sx: 0.95 });
    s.blob(0, 0, -0.055, 0.058, OX);
    s.blob(0, 0.028, 0.128, 0.04, mix(OX, PAL.dark, 0.25), { sy: 0.95 });
    s.blob(0, 0.008, 0.162, 0.024, "#d9b48c");
    for (const e of [-1, 1]) {
      s.beam([e * 0.025, 0.055, 0.125], [e * 0.068, 0.068, 0.13], 0.017, PAL.ivory, { end: 0.013 });
      s.beam([e * 0.068, 0.066, 0.13], [e * 0.08, 0.105, 0.145], 0.013, PAL.ivory, { end: 0.004 });
      s.panel(e * 0.02, 0.034, 0.16, 0.007, 0.01, PAL.dark);
    }
    s.box(0, 0.05, 0.05, 0.12, 0.022, 0.026, PAL.timber, { bottom: true });
    s.box(0, 0.042, -0.02, 0.118, 0.014, 0.075, c, { bevel: 0.004 });
    s.beam([0, 0.02, -0.105], [0, -0.05, -0.12], 0.009, PAL.dark);
  });
  hooves(s, 0, [z + 0.052, z - 0.056], y - 0.02, 0.036, 0.032, OX);
}

function settler(s, c) {
  wagon(s, c);
  ox(s, 0.17, c);
  walker(s, -0.17, 0.1, 0.23, "#5b7f9e", { hat: brim(s, "#c99a52", c) });
  walker(s, 0.175, 0.1, 0.2, "#b8573f", { apron: PAL.ivory, hat: (x, y, z, r) => s.lathe(x, y - r * 0.3, z - r * 0.15, [[r * 1.12, -r * 0.2], [r * 1.18, r * 0.4], [r * 0.6, r * 1.05], [0, r * 1.15]], 8, PAL.cream, { soft: true }) });
  s.beam([-0.13, FLOOR, 0.14], [-0.125, 0.28, 0.13], 0.012, PAL.timber);
}

function trader(s, c) {
  const y = 0.2, z = -0.05;
  s.at(0, y, z, 0, () => {
    s.blob(0, 0, 0.045, 0.07, CAMEL, { sx: 0.88 });
    s.blob(0, 0, -0.055, 0.068, CAMEL, { sx: 0.88 });
    s.blob(0, 0.07, -0.005, 0.05, CAMEL, { sy: 1.15, sx: 0.8 });
    s.beam([0, 0.0, 0.1], [0, 0.02, 0.165], 0.055, CAMEL, { end: 0.045 });
    s.beam([0, 0.01, 0.155], [0, 0.15, 0.205], 0.045, CAMEL, { end: 0.036 });
    s.blob(0, 0.158, 0.215, 0.03, CAMEL);
    s.blob(0, 0.148, 0.247, 0.02, "#e2bd80");
    for (const e of [-1, 1]) {
      s.blob(e * 0.022, 0.185, 0.2, 0.01, CAMEL);
      s.panel(e * 0.014, 0.16, 0.243, 0.006, 0.009, PAL.dark);
    }
    s.beam([0, 0.03, -0.12], [0, -0.06, -0.135], 0.011, OX, { end: 0.018 });
    // Saddle cloth and load.
    for (const e of [-1, 1]) {
      s.face([[e * 0.01, 0.126, -0.06], [e * 0.01, 0.126, 0.055], [e * 0.076, 0.02, 0.065], [e * 0.076, 0.02, -0.07]], c, { out: [e, 1, 0], lit: 1.15 });
      s.face([[e * 0.076, 0.02, -0.07], [e * 0.076, 0.02, 0.065], [e * 0.078, -0.012, 0.065], [e * 0.078, -0.012, -0.07]], PAL.brass, { out: [e, 0, 0] });
      s.box(e * 0.1, -0.015, -0.032, 0.055, 0.085, 0.07, PAL.plank, { bottom: true, bevel: 0.007 });
      s.box(e * 0.1, 0.02, -0.032, 0.059, 0.013, 0.074, PAL.dark);
      sack(s, e * 0.098, 0.045, 0.036, -0.02);
    }
    s.beam([-0.075, 0.137, -0.03], [0.075, 0.137, -0.03], 0.045, PAL.red, { cap: true });
    s.beam([-0.065, 0.137, 0.018], [0.065, 0.137, 0.018], 0.04, "#2f8f97", { cap: true });
    s.beam([-0.05, 0.172, -0.008], [0.05, 0.172, -0.008], 0.036, PAL.brass, { cap: true });
  });
  hooves(s, 0, [z + 0.062, z - 0.07], y - 0.03, 0.04, 0.034, CAMEL);
  s.flag(-0.045, y + 0.1, z - 0.085, 0.24, c, { w: 0.13, t: 0.08 });
  walker(s, -0.15, 0.17, 0.25, "#e8dcc0", { belt: c, hat: turban(s, c, PAL.brass) });
  s.beam([-0.1, FLOOR + 0.115, 0.2], [0, y + 0.145, z + 0.24], 0.007, PAL.log);
}

function scout(s, c) {
  // A ranger mid-stride with a hound ranging ahead.
  const x = -0.055, z = -0.03;
  legs(s, x, z, FLOOR + 0.135, 0.033, 0.042, "#5a4a34");
  s.at(x, FLOOR, z, 0, () => {
    s.lathe(0, 0.115, 0, [[0.066, 0], [0.05, 0.05], [0.064, 0.125], [0.025, 0.155]], 8, "#5f7340");
    s.lathe(0, 0.155, 0, [[0.055, 0], [0.057, 0.016]], 8, PAL.log);
    // Cloak in the town's colour, billowing behind.
    const rim = 7, col = (i, r, y, back) => {
      const a = Math.PI * (i / (rim - 1));
      return [Math.cos(a) * r, y, -Math.sin(a) * r - back];
    };
    const rows = [[0.05, 0.272, -0.005], [0.082, 0.2, 0.008], [0.1, 0.11, 0.024], [0.115, 0.045, 0.05]];
    for (let k = 0; k < rows.length - 1; k++)
      for (let i = 0; i < rim - 1; i++) {
        const [r0, y0, b0] = rows[k], [r1, y1, b1] = rows[k + 1], sw = (kk, ii) => [0, 0, 0.0045 * kk, ii * 0.9];
        s.cloth([col(i, r0, y0, b0), col(i + 1, r0, y0, b0), col(i + 1, r1, y1, b1), col(i, r1, y1, b1)], [sw(k, i), sw(k, i + 1), sw(k + 1, i + 1), sw(k + 1, i)], c, 0.92 + 0.22 * (i % 2));
      }
    s.lathe(0, 0.262, -0.004, [[0.068, 0], [0.05, 0.026], [0.03, 0.034]], 8, c);
    s.blob(0.018, 0.268, 0.05, 0.012, PAL.brass);
    head(s, 0, 0.328, 0.008, 0.044, { hair: c });
    s.lathe(0, 0.33, -0.012, [[0.05, -0.04], [0.054, 0.01], [0.04, 0.045], [0, 0.066]], 8, c, { soft: true });
    // Bow and quiver on the back.
    s.beam([0.05, 0.12, -0.095], [-0.035, 0.3, -0.085], 0.036, PAL.log, { cap: true });
    for (const e of [-0.008, 0.004, 0.016]) s.beam([-0.035 + e, 0.3, -0.085], [-0.055 + e, 0.35, -0.085], 0.01, PAL.ivory);
    s.beam([-0.063, 0.245, 0], [-0.088, 0.175, 0.03], 0.034, "#5f7340");
    s.blob(-0.09, 0.168, 0.034, 0.018, PAL.skin);
  });
  s.part("staff", x + 0.066, FLOOR + 0.245, z, (p) => {
    p.beam([0, 0, 0], [0.03, -0.055, 0.075], 0.034, "#5f7340");
    p.blob(0.033, -0.058, 0.084, 0.019, PAL.skin);
    p.beam([0.036, -0.24, 0.09], [0.034, 0.17, 0.088], 0.016, PAL.timber);
    p.blob(0.034, 0.175, 0.088, 0.017, PAL.brass);
  });
  const hx = 0.115, hz = 0.07, y = 0.108;
  s.at(hx, y, hz, 0, () => {
    s.blob(0, 0, 0.03, 0.036, HOUND, { sx: 0.85 });
    s.blob(0, 0.002, -0.028, 0.03, HOUND, { sx: 0.85 });
    s.blob(0, 0.052, 0.074, 0.028, HOUND);
    s.beam([0, 0.044, 0.088], [0, 0.038, 0.124], 0.024, "#c9a47a", { end: 0.016, cap: true });
    s.blob(0, 0.044, 0.125, 0.007, PAL.dark);
    for (const e of [-1, 1]) s.beam([e * 0.017, 0.07, 0.068], [e * 0.022, 0.1, 0.06], 0.016, PAL.log, { end: 0.004 });
    s.lathe(0, 0.018, 0.058, [[0.03, 0], [0.028, 0.014]], 7, c);
    s.beam([0, 0.012, -0.052], [0, 0.066, -0.09], 0.014, HOUND, { end: 0.006 });
  });
  hooves(s, hx, [hz + 0.036, hz - 0.032], y - 0.008, 0.019, 0.018, HOUND);
}

const FELT = "#8c3f3a";
/** Headgear and tool for each trade. Hats sit at the crown, tools lie along the hand's +z. */
const TRADES = {
  workshop: {
    hat: (s, c) => (x, y, z, r) => s.lathe(x, y, z, [[r * 1.12, -r * 0.05], [r * 1.12, r * 0.3], [r * 0.7, r * 0.66], [0, r * 0.7]], 8, c),
    tool: (p) => { shaft(p, 0.15); p.box(0, -0.028, 0.15, 0.036, 0.075, 0.042, "#7d8792", { bottom: true, bevel: 0.006 }); },
  },
  theater: {
    hat: (s) => (x, y, z, r) => { s.lathe(x + r * 0.2, y + r * 0.05, z, [[r * 0.95, -r * 0.1], [r * 1.5, r * 0.22], [r * 1.1, r * 0.52], [0, r * 0.62]], 9, FELT, { soft: true }); },
    tool: (p, c) => { shaft(p, 0.15); p.beam([0, 0, 0.14], [0, 0, 0.17], 0.03, PAL.brass); p.beam([0, 0, 0.17], [0, 0, 0.215], 0.034, c, { end: 0.012, cap: true }); },
  },
  library: {
    hat: (s) => (x, y, z, r) => { s.lathe(x, y, z, [[r * 1.05, -r * 0.1], [r * 0.95, r * 0.4]], 8, "#38415c"); s.box(x, y + r * 0.4, z, r * 2.3, r * 0.16, r * 2.3, "#38415c", { ry: 0.5, bottom: true }); s.blob(x + r, y + r * 0.35, z + r * 0.7, r * 0.2, PAL.brass); },
    tool: (p) => { p.beam([-0.055, 0, 0.03], [0.055, 0, 0.03], 0.034, PAL.ivory, { cap: true }); p.box(0, -0.016, 0.03, 0.085, 0.004, 0.13, PAL.ivory, { bottom: true, topColor: PAL.cream }); for (const z of [0.05, 0.068]) p.box(0, -0.012, z, 0.06, 0.002, 0.007, PAL.timber); },
  },
  observatory: {
    hat: (s) => (x, y, z, r) => { s.lathe(x, y, z, [[r * 1.65, -r * 0.05], [r * 1.0, r * 0.14], [r * 0.5, r * 1.25], [0, r * 2.2]], 8, "#3f659c"); s.blob(x, y + r * 0.7, z + r * 0.8, r * 0.22, PAL.brass); },
    tool: (p) => { p.beam([0, 0, -0.02], [0, 0, 0.08], 0.03, PAL.brass, { cap: true }); p.beam([0, 0, 0.08], [0, 0, 0.16], 0.042, PAL.log, { cap: true }); p.beam([0, 0, 0.155], [0, 0, 0.175], 0.05, PAL.brass, { cap: true }); },
  },
  watchtower: {
    hat: (s, c) => (x, y, z, r) => { s.lathe(x, y - r * 0.15, z, [[r * 1.15, -r * 0.3], [r * 1.2, r * 0.3], [r * 0.8, r * 0.85], [0, r * 1.1]], 9, "#aab4bd", { soft: true }); s.box(x, y + r * 0.5, z - r * 0.1, r * 0.22, r * 0.85, r * 1.7, c, { taper: 0.7 }); },
    tool: (p) => { p.beam([0, 0, -0.13], [0, 0, 0.21], 0.015, PAL.timber); p.beam([0, 0, 0.2], [0, 0, 0.285], 0.034, "#c3ccd3", { end: 0.002 }); },
  },
  aqueduct: {
    hat: (s) => (x, y, z, r) => s.lathe(x, y, z, [[r * 1.5, -r * 0.08], [r * 1.45, r * 0.06], [r * 1.1, r * 0.12], [r * 0.95, r * 0.6], [0, r * 0.95]], 9, "#e8b32e", { soft: true }),
    tool: (p) => { shaft(p, 0.17); p.beam([0, 0, 0.16], [0, 0.085, 0.135], 0.024, "#7d8792", { end: 0.006 }); p.beam([0, 0, 0.16], [0, -0.085, 0.135], 0.024, "#7d8792", { end: 0.006 }); },
  },
  granary: {
    hat: (s, c) => (x, y, z, r) => { s.lathe(x, y, z, [[r * 1.1, -r * 0.2], [r * 1.08, r * 0.3], [r * 0.7, r * 0.7], [0, r * 0.8]], 8, PAL.cream, { soft: true }); s.lathe(x, y, z, [[r * 1.14, -r * 0.18], [r * 1.14, r * 0.06]], 8, c); },
    tool: (p) => { shaft(p, 0.15); p.box(0, -0.008, 0.185, 0.07, 0.014, 0.08, "#7d8792", { bottom: true }); p.blob(0, 0.014, 0.185, 0.028, PAL.crop, { sy: 0.7 }); },
  },
  market: {
    hat: (s, c) => turban(s, c, PAL.brass),
    tool: (p) => { p.beam([0, 0, -0.01], [0, 0, 0.09], 0.013, PAL.brass); p.beam([-0.075, 0, 0.09], [0.075, 0, 0.09], 0.012, PAL.brass); for (const e of [-1, 1]) { p.beam([e * 0.07, 0, 0.09], [e * 0.07, 0, 0.045], 0.005, PAL.dark); p.box(e * 0.07, -0.024, 0.04, 0.05, 0.048, 0.012, PAL.brass, { bottom: true }); } },
  },
  farm: {
    hat: (s, c) => brim(s, PAL.crop, c),
    tool: (p) => { p.beam([0, 0, -0.1], [0, 0, 0.16], 0.015, PAL.timber); p.beam([-0.034, 0, 0.16], [0.034, 0, 0.16], 0.012, "#7d8792"); for (const e of [-1, 0, 1]) p.beam([e * 0.03, 0, 0.16], [e * 0.03, 0.006, 0.225], 0.011, "#7d8792", { end: 0.004 }); },
  },
  monument: {
    hat: (s, c) => (x, y, z, r) => { s.lathe(x, y - r * 0.05, z, [[r * 1.12, 0], [r * 1.16, r * 0.26]], 9, c); for (let i = 0; i < 6; i++) { const a = 0.3 + i * 0.5; s.blob(x + Math.cos(a) * r * 1.15, y + r * 0.2, z + Math.sin(a) * r * 1.1, r * 0.24, PAL.brass); } },
    tool: (p) => { shaft(p, 0.12); p.beam([0, -0.05, 0.13], [0, 0.05, 0.13], 0.066, PAL.plank, { cap: true }); },
  },
};
const shaft = (p, l) => p.beam([0, 0, -0.03], [0, 0, l], 0.017, PAL.timber);

function worker(s, c, kind) {
  const trade = TRADES[kind] || TRADES.workshop, sleeve = mix(c, PAL.ivory, 0.55), f = FLOOR;
  legs(s, 0, 0, f + 0.125, 0.042, 0.058, "#5d5648");
  s.lathe(0, f + 0.1, 0, [[0.075, 0], [0.088, 0.045], [0.092, 0.095], [0.074, 0.15], [0.03, 0.172]], 9, c, { soft: true });
  s.lathe(0, f + 0.138, 0, [[0.093, 0], [0.095, 0.02]], 9, PAL.log);
  s.box(0, f + 0.137, 0.09, 0.026, 0.022, 0.012, PAL.brass);
  s.panel(0, f + 0.07, 0.086, 0.09, 0.075, "#a9713f", { lit: 1.1 });
  s.panel(0, f + 0.165, 0.086, 0.07, 0.05, "#a9713f", { lit: 1.1 });
  head(s, 0, f + 0.318, 0.012, 0.055, { beard: kind === "theater" || kind === "market" ? undefined : "#6e4527" });
  trade.hat(s, c)(0, f + 0.358, 0.006, 0.055);
  const arm = (p) => {
    p.beam([0, 0.01, 0], [0, -0.075, 0], 0.046, sleeve, { cap: true });
    p.beam([0, -0.072, 0], [0, -0.112, 0], 0.036, PAL.skin);
    p.blob(0, -0.12, 0, 0.026, PAL.skin);
  };
  s.part("tool", 0.1, f + 0.235, 0.008, (p) => {
    arm(p);
    p.at(0, -0.12, 0, 0, () => trade.tool(p, c));
  });
  s.part("hand", -0.1, f + 0.235, 0.008, arm);
}

/** Small sailing ship. cargo decides rig and deck. */
function boat(s, c, cargo) {
  const big = cargo === "trader", L = big ? 0.3 : 0.27, B = big ? 0.105 : 0.085, deck = 0.085;
  const hull = "#9a6236", dark = "#6b4326";
  // Hull sections from stern to bow: [z, half beam, sheer height, keel height].
  const rows = [[-1, 0.62, 0.155, 0.02], [-0.72, 0.88, 0.125, -0.04], [-0.2, 1, 0.105, -0.05], [0.35, 0.86, 0.115, -0.04], [0.75, 0.46, 0.145, -0.01], [1, 0.04, 0.185, 0.06]];
  const rib = ([t, b, y, k]) => [[b * B, y], [b * B * 0.98, y - 0.028], [b * B * 0.82, y * 0.32], [0, k]].map(([x, yy]) => [x, yy, t * L]);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rib(rows[i]), b = rib(rows[i + 1]);
    for (const e of [-1, 1]) {
      const f = ([x, y, z]) => [x * e, y, z];
      for (let k = 0; k < 3; k++) s.face([f(a[k]), f(b[k]), f(b[k + 1]), f(a[k + 1])], k === 0 ? c : k === 1 ? hull : dark, { out: [e, -0.3, 0], lo: -0.03, hi: 0.13, lit: k ? 1 : 1.1 });
      s.face([f(a[0]), f(b[0]), [b[0][0] * e * 0.84, deck, b[0][2] * 0.98], [a[0][0] * e * 0.84, deck, a[0][2] * 0.98]], PAL.plank, { out: [-e, 0.6, 0], lit: 0.85 });
    }
    s.face([[-a[0][0] * 0.86, deck, a[0][2] * 0.98], [a[0][0] * 0.86, deck, a[0][2] * 0.98], [b[0][0] * 0.86, deck, b[0][2] * 0.98], [-b[0][0] * 0.86, deck, b[0][2] * 0.98]], "#d0a368", { out: [0, 1, 0] });
  }
  const stern = rib(rows[0]);
  s.face([...stern, ...stern.slice(0, 3).reverse().map(([x, y, z]) => [-x, y, z])], hull, { out: [0, 0, -1], lo: -0.03, hi: 0.15 });
  s.beam([0, 0.17, L * 0.93], [0, 0.245, L * 1.24], 0.018, PAL.timber);
  s.blob(0, 0.188, L * 1.02, 0.02, PAL.brass);
  const sail = (z, y, w, h, belly) => {
    s.beam([0, deck, z], [0, y + h + 0.05, z], 0.02, PAL.timber, { cap: true });
    s.beam([-w * 0.54, y + h, z + 0.012], [w * 0.54, y + h, z + 0.012], 0.015, PAL.timber);
    s.beam([-w * 0.5, y, z + 0.012], [w * 0.5, y, z + 0.012], 0.012, PAL.timber);
    const nx = 6, ny = 3, at = (i, j) => {
      const u = i / nx, v = j / ny;
      return [w * (u - 0.5) * (1 - 0.06 * v), y + h * v, z + 0.016 + belly * Math.sin(Math.PI * (0.12 + 0.76 * u)) * Math.sin(Math.PI * (0.1 + 0.8 * v))];
    };
    const sw = (i, j) => [0, 0, 0.004 * Math.sin((Math.PI * j) / ny), i * 0.5];
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++)
      s.cloth([at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], [sw(i, j), sw(i + 1, j), sw(i + 1, j + 1), sw(i, j + 1)], i === 2 || i === 3 ? c : PAL.ivory, 0.95 + 0.09 * j);
  };
  s.flag(0, big ? 0.42 : 0.4, big ? 0.05 : 0.02, 0.13, c, { w: 0.15, t: 0.06 });
  if (big) {
    sail(0.05, 0.17, 0.23, 0.22, 0.07);
    sail(-0.17, 0.18, 0.15, 0.13, 0.05);
    for (const [x, z, k] of [[-0.035, 0.15, 0.045], [0.03, 0.14, 0.05], [0.0, 0.19, 0.036], [-0.03, -0.06, 0.05]]) crate(s, x, z, k, PAL.plank, deck);
    barrel(s, 0.04, -0.06, 0.02, deck);
    sack(s, 0.035, -0.105, 0.025, deck);
  } else {
    sail(0.02, 0.17, 0.2, 0.2, 0.065);
    if (cargo === "settler") {
      // The wagon's canvas makes a cabin aft.
      s.box(0, deck, -0.15, 0.1, 0.045, 0.13, PAL.plank, { top: false });
      s.roof(0, deck + 0.045, -0.15, 0.13, 0.065, 0.1, PAL.ivory, { ry: Math.PI / 2, over: 0.012, bands: 3, wall: PAL.dark, trim: c });
      crate(s, 0.03, 0.12, 0.042, PAL.plank, deck);
      barrel(s, -0.03, 0.12, 0.018, deck);
    } else {
      s.lathe(0, deck, -0.16, [[0.035, 0], [0.024, 0.07], [0.03, 0.1], [0.012, 0.115]], 7, c);
      s.blob(0, deck + 0.135, -0.158, 0.021, PAL.skin);
      s.lathe(0, deck + 0.138, -0.163, [[0.025, -0.02], [0.025, 0.006], [0, 0.034]], 7, c);
      s.beam([0.02, deck + 0.075, -0.14], [0.02, deck + 0.13, -0.09], 0.014, c);
      s.beam([0.02, deck + 0.13, -0.11], [0.02, deck + 0.145, -0.02], 0.014, PAL.brass, { end: 0.02, cap: true });
      sack(s, 0, 0.13, 0.03, deck);
    }
  }
}

const LAND = { settler: [settler, 0.33], scout: [scout, 0.2], trader: [trader, 0.27], worker: [worker, 0.17] };

export function buildUnit({ type, color, kind, cargo = "settler" }) {
  if (type === "boat") {
    const object = assemble(once(["boat", color, cargo].join("|"), () => {
      const s = new Sculpt(11, { local: true });
      boat(s, color, cargo);
      return s.recipe();
    }));
    object.userData.model.afloat = true;
    return object;
  }
  const [make, radius] = LAND[type];
  return assemble(once(["unit", type, color, type === "worker" ? kind : ""].join("|"), () => {
    const s = new Sculpt(type.length * 5, { local: true });
    make(s, color, kind);
    return s.recipe();
  }), disc(radius, color));
}
