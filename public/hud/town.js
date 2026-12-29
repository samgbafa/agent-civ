// What there is to know about a town and its people. The map's panel and the view with the governors both show it.
import { KINDS } from "/world.js";
import {
  ago,
  h,
  linked,
  live,
  plural,
} from "./dom.js";
import { building, crest, icon } from "./icons.js";
import { STATUS, STATUS_ICON, goesOn, officeState, standingAt, standingOf, waitsFor } from "./labels.js";
import {
  advisorOf,
  chancellorOf,
  demo,
  game,
  seatOf,
  townOf,
  unitOf,
} from "./game.js";
import { cmd, fault, run } from "./ui.js";
import { post } from "./link.js";
import { select } from "./orders.js";
import { askToAbandon } from "./dialogs.js";
import { troubled } from "./messages.js";
import { notesLetter } from "./research.js";
import { terminalUrl } from "./route.js";
import { OFFICE, officeParts } from "./chancellor.js";
import { waitingCount } from "./decisions.js";
import { troubleIn } from "./advisors.js";
import { townVisits } from "./visits.js";
import { hunches } from "./hunch.js";
import { byLast, lastAt, lastly } from "./said.js";

export const state = (kind, status) => h("span", { class: "state " + status }, icon(STATUS_ICON[status], 15), STATUS[kind][status]);
export const row = (key, art, title, notes, go) =>
  h("li", null, h("button", { type: "button", "data-k": key, onclick: go }, art, h("span", { class: "grow" }, h("strong", null, title), notes)));

const BUSY = ["starting", "working"];
/** How a town is doing, in a few words. A governor at rest can still have workers out. */
export function stateOf({ governor, workers }) {
  const out = workers.filter((w) => BUSY.includes(w.status)).length;
  if (governor.status !== "idle" || out) return out && governor.status === "idle" ? `Waiting for ${plural(out, "worker")}` : officeState(governor);
  const own = governor.waits?.things.length > 0 && waitsFor(governor);
  return own ? "Turn finished. " + own : STATUS.town.idle;
}
/** What a town, the chancellor or a scout is doing now, in one line, or null. */
export function doing({ agent, town, chancellor }) {
  if (agent.status === "held") return goesOn(agent);
  const out = town?.workers.filter((w) => BUSY.includes(w.status)) ?? [];
  if (out.length) return `${plural(out.length, "worker")} building: ${out.map((w) => w.title).join(", ")}`;
  if (!BUSY.includes(agent.status)) return null;
  return town || chancellor ? (agent.status === "starting" ? "Taking office" : "Working on it") : STATUS.scout[agent.status];
}
/** Stops what an agent is doing, or null when it does nothing, or only waits for another model. */
export const stopping = ({ id, status, safetyStop }) => (BUSY.includes(status) || (status === "held" && !safetyStop)) &&
  cmd("stop:" + id, status === "held" ? "Keep paused" : "Stop", () => run("stop:" + id, () => post("cancel", { agentId: id, ...(status === "held" && { pause: true }) })),
    { cls: "plain", title: status === "held" ? "Don't let it go on by itself" : "Stop what it is doing" });

// ---- Who needs the player

/** Everybody who can be spoken to in a conversation of their own, the one where something happened last first: governors, and scouts that have something to say. */
export function leads() {
  const { towns, units } = game.state;
  return [
    ...towns.map((town) => ({ id: town.id, name: town.governor.name, agent: town.governor, town, at: lastAt(town.governor, town.founded) })),
    ...units.filter((u) => u.agent?.id && (u.agent.report || u.agent.permissions.length || ["paused", "error", "gone"].includes(u.agent.status)))
      .map((unit) => ({ id: unit.id, name: scoutName(unit), agent: unit.agent, unit, at: lastAt(unit.agent) })),
  ].sort(byLast);
}
/** What a governor is, below the name. */
export const officeOf = (town) => h("span", { class: "office" }, crest(town, 16), h("span", null, "Governor of " + town.name));
export const scoutName = (unit) => (townOf(unit.fromTown) ? "Scout from " + townOf(unit.fromTown).name : "Your scout");
/** One of them by the ID of its town or unit, whether or not it has said something. */
export function leadOf(id) {
  const town = townOf(id), unit = !town && unitOf(id), advisor = advisorOf(id), chancellor = chancellorOf(id);
  if (chancellor) return { id, name: chancellor.governor.name, agent: chancellor.governor, chancellor };
  if (advisor) return { id, name: advisor.name, agent: advisor.agent, advisor };
  if (town) return { id, name: town.governor.name, agent: town.governor, town };
  return unit?.agent?.id ? { id, name: scoutName(unit), agent: unit.agent, unit } : null;
}
/**
 * What somebody needs from the player: { text?, symbol, count?, trouble? }, or null. count: of what needs an answer. That is only a number: what
 * is asked stands on its card and nowhere else. text: what else there is, which has no card. trouble: it is no question.
 */
