// Shows a text that a stranger wrote and that may be an attack, on agents or on this page. It goes in as text nodes and nothing
// else: no links, no pictures, no marks that mean something. What stands there as a code is for held-text.js to say.
import { h, plural } from "./dom.js";
import { read } from "./held-text.js";

const drawn = (page) => page.map(({ text, code }) => (code ? h("b", null, text) : text));

/** The first letters of a text, for where the rest is a tap away and that is said. */
export const beginning = (text, letters = text.length) => drawn(read(letters < text.length ? text.slice(0, letters).replace(/[\uD800-\uDBFF]$/, "") : text).next().value.page);
/** A text in a box, one part at a time, so that none can hold the page up: { part, last, to, turn }. last: whether this part is the end. to: how far it goes. */
export function inParts(text, box) {
  const reading = read(text), parts = [reading.next()]; // one more than is shown, to know whether there is one
  const shown = {
    part: 0, last: false, to: 0,
    turn(by) {
      if (by > 0 ? shown.last : shown.part <= 1) return; // a second tap before the page is drawn anew
      const n = shown.part + by;
      if (parts.length === n) parts.push(reading.next());
      const { page, to } = parts[n - 1].value;
      Object.assign(shown, { part: n, last: parts[n].done, to });
      box.replaceChildren(...drawn(page));
    },
  };
  shown.turn(1);
  return shown;
}
/** Which part this is, or "" for all of it. */
export const partOf = ({ part, last, to }, text) => (part === 1 && last ? "" : `Part ${part}, ${last ? "the last" : `to ${Math.floor((to / text.length) * 100)}%`} of `);

/** The text in its frame: { el, end, shown, turn }. end: the line below it. shown: see inParts */
export function strangerText(text) {
  const size = plural(text.length, "character").replace(/^\d+/, (n) => Number(n).toLocaleString("en"));
  const place = h("span"), box = h("div", { class: "words", translate: "no" }), end = h("p", { class: "ends" }), shown = inParts(text, box);
  function says() {
    place.textContent = partOf(shown, text) + size;
    end.textContent = !text ? "The text is empty" : shown.last ? "End of the stranger’s text" : `End of part ${shown.part}. The text goes on`;
  }
  says();
  return {
    el: h("section", { class: "stranger", "aria-label": "What a stranger wrote" }, h("p", { class: "begins" }, h("strong", null, "Written by a stranger"), place), box, end),
    end, shown, turn(by) { shown.turn(by); says(); },
  };
}
