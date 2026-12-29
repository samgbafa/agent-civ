// The land: a height field baked from the tiles, and the painted mesh over it. All of it is made block by block: what is
// explored and on the screen at once, what is explored elsewhere a piece in each frame, and nothing else ever.
import * as THREE from "../vendor/three.js";
import { BOTTOM, COLS, TOP, WIDTH, center, hash, hexAt, isWater, key, nearX, neighbors, noise, parse, slot } from "../world.js";
import { EDGE, SHEET, SPAN_Y, dataTexture, patch } from "./shared.js";

// The field has W by H cells. A chunk is what one mesh covers, a block what is raised at once.
const CHUNK = 80, BLOCK = 40, W = Math.ceil((15 * COLS) / CHUNK) * CHUNK, CELL = WIDTH / W;
const H = Math.ceil(SPAN_Y / CELL / CHUNK) * CHUNK + 1;
const ROUGH = 4, DETAIL = 2; // cells between rendered vertices; the underlying height field is finer
const DETAIL_PX = 2.4; // below this many pixels per height cell the overview is enough
const DETAIL_LIMIT = 40; // chunks, exclusive of the small meshes used in the overview
const WORK_MS = 5; // a frame can open or refine at least one chunk, but not a whole new view
const PAINT = {
  grass: [127, 166, 72], plains: [201, 180, 92], desert: [230, 207, 148], tundra: [163, 168, 142],
  snow: [232, 238, 240], ice: [208, 230, 242], sand: [222, 205, 156],
};
const UNDER = { forest: [84, 128, 58], jungle: [62, 128, 66], marsh: [104, 132, 78], oasis: [150, 176, 84] };

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const wrap = (i) => ((i % W) + W) % W;
/** Noise with this many cells in 64 tiles, or so nearly that it joins up around the world. */
const swirl = (x, y, cells, seed) => {
  const all = around(cells);
  return noise((x / WIDTH) * all, (y / WIDTH) * all, seed, all);
};
const around = (cells) => Math.round((cells * COLS) / 64);

/** Smooth river courses. They keep to the side of each tile so its middle stays free to build on. */
function riverCourses(world) {
  const bends = new Map();
  const mid = (a, b) => {
    const p = center(a.q, a.r), n = center(b.q, b.r);
    return { x: (p.x + nearX(n.x, p.x)) / 2, y: (p.y + n.y) / 2 };
  };
  const wet = (t) => isWater(world.tiles.get(key(t.q, t.r)));
  for (const path of world.rivers)
    path.forEach((t, i) => {
      if (bends.has(key(t.q, t.r)) || wet(t)) return;
      const c = center(t.q, t.r);
      const next = mid(t, path[i + 1] || path[i - 1]), last = i ? mid(t, path[i - 1]) : next;
      let dx = (next.x + last.x) / 2 - c.x, dy = (next.y + last.y) / 2 - c.y;
      if (i === 0) [dx, dy] = [-dx, -dy];
      if (Math.hypot(dx, dy) < 0.1) {
        const side = hash(t.q, t.r, 77) > 0.5 ? 1 : -1;
        [dx, dy] = [-(next.y - c.y) * side, (next.x - c.x) * side];
      }
      const n = Math.hypot(dx, dy);
      bends.set(key(t.q, t.r), { x: c.x + (dx / n) * 0.62, y: c.y + (dy / n) * 0.62 });
    });
  return world.rivers.map((path) => {
    const points = []; // the curve through them, and whether its bed is cut
    const add = (p) => points.push(new THREE.Vector3(points.length ? nearX(p.x, points.at(-1).x) : p.x, 0, p.y));
    path.forEach((t, i) => {
      if (i) add(mid(path[i - 1], t));
      if (!wet(t)) return add(bends.get(key(t.q, t.r)));
      const m = points.at(-1), c = center(t.q, t.r);
      add({ x: m.x + (nearX(c.x, m.x) - m.x) * 0.45, y: m.z + (c.y - m.z) * 0.45 });
    });
    const xs = points.map((p) => p.x), ys = points.map((p) => p.z);
    return {
      curve: new THREE.CatmullRomCurve3(points, false, "centripetal"), cut: false,
      x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, y0: Math.min(...ys) - 1, y1: Math.max(...ys) + 1,
    };
  });
}

