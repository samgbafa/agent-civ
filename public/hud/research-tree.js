// The research view: what agents have looked into, are looking into, or could, and what builds on what. After the tree of technologies
// in Civilization. On a phone it goes from top to bottom, a branch for each subject; where there is room, from left to right by month.
import { branches, eras, signOf } from "/research.js";
import { game, townOf } from "./game.js";
import { h, live } from "./dom.js";
import { crest, icon } from "./icons.js";
import { goTo } from "./decision.js";
import { research, researchOf } from "./decisions.js";
import { STATUS } from "./labels.js";
import { researchAt } from "./route.js";
import { date, when } from "./said.js";
import { tally } from "./tally.js";

const NS = "http://www.w3.org/2000/svg", ROOMY = 3; // with so few that somebody has begun, each says more
const wide = matchMedia("(min-width: 700px)");
const svg = (name, props, ...kids) => {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
};

/** The sign of a question on a tile. How it is filled says how far it has come. */
export function medal(node, size) {
  const sign = icon(signOf(node), 12);
  for (const side of ["x", "y"]) sign.setAttribute(side, 6);
  return h("span", { class: "medal", "data-state": node.state, vars: { size: size + "px" } },
    svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { class: "tile", d: "M12 .8 21.700 6.400v11.200L12 23.200 2.300 17.600V6.400Z" }), sign));
}
export const STATE_ICON = { idea: "bulb", researching: "hourglass", researched: "scroll", used: "hammer" };
/** How far it has come, in a few words. */
export function stateLine({ state, status, at, usedIn }) {
  if (state === "idea") return "Idea, not begun";
  if (state === "used") return "In use: " + usedIn;
  if (state === "researched") return "Researched " + date(at);
  return status && !["starting", "working"].includes(status) ? "Being researched. " + STATUS.scout[status] : "Being researched since " + when(at).replace("Yesterday", "yesterday");
}
/** Where it comes from: { art, name }. */
export function originOf(node) {
  const town = townOf(node.townId);
  return node.scout ? { art: icon("scout", 15), name: town ? "Scout from " + town.name : "Scout" } : { art: town ? crest(town, 15) : icon("seal", 15), name: node.from };
}
const about = (node) => [node.id, node.title, node.question, node.sign, node.state, node.status, node.state === "researching" ? when(node.at) : node.at, node.usedIn, node.isNew, node.gist, townOf(node.townId)?.name, townOf(node.townId)?.color, node.from];

/** One question. also: titles of those that it builds on and no line leads to. */
function card(node, roomy, also = []) {
  roomy &&= node.state !== "idea";
  const { art, name } = originOf(node), more = roomy && (node.gist || node.question);
  return goTo(researchAt(node.id), { class: "finding" + (roomy ? " roomy" : ""), "data-k": "node:" + node.id, "data-state": node.state },
    medal(node, roomy ? 56 : 44),
    h("span", { class: "grow" },
      h("strong", null, node.title),
      h("span", { class: "facts-of" }, h("small", { class: "state-of" }, icon(STATE_ICON[node.state], 15), h("span", null, stateLine(node))), h("small", { class: "origin" }, art, h("span", null, name))),
      also.length > 0 && h("small", { class: "also" }, "Builds on " + also.join(", ")),
      more && h("span", { class: "point" }, more)), node.isNew && tally(0, "New"));
}

/** From top to bottom. */
function drawBranches(nodes, roomy) {
  const list = (all) => h("ul", null, all.map(({ node, also, kids }) => h("li", null, card(node, roomy, also.map((id) => researchOf(id).title)), kids.length > 0 && list(kids))));
  return h("div", { class: "branches" }, branches(nodes).map(({ area, roots }) => h("section", null, h("h2", null, area), list(roots))));
}

