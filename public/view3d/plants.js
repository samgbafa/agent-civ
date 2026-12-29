// Trees, scrub, reeds and stones: a few instanced meshes refilled as the camera moves.
import * as THREE from "../vendor/three.js";
import { center, habitable, hash, nearX, parse, slot } from "../world.js";
import { patch } from "./shared.js";

/** One plain shape, coloured from its foot to its top. */
function part(geometry, foot, top, { round = false } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute("uv");
  g.computeBoundingBox();
  const { min, max } = g.boundingBox, mid = g.boundingBox.getCenter(new THREE.Vector3());
  const pos = g.attributes.position, colors = new Float32Array(pos.count * 3);
  const a = new THREE.Color(foot), b = new THREE.Color(top), c = new THREE.Color(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    c.lerpColors(a, b, (pos.getY(i) - min.y) / (max.y - min.y || 1)).toArray(colors, i * 3);
    if (!round) continue;
    n.fromBufferAttribute(pos, i).sub(mid).normalize();
    g.attributes.normal.setXYZ(i, n.x, n.y, n.z);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}
function lump(r, x, y, z, foot, top, flat = 0.85, seed = 1, detail = 1) {
  const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [a, b, c] = [p.getX(i), p.getY(i), p.getZ(i)];
    const k = 0.86 + 0.28 * hash(Math.round((a / r) * 50), Math.round((b / r) * 50), Math.round((c / r) * 50) + seed);
    p.setXYZ(i, a * k, b * k * flat, c * k);
  }
  return part(g.translate(x, y, z), foot, top, { round: true });
}
const trunk = (r, h, foot = "#4a3222", top = "#7a5637") =>
  part(new THREE.CylinderGeometry(r * 0.7, r, h, 5, 1, true).translate(0, h / 2, 0), foot, top);

const SHAPES = {
  conifer: () => [
    trunk(0.07, 0.3),
    ...[[0.36, 0.5, 0.42], [0.28, 0.46, 0.66], [0.19, 0.42, 0.9]].map(([r, h, y]) =>
      part(new THREE.ConeGeometry(r, h, 7, 1).rotateY(y * 9).translate(0, y, 0), "#5f8f66", "#d8f0b4")),
  ],
  broadleaf: () => [
    trunk(0.075, 0.42),
    lump(0.31, 0, 0.6, 0, "#47704a", "#dcebA0", 0.88, 1),
    lump(0.23, 0.21, 0.48, 0.13, "#40694a", "#c6dc8c", 0.8, 2, 0),
    lump(0.21, -0.2, 0.5, 0.1, "#40694a", "#bcd488", 0.8, 9, 0),
    lump(0.2, 0.02, 0.8, -0.1, "#5c8a52", "#e6f2ac", 0.8, 11, 0),
  ],
  canopy: () => [
    trunk(0.07, 0.75, "#4b3a26", "#8a6d49"),
    lump(0.4, 0, 0.86, 0, "#3f7f52", "#b4da84", 0.55, 3),
    lump(0.26, -0.22, 0.62, 0.14, "#376f4b", "#93c574", 0.6, 4),
  ],
  palm: () => {
    const lean = 0.16, fronds = [];
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.PlaneGeometry(0.5, 0.15, 3, 1).rotateX(-Math.PI / 2).translate(0.25, 0, 0), p = leaf.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const x = p.getX(v);
        p.setY(v, 0.28 * x - 1.05 * x * x - Math.abs(p.getZ(v)) * 0.6);
        p.setZ(v, p.getZ(v) * (x > 0.45 ? 0.15 : 1));
      }
      leaf.computeVertexNormals();
      fronds.push(part(leaf.rotateY((i / 7) * Math.PI * 2).translate(lean, 0.82, 0), "#4d8a45", "#b6d873"));
    }
    const stem = new THREE.CylinderGeometry(0.035, 0.06, 0.84, 5, 3, true).translate(0, 0.42, 0), p = stem.attributes.position;
    for (let v = 0; v < p.count; v++) p.setX(v, p.getX(v) + lean * (p.getY(v) / 0.84) ** 2);
    return [part(stem, "#6d4f31", "#b08a5a"), ...fronds];
  },
  bush: () => [lump(0.2, 0, 0.1, 0, "#6b8a4c", "#d4dd90", 0.75, 5), lump(0.13, 0.17, 0.07, 0.08, "#627f46", "#c0cf80", 0.75, 6)],
  reed: () => [0, 1, 2, 3, 4].map((i) =>
    part(new THREE.ConeGeometry(0.035, 0.42 + 0.12 * hash(i, 1), 3, 1).rotateZ((hash(i, 2) - 0.5) * 0.5)
      .translate((hash(i, 3) - 0.5) * 0.24, 0.2, (hash(i, 4) - 0.5) * 0.24), "#66783f", "#d9cf85")),
  stone: () => [lump(0.2, 0, 0.06, 0, "#6f655b", "#d6c8b2", 0.7, 7), lump(0.12, 0.2, 0.04, 0.1, "#6a6058", "#c9bba6", 0.7, 8)],
};
// Leaf tints multiply the shape's own colours. Two per kind, mixed at random.
const TINTS = {
  conifer: ["#4b9068", "#86ab68"], broadleaf: ["#5f9c4c", "#a3ae52"], canopy: ["#3f9560", "#7cb552"],
  palm: ["#8ec06a", "#d0d480"], bush: ["#7fa050", "#c9ba68"], reed: ["#b9c07a", "#e6d79a"], stone: ["#b9ab9a", "#efe0c8"],
};
const SMALL = new Set(["bush", "reed", "stone"]);

