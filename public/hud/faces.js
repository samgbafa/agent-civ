// A governor as a small picture: the face in a medallion of the town's colour, like the pieces on the map.
import { shield } from "./colors.js";
import { h } from "./dom.js";
import { portrait } from "./portraits.js";
import { waitingCount } from "./decisions.js";

/** What a face looks like it is doing: busy with work, awake because it needs the player or has something new, or at rest. */
export const moodOf = ({ id, status, unread }, busy = false) =>
  waitingCount((it) => it.agentId === id) || ["waiting", "error"].includes(status) ? "open" : busy || ["working", "starting"].includes(status) ? "busy" : unread ? "open" : "rest";

/** @param busy whether the town works, also while its governor waits for the workers */
export function face(town, size, busy = false) {
  const { governor, color } = town;
  return medallion(governor.face, color, size, moodOf(governor, busy));
}
export function medallion(id, color, size, mood = "open") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "4 1 56 56");
  svg.innerHTML = portrait(id, mood); // drawings of ours, no text of anybody
  return h("span", { class: "face", "aria-hidden": "true", "data-mood": mood, vars: { size: size + "px", field: shield(color).fill } }, svg);
}
