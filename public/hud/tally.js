// The sign for what waits, wherever one stands. A number always means the same: so many things need the player's answer or approval.
// Everything else that is new or wrong has a dot, and never a number.
import { h } from "./dom.js";

export const waitForYou = (n) => (n === 1 ? "1 waits for you" : n + " wait for you");
/** @param n from waitingCount. other: what else there is, in words, or nothing. bad: whether that is trouble */
export const tally = (n, other = null, bad = false) => n > 0
  ? h("b", { class: "count" }, n, h("span", { class: "sr" }, n === 1 ? " waits for you" : " wait for you"))
  : other && h("i", { class: "dot" + (bad ? " bad" : ""), role: "img", "aria-label": other });
