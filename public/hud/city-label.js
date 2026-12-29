// What stands on the map for a city state: its name and what it is, and quietly what is going on with it. Never a word that it wrote.
import { h } from "./dom.js";
import { cities, townOf } from "./game.js";
import { icon } from "./icons.js";
import { when } from "./said.js";

const SIGN = { bot: "bot", people: "crowd", service: "terminal" };
/** The round seal with the sign of what it is. */
export const seal = (city, size = 26) => h("i", { class: "seal", vars: { size: size + "px" } }, icon(SIGN[city.sign], Math.round(size * 0.66)));
/** Since when somebody waits, to read after "since": 07:10, yesterday, Tue, 3 Dec. */
export const sinceWhen = (at) => when(at).replace("Yesterday", "yesterday");
/** What stands in a list, and at most that. */
export const newsOf = ({ name, news }) => (news > 1 ? `${news} new messages from ${name}` : news ? "New message from " + name : null);

export const cityLabels = () => cities().map((c) => {
  const waits = c.waiting && "waiting since " + sinceWhen(c.waiting.since), town = townOf(c.townId);
  return {
    id: c.id, q: c.q, r: c.r, cls: "city-name", sign: [c.name, c.sign, waits, c.news > 0],
    build: () => [h("span", { class: "city-plate" }, seal(c), h("b", null, c.name), c.news > 0 && h("i", { class: "dot" })), waits && h("small", null, waits)],
    label: [`${c.name}, a city state`, town && town.name + " talks to it", newsOf(c), c.waiting && `Waiting for an answer since ${sinceWhen(c.waiting.since)}`].filter(Boolean).join(". "),
  };
});
