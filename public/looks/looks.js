// Trying looks for the app: the same four screens in every look, a few things to change, and the player's marks at the end.
// The app itself loads nothing from here.
import { h, copy } from "/hud/dom.js";
import { icon } from "/hud/icons.js";
import { generate } from "/world.js";
import { demoState } from "/demo.js";
import { hexPoints } from "./drawing.js";
import { createChart, survey } from "./chart.js";
import { SCREENS, createScreens } from "./screens.js";
import { ACCENTS, ACCENT_NAMES, CORNERS, LOOKS, MAPS, ROOM, ROUND, TYPES, colorsOf, lookOf, on, settingsOf } from "./palettes.js";
import { isEmpty, saidBefore, summary, titleOfMix } from "./words.js";
import { lasts, mark, marksOf, mine, save, startOver } from "./marks.js";
import { createSending, findTown } from "./sending.js";

const $ = (id) => document.getElementById(id), stage = $("stage"), dock = $("dock"), sheets = $("sheets"), root = document.documentElement;
const wide = matchMedia("(min-width: 900px)"), demo = new URLSearchParams(location.search).has("demo");
const PHONE = [402, 858]; // the size of a screen where all four stand side by side

const SVG = "http://www.w3.org/2000/svg";
const SIGNS = {
  sliders: "M4 7h9M18.500 7H20M4 17h1.500M11 17h9M15.700 9.700a2.700 2.700 0 1 0 0-5.400 2.700 2.700 0 0 0 0 5.400ZM8.300 19.700a2.700 2.700 0 1 0 0-5.400 2.700 2.700 0 0 0 0 5.400Z",
  heart: "M12 20.300C5.500 15.800 3 12.600 3 9.200 3 6.600 5 4.700 7.400 4.700c1.900 0 3.600 1 4.600 2.800 1-1.800 2.700-2.800 4.600-2.800C19 4.700 21 6.600 21 9.200c0 3.400-2.500 6.600-9 11.100Z",
  flip: "M4 8.500h15M15 4.500l4 4-4 4M20 15.500H5M9 11.500l-4 4 4 4",
};
function sign(name, size = 22) {
  const svg = document.createElementNS(SVG, "svg"), path = document.createElementNS(SVG, "path");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, class: "icon", "aria-hidden": "true" })) svg.setAttribute(k, v);
  path.setAttribute("d", SIGNS[name]);
  svg.append(path);
  return svg;
}

// ---- What the page says for a moment

let quiet;
function say(text, undo) {
  clearTimeout(quiet);
  $("says").replaceChildren(h("p", null, h("span", null, text), undo && h("button", { type: "button", onclick() { $("says").replaceChildren(); undo(); } }, "Undo")));
  quiet = setTimeout(() => $("says").replaceChildren(), undo ? 8000 : 2600);
}

// ---- The look that is shown

