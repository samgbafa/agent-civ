// A city state: round, white and slate with gold, always of one size and smaller than a grown town. Its middle is a dome, a spire or steps. Fronts face +z.
import { Sculpt, assemble, column, once, person, tree, turret } from "./kit.js";

const TAU = Math.PI * 2;
const WHITE = "#f6f2ea", SLATE = "#565470", DEEP = "#33314a", GOLD = "#eac264", PAVING = "#ddd7cc";

function dome(s, x, y, z, r, k = 1) {
  s.at(x, y, z, 0, () => {
    s.lathe(0, 0, 0, [[r * 1.25, -0.05], [r * 1.25, 0.03], [r, 0.03], [r, 0.17], [r * 1.12, 0.175], [r * 1.12, 0.2], [r, 0.2]], 14, WHITE);
    for (let i = 0; i < 10; i++) s.at(0, 0.06, 0, (i / 10) * TAU, () => s.panel(0, 0, r * 0.98, r * 0.3, 0.075, DEEP));
    s.lathe(0, 0.185, 0, [[r * 1.14, 0], [r * 1.14, 0.016]], 14, GOLD, { lo: -1 });
    s.lathe(0, 0.2, 0, [[r * 1.02, 0], [r * 1.02, r * 0.3], [r * 0.9, r * 0.75], [r * 0.6, r * 1.12], [r * 0.25, r * 1.32], [0, r * 1.36]], 14, SLATE, { soft: true });
    s.lathe(0, 0.2 + r * 1.3, 0, [[r * 0.2, 0], [r * 0.16, r * 0.3], [r * 0.24, r * 0.36], [0, r * 0.9]], 8, GOLD);
  }, { s: k });
}

function spire(s) {
  s.lathe(0, 0.09, 0, [[0.2, 0], [0.2, 0.13], [0.13, 0.14], [0.075, 0.62], [0.11, 0.63], [0.11, 0.67], [0, 0.67]], 14, WHITE);
  s.lathe(0, 0.36, 0, [[0.121, 0], [0.114, 0.05]], 14, SLATE, { lo: -1 });
  s.lathe(0, 0.76, 0, [[0.085, 0], [0.08, 0.05], [0.045, 0.12], [0, 0.15]], 14, SLATE, { soft: true });
  s.lathe(0, 0.9, 0, [[0.016, 0], [0.024, 0.03], [0, 0.12]], 8, GOLD);
  for (let i = 0; i < 6; i++) s.at(0, 0.1, 0, (i / 6) * TAU, () => s.panel(0, 0, 0.198, 0.05, 0.09, DEEP));
}
function steps(s) {
  for (const [i, w] of [0.5, 0.38, 0.26].entries()) {
    s.box(0, 0.09 + i * 0.13, 0, w, 0.13, w, WHITE, { bevel: 0.01 });
    s.box(0, 0.2 + i * 0.13, 0, w + 0.012, 0.02, w + 0.012, SLATE);
  }
  for (let i = 0; i < 6; i++) s.box(0, 0.09, 0.3 - i * 0.032, 0.09, 0.04 + i * 0.066, 0.035, GOLD);
  s.box(0, 0.48, 0, 0.13, 0.1, 0.13, WHITE);
  s.panel(0, 0.48, 0.066, 0.045, 0.07, DEEP);
  s.lathe(0, 0.58, 0, [[0.12, 0], [0, 0.13]], 4, GOLD, { smooth: false, ry: TAU / 8 });
}
const MIDDLE = { dome: (s) => dome(s, 0, 0.09, 0, 0.19, 1.25), spire, steps };

export function buildCityState(shape) {
  return assemble(once("city-state|" + shape, () => {
    const s = new Sculpt(4711);
    s.at(0, 0, 0, 0, () => city(s, shape), { s: 0.86 });
    return s.recipe();
  }));
}
function city(s, shape) {
  const R = 0.7, sides = 16, h = 0.13;
  s.yard(0.82, 0.82, PAVING, { n: 24, wobble: 0.02 });
  s.lathe(0, 0, 0, [[0.36, 0], [0.36, 0.05], [0.32, 0.05], [0.32, 0.09], [0, 0.09]], 20, WHITE);
  MIDDLE[shape](s);
  for (let i = 0; i < 8; i++) {
    const a = (TAU * (i + 0.5)) / 8;
    column(s, Math.cos(a) * 0.31, 0.09, Math.sin(a) * 0.31, 0.13, 0.014, WHITE);
  }
  for (let i = 0; i < 6; i++) {
    const a = (TAU * i) / 6 + 0.52;
    if (Math.sin(a) < 0.95) dome(s, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, 0.07, 0.8);
    tree(s, Math.cos(a + 0.5) * 0.52, Math.sin(a + 0.5) * 0.52, 0.8);
  }
  for (let i = 0; i < sides; i++) {
    const a = Math.PI / 2 + (TAU * (i + 0.5)) / sides, b = a + TAU / sides, gate = i === sides - 1;
    const [ax, az, bx, bz] = [Math.cos(a) * R, Math.sin(a) * R, Math.cos(b) * R, Math.sin(b) * R], l = Math.hypot(bx - ax, bz - az);
    s.at((ax + bx) / 2, 0, (az + bz) / 2, -Math.atan2(bz - az, bx - ax), () => {
      s.box(0, -0.12, 0, l * 1.02, h + 0.12, 0.045, WHITE, { lo: 0.08 });
      s.box(0, h * 0.62, 0, l * 1.03, 0.022, 0.05, SLATE);
      for (let k = 0; k < 3; k++) s.box(l * ((k + 0.5) / 3 - 0.5), h, 0, l * 0.18, 0.028, 0.047, WHITE, { lo: -0.06 });
      if (gate) s.panel(0, 0, -0.027, 0.11, h * 0.85, GOLD, { nz: -1 });
    });
    if (i % 4 === 1) turret(s, ax, az, 0.055, h + 0.1, { roof: GOLD, trim: SLATE, wall: WHITE, cone: 1.3 });
  }
  person(s, 0.05, 0.42, 2, SLATE, 1.2);
  person(s, -0.06, 0.46, -1, "#8b5a7a", 1.2);
}
