// The switch between today's look and the new one, in the menu. It counts for this device, at once and without a reload.
import { chosenLook, onLook, setLook } from "/look.js";
import { h, live } from "./dom.js";
import { icon } from "./icons.js";

const MODES = { light: "Light", dark: "Dark", device: "Like this device" };

/** The letters of a look have their own size. What was at the top of a page stays there, and so does its end. */
function inPlace(change) {
  const top = (el) => el.getBoundingClientRect().top;
  const pages = [...document.querySelectorAll("#council :is(.body, .side > .scroll)")].filter((box) => box.scrollTop > 0).map((box) => {
    const line = [...box.querySelectorAll("p, li, h2, h3, h4, pre, tr, button")].find((el) => el.getBoundingClientRect().bottom > top(box));
    return { box, line, was: line && top(line), low: box.scrollHeight - box.scrollTop - box.clientHeight < 60 };
  });
  change();
  for (const { box, line, was, low } of pages) box.scrollTop = low ? box.scrollHeight : box.scrollTop + (line ? top(line) - was : 0);
}

export function lookBox() {
  const el = h("div", { class: "look-box" });
  const choose = (change) => { inPlace(() => setLook(change)); paint(); }; // a choice that changes nothing one can see is told to nobody
  function paint() {
    const { id, mode } = chosenLook(), on = id === "mist";
    live(el, [on, mode], () => [
      h("button", { type: "button", class: "look-switch", role: "switch", "aria-checked": String(on), "data-k": "look", onclick: () => choose({ id: on ? "today" : "mist" }) },
        icon("shade", 24), h("span", { class: "grow" }, "New look"), h("i", { class: "knob" })),
      on && h("div", { class: "modes", role: "group", "aria-label": "Light or dark" }, Object.entries(MODES).map(([key, name]) =>
        h("button", { type: "button", "data-k": "mode:" + key, "aria-pressed": String(key === mode), onclick: () => choose({ mode: key }) }, name))),
    ]);
  }
  onLook(paint);
  paint();
  return el;
}
