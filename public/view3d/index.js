// The tabletop view of the world. See docs/CONTRACT.md for the interface.
import * as THREE from "../vendor/three.js";
import { FIND_COLOR, NORTH, WIDTH, borders, center, column, findLand, grown, hexAt, key, nearX, parse, slot } from "../world.js";
import { shapeOf } from "../city.js";
import { TRADE_ACTIVE_MS, cityRoutes, movers, tradeRoutes } from "../motion.js";
import { visible } from "../rules.js";
import { mapStyle } from "../strategic/map-style.js";
import { knownFrame } from "../map-overview.js";
import { createCamera } from "./camera.js";
import { createMarkers } from "./markers.js";
import { createParchment } from "./parchment.js";
import { createPlants } from "./plants.js";
import { createRivers, createRoads } from "./lines.js";
import { SHEET, createUniforms } from "./shared.js";
import { createTerrain } from "./terrain.js";
import { createWater } from "./water.js";
import { animateModel, buildCityState, buildImprovement, buildTown, buildUnit } from "./models.js";

const HAZE = "#dccfae";
const SUN = new THREE.Vector3(-0.74, 0.86, -0.3).normalize();
/** Where pieces stand on a tile that already holds a building. */
const BESIDE = [[0.5, 0.56], [-0.5, 0.56], [0.76, 0.05], [-0.76, 0.05], [0, 0.78]];
const townSize = (town) => {
  const built = grown(town);
  return built >= 12 ? 5 : built >= 8 ? 4 : built >= 4 ? 3 : built >= 1 ? 2 : 1;
};
const seedOf = (id) => [...id].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0, 7) >>> 0;