export function createTerrain(world, uniforms) {
  const blockCols = W / BLOCK;
  const heights = new Array(blockCols * Math.ceil(H / BLOCK));
  const readHeight = (i, j) => {
    i = wrap(i);
    return heights[Math.floor(j / BLOCK) * blockCols + Math.floor(i / BLOCK)]?.[(j % BLOCK) * BLOCK + i % BLOCK] ?? -0.5;
  };
  const riverGap = new Float32Array(W * H).fill(9);
  const courses = riverCourses(world);
  const levelled = new Map();
  let cuts = 0;

  /** Cuts the beds of the rivers that touch a part of the field. */
  function cut(x0, y0, x1, y1) {
    for (const course of courses) {
      const x = nearX(x0, course.x0) - x0; // where the part is, as the river counts
      if (course.cut || course.y1 < y0 || course.y0 > y1 || ![x - WIDTH, x, x + WIDTH].some((d) => course.x1 > x0 + d && course.x0 < x1 + d)) continue;
      course.cut = true;
      cuts++;
      for (const p of course.curve.getSpacedPoints(Math.ceil(course.curve.getLength() / 0.06))) {
        const ci = Math.round(p.x / CELL), cj = Math.round((p.z - EDGE) / CELL);
        for (let j = cj - 6; j <= cj + 6; j++)
          for (let i = ci - 6; i <= ci + 6; i++) {
            const at = j * W + wrap(i), dx = i * CELL - p.x, dy = EDGE + j * CELL - p.z;
            riverGap[at] = Math.min(riverGap[at], Math.sqrt(dx * dx + dy * dy));
          }
      }
    }
  }

  // Per tile, relative to its centre: hill mounds, mountain ridges, and the tiles around it.
  const sites = [];
  const summit = (t) => 1.2 + 0.65 * hash(t.q, t.r, 41);
  const siteOf = (q, r) => (sites[slot(q, r)] ??= survey(world.grid[slot(q, r)]));
  function survey(t) {
    const c = center(t.q, t.r);
    const site = { t, x: c.x, y: c.y, land: !isWater(t), ice: t.terrain === "ice", mounds: [], ridges: [], near: null };
    if (t.relief === "hills")
      for (let i = 0; i < 4; i++) {
        const a = (i / 4 + hash(t.q, t.r, 60 + i) * 0.2) * Math.PI * 2, d = 0.36 + 0.16 * hash(t.q, t.r, 70 + i);
        site.mounds.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, h: 0.2 + 0.16 * hash(t.q, t.r, 80 + i) });
      }
    if (t.relief === "mountain") {
      const x = (hash(t.q, t.r, 42) - 0.5) * 0.3, y = (hash(t.q, t.r, 43) - 0.5) * 0.3;
      site.ridges.push({ x, y, dx: 0, dy: 0, from: summit(t), to: summit(t) });
      for (const [q, r] of neighbors(t.q, t.r)) {
        const n = world.tiles.get(key(q, r));
        if (n?.relief !== "mountain") continue;
        const e = center(q, r);
        site.ridges.push({
          x, y, dx: (nearX(e.x, c.x) - c.x) / 2 - x, dy: (e.y - c.y) / 2 - y,
          from: summit(t), to: (summit(t) + summit(n)) * 0.33,
        });
      }
    }
    return site;
  }
  // Past the poles the last row simply continues.
  const siteAt = (x, y) => {
    const h = hexAt(x, clamp(y, TOP - 0.4, BOTTOM + 0.4)), s = siteOf(h.q, h.r);
    s.near ??= [[h.q, h.r], ...neighbors(h.q, h.r)].filter(([q, r]) => slot(q, r) >= 0).map(([q, r]) => {
      const n = siteOf(q, r);
      return { site: n, dx: nearX(n.x, s.x) - s.x, dy: n.y - s.y, w: 0 };
    });
    return s;
  };
  /** Weighs the tiles around a point given relative to a site's centre. Weights sum to 1. */
  function weigh(site, x, y, sharpness) {
    let total = 0;
    for (const n of site.near) total += n.w = Math.exp(-sharpness * ((x - n.dx) ** 2 + (y - n.dy) ** 2));
    for (const n of site.near) n.w /= total;
    return site.near;
  }

  /** Broken plates: 0 in the cracks, 1 on a floe. */
  function floes(x, y) {
    const cells = around(120), fx = (x / WIDTH) * cells, fy = (y / WIDTH) * cells;
    const xi = Math.floor(fx), yi = Math.floor(fy);
    let a = 9, b = 9;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = ((xi + i) % cells + cells) % cells;
        const d = Math.hypot(xi + i + hash(cx, yi + j, 501) - fx, yi + j + hash(cx, yi + j, 502) - fy);
        if (d < a) [a, b] = [d, a];
        else if (d < b) b = d;
      }
    return smooth(0.02, 0.2, b - a);
  }

  function relief(site, x, y) {
    if (!site.near.some((n) => n.site.land || n.site.ice)) return -0.5;
    const lx = nearX(x, site.x) - site.x + 0.34 * (swirl(x, y, 166, 901) - 0.5);
    const ly = y - site.y + 0.34 * (swirl(x, y, 166, 902) - 0.5);
    let land = 0, ice = 0, desert = 0, marsh = 0, mounds = 0, peak = 0, pond = 0, spur = -1;
    for (const { site: s, dx, dy, w } of weigh(site, lx, ly, 2.6)) {
      if (s.land) land += w;
      if (s.ice) ice += w;
      if (s.t.terrain === "desert") desert += w;
      if (s.t.feature === "marsh") marsh += w;
      if (s.t.feature === "oasis") pond = Math.max(pond, 1 - smooth(0.2, 0.42, Math.hypot(lx - dx, ly - dy)));
      for (const m of s.mounds) mounds += m.h * Math.exp(-((lx - dx - m.x) ** 2 + (ly - dy - m.y) ** 2) / 0.085);
      for (const g of s.ridges) {
        if (spur < 0) spur = 0.78 + 0.5 * swirl(x, y, 255, 911);
        const rx = lx - dx - g.x, ry = ly - dy - g.y, len = g.dx * g.dx + g.dy * g.dy;
        const t = len ? clamp((rx * g.dx + ry * g.dy) / len) : 0;
        const d = Math.hypot(rx - g.dx * t, ry - g.dy * t) * spur;
        if (d < 0.95) peak = Math.max(peak, (g.from + (g.to - g.from) * t) * (1 - d / 0.95) ** 1.25);
      }
    }
    if (land < 0.5) {
      const sea = -0.5 * (1 - (1 - clamp((0.5 - land) / 0.45)) ** 2);
      return ice + land > 0.4 && ice > 0.05 ? Math.max(sea, -0.12 + 0.2 * floes(x, y) * smooth(0.4, 0.6, ice + land)) : sea;
    }
    const inland = 1 - (1 - clamp((land - 0.5) / 0.38)) ** 2;
    let h = inland * (0.15 + 0.09 * (swirl(x, y, 90, 921) - 0.5) + Math.min(mounds, 0.42));
    if (desert > 0.05) {
      const phase = (x / WIDTH) * around(46) + y * 0.7 + 0.8 * swirl(x, y, 78, 931);
      const saw = phase - Math.floor(phase);
      h += desert * inland * 0.085 * (saw < 0.7 ? saw / 0.7 : (1 - saw) / 0.3);
    }
    if (peak > 0) {
      const n = 0.55 * swirl(x, y, 233, 941) + 0.3 * swirl(x, y, 466, 942) + 0.15 * swirl(x, y, 900, 943);
      h += peak * (0.62 + 0.55 * (1 - Math.abs(2 * n - 1))) * inland;
    }
    if (marsh > 0.5) h -= 0.24 * smooth(0.56, 0.7, swirl(x, y, 266, 951)) * smooth(0.5, 0.8, marsh) * inland;
    return h - 0.26 * pond * inland;
  }

  /** Relief with building ground levelled and river beds cut. */
  function shape(i, j) {
    const x = i * CELL, y = EDGE + j * CELL, site = siteAt(x, y);
    let h = relief(site, x, y);
    const base = levelled.get(site.t.key);
    if (base !== undefined) h += (base - h) * (1 - smooth(0.6, 0.86, Math.hypot(nearX(x, site.x) - site.x, y - site.y)));
    const gap = riverGap[j * W + i];
    return gap < 0.6 && h > 0.05 ? h + (0.055 - h) * Math.exp(-((gap / 0.24) ** 2)) : h;
  }
  /** Works out the heights of every block that touches these cells. */
  function raise(i0, j0, i1, j1) {
    for (let bj = Math.max(0, Math.floor(j0 / BLOCK)); bj <= Math.min(H - 1, j1) / BLOCK; bj++)
      for (let b = Math.floor(i0 / BLOCK); b <= i1 / BLOCK; b++) {
        const bi = wrap(b * BLOCK) / BLOCK, at = bj * blockCols + bi;
        if (heights[at]) continue;
        cut(bi * BLOCK * CELL, EDGE + bj * BLOCK * CELL, (bi + 1) * BLOCK * CELL, EDGE + (bj + 1) * BLOCK * CELL);
        const data = (heights[at] = new Float32Array(BLOCK * BLOCK));
        for (let j = bj * BLOCK, index = 0; j < Math.min(H, (bj + 1) * BLOCK); j++)
          for (let i = bi * BLOCK; i < (bi + 1) * BLOCK; i++) data[index++] = shape(i, j);
      }
  }

  const readGap = (i, j) => riverGap[j * W + wrap(i)];
  function sample(read, x, y) {
    const fx = x / CELL, fy = clamp((y - EDGE) / CELL, 0, H - 1.001);
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    raise(i, j, i + 1, j + 1);
    return (read(i, j) * (1 - u) + read(i + 1, j) * u) * (1 - v) + (read(i, j + 1) * (1 - u) + read(i + 1, j + 1) * u) * v;
  }

  const shore = shoreMap((i, j, detail) => {
    if (detail) return readHeight(i, j);
    const t = siteAt(i * CELL, EDGE + j * CELL);
    return t.land || t.ice ? 1 : -1;
  }, (x, y) => {
    const site = siteAt(x, y);
    let sea = 0;
    for (const { site: s, w } of weigh(site, nearX(x, site.x) - site.x, y - site.y, 1.6))
      if (!s.land && s.t.terrain !== "lake") sea += w;
    return sea;
  });
  uniforms.uShore.value = shore.texture;

  const material = groundMaterial(uniforms);
  const depth = patch(new THREE.MeshDepthMaterial(), uniforms, { vertex: { begin_vertex: PRESSED } });
  const group = new THREE.Group();
  const chunks = new Map(), wanted = new Map(), detailed = new Map();
  const Side = CHUNK * CELL;
  // The overview's normals come from a small field, not five height computations at every vertex.
  const coarseSide = CHUNK / ROUGH + 3, coarseHeights = new Float32Array(coarseSide ** 2);

  function open(chunk) {
    const { ci, cj } = chunk;
    // Pure ocean needs neither a mesh nor a shore map. Every land centre is within a sample of this lattice.
    let shoreNear = false;
    for (let j = cj - REACH; !shoreNear && j <= cj + CHUNK + REACH; j += 6)
      for (let i = ci - REACH; i <= ci + CHUNK + REACH; i += 6) {
        const { land, ice } = siteAt(i * CELL, EDGE + j * CELL);
        if (land || ice) { shoreNear = true; break; }
      }
    if (!shoreNear) return;
    cut((ci - REACH) * CELL, EDGE + (cj - REACH) * CELL, (ci + CHUNK + REACH) * CELL, EDGE + (cj + CHUNK + REACH) * CELL);
    shore.draw(ci, cj, false);
    const far = build(chunk, ROUGH);
    if (!far) return;
    chunk.far = far;
    chunk.mesh = new THREE.Mesh(far, material);
    chunk.mesh.customDepthMaterial = depth;
    chunk.mesh.receiveShadow = true;
    group.add(chunk.mesh);
  }

  function detail(chunk) {
    const { ci, cj } = chunk;
    raise(ci - REACH, cj - REACH, ci + CHUNK + REACH, cj + CHUNK + REACH);
    shore.draw(ci, cj, true);
    chunk.near = build(chunk, DETAIL);
  }

  function build(chunk, step) {
    const { ci, cj } = chunk, cells = CHUNK / step, n = cells + 1;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(n * n * 4), 4, true));
    const top = settle(chunk, geometry, step);
    if (top < -0.3) return null;
    chunk.top = top;
    const index = new Uint16Array(cells * cells * 6), pos = geometry.attributes.position;
    for (let j = 0, at = 0; j < cells; j++)
      for (let i = 0; i < cells; i++) {
        const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
        // Split each cell along its flatter diagonal so ridges stay sharp.
        const flat = Math.abs(pos.getY(a) - pos.getY(d)) < Math.abs(pos.getY(b) - pos.getY(c));
        index[at++] = a;
        index[at++] = c;
        index[at++] = flat ? d : b;
        index[at++] = flat ? a : b;
        index[at++] = flat ? d : c;
        index[at++] = flat ? b : d;
      }
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setAttribute("aColor", new THREE.BufferAttribute(new Uint8Array(n * n * 4), 4, true));
    geometry.setAttribute("aKind", new THREE.BufferAttribute(new Uint8Array(n * n * 4), 4, true));
    dye(ci, cj, geometry, step);
    geometry.computeBoundingSphere();
    return geometry;
  }

  /** Updates heights and normals; coarse and fine meshes meet on the same edges. */
  function settle({ ci, cj }, geometry, step, i0 = 0, j0 = 0, i1 = CHUNK, j1 = CHUNK) {
    const { position, normal } = geometry.attributes, n = CHUNK / step + 1;
    const coarse = step === ROUGH;
    if (coarse) for (let b = 0, v = 0; b < coarseSide; b++) for (let a = 0; a < coarseSide; a++, v++)
      coarseHeights[v] = shape(wrap(ci + (a - 1) * ROUGH), clamp(cj + (b - 1) * ROUGH, 0, H - 1));
    const at = coarse ? (i, j) => coarseHeights[((j - cj) / ROUGH + 1) * coarseSide + (i - ci) / ROUGH + 1]
      : (i, j) => readHeight(i, clamp(j, 0, H - 1));
    let top = -Infinity;
    for (let b = Math.max(0, Math.ceil(j0 / step)) * step; b <= Math.min(CHUNK, j1); b += step)
      for (let a = Math.max(0, Math.ceil(i0 / step)) * step; a <= Math.min(CHUNK, i1); a += step) {
        const i = ci + a, j = cj + b, v = (b / step) * n + a / step;
        let h = at(i, j);
        if (!coarse && (a === 0 || a === CHUNK) && b % ROUGH) {
          const t = (b % ROUGH) / ROUGH;
          h = at(i, j - b % ROUGH) * (1 - t) + at(i, j - b % ROUGH + ROUGH) * t;
        } else if (!coarse && (b === 0 || b === CHUNK) && a % ROUGH) {
          const t = (a % ROUGH) / ROUGH;
          h = at(i - a % ROUGH, j) * (1 - t) + at(i - a % ROUGH + ROUGH, j) * t;
        }
        top = Math.max(top, h);
        position.setXYZ(v, i * CELL, h, EDGE + j * CELL);
        const dx = (at(i - step, j) - at(i + step, j)) / (2 * CELL * step);
        const dy = (at(i, j - step) - at(i, j + step)) / (2 * CELL * step);
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        normal.setXYZ(v, dx * inv, inv, dy * inv);
      }
    position.needsUpdate = normal.needsUpdate = true;
    return top;
  }

  function dye(ci, cj, geometry, step) {
    const { aColor, aKind } = geometry.attributes;
    for (let b = 0, v = 0; b <= CHUNK; b += step)
      for (let a = 0; a <= CHUNK; a += step, v++) {
        const x = (ci + a) * CELL, y = EDGE + (cj + b) * CELL, site = siteAt(x, y);
        let r = 0, g = 0, l = 0, rock = 0, sand = 0, snow = 0, lush = 0, land = 0;
        const lx = nearX(x, site.x) - site.x + 0.5 * (swirl(x, y, 210, 961) - 0.5);
        const ly = y - site.y + 0.5 * (swirl(x, y, 210, 962) - 0.5);
        for (const { site: s, w } of weigh(site, lx, ly, 4)) {
          if (!s.land && !s.ice) continue;
          land += w;
          const c = UNDER[s.t.feature] || PAINT[s.t.terrain];
          r += c[0] * w; g += c[1] * w; l += c[2] * w;
          if (s.t.relief === "mountain") rock += w;
          if (s.t.terrain === "desert") sand += w;
          if (s.t.terrain === "snow" || s.ice) snow += w;
          if (s.t.terrain === "grass" || s.t.feature) lush += w;
        }
        if (land < 0.02) [r, g, l, land] = [...PAINT.sand, 1];
        aColor.setXYZW(v, r / land / 255, g / land / 255, l / land / 255, 1);
        aKind.setXYZW(v, rock, sand, snow, lush);
      }
  }

  return {
    group,
    /** The rivers whose beds are cut: all that anybody can have seen. cuts() counts them. */
    courses: () => courses.filter((c) => c.cut).map((c) => c.curve),
    cuts: () => cuts,
    heightAt: (x, y) => sample(readHeight, x, y),
    riverGapAt: (x, y) => sample(readGap, x, y),
    /** Takes note of the land around these tiles. work() makes it. */
    setExplored(explored) {
      const side = Side, last = (H - 1) / CHUNK - 1;
      for (const k of explored) {
        const { x, y } = center(...parse(k));
        for (let j = Math.max(0, Math.floor((y - 2 - EDGE) / side)); j <= Math.min(last, Math.floor((y + 2 - EDGE) / side)); j++)
          for (let i = Math.floor((x - 2) / side); i <= Math.floor((x + 2) / side); i++) {
            const ci = wrap(i * CHUNK), cj = j * CHUNK;
            const id = cj * W + ci;
            if (!chunks.has(id) && !wanted.has(id)) wanted.set(id, { id, ci, cj, x: (ci + CHUNK / 2) * CELL, y: EDGE + (cj + CHUNK / 2) * CELL });
          }
      }
    },
    /** Opens the closest visible ground first, then reserves any time left to refine it. */
    work(x, y, scale, inView, refine) {
      const start = performance.now(), fine = scale * CELL >= DETAIL_PX;
      const gap = (c) => (nearX(c.x, x) - x) ** 2 + (c.y - y) ** 2;
      const pending = [];
      for (const c of wanted.values()) if (inView(nearX(c.x, x), c.y, Side)) pending.push(c);
      pending.sort((a, b) => gap(a) - gap(b));
      let opened = 0;
      for (; opened < pending.length && (!opened || performance.now() - start < WORK_MS); opened++) {
        const c = pending[opened];
        wanted.delete(c.id);
        chunks.set(c.id, c);
        open(c);
      }
      const close = [];
      for (const c of chunks.values()) if (c.mesh) {
        const at = nearX(c.x, x), shown = inView(at, c.y, Side);
        c.mesh.visible = shown;
        if (!shown) continue;
        c.mesh.position.x = at - c.x;
        if (fine) close.push(c);
        else if (c.mesh.geometry !== c.far) {
          c.mesh.geometry = c.far;
          c.mesh.castShadow = false;
        }
      }
      close.sort((a, b) => gap(a) - gap(b));
      const limit = Math.min(DETAIL_LIMIT, close.length);
      for (let i = 0; i < close.length; i++) {
        const c = close[i];
        if (refine && i < limit && !detailed.has(c.id) && performance.now() - start < WORK_MS) {
          detail(c);
          detailed.set(c.id, c);
        }
        if (i < limit && detailed.has(c.id)) {
          detailed.delete(c.id);
          detailed.set(c.id, c);
        }
        c.mesh.geometry = i < limit && c.near ? c.near : c.far;
        c.mesh.castShadow = c.mesh.geometry === c.near && c.top > 0.45;
      }
      while (detailed.size > DETAIL_LIMIT) {
        const [id, c] = detailed.entries().next().value;
        c.mesh.geometry = c.far;
        c.mesh.castShadow = false;
        c.near?.dispose();
        c.near = null;
        detailed.delete(id);
      }
      if (opened < pending.length) return true;
      for (let i = 0; i < limit; i++) if (!detailed.has(close[i].id)) return true;
      return false;
    },
    /** Levels the ground under these "q,r" tiles and restores the rest. True when anything moved. */
    level(keys) {
      const changed = [...levelled.keys()].filter((k) => !keys.has(k));
      for (const k of changed) levelled.delete(k);
      for (const k of keys) {
        if (levelled.has(k)) continue;
        levelled.set(k, siteOf(...parse(k)).t.relief === "hills" ? 0.3 : 0.16);
        changed.push(k);
      }
      const reach = Math.ceil(1 / CELL) + 1;
      for (const k of changed) {
        const s = siteOf(...parse(k)), ci = Math.round(s.x / CELL), cj = Math.round((s.y - EDGE) / CELL);
        raise(ci - reach, cj - reach, ci + reach, cj + reach);
        for (let j = cj - reach; j <= cj + reach; j++)
          for (let i = ci - reach; i <= ci + reach; i++) {
            const x = wrap(i), data = heights[Math.floor(j / BLOCK) * blockCols + Math.floor(x / BLOCK)];
            data[(j % BLOCK) * BLOCK + x % BLOCK] = shape(x, j);
          }
        for (const c of chunks.values()) {
          if (!c.mesh) continue;
          const a = Math.round((nearX(s.x, c.x) - c.x) / CELL) + CHUNK / 2, b = cj - c.cj;
          if (a < -reach || b < -reach || a > CHUNK + reach || b > CHUNK + reach) continue;
          settle(c, c.far, ROUGH, a - reach - 1, b - reach - 1, a + reach + 1, b + reach + 1);
          if (c.near) settle(c, c.near, DETAIL, a - reach - DETAIL, b - reach - DETAIL, a + reach + DETAIL, b + reach + DETAIL);
        }
      }
      return changed.length > 0;
    },
    dispose() {
      for (const c of chunks.values()) {
        c.near?.dispose();
        c.far?.dispose();
      }
    },
  };
}

