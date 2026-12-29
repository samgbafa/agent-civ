// Copies of files that are still on their way, in the browser's database, so that a reload does not lose them.
// A browser that will not keep them (private browsing, no space) only means that the player picks a file again.
const STORE = "files";
let opened = null;

const settle = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
function open() {
  opened ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("agent-civ", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    settle(request).then(resolve, reject);
  });
  return opened;
}
/** Runs one request. Resolves once it is on disk. */
async function act(mode, ask) {
  const work = (await open()).transaction(STORE, mode), done = new Promise((resolve, reject) => {
    work.oncomplete = resolve;
    work.onabort = () => reject(work.error);
  });
  const [result] = await Promise.all([settle(ask(work.objectStore(STORE))), done]);
  return result;
}

export const vault = {
  get: (id) => act("readonly", (files) => files.get(id)).then((blob) => blob ?? null, () => null),
  put: (id, blob) => act("readwrite", (files) => files.put(blob, id)).then(() => true, () => false),
  remove: (id) => act("readwrite", (files) => files.delete(id)).catch(() => {}),
  ids: () => act("readonly", (files) => files.getAllKeys()).catch(() => []),
};
/** The demo keeps nothing for longer than the page. */
const memory = new Map();
export const noVault = {
  get: async (id) => memory.get(id) ?? null, put: async (id, blob) => Boolean(memory.set(id, blob)),
  remove: async (id) => void memory.delete(id), ids: async () => [],
};
