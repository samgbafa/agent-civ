// Texts and pictures on this device for times without a connection, encrypted with the key of the ticket in copy.js. Without that key they are gone. The
// database can fail or hang at any time, see shelf.js. Then there is no copy, and nothing else happens.
import { DB, ticket, whose } from "/copy.js";

const TEXTS = "texts", SLOW_MS = 3000;
const settle = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
let opened = null;
function open() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(TEXTS); // name -> { iv, data }
    settle(request).then((db) => {
      const close = () => { opened = null; db.close(); };
      Object.assign(db, { onclose: close, onversionchange: close }); // whoever deletes it does not wait for this page
      resolve(db);
    }, reject);
  });
  return opened;
}
/** Runs some requests as one. Resolves once they are on disk. */
async function act(mode, ask) {
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error("The browser's storage does not answer")), SLOW_MS); }),
      (async () => {
        const work = (await open()).transaction(TEXTS, mode), done = new Promise((resolve, reject) => {
          work.oncomplete = resolve;
          work.onabort = () => reject(work.error);
        });
        const [result] = await Promise.all([ask(work.objectStore(TEXTS)), done]);
        return result;
      })(),
    ]);
  } catch (e) {
    opened = null;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

let last = { text: null, key: null };
function keyOf({ key }) {
  if (last.text !== key) last = { text: key, key: crypto.subtle.importKey("raw", Uint8Array.from(atob(key), (c) => c.charCodeAt(0)), "AES-GCM", false, ["encrypt", "decrypt"]) };
  return last.key;
}
export const texts = {
  /** What was put there, or null: also when the leave to have it is over. */
  async get(name) {
    const got = await texts.getBytes(name);
    try { return got && JSON.parse(new TextDecoder().decode(got)); } catch { return null; }
  },
  async getBytes(name) {
    const mine = ticket();
    if (!mine) return null;
    try {
      const it = await act("readonly", (store) => settle(store.get(name)));
      return it ? await crypto.subtle.decrypt({ name: "AES-GCM", iv: it.iv }, await keyOf(mine), it.data) : null;
    } catch {
      return null;
    }
  },
  put: (name, value, mark) => texts.putBytes(name, new TextEncoder().encode(JSON.stringify(value)), mark),
  /** mark: whose it is, see whose() in copy.js. Resolves to how many bytes it takes, or 0 when it is not there. */
  async putBytes(name, bytes, mark) {
    const mine = ticket();
    if (!mine || !mark || mine.mark !== mark) return 0;
    try {
      const iv = crypto.getRandomValues(new Uint8Array(12)), data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(mine), bytes);
      if (ticket()?.key !== mine.key) return 0; // signed out meanwhile
      await act("readwrite", (store) => settle(store.put({ iv, data }, name)));
      return data.byteLength;
    } catch {
      return 0;
    }
  },
  async drop(names) {
    if (![null, ticket()?.mark].includes(whose())) return false;
    return act("readwrite", (store) => Promise.all(names.map((name) => settle(store.delete(name))))).then(() => true, () => false);
  },
};