const FAR = 4; // plane units from the shore where the map of it ends
const REACH = Math.ceil(FAR / CELL) + 4;
/** r: distance to the shoreline over FAR units. g: how much of the water is open sea. */
function shoreMap(heightAt, seaAt) {
  const w = W / ROUGH, h = Math.round(SPAN_Y / CELL / ROUGH), out = new Uint8Array(w * h * 2).fill(255);
  const texture = dataTexture(out, w, h, THREE.RGFormat);
  const row = SPAN_Y / h / CELL, dist = new Float32Array((CHUNK + 2 * REACH) ** 2);
  return {
    texture,
    draw(ci, cj, detail) {
      const step = detail ? 1 : ROUGH, cell = CELL * step, D = cell * Math.SQRT2;
      const margin = Math.floor(REACH / step), S = CHUNK / step + 2 * margin;
      for (let j = 0; j < S; j++) {
        const from = clamp(cj + (j - margin) * step, 0, H - 1);
        for (let i = 0; i < S; i++) dist[j * S + i] = heightAt(ci + (i - margin) * step, from, detail) > 0 ? 0 : 99;
      }
      for (let j = 1; j < S; j++)
        for (let i = 1, a = j * S + 1; i < S - 1; i++, a++)
          dist[a] = Math.min(dist[a], dist[a - 1] + cell, dist[a - S] + cell, dist[a - S - 1] + D, dist[a - S + 1] + D);
      for (let j = S - 2; j >= 0; j--)
        for (let i = S - 2, a = j * S + i; i > 0; i--, a--)
          dist[a] = Math.min(dist[a], dist[a + 1] + cell, dist[a + S] + cell, dist[a + S - 1] + D, dist[a + S + 1] + D);
      for (let j = Math.max(0, Math.floor(cj / row) - 1); j < Math.min(h, (cj + CHUNK) / row + 1); j++) {
        const cy = Math.round((j + 0.5) * row);
        if (cy < cj || cy >= cj + CHUNK) continue;
        for (let i = 0; i < CHUNK / ROUGH; i++) {
          const at = (j * w + ci / ROUGH + i) * 2;
          const iy = margin + Math.round((cy - cj) / step), ix = margin + Math.floor((i * ROUGH + ROUGH / 2) / step);
          out[at] = 255 * clamp(dist[iy * S + ix] / FAR);
          out[at + 1] = 255 * seaAt((ci + i * ROUGH + ROUGH / 2) * CELL, EDGE + cy * CELL);
        }
      }
      texture.needsUpdate = true;
    },
  };
}

