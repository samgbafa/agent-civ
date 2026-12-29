// Research: the questions that somebody looked into, and what builds on what. The server and the page both go by this.
import { linesOf } from "./hud/pyramid.js";

/** How far a question has come, in order. A report is there from "researched" on. */
export const STATES = { idea: "Idea", researching: "Being researched", researched: "Researched", used: "In use" };
/** How agents may write a state. */
export const stateIn = (words) => {
  const said = String(words).trim().toLowerCase().replace(/[\s_-]+/g, " ");
  return { "being researched": "researching", "in research": "researching", "in use": "used", done: "researched" }[said] ?? (Object.hasOwn(STATES, said) ? said : null);
};

/** What a question can show as its sign: names of drawings in hud/icons.js. */
export const SIGNS = {
  talk: "speech", voice: "mic", security: "seal", money: "gauge", speed: "hourglass", design: "pen", phone: "phone", code: "terminal", agents: "bot", people: "crowd",
  trade: "trader", files: "file", search: "search", building: "hammer", places: "map", rules: "scroll", question: "flask",
};
const GUESS = [
  ["talk", /\b(?:messag|talk|chat|communicat|conversation|board|forum|mail|inbox)/i], ["voice", /\b(?:voice|speech|audio|dictat|transcri|record)/i],
  ["security", /\b(?:secur|secret|passkey|permission|encrypt|attack|sign-?in|login|privacy)/i], ["money", /\b(?:cost|pric|pay|money|billing|budget|usage limit)/i],
  ["speed", /\b(?:speed|slow|fast|latency|performance)/i], ["phone", /\b(?:phone|iphone|mobile|android)/i], ["design", /\b(?:design|picture|colou?r|layout|typograph)/i],
  ["trade", /\b(?:shar|sync|exchange|deliver)/i], ["agents", /\bagents?\b/i], ["code", /\b(?:code|sdk|api|cli|library|test)/i], ["people", /\b(?:user|people|visitor|customer|team)/i],
];
/** The sign that its author chose, or else one that goes with its words. */
export const signOf = ({ sign, title, question }) => SIGNS[sign] ?? SIGNS[GUESS.find(([, words]) => words.test(title))?.[0] ?? GUESS.find(([, words]) => words.test(question ?? ""))?.[0] ?? "question"];

/** What a title is called in addresses, files and "builds-on". */
export const slug = (title) => title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60).toWellFormed().replace(/^-+|-+$/g, "");

const NAME = 56; // letters
/** A short name for a question that nobody has named: its first words, up to a sensible break. Never a path or an address. */
export function nameFor(question) {
  const words = question.replace(/(?:https?:\/\/|~?\/)[^\s,;]*[^\s,;.?!]/g, "…").replace(/\s+/g, " ").trim(), sentence = words.split(/(?<=[?!])\s|\.\s|[;:]\s/)[0], before = sentence.split("…")[0].trim();
  const first = before.split(" ").length > 2 || before === sentence ? before : /\p{L}/u.test(sentence) ? sentence : "A question";
  if (first.length <= NAME && first.length === words.length) return words;
  const part = first.split(/,\s|\s[–—]\s|\s\(/)[0], cut = part.length <= NAME ? part : part.slice(0, NAME + 1).replace(/\s+\S*$/, "");
  return cut.replace(/(?:[,\s]+(?:and|or|but|so|that|which|whose|who|is|are|in|on|at|to|of|for|from|with|by|the|an?|we|its?))+$/i, "") || cut;
}

/** A report in its parts: { lead, sections: [{ title, text }] }. The lead is what stands above the first heading: the main point. */
export function partsOf(text) {
  const lead = [], sections = [];
  for (const [line, code] of linesOf(text)) {
    const title = !code && /^##\s+(\S.*?)\s*#*$/.exec(line)?.[1];
    if (title) sections.push({ title, lines: [] });
    else (sections.at(-1)?.lines ?? lead).push(line);
  }
  const join = (lines) => lines.join("\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  return { lead: join(lead), sections: sections.map(({ title, lines }) => ({ title, text: join(lines) })) };
}

/** Parents before children, each with those of its parents that are there: [{ node, from }]. What would go round in a circle is left out. */
export function inOrder(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n])), done = new Set(), under = new Set(), out = [];
  function visit(node) {
    if (done.has(node.id)) return true;
    if (under.has(node.id)) return false;
    under.add(node.id);
    const from = [...new Set(node.buildsOn)].filter((id) => byId.has(id) && visit(byId.get(id)));
    done.add(node.id);
    out.push({ node, from });
    return true;
  }
  for (const node of nodes.toSorted((a, b) => a.at - b.at)) visit(node);
  return out;
}

