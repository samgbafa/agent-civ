// Who the governors are. Each town gets a name and a face once and keeps them. The server and the demo share this.

/** Suggested names for new governors; face keys are persisted in saved worlds. */
export const PEOPLE = [
  { name: "Bram", face: "portrait1" },
  { name: "Orla", face: "portrait2" },
  { name: "Kell", face: "portrait3" },
  { name: "Maren", face: "portrait4" },
  { name: "Verin", face: "portrait5" },
  { name: "Edda", face: "bob" },
  { name: "Fenn", face: "portrait6" },
  { name: "Linden", face: "portrait7" },
  { name: "Tavio", face: "topknot" },
  { name: "Dorian", face: "portrait8" },
  { name: "Corvin", face: "tousled" },
  { name: "Ilyen", face: "portrait9" },
  { name: "Darro", face: "moustache" },
  { name: "Jorenna", face: "portrait10" },
  { name: "Brin", face: "portrait11" },
  { name: "Neral", face: "afro" },
  { name: "Faron", face: "curls" },
  { name: "Lenna", face: "bun" },
  { name: "Brann", face: "portrait12" },
  { name: "Osric", face: "portrait13" },
  { name: "Mina", face: "portrait14" },
  { name: "Tovan", face: "portrait15" },
  { name: "Odel", face: "crown" },
  { name: "Liora", face: "portrait16" },
  { name: "Kiva", face: "crop" },
  { name: "Tessa", face: "braid" },
];
/** Faces that nobody gets by themselves. Governors from before may have them, and the player can choose them. */
const SPARE = ["scarf", "redbeard", "spectacles", "turban", "brim", "elder"];
export const FACES = [...PEOPLE.map((p) => p.face), ...SPARE];
/** Suggested portraits for the demo advisors. */
export const ADVISORS = [{ name: "Sable", face: "moustache" }, { name: "Aster", face: "crop" }, { name: "Linnea", face: "bob" }, { name: "Quillan", face: "redbeard" }];

/**
 * Older versions know only sixteen faces. They give a governor with another one a face of their own choice, and
 * save that. So the world has a face for them too, the one that comes closest, and beside it, as `look`, the real one.
 */
const NEWER = {
  portrait1: "crop", portrait2: "afro", portrait3: "redbeard", portrait4: "bob", portrait5: "moustache", portrait6: "crop", portrait7: "bun", portrait8: "moustache",
  portrait9: "bob", portrait10: "elder", portrait11: "curls", portrait12: "curls", portrait13: "elder", portrait14: "bun", portrait15: "bob", portrait16: "braid",
};
/** A governor as it is saved. */
export const packed = (governor) => (NEWER[governor.face] ? { ...governor, face: NEWER[governor.face], look: governor.face } : governor);
/** Puts back the real face of a saved governor, unless the player has chosen another one in an older version. */
export function unpacked(governor) {
  const { look } = governor;
  if (!NEWER[look]) return;
  if (governor.face === NEWER[look]) governor.face = look;
  delete governor.look;
}

/** What a governor can be called. */
export const NAME = /^\p{L}[\p{L}\p{M} '’.-]{0,23}$/u;
export const sameName = (a, b) => a?.toLowerCase() === b?.toLowerCase();

/** Always the same number for the same text. */
const number = (text) => [...text].reduce((n, c) => (Math.imul(n, 31) + c.codePointAt(0)) >>> 0, 7);

/**
 * Gives a governor the name and the face it lacks. Whoever has them keeps them.
 * @param others all other governors on the map. No two have the same name, nor the same face while there are enough
 * @param seed what decides among those that are free, like the ID of the town
 */
export function appoint(governor, others, seed) {
  const free = PEOPLE.filter((p) => !others.some((o) => sameName(o.name, p.name))), n = number(seed);
  const own = free.filter((p) => !others.some((o) => o.face === p.face)), pool = own.length ? own : free;
  // More towns than names: like kings, they begin to count.
  const { name, face } = pool[n % pool.length] ?? second(others, n);
  governor.name ??= name;
  if (!FACES.includes(governor.face)) governor.face = PEOPLE.find((p) => sameName(p.name, governor.name))?.face ?? face;
}
/** A prepared governor keeps their name and uses its own portrait if free, otherwise a free one. */
export function preparedFace(name, others, seed) {
  const preferred = PEOPLE.find((p) => sameName(p.name, name))?.face;
  const taken = (f) => others.some((o) => o.face === f);
  if (preferred && !taken(preferred)) return preferred;
  const free = FACES.filter((f) => !taken(f));
  return free[number(seed) % free.length] ?? preferred ?? FACES[number(seed) % FACES.length];
}

/** The face of an advisor who has chosen none: one that no town gets by itself, as long as there are any, so that all characters stay free. */
export function faceOfAdvisor(name, others, seed) {
  const free = (faces) => faces.filter((f) => !others.some((o) => o.face === f)), own = [...ADVISORS, ...PEOPLE].find((p) => sameName(p.name, name));
  const pool = [own ? [own.face] : [], SPARE, FACES].map(free).find((faces) => faces.length) ?? SPARE;
  return pool[number(seed) % pool.length];
}
function second(others, n) {
  const { name, face } = PEOPLE[n % PEOPLE.length];
  let count = 2;
  while (others.some((o) => sameName(o.name, name + " " + roman(count)))) count++;
  return { name: name + " " + roman(count), face };
}
const roman = (n) => "X".repeat(n / 10) + ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"][n % 10];
