// What this device keeps for times without a connection: the app itself, so that it opens (worker.js), the last state with all cards, chats,
// reports, and pictures. What of it, and when, is up to saving.js. copy.js says whether it may, withheld.js what never gets into it. Nothing
// that goes wrong in here is told: then there is no copy, or an older one, and the page always says from when it is.
import VERSION from "/version.js";
import { CACHE, canKeep, ticket, whose } from "/copy.js";
import { texts } from "./copy-store.js";
import { REDACTION, cleanState, cleanTalk, cleanThing, hasWithheld } from "./withheld.js";

const SOON = 4000, EVERY = 20_000; // how long after something new it is written down, and how often at most
export const MOST_OPENED = 8; // chats that were opened last, beside the pinned ones and the chancellor's
export const LETTERS = 150_000; // of one chat. The oldest messages stay out
const FIRST_LOOK = 40; // messages that are shown while the server takes its time, as many as it sends itself
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif)$/i;
const AT_ONCE = 6; // files of the app that are fetched side by side
const PAGE_MS = 15_000, FILE_MS = 60_000; // a request can get lost without a word, as in Safari while a worker takes over

// ---- One thing after the other, so that nothing old is written over something new
let turn = Promise.resolve();
const next = (work) => (turn = turn.then(work).catch(() => {}));

// ---- The state
let latest = null, timer = null, wrote = -Infinity; // latest: { state, skew, asOf, mark, done }. mark: whose it is. The first one can be here before the server has said that
function write() {
  clearTimeout(timer);
  timer = null;
  const it = latest;
  if (!it || it.done || !ticket() || !whose()) return;
  it.mark ??= whose();
  if (it.mark !== whose()) return void (latest = null); // from the owner before
  it.done = true;
  wrote = Date.now();
  void next(async () => {
    const { state, less } = cleanState(it.state);
    await texts.put("state", { state, less, skew: it.skew, asOf: it.asOf(), commit: VERSION?.commit ?? null }, it.mark);
  });
}
/** The state as the server sent it, with the times of this device. asOf: tells from when it is, at the moment it is written. */
export function keepState(state, skew, asOf) {
  if (!canKeep()) return;
  latest = { state, skew, asOf, mark: whose(), done: false };
  timer ??= setTimeout(write, Math.max(SOON, wrote + EVERY - Date.now()));
}
/** The page is put away, and may not come back. */
export function keepNow() {
  if (latest && latest.asOf() - wrote > 1000) latest.done = false; // nothing new, but it held until now
  write();
}
/** { state, less, skew, asOf, commit }, or null. */
export const keptState = () => texts.get("state");
export const forgetState = () => next(() => texts.drop(["state"]));

/** A list of what is there, kept beside it: name -> { size, … }. */
function createList(name) {
  let list = null, owner = null;
  return {
    async all() {
      const { key = null } = ticket() ?? {};
      if (owner !== key) [list, owner] = [null, key]; // all of it was deleted meanwhile
      return (list ??= (await texts.get(name)) ?? {});
    },
    write: (mark) => texts.put(name, list, mark),
  };
}
const isMine = (owner) => Boolean(owner) && owner === whose() && ticket()?.mark === owner;