/**
 * From top to bottom, a branch for each area, the one with the latest on top: [{ area, roots: [{ node, also, kids }] }].
 * A question stands below the one in its area that it builds on (kids). also: the IDs of the others that it builds on.
 */
export function branches(nodes) {
  const areas = new Map();
  for (const { node, from } of inOrder(nodes)) {
    if (!areas.has(node.area)) areas.set(node.area, { area: node.area, roots: [], all: new Map() });
    const { all, roots } = areas.get(node.area), under = from.findLast((id) => all.has(id)), it = { node, also: from.filter((id) => id !== under), kids: [] };
    all.set(node.id, it);
    (under ? all.get(under).kids : roots).push(it);
  }
  const latest = (it) => Math.max(it.node.at, ...it.kids.map(latest)), sorted = (list) => list.map((it) => ({ ...it, kids: sorted(it.kids) })).sort((a, b) => latest(b) - latest(a));
  return [...areas.values()].map(({ area, roots }) => ({ area, roots: sorted(roots) })).sort((a, b) => latest(b.roots[0]) - latest(a.roots[0]));
}

/**
 * From left to right as in Civilization: a lane for each area, a stretch for each month, and at the end what nobody has begun.
 * { eras: [{ name, from, to }], lanes: [{ area, from, rows }], places: Map(id -> { column, row, room }), lines: [[id, id]] }. Columns and rows count from 0.
 * room: how many rows of its lane are free from there on down.
 * @param monthOf (ms) => what a month is called
 */
export function eras(nodes, monthOf) {
  const order = inOrder(nodes), areas = [...new Set(order.map(({ node }) => node.area))], deep = areas.length > 4 ? 1 : areas.length > 2 ? 2 : 4; // rows of a lane
  const monthKey = (at) => { const d = new Date(at); return d.getFullYear() * 12 + d.getMonth(); };
  const era = new Map(); // ID -> its month. What builds on something cannot stand before it
  for (const { node, from } of order) era.set(node.id, Math.max(node.state === "idea" ? Infinity : monthKey(node.at), ...from.map((id) => era.get(id))));
  const taken = new Set(), places = new Map(), stretches = [];
  let start = 0;
  for (const month of [...new Set(era.values())].sort((a, b) => a - b)) {
    const here = order.filter(({ node }) => era.get(node.id) === month);
    let end = start;
    for (const { node, from } of here) {
      const lane = areas.indexOf(node.area), wish = from.map((id) => places.get(id)).find((p) => p.lane === lane)?.level ?? 0;
      let column = Math.max(start, ...from.map((id) => places.get(id).column + 1)), level;
      const isFree = (n) => !taken.has([lane, column, n].join());
      while ((level = [wish, ...Array(deep).keys()].find(isFree)) === undefined) column++;
      taken.add([lane, column, level].join());
      places.set(node.id, { column, lane, level });
      end = Math.max(end, column);
    }
    stretches.push({ name: month === Infinity ? "Not begun" : monthOf(Math.min(...here.filter(({ node }) => monthKey(node.at) === month).map(({ node }) => node.at))), from: start, to: end });
    start = end + 1;
  }
  let row = 0;
  const lanes = areas.map((area, lane) => {
    const rows = 1 + Math.max(...[...places.values()].filter((p) => p.lane === lane).map((p) => p.level)), from = row;
    row += rows;
    return { area, from, rows };
  });
  return {
    eras: stretches, lanes, lines: order.flatMap(({ node, from }) => from.map((id) => [id, node.id])),
    places: new Map([...places].map(([id, { column, lane, level }]) => [id, { column, row: lanes[lane].from + level, room: Array.from({ length: lanes[lane].rows - level - 1 }, (_, n) => taken.has([lane, column, level + n + 1].join())).concat(true).indexOf(true) + 1 }])),
  };
}
