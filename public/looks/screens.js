// The four screens the player knows, in one set of elements for every look: what differs is in the colours and in forms.css.
// The people, towns and texts are those of the demo world. Nothing in here can send or change anything.
import { h } from "/hud/dom.js";
import { icon } from "/hud/icons.js";
import { portrait } from "/hud/portraits.js";
import { ATLAS } from "./atlas.js";
import { createChart } from "./chart.js";

export const SCREENS = [["start", "Start"], ["talk", "Talk"], ["card", "Card"], ["map", "Map"]];
const ADVISORS = [
  ["Aster", "crop", "Code smells", "1:30 pm", "I will compare the two lists of books awaiting repair", { n: 1, news: true }],
  ["Sable", "moustache", "Security", "1:25 pm", "Returned library cards no longer work at the borrowing desk", {}],
  ["Linnea", "bob", "User interface", "7:38 am", "Trying the new catalogue at Lantern", {}],
];

function face(id, town, mood = "open") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "4 1 56 56");
  svg.innerHTML = portrait(id, mood); // drawings of ours
  return h("span", { class: "face", "data-town": town, "aria-hidden": "true" }, svg);
}
const crest = (name, town) => h("span", { class: "crest", "data-town": town, "aria-hidden": "true" }, name.replace("The ", "")[0]);
const badge = (n) => h("span", { class: "badge" }, n);
const dot = () => h("span", { class: "dot", role: "img", "aria-label": "Something new" });
/** Where a look shows the map behind another screen, and which part of it. inside: it scrolls away with the page. */
const BACKDROPS = {
  lagoon: { start: { at: 0.42, span: 19 }, talk: { at: 0.66, span: 13 } },
  painted: { start: { at: 0.4, span: 15, inside: true } },
  mist: { start: { at: 0.36, span: 17, inside: true } },
  afloat: { start: { at: 0.17, span: 12.5 }, talk: { at: 0.5, span: 12.5 }, card: { at: 0.72, span: 12.5 } },
};
const rounded = (symbol, label, props, ...more) => h("button", { type: "button", class: "round", "aria-label": label, ...props }, icon(symbol, 22), more);

/**
 * @param d what survey gives. go(screen): opens another one. only(): somebody tapped what is only drawn
 * Returns { elements: { start, talk, card, map }, paint(form, manner, colors, mode), shown() }
 */