// ---- The chats
const chats = createList("chats"); // agent ID -> { at, opened, size, mark, sign, files, whole }. at: from when. mark: what the server called it. sign: what the agent had done by then. files: pictures in it. whole: its older messages are here too, or stay out
const listed = chats.all;
export const chatIds = async () => Object.keys(await listed());
/** The end of a conversation, as far as it stays. */
function endOf(said) {
  let left = LETTERS, from = said.length;
  while (from > 0 && (left -= said[from - 1].text.length + (said[from - 1].cards ?? []).reduce((n, c) => n + (c.text?.length ?? 0), 0)) >= 0) from--;
  return said.slice(from);
}
const canKeepPictures = (original, clean) => original === clean && !hasWithheld(clean);
/** The pictures that were sent in a conversation, newest first. Exclude anything beside text that is or was withheld. */
function filesIn(said, clean, excluded) {
  const files = [];
  for (let n = said.length - 1; n >= 0; n--) {
    const m = said[n];
    if (!m.files?.length) continue;
    const letStay = canKeepPictures(m, clean[n]);
    for (const f of m.files) if (PICTURE.test(f.name)) {
      if (letStay) files.push({ id: f.id, at: m.at ?? n });
      else excluded?.add("file/" + f.id);
    }
  }
  return files;
}
/** What came with what was here before it, as one: the server sends only the end of a long conversation. */
function join(had, said, more) {
  const at = had?.said.findIndex((m) => m.key && m.key === said[0]?.key) ?? -1;
  return at > 0 ? { said: [...had.said.slice(0, at), ...said], more: had.more } : { said, more };
}
/** Keeps what was said with an agent. owner: whose it is, as whose() said when it came. opened: whether the player has it open. wanted: () => who stays beside those that were opened last. Resolves to whether it is here. */
export const keepChat = (id, { said, more, mark, sign, opened, owner }, wanted) => next(async () => {
  if (!isMine(owner)) return;
  const all = await listed(), had = all[id], now = Date.now();
  if (had && had.mark === mark && had.sign === (sign ?? had.sign) && now - had.at < EVERY && (!opened || now - had.opened < EVERY)) return true; // one that is watched is asked for again and again
  const it = { ...had, at: now, opened: opened ? now : had?.opened ?? 0, mark, sign: sign ?? had?.sign ?? null };
  if ((!had || had.mark !== mark) && !(await writeChat(id, it, join(had && await texts.get("chat:" + id), said, more), owner))) return;
  all[id] = it;
  const stay = new Set([...wanted(), ...Object.entries(all).sort(([, a], [, b]) => b.opened - a.opened).filter(([, a]) => a.opened).slice(0, MOST_OPENED).map(([one]) => one)]);
  const gone = Object.keys(all).filter((one) => !stay.has(one));
  for (const one of gone) delete all[one];
  if (gone.length) await texts.drop(gone.map((one) => "chat:" + one));
  return Boolean(await chats.write(owner));
});
async function writeChat(id, it, { said, more }, owner) {
  const end = endOf(said), from = said.length - end.length;
  // The message just outside the limit may supply the sign-in link for the first one kept.
  const clean = from ? cleanTalk(said.slice(from - 1)).slice(1) : cleanTalk(end);
  const size = await texts.put("chat:" + id, { said: clean, more: more || from > 0 }, owner);
  if (size) Object.assign(it, { size, files: filesIn(end, clean) });
  return size;
}
/** Adds older messages before those that are here. more: whether there are more still. isLast: nobody asks for those. Resolves to whether there is room for them. */
export const keepOlder = (id, before, more, { owner, isLast = false }) => next(async () => {
  const all = await listed(), it = all[id], had = it && isMine(owner) && await texts.get("chat:" + id);
  if (!had) return false;
  const said = [...before, ...had.said], isFull = endOf(said).length < said.length;
  it.whole = isFull || !more || isLast;
  await writeChat(id, it, { said, more }, owner);
  await chats.write(owner);
  return !it.whole;
});
const RULES = "pictures:1:" + REDACTION;
let pictureRules = null, pictureKey = null;
/** What a page with other rules has kept is cleaned with today's, here on the device. */
export const cleanAgain = () => next(async () => {
  const mark = whose(), key = ticket()?.key;
  if (!isMine(mark) || await texts.get("rules") === RULES) return;
  const excluded = new Set(), kept = await keptState();
  if (kept) {
    const { state, less } = cleanState(kept.state);
    for (const name of ["decisions", "reports"]) (kept.state[name] ?? []).forEach((card, n) => pagePictures(card, state[name][n], excluded));
    if (!await texts.put("state", { ...kept, state, less: [...new Set([...kept.less, ...less])] }, mark)) return;
  }
  const conversations = await chats.all(), papers = await pages.all();
  for (const [id, it] of Object.entries(conversations)) {
    const chat = await texts.get("chat:" + id), said = chat?.said ?? [], clean = cleanTalk(said), files = filesIn(said, clean, excluded);
    const stay = new Set(files.map((file) => file.id));
    for (const file of it.files ?? []) if (!stay.has(file.id)) excluded.add("file/" + file.id);
    it.files = files;
    if (said !== clean && !(it.size = await texts.put("chat:" + id, { ...chat, said: clean }, mark))) return;
  }
  for (const [name, it] of Object.entries(papers)) {
    const page = await keptPage(name), clean = cleanThing(page), keep = pagePictures(page, clean, excluded);
    for (const id of it.pictures ?? []) if (!keep.includes(id)) excludePagePicture(excluded, id);
    it.pictures = keep;
    if (page !== clean && !(it.size = await texts.put("page:" + name, clean, mark))) return;
  }
  if (!isMine(mark) || ticket()?.key !== key) return;
  const saved = await pictures.all(), gone = Object.keys(saved).filter((it) => excluded.has(it));
  // Delete bytes even if an earlier pass had already removed the list entry.
  if (excluded.size && !await texts.drop([...excluded].map((it) => "picture:" + it).concat("whole"))) return;
  for (const it of gone) forgetPicture(saved, it);
  if (!await chats.write(mark) || !await pages.write(mark) || !await pictures.write(mark)) return;
  if (await texts.put("rules", RULES, mark)) [pictureKey, pictureRules] = [key, Promise.resolve(RULES)];
});
/** When all of it was here last, and how many pictures had no room. */
export const keepWhole = (left, owner) => next(() => texts.put("whole", { at: Date.now(), left }, owner));
/** Resolves once everything until now is written. */
export const written = () => turn;
/** What is known about a chat that is kept, or undefined. */
export const chatIs = async (id) => (await listed())[id];
/** { said, more, asOf }, or null. end: only the end of it. */
export async function keptChat(id, end = false) {
  const it = await chatIs(id), got = it && await texts.get("chat:" + id), isCut = end && got?.said.length > FIRST_LOOK;
  return got && { said: isCut ? got.said.slice(-FIRST_LOOK) : got.said, more: got.more || isCut, asOf: it.at };
}

