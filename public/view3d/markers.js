// Things that belong to the player, not the land: journeys, their turn ends, and recommended sites.
import * as THREE from "../vendor/three.js";
import { UNITS } from "../rules.js";
import { center, nearX } from "../world.js";
import { curve } from "./lines.js";

const GOLD = new THREE.Color("#ffc94a"), IVORY = new THREE.Color("#fff3d2");

function starGeometry() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.48 : 1;
    shape[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: true, bevelSize: 0.1, bevelThickness: 0.12, bevelSegments: 1 }).center();
}

export function createMarkers(surfaceAt) {
  const group = new THREE.Group();
  const batch = (geometry, material, count) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5 + group.children.length; // sorting by distance would shuffle the layers
    group.add(mesh);
    return mesh;
  };
  // The offset keeps flat marks from sinking into a slope.
  const flat = (opacity, depthTest = true) => new THREE.MeshBasicMaterial({
    transparent: true, opacity, depthTest, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -400,
  });
  const disc = () => new THREE.CircleGeometry(1, 18).rotateX(-Math.PI / 2);
  const ring = () => new THREE.RingGeometry(0.66, 1, 28).rotateX(-Math.PI / 2);
  const shades = batch(disc(), flat(0.4), 1200);
  const dots = batch(disc(), flat(1), 1200);
  const rings = batch(ring(), flat(1, false), 200);
  // Drawn over everything: a marker behind a tree is no use.
  const gilt = (glow) => new THREE.MeshStandardMaterial({ roughness: 0.45, emissive: glow, emissiveIntensity: 0.6, transparent: true, depthTest: false });
  const stars = batch(starGeometry().rotateX(-0.6), gilt("#b06a04"), 60);
  const pins = batch(new THREE.ConeGeometry(0.16, 0.34, 4).rotateX(Math.PI), gilt("#7a4a08"), 30);
  stars.castShadow = pins.castShadow = true;

  let preview = null, plans = [], sites = [];

  /** Dots along a journey, with the places where each turn ends. */
  function trail(path, moves, color) {
    const steps = curve(path, 0.29).slice(1, -1);
    const spot = (h) => {
      const c = center(h.q, h.r);
      return { ...c, h: surfaceAt(c.x, c.y) };
    };
    const ends = path.map((h, i) => ({ ...spot(h), last: i === path.length - 1, stop: i > 0 && i % moves === 0 })).filter((e) => e.stop || e.last);
    const clear = (p) => ends.every((e) => Math.hypot(nearX(e.x, p.x) - p.x, e.y - p.y) > 0.3);
    return { color, ends, dots: steps.filter(clear).map((p) => ({ ...p, h: surfaceAt(p.x, p.y) })) };
  }

  const m = new THREE.Matrix4(), at = new THREE.Vector3(), size = new THREE.Vector3(), none = new THREE.Quaternion();
  const spin = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
  const DARK = new THREE.Color("#2a1a0c");
  function put(mesh, x, y, z, s, color, turn = none) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(mesh.count, m.compose(at.set(x, y, z), turn, size.setScalar(s)));
    mesh.setColorAt(mesh.count++, color);
  }

  return {
    group,
    setSelection({ path, sites: list, moverId }, units) {
      const type = units.find((u) => u.id === moverId)?.type || "settler";
      preview = path?.length > 1 ? trail(path, UNITS[type].moves, IVORY, 1) : null;
      sites = (list || []).map((s) => {
        const c = center(s.q, s.r);
        return { ...c, stars: s.stars, h: surfaceAt(c.x, c.y) };
      });
    },
    setPlans(units) {
      plans = units.filter((u) => u.plan?.length > 1).map((u) => ({
        ...trail(u.plan, UNITS[u.type].moves, new THREE.Color(u.color).lerp(IVORY, 0.6)), founding: !!u.founding,
      }));
    },
    update(time, cameraX, zoom) {
      const all = [shades, dots, rings, stars, pins];
      for (const mesh of all) mesh.count = 0;
      for (const t of preview ? [...plans, preview] : plans) {
        const s = Math.min(1.35, zoom) * (t === preview ? 1 : 0.72); // larger dots would run together
        t.dots.forEach((d, i) => {
          const x = nearX(d.x, cameraX), glow = t === preview ? 1.1 + 0.6 * Math.max(0, Math.sin(time * 5 - i * 0.7)) : 1;
          put(shades, x, d.h + 0.035, d.y, 0.098 * s, DARK);
          put(dots, x, d.h + 0.045, d.y, 0.076 * s, tint.copy(t.color).multiplyScalar(glow));
        });
        for (const e of t.ends) {
          const x = nearX(e.x, cameraX), r = (e.last ? 0.3 : 0.17) * Math.min(1.5, s);
          put(shades, x, e.h + 0.04, e.y, r * 1.18, DARK);
          put(rings, x, e.h + 0.05, e.y, r, tint.copy(e.last ? GOLD : t.color).multiplyScalar(t === preview ? 1.1 : 0.85));
          if (!e.stop || !e.last) put(dots, x, e.h + 0.05, e.y, r * 0.36, t.color);
          if (e.last && (t === preview || t.founding))
            put(pins, x, e.h + 0.62 * zoom + 0.06 * Math.sin(time * 3), e.y, zoom, t.founding ? t.color : GOLD, spin.setFromAxisAngle(up, time * 1.2));
        }
      }
      sites.forEach((site, i) => {
        const x = nearX(site.x, cameraX), bob = 0.05 * Math.sin(time * 2.2 + i * 1.7);
        const s = 0.17 * zoom, y = site.h + 0.6 + s + bob;
        for (let k = 0; k < site.stars; k++) {
          const off = k - (site.stars - 1) / 2;
          put(stars, x + off * s * 2.15, y - Math.abs(off) * s * 0.35, site.y, s, GOLD);
        }
      });
      for (const mesh of all) {
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = mesh.visible;
      }
    },
  };
}