export function createView(container, world, handlers) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;user-select:none;-webkit-user-select:none;outline:none";
  container.append(canvas);

  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(HAZE);
  scene.fog = new THREE.Fog(HAZE, 1, 2);

  const sun = new THREE.DirectionalLight("#ffe6bd", 3.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 2.5;
  const fill = new THREE.DirectionalLight("#cfe0ff", 0.55);
  fill.position.set(0.5, 0.6, 1);
  scene.add(sun, sun.target, fill, new THREE.HemisphereLight("#cfe3ff", "#9a8258", 1.55));

  const uniforms = createUniforms();
  let style = mapStyle({ id: "today" }), ownerKeys = null, mistKeys = null;
  const parchment = createParchment(uniforms);
  const terrain = createTerrain(world, uniforms);
  const water = createWater(uniforms, SUN);
  const plants = createPlants(world, terrain, uniforms);
  const rivers = createRivers(terrain, uniforms);
  const roads = createRoads(terrain, uniforms);
  const surfaceAt = (x, y) => (parchment.covers(x, y) ? SHEET : Math.max(0, terrain.heightAt(x, y)));
  const markers = createMarkers(surfaceAt);
  scene.add(terrain.group, water, plants.group, rivers.mesh, roads.mesh, parchment.mesh, markers.group);

  let state = null, selected = null;
  let draped = -1, lastDrape = 0;
  let dirty = true; // new state or a pointer change needs a frame even while the tabletop is resting
  const signs = {};
  const built = new Map();   // buildings by id: { object, sign, x, y, status }
  const pieces = new Map();  // moving pieces by id: { object, sign, x, y, turn, mover }
  let taken = new Map();     // built tiles, with the radius each needs clear of trees
  let width = 1, height = 1, ratio = Math.min(devicePixelRatio, 2), slowness = 16;

  /** Runs f when the sign under a name differs from last time. */
  const changed = (name, sign) => signs[name] !== sign && ((signs[name] = sign), true);
  // Copies of a model share their geometry, so only the copy goes.
  const discard = (entry) => scene.remove(entry.object);
  /** Puts a model on the map. Small moving parts cast no shadow, which halves their cost. */
  function stage(object) {
    object.traverse((o) => {
      if (!o.castShadow) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      o.castShadow = o.geometry.boundingSphere.radius > 0.24;
    });
    scene.add(object);
    return object;
  }

  const hexUniform = (uniform, hex) =>
    hex ? uniform.value.set(column(hex.q, hex.r), hex.r - NORTH, 1) : uniform.value.setZ(0);

  function paintOwners() {
    const { image } = uniforms.uOwner.value;
    image.data.fill(0);
    const paints = new Map([...state.towns, ...state.cities, ...state.finds].map((t, i) => [t.id, [...new THREE.Color(t.color ?? FIND_COLOR).toArray(), (i + 1) / 255]]));
    ownerKeys = borders(world, state.towns, state.cities);
    for (const [k, id] of [...findLand(world, state.towns, state.finds, state.cities), ...ownerKeys]) {
      const t = world.tiles.get(k);
      if (t) image.data.set(paints.get(id).map((v) => Math.round(v * 255)), slot(t.q, t.r) * 4);
    }
    uniforms.uOwner.value.needsUpdate = true;
    paintMist();
  }

  function paintMist() {
    if (!style.terrain || !ownerKeys || ownerKeys === mistKeys) return;
    parchment.setOwners(ownerKeys.keys());
    mistKeys = ownerKeys;
  }

  function setLook(look) {
    const next = mapStyle(look);
    if (style === next) return;
    style = next;
    eye.limitTo(style.frameKnown ? knownFrame(state?.explored, world.start) : null);
    const { terrain: paper } = style;
    scene.background.set(paper?.page ?? HAZE);
    scene.fog.color.copy(scene.background);
    uniforms.uPage.value.copy(scene.background).convertLinearToSRGB();
    uniforms.uMist.value = paper?.fade ?? 0;
    uniforms.uNight.value = paper?.shade ? 0.76 : 1;
    paintMist();
    dirty = true;
  }

  function raise(id, sign, spot, status, build) {
    const old = built.get(id);
    if (old?.sign === sign) return void (old.status = status);
    if (old) discard(old);
    const object = stage(build());
    built.set(id, { object, sign, ...center(spot.q, spot.r), status });
  }

  function setState(next) {
    dirty = true;
    if (next.explored !== state?.explored && style.frameKnown) eye.limitTo(knownFrame(next.explored, world.start));
    state = next;
    const ground = [], live = new Set();
    for (const t of state.towns) {
      ground.push([t.id, t.q, t.r, t.color]);
      live.add(t.id);
      const size = townSize(t);
      raise(t.id, [t.q, t.r, t.color, size].join(), t, t.governor.status, () => buildTown({ color: t.color, size, seed: seedOf(t.id) }));
      for (const i of t.improvements) {
        ground.push([i.id, i.q, i.r, i.status === "done"]);
        live.add(i.id);
        raise(i.id, [i.q, i.r, i.kind, i.status, i.level, t.color].join(), i, i.status,
          () => buildImprovement({ kind: i.kind, status: i.status, level: i.level, color: t.color, seed: seedOf(i.id) }));
      }
    }
    for (const c of state.cities) {
      ground.push([c.id, c.q, c.r]);
      live.add(c.id);
      raise(c.id, [c.q, c.r].join(), c, "idle", () => buildCityState(shapeOf(c)));
    }
    // A staked-out plot marks a find with a site.
    for (const f of state.finds) {
      if (f.prepared?.blocked) continue;
      ground.push([f.id, f.q, f.r]);
      live.add(f.id);
      raise(f.id, [f.q, f.r].join(), f, "planned", () => buildImprovement({ kind: "observatory", status: "planned", level: 1, color: FIND_COLOR, seed: seedOf(f.id) }));
    }
    for (const [id, entry] of built)
      if (!live.has(id)) {
        discard(entry);
        built.delete(id);
      }

    const routes = tradeRoutes(state, world).filter((r) => r.path?.length > 1)
      .map((r) => ({ id: r.id, path: r.path, busy: Date.now() - r.last < TRADE_ACTIVE_MS }))
      .concat(cityRoutes(state, world).filter((r) => r.path?.length > 1).map((r) => ({ id: r.city.id, path: r.path, busy: false })));
    const moreKnown = changed("explored", state.explored.length);
    const sightMoved = changed("sight", [...state.towns, ...state.units].map((p) => [p.type, p.q, p.r]).join());
    const groundMoved = changed("ground", ground.join());
    if (moreKnown) terrain.setExplored(state.explored);
    if (moreKnown || sightMoved) parchment.setFog(moreKnown && state.explored, sightMoved && visible(world, state));
    if (groundMoved) {
      const open = new Map(state.finds.filter((f) => !f.prepared?.blocked).map((f) => [key(f.q, f.r), 0.66]));
      for (const t of state.towns) {
        for (const i of t.improvements) open.set(key(i.q, i.r), 0.66);
        open.set(key(t.q, t.r), 1);
      }
      for (const c of state.cities) open.set(key(c.q, c.r), 0.95);
      taken = open;
      if (terrain.level(new Set(taken.keys()))) draped = -1;
      paintOwners();
    }
    if (moreKnown || groundMoved || sightMoved)
      plants.setGround(state.explored, new Map([...state.units.map((u) => [key(u.q, u.r), 0.42]), ...taken]));
    if (changed("routes", routes.map((r) => r.id + r.busy + r.path.length).join()) || groundMoved) roads.drape(routes);
    if (changed("plans", JSON.stringify(state.units.map((u) => [u.id, u.plan, !!u.founding])))) markers.setPlans(state.units);
  }

  function setSelection(next) {
    dirty = true;
    selected = next.moverId;
    hexUniform(uniforms.uSelected, next.moverId ? null : next.hex);
    hexUniform(uniforms.uBad, next.bad);
    const { image } = uniforms.uTargets.value;
    image.data.fill(0);
    const mark = (q, r, v) => (image.data[slot(q, r)] = v);
    for (const k of next.targets || []) mark(...parse(k), 255);
    for (const s of next.sites || []) mark(...parse(key(s.q, s.r)), 128);
    uniforms.uTargets.value.needsUpdate = true;
    markers.setSelection(next, state?.units || []);
  }

  const point = new THREE.Vector3();
  function projectPoint(x, y, lift = 0) {
    point.set(nearX(x, eye.view.x), surfaceAt(x, y) + lift, y).project(eye.camera);
    const px = ((point.x + 1) / 2) * width, py = ((1 - point.y) / 2) * height;
    return { x: px, y: py, visible: point.z < 1 && px >= 0 && py >= 0 && px <= width && py <= height };
  }
  /** The hex and the piece under a pixel. */
  function pick(px, py) {
    let mover = null, best = Math.max(22, (width / eye.view.span) * 0.5);
    for (const p of pieces.values()) {
      const at = projectPoint(p.x, p.y, 0.3), d = Math.hypot(at.x - px, at.y - py);
      if (d < best) [best, mover] = [d, p.mover];
    }
    const d = eye.through(px, py), from = eye.camera.position;
    if (d.y > -0.05) return { hex: null, mover };
    const step = 0.06;
    let t = (2.1 - from.y) / d.y;
    while (from.y + d.y * t > surfaceAt(from.x + d.x * t, from.z + d.z * t)) t += step;
    for (let k = step / 2; k > 0.002; k /= 2) t += from.y + d.y * t > surfaceAt(from.x + d.x * t, from.z + d.z * t) ? k : -k;
    const hex = hexAt(from.x + d.x * t, from.z + d.z * t);
    return { hex: world.tiles.has(key(hex.q, hex.r)) ? hex : null, mover };
  }

  const eye = createCamera(canvas, {
    calm,
    onClick(x, y) {
      const { hex, mover } = pick(x, y);
      if (hex) handlers.onPick(hex, mover);
    },
    onCommand(x, y) {
      const { hex } = pick(x, y);
      if (hex) handlers.onCommand(hex);
    },
    onHover(at) {
      const { hex, mover } = at ? pick(at.x, at.y) : { hex: null, mover: null };
      canvas.style.cursor = mover ? "pointer" : "default";
      hexUniform(uniforms.uHover, hex);
      const sign = at ? [at.x, at.y, hex && key(hex.q, hex.r), mover?.id].join() : "";
      if (changed("hover", sign)) {
        dirty = true;
        handlers.onHover(hex, mover, at || { x: 0, y: 0 });
      }
    },
  });
  if (world.start) eye.set({ ...center(world.start.q, world.start.r), span: 26 }, false);

  function movePieces(time, dt, zoom) {
    const crowd = new Map(), live = new Set();
    for (const m of movers(state, world, Date.now())) {
      live.add(m.id);
      const type = m.afloat ? "boat" : m.type === "envoy" ? "trader" : m.type, sign = [type, m.color, m.kind].join();
      let p = pieces.get(m.id);
      const fresh = !p;
      if (p?.sign !== sign) {
        if (p) discard(p);
        const object = stage(buildUnit({ type, color: m.color, kind: m.kind, cargo: m.type === "envoy" ? "trader" : m.type }));
        p = { x: m.x, y: m.y, turn: 0, ...p, object, sign };
        pieces.set(m.id, p);
      }
      p.mover = m;
      let { x, y } = m;
      const home = key(m.q, m.r);
      if (!m.moving && m.type !== "trader") {
        const n = crowd.get(home) || 0, [dx, dy] = BESIDE[n % BESIDE.length];
        crowd.set(home, n + 1);
        if (taken.has(home) || n) [x, y] = [x + dx, y + dy];
      }
      const ease = fresh ? 1 : 1 - Math.exp(-dt * 7);
      p.x = nearX(p.x, x);
      p.x += (x - p.x) * ease;
      p.y += (y - p.y) * ease;
      const turn = Math.atan2(Math.cos(m.heading), Math.sin(m.heading));
      p.turn += Math.atan2(Math.sin(turn - p.turn), Math.cos(turn - p.turn)) * ease;
      // Pieces come out of a town's gates and vanish into them.
      let shown = 1;
      if (m.moving || m.type === "trader")
        for (const t of m.type === "envoy" ? [...state.towns, m.ref.city] : state.towns) {
          const c = center(t.q, t.r);
          shown = Math.min(shown, THREE.MathUtils.smoothstep(Math.hypot(nearX(c.x, p.x) - p.x, c.y - p.y), 0.35, 0.95));
        }
      const { object } = p;
      object.visible = shown > 0.02;
      object.position.set(nearX(p.x, eye.view.x), m.afloat ? 0 : surfaceAt(p.x, p.y), p.y);
      object.rotation.y = p.turn;
      object.scale.setScalar(Math.max(0.02, shown) * Math.min(1.75, 0.85 + 0.28 * zoom));
      animateModel(object, time, { moving: m.moving, status: m.status });
    }
    for (const [id, p] of pieces)
      if (!live.has(id)) {
        discard(p);
        pieces.delete(id);
      }
    const chosen = pieces.get(selected);
    if (chosen) uniforms.uUnit.value.set(chosen.x, chosen.y, 1);
    else uniforms.uUnit.value.z = 0;
  }

  /** How far from the centre of the view the ground is still on screen. */
  function reach() {
    let far = 0;
    for (const [px, py] of [[0, 0], [width, 0], [0, height], [width, height]]) {
      const d = eye.through(px, py), t = -eye.camera.position.y / Math.min(d.y, -0.1);
      far = Math.max(far, Math.hypot(eye.camera.position.x + d.x * t - eye.view.x, eye.camera.position.z + d.z * t - eye.view.y));
    }
    return Math.min(far, WIDTH / 2);
  }
  const lightView = new THREE.Matrix4().lookAt(SUN, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  const lightWorld = lightView.clone().invert();
  function moveSun(radius) {
    const c = sun.shadow.camera, size = Math.ceil(radius / 4) * 4;
    if (c.right !== size) {
      Object.assign(c, { left: -size, right: size, top: size, bottom: -size, near: 1, far: size * 2 + 90 });
      c.updateProjectionMatrix();
    }
    // Move in whole shadow texels, or edges crawl while panning.
    const texel = (size * 2) / sun.shadow.mapSize.x;
    point.set(eye.view.x, 0, eye.view.y).applyMatrix4(lightWorld);
    point.x = Math.round(point.x / texel) * texel;
    point.y = Math.round(point.y / texel) * texel;
    sun.target.position.copy(point.applyMatrix4(lightView));
    sun.position.copy(sun.target.position).addScaledVector(SUN, size + 40);
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    [width, height] = [w, h];
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    eye.resize(w, h);
  }
  /** Trades sharpness for speed when frames stay slow, and takes it back when they are quick. */
  function adapt(ms) {
    // Limit the influence of a pause without ignoring repeated very slow frames.
    slowness += (Math.min(ms, 100) - slowness) * 0.04;
    const best = Math.min(devicePixelRatio, 2);
    const next = slowness > 26 ? ratio * 0.85 : slowness < 17.5 && ratio < best ? ratio * 1.1 : ratio;
    const limited = Math.min(best, Math.max(0.75, next));
    if (Math.abs(limited - ratio) < 0.02) return;
    ratio = limited;
    slowness = 21;
    resize();
  }

  const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), sphere = new THREE.Sphere();
  const inView = (x, y, radius) => {
    sphere.center.set(x, 0.4, y);
    sphere.radius = radius;
    return frustum.intersectsSphere(sphere);
  };
  renderer.shadowMap.autoUpdate = false;
  let frame = 0, last = 0, movedAt = 0, shadeAt = 0, filling = false, wasActive = false, past = "";
  function draw(now) {
    frame = requestAnimationFrame(draw);
    const ms = last ? now - last : 16, dt = Math.min(0.1, ms / 1000), time = calm ? 0 : (now / 1000) % 3600;
    eye.update(dt);
    const { x, y, span } = eye.view, { distance } = eye.camera.userData;
    const mark = [x, y, span, width, height, ratio].join(), moved = mark !== past;
    const active = dirty || moved || filling;
    // The diorama still has wind and waves when nobody is using it, but it does not need 60 paints a second.
    if (!active && ms < 64) return;
    if (active && wasActive) adapt(ms);
    wasActive = active;
    dirty = false;
    last = now;
    past = mark;
    if (moved) {
      movedAt = now;
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(eye.camera.projectionMatrix, eye.camera.matrixWorldInverse));
    }
    const radius = reach();
    uniforms.uTime.value = time;
    uniforms.uPixel.value = span / width / ratio;
    uniforms.uCameraX.value = x;
    scene.fog.near = distance * 1.02;
    scene.fog.far = distance * 2.7;
    if (active) filling = terrain.work(x, y, (width * ratio) / span, inView, now - movedAt >= 120);
    if (draped !== terrain.cuts() && (draped < 0 || !filling || now - lastDrape > 350)) {
      rivers.drape();
      draped = terrain.cuts();
      lastDrape = now;
    }
    const overview = span > WIDTH * 0.57;
    plants.follow(x, y, span, inView, overview);
    parchment.update(calm ? 1 : dt);
    water.position.x = parchment.mesh.position.x = x;
    moveSun(radius);
    renderer.shadowMap.needsUpdate = !overview && (active || now - shadeAt > 250);
    if (renderer.shadowMap.needsUpdate) shadeAt = now;
    for (const b of built.values()) {
      b.object.position.set(nearX(b.x, x), Math.max(0, terrain.heightAt(b.x, b.y)), b.y);
      animateModel(b.object, time, { moving: false, status: b.status });
    }
    // Pieces and markers grow as the map shrinks, so they stay readable on any screen.
    const zoom = Math.min(2.6, Math.max(0.85, (span / width) * 55));
    if (state) movePieces(time, dt, zoom);
    markers.update(time, x, zoom);
    renderer.render(scene, eye.camera);
    handlers.onFrame();
  }

  const watcher = new ResizeObserver(resize);
  watcher.observe(container);
  resize();

  const stop = () => {
    cancelAnimationFrame(frame);
    frame = last = 0;
  };
  return {
    setLook, setState, setSelection, projectPoint,
    project(q, r, lift) {
      const c = center(q, r);
      return projectPoint(c.x, c.y, lift);
    },
    getCamera: () => ({ ...eye.view }),
    fitWorld: (x, top) => eye.fitWorld(x, top),
    setCamera: (camera, { animate = true } = {}) => eye.set(camera, animate),
    zoomBy: eye.zoomBy,
    start() {
      if (!frame) frame = requestAnimationFrame(draw);
    },
    stop,
    destroy() {
      stop();
      watcher.disconnect();
      eye.destroy();
      terrain.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
      for (const u of Object.values(uniforms)) u.value?.isTexture && u.value.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
