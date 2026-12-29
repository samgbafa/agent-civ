// Pictures on a card: small in its details, large above them. A tap shows one on all of the screen, see viewer.js.
import { h, live } from "./dom.js";
import { placeOf } from "./grouped.js";
import { icon } from "./icons.js";
import { isAway, isThin, shownAt } from "./link.js";
import { keptPicture } from "./offline.js";
import { markable, saidSpots } from "./spots.js";
import { enlarge } from "./viewer.js";

const TALL = 440; // px. A screenshot of a phone would fill the screen otherwise

const missing = (picture, alt) => h("p", { class: "shot none" }, icon("file", 20), h("span", null, `${alt ? `“${alt}”` : "A picture"} is not shown: ${picture?.why ?? "the app does not have it"}.`));
const absent = new Set(); // what brings back a picture that did not come because there was no connection
document.addEventListener("civ:connected", () => { for (const again of [...absent]) absent.delete(again), again(); });
const loaded = new Set(); // addresses of pictures that have come on this page
// Only look in the offline store here: WebKit can go to the server even with the browser's only-if-cached mode.
/** On a thin line a picture waits for a tap, unless it is here already. offer: the button for that. show: draws the picture from an address. */
export function onTap(place, src, offer, show) {
  let isOn = false;
  const on = (address = src) => { if (!isOn) isOn = true, absent.delete(again), show(address); }, again = () => { if (place.isConnected) isThin() ? absent.add(again) : on(); };
  offer.addEventListener("click", (e) => { e.stopPropagation(); on(); });
  absent.add(again); // when the line is well again, it comes by itself
  place.replaceChildren(offer);
  void keptPicture(src).then((address) => address && on(address));
}
/** The picture in the room that is kept for it, as a button. It is the small copy, and names the whole one. */
function framed(picture, alt) {
  const { width, height } = picture, frame = h("div", { class: "shot-frame" }), src = shownAt(picture, true);
  const image = h("img", { "data-whole": shownAt(picture), "data-src": picture.src, alt, width, height, decoding: "async", loading: "lazy", onload: () => loaded.add(src), onerror: async () => {
    const kept = !image.src.startsWith("blob:") && await keptPicture(src);
    if (kept) return void (image.src = kept);
    const away = isAway();
    if (away) absent.add(() => frame.isConnected && begin());
    frame.replaceChildren(h("span", { class: "problem", role: "status" }, away ? "This picture is not on this device. It comes when there is a connection." : "This picture could not be opened."));
  } });
  const button = frame.enlarger = h("button", { type: "button", "aria-label": "Enlarge " + (alt || "the picture"), onclick: (e) => enlarge(e.currentTarget) }, image);
  const draw = (address = src) => { image.src = address; frame.replaceChildren(button); };
  const begin = () => (isThin() && !isAway() && !loaded.has(src) ? onTap(frame, src, h("button", { type: "button", class: "load" }, icon("file", 20), h("span", null, "Show the picture"), alt && h("span", { class: "sr" }, ": " + alt)), draw) : draw());
  begin();
  return frame;
}

/** A picture that an agent shows. picture: as the state has it, or undefined when nobody knows it. */
export function shot(picture, alt) {
  if (!picture?.id) return missing(picture, alt);
  const { width, height } = picture;
  return h("figure", { class: "shot", vars: { most: Math.min(width, Math.round((TALL * width) / height)) + "px", ratio: `${width} / ${height}`, least: width > height * 1.2 ? "250px" : "130px" } },
    framed(picture, alt), alt && h("figcaption", null, alt));
}

/** An option with its picture beside it. The picture opens, and the words choose. */
export function withPicture(button, option, pictures = []) {
  if (!option.picture) return button;
  const picture = pictures.find((p) => p.src === option.picture);
  return h("div", { class: "with-picture" }, button, picture?.id ? framed(picture, option.label) : h("span", { class: "problem" }, `Its picture is not shown: ${picture?.why ?? "the app does not have it"}.`));
}

const swiped = new Map(); // gallery -> how far the player had come, for when it is drawn anew
/**
 * Pictures to swipe through, as wide as the card. All have the same room, so that nothing moves on the way.
 * @param id names it. items: [{ src, alt }]. pictures: as the state has them. below: what stands with each of them, as elements.
 *   marks: { card, can, asks }, where the player can say something about spots on them. can: whether they can now. asks: see `speakable`
 * @returns {HTMLElement} its `refresh` shows the spots as they are now
 */
export function gallery(id, items, pictures = [], below = [], marks = null) {
  const all = items.map(({ src, alt }) => ({ alt, picture: pictures.find((p) => p.src === src) })), several = all.length > 1;
  const shapes = all.flatMap(({ picture }) => (picture?.id ? picture.width / picture.height : []));
  const said = items.map(() => h("div", { class: "spots" })), pinned = [];
  const slides = h("div", { class: "slides", tabindex: several ? 0 : null, role: several ? "region" : null, "aria-label": several ? `${all.length} pictures` : null }, all.map(({ picture, alt }, n) => {
    const caption = (alt || several) && h("figcaption", null, several && h("span", { class: "nth" }, `${n + 1} of ${all.length}`), alt);
    if (!picture?.id) return h("div", { class: "slide" }, missing(picture, alt), below[n]);
    const frame = framed(picture, alt);
    frame.enlarger.append(pinned[n] = h("span", { class: "pins" }));
    return h("figure", { class: "shot slide", vars: { shape: picture.width / picture.height } }, frame, caption, said[n], below[n]);
  }));
  const el = h("div", { class: "gallery" + (several ? " several" : ""), vars: shapes.length ? { tallest: Math.min(...shapes) } : null }, slides);
  el.refresh = () => {
    const spots = marks ? saidSpots(marks.card) : [], can = Boolean(marks?.can());
    for (const [n, { src }] of items.entries()) if (pinned[n]) {
      const mine = spots.filter(({ draft }) => draft.src === src), open = (spot) => enlarge(pinned[n].parentElement, spot);
      live(pinned[n], mine.map(({ draft: { x, y } }) => [x, y]), () => mine.map(({ draft: { x, y } }, i) => h("span", { class: "pin", vars: { x: x + "%", y: y + "%" } }, h("span", null, i + 1))));
      live(said[n], [can, mine.map(({ name, draft: { x, y, text } }) => [name, x, y, text])], () => [
        mine.map(({ name, draft }, i) => h("button", { type: "button", class: "said-spot", "data-k": name, onclick: () => open(name) }, h("b", null, i + 1), h("span", null, h("small", null, placeOf(draft)), " ", draft.text || "…"))),
        can && h("button", { type: "button", class: "btn plain quiet mark-spot", "data-k": "mark:" + n, onclick: () => open() }, icon("pen", 17), mine.length ? "Another spot" : "Say something about a spot")]);
    }
  };
  if (marks) markable.set(el, { ...marks, changed: () => el.refresh() });
  el.refresh();
  if (!several) return el;
  const go = (by) => slides.scrollBy({ left: by * slides.children[0].offsetWidth, behavior: "smooth" });
  el.append(...[[-1, "back", "The picture before"], [1, "forward", "The next picture"]].map(([by, symbol, title]) => h("button", { type: "button", class: "btn turn-to " + symbol, title, "aria-label": title, onclick: () => go(by) }, icon(symbol, 20))));
  slides.addEventListener("scroll", () => { if (slides.isConnected) swiped.set(id, slides.scrollLeft); }, { passive: true });
  if (swiped.get(id)) requestAnimationFrame(() => { slides.scrollLeft = swiped.get(id); });
  return el;
}
