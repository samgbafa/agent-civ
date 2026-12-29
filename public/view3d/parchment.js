// The unexplored world: a hand-drawn map sheet that tears back as land becomes known.
// Also keeps the map of what is explored and what is in sight.
import * as THREE from "../vendor/three.js";
import { BOTTOM, COLS, ROWS, TOP, WIDTH, center, hash, hexAt, nearX, parse, slot } from "../world.js";
import { EDGE, GLSL, SHEET, SPAN_Y, dataTexture, withFog } from "./shared.js";

const W = Math.round(WIDTH * 5), H = Math.round(SPAN_Y * 5); // five texels for each plane unit
const CELLS = 41; // sketches around the world
const SOFT = 6; // how many texels the edge of the known is blurred

/** Sixteen small ink sketches on one transparent sheet. */
function sketches() {
  const cell = 256, canvas = document.createElement("canvas");
  canvas.width = canvas.height = cell * 4;
  const ctx = canvas.getContext("2d");
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.strokeStyle = "#fff";
  let seed = 0;
  const shake = (n) => (hash(seed++, 31) - 0.5) * n;
  const line = (points, width = 4) => {
    ctx.lineWidth = width;
    ctx.beginPath();
    points.forEach(([x, y], i) => {
      const a = x + shake(4), b = y + shake(4);
      if (!i) return ctx.moveTo(a, b);
      const [px, py] = points[i - 1];
      ctx.quadraticCurveTo((px + x) / 2 + shake(7), (py + y) / 2 + shake(7), a, b);
    });
    ctx.stroke();
  };
  const peak = (x, y, w, h) => {
    line([[x - w, y], [x - w * 0.45, y - h * 0.55], [x, y - h], [x + w * 0.4, y - h * 0.5], [x + w, y]], 5);
    for (let i = 1; i < 6; i++) line([[x + w * 0.16 * i, y - h * (1 - 0.17 * i)], [x + w * (0.16 * i - 0.12), y - h * (0.62 - 0.13 * i)]], 2.5);
  };
  const wave = (x, y, w) => line([[x - w, y], [x - w * 0.5, y - 13], [x, y], [x + w * 0.5, y - 13], [x + w, y]], 4);
  const pine = (x, y, s) => {
    line([[x, y], [x, y - s]], 3);
    for (const t of [0.25, 0.5, 0.75]) line([[x - s * 0.36 * (1.1 - t), y - s * t + 8], [x, y - s * t - 8], [x + s * 0.36 * (1.1 - t), y - s * t + 8]], 3.5);
  };
  const dune = (x, y, w) => line([[x - w, y], [x - w * 0.2, y - w * 0.4], [x + w * 0.2, y - w * 0.3], [x + w, y]], 4);
  const compass = () => {
    ctx.lineWidth = 3;
    for (const r of [62, 70]) { ctx.beginPath(); ctx.arc(128, 128, r, 0, 7); ctx.stroke(); }
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, long = i % 2 ? 52 : 98;
      const tip = [128 + Math.cos(a) * long, 128 + Math.sin(a) * long];
      for (const s of [-0.35, 0.35]) line([[128, 128], [128 + Math.cos(a + s) * 22, 128 + Math.sin(a + s) * 22], tip], 3);
    }
  };
  const boat = () => {
    line([[70, 160], [96, 188], [160, 188], [190, 156], [70, 160]], 5);
    line([[128, 158], [128, 66]], 4);
    line([[128, 70], [182, 112], [128, 146]], 4);
    line([[120, 82], [88, 140], [120, 144]], 4);
    wave(80, 214, 34); wave(164, 218, 34);
  };
  const draw = [
    () => { peak(92, 176, 52, 92); peak(160, 186, 58, 118); },
    () => { wave(96, 104, 42); wave(150, 142, 42); wave(92, 182, 42); },
    () => { pine(80, 176, 74); pine(126, 196, 92); pine(176, 178, 70); },
    () => peak(128, 186, 66, 126),
    () => { dune(100, 140, 54); dune(162, 176, 54); },
    () => { wave(110, 116, 46); wave(160, 158, 46); },
    () => { peak(74, 170, 40, 70); peak(126, 184, 50, 104); peak(186, 174, 42, 76); },
    boat,
    () => { pine(100, 172, 80); pine(150, 190, 88); },
    () => { wave(128, 108, 48); wave(90, 148, 40); wave(162, 184, 44); },
    () => { peak(100, 180, 56, 84); pine(180, 188, 62); },
    () => { dune(128, 160, 70); line([[70, 190], [186, 192]], 2.5); },
    () => { peak(88, 164, 44, 86); peak(166, 172, 50, 92); wave(128, 214, 46); },
    compass,
    () => { pine(70, 160, 56); pine(112, 184, 74); pine(152, 164, 60); pine(190, 190, 66); },
    () => { wave(100, 128, 44); wave(164, 128, 30); wave(128, 170, 46); },
  ];
  draw.forEach((d, i) => {
    ctx.save();
    ctx.translate((i % 4) * cell, Math.floor(i / 4) * cell);
    d();
    ctx.restore();
  });
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.anisotropy = 4;
  return t;
}

