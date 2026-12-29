// world.json keeps the old projection at the top level and the rest under `beyond`. The 64-column app ignores that
// property but writes it back, while saving its own changes to the top level. Neither app needs a second save file.
// The faces of governors that older versions do not know go the same way: packed and unpacked in people.js.
import { oldGround, oldName, oldPath, oldRivers, placed } from "./public/old-world.js";
import { packed, unpacked } from "./public/people.js";
import { TOWN_RADIUS, disk, distance, findPath, generate, habitable, key, neighbors, pack, parse, passable, slot, unpack } from "./public/world.js";

const hex = (k) => {
  const [q, r] = parse(k);
  return { q, r };
};
const keyOf = ({ q, r }) => key(q, r);
const wayOf = (u) => [...(u.path ?? []), ...(u.plan ?? [])];
const places = (t) => [t, ...t.improvements, ...(t.find ? [t.find] : [])];
const adjacent = (path) => path.every((h, i) => !i || distance(path[i - 1], h) === 1);
const townsWithWagons = (s) => [...s.towns, ...s.units.flatMap((u) => u.founding ?? [])];
const divide = (all, test) => [all.filter(test), all.filter((x) => !test(x))];

export function openAtlas(store) {
  const file = store.load(), legacyUnits = file?.units?.length ?? 0;
  const { state, land, newer } = file?.version === 1 ? unfold(file) : { state: file, land: "" };
  let world = generate(land);
  if (state?.version === 1) {
    world = shoreUp(state, world);
    mend(state, world, legacyUnits);
    for (const t of townsWithWagons(state)) unpacked(t.governor);
    for (const f of state.finds) if (f.founding) unpacked(f.founding.governor);
  }

  const shared = (h) => world.heritage[slot(h.q, h.r)];
  // If the old world can show a structure, keep it in its own records, even if its surroundings differ. It then
  // knows the spot is occupied during a rollback. A structure hidden from it has no buildable spot there to collide with.
  const structure = ({ q, r }) => habitable(oldGround(q, r));
  const named = (h) => {
    const old = oldName(h.q, h.r);
    return old.q === h.q ? h : { ...h, q: old.q };
  };
  let count = -1, explored, unseen;
  function chart(state) {
    if (count === state.explored.length) return;
    count = state.explored.length; // revealed tiles only accumulate
    explored = [];
    const rest = [];
    for (const k of state.explored) {
      const h = hex(k), old = shared(h) && oldName(h.q, h.r);
      if (old) explored.push(old.q + "," + old.r);
      // A foundation may make a surveyed Huge hex visible in both maps. Keep its Huge survey as well.
      if (!old || newer?.has(k)) rest.push(k);
    }
    unseen = rest.length ? pack(rest) : undefined;
  }
  const plain = (t) => ({ ...t, governor: packed(t.governor) });
  const plainFind = (f) => f.founding ? { ...f, founding: plain(f.founding) } : f;
  function fold(state) {
    chart(state);
    const [towns, farTowns] = divide(state.towns, structure), [finds, farFinds] = divide(state.finds, structure);
    const [units, farUnits] = divide(state.units, (u) => shared(u) && wayOf(u).every(shared) &&
      (!u.founding || (structure(u.founding) && (!u.founding.find || structure(u.founding.find)))));
    const far = new Set(farTowns.map((t) => t.id));
    const [trades, farTrades] = divide(state.trades, (t) => !far.has(t.from) && !far.has(t.to));
    const improvements = {}, agents = {}, farAgents = {};
    const town = (t) => {
      const [near, far] = divide(t.improvements, structure);
      if (far.length) improvements[t.id] = far;
      return { ...named(plain(t)), improvements: near.map(named), ...(t.find && { find: named(t.find) }) };
    };
    for (const [id, a] of Object.entries(state.agents)) {
      if (!far.has(a.town) && oldName(a.q, a.r)) agents[id] = named(a);
      else farAgents[id] = a;
    }
    const nearTowns = towns.map(town), nearUnits = units.map((u) => ({
      ...named(u), path: u.path?.map(named) ?? null, plan: u.plan?.map(named) ?? null, founding: u.founding && town(u.founding),
    }));
    const beyond = {
      land: world.land || undefined, explored: unseen,
      towns: farTowns.length ? farTowns.map(plain) : undefined,
      units: farUnits.length ? farUnits.map((u) => (u.founding ? { ...u, founding: plain(u.founding) } : u)) : undefined,
      finds: farFinds.length ? farFinds.map(plainFind) : undefined, trades: farTrades.length ? farTrades : undefined,
      agents: Object.keys(farAgents).length ? farAgents : undefined,
      improvements: Object.keys(improvements).length ? improvements : undefined,
    };
    return { ...state, explored, trades, towns: nearTowns, finds: finds.map((f) => named(plainFind(f))), units: nearUnits, agents, beyond };
  }

  return {
    world,
    store: {
      ...store,
      load: (name) => name ? store.load(name) : state,
      save: (state, ...options) => store.save(fold(state), ...options),
    },
  };
}

