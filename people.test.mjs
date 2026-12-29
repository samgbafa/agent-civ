import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADVISORS, FACES, NAME, PEOPLE, appoint, faceOfAdvisor, packed, unpacked } from './public/people.js';
import { FACE_IDS, MOODS, portrait } from './public/hud/portraits.js';

const crowd = (count) => {
  const all = [];
  for (let n = 0; n < count; n++) appoint(all[n] = {}, all.slice(0, n), 'town-' + n);
  return all;
};

/** The names and faces that towns got before the additional portraits. */
const BEFORE = {
  afro: 'Imani', moustache: 'Toren', scarf: 'Leila', redbeard: 'Angus', bob: 'Hana', crop: 'Kofi', bun: 'Maeve', curls: 'Mateo',
  spectacles: 'Edith', topknot: 'Kenji', braid: 'Priya', tousled: 'Emil', crown: 'Freya', turban: 'Kiran', brim: 'Carmen', elder: 'Ezra',
};

test('there are names for 24 towns, each one is its own, can be typed, and does not reuse a reserved name', () => {
  const names = PEOPLE.map((p) => p.name);
  assert.ok(names.length >= 24);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length);
  assert.deepEqual(names.filter((n) => !NAME.test(n) || n.length > 8), []);
  const known = [...ADVISORS.map(({ name }) => name), "Merrick"];
  assert.deepEqual(names.filter((n) => known.includes(n)), []);
});

test('every name has a face of its own, and every face is drawn, in every mood', () => {
  assert.equal(new Set(PEOPLE.map((p) => p.face)).size, PEOPLE.length);
  assert.deepEqual([...FACES].sort(), [...FACE_IDS].sort());
  for (const mood of MOODS) assert.equal(new Set(FACE_IDS.map((f) => portrait(f, mood))).size, FACE_IDS.length);
  for (const f of FACE_IDS) assert.doesNotMatch(portrait(f), /undefined|NaN/);
});

test('no two governors share a name, nor a face while there are enough, however many towns there are', () => {
  const some = crowd(PEOPLE.length);
  assert.equal(new Set(some.map((g) => g.face)).size, PEOPLE.length);
  for (const g of some) assert.equal(PEOPLE.find((p) => p.name === g.name).face, g.face, 'the name goes with the face');
  const many = crowd(130);
  assert.equal(new Set(many.map((g) => g.name)).size, 130);
  assert.ok(many.every((g) => NAME.test(g.name) && FACES.includes(g.face)));
});

test('the first advisors have the faces they are known by, and later ones take none from a character', () => {
  const council = [];
  for (const name of [...ADVISORS.map(({ name }) => name), 'Quill']) council.push({ name, face: faceOfAdvisor(name, council, 'advisor-' + name) });
  assert.deepEqual(council.slice(0, ADVISORS.length).map((a) => a.face), ADVISORS.map(({ face }) => face));
  for (const a of council.slice(ADVISORS.length)) assert.ok(!PEOPLE.some((p) => p.face === a.face), a.name);
  const left = PEOPLE.filter((p) => !ADVISORS.some((a) => a.face === p.face)), towns = [];
  for (let n = 0; n < left.length; n++) appoint(towns[n] = {}, [...towns.slice(0, n), ...council], 'town-' + n);
  assert.deepEqual(towns.map((g) => g.name).sort(), left.map((p) => p.name).sort());
  assert.equal(new Set([...towns, ...council].map((p) => p.face)).size, left.length + council.length);
  const preferred = ADVISORS.find(({ face }) => face === 'bob');
  assert.notEqual(faceOfAdvisor(preferred.name, [{ name: 'Edda', face: 'bob' }], 'a'), 'bob', 'a governor keeps hers');
  assert.ok(FACES.includes(faceOfAdvisor('Nora', FACES.map((face) => ({ face })), 'a')));
});

test('whoever has a name and a face keeps them, including names outside the suggested roster', () => {
  const old = Object.entries(BEFORE).map(([face, name]) => ({ name, face })), as = structuredClone(old);
  for (const g of old) appoint(g, old.filter((o) => o !== g), 'town-1');
  assert.deepEqual(old, as);
  const ada = { name: 'Ada', face: 'bob' }, { name, face } = PEOPLE[0];
  const known = { name: name.toLowerCase() }, other = { name: 'Somebody', face: 'gone' };
  for (const g of [ada, known, other]) appoint(g, [], 'town-1');
  assert.deepEqual([ada, known, other.name], [{ name: 'Ada', face: 'bob' }, { name: name.toLowerCase(), face }, 'Somebody']);
  assert.ok(FACES.includes(other.face));
});

test('a governor is saved with a face that older versions know, and gets the real one back', () => {
  for (const face of FACES) {
    const governor = { name: 'Ada', face }, saved = structuredClone(packed(governor));
    assert.ok(saved.face in BEFORE, face);
    unpacked(saved);
    assert.deepEqual(saved, governor);
  }
  const odd = { name: 'Ada', face: 'bob', look: 'from a newer version' };
  unpacked(odd);
  assert.deepEqual(packed(odd), { name: 'Ada', face: 'bob', look: 'from a newer version' });
});