function createSheet(uniforms) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    fog: true,
    uniforms: withFog(uniforms, { uInk: { value: sketches() } }),
    vertexShader: /* glsl */ `
      varying vec2 vP;
      #include <fog_pars_vertex>
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        vP = world.xz;
        vec4 mvPosition = viewMatrix * world;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      ${GLSL}
      uniform sampler2D uInk;
      varying vec2 vP;
      const float CELL = WIDTH / ${CELLS}.;
      float rnd(vec2 c) { return fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec2 p = vP;
        if (uMist > 0.) {
          float alpha = 1. - smoothstep(.4, .72, texture(uKnown, areaUv(p)).r);
          if (alpha <= 0.) discard;
          gl_FragColor = vec4(overlay(uPage, p, 0.), alpha);
          return;
        }
        float e = knownAt(p);
        float alpha = 1. - smoothstep(.485, .5 + min(uPixel * .4, .02), e);
        if (alpha <= 0.) discard;
        vec3 a = paint(p, 3.).rgb, b = paint(p, 30.).rgb;
        vec3 col = mix(vec3(.5, .35, .17), vec3(.66, .5, .28), a.g);
        col *= .9 + .13 * b.r + .06 * paint(p, 122.).b;
        // Old stains and fold lines.
        col *= 1. - .16 * smoothstep(.62, .78, paint(p + 40., 2.).g);
        vec2 fold = abs(fract(p / vec2(WIDTH / 10., 16.)) - .5);
        col *= 1. - .09 * (1. - smoothstep(0., .012, min(fold.x, fold.y)));

        vec3 ink = vec3(.19, .1, .05);
        if (p.y > ${(TOP - 1).toFixed(1)} && p.y < ${(BOTTOM + 1).toFixed(1)}) {
          vec2 l = abs(p - hexCenter(hexOf(p)));
          float edge = SQ3 * .5 - max(l.x, dot(l, vec2(.5, SQ3 * .5)));
          col = mix(col, ink, .2 * (1. - smoothstep(.006, .014 + uPixel, edge)) * smoothstep(.25, .6, b.g));
        }

        vec2 cellP = p / CELL + vec2(.5 * mod(floor(p.y / CELL), 2.), 0.);
        vec2 at = fract(cellP) - .5, cell = vec2(mod(floor(cellP.x), ${CELLS}.), floor(cellP.y));
        float pick = floor(rnd(cell) * 16.);
        if (pick == 13. && rnd(cell + 9.) > .3) pick = 0.;
        vec2 uv = (at - .3 * (vec2(rnd(cell + 5.), rnd(cell + 7.)) - .5)) * 1.65 + .5;
        if (rnd(cell + 3.) < .72 && min(uv.x, uv.y) > .01 && max(uv.x, uv.y) < .99) {
          vec2 frame = vec2(mod(pick, 4.), floor(pick / 4.));
          float grow = 1.65 / CELL / 4.;
          float mark = textureGrad(uInk, (frame + uv) / 4., dFdx(p) * grow, dFdy(p) * grow).a;
          col = mix(col, ink, mark * .72 * smoothstep(.05, .35, b.g));
        }
        // The torn edge: scorched brown with a pale lip.
        col = mix(col, vec3(.3, .16, .07), .75 * smoothstep(.3, .49, e));
        col = mix(col, vec3(.86, .7, .44), .8 * smoothstep(.462, .474, e));
        col = overlay(col, p, 0.);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  const size = 11 * WIDTH; // up to the horizon, wherever the camera is
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).translate(0, SHEET, (TOP + BOTTOM) / 2), material);
  mesh.renderOrder = 4;
  return mesh;
}

/** Softens a field of w by h in place, three times by two texels each way. What is within SOFT of its rim comes out wrong. */
function blur(field, w, h) {
  const tmp = new Float32Array(field.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < h; j++)
      for (let i = 2, at = j * w + 2; i < w - 2; i++, at++)
        tmp[at] = (field[at - 2] + field[at - 1] + field[at] + field[at + 1] + field[at + 2]) / 5;
    for (let at = 2 * w; at < (h - 2) * w; at++)
      field[at] = (tmp[at - 2 * w] + tmp[at - w] + tmp[at] + tmp[at + w] + tmp[at + 2 * w]) / 5;
  }
}

export function createParchment(uniforms) {
  const bytes = new Uint8Array(W * H * 4);
  const texture = (uniforms.uKnown.value = dataTexture(bytes, W, H, THREE.RGBAFormat));
  // Each byte in the texture approaches its goal. Only the changing box needs an update; its columns may cross the seam.
  const layers = [0, 1].map((channel) => ({ channel, on: new Uint8Array(COLS * ROWS), goal: new Uint8Array(W * H), box: null }));
  let first = true, towns = null;

  const tile = new Int16Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const h = hexAt(((i + 0.5) / W) * WIDTH, EDGE + ((j + 0.5) / H) * SPAN_Y);
      tile[j * W + i] = slot(h.q, h.r);
    }
  const wrap = (i) => ((i % W) + W) % W;

  function aim(layer, keys, instant = first) {
    const on = new Uint8Array(COLS * ROWS), was = layer.on;
    let box = layer.box, from = null;
    const reach = SOFT + 7; // a tile and its soft edge
    const mark = (q, r) => {
      const c = center(q, r), i = Math.round((nearX(c.x, (from ??= c.x)) / WIDTH) * W), j = Math.round(((c.y - EDGE) / SPAN_Y) * H);
      box ??= { i0: i, i1: i, j0: j, j1: j };
      const near = i + Math.round((box.i0 - i) / W) * W; // the box may lie on the other side of the seam
      box.i0 = Math.min(box.i0, near - reach);
      box.i1 = Math.max(box.i1, near + reach);
      box.j0 = Math.max(0, Math.min(box.j0, j - reach));
      box.j1 = Math.min(H - 1, Math.max(box.j1, j + reach));
    };
    const all = [...keys].map(parse);
    for (const [q, r] of all) on[slot(q, r)] = 1;
    for (const [q, r] of [...all, ...layer.all ?? []]) if (on[slot(q, r)] !== was[slot(q, r)]) mark(q, r);
    Object.assign(layer, { on, all, box });
    if (!box) return;
    if (box.i1 - box.i0 >= W) Object.assign(box, { i0: 0, i1: W - 1 });
    const w = box.i1 - box.i0 + 1 + 2 * SOFT, h = box.j1 - box.j0 + 1 + 2 * SOFT, part = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      const row = Math.min(H - 1, Math.max(0, box.j0 + j - SOFT)) * W;
      for (let i = 0; i < w; i++) {
        const t = tile[row + wrap(box.i0 + i - SOFT)];
        part[j * w + i] = t >= 0 ? on[t] : 0;
      }
    }
    blur(part, w, h);
    for (let j = box.j0; j <= box.j1; j++)
      for (let i = box.i0; i <= box.i1; i++) {
        const at = j * W + wrap(i);
        const value = Math.round(255 * part[(j - box.j0 + SOFT) * w + i - box.i0 + SOFT]);
        if (layer.goal) layer.goal[at] = value;
        if (instant) bytes[at * 4 + layer.channel] = value;
      }
  }

  return {
    mesh: createSheet(uniforms),
    /** Unknown land shows the sheet, so that is what a click there hits. */
    covers(x, y) {
      const i = Math.floor((x / WIDTH - Math.floor(x / WIDTH)) * W), j = Math.floor(((y - EDGE) / SPAN_Y) * H);
      return j < 0 || j >= H || bytes[(j * W + i) * 4] < 128;
    },
    setOwners(keys) {
      towns ??= { channel: 2, on: new Uint8Array(COLS * ROWS), box: null };
      aim(towns, keys, true);
      towns.box = null;
      texture.needsUpdate = true;
    },
    setFog(explored, inSight) {
      if (explored) aim(layers[0], explored);
      if (inSight) aim(layers[1], inSight);
      first = false;
    },
    update(dt) {
      const ease = 1 - Math.exp(-dt * 2.2);
      for (const layer of layers) {
        if (!layer.box) continue;
        const { goal, channel, box: { i0, i1, j0, j1 } } = layer;
        let moving = false;
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const at = j * W + wrap(i), pixel = at * 4 + channel, gap = goal[at] - bytes[pixel];
            if (Math.abs(gap) > 1) {
              bytes[pixel] += Math.sign(gap) * Math.max(1, Math.round(Math.abs(gap) * ease));
              moving = true;
            } else bytes[pixel] = goal[at];
          }
        if (!moving) layer.box = null;
        texture.needsUpdate = true;
      }
    },
  };
}