// ---- What the page asks for when somebody opens it: a report, the papers of an advisor
const pages = createList("pages"); // "research/<id>" -> { at, size, sign, pictures }. sign: as in chats. pictures: the IDs that can be kept
function excludePagePicture(excluded, id) {
  excluded.add("small/" + id);
  excluded.add("whole/" + id);
}
function pagePictures(original, clean, excluded) {
  const ids = (original?.pictures ?? []).map((p) => p.id).filter(Boolean);
  if (!ids.length || canKeepPictures(original, clean)) return ids;
  if (excluded) for (const id of ids) excludePagePicture(excluded, id);
  return [];
}
export const pageIs = async (name) => (await pages.all())[name];
export const pageNames = async () => Object.keys(await pages.all());
export const keepPage = (name, value, { sign = null, owner }) => {
  const mine = structuredClone(value); // whoever asked goes on with it
  return next(async () => {
    if (!isMine(owner)) return;
    const all = await pages.all(), clean = cleanThing(mine), size = await texts.put("page:" + name, clean, owner);
    if (!size) return;
    all[name] = { at: Date.now(), size, sign, pictures: pagePictures(mine, clean) };
    await pages.write(owner);
  });
};
export const keptPage = (name) => texts.get("page:" + name);

// ---- The pictures
const pictures = createList("pictures"); // name -> { size, type }, see nameOf
/** The name of a picture by its address: "small/<id>" and "whole/<id>" for those that agents show, "file/<id>" for those that were sent. */
const nameOf = (address) => { const { pathname, searchParams } = new URL(address, location.origin); return (pathname === "/api/picture" ? "file/" : searchParams.has("small") ? "small/" : "whole/") + searchParams.get("id"); };
export const pictureList = pictures.all;
export const keepPicture = (name, bytes, type, owner) => next(async () => {
  if (!isMine(owner)) return 0;
  const all = await pictures.all(), size = await texts.putBytes("picture:" + name, bytes, owner);
  if (size) all[name] = { size, type }, await pictures.write(owner);
  return size;
});
/** Leaves out all but these pages and pictures. */
export const keepOnly = (names, shown, owner) => next(async () => {
  if (!isMine(owner)) return;
  for (const [list, kind, stay] of [[pages, "page:", names], [pictures, "picture:", shown]]) {
    const all = await list.all(), gone = Object.keys(all).filter((name) => !stay.has(name));
    if (!gone.length) continue;
    if (!await texts.drop(gone.map((name) => kind + name))) continue;
    for (const name of gone) {
      if (list === pictures) forgetPicture(all, name);
      else delete all[name];
    }
    await list.write(owner);
  }
});
const drawn = new Map(); // name -> its address in this page
function clearDrawn() {
  for (const url of drawn.values()) URL.revokeObjectURL(url);
  drawn.clear();
  pictureKey = pictureRules = null;
}
document.addEventListener("civ:copy-gone", clearDrawn);
function forgetPicture(all, name) {
  delete all[name];
  const address = drawn.get(name);
  if (address) URL.revokeObjectURL(address);
  drawn.delete(name);
}
/** The address of a picture that this device has, or null. In place of a large one it can be the small one. */
export async function keptPicture(address) {
  if (!address.startsWith("/api/")) return null;
  const key = ticket()?.key;
  if (pictureKey !== key) {
    clearDrawn();
    if (key) [pictureKey, pictureRules] = [key, texts.get("rules")];
  }
  if (!key) return null;
  if (await pictureRules !== RULES || ticket()?.key !== key) return null;
  const all = await pictures.all(), name = nameOf(address), here = [name, name.replace("whole/", "small/"), name.replace("small/", "whole/")].find((it) => all[it]);
  if (!here) return null;
  if (!drawn.has(here)) {
    const bytes = await texts.getBytes("picture:" + here);
    if (!bytes || !all[here] || ticket()?.key !== key) return null;
    drawn.set(here, URL.createObjectURL(new Blob([bytes], { type: all[here].type })));
  }
  return drawn.get(here);
}

