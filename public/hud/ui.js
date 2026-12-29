// Buttons that know when they are busy or failed, toasts, and panel headings.
import { game, render } from "./game.js";
import { h } from "./dom.js";
import { icon } from "./icons.js";
import { note } from "./usage.js";

const busy = new Set(), faults = new Map();
export const isBusy = (key) => busy.has(key);

/** Runs an order once at a time. Failure is kept beside the button named by key. */
export async function run(key, fn) {
  if (busy.has(key)) return;
  busy.add(key);
  faults.delete(key);
  const repaint = () => { game.rev++; render(); };
  repaint();
  try {
    return await fn();
  } catch (e) {
    faults.set(key, e.message);
  } finally {
    busy.delete(key);
    repaint();
  }
}
/** The same for orders given on the map, where only a toast can say what went wrong. */
export async function dare(key, fn) {
  const result = await run(key, fn);
  if (faults.has(key)) {
    toast(faults.get(key), { bad: true });
    faults.delete(key);
  }
  return result;
}
export const fault = (key) => faults.has(key) && h("p", { class: "problem", role: "alert" }, faults.get(key));
export const clearFault = (key) => faults.delete(key);

export function cmd(key, label, fn, { symbol, cls = "", disabled, title, submit } = {}) {
  return h("button", {
    type: submit ? "submit" : "button", class: "btn " + cls, "data-k": key, title, disabled: !!disabled,
    "aria-disabled": busy.has(key) ? "true" : null,
    onclick: submit ? null : () => busy.has(key) || fn(),
  }, symbol && icon(symbol, 18), label);
}

const tray = document.getElementById("toasts");
export function toast(text, { symbol = "scroll", bad = false, go, connection = false } = {}) {
  if (bad) note("warning");
  const el = h(go ? "button" : "div", { class: "toast" + (bad ? " bad" : "") + (connection ? " connection" : ""), type: go ? "button" : null, role: bad ? "alert" : null, onclick: go && (() => { el.remove(); go(); }) },
    icon(bad ? "flame" : symbol, 20), h("span", null, text));
  for (const other of [...tray.children]) if (other.textContent === text) other.remove(); // said again, it stands there once
  tray.append(el);
  while (tray.children.length > 3) tray.firstChild.remove();
  setTimeout(() => el.remove(), bad ? 9000 : 5500);
}

/** written: the title is a sentence somebody wrote, not a name. */
export const head = ({ art, title, sub, color, tools, written }) =>
  h("div", { class: "head", vars: color && { c: color } }, h("span", { class: "grip" }), art,
    h("div", null, h("h2", { tabindex: -1, class: written && "written", title: written && title }, title), sub && h(sub instanceof Element ? "div" : "p", null, sub)), h("div", { class: "tools" }, tools));

/** Enter sends on a keyboard. On a touch screen it is a new line. */
export const sendsOnEnter = (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || matchMedia("(pointer: coarse)").matches) return;
  e.preventDefault();
  e.target.form.requestSubmit();
};