export function needs(lead) {
  const { agent, town } = lead, count = waitingCount((it) => it.agentId === agent.id || Boolean(town) && it.townId === town.id), other = calling(lead);
  return count ? { symbol: "speech", ...other, count } : other;
}
function calling({ agent, unit, advisor }) {
  const trouble = (text, symbol) => ({ text, symbol, trouble: true });
  const calls = agent.id ? hunches(agent.id) : [], [guess] = calls.filter((a) => a.type === "maybe"); // an advisor that could not start has no agent
  if (guess) return { text: "May be asking: " + guess.detail, symbol: "speech" };
  const [notice] = calls.filter((a) => a.modelOffer || a.former);
  if (notice) return trouble(notice.title, notice.modelOffer ? "gauge" : "scroll");
  if (agent.id && troubled(agent.id, unit?.id)) return trouble("A message needs you", "scroll");
  if (advisor && agent.status !== "error") return troubleIn(advisor) ?? null;
  if (agent.status === "error") return trouble("Ran into an error", "flame");
  if (agent.status === "gone") return trouble("Its agent was archived in Paseo", "flame");
  return unit?.study && !unit.study.done && agent.status === "idle" && agent.report ? trouble("Has a question for you", "speech") : null;
}
/** What is wrong with an agent, and what the player can do about it. */
export const troubleOf = ({ status }) => ({
  paused: h("p", { class: "fate" }, icon("rest", 15), "You paused it at its usage limit. Write to it to go on."),
  error: h("p", { class: "fate asks" }, icon("flame", 15), "It ran into an error. Write to it to go on."),
  gone: h("p", { class: "fate asks" }, icon("flame", 15), "Its agent was archived in Paseo. Nobody hears what you write here."),
})[status];

// ---- Everything else about a town

/** A line that opens to more. The note says enough to leave it shut. */
export function fold(title, open, detail) {
  const note = h("span", { class: "note-of" }), inside = h("div", { class: "inside" });
  const el = h("details", { class: "drawer", open }, h("summary", null, h("h3", null, title), note, icon("down", 18), detail), inside);
  return { el, inside, note: (text) => { if (note.textContent !== text) note.textContent = text; } };
}

/**
 * Workers, buildings, laws and the rest: { box, update, showWorkers }. The capital has no work to give, and what its chancellor directed.
 * @param open the parts that are open from the start
 */
