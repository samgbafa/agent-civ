// Where the player was looking when the page was put away. A phone can throw a page away while a link is open in front of it, and
// starts it anew afterwards. The address says which screen it was, and this says how far down.
import { isApp } from "./device.js";
import { keep, tab } from "./keep.js";

const NAME = "spot", LASTS = 15 * 60_000, PATIENCE = 8000, SETTLES = 1000, EDGE = 60;
const MARKS = ".talk > [data-key], article[data-id], a[data-k]"; // what stays the same thing after a new start
const HANDS = ["touchstart", "pointerdown", "wheel", "keydown"];
/** An app on the home screen begins with a new tab each time, so there it is kept for the device. In a browser each tab has its own. */
const shelf = () => (isApp() ? keep : tab);
/** The same for other places: puts a value away under a name, and has it for as long. */
export const putAway = (name, value) => shelf().set(name, { at: Date.now(), value });
export function takeUp(name) {
  const it = shelf().get(name);
  return it && Date.now() - it.at < LASTS ? it.value : null;
}
const nameOf = (el) => el.dataset.key ?? el.dataset.id ?? el.dataset.k;
const bodyOf = (root) => root.querySelector(".body");
const top = (el, body) => el.getBoundingClientRect().top - body.getBoundingClientRect().top;

function look(root) {
  const body = bodyOf(root);
  if (!body?.clientHeight) return [];
  // At the end of a conversation, the end is the place, also when it has moved on since.
  if (body.querySelector(".talk") && body.scrollHeight - body.scrollTop - body.clientHeight < EDGE) return [];
  const marks = [...body.querySelectorAll(MARKS)], first = marks.findIndex((el) => el.offsetHeight && top(el, body) + el.offsetHeight > 8);
  return first < 0 ? [] : marks.slice(first, first + 5).map((el) => [nameOf(el), Math.round(top(el, body))]);
}
/** What was kept, if it is not long ago. */
const last = () => {
  const spot = shelf().get(NAME);
  return spot && Date.now() - spot.at < LASTS ? spot : null;
};
/** Where to begin when the app on the home screen was started anew: the address, or null, then its own start decides. And whether the player had come there from the map. */
export function left() {
  const spot = isApp() && !location.search ? last() : null;
  return [spot?.address || null, Boolean(spot?.fromMap)];
}

/** The cards whose details were open there, for a page that has just started: they are part of the place. */
export const leftOpen = () => { const spot = performance.now() < PATIENCE ? last() : null; return spot?.address === location.hash ? spot.open ?? [] : []; };
/** Brings back the place, once what stood there is here again, unless the player moves first. */
export function returnTo(root, spot = last()) {
  if (!spot?.marks.length || spot.address !== location.hash) return;
  const began = Date.now();
  let hit = 0;
  const eyes = new MutationObserver(find), timer = setTimeout(stop, PATIENCE);
  function stop() {
    eyes.disconnect();
    clearTimeout(timer);
    root.removeEventListener("scroll", find, true);
    for (const name of HANDS) removeEventListener(name, stop, true);
  }
  function find() {
    if (location.hash !== spot.address || Date.now() - began > PATIENCE || (hit && Date.now() - hit > SETTLES)) return stop();
    const body = bodyOf(root), marks = body ? [...body.querySelectorAll(MARKS)] : [];
    for (const [name, was] of spot.marks) {
      const el = marks.find((it) => nameOf(it) === name && it.offsetHeight);
      if (!el) continue;
      hit ||= Date.now();
      const off = top(el, body) - was;
      if (Math.abs(off) > 1) body.scrollTop += off;
      return;
    }
  }
  eyes.observe(root, { childList: true, subtree: true });
  root.addEventListener("scroll", find, true);
  for (const name of HANDS) addEventListener(name, stop, { capture: true, passive: true });
  find();
}
/** Notes the place whenever the page is put away: nobody says beforehand whether it will be thrown away. */
export function rememberSpot(root) {
  const note = () => shelf().set(NAME, { at: Date.now(), address: location.hash, fromMap: history.state?.map !== undefined, marks: look(root), open: [...root.querySelectorAll("article[data-id]:has(> .card-top.open)")].map((el) => el.dataset.id) });
  document.addEventListener("visibilitychange", () => document.hidden && note());
  addEventListener("pagehide", note);
}
