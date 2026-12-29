// What the player sees when a governor, the chancellor or an advisor works on a backup model: one quiet line, and what happened before.
import { game } from "./game.js";
import { h } from "./dom.js";
import { awayText, dayOf } from "./said.js";

export const nameOf = (id) => game.state.models.find((m) => m.id === id)?.name ?? String(id).split("/").at(-1);
const SHOWN = 8;

export const awayLine = (it) => awayText(it, nameOf);

const WHY = {
  limit: () => "Its accounts were used up",
  safety: () => "Its safety check stopped the work",
  player: () => "You chose it",
  agent: ({ by }) => (by ? by + " asked for it" : "An agent asked for it"),
  removed: () => "The one before was taken off the list",
  outside: () => "Changed in OMP or Paseo, not by the map",
};
/** The latest changes of model, newest first, or nothing when there were none. */
export function switchList(switches = []) {
  return switches.length > 0 && h("details", { class: "switches" }, h("summary", null, "Changes of model"),
    h("ul", { class: "list" }, switches.slice(-SHOWN).reverse().map((one) => h("li", null,
      h("span", null, `${dayOf(one.at)}: ${nameOf(one.from)} to ${nameOf(one.to)}`),
      h("small", { class: "muted" }, `${(WHY[one.why] ?? WHY.outside)(one)}. ` + (one.back ? `Back: ${dayOf(one.back)}.` : "Not back yet."))))));
}
/** The backups in the order in which they are tried. */
export const orderOf = (list) => (list.length ? "Backups in this order: " + list.map(nameOf).join(", ") : "No backups. It waits when its model has no room.");