export function townFacts(id, open = []) {
  const crowding = h("span", { class: "crowding muted", hidden: true }, "Crowded: the governor has a lot to keep in mind.");
  const part = (title) => fold(title, open.includes(title));
  const workers = fold("Workers", open.includes("Workers"), crowding);
  const [buildings, visits, laws, ground, notes, more] = ["Buildings", "Visits by advisors", "Laws", "Region and model", seatOf(id).prepared ? "Prepared town file" : "Scout's notes", "Train or abandon"].map(part);
  const office = id === OFFICE && officeParts();
  const updateVisits = townVisits(id, visits);
  let all = false, letter = null;
  notes.el.addEventListener("toggle", () => notes.el.open && !letter && readNotes());
  function readNotes() {
    letter = notesLetter(seatOf(id).notes);
    letter.show();
    notes.inside.append(letter.box);
  }
  function update() {
    const t = seatOf(id), g = t.governor, { used, max } = t.capacity;
    if (notes.el.open) letter?.show();
    workers.note(max ? `${used} of ${max}` : "None");
    crowding.hidden = used <= max;
    const team = t.workers.map((agent) => ({ agent, at: lastAt(agent) })).sort(byLast).map(({ agent: w, at }) => [w, lastly(w, at)]);
    live(workers.inside, [team.map(([w, time]) => [w.id, w.kind, w.title, w.status, w.status === "held" && goesOn(w), time, w.lost, w.waits]), t.color, g.name], () => team.length
      ? h("ul", { class: "list" }, team.map(([w, time]) =>
        row(w.id, h("span", { class: "stamp" }, building(w.kind, 40, t.color)), w.title, h("small", null, state("worker", standingOf(w)), w.status === "held" ? ". " + goesOn(w) : ", " + time, waitsFor(w) && ". " + waitsFor(w)), () => select({ type: "agent", id: w.id }))))
      : h("p", { class: "muted" }, max ? "An order sends the first worker out." : `${g.name} directs the governors and builds nothing.`));

    const built = t.improvements.filter((i) => i.status !== "building").sort((a, b) => b.at - a.at);
    buildings.el.hidden = !built.length;
    buildings.note(built.filter((i) => i.status === "done").length + " standing");
    live(buildings.inside, [built, all, t.color], () => [
      h("ul", { class: "list" }, built.slice(0, all ? undefined : 5).map((i) =>
        row(i.id, h("span", { class: "stamp " + i.status }, building(i.kind, 40, t.color)), i.title,
          h("small", null, KINDS[i.kind].name + ", " + (i.status === "done" ? ago(i.at) : STATUS.building[standingAt(i)].toLowerCase())), () => select({ type: "tile", q: i.q, r: i.r }, { fly: true })))),
      built.length > 5 && cmd("more", all ? "Show fewer" : `Show all ${built.length}`, () => { all = !all; update(); }, { cls: "plain" }),
    ]);

    updateVisits();
    laws.note(t.laws?.length ? String(t.laws.length) : "None yet");
    live(laws.inside, [t.laws], () => [t.laws?.length > 0 && h("ul", { class: "laws" }, t.laws.map((l) => h("li", null, linked(l)))), h("p", { class: "muted" }, `The ${office ? OFFICE : "governor"} writes these down when you correct it.`)]);

    const lands = t.regions.map((r) => game.state.regions.find((x) => x.id === r)).filter(Boolean);
    ground.note(g.provider);
    live(ground.inside, [lands, stateOf(t), g.provider], () => h("dl", null,
      h("dt", null, "Looks after"), lands.length ? lands.map((r) => h("dd", null, r.name, r.description && h("small", null, linked(r.description)))) : h("dd", null, office ? "All your towns" : "A project of its own"),
      h("dt", null, office ? "Chancellor" : "Governor"), h("dd", null, stateOf(t), h("small", null, g.provider))));

    notes.el.hidden = !t.notes;
    if (t.notes && notes.el.open && !letter) readNotes();
    if (office) return office.update();
    live(more.inside, [t.name, game.rev], () => [
      h("div", { class: "actions" }, ["settler", "scout"].map((type) =>
        cmd("train:" + type, "Train " + type, async () => {
          const made = await run("train:" + type, () => post("train", { townId: id, type }));
          if (made && unitOf(made.id)) select({ type: "unit", id: made.id }, { fly: true });
        }, { symbol: type, cls: "grow" }))),
      fault("train:settler"), fault("train:scout"),
      h("div", { class: "actions" }, cmd("abandon", "Abandon town", () => askToAbandon({ id, name: t.name }), { cls: "danger" })),
    ]);
  }
  return {
    box: h("div", { class: "folds" }, [office && office.telegram, workers, buildings, visits, office && office.given, laws, ground, notes, office ? office.last : more].filter(Boolean).map((p) => p.el),
      demo === null && !office && h("div", { class: "actions" },
        h("a", { class: "btn plain", href: terminalUrl(id) }, "Terminals"))),
    update,
    showWorkers() {
      workers.el.open = true;
      workers.el.scrollIntoView({ block: "nearest" });
    },
  };
}