/** A tile of the map as a shape that a face can be cut to, as round as the corners are. */
const soft = document.createElementNS(SVG, "clipPath");
soft.append(document.createElementNS(SVG, "path"));
{
  const holder = document.createElementNS(SVG, "svg");
  for (const [el, props] of [[soft, { id: "tile", clipPathUnits: "objectBoundingBox" }], [holder, { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute" }]]) for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  holder.append(soft);
  document.body.append(holder);
}

const changesOf = (id) => mine.changes[id] ?? {};
const settings = () => settingsOf(lookOf(mine.look), changesOf(mine.look));
/** Changes one thing about the look that is shown. What is again as it came is no change. */
function change(name, value) {
  const was = settingsOf(lookOf(mine.look)), all = { ...changesOf(mine.look), [name]: value };
  if (was[name] === value) delete all[name];
  mine.changes[mine.look] = all;
  save();
  paint();
}
function show(id) {
  if (id === mine.look) return;
  [mine.other, mine.look] = [mine.look, id];
  save();
  paint();
}
const isOld = (l) => l.round === 1;
let unfolded = false; // whether the first round is in sight
/** The looks one can go through: the new ones and those to compare with. The first round only for somebody who is there. */
const inSight = () => (unfolded || isOld(lookOf(mine.look)) ? LOOKS : LOOKS.filter((l) => !isOld(l)));
function step(by) {
  const all = inSight();
  show(all[(all.findIndex((l) => l.id === mine.look) + by + all.length) % all.length].id);
}
function go(screen) {
  mine.screen = screen;
  save();
  for (const [id] of SCREENS) phones[id].toggleAttribute("data-here", id === screen);
  if (screen === "talk") screens.shown();
  paintDock();
  sheet?.paint();
}

function paint() {
  const look = lookOf(mine.look), s = settings(), c = colorsOf(s), corner = CORNERS[s.round], type = TYPES[s.type];
  Object.assign(stage.dataset, { form: look.id, family: look.family ?? "", mode: s.mode, room: s.room });
  stage.toggleAttribute("data-ink", Boolean(look.ink));
  const names = { bg: c.bg, surface: c.surface, raised: c.raised, sunk: c.sunk, line: c.line, ink: c.ink, soft: c.soft, accent: c.accent, "on-accent": c.onAccent, "accent-ink": c.accentInk, alert: c.alert, "on-alert": c.onAlert, "alert-ink": c.alertInk,
    me: c.me, "on-me": c.onMe, them: c.them, r: corner + "px", full: s.round > 1 ? "999px" : corner + "px", text: type.text, title: type.title ?? type.text };
  c.towns.forEach((t, n) => { names["t" + n] = t; names["o" + n] = on(t); names["w" + n] = c.tints[n]; });
  // Stones: no side is quite like the other, and straight corners make them straight.
  const bent = (sides) => sides.map((v) => 12 + ((v - 12) * corner) / 32 + "%");
  [[47, 53, 52, 48, 56, 50, 50, 44], [54, 46, 47, 53, 48, 54, 46, 52], [50, 50, 55, 45, 45, 55, 48, 52]].forEach((sides, n) => { const b = bent(sides); names["stone" + n] = `${b.slice(0, 4).join(" ")} / ${b.slice(4).join(" ")}`; });
  soft.firstChild.setAttribute("d", hexPoints(0.04 + corner / 110));
  for (const [name, value] of Object.entries(names)) stage.style.setProperty("--" + name, value);
  document.querySelector("meta[name=theme-color]").content = mine.screen === "map" ? c.fog : c.bg;
  screens.paint(look.id, s.map, c, s.mode);
  if (mine.screen === "talk" || wide.matches) screens.shown();
  paintDock();
  sheet?.paint();
}

// ---- The controls of this page

const button = (label, onclick, ...inside) => h("button", { type: "button", "aria-label": label, onclick }, inside);
const places = h("div", { class: "seg places", role: "group", "aria-label": "Screens" }, SCREENS.map(([id, name]) => h("button", { type: "button", "data-id": id, onclick: () => go(id) }, name)));
const name = h("button", { type: "button", class: "name", "aria-haspopup": "dialog", onclick: () => toggle("all") });
const other = h("button", { type: "button", class: "flip", onclick: () => show(mine.other) });
const marker = button("Like it or not", () => toggle("marks"), sign("heart")), mixer = button("Mix", () => toggle("mix"), sign("sliders"));
const result = h("button", { type: "button", class: "result", onclick: () => toggle("result") });
const tabs = h("div", { class: "tabs-of-looks", role: "group", "aria-label": "Looks" }, LOOKS.map((l) => h("button", { type: "button", "data-id": l.id, class: { 0: "compared", 1: "old" }[l.round], onclick: () => show(l.id) }, l.name)));
const older = h("button", { type: "button", class: "older", onclick() { unfolded = !unfolded; paintDock(); } });
tabs.append(older);
const about = h("p", { class: "about" }), home = () => h("a", { href: demo ? "/?demo#governors" : "/#governors" }, "Back to Agent Civ");
dock.append(
  button("Hide these controls", () => bare(true), h("i")),
  h("div", { class: "line first" }, places, result),
  h("div", { class: "line" }, button("The look before", () => step(-1), icon("back", 22)), name, button("The next look", () => step(1), icon("forward", 22)), tabs, other, marker, mixer),
  about,
);
dock.firstChild.className = "handle";
marker.className = "marker";
mixer.className = "mixer";
const back = button("Show the controls", () => bare(false), sign("sliders", 20));
back.id = "back";
document.body.append(back);
function bare(yes) {
  close();
  document.body.classList.toggle("bare", yes);
  fit();
}

function paintDock() {
  const look = lookOf(mine.look), m = mine.marks[look.id], n = LOOKS.filter(({ id }) => mine.marks[id] && !isEmpty({ marks: { [id]: mine.marks[id] } })).length + (mine.chosen ? 1 : 0);
  for (const it of places.children) it.setAttribute("aria-pressed", String(it.dataset.id === mine.screen));
  const all = inSight();
  older.textContent = all.length === LOOKS.length ? "Fold" : "First round";
  older.hidden = isOld(look);
  for (const it of tabs.children) {
    if (it === older) continue;
    it.hidden = !all.some((l) => l.id === it.dataset.id);
    it.setAttribute("aria-pressed", String(it.dataset.id === look.id));
    it.classList.toggle("chosen", mine.chosen?.id === it.dataset.id);
  }
  name.replaceChildren(h("span", null, look.name), ...(Object.keys(changesOf(look.id)).length ? [h("small", null, "mixed")] : []));
  name.setAttribute("aria-label", look.name + ". All looks");
  other.replaceChildren(sign("flip", 20), h("span", null, lookOf(mine.other).name));
  other.setAttribute("aria-label", "Compare with " + lookOf(mine.other).name);
  marker.classList.toggle("marked", Boolean(m && (m.yes.length || m.no.length || m.words)));
  result.replaceChildren(h("span", null, "Choices"), ...(n ? [h("b", null, n)] : []));
  about.replaceChildren(look.says + " ", h("span", null, "The people and texts are made up. ", home()));
  for (const [id, it] of [["marks", marker], ["mix", mixer], ["result", result], ["all", name]]) it.setAttribute("aria-expanded", String(sheet?.id === id));
}

// ---- Sheets above the controls. The look stays in sight above them

let sheet = null;
function close() {
  if (!sheet) return;
  const { id, el } = sheet;
  el.hidden = true;
  sheet = null;
  paintDock();
  if (el.contains(document.activeElement)) ({ marks: marker, mix: mixer, result, all: name })[id].focus({ preventScroll: true });
}
function toggle(id) {
  if (sheet?.id === id) return close();
  close();
  sheet = SHEETS[id];
  sheet.el.hidden = false;
  sheet.paint();
  paintDock();
}
/** @param fill puts into the sheet what is new. title: a function when it changes */
function makeSheet(id, title, body, fill, ...tools) {
  const heading = h("h2"), el = h("section", { class: "sheet " + id, "aria-label": id, hidden: true }, h("header", null, heading, tools, h("button", { type: "button", class: "close", "aria-label": "Close", onclick: close }, icon("close", 20))), h("div", { class: "body" }, body));
  sheets.append(el);
  return { id, el, paint() {
    heading.textContent = title();
    el.setAttribute("aria-label", heading.textContent);
    fill?.();
  } };
}

// All looks
const world = generate(), state = demoState(Date.now(), world), d = survey(world, state), bits = []; // bits: drawn when the list is opened for the first time
const cards = LOOKS.map((l) => {
  const p = l[l.start.mode], c = colorsOf(settingsOf(l));
  const small = h("span", { class: "small", "aria-hidden": "true", vars: { bg: p.bg, ink: p.ink, me: c.me, line: p.line } }, p.towns.slice(0, 3).map((t) => h("i", { vars: { town: t } })), h("b"), h("em"));
  const bit = l.family && h("span", { class: "bit", "aria-hidden": "true" }); // a bit of its own map says more than its colours, which are all alike
  if (bit) bits.push(() => createChart(bit, d, { touch: false, at: 0.58, span: 4.4 }).set(l.start.map, c, l.start.mode));
  return h("li", null, h("button", { type: "button", "data-id": l.id, onclick() { show(l.id); close(); } }, bit || small, h("span", null, h("strong", { vars: { text: TYPES[l.start.type].title ?? TYPES[l.start.type].text } }, l.name), h("small", null, l.says))));
});
const those = (round) => h("ul", { class: "all-looks" }, cards.filter((_, n) => LOOKS[n].round === round));
const allLooks = [those(2), h("h3", null, "To compare with"), those(0),
  h("details", { ontoggle: (e) => { unfolded = e.target.open; } }, h("summary", null, "First round", icon("down", 18)), those(1), h("p", { class: "note" }, "Toybox is gone, because you did not like it.")),
  h("p", { class: "note" }, "The people and texts are made up. ", home())];

// Marks
const ROWS = () => [["all", "All of " + lookOf(mine.look).name], [mine.screen, SCREEN_NAMES[mine.screen]], ...(mine.screen === "map" ? [] : [["map", "The map"]]), ["colors", "Colours"], ["shapes", "Shapes"], ["type", "Lettering"]];
const SCREEN_NAMES = { start: "This screen, the start page", talk: "This screen, the conversation", card: "This screen, the card", map: "This screen, the map" };
const rows = h("ul", { class: "verdicts" }), before = h("p", { class: "note" });
const said = h("textarea", { rows: 2, placeholder: "A few words, if you like", "aria-label": "In your words", oninput() { marksOf(mine.look).words = said.value; save(); paintDock(); } });
const choose = h("button", { type: "button", class: "main", onclick() {
  mine.chosen = isChosen() ? null : { id: mine.look, changes: { ...changesOf(mine.look) } };
  save();
  paintDock();
  sheet?.paint();
} });
const isChosen = () => mine.chosen?.id === mine.look && titleOfMix(mine.chosen.id, mine.chosen.changes) === titleOfMix(mine.look, changesOf(mine.look));
function paintMarks() {
  const m = mine.marks[mine.look] ?? { yes: [], no: [], words: "" }, focused = rows.contains(document.activeElement) && document.activeElement.dataset.k;
  rows.replaceChildren(...ROWS().map(([aspect, title]) => h("li", null, h("span", null, title), ["yes", "no"].map((side) => h("button", { type: "button", class: side, "data-k": aspect + side, "aria-pressed": String(m[side].includes(aspect)), "aria-label": (side === "yes" ? "I like it: " : "I don't like it: ") + title,
    onclick() { mark(mine.look, side, aspect); paintDock(); paintMarks(); } }, side === "yes" ? sign("heart", 20) : icon("close", 20))))));
  if (focused) rows.querySelector(`[data-k="${focused}"]`)?.focus({ preventScroll: true });
  if (document.activeElement !== said) said.value = m.words;
  before.textContent = saidBefore(mine.first, mine.look);
  before.hidden = !before.textContent;
  choose.textContent = isChosen() ? "Chosen. Tap to take it back" : `Choose ${lookOf(mine.look).name}${Object.keys(changesOf(mine.look)).length ? " as it is now" : ""}`;
  choose.classList.toggle("done", isChosen());
}

// The mix
const seg = (label, key, all) => h("div", { class: "seg", role: "group", "aria-label": label }, all.map(([value, title]) => h("button", { type: "button", "data-key": key, "data-value": value, onclick: () => change(key, value) }, title)));
const chips = (label, key, all, then) => h("div", { class: "chips", role: "group", "aria-label": label }, all.map(([value, title, props]) => h("button", { type: "button", "data-key": key, "data-value": value, onclick() { change(key, value); then?.(); }, ...props }, title)));
const part = (title, control) => h("div", { class: "part" }, h("span", null, title), control);
const slider = h("input", { type: "range", min: 0, max: ROUND.length - 1, step: 1, "aria-label": "How round", oninput: () => change("round", Number(slider.value)) });
const roundness = h("output");
const own = h("i");
const mixBody = h("div", { class: "parts" },
  h("div", { class: "part two" }, seg("Light or dark", "mode", [["light", "Light"], ["dark", "Dark"]]), seg("Spacing", "room", ROOM.map((title, n) => [n, title]))),
  part("Colours", chips("Colours of a look", "colors", LOOKS.map((l) => [l.id, h("i"), { class: "swatch", "aria-label": "The colours of " + l.name, title: l.name }]))),
  part("Buttons", chips("Accent", "accent", Object.keys(ACCENTS).map((a) => [a, a === "own" ? own : h("i", { vars: { a: ACCENTS[a] } }), { class: "swatch accent", "aria-label": ACCENT_NAMES[a], title: ACCENT_NAMES[a] }]))),
  part("Corners", h("div", { class: "slide" }, slider, roundness)),
  part("Map", chips("How the map is drawn", "map", Object.entries(MAPS), () => mine.screen === "map" || wide.matches || go("map"))),
  part("Letters", chips("Lettering", "type", Object.entries(TYPES).map(([id, t]) => [id, t.name, { style: "font-family:" + (t.title ?? t.text).replaceAll('"', "'") }]))));
const reset = h("button", { type: "button", class: "reset", onclick() {
  const was = mine.changes[mine.look], id = mine.look;
  delete mine.changes[id];
  save();
  paint();
  say(lookOf(id).name + " is as it was", () => { mine.changes[id] = was; save(); paint(); });
} }, "As it was");
let shownFor = null;
function paintMix() {
  const s = settings();
  for (const it of mixBody.querySelectorAll("[data-key]")) it.setAttribute("aria-pressed", String(String(s[it.dataset.key]) === it.dataset.value));
  for (const it of mixBody.querySelectorAll(".swatch:not(.accent)")) {
    const p = lookOf(it.dataset.value)[s.mode], fill = colorsOf({ colors: it.dataset.value, mode: s.mode, accent: "own" });
    for (const [n, v] of Object.entries({ a: p.bg, b: fill.accent, c: p.land })) it.firstChild.style.setProperty("--" + n, v);
  }
  own.style.setProperty("--a", colorsOf({ ...s, accent: "own" }).accent);
  slider.value = s.round;
  roundness.value = ROUND[s.round];
  reset.disabled = !Object.keys(changesOf(mine.look)).length;
  if (shownFor === mine.look) return;
  shownFor = mine.look;
  for (const it of mixBody.querySelectorAll('.chips [aria-pressed="true"]')) it.parentNode.scrollTo({ left: it.offsetLeft - it.parentNode.clientWidth / 2 + it.offsetWidth / 2 });
}

// The choices, and handing them over
const letter = h("div", { class: "letter-out", tabindex: 0, role: "region", "aria-label": "The message" }), extra = h("textarea", { rows: 2, placeholder: "Anything else?", "aria-label": "Anything else", oninput() { mine.more = extra.value; save(); paintResult(); } });
const send = h("button", { type: "button", class: "main", onclick: hand }), fate = h("p", { class: "fate", role: "status" }), copier = h("button", { type: "button", class: "plain", async onclick() { say((await copy(text())) ? "Copied" : "The browser did not let me copy it"); } }, "Copy the text");
const over = h("button", { type: "button", class: "plain", onclick() {
  const undo = startOver();
  shownFor = null;
  close();
  go(mine.screen);
  paint();
  say("Everything is as at the start", () => { undo(); go(mine.screen); paint(); });
} }, "Start over");
const resultBody = [letter, extra, send, fate, h("div", { class: "pair" }, copier, over)];
const text = () => summary(mine, mine.more);
let found = null, going = false, trouble = null; // found: the town on this map, once it was asked for. trouble: why nothing left
const governor = () => found?.town.governor.name ?? "the maintainer";
const sending = createSending({ changed(state, why) {
  if (!mine.sent) return;
  Object.assign(mine.sent, { state, why });
  save();
  if (sheet?.id === "result") paintResult();
} });
function paintResult() {
  const empty = isEmpty(mine) && !mine.more.trim(), now = text(), { sent } = mine, same = sent?.text === now;
  letter.replaceChildren(...(empty ? [h("p", { class: "none" }, "Nothing yet. Tap the heart under a look you like or don't like, or choose one there. It is all collected here.")] : now.split("\n\n").map((p) => h("p", null, p))));
  if (document.activeElement !== extra) extra.value = mine.more;
  send.hidden = same && sent.state !== "refused";
  send.disabled = empty || going;
  send.textContent = going ? "One moment…" : "Send this to " + governor();
  const link = () => h("a", { href: demo ? "/?demo#governors" : "/#governors/" + (sent?.town ?? "") }, "Open the conversation");
  fate.replaceChildren(...(trouble ? [trouble] : same ? {
    arrived: [governor() + " has it. ", link()], waiting: [sent.why ? `It is safe on this device and goes out as soon as it can. ${sent.why}` : "On its way to " + governor() + "…"], refused: ["It was not taken: " + sent.why],
  }[sent.state] ?? [] : [sent ? "You sent an earlier version. This one is different." : "These choices can be sent to the town that maintains the map, if one is configured. Nothing leaves before you tap."]));
  over.disabled = copier.disabled = empty;
  if (!lasts) fate.append(" This browser keeps nothing: your choices are gone when you close the page.");
}
async function hand() {
  if (demo) return say("This is the demo, so nothing is sent");
  [going, trouble] = [true, null];
  paintResult();
  try {
    found = await findTown();
    if (!found) return void (trouble = "There is no maintainer town with a governor on this map. Nothing was sent. You can copy the text.");
    const now = text(), was = mine.sent;
    mine.sent = { text: now, state: "waiting", town: found.town.id };
    try {
      mine.sent.id = sending.write(now, found);
    } catch (e) {
      mine.sent = was;
      throw e;
    }
    save();
  } catch (e) {
    trouble = e.status === 401 ? "You are signed out, so nothing was sent. Reload this page and sign in: your choices stay here." : e.name === "QuotaExceededError" ? "This browser cannot keep the message, so nothing was sent. You can copy the text." : "Agent Civ does not answer, so nothing was sent. Try again in a moment.";
  } finally {
    going = false;
    if (sheet?.id === "result") paintResult();
  }
}

const SHEETS = {
  all: makeSheet("all", () => "All looks", allLooks, () => {
    for (const draw of bits.splice(0)) draw();
    allLooks[3].open = inSight().length === LOOKS.length;
    cards.forEach((li) => li.firstChild.setAttribute("aria-current", String(li.firstChild.dataset.id === mine.look)));
  }),
  marks: makeSheet("marks", () => "What do you think?", [before, rows, said, choose], paintMarks),
  mix: makeSheet("mix", () => "Mix " + lookOf(mine.look).name, mixBody, paintMix, reset),
  result: makeSheet("result", () => "Your choices", resultBody, paintResult),
};

// ---- Fitting it in

const phones = {};
/** Four phones side by side where there is room, as large as they can be. */
function fit() {
  if (wide.matches) {
    const { clientWidth: w, clientHeight: all } = stage, k = Math.min(1, all / PHONE[1], (w - 3 * 18) / (4 * PHONE[0]));
    stage.style.setProperty("--k", k.toFixed(4));
  } else stage.style.removeProperty("--k");
  screens.refit();
}
function arrange() {
  if (wide.matches) { // the mix has its own place there
    if (sheet?.id === "mix") close();
    dock.after(SHEETS.mix.el);
    SHEETS.mix.el.hidden = false;
    paintMix();
  } else {
    sheets.append(SHEETS.mix.el);
    SHEETS.mix.el.hidden = sheet?.id !== "mix";
  }
  fit();
}
addEventListener("keydown", (e) => {
  if (e.key === "Escape") return close();
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches("input, textarea")) return;
  if (e.key === "ArrowLeft") step(-1);
  else if (e.key === "ArrowRight") step(1);
  else if (e.key.toLowerCase() === "c") show(mine.other);
  else if (SCREENS[e.key - 1]) go(SCREENS[e.key - 1][0]);
  else return;
  e.preventDefault();
});
/** The phone's keyboard lies over the page. The sheet with the box moves up with it. */
function fitKeyboard() {
  const { height, offsetTop, scale } = visualViewport, kb = scale > 1.02 ? 0 : Math.max(0, innerHeight - height - offsetTop);
  root.style.setProperty("--kb", kb + "px");
  document.body.classList.toggle("typing", kb > 120);
}
for (const what of ["resize", "scroll"]) visualViewport?.addEventListener(what, fitKeyboard);

const screens = createScreens(d, state, { go, only: () => say("Here this only shows how it looks") });
stage.replaceChildren(...SCREENS.map(([id]) => (phones[id] = h("div", { class: "phone", "data-screen": id }, screens.elements[id]))));
const [asked, at] = location.hash.slice(1).split("/"); // #painted/map, to show somebody one of them
if (LOOKS.some((l) => l.id === asked) && asked !== mine.look) [mine.other, mine.look] = [mine.look, asked];
if (SCREENS.some(([id]) => id === at)) mine.screen = at;
if (mine.other === mine.look) mine.other = mine.look === "today" ? "painted" : "today";
wide.addEventListener("change", arrange);
new ResizeObserver(fit).observe(stage);
go(mine.screen);
paint();
arrange();
if (mine.sent?.id && mine.sent.state !== "arrived") sending.look(mine.sent.id);
document.fonts?.ready.then(() => (mine.screen === "talk" || wide.matches) && screens.shown());