/** Hidden ground is pressed flat under the map sheet and rises as it is discovered. */
const PRESSED = /* glsl */ `
vec3 transformed = position;
float known = knownAt(position.xz);
transformed.y = mix(min(position.y, ${(SHEET - 0.07).toFixed(2)}), position.y, smoothstep(.52, .74, known));
transformed.y -= 3. * (1. - smoothstep(.2, .4, known)); // far under the sheet nothing can glint through
`;

function groundMaterial(uniforms) {
  return patch(new THREE.MeshLambertMaterial(), uniforms, {
    attributes: "attribute vec4 aColor, aKind;",
    head: "varying vec3 vWorld, vNormalW, vPaint; varying vec4 vKind;",
    mist: "vWorld.xz",
    vertex: { begin_vertex: PRESSED + "vNormalW = normal; vWorld = transformed; vPaint = aColor.rgb; vKind = aKind;" },
    fragment: {
      color_fragment: /* glsl */ `
      vec2 p = vWorld.xz;
      vec3 big = paint(p, 7.).rgb, mid = paint(p, 26.).rgb, fine = paint(p.yx, 79.).rgb;
      vec3 col = pow(vPaint, vec3(2.2)) * mix(vec3(.8, .79, .94), vec3(.76, .7, .62), vKind.y);
      float up = normalize(vNormalW).y;

      // Meadow: warm and cool patches, brush strokes, darker tufts.
      col *= .74 + .3 * big.g + .28 * mid.r;
      float meadow = (1. - vKind.y) * (1. - vKind.z);
      col = mix(col, col * vec3(1.16, 1.02, .74), .6 * smoothstep(.5, .8, mid.g) * meadow);
      col = mix(col, col * vec3(.62, .86, .6), .55 * smoothstep(.5, .28, mid.g) * smoothstep(.35, .6, big.r + big.g * .4) * meadow);
      col = mix(col, col * vec3(.8, .66, .55), .5 * smoothstep(.62, .8, paint(p + 9., 41.).g) * meadow * (1. - vKind.w));
      col = mix(col, col * vec3(.6, .84, .62), .6 * vKind.w * smoothstep(.52, .78, big.g));
      col *= .84 + .34 * fine.r;

      float ripple = sin(p.x * 6.2831853 * laps(300.) + p.y * 31. + mid.g * 14.);
      col = mix(col, col * (1.02 + .09 * ripple), vKind.y);

      // Beaches, then the wet line at the water. Ice floes turn blue at the edge.
      vec2 shore = texture(uShore, areaUv(p)).rg;
      float beach = (1. - smoothstep(.05, .11, vWorld.y + (mid.g - .5) * .06)) * smoothstep(.12, .3, shore.g);
      col = mix(col, vec3(.8, .63, .37) * (.82 + .32 * fine.r), beach * (1. - vKind.z));
      col = mix(col, vec3(.42, .68, .78), vKind.z * (1. - smoothstep(.0, .07, vWorld.y)));
      col *= mix(.68, 1., smoothstep(-.01, .035, vWorld.y));

      // Bare rock on steep ground, in tilted strata.
      float steep = 1. - smoothstep(.62, .84, up + (mid.r - .5) * .2);
      float rock = clamp(max(vKind.x * smoothstep(.2, .55, vWorld.y + (mid.g - .5) * .3), steep * smoothstep(.12, .3, vWorld.y)), 0., 1.);
      float strata = texture(uPaint, vec2(p.x * laps(14.) + p.y * .09, vWorld.y * .5 + p.x * laps(7.))).r;
      vec3 stone = mix(vec3(.17, .135, .125), vec3(.5, .42, .335), smoothstep(.28, .72, strata * .65 + mid.r * .35));
      stone = mix(stone, vec3(.5, .33, .19), .45 * smoothstep(.5, .8, big.g));
      col = mix(col, stone * (.8 + .4 * fine.r), rock);

      // Snow caps cling to gentler faces.
      float cap = smoothstep(.82, 1.02, vWorld.y + (mid.g - .5) * .55 + (up - .6) * .7) * smoothstep(.3, .5, up + (fine.r - .5) * .22);
      col = mix(col, vec3(.72, .78, .86), max(cap * vKind.x, vKind.z * .35 * mid.g));
      diffuseColor.rgb = col;
      `,
      normal_fragment_maps: /* glsl */ `
      vec2 bump = vec2(paint(p + vec2(.017, 0.), 26.).r - mid.r, paint(p + vec2(0., .017), 26.).r - mid.r);
      normal = normalize(normal - (viewMatrix * vec4(bump.x, 0., bump.y, 0.)).xyz * (1.1 + 3. * rock));
      `,
      opaque_fragment: /* glsl */ `
      outgoingLight = remember(outgoingLight * cloudLight(p), p, 0.);
      outgoingLight = overlay(outgoingLight, p, 1. - .75 * rock);
      outgoingLight *= mix(.45, 1., smoothstep(.5, .68, knownAt(p)));
      #include <opaque_fragment>`,
    },
  });
}