/** Put old coordinates onto today's cylinder and pin old terrain that someone has seen, used or travelled through. */
function unfold({ beyond, ...saved }) {
  const state = { finds: [], agents: {}, trades: [], ...saved }; // store.load returns a fresh object
  const legacyTowns = townsWithWagons(state);
  const move = (h) => Object.assign(h, placed(h.q, h.r));
  for (const t of legacyTowns) places(t).forEach(move);
  Object.values(state.agents).forEach(move);
  state.finds.forEach(move);
  for (const u of state.units) [u, ...wayOf(u)].forEach(move);

  const older = state.explored.map((k) => keyOf(move(hex(k))));
  const newer = new Set(beyond?.explored ? unpack(beyond.explored) : []);
  state.explored = [...new Set([...older, ...newer])];
  const keep = new Set(beyond?.land ? unpack(beyond.land) : []);
  const wants = (q, r) => {
    const old = oldGround(q, r);
    if (old && !old.kept) {
      const k = key(q, r);
      if (!newer.has(k)) keep.add(k);
    }
  };
  for (const k of older) {
    const [q, r] = parse(k);
    if (newer.has(k)) continue;
    wants(q, r);
    const old = oldGround(q, r);
    // The hexes touching a surveyed coast also define its shoreline.
    if (old?.terrain === "coast" || old?.terrain === "lake") for (const h of neighbors(q, r)) wants(...h);
  }
  for (const h of [...legacyTowns.flatMap(places), ...Object.values(state.agents), ...state.finds, ...state.units.flatMap((u) => [u, ...wayOf(u)])]) {
    // After rollback, a place already seen in the expanded world does not turn back into old ground.
    if (newer.has(keyOf(h))) continue;
    const radius = legacyTowns.includes(h) || state.finds.includes(h) ? TOWN_RADIUS : 1;
    for (const tile of disk(h.q, h.r, radius)) wants(...tile);
  }
  if (!beyond) {
    const towns = new Map(state.towns.map((t) => [t.id, t])), roads = new Set();
    const keepRoad = (a, b) => {
      if (!a || !b) return;
      const id = [keyOf(a), keyOf(b)].sort().join(">");
      if (roads.has(id)) return;
      roads.add(id);
      const path = oldPath(a, b);
      if (path && adjacent(path)) for (const h of path) for (const tile of disk(h.q, h.r, 1)) wants(...tile);
    };
    for (const t of state.trades) keepRoad(towns.get(t.from), towns.get(t.to));
    for (const a of Object.values(state.agents)) keepRoad(towns.get(a.town), a);
  }
  // A preserved river does not suddenly lose its source or its mouth at the edge of the explored land.
  const rivers = oldRivers();
  for (const path of rivers) {
    if (path.some((h) => keep.has(keyOf(h)) || oldGround(h.q, h.r)?.kept)) for (const h of path) wants(h.q, h.r);
  }

  if (beyond?.towns) state.towns = [...state.towns, ...beyond.towns].sort((a, b) => a.founded - b.founded);
  if (beyond?.units) state.units.push(...beyond.units);
  if (beyond?.finds) state.finds.push(...beyond.finds);
  if (beyond?.trades) state.trades = [...state.trades, ...beyond.trades].sort((a, b) => a.at - b.at);
  Object.assign(state.agents, beyond?.agents);
  for (const t of legacyTowns) if (beyond?.improvements?.[t.id]) {
    t.improvements = [...t.improvements, ...beyond.improvements[t.id]];
  }
  return { state, land: keep.size ? pack(keep) : "", newer };
}

/** Old-version construction outranks the newer survey, but only where ground is needed to keep it standing. */
function shoreUp(state, world) {
  let keep;
  const ground = (h) => {
    const k = keyOf(h);
    if (!habitable(world.tiles.get(k)) && habitable(oldGround(h.q, h.r))) {
      keep ??= new Set(unpack(world.land));
      keep.add(k);
    }
  };
  for (const t of townsWithWagons(state)) {
    ground(t);
    t.improvements.forEach(ground);
  }
  return keep ? generate(pack(keep)) : world;
}

/** Find the closest usable landing by wrapped hex distance, with grid order breaking ties. */
function landNear(world, unit) {
  let best, far = Infinity;
  for (const h of world.grid) {
    if (!habitable(h)) continue;
    const d = distance(unit, h);
    if (d < far) {
      best = h;
      far = d;
      if (d === 1) break;
    }
  }
  return best;
}

/** Repair stranded land pieces and routes across the cut, without moving boats already at sea. */
function mend(state, world, legacyUnits) {
  const broken = (path) => path && (!adjacent(path) || path.some((h) => !passable(world.tiles.get(keyOf(h)))));
  for (const [i, u] of state.units.entries()) {
    const here = world.tiles.get(keyOf(u));
    const stranded = !passable(here) || (i < legacyUnits && !habitable(here) && habitable(oldGround(u.q, u.r)));
    if (stranded) {
      const { q, r } = landNear(world, u);
      Object.assign(u, { q, r, path: null });
    } else if (broken(u.path)) u.path = null;
    if (u.plan && (stranded || broken(u.plan))) u.plan = findPath(world, u, u.plan.at(-1));
    if (u.plan?.length < 2) u.plan = null;
  }
}
