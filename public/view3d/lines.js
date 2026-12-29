// Rivers, roads and sea lanes: flat ribbons draped over the ground.
import * as THREE from "../vendor/three.js";
import { center, nearX } from "../world.js";
import { patch } from "./shared.js";

const ACROSS = 4;

/** One mesh of many ribbons. Each short piece carries its own anchor, so the seam never stretches one. */
class Ribbons {
  constructor(terrain) {
    this.terrain = terrain;
    this.position = [];
    this.along = [];
    this.index = [];
  }
  /** points: {x, y}[]. width(t) and mark(t) for t in 0..1. The mark is passed on to the shader. */
  add(points, width, mark, lift) {
    const sides = points.map((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
      const n = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: -(b.y - a.y) / n, y: (b.x - a.x) / n };
    });
    let length = 0;
    const row = (i, anchor, at) => {
      const p = points[i], t = i / (points.length - 1), w = width(t) / 2;
      for (let k = 0; k <= ACROSS; k++) {
        const s = (k / ACROSS) * 2 - 1, x = p.x + sides[i].x * s * w, y = p.y + sides[i].y * s * w;
        this.position.push(x, Math.max(0, this.terrain.heightAt(x, y)) + lift, y);
        this.along.push(at, s, anchor, mark(t));
      }
    };
    for (let i = 1; i < points.length; i++) {
      const step = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      const base = this.position.length / 3;
      row(i - 1, points[i].x, length);
      row(i, points[i].x, (length += step));
      for (let k = 0; k < ACROSS; k++) {
        const a = base + k, b = a + ACROSS + 1;
        this.index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute("aLine", new THREE.Float32BufferAttribute(this.along, 4));
    g.setIndex(this.index);
    return g;
  }
}

function ribbonMesh(uniforms, paintCode) {
  const material = patch(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), uniforms, {
    attributes: "attribute vec4 aLine;",
    head: "varying vec4 vLine; varying vec2 vP;",
    mist: "vP",
    vertex: {
      begin_vertex: /* glsl */ `
      vec3 transformed = position;
      transformed.x += nearX(aLine.z) - aLine.z;
      vLine = aLine; vP = transformed.xz;`,
    },
    fragment: {
      color_fragment: "vec2 p = vP; float across = abs(vLine.y), along = vLine.x;\n" + paintCode,
      opaque_fragment: /* glsl */ `
      outgoingLight = remember(outgoingLight * cloudLight(p), p, wet);
      diffuseColor.a *= smoothstep(.6, .76, knownAt(p));
      #include <opaque_fragment>`,
    },
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}
function redraw(mesh, ribbons) {
  mesh.geometry.dispose();
  mesh.geometry = ribbons.geometry();
  mesh.visible = ribbons.index.length > 0;
}

export function createRivers(terrain, uniforms) {
  const mesh = ribbonMesh(uniforms, /* glsl */ `
    float wave = paint(p + vec2(uTime * .02, 0.), 60.).g;
    float ripple = texture(uPaint, vec2(along * .45 - uTime * .07, vLine.y * .16 + vLine.z * .01)).r;
    float bank = across + (paint(p, 44.).g - .5) * .3;
    vec3 water = mix(vec3(.02, .15, .2), vec3(.045, .29, .3), smoothstep(.05, .6, bank));
    water = mix(water, vec3(.55, .75, .75), smoothstep(.64, .84, ripple + wave * .14) * .45);
    vec3 shoreCol = vec3(.23, .17, .085) * (.7 + .6 * paint(p, 79.).r);
    float wet = 1. - smoothstep(.56, .66, bank);
    diffuseColor.rgb = mix(shoreCol, water, wet);
    diffuseColor.a = (1. - smoothstep(.66, .98, bank)) * smoothstep(0., .7, along) * smoothstep(.05, .75, vLine.w);
  `);
  return {
    mesh,
    drape() {
      const ribbons = new Ribbons(terrain);
      for (const c of terrain.courses()) {
        const length = c.getLength(), points = c.getSpacedPoints(Math.ceil(length / 0.1)).map((p) => ({ x: p.x, y: p.z }));
        // Marked with the distance still to flow, so a mouth melts into the sea. Tributaries run on into their river.
        const end = points.at(-1), mouth = terrain.heightAt(end.x, end.y) < 0;
        ribbons.add(points, (t) => 0.2 + 0.24 * t ** 0.7, (t) => (mouth ? (1 - t) * length : 1), 0.02);
      }
      redraw(mesh, ribbons);
    },
  };
}

/** Follows hex centres from town to town, softened at the bends. Points are unwrapped. */
export function curve(path, step) {
  const points = [];
  for (const h of path) {
    const c = center(h.q, h.r);
    points.push(new THREE.Vector3(points.length ? nearX(c.x, points.at(-1).x) : c.x, 0, c.y));
  }
  const c = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.35);
  return c.getSpacedPoints(Math.ceil(c.getLength() / step)).map((p) => ({ x: p.x, y: p.z }));
}

export function createRoads(terrain, uniforms) {
  // The mark is 1 while goods travel. Lanes over water are drawn as a dashed wake.
  const mesh = ribbonMesh(uniforms, /* glsl */ `
    float busy = mod(vLine.w, 2.), wet = step(1.5, vLine.w);
    float grit = paint(p, 79.).r, wear = across + (paint(p, 50.).g - .5) * .75;
    vec3 dirt = mix(vec3(.25, .155, .075), vec3(.44, .31, .17), smoothstep(.75, .1, wear)) * (.72 + .5 * grit);
    dirt *= 1. - .3 * smoothstep(.2, .06, abs(across - .42));
    float dash = smoothstep(.0, .3, sin(along * 7.5 - uTime * 2.6 * busy) - .35) * smoothstep(.3, .1, across);
    vec3 road = mix(dirt, vec3(1., .7, .28), dash * busy * .8);
    vec3 lane = vec3(1., .95, .78) * (1. + .4 * busy);
    diffuseColor.rgb = mix(road, lane, wet);
    diffuseColor.a = mix(smoothstep(.98, .62, wear) * .92, dash * (.45 + .4 * busy), wet);
  `);
  return {
    mesh,
    /** routes: [{ path, busy }] */
    drape(routes) {
      const ribbons = new Ribbons(terrain);
      for (const { path, busy } of routes) {
        const points = curve(path, 0.14);
        const wet = points.map((p) => terrain.heightAt(p.x, p.y) < 0.01);
        for (let from = 0; from < points.length - 1; ) {
          let to = from + 1;
          while (to < points.length - 1 && wet[to] === wet[from]) to++;
          const mark = (busy ? 1 : 0) + (wet[from] ? 2 : 0);
          ribbons.add(points.slice(from, to + 1), () => (wet[from] ? 0.3 : 0.32), () => mark, 0.03);
          from = to;
        }
      }
      redraw(mesh, ribbons);
    },
  };
}