/** Everything that grows on one tile, relative to its centre. */
function sow(t, terrain) {
  const c = center(t.q, t.r), out = [];
  let n = 0;
  const roll = () => hash(t.q, t.r, 300 + n++);
  const add = (kind, count, size, gap, inner = 0) => {
    for (let i = 0; i < count * 3 && count > 0; i++) {
      const a = roll() * Math.PI * 2, d = inner + (0.84 - inner) * Math.sqrt(roll());
      const x = Math.cos(a) * d, y = Math.sin(a) * d;
      const tint = roll(), scale = size * (0.78 + 0.5 * roll()), turn = roll() * 6.28;
      if (out.some((o) => Math.hypot(o.x - x, o.y - y) < gap)) continue;
      if (terrain.riverGapAt(c.x + x, c.y + y) < 0.2 || terrain.heightAt(c.x + x, c.y + y) < 0.07) continue;
      out.push({ kind: typeof kind === "string" ? kind : kind[roll() < 0.8 ? 0 : 1], x, y, d, scale, turn, tint });
      count--;
    }
  };
  const cold = t.terrain === "tundra" || t.terrain === "snow";
  if (t.feature === "forest") add(cold || t.dry ? ["conifer", "broadleaf"] : ["broadleaf", "conifer"], 17, 0.5, 0.21);
  else if (t.feature === "jungle") add(["canopy", "palm"], 17, 0.56, 0.22);
  else if (t.feature === "marsh") add("reed", 16, 0.62, 0.12);
  else if (t.feature === "oasis") add("palm", 6, 0.6, 0.22, 0.42);
  else if (cold) {
    add("stone", Math.floor(roll() * 4), 0.4, 0.3);
    if (t.terrain === "tundra") add("conifer", Math.floor(roll() * 3), 0.36, 0.3);
  } else if (t.terrain === "desert") add("stone", Math.floor(roll() * 3), 0.42, 0.3);
  else {
    add("bush", Math.floor(roll() * 5), 0.42, 0.25);
    add("broadleaf", Math.floor(roll() * 2.4), 0.4, 0.3, 0.35);
    if (t.relief === "hills") add("stone", 2, 0.42, 0.25);
  }
  return out;
}

