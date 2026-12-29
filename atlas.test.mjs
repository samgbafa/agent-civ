import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openAtlas } from './atlas.mjs';
import { demoState } from './public/demo.js';
import { route } from './public/motion.js';
import { oldGround, oldName, oldPath, placed } from './public/old-world.js';
import { COLS, NORTH, ROWS, WEST, center, disk, distance, findPath, generate, habitable, hexAt, isWater, key, neighbors, pack, passable, site, slot, unpack } from './public/world.js';

const fresh = generate();
const at = (q, r) => ({ q, r });
const name = (h) => key(h.q, h.r);
const fields = ({ terrain, relief, feature, river }) => ({ terrain, relief, feature, river });
const blank = () => ({ version: 1, explored: [], towns: [], units: [], finds: [], agents: {}, trades: [] });
const files = (state) => ({ load: () => structuredClone(state), save: (next) => { state = structuredClone(next); } });
const town = (id, q, r, improvements = [], governor = {}) => ({ id, q, r, founded: 1, improvements, governor });
const unit = (id, q, r, plan = null) => ({ id, q, r, path: null, plan, founding: null });

test('every Huge-map tile has one stable key and texture slot, including both poles and both sides of the wrap', () => {
  assert.deepEqual([COLS, ROWS, fresh.tiles.size], [106, 66, 6996]);
  for (const [i, h] of fresh.grid.entries()) {
    assert.equal(slot(h.q, h.r), i);
    assert.equal(slot(h.q + COLS, h.r), i);
    assert.equal(key(h.q - COLS, h.r), h.key);
    const { x, y } = center(h.q, h.r);
    assert.deepEqual(hexAt(x, y), at(h.q, h.r));
  }
  assert.equal(slot(0, NORTH - 1), -1);
  assert.equal(slot(0, NORTH + ROWS), -1);
  const sample = fresh.grid.filter((_, i) => i % 177 === 0 || i === fresh.grid.length - 1).map(name);
  assert.deepEqual(unpack(pack(sample)), sample);
  const r = 11, q = WEST - Math.floor(r / 2), a = at(q, r), b = at(q + COLS - 1, r);
  assert.equal(distance(a, b), 1);
  assert.ok(neighbors(a.q, a.r).some(([q, r]) => key(q, r) === name(b)));
  assert.ok([a, b].every((h) => passable(fresh.tiles.get(name(h)))));
  assert.deepEqual(findPath(fresh, a, b), [a, b]);
});

test('the existing towns and roads still share their old neighbours; a voyage crossing the cut is rerouted', () => {
  const a = town('forge', 51, 25, [{ id: 'farm', q: 50, r: 25 }]), b = town('brightwater', -6, 23);
  const east = at(35, 23), west = at(36, 23); // neighbouring deep ocean hexes on either side of the old cut
  const file = files({ ...blank(), towns: [a, b], units: [unit('ship', east.q, east.r, [east, west])],
    explored: ['16,16', '51,25', '35,23', '36,23'], trades: [{ from: a.id, to: b.id }] });
  const { store, world } = openAtlas(file), next = store.load(), [forge, brightwater] = next.towns;
  assert.deepEqual([forge.q, forge.r, forge.improvements[0].q, forge.improvements[0].r], [-13, 25, -14, 25]);
  assert.equal(distance(forge, brightwater), 7);
  assert.equal(distance(placed(52, 23), placed(-11, 23)), 1); // old edge between column 63 and 0
  assert.deepEqual(route(world, forge, brightwater), oldPath(forge, brightwater));
  const path = next.units[0].plan;
  assert.deepEqual(path[0], east);
  assert.deepEqual(path.at(-1), placed(west.q, west.r));
  assert.ok(path.length > 2 && path.every((h, i) => !i || distance(h, path[i - 1]) === 1));
  assert.deepEqual(fields(world.tiles.get('16,16')), fields(oldGround(16, 16)));
  store.save(next);
  assert.deepEqual(file.load().towns[0], a);
});

