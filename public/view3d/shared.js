// Uniforms, generated textures and GLSL that every surface of the landscape shares.
// The world is a cylinder, so every pattern here repeats exactly once per WIDTH.
import * as THREE from "../vendor/three.js";
import { COLS, HEIGHT, NORTH, ROWS, TOP, WEST, WIDTH, hash } from "../world.js";

/** Where the baked maps begin, and how far south they go. In x they cover one WIDTH and repeat. */
export const EDGE = TOP - 4;
export const SPAN_Y = HEIGHT + 8;
/** Height of the unexplored parchment. Hidden land is pressed below it. */
export const SHEET = 0.17;

export function dataTexture(data, w, h, format) {
  const t = new THREE.DataTexture(data, w, h, format);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** Tileable paint: r brush strokes, g soft clouds, b fine grain. */
function paintTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = "round";
  for (let i = 0; i < 2600; i++) {
    const x = hash(i, 1) * size, y = hash(i, 2) * size;
    const a = -0.5 + (hash(i, 3) - 0.5) * 1.5, len = 8 + hash(i, 4) * 30;
    ctx.strokeStyle = hash(i, 5) > 0.5 ? "rgba(255,255,255,.13)" : "rgba(0,0,0,.13)";
    ctx.lineWidth = 2 + hash(i, 6) * 8;
    ctx.beginPath();
    for (const ox of [-size, 0, size])
      for (const oy of [-size, 0, size]) {
        ctx.moveTo(x + ox, y + oy);
        ctx.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
      }
    ctx.stroke();
  }
  const strokes = ctx.getImageData(0, 0, size, size).data;
  const ease = (t) => t * t * (3 - 2 * t);
  const cloud = (x, y, cells) => {
    const fx = (x / size) * cells, fy = (y / size) * cells;
    const xi = Math.floor(fx), yi = Math.floor(fy), u = ease(fx - xi), v = ease(fy - yi);
    const at = (a, b) => hash(a % cells, b % cells, cells);
    return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
  };
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      let soft = 0, amp = 0.5;
      for (const cells of [4, 8, 16, 32, 64]) {
        soft += amp * cloud(x, y, cells);
        amp /= 2;
      }
      out[i] = strokes[i];
      out[i + 1] = 255 * Math.min(1, Math.max(0, (soft / 0.97 - 0.5) * 1.7 + 0.5));
      out[i + 2] = 255 * (0.6 * cloud(x, y, 128) + 0.4 * hash(x, y, 9));
      out[i + 3] = 255;
    }
  const t = dataTexture(out, size, size, THREE.RGBAFormat);
  t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  return t;
}

export function createUniforms() {
  const perTile = (format, bytes) => {
    const t = dataTexture(new Uint8Array(COLS * ROWS * bytes), COLS, ROWS, format);
    t.minFilter = t.magFilter = THREE.NearestFilter;
    return t;
  };
  return {
    uTime: { value: 0 },
    uPaint: { value: paintTexture() },
    uKnown: { value: null },                                // r explored, g in sight, b near a town
    uPage: { value: new THREE.Color() },
    uMist: { value: 0 },
    uNight: { value: 1 },
    uShore: { value: null },                                // r distance to shore, g open sea
    uOwner: { value: perTile(THREE.RGBAFormat, 4) },        // town colour, a = town number
    uTargets: { value: perTile(THREE.RedFormat, 1) },       // 1 reachable, 0.5 recommended site
    uHover: { value: new THREE.Vector3() },                 // column, row, strength
    uSelected: { value: new THREE.Vector3() },
    uBad: { value: new THREE.Vector3() },
    uUnit: { value: new THREE.Vector3() },                  // x, y, strength
    uPixel: { value: 0.02 },                                // plane units per screen pixel
    uCameraX: { value: 0 },
  };
}

