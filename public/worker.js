// Opens the app when there is no connection. It answers for the page and for files whose address names their content, and for nothing
// else: no request below /api/ or /auth/ comes through here. With a connection the server's page always comes first, so an old one never stays.
// It ends by itself, with all that this device keeps, once the server's page does not know it (an older version, or the player has switched it
// off), or nobody is signed in. One that is broken is replaced by the browser: it asks for this file each time the app is opened, past any worker.
// Nothing is stored here. The page does that, see public/hud/offline.js.
const CACHE = "civ-app", COPY = "agent-civ-copy"; // as in copy.js
const PATIENCE = 4000; // so long the server has to send the page, before the one that is kept opens
const STUCK = 1500; // a phone can lose its storage and then never answer
const LONGEST = 20_000; // then the browser says that nothing came, when nothing is kept either
// The start of a header that every version of the app sends with every answer, see app.mjs. What stands in front of it does not.
const OURS = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:";
const ALIVE = 10_000;

const inTime = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error("too slow")), ms);
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});
const kept = (address) => inTime(caches.match(address, { cacheName: CACHE, ignoreVary: true }), STUCK).catch(() => undefined);

/** The page as the server has it now, all of it. The app itself never sends the browser elsewhere from here, so that is not followed. */
async function ask(address) {
  const answer = await fetch(address, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(LONGEST) });
  await answer.clone().arrayBuffer(); // a page that stops halfway is none
  return answer;
}
/** Whether the app itself said this, and not the sign-in of a network on a plane, or an error of what stands in front of the app. */
const isOurs = (answer) => [200, 401].includes(answer.status) && Boolean(answer.headers.get("Content-Security-Policy")?.startsWith(OURS));
/** The app knows no worker (it is an older one, or it is switched off), or says that nobody is signed in. */
const isOver = (answer) => isOurs(answer) && (answer.status === 401 || !answer.headers.get("X-Civ-Offline"));
async function open(event) {
  const { pathname, search } = new URL(event.request.url), asked = ask(pathname + search);
  event.waitUntil(asked.then((answer) => isOver(answer) && leave(), () => {}));
  const answer = await inTime(asked, PATIENCE).catch(() => null);
  if (answer && isOurs(answer)) return answer;
  return (await kept("/")) ?? answer ?? asked;
}
async function leave() {
  await inTime(Promise.allSettled([caches.delete(CACHE), new Promise((done) => {
    const request = indexedDB.deleteDatabase(COPY);
    request.onsuccess = request.onerror = request.onblocked = done;
  })]), STUCK).catch(() => {}); // it goes in any case
  for (const page of await clients.matchAll({ type: "window" })) page.postMessage("civ:gone");
  await registration.unregister();
}

addEventListener("fetch", (event) => {
  const { method, mode, url } = event.request, to = new URL(url);
  if (method !== "GET" || to.origin !== location.origin) return;
  if (mode === "navigate") {
    if (to.pathname === "/" && !to.searchParams.has("demo")) event.respondWith(open(event));
  } else if (/^[0-9a-f]{24}$/.test(to.searchParams.get("civ") ?? "")) {
    event.respondWith(kept(url).then((file) => file ?? fetch(event.request)));
  }
});

/** Loads a page again that the worker before this one has opened and that does not work: it does not say a word. */
async function wake(page) {
  const { port1, port2 } = new MessageChannel(), said = new Promise((resolve) => { port1.onmessage = resolve; });
  const { pathname, searchParams } = new URL(page.url);
  if (pathname !== "/" || searchParams.has("demo")) return;
  page.postMessage("civ:alive", [port2]);
  await inTime(said, ALIVE).catch(() => page.navigate(page.url));
}
addEventListener("install", () => skipWaiting());
addEventListener("activate", (event) => event.waitUntil((async () => {
  const pages = await clients.matchAll({ type: "window" }); // those of the worker before. The others come with claim
  await clients.claim();
  await Promise.allSettled(pages.map(wake));
})()));