test('rollback hides expanded towns, finds, scouts, roads and buildings without losing them, and keeps both explorations', () => {
  const file = files(blank());
  const { world, store } = openAtlas(file), s = store.load();
  const shore = world.grid.find((t) => t.r < -5 && habitable(t));
  const outer = town('new', shore.q, shore.r);
  const newHarbor = world.grid.find((t) => oldGround(t.q, t.r)?.terrain === 'ocean' && habitable(t) &&
    disk(t.q, t.r, 3).some(([q, r]) => habitable(oldGround(q, r))));
  const [q, r] = disk(newHarbor.q, newHarbor.r, 3).find(([q, r]) => habitable(oldGround(q, r)) && habitable(world.tiles.get(key(q, r))));
  const old = town('old', q, r);
  const building = { id: 'harbor', q: newHarbor.q, r: newHarbor.r };
  old.improvements.push(building);
  s.towns.push(old, outer);
  s.finds.push({ id: 'find', q: shore.q, r: shore.r });
  s.units.push(unit('scout', shore.q, shore.r));
  s.agents.worker = { id: 'worker', town: outer.id, q: shore.q, r: shore.r };
  s.trades.push({ from: old.id, to: outer.id, at: 1 });
  s.explored.push(shore.key, newHarbor.key);
  store.save(s);

  const during = file.load();
  assert.deepEqual(during.towns.map((t) => [t.id, t.improvements.length]), [['old', 0]]);
  assert.deepEqual([during.finds, during.units, during.trades, during.agents, during.explored], [[], [], [], {}, []]);
  const seenOld = '16,16';
  during.explored.push(seenOld);
  during.towns[0].name = 'Renamed in the old app';
  file.save(during);
  const again = openAtlas(file), restored = again.store.load();
  assert.deepEqual(restored.explored.sort(), [...s.explored, seenOld].sort());
  assert.deepEqual(fields(again.world.tiles.get(newHarbor.key)), fields(newHarbor));
  assert.deepEqual(fields(again.world.tiles.get(seenOld)), fields(oldGround(16, 16)));
  assert.deepEqual(restored.towns[0], { ...old, name: 'Renamed in the old app' });
  assert.deepEqual([restored.towns[1], restored.finds, restored.units, restored.agents, restored.trades], [outer, s.finds, s.units, s.agents, s.trades]);
});

test('the version before finds only faces that it knows, and the real ones come back, unless the player chose another meanwhile', () => {
  const file = files(blank()), { world, store } = openAtlas(file), s = store.load();
  const both = world.grid.filter((t) => habitable(t) && world.heritage[slot(t.q, t.r)] && habitable(oldGround(t.q, t.r)));
  const far = world.grid.filter((t) => t.r < -5 && habitable(t)); // only on the Huge map, so in `beyond`
  const governor = (name, face) => ({ name, face });
  s.towns.push(town('near', both[0].q, both[0].r, [], governor('Bram', 'portrait1')), town('changed', both[90].q, both[90].r, [], governor('Orla', 'portrait2')),
    town('old', both[180].q, both[180].r, [], governor('Toren', 'moustache')), town('far', far[0].q, far[0].r, [], governor('Kell', 'portrait3')));
  for (const [id, h] of [['wagon', both[0]], ['far wagon', far[0]]])
    s.units.push({ ...unit(id, h.q, h.r), founding: town(id, h.q, h.r, [], governor('Verin', 'portrait5')) });
  s.advisors = [{ id: 'a', agent: governor('Quill', 'portrait2') }]; // of whom that version knows nothing
  store.save(s);
  assert.deepEqual(s.towns.map((t) => t.governor.face), ['portrait1', 'portrait2', 'moustache', 'portrait3'], 'saving changes nothing in the game');

  const during = file.load(), towns = [...during.towns, ...during.beyond.towns], units = [...during.units, ...during.beyond.units];
  assert.deepEqual([during.beyond.towns.length, during.beyond.units.length], [1, 1]);
  const sixteen = ['afro', 'moustache', 'scarf', 'redbeard', 'bob', 'crop', 'bun', 'curls', 'spectacles', 'topknot', 'braid', 'tousled', 'crown', 'turban', 'brim', 'elder'];
  for (const t of [...towns, ...units.map((u) => u.founding)]) assert.ok(sixteen.includes(t.governor.face), t.id);
  towns.find((t) => t.id === 'changed').governor.face = 'scarf';
  file.save(during);
  const back = openAtlas(file).store.load();
  assert.deepEqual(Object.fromEntries(back.towns.map((t) => [t.id, t.governor])), {
    near: governor('Bram', 'portrait1'), changed: governor('Orla', 'scarf'), old: governor('Toren', 'moustache'), far: governor('Kell', 'portrait3'),
  });
  assert.deepEqual(back.units.map((u) => u.founding.governor), [governor('Verin', 'portrait5'), governor('Verin', 'portrait5')]);
  assert.deepEqual(back.advisors, s.advisors);
});