// ---- The app
const FILE = /"(\/[^"?]+\.(?:js|css|woff2)\?civ=[0-9a-f]{24})"/g, FONT = /url\("(\/[^"?]+\?civ=[0-9a-f]{24})"\)/g;
/** What only works with a connection, or is a page of its own. */
const LEFT_OUT = /^\/(?:vendor\/(?:xterm|openkey|ml-kem)|terminal|upload-|looks\/|demo|hud\/demo-rules)/;
/** The files that a page needs, by the addresses in it: those it loads at once, and later ones unless they would not work anyway. */
export function filesOf(html) {
  const early = new Set([...html.matchAll(/ href="([^"]+)"/g)].map(([, it]) => it));
  return [...new Set([...html.matchAll(FILE)].map(([, it]) => it))].filter((it) => early.has(it) || !LEFT_OUT.test(it));
}
let keeping = null;
/** Whether the app opens without a connection, in the version of the server. */
async function hasApp() {
  const page = await caches.match("/", { cacheName: CACHE, ignoreVary: true });
  return Boolean(page) && page.headers.get("X-Civ-Offline") === ticket()?.app;
}
/**
 * Gets the app in the version that the server has, unless it is here already. Its files go first and the page that names them last, in one step:
 * so the page that opens without a connection is always whole. Two versions never mix, because each address names its content. Resolves to
 * whether it is here.
 */
export const keepApp = () => (keeping ??= (async () => {
  const { app } = ticket() ?? {};
  if (!app || !canKeep()) return;
  await navigator.serviceWorker.register("/worker.js");
  await Promise.race([navigator.serviceWorker.ready, new Promise((go) => setTimeout(go, PAGE_MS))]); // what is asked for while it takes over can get lost
  if (await hasApp()) return true;
  const page = await fetch("/", { cache: "no-store", signal: AbortSignal.timeout(PAGE_MS) });
  if (page.status !== 200 || page.headers.get("X-Civ-Offline") !== app) return; // it was updated this very moment, or something else than the app answered
  const cache = await caches.open(CACHE), names = filesOf(await page.clone().text()), all = new Set(names);
  async function get(name) {
    const here = await cache.match(name, { ignoreVary: true }), file = here ?? await fetch(name, { signal: AbortSignal.timeout(FILE_MS) });
    if (!file.ok || !/javascript|css|font/.test(file.headers.get("content-type") ?? "")) throw Error("Not a file of the app: " + name);
    if (name.includes(".css?")) for (const [, font] of (await file.clone().text()).matchAll(FONT)) if (!all.has(font)) all.add(font), names.push(font);
    if (!here) await cache.put(name, file);
  }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (names.length) await get(names.shift()); }));
  if (!ticket()) return void await caches.delete(CACHE); // signed out meanwhile
  await cache.put("/", page);
  for (const { url } of await cache.keys()) if (new URL(url).pathname !== "/" && !all.has(url.slice(location.origin.length))) await cache.delete(url, { ignoreVary: true });
  navigator.storage?.persist?.().catch(() => {});
  return true;
})().catch(() => false).finally(() => { keeping = null; }));

/** What is here: { ready, asOf, chats, pages, pictures, text, shown, whole }, or null where nothing is kept. ready: it opens and shows the cards. text, shown: bytes. whole: see keepWhole. */
export async function whatIsKept() {
  if (!canKeep() || !ticket()) return null;
  const state = await keptState(), [said, read, seen] = await Promise.all([chats, pages, pictures].map(async (list) => Object.values(await list.all()))), sum = (list) => list.reduce((n, it) => n + it.size, 0);
  return { ready: Boolean(state) && await hasApp().catch(() => false), asOf: state?.asOf ?? null, chats: said.length, pages: read.length, pictures: seen.length,
    text: new Blob([JSON.stringify(state)]).size + sum(said) + sum(read), shown: sum(seen), whole: await texts.get("whole") };
}