export function createScreens(d, state, { go, only }) {
  const [linden, birch, orla, jorenna] = state.towns.map((t) => t.governor.face), merrick = state.chancellor.governor.face;
  const just = { onclick: only };
  const writer = (to) => h("div", { class: "writer" }, rounded("plus", "Attach", { ...just, class: "round clip" }),
    h("button", { type: "button", class: "field", onclick: only }, h("span", null, "Write to " + to), icon("mic", 22)), rounded("send", "Send", { ...just, class: "round send" }));
  const doing = () => h("div", { class: "doing" }, icon("hammer", 16), h("span", null, "11 workers building: Sort returned books, Print shelf labels"), h("button", { type: "button", onclick: only }, "Stop"));

  // ---- The start page
  const pin = (name, id, town, n) => h("li", null, h("button", { type: "button", class: "pin", "data-town": town, onclick: () => go("talk") },
    h("span", { class: "art" }, face(id, town), badge(n)), h("span", { class: "name" }, dot(), h("span", null, name))));
  const row = (name, id, town, of, time, line, { n, news, calls }) => h("li", null, h("button", { type: "button", class: "row" + (news ? " unread" : "") + (town === null ? " framed" : ""), "data-town": town, onclick: () => go("talk") },
    h("span", { class: "art" }, face(id, town), n && badge(n)),
    h("span", { class: "over" }, h("strong", null, name), h("span", { class: "of" }, town !== null && crest(of, town), h("span", null, of)), h("time", null, time)),
    h("span", { class: "under" }, h("span", { class: "line" + (calls ? " calls" : "") }, line), news && dot())));
  const startChart = h("div", { class: "behind", "aria-hidden": "true" });
  const startPage = h("div", { class: "scroll" },
    h("ul", { class: "pins" }, pin("Merrick", merrick, 4, 1), pin("Linden", linden, 0, 2), pin("Orla", orla, 2, 4)),
    h("ul", { class: "rows" }, row("Brin", birch, 1, "Lantern", "now", "Visitors keep asking where to find the return slot.", { n: 3, news: true }),
      row("Jorenna", jorenna, 3, "Fernhollow", "38 min", "Shall I record the Saturday readings too?", { n: 1, calls: true })),
    h("h3", { class: "apart" }, "Advisors"),
    h("ul", { class: "rows" }, ADVISORS.map(([name, id, of, time, line, more]) => row(name, id, null, of, time, line, more))));
  const start = h("section", { class: "screen start", "aria-label": "The start page" }, startChart,
    h("header", null, rounded("map", "The map", { onclick: () => go("map") }), h("h2", null, "Governors"), rounded("plus", "New", just)),
    startPage,
    h("div", { class: "tray" }, rounded("menu", "Menu", just, dot()), h("button", { type: "button", class: "field", onclick: only }, icon("search", 20), h("span", null, "Search")),
      h("button", { type: "button", class: "waits", "aria-label": "12 wait for you", onclick: () => go("card") }, icon("choice", 22), badge(12))));

  // ---- The conversation
  const talkChart = h("div", { class: "behind", "aria-hidden": "true" });
  const said = (...inside) => h("div", { class: "said" }, inside);
  const table = (...rows) => h("table", null, rows.map((cells, n) => h("tr", null, cells.map((text) => h(n ? "td" : "th", null, text)))));
  const words = h("div", { class: "scroll" },
    h("p", { class: "when" }, "Yesterday 11:02 am"),
    h("p", { class: "mine" }, "Find a quicker way to sort the books in the returns cart."),
    said(h("p", null, h("strong", null, "The new labels make sorting a full cart twice as fast."), " The labels use letters as well as colours."),
      table(["Books", "Before", "Now"], ["200", "20 min", "10 min"], ["1000", "90 min", "45 min"])),
    h("p", { class: "mine" }, "Good. Try it on the next cart."),
    h("p", { class: "when" }, "Today 12:04 pm"),
    h("button", { type: "button", class: "letter", onclick: only }, face(merrick, 4), h("span", null, h("strong", null, "Merrick"), ", your chancellor, directed: Keep the reading room open until Thursday evening")),
    h("p", { class: "fresh" }, h("span", null, "New")),
    said(h("p", null, "The new cart labels are ready. A volunteer will try them.")),
    h("button", { type: "button", class: "leads", onclick: () => go("card") }, icon("choice", 20), h("span", null, h("strong", null, "Plan: label the returns carts"), h("small", null, "Waits for you")), icon("forward", 18)),
    said(h("p", null, "Lantern is still printing the signs for the tall shelves. Use the small shelves for the trial."), face(linden, 0, "busy")));
  const talk = h("section", { class: "screen talk", "aria-label": "A conversation", "data-town": 0 }, talkChart,
    h("header", null, rounded("back", "Back", { onclick: () => go("start") }, badge(12)), h("button", { type: "button", class: "who", onclick: only }, face(linden, 0, "busy"), h("span", null, h("strong", null, "Linden"), h("small", null, "Governor of " + state.towns[0].name))),
      rounded("map", "The map", { onclick: () => go("map") })),
    words, h("div", { class: "foot" }, doing(), writer("Linden")));

  // ---- A card in Waiting for you
  const options = h("div", { class: "choices" }), note = h("p", { class: "settled", role: "status" });
  function choose(el, label) {
    const undo = el.getAttribute("aria-pressed") === "true";
    for (const it of options.children) if (it.hasAttribute("aria-pressed")) it.setAttribute("aria-pressed", String(it === el && !undo));
    options.classList.toggle("taken", !undo);
    note.textContent = undo ? "" : `“${label}”. Tap it again to undo. Nobody hears of it, this is a demo.`;
  }
  options.append(...["One day", "One week", "30 days", "Until the next delivery"].map((label, n) => h("button", { type: "button", class: "choice", "aria-pressed": "false", onclick: (e) => choose(e.currentTarget, label) },
    h("i", { "aria-hidden": "true" }, "ABCD"[n]), h("span", null, label), n === 1 && h("small", null, "Suggested"), icon("check", 20))),
  h("button", { type: "button", class: "choice own", onclick: only }, h("i", { "aria-hidden": "true" }, icon("pen", 16)), h("span", null, "In my own words")));
  const details = h("div", { class: "details", hidden: true }, table(["", "One day", "One week", "30 days"], ["Change labels", "daily", "rarely", "almost never"], ["Review after", "1 day", "7 days", "30 days"]));
  const more = h("button", { type: "button", class: "unfold", "aria-expanded": "false", onclick() {
    details.hidden = !details.hidden;
    more.setAttribute("aria-expanded", String(!details.hidden));
  } }, icon("down", 18), h("span", null, "Details"));
  const asker = (name, id, town, under, time) => h("div", { class: "asker" }, face(id, town), h("span", null, h("strong", null, name), h("small", null, under)), h("time", null, time));
  const cardChart = h("div", { class: "behind", "aria-hidden": "true" });
  const card = h("section", { class: "screen card", "aria-label": "A card in Waiting for you" }, cardChart,
    h("header", null, rounded("back", "Back", { onclick: () => go("start") }), h("h2", null, "Waiting for you"), rounded("hourglass", "History", just), rounded("map", "The map", { onclick: () => go("map") })),
    h("div", { class: "scroll" },
      h("div", { class: "tabs" }, h("button", { type: "button", "aria-current": "true", onclick: only }, "Decisions ", badge(12)), h("button", { type: "button", onclick: only }, "Held back ", h("small", null, "4"))),
      h("article", { "data-town": 2 }, asker("Orla", orla, 2, "Governor of Harbor Gate", "2 min"), h("h3", { class: "asks" }, "When should we replace the temporary shelf labels?"),
        h("p", { class: "why" }, "The carts have paper tags for now. I suggest a week so we can count how many peel off before we order permanent ones."), more, details, options, note,
        h("div", { class: "last" }, h("button", { type: "button", class: "later", onclick: only }, "Later"), rounded("voteUp", "A good card", { ...just, class: "round quiet" }), rounded("voteDown", "A bad card", { ...just, class: "round quiet" }))),
      h("article", { "data-town": 1 }, asker("Brin", birch, 1, "Governor of Lantern", "4 min"), h("h3", { class: "asks" }, "May I put the return slot on the street sign?"), h("p", { class: "why" }, "People arriving after closing could find it from the pavement."))));

  // ---- The map with a town that is open
  const townAt = (index) => d.towns.find((t) => t.town === index);
  const tags = d.towns.map((t) => ({ x: t.x, y: t.y - 1.62, top: t.y - 1.36, el: h("button", { type: "button", class: "label", "data-town": t.town, onclick: () => open(t) }, h("i"), h("span", null, t.name), t.town === 0 && h("small", null, "15"), t.town === 1 && dot()) }));
  const settler = d.units.find((u) => u.kind === "settler");
  if (settler) tags.push({ x: settler.x, y: settler.y - 0.95, top: settler.y - 0.5, el: h("span", { class: "label tag" }, h("span", null, "Settler")) });
  const world = h("div", { class: "world" }, h("div", { class: "labels" }, tags.map(({ el }) => el)));
  const chip = (town, news) => {
    const tile = townAt(town), { name } = tile;
    return h("button", { type: "button", class: "chip", "data-name": name, onclick: () => open(tile) }, crest(name, town), h("span", null, name), news && dot());
  };
  const strip = h("nav", { class: "strip", "aria-label": "Towns" }, chip(4), chip(0), chip(1, true), chip(2, true), chip(3));
  const stat = (symbol, n, title) => h("span", { title }, icon(symbol, 18), h("b", null, n));
  const TOWNS = [ // in the order of the palettes
    ["Linden", linden, "Catalogue and returns at the fictional library", "Lantern is still printing the signs for the tall shelves. Use the small shelves for the trial.", "15 of 10", "9 standing"],
    ["Brin", birch, "The library website and everything visitors see", "Visitors keep asking where to find the return slot. The site answers it on the fourth page.", "2 of 10", "5 standing"],
    ["Orla", orla, "Borrower accounts and library cards", "The borrowing desk and the self-service station agree on the new card numbers.", "1 of 10", "3 standing"],
    ["Jorenna", jorenna, "Oral history and transcripts", "The oral history recording is ready for its captions.", "1 of 10", "1 standing"],
    ["Merrick", merrick, "The overview of every town", "Both reading rooms will stay open until Thursday evening.", "None", "None"]];
  const panel = h("aside", { class: "panel", "aria-label": "The town that is open" });
  function fill({ name, town }) {
    const [who, id, charter, last, workers, buildings] = TOWNS[town], drawer = (title, value) => h("button", { type: "button", class: "drawer", onclick: only }, h("span", null, title), h("small", null, value), icon("down", 18));
    panel.dataset.town = town;
    panel.replaceChildren(h("div", { class: "top" }, crest(name, town), h("span", null, h("h2", null, name), h("small", null, charter)), rounded("close", "Close the town", { onclick: () => map.classList.add("folded") })),
      h("div", { class: "inside" }, h("div", { class: "report" }, asker(who, id, town, town === 4 ? "Chancellor" : "Governor", "working now"), h("p", null, last), h("button", { type: "button", class: "btn", onclick: () => go("talk") }, icon("speech", 18), "4 more messages")),
        drawer("Workers", workers), drawer("Buildings", buildings)), h("div", { class: "foot" }, doing(), writer(who)));
    for (const it of strip.children) it.dataset.name === name ? it.setAttribute("aria-current", "true") : it.removeAttribute("aria-current");
  }
  function open(t) {
    fill(t);
    map.classList.remove("folded");
    chart.go(t);
  }
  const map = h("section", { class: "screen map", "aria-label": "The map with a town open" }, world,
    h("header", null, h("div", { class: "stats" }, stat("town", 5, "Towns"), stat("hammer", 18, "Workers"), stat("trader", 2, "Traders"), stat("hourglass", 42, "Turn")),
      h("button", { type: "button", class: "waits", "aria-label": "The governors. 12 wait for you", onclick: () => go("start") }, icon("crown", 22), badge(12))), strip,
    h("div", { class: "tools" }, rounded("plus", "Zoom in", { onclick: () => chart.zoom(1 / 1.35) }), rounded("minus", "Zoom out", { onclick: () => chart.zoom(1.35) }), rounded("fit", "Back to " + townAt(0).name, { onclick: () => chart.home() })),
    h("button", { type: "button", class: "turn", onclick: () => go("card") }, icon("choice", 24), h("span", null, "Allow or deny")), panel);
  fill(townAt(0));

  let above = false;
  const chart = createChart(world, d, { at: 0.3, tap: open, placed(project, scale) {
    for (const { x, y, top, el } of tags) { // on a rich map a label stands above the towers, however far away the map is
      const p = project(x, above ? top : y);
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, ${above ? "-100%" : "-50%"})`;
      el.classList.toggle("far", scale < 14);
    }
  } });
  const behind = { start: { el: startChart }, talk: { el: talkChart }, card: { el: cardChart } };
  return {
    elements: { start, talk, card, map },
    paint(form, manner, colors, mode) {
      above = manner in ATLAS;
      chart.set(manner, colors, mode);
      for (const [screen, it] of Object.entries(behind)) {
        const how = BACKDROPS[form]?.[screen];
        it.el.hidden = !how;
        if (!how) continue;
        if (screen === "start") (how.inside ? startPage : start).prepend(startChart);
        it.chart ??= createChart(it.el, d, { touch: false, ...how });
        it.chart.frame(how);
        it.chart.set(manner, colors, mode);
      }
    },
    /** The page shows the screens at another size. */
    refit() { for (const it of [chart, ...Object.values(behind).map((b) => b.chart)]) it?.refit(); },
    /** A conversation begins at its end, as in the app. */
    shown() { words.scrollTop = words.scrollHeight; },
  };
}