export const GLSL = /* glsl */ `
uniform float uTime, uPixel, uCameraX, uMist, uNight;
uniform sampler2D uPaint, uKnown, uShore, uOwner, uTargets;
uniform vec3 uHover, uSelected, uBad, uUnit, uPage;
const float SQ3 = 1.7320508, WIDTH = ${WIDTH.toFixed(6)};
vec2 areaUv(vec2 p) { return vec2(p.x / WIDTH, (p.y - (${EDGE.toFixed(1)})) / ${SPAN_Y.toFixed(1)}); }
// A pattern repeats n times in 64 tiles, or so nearly that it joins at the seam. This is how often for each plane unit.
float laps(float n) { return round(n * ${(COLS / 64).toFixed(6)}) / WIDTH; }
vec4 paint(vec2 p, float n) { return texture(uPaint, p * laps(n)); }
float nearX(float x) { return x + round((uCameraX - x) / WIDTH) * WIDTH; }

// Above 0.5 is the explored world. The noise tears the edge.
float knownAt(vec2 p) {
  return texture(uKnown, areaUv(p)).r + (paint(p, 5.).g * .6 + paint(p, 23.).g * .4 - .5) * .34;
}
float riseAt(vec2 p) { return smoothstep(.52, .74, knownAt(p)); }

// The veil is part of each surface's colour, in the same colour space as the sky.
vec3 mistColor(vec3 col, vec2 p) {
  if (uMist <= 0.) return col;
  float shelter = smoothstep(.04, .68, texture(uKnown, areaUv(p)).b);
  return mix(col * uNight, uPage, uMist * (1. - .82 * shelter));
}

float cloudLight(vec2 p) {
  float c = texture(uPaint, p * laps(1.) + uTime * vec2(.0011, .0005)).g;
  return mix(1., .76, smoothstep(.52, .74, c));
}
// Land out of sight is remembered: a sepia wash, between the parchment and the living colours.
// Water (1) keeps a breath of blue, or seas would read as mud.
vec3 remember(vec3 col, vec2 p, float water) {
  float seen = smoothstep(.3, .72, texture(uKnown, areaUv(p)).g + (paint(p, 9.).g - .5) * .3);
  // The square root lifts dark woods most, so they fade like thin ink instead of turning black.
  float tone = sqrt(clamp(dot(col, vec3(.3, .59, .11)), 0., 1.));
  vec3 wash = mix(vec3(.13, .085, .045), vec3(.66, .5, .3), smoothstep(.08, .95, tone));
  wash = mix(wash, mix(vec3(.13, .19, .2), vec3(.5, .55, .46), smoothstep(.25, .8, tone)), water);
  return mix(mix(wash, col, .2), col, seen);
}

vec2 hexOf(vec2 p) {
  float r = p.y * 2. / 3.;
  vec3 c = vec3(p.x / SQ3 - r * .5, r, 0.);
  c.z = -c.x - c.y;
  vec3 n = floor(c + .5), d = abs(n - c);
  if (d.x > d.y && d.x > d.z) n.x = -n.y - n.z;
  else if (d.y > d.z) n.y = -n.x - n.z;
  return n.xy;
}
vec2 hexCenter(vec2 h) { return vec2(SQ3 * (h.x + h.y * .5), 1.5 * h.y); }
// Column and row from the north-west corner, as in the maps with one texel for each tile.
vec2 tileOf(vec2 h) { return vec2(mod(h.x + floor(h.y * .5) - (${WEST}.), ${COLS}.), h.y - (${NORTH}.)); }
vec4 look(sampler2D map, vec2 t) {
  return t.y < 0. || t.y >= ${ROWS}. ? vec4(0.) : texelFetch(map, ivec2(t), 0);
}
const vec2 DIRS[6] = vec2[6](vec2(1,0), vec2(0,1), vec2(-1,1), vec2(-1,0), vec2(0,-1), vec2(1,-1));

// Grid, town borders and selection, painted onto whatever surface lies at p.
vec3 overlay(vec3 col, vec2 p, float grid) {
  vec2 h = hexOf(p), tile = tileOf(h);
  vec4 own = look(uOwner, tile);
  float mark = look(uTargets, tile).r;
  bool hovered = uHover.z > 0. && distance(tile, uHover.xy) < .5;
  bool selected = uSelected.z > 0. && distance(tile, uSelected.xy) < .5;
  bool bad = uBad.z > 0. && distance(tile, uBad.xy) < .5;
  // Empty sheet and sea have no hex edge to paint.
  if (grid == 0. && own.a == 0. && mark == 0. && !hovered && !selected && !bad && uUnit.z == 0.) return col;
  vec2 l = p - hexCenter(h);
  float edge = 1., border = 1.;
  for (int i = 0; i < 6; i++) {
    float d = SQ3 * .5 - dot(l, hexCenter(DIRS[i]) / SQ3);
    edge = min(edge, d);
    if (own.a > 0. && d < .5 && abs(look(uOwner, tileOf(h + DIRS[i])).a - own.a) > .001) border = min(border, d);
  }
  float px = uPixel;
  float lit = dot(l, normalize(vec2(-.7, -.5)));
  col *= 1. + grid * (1. - smoothstep(0., .13, edge)) * .11 * sign(lit) * smoothstep(0., .5, abs(lit));
  col = mix(col, col * .55, (1. - smoothstep(.008, .014 + px * 1.3, edge)) * grid * .5);

  if (own.a > 0.) {
    if (uMist > 0.) {
      vec3 rim = own.rgb * 1.35 + .025;
      col = mix(col, rim, .07);
      col = mix(col, rim, .20 * (1. - smoothstep(.025, .24, border)));
      col = mix(col, rim, 1. - smoothstep(.05 + px * .45, .076 + px * 1.1, border));
    } else {
      col = mix(col, own.rgb * (.35 + dot(col, vec3(.3, .6, .1)) * 1.3), .13);
      float w = .055 + px * .8;
      col = mix(col, own.rgb * 1.15, .62 * pow(1. - smoothstep(0., .4, border), 2.));
      col = mix(col, own.rgb * 1.5 + .06, 1. - smoothstep(w, w + .02 + px, border));
      col = mix(col, vec3(1., .93, .74), .8 * (1. - smoothstep(.012, .02 + px, border)));
    }
  }

  float pulse = .5 + .5 * sin(uTime * 3.2);
  if (mark > .7) {
    col = mix(col, vec3(.98, .86, .5), .2);
    col = mix(col, vec3(1., .9, .58), .75 * (1. - smoothstep(.025, .045 + px, abs(edge - .07))));
  } else if (mark > 0.) {
    float d = length(l), r = .56 + .025 * pulse;
    col = mix(col, vec3(1., .6, .1), .3 * (1. - smoothstep(r - .1, r, d)));
    col = mix(col, vec3(1., .56, .07), 1. - smoothstep(.03, .045 + px, abs(d - r)));
  }
  if (hovered)
    col = mix(col, vec3(1., .97, .86), .09 + .85 * (1. - smoothstep(.022, .035 + px, abs(edge - .05))));
  if (selected) {
    col += vec3(1., .72, .25) * .3 * (1. - smoothstep(0., .45, edge));
    col = mix(col, vec3(1.25, 1.02, .55), 1. - smoothstep(.034, .05 + px, abs(edge - .08 - .05 * pulse)));
  }
  if (bad) {
    col = mix(col, vec3(.85, .1, .06), .3);
    col = mix(col, vec3(1.1, .16, .1), 1. - smoothstep(.034, .05 + px, abs(edge - .07)));
  }
  if (uUnit.z > 0.) {
    vec2 u = vec2(nearX(p.x) - nearX(uUnit.x), p.y - uUnit.y);
    float d = length(u), dash = smoothstep(-.35, -.15, sin(atan(u.y, u.x) * 6. + uTime * 1.6));
    col = mix(col, vec3(1.3, 1.08, .6), dash * (1. - smoothstep(.026, .04 + px, abs(d - .5 - .02 * pulse))));
    col += vec3(1., .75, .3) * .22 * (1. - smoothstep(.1, .55, d));
  }
  return col;
}
`;

/** Adds the shared code to a built-in material. Each entry replaces one shader include. */
export function patch(material, uniforms, { vertex = {}, fragment = {}, head = "", attributes = "", mist = "" }) {
  if (mist) fragment = { ...fragment, fog_fragment: `gl_FragColor.rgb = mistColor(gl_FragColor.rgb, ${mist});\n#include <fog_fragment>` };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const apply = (source, parts, extra) => {
      for (const [chunk, code] of Object.entries(parts)) source = source.replace(`#include <${chunk}>`, code);
      return source.replace("#include <common>", "#include <common>\n" + GLSL + head + extra);
    };
    shader.vertexShader = apply(shader.vertexShader, vertex, attributes);
    shader.fragmentShader = apply(shader.fragmentShader, fragment, "");
  };
  const id = JSON.stringify([vertex, fragment, head, attributes]);
  material.customProgramCacheKey = () => id;
  return material;
}

/** Uniforms for the hand-written materials, which take part in the scene's haze. */
export const withFog = (uniforms, more) => ({
  ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...uniforms, ...more,
});