export function createPlants(world, terrain, uniforms) {
  const group = new THREE.Group(), meshes = {};
  const plots = new Map(); // tile key -> what grows there. plants: null until it comes near the screen
  const totals = Object.fromEntries(Object.keys(SHAPES).map((k) => [k, 0]));

  const grown = (sway) => ({
    begin_vertex: /* glsl */ `
      vec3 transformed = position;
      vec2 root = instanceMatrix[3].xz;
      transformed *= riseAt(root);
      transformed.x += ${sway} * transformed.y * transformed.y * sin(uTime * 1.7 + root.x * 1.3 + root.y * .9);
      vRoot = root;`,
  });
  const material = patch(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), uniforms, {
    head: "varying vec2 vRoot;",
    mist: "vRoot",
    vertex: grown(".09"),
    fragment: { opaque_fragment: "outgoingLight = remember(outgoingLight * cloudLight(vRoot), vRoot, 0.);\n#include <opaque_fragment>" },
  });
  const depth = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), uniforms, { head: "varying vec2 vRoot;", vertex: grown(".09") });

  /** A mesh with room for this many plants of a kind, in the place of the one before. */
  function plant(kind, room) {
    const old = meshes[kind]?.mesh, mesh = new THREE.InstancedMesh(old?.geometry ?? THREE.mergeGeometries(SHAPES[kind]()), material, room);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(room * 3), 3);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    if (old) {
      group.remove(old);
      old.dispose();
    }
    group.add(mesh);
    meshes[kind] = { mesh, room, tints: TINTS[kind].map((c) => new THREE.Color(c)) };
  }
  for (const kind in SHAPES) plant(kind, 64);

  let cleared = new Map(), filled = null;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const at = new THREE.Vector3(), size = new THREE.Vector3(), tint = new THREE.Color();
  function fill(x, span, inView) {
    for (const k in meshes) totals[k] = meshes[k].mesh.count = 0;
    const afar = span > 47, grown = afar ? 1.3 : 1; // fewer and larger ones look the same from there
    const near = [];
    for (const plot of plots.values()) {
      if (!inView(nearX(plot.x, x), plot.y, 6)) continue;
      near.push(plot);
      plot.plants ??= habitable(plot.t) ? sow(plot.t, terrain) : [];
      for (const p of plot.plants) totals[p.kind]++;
    }
    for (const kind in totals) if (totals[kind] > meshes[kind].room) plant(kind, Math.ceil(totals[kind] * 1.25));
    for (const plot of near) {
      const px = nearX(plot.x, x);
      const clear = cleared.get(plot.key) || 0;
      for (const [n, p] of plot.plants.entries()) {
        // Around a building or a piece only the trees behind it stay.
        if (clear && (p.d < clear || p.y > -0.2)) continue;
        if (afar && (n % 2 || SMALL.has(p.kind))) continue;
        const { mesh, tints } = meshes[p.kind], i = mesh.count++;
        at.set(px + p.x, terrain.heightAt(px + p.x, plot.y + p.y) - 0.02, plot.y + p.y);
        m.compose(at, q.setFromAxisAngle(up, p.turn), size.set(p.scale, p.scale * (0.9 + 0.25 * p.tint), p.scale).multiplyScalar(grown));
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, tint.lerpColors(tints[0], tints[1], p.tint ** 2));
      }
    }
    for (const k in meshes) {
      meshes[k].mesh.instanceMatrix.needsUpdate = true;
      meshes[k].mesh.instanceColor.needsUpdate = true;
    }
  }

  return {
    group,
    /** cleared maps "q,r" to the radius around its centre that must stay open. */
    setGround(explored, open) {
      for (const k of explored) {
        const t = !plots.has(k) && world.grid[slot(...parse(k))];
        if (!t) continue;
        plots.set(k, { key: k, t, ...center(t.q, t.r), plants: null });
      }
      cleared = open;
      filled = null;
    },
    follow(x, y, span, inView, overview) {
      group.visible = !overview;
      if (overview) return;
      if (filled && Math.abs(filled.x - x) + Math.abs(filled.y - y) < 2.5 && Math.abs(span - filled.span) < 2) return;
      filled = { x, y, span };
      fill(x, span, inView);
    },
  };
}
