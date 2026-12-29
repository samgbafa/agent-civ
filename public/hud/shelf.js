// Recordings on this device, in small pieces as they are spoken, in a database of their own. It can fail or hang at any
// time: private browsing, no space, a phone that shows another app. recordings.js keeps what it did not confirm.
const DB = "agent-civ-voice", NOTES = "recordings", PIECES = "pieces";
const SLOW_MS = 2000; // a phone can lose its database while another app is in front, and then never answers

const settle = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
let opened = null;
function open() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(NOTES, { keyPath: "id" });
      request.result.createObjectStore(PIECES); // [recording, number of its first sample] -> samples
    };
    settle(request).then((db) => {
      db.onclose = () => { opened = null; };
      resolve(db);
    }, reject);
  });
  return opened;
}
/** Runs a few requests as one. Resolves once they are on disk. A connection that has died is opened again. */
async function act(mode, ask, again = true) {
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error("The browser's storage does not answer")), SLOW_MS); }),
      (async () => {
        const work = (await open()).transaction([NOTES, PIECES], mode), done = new Promise((resolve, reject) => {
          work.oncomplete = resolve;
          work.onabort = () => reject(work.error);
        });
        const [result] = await Promise.all([ask(work.objectStore(PIECES), work.objectStore(NOTES)), done]);
        return result;
      })(),
    ]);
  } catch (e) {
    opened = null;
    if (!again || e?.name === "QuotaExceededError") throw e;
    return act(mode, ask, false);
  } finally {
    clearTimeout(timer);
  }
}
const allOf = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);
const lastBefore = async (pieces, range) => (await settle(pieces.openCursor(range, "prev"))) ?? null;

export const shelf = {
  notes: () => act("readonly", (_, notes) => settle(notes.getAll())).catch(() => []),
  /** Keeps the next pieces { from, samples } of a recording, with its note. Resolves to whether they are on disk. All of them or none are. */
  add: (note, pieces) => act("readwrite", (store, notes) =>
    Promise.all([settle(notes.put(note)), ...pieces.map((p) => settle(store.put(p.samples, [note.id, p.from])))])).then(() => true, () => false),
  /** How many samples of a recording there are. */
  length: (id) => act("readonly", async (store) => {
    const last = await lastBefore(store, allOf(id));
    return last ? last.key[1] + last.value.length : 0;
  }),
  /** The pieces that have the samples from one place to another. */
  read: (id, from, to) => act("readonly", async (store) => {
    const start = await lastBefore(store, IDBKeyRange.bound([id, 0], [id, from]));
    const range = IDBKeyRange.bound([id, start?.key[1] ?? 0], [id, to], false, true);
    const [keys, values] = await Promise.all([settle(store.getAllKeys(range)), settle(store.getAll(range))]);
    return keys.map((key, i) => ({ from: key[1], samples: values[i] }));
  }),
  remove: (id) => act("readwrite", (pieces, notes) => Promise.all([settle(pieces.delete(allOf(id))), settle(notes.delete(id))])).catch(() => {}),
};
/** The demo keeps nothing for longer than the page. */
const kept = new Map();
export const noShelf = {
  notes: async () => [],
  add: async (note, pieces) => Boolean(kept.set(note.id, [...(kept.get(note.id) ?? []), ...pieces])),
  length: async () => 0, read: async (id) => kept.get(id) ?? [], remove: async (id) => void kept.delete(id),
};
