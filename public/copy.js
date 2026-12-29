// The offline copy, as far as signing in and out decides about it. The page to sign in loads this too, so nothing of the map is in here.
// What the copy holds: hud/offline.js. Who opens the app without a connection: worker.js. All of it: docs/CONTRACT.md
export const CACHE = "civ-app", DB = "agent-civ-copy"; // worker.js and worker-off.js have the same names
export const LASTS = 3 * 86_400_000; // so long after the server last confirmed the session, the texts can be read
const NAME = "offline", LATEST = "offline-latest", GONE = "offline-gone"; // latest: the furthest that this device's clock has been. gone: another word each time the copy is deleted
const SLACK = 10 * 60_000, EVERY = 60_000, STUCK = 3000;

/** Whether the app itself said this, and not the sign-in of a network on a plane, or a proxy: every version sends this header with every answer. */
export const isOurs = (response) => (response.headers.get("Content-Security-Policy") ?? "").startsWith("default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:"); // worker.js has it too
/** Whether this browser can open the app without a connection: only over https, or from this machine. */
export const canKeep = () => Boolean(globalThis.isSecureContext && globalThis.navigator?.serviceWorker && globalThis.caches && globalThis.indexedDB && globalThis.crypto?.subtle);
function stored(name = NAME) {
  try { return JSON.parse(localStorage.getItem(name)); } catch { return null; }
}
function store(value, name = NAME) {
  try { localStorage.setItem(name, JSON.stringify(value)); return true; } catch { return false; }
}
let mine = null;
/** The mark of the map that this page shows, once the server has said it. Another tab can belong to another owner by now, and neither writes for the other. */
export const whose = () => mine;
/** Changes with each deletion. Whoever asks the server about the session looks at it before: an answer from before a deletion brings nothing back. */
export const lastGone = () => stored(GONE);

/**
 * The leave to have a copy: { mark, app, key, at }, or null. mark: whose map it is, and since when. app: the version that the server has.
 * key: what the texts are encrypted with, so that without it they are gone at once, in every tab. at: when the server last
 * answered this session. Too long ago, or a clock that was put back since the copy was last looked at: the texts go.
 */
export function ticket(now = Date.now()) {
  const it = stored();
  if (!it?.key) return null;
  const latest = Math.max(it.at, stored(LATEST) ?? 0);
  if (now - it.at <= LASTS && latest - now <= SLACK) {
    if (now - latest > EVERY) store(now, LATEST);
    return it;
  }
  void forget({ app: false });
  return null;
}
/**
 * The server says that this session may have a copy. One of another owner, or from before "Sign out everywhere", goes first. since: what lastGone
 * said before the server was asked. Resolves to false when the copy was deleted in between, in another tab: then this answer is worth nothing.
 */
export async function admit({ mark, app }, since, now = Date.now()) {
  if (since !== lastGone()) return false;
  const had = ticket(now);
  let writable = true;
  if (had?.mark !== mark) {
    const started = await forget({ app: false });
    if ((started ?? since) !== lastGone()) return false; // a later sign-out or owner took precedence while storage was clearing
    writable = started !== null; // sign-in still works when storage cannot record the change, but there is no copy
  }
  mine = mark;
  if (!writable || !canKeep()) return true;
  store(now, LATEST);
  store(had?.mark === mark ? { ...had, app, at: now } : { mark, app, at: now, key: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))) });
  document.dispatchEvent(new Event("civ:admitted"));
  return true;
}
/** The server has answered this session just now. */
export function seen(now = Date.now()) {
  const it = ticket(now);
  if (it && now - it.at > EVERY) store({ ...it, at: now });
}
function dropTexts() {
  return new Promise((done) => {
    const request = indexedDB.deleteDatabase(DB);
    request.onsuccess = request.onerror = request.onblocked = done; // without the key nobody can read what is left
  });
}
const copyGone = () => globalThis.document?.dispatchEvent(new Event("civ:copy-gone"));
function keyIn(value) {
  try { return JSON.parse(value)?.key; } catch { return undefined; }
}
globalThis.addEventListener?.("storage", (e) => {
  if (e.storageArea !== localStorage) return;
  if (e.key === null || (e.key === NAME && keyIn(e.oldValue) !== keyIn(e.newValue))) copyGone();
});
/** Deletes the texts and returns this deletion's mark, or null if it could not be stored. app: false leaves the offline opener installed. */
export async function forget({ app = true } = {}) {
  const gone = Math.random(), recorded = store(gone, GONE);
  try { for (const name of [NAME, LATEST]) localStorage.removeItem(name); } catch { /* it was never there */ }
  if (app) mine = null;
  copyGone();
  if (canKeep()) {
    const all = Promise.allSettled([dropTexts(), ...(app ? [caches.delete(CACHE), navigator.serviceWorker.getRegistration().then((it) => it?.unregister())] : [])]);
    await Promise.race([all, new Promise((go) => setTimeout(go, STUCK))]); // a phone's storage can hang, and signing out does not wait for that
  }
  return recorded ? gone : null;
}

globalThis.navigator?.serviceWorker?.addEventListener("message", ({ data, ports }) => {
  if (data === "civ:alive") ports[0]?.postMessage(true); // a new worker asks, because the one before it may have left a page that does not work
  if (data === "civ:gone") void forget();
});