const monthOf = (at) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(at);
/** From left to right. A line begins at the right side of one and ends at the left side of the other. */
function drawEras(nodes, roomy) {
  const { eras: stretches, lanes, places, lines } = eras(nodes, monthOf), columns = stretches.at(-1).to + 1, byId = new Map(nodes.map((n) => [n.id, n]));
  const rowOf = ({ row }) => row + 3 + lanes.findIndex((l) => row < l.from + l.rows); // below the months and the names of the lanes
  const cards = new Map([...places].map(([id, place]) => {
    const el = card(byId.get(id), roomy);
    el.style.gridArea = `${rowOf(place)} / ${place.column + 1} / span ${roomy ? place.room : 1}`; // a long one beside several short ones does not push them apart
    return [id, el];
  }));
  const net = svg("svg", { class: "net", "aria-hidden": "true" });
  const el = h("div", { class: "eras", vars: { columns } }, net,
    stretches.map((s) => { const it = h("h2", { class: "era" }, h("span", null, s.name)); it.style.gridArea = `1 / ${s.from + 1} / -1 / ${s.to + 2}`; return it; }),
    lanes.map((l, n) => { const it = h("h3", { class: "lane" }, h("span", null, l.area)); it.style.gridArea = `${l.from + n + 2} / 1 / auto / -1`; return it; }),
    [...cards].sort(([a], [b]) => places.get(a).column - places.get(b).column || places.get(a).row - places.get(b).row).map(([, it]) => it));
  const occupied = new Set([...places.values()].map((p) => p.column + "," + p.row));
  function drawLines() {
    const box = (id) => { const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = cards.get(id); return { left: x, right: x + w, middle: y + Math.min(h / 2, 40), top: y }; };
    net.replaceChildren(...lines.map(([a, b]) => {
      const from = places.get(a), to = places.get(b), start = box(a), end = box(b);
      const isFree = (row) => Array.from({ length: to.column - from.column - 1 }, (_, n) => n + from.column + 1).every((c) => !occupied.has(c + "," + row));
      const out = start.right + 20, into = end.left - 20;
      const by = isFree(from.row) ? [[into, start.middle], [into, end.middle]] : isFree(to.row) ? [[out, start.middle], [out, end.middle]]
        : [[out, start.middle], [out, end.top - 8], [into, end.top - 8], [into, end.middle]]; // between two rows
      return svg("path", { d: rounded([[start.right, start.middle], ...by, [end.left, end.middle]]), "data-state": byId.get(b).state });
    }));
  }
  return { el, drawLines };
}
/** A path along these points, with soft corners. */
function rounded(points) {
  const all = points.filter(([x, y], n) => !n || x !== points[n - 1][0] || y !== points[n - 1][1]), R = 10;
  return all.map(([x, y], n) => {
    const before = all[n - 1], after = all[n + 1];
    if (!before) return `M${x} ${y}`;
    if (!after) return `L${x} ${y}`;
    const near = ([px, py]) => { const far = Math.hypot(px - x, py - y), r = Math.min(R, far / 2) / far; return `${x + (px - x) * r} ${y + (py - y) * r}`; };
    return `L${near(before)}Q${x} ${y} ${near(after)}`;
  }).join("");
}

let place = null; // how far the player had come in it
export function researchTree() {
  const tree = h("div", { class: "research-tree" }), body = h("div", { class: "body research", tabindex: 0, role: "region", "aria-label": "Research" }, tree);
  let lines = () => {}, landed = place === null;
  const eyes = new ResizeObserver(() => lines());
  eyes.observe(tree);
  function update() {
    const nodes = research(), sideways = wide.matches;
    live(tree, [sideways, nodes.map((n) => [about(n), n.area, n.buildsOn])], () => {
      lines = () => {};
      if (!nodes.length) return h("div", { class: "empty" }, icon("flask", 40), h("h2", null, "Nothing researched yet"), h("p", null, "What your towns and scouts look into stands here, and what builds on what."));
      const roomy = nodes.filter((n) => n.state !== "idea").length <= ROOMY;
      if (!sideways) return drawBranches(nodes, roomy);
      const drawn = drawEras(nodes, roomy);
      lines = drawn.drawLines;
      return drawn.el;
    });
    lines();
    if (landed) return;
    landed = true;
    [body.scrollLeft, body.scrollTop] = place;
  }
  return { body, update, stop() {
    place = [body.scrollLeft, body.scrollTop];
    eyes.disconnect();
  } };
}

/** The sign of it on the map. */
export const researchSign = {
  of: () => [Boolean(game.state.research), research().some((r) => r.isNew)],
  draw: () => game.state.research && goTo(researchAt(), { class: "stat research-sign", "data-k": "research", title: "Research" },
    icon("flask"), h("span", null, "Research"), tally(0, research().some((r) => r.isNew) && "New")),
};