test('returning from rollback preserves new foundations on surveyed water and finds a landing for stranded units', () => {
  const submerged = fresh.grid.filter((h) => isWater(h) && habitable(oldGround(h.q, h.r)));
  const camp = fresh.tiles.get('19,6');
  assert.ok(submerged.includes(camp), 'the review site is land in the old map and water in Huge');
  const building = submerged.find((h) => h !== camp && distance(h, camp) <= 3);
  const landing = ([q, r]) => habitable(oldGround(q, r)) && habitable(fresh.tiles.get(key(q, r)));
  const shore = submerged.find((h) => distance(h, camp) > 4 && neighbors(h.q, h.r).some(landing));
  const to = at(...neighbors(shore.q, shore.r).find(landing));
  const old = (h) => oldName(h.q, h.r);
  const oldKey = (h) => { const { q, r } = old(h); return `${q},${r}`; };

  const file = files({ ...blank(), beyond: { explored: pack(submerged.map(name)) } });
  const during = file.load(); // The previous version surveys the same place as dry land and builds there.
  during.towns.push({ ...town('camp', camp.q, camp.r), ...old(camp), improvements: [{ id: 'library', ...old(building) }] });
  during.units.push({ ...unit('scout', shore.q, shore.r, [old(shore), old(to)]), ...old(shore), path: [old(shore)] });
  during.explored.push(oldKey(camp), oldKey(building), oldKey(shore));
  file.save(during);

  const first = openAtlas(file), next = first.store.load();
  const placedTown = next.towns[0];
  assert.deepEqual([placedTown.id, name(placedTown), name(placedTown.improvements[0])], ['camp', camp.key, building.key]);
  for (const h of [camp, building]) assert.deepEqual(fields(first.world.tiles.get(h.key)), fields(oldGround(h.q, h.r)));
  assert.deepEqual(fields(first.world.tiles.get(shore.key)), fields(shore));
  const [scout] = next.units;
  assert.equal(scout.id, 'scout');
  assert.ok(habitable(first.world.tiles.get(name(scout))));
  assert.equal(distance(scout, shore), 1);
  assert.equal(scout.path, null);
  if (name(scout) !== name(to)) {
    assert.equal(name(scout.plan[0]), name(scout));
    assert.equal(name(scout.plan.at(-1)), name(to));
  }

  first.store.save(next);
  const again = openAtlas(file);
  for (const h of [camp, building, shore]) assert.deepEqual(fields(again.world.tiles.get(h.key)), fields(first.world.tiles.get(h.key)));
  assert.deepEqual(new Set(again.store.load().explored), new Set(next.explored));
  assert.deepEqual(again.store.load().towns, next.towns);
  assert.deepEqual(again.store.load().units, next.units);
});

test('fresh and demo maps have a majority of land and at least forty good, well-spaced sites', () => {
  const land = fresh.grid.filter((t) => !isWater(t));
  assert.ok(land.length / fresh.grid.length >= 0.55 && land.length / fresh.grid.length <= 0.60);
  const spots = [];
  for (const { h } of land.map((h) => ({ h, ...site(fresh, [], h) })).filter((s) => s.stars >= 2).sort((a, b) => b.score - a.score))
    if (spots.every((o) => distance(o, h) >= 6)) spots.push(h);
  assert.ok(spots.length >= 40, `only ${spots.length} good sites`);
  assert.ok(demoState(1, fresh).towns.every((t) => habitable(fresh.tiles.get(name(t)))));
});
