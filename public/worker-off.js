// The server sends this in the place of worker.js while it is switched off (offline-copy.mjs), or the map has no owner. It takes over from
// whatever worker a device has, also a broken one, deletes what that device keeps, and goes. It answers no request.
const CACHE = "civ-app", COPY = "agent-civ-copy"; // as in copy.js
const ALIVE = 10_000, STUCK = 1500;

async function wake(page) {
  const { port1, port2 } = new MessageChannel(), { pathname, searchParams } = new URL(page.url);
  if (pathname !== "/" || searchParams.has("demo")) return;
  const works = await new Promise((done) => {
    port1.onmessage = () => done(true);
    setTimeout(done, ALIVE, false);
    page.postMessage("civ:alive", [port2]);
  });
  if (works) page.postMessage("civ:gone");
  else await page.navigate(page.url);
}
addEventListener("install", () => skipWaiting());
addEventListener("activate", (event) => event.waitUntil((async () => {
  const pages = await clients.matchAll({ type: "window" });
  await Promise.race([new Promise((go) => setTimeout(go, STUCK)), Promise.allSettled([caches.delete(CACHE), new Promise((done) => {
    const request = indexedDB.deleteDatabase(COPY);
    request.onsuccess = request.onerror = request.onblocked = done;
  })])]); // a phone's storage can hang, and this worker goes in any case
  await registration.unregister();
  await Promise.allSettled(pages.map(wake));
})()));
