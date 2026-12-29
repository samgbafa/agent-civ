// The other half of the app: the governors as a list of conversations, without the map. Quieter, for reading and answering.
import {
  advisorOf,
  game,
  onRender,
  render,
  seatOf,
  townOf,
} from "./game.js";
import { h, linked, live } from "./dom.js";
import { building, icon, unit as unitArt } from "./icons.js";
import { artOfPerson, pinTool, startPage } from "./start.js";
import { NAME } from "/people.js";
import { accountButton } from "/signin.js";
import { face, medallion } from "./faces.js";
import { candidate } from "./appointment.js";
import { backupPicker } from "./backups.js";
import { switchesInPlace } from "../model-routes.js";
import { modelChip, modelSign } from "./model-chip.js";
import { awayLine, orderOf, switchList } from "./model-line.js";
import { keep } from "./keep.js";
import { away, select } from "./orders.js";
import { openList } from "./messages.js";
import {
  clearFault,
  cmd,
  fault,
  run,
  toast,
} from "./ui.js";
import { isAway, loadTrades, post } from "./link.js";
import { STATUS, standingOf, waitsFor } from "./labels.js";
import { conversation, leadTo } from "./conversation.js";
import { tapePage } from "./tapelist.js";
import { computeBody } from "./compute.js";
import { orderDesk, sayDesk } from "./desk.js";
import { nowLine } from "./talk.js";
import {
  doing,
  leadOf,
  leads,
  needs,
  officeOf,
  row,
  stateOf,
  townFacts,
} from "./town.js";
import { findRows, preparedStatus, PREPARED_ORDER, researchDesk } from "./research.js";
import { when } from "./said.js";
import {
  HELD,
  LIST,
  MAP,
  address,
  createRouter,
  formerAt,
  historyAt,
  inboxAt,
  parse,
  reportsAt,
  researchAt,
  talkAt,
  workerAt,
} from "./route.js";
import { tally, waitForYou } from "./tally.js";
import {
  calls,
  decisionOf,
  isAsked,
  nameOf,
  outgoing,
  reportOf,
  researchOf,
  waiting,
  waitingCount,
} from "./decisions.js";
import { artOf, decisionCard, officeLine, talkTo } from "./decision.js";
import { historyList } from "./history-list.js";
import { inbox, inboxNote } from "./inbox.js";
import { heldCount, heldSign, isBroken } from "./held.js";
import { heldPage } from "./held-page.js";
import { cardTabs, reportCard, reportFeed, reportsNote } from "./report.js";
import {
  ADVISORS,
  advisorDesk,
  advisorLeads,
  antechamber,
  portrait,
} from "./advisors.js";
import { OFFICE, chiefAntechamber, chiefArt, chiefOffice, chiefSign, chiefTroubles, profileFold } from "./chancellor.js";
import { directionList } from "./directions.js";
import { researchAsk } from "./research-ask.js";
import { researchPage } from "./research-page.js";
import { researchTree } from "./research-tree.js";
import { ruleCheck } from "./rule-check.js";
import { onMap } from "./visits.js";
import { newsLine, paintNews } from "./version.js";
import { doorway } from "./doorway.js";
import { left, rememberSpot, returnTo } from "./spot.js";

const root = document.getElementById("council"); // not called what addresses begin with, or the browser would jump to it
const wide = matchMedia("(min-width: 760px)");
const router = createRouter({ history, location, keep, changed });
let last = null; // the conversation that was open last, for screens that show one next to the list
let before = null; // the place the player comes from
let screen = null;

// ---- The switch between the two halves. Both ends of it are one tap away everywhere

/** All who have a conversation of their own. The chancellor and the advisors stand apart in the list. */
const everybody = () => [leadOf(OFFICE), ...leads(), ...advisorLeads()].filter(Boolean);
/** A link to a place. It is a real one, so it can also be opened in another tab. */
const link = (place, props, ...kids) => h("a", { href: address(place) || "#map", "data-go": address(place), ...props }, ...kids);
addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-go]");
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if (a.dataset.go) return router.go(parse(a.dataset.go));
  toMap(pieceOf(router.place));
});
/** What a place is about, as something on the map. */
const pieceOf = ({ id, agent, item }) => (item && decisionOf(item) ? pieceOf(talkTo(decisionOf(item)) ?? {}) : advisorOf(id) ? onMap(advisorOf(id), agent) : id === OFFICE ? seatOf(id)?.capital && { type: "town", id } : agent ? { type: "agent", id: agent } : townOf(id) ? { type: "town", id } : id ? { type: "unit", id } : null);
/** Shows the map, with something selected on it. */
const toMap = (sel) => router.go(MAP, () => sel && select(sel, { fly: true }));

const switches = [];
/** Two links side by side. On a phone only the other half shows. */
export function switcher() {
  const el = h("nav", { class: "switch", "aria-label": "View" });
  switches.push(el);
  return el;
}
function paintSwitches() {
  const count = game.state ? waitingCount() : 0, news = Boolean(game.state) && (Boolean(heldSign()) || calls().some((c) => !isAsked(c)) || everybody().some((l) => l.agent.unread));
  for (const el of switches) live(el, [game.away, count, news], () => [
    link(MAP, { "aria-current": game.away ? null : "page", title: "The map" }, icon("map", 20), h("span", null, "Map")),
    link(LIST, { "aria-current": game.away ? "page" : null, title: "Your governors" }, icon("crown", 20), h("span", null, "Governors"),
      tally(count, news && "Something new")),
  ]);
}

// ---- The list

const listLine = line(), start = startPage(listLine), list = start.el;
const newsOnMap = newsLine(); // in the list and above a conversation it has a place of its own
newsOnMap.id = "news";
document.getElementById("toasts").before(newsOnMap);
onRender(() => paintNews(newsOnMap, game.away));

/** What is wrong with the connection, or nothing. */
function line() {
  return h("p", { class: "trouble", role: "status", hidden: true });
}
function paintLine(el, loading = false) {
  const bad = game.line && game.line !== "up";
  const words = bad ? game.said : loading ? "Connecting to Agent Civ…" : "";
  el.hidden = !words;
  el.classList.toggle("connecting", bad ? game.restarts || (game.line === "down" && Boolean(game.state)) : loading); // no alarm: what stands there says from when it is
  const out = game.state && isAway() ? outgoing().length : 0;
  live(el, [words, out], () => [words, out > 0 && [". ", link({ ...LIST, page: "messages" }, { "data-k": "outgoing" }, `${out} ${out === 1 ? "waits" : "wait"} to go out`)]]);
}
export function paintCouncilLine() {
  paintLine(listLine, !game.state);
}
paintCouncilLine();

// ---- The other side: one conversation, or what lies behind it

const others = (id) => everybody().some((l) => l.id !== id && (l.agent.unread || needs(l)));
/** The bar above a screen. Back leads one level up. On a wide screen the list is there already, and needs no way back. */
function heading(place, title, { to, picture, below, written, tools } = {}) {
  const back = h("button", { type: "button", class: "btn plain back", onclick: () => router.up() }), trouble = line(), news = newsLine();
  const pin = place.page === "worker" ? pinTool(place.agent, false) : place.page === "about" && pinTool(place.id, true);
  const name = [picture, h("span", { class: "name" }, title && h("h1", { tabindex: -1, class: written && "written" }, title), below)];
  const el = h("div", { class: "heading" + (place.page && (place.id || place.item) ? " deep" : "") },
    h("header", null, back, to ? link(to, { class: "who", title: "About " + title }, name) : h("div", { class: "who" }, name),
      // Beside somebody's name there is no room for it on a phone. Their own page has it.
      tools, pin && pin.el, ((!place.id && !place.item) || place.page === "about") && accountButton(), link(MAP, { class: "btn plain map", title: "Show on the map" }, icon("map", 22), h("span", null, "Map"))), news, trouble);
  return {
    el,
    update() {
      const n = place.page ? 0 : waitingCount(), other = !place.page && others(place.id);
      live(back, [n, other], () => [icon("back", 22), tally(n, other && "Something new")]);
      back.setAttribute("aria-label", "Back" + (n ? ". " + waitForYou(n) : other ? ". Something new in another conversation" : ""));
      if (pin) pin.update();
      paintLine(trouble);
      paintNews(news);
    },
  };
}

function talkScreen(place) {
  const { id } = place, lead = leadOf(id), aid = lead.agent.id, status = h("span"), picture = h("span", { class: "art" });
  const head = heading(place, lead.name, { to: { ...place, page: "about" }, picture, below: h("small", { class: lead.advisor && "specialty" }, status, icon("forward", 13)) });
  const said = aid ? conversation(aid) : lead.chancellor ? chiefAntechamber() : antechamber(id), now = h("div", { class: "now" }), pause = h("p", { class: "muted handover-note", role: "status", hidden: true });
  const model = lead.unit ? modelSign(() => leadOf(id).agent) : modelChip(() => { const { agent, town, advisor, chancellor } = leadOf(id); return { it: town ?? chancellor ?? advisor, agent, advisor }; },
    !lead.advisor && (() => router.go({ ...place, page: "about" }, () => { const models = main.querySelector(".model-policy"); models?.focus(); models?.scrollIntoView({ block: "start" }); })));
  const desk = lead.chancellor || lead.town ? orderDesk(id, () => said.follow()) : lead.advisor ? advisorDesk(id, () => said.follow()) : sayDesk(aid, () => said.follow());
  last = id;
  return {
    el: [head.el, h("div", { class: "stage-of" }, said.body, said.jump), h("div", { class: "now-line" }, model.el, now), pause, said.callout, desk.form, model.dialog].filter(Boolean), talk: aid, title: lead.name,
    update() {
      const current = leadOf(id), { unit, agent, town, advisor, chancellor } = current, text = chancellor ? "Chancellor" : advisor ? advisor.specialty : town ? "Governor of " + town.name : unit.study?.question ?? STATUS.scout[agent.status];
      if (status.textContent !== text) status.textContent = text;
      live(picture, [agent.status, agent.unread, waitingCount((it) => it.agentId === aid), !!doing(current), advisor?.visiting.used], () => artOfPerson(current, 40));
      head.update();
      model.update();
      if (aid) nowLine(now, aid, () => router.go({ ...place, page: "about" }));
      pause.hidden = !(town ?? chancellor)?.handover;
      if (!pause.hidden) pause.textContent = `The ${chancellor ? OFFICE : "governor"} is changing. Messages will wait.`;
      desk.update();
      said.update();
    },
    stop() { said.stop(); model.stop?.(); },
  };
}
function workerScreen(place) {
  const found = () => townOf(place.id)?.workers.find((w) => w.id === place.agent), worker = found(), town = townOf(place.id), below = h("small");
  const head = heading(place, worker.title, { picture: building(worker.kind, 40, town.color), below, written: true });
  const said = conversation(worker.id), now = h("div", { class: "now" }), desk = sayDesk(worker.id, () => said.follow()), model = modelSign(found);
  return {
    el: [head.el, h("div", { class: "stage-of" }, said.body, said.jump), h("div", { class: "now-line" }, model.el, now), said.callout, desk.form], talk: worker.id, title: worker.title,
    update() {
      below.textContent = `${STATUS.worker[standingOf(found())]} in ${town.name}`;
      head.update();
      nowLine(now, worker.id);
      model.update();
      desk.update();
      said.update();
    },
    stop: said.stop,
  };
}
function formerScreen(place) {
  const town = seatOf(place.id), old = town.formerGovernors.find((g) => g.id === place.agent), isOffice = place.id === OFFICE;
  const head = heading(place, old.name, { picture: isOffice ? chiefArt(town, 40, old.face) : medallion(old.face, town.color, 40), below: h("small", null, isOffice ? "Former chancellor" : "Former governor of " + town.name) });
  const said = conversation(old.id), read = h("div", { class: "now" }), key = "read-former:" + old.id;
  return {
    el: [head.el, h("div", { class: "stage-of" }, said.body, said.jump), read], title: old.name, talk: old.id,
    update() {
      head.update();
      said.update();
      const left = game.state.attention.find(a => a.former && a.agentId === old.id);
      read.hidden = !left;
      live(read, [left, game.rev], () => left && [
        h("span", { class: "muted" }, left.title),
        cmd(key, "Mark as read", () => run(key, () => post("ack", { id: left.id }))),
        fault(key),
      ]);
    }, stop: said.stop,
  };
}

const scheduleNote = "Heartbeats that target the old agent end when it is archived. Schedules that start new agents keep running.";
const heartbeatNote = (town) => town.heartbeats?.length ? "Heartbeats in Paseo: " + town.heartbeats.join(", ") + "." : null;

/** What a change of governor would not wait for: what still runs, a worker that ended nobody knows how, a report that nobody can write. The player sees it before. */
const stillThere = ({ handoverAsks: asks, governor }) => asks && h("div", { class: "still", role: "status" },
  h("p", null, "Before you change:"),
  h("ul", null, asks.about.flatMap((a) => [
    a.mute && [` cannot write a report, because ${a.mute}. The new governor gets the end of the conversation instead, marked as unconfirmed.`],
    a.lost && [": nobody knows how this worker ended, because Paseo does not return its conversation. It stays in the town."],
    a.waits && [`: turn finished, ${when(a.waits.at)}. ${waitsFor(a)}. ` + (a.governs ? "That ends with the change." : `That goes on, and its worker stays in the town. ${governor.name} will not hear of it any more.`)],
  ].filter(Boolean).map(([text]) => h("li", null, h("strong", null, a.name), text)))));

/** The same action for a town and for the chancellor's office, which needs no ID. */
const givesTo = (id, action, body) => post(id !== OFFICE ? action : action === "town/rename" ? "chancellor/capital" : action.replace("governor/", "chancellor/"), id === OFFICE ? body : { townId: id, ...body });
/** A rename keeps the same agent. An appointment always starts another. */
function appointment({ id, name: townName, color, governor, model, backupModels }, done, action) {
  const role = id === OFFICE ? OFFICE : "governor";
  const replace = action === "governor/replace", renameTown = action === "town/rename";
  const key = action + ":" + id, foot = h("div");
  const taken = [...game.state.towns, game.state.chancellor].filter((t) => t && t.id !== id).map((t) => t.governor.face);
  const models = game.state.models;
  const draft = { name: renameTown ? townName : governor.name, face: governor.face, model: models.some((m) => m.id === model) ? model : "",
    backupModels: backupModels ?? [] };
  const backups = replace && backupPicker(draft, models);
  const problem = () => seatOf(id).handover ? `A change of ${role} is already under way.` :
    replace && seatOf(id).handoverBlock ? seatOf(id).handoverBlock :
    replace && !draft.model ? "Choose an available primary model." :
    renameTown ? !draft.name.trim() && "Give the town a name." : !NAME.test(draft.name.trim()) && `Give the ${role} a name of 1 to 24 letters.`;
  const nameInput = renameTown && h("input", { id: "new-town-name", maxlength: 32, autocomplete: "off", spellcheck: "false",
    value: draft.name, oninput: (e) => { draft.name = e.target.value; update(); } });
  const { field, input } = renameTown ? {
    field: h("div", { class: "field" }, h("label", { for: nameInput.id }, "Town name"), nameInput), input: nameInput,
  } : candidate(draft, { color, taken, prefix: "town-governor", changed: update, role });
  const modelField = replace && h("div", { class: "field" },
    h("label", { for: "replacement-model" }, "Primary model"),
    h("select", { id: "replacement-model", onchange: (e) => {
      draft.model = e.target.value;
      draft.backupModels = draft.backupModels.filter((id) => id !== draft.model);
      backups.update();
      update();
    } },
      !models.some((m) => m.id === model) && h("option", { value: "", disabled: true, selected: !draft.model },
        model ? `${modelName(model)} is unavailable — choose a model` : "Choose a primary model"),
      models.map((m) => h("option", { value: m.id, selected: m.id === draft.model }, m.name))));
  const form = h("form", {
    class: "renaming",
    async onsubmit(e) {
      e.preventDefault();
      if (problem()) return;
      const body = { name: draft.name.trim(), ...(!renameTown && { face: draft.face }) };
      if (replace) Object.assign(body, { agentId: governor.id, model: draft.model, backupModels: draft.backupModels, ...(asked && { despite: asked }) });
      const made = await run(key, () => givesTo(id, action, body));
      if (made?.notice) toast(made.notice, { bad: true });
      if (made) done();
    },
  }, h("h2", null, replace ? "Change " + role : renameTown ? "Rename town" : "Rename " + role),
  h("div", { class: "appointment" }, field, modelField), backups && backups.box,
  h("p", { class: "muted" }, replace
    ? `Messages wait while the new agent reads the handover. If it can't start, ${governor.name} stays. Otherwise the new ${role} gets your waiting messages${role === OFFICE ? "" : ", settled workers stay"}, and ${governor.name}'s conversation stays readable after archive. ${scheduleNote}`
    : `${renameTown ? "Everything stays where it is, on the map and on disk. " : ""}${renameTown && id === OFFICE ? "" : governor.name + " hears of a new name with your next message."}`), foot);
  let asked = null; // what the player was shown with the button
  function update() {
    const town = seatOf(id);
    asked = replace && town.handoverAsks?.mark;
    live(foot, [game.rev, problem(), asked], () => [problem() ? h("p", { class: "muted" }, problem()) : replace && stillThere(town), fault(key), h("div", { class: "actions" },
      cmd("keep", "Cancel", done, { cls: "plain" }), cmd(key, asked ? "Change anyway" : replace ? "Start handover" : "Save name", null, { submit: true, cls: "main", disabled: !!problem() }))]);
  }
  clearFault(key);
  update();
  return { form, input, update };
}
const modelName = (id) => game.state.models.find((m) => m.id === id)?.name ?? id;

function modelDesk(id) {
  const role = id === OFFICE ? OFFICE : "governor";
  const box = h("section", { class: "model-policy field", tabindex: -1 }), active = h("div"), edit = h("div"), action = h("div"), past = h("div");
  box.append(active, edit, past, action);
  let draft, picker;
  const key = "backup:" + id;
  function update() {
    const t = seatOf(id), g = t.governor, model = t.model;
    const listed = t.backupModels ?? [];
    const current = g.model ?? model, isBackup = current !== model && listed.includes(current), outside = g.outsideModelPolicy;
    const other = !isBackup && !outside && current !== model;
    live(past, [t.switches, game.rev], () => switchList(t.switches));
    live(active, [model, current, g.provider, g.modelSince, g.modelReason, isBackup, outside, g.machineModels, t.modelMovingTo, t.modelMoveError, listed, awayLine(t), t.avoided, t.modelWish], () => [
      h("h3", null, id === OFFICE ? "Chancellor's models" : "Governor's models"),
      h("p", null, "Current model: ", h("strong", null, g.provider)),
      isBackup && h("p", { class: "muted" }, `${awayLine(t) ?? "On a backup"}. ${g.modelReason ?? "Paseo did not say why."}`),
      (outside || other) && h("p", { class: outside ? "problem" : "muted" },
        `${outside ? "Not on your list" : "On this machine's backup"}${g.modelSince ? " since " + new Date(g.modelSince).toLocaleString() : ""}. ${g.modelReason ?? "Paseo did not say why."}`),
      model && h("p", { class: "muted" }, "Main model: " + modelName(model)),
      h("p", { class: "muted" }, orderOf(listed)),
      t.avoided?.length > 0 && h("p", { class: "muted" }, `The safety ${t.avoided.length > 1 ? "checks" : "check"} of ${t.avoided.map(modelName).join(" and ")} stopped ${g.name}, so the map does not switch there by itself. You can. Another model can be added under Backup models.`),
      g.machineModels && h("p", { class: "muted" }, `${g.name} started before governors had backup lists. At a limit, OMP's own list on this machine comes first, then yours. After the next change of governor, only yours counts.`),
      t.modelMovingTo && h("p", { role: "status" }, `Switching to ${modelName(t.modelMovingTo)}. Messages wait here.`),
      t.modelWish && h("p", t.modelWish.error ? { class: "problem", role: "alert" } : { role: "status" }, t.modelWish.error ? `The change to ${modelName(t.modelWish.model)} did not work. ${t.modelWish.error}` : awayLine(t) + "."),
      t.modelMoveError && h("p", { class: "problem", role: "alert" }, t.modelMoveError),
    ]);
    if (!draft || draft.model !== model || draft.saved.join() !== listed.join()) {
      draft = { model, backupModels: listed, saved: listed };
      picker = backupPicker(draft, game.state.models, update);
      edit.replaceChildren(picker.box);
    }
    const moves = [model, ...listed].filter((id) => id !== current && game.state.models.some((m) => m.id === id));
    const locked = Boolean(t.handover || t.modelMovingTo), working = ["starting", "working", "waiting"].includes(g.status);
    const use = "use-model:" + id;
    live(action, [draft.backupModels, listed, locked, moves, model, current, g.id, working,
      t.handoverBlock, t.handoverAsks, t.heartbeats, t.modelOffer, t.modelOfferUnknown, game.rev], () => [
      fault(key), draft.backupModels.join() !== listed.join() && cmd(key, "Save backup models", () => run(key, () =>
        givesTo(id, "governor/backups", { backupModels: draft.backupModels })), { disabled: locked }),
      moves.length > 0 && h("div", { class: "field" },
        t.modelOffer && h("p", { role: "status" }, t.modelOfferUnknown
          ? `${modelName(t.modelOffer)} is on your list, but the map could not check its quota. You can try it.`
          : `${modelName(t.modelOffer)} has room. It needs a handover.`),
        moves.some((selected) => !switchesInPlace(current, selected)) && h("p", { class: "muted" },
          `In a handover, messages wait. If the new agent cannot start, the current ${role} stays. ` + scheduleNote),
        t.handoverBlock ? h("p", { class: "muted" }, t.handoverBlock) : heartbeatNote(t) && h("p", { class: "muted" }, heartbeatNote(t)),
        moves.some((selected) => !switchesInPlace(current, selected)) && stillThere(t),
        fault(use),
        moves.map((selected) => {
          const inPlace = switchesInPlace(current, selected);
          const mark = !inPlace && t.handoverAsks?.mark;
          return cmd(use, (inPlace ? "Switch to " : "Start handover to ") + modelName(selected) + (mark ? " anyway" : ""),
            () => run(use, () => givesTo(id, "governor/replace", { agentId: g.id, model: selected, temporary: true, ...(mark && { despite: mark }) })),
            { cls: selected === t.modelOffer ? "main" : "", disabled: locked || (inPlace ? working : !!t.handoverBlock) });
        })),
    ]);
  }
  return { box, update };
}

/** A town and its governor, or the chancellor with the capital: who it is, the model, those before, and what there is to know about the town. */
function townScreen(place) {
  const { id } = place, isOffice = id === OFFICE, role = isOffice ? OFFICE : "governor", head = heading(place), facts = townFacts(id, ["Workers", "Laws", "Region and model"]);
  const top = h("div", { class: "arms" }), edit = h("div"), wrong = h("section", { class: "wrong" }), archive = h("section"), models = modelDesk(id), rules = !isOffice && ruleCheck({ townId: id }), profile = isOffice && profileFold();
  let form = null;
  const appoint = (action, key) => {
    form = appointment(seatOf(id), () => {
      form = null;
      edit.replaceChildren();
      render();
      setTimeout(() => (top.querySelector(`[data-k="${key}"]`) ?? top.querySelector("h1"))?.focus());
    }, action);
    edit.replaceChildren(form.form);
    form.input.select();
    render();
  };
  return {
    el: [head.el, h("div", { class: "body about", tabindex: -1 }, top, edit, wrong, rules && rules.el, profile && profile.el, facts.box, models.box, archive)], title: "About " + seatOf(id).governor.name,
    update() {
      const town = seatOf(id), { name, color, charter, governor: g } = town, busy = !!doing({ agent: g, town });
      form?.update();
      live(top, [name, color, charter, g.id, g.name, g.face, awayLine(town), stateOf(town), g.unread > 0, busy, !!form, town.handover, town.modelMovingTo, town.handoverError, town.canReplaceGovernor, town.handoverBlock], () => [
        isOffice ? chiefArt(town, 116) : face(town, 116, busy), h("h1", { tabindex: -1 }, g.name), isOffice ? chiefOffice() : officeOf(town), h("p", { class: "muted" }, stateOf(town)), awayLine(town) && h("p", { class: "away-line" }, awayLine(town)),
        !form && !town.handover && h("div", { class: "actions" },
          g.id && cmd("rename", "Rename " + g.name, () => appoint("governor/rename", "rename")),
          name && cmd("rename-town", "Rename town", () => appoint("town/rename", "rename-town")),
          g.id && town.canReplaceGovernor !== false && cmd("replace", "Change " + role, () => appoint("governor/replace", "replace"), { disabled: !!town.modelMovingTo })),
        town.handover && h("p", { role: "status" }, town.handover.retiring ? `Archiving the departing ${role}. Messages are still waiting.`
          : `Preparing ${town.handover.name} on ${town.handover.model}. Messages will wait.`),
        town.handoverError && h("p", { class: "problem", role: "alert" }, town.handoverError),
        !town.handover && town.handoverBlock && h("p", { class: "muted" }, town.handoverBlock),
        charter && h("p", null, charter)]);
      if (isOffice) live(wrong, chiefSign(town), () => chiefTroubles(town));
      wrong.hidden = !wrong.childElementCount;
      models.box.hidden = !g.id;
      if (g.id) models.update();
      if (rules) rules.update(town.check);
      if (profile) profile.update();
      live(archive, [town.formerGovernors], () => town.formerGovernors?.length > 0 && [
        h("h3", null, `Former ${role}s`),
        h("ul", { class: "list" }, town.formerGovernors.map((old) => h("li", null, link({ ...place, page: "former", agent: old.id },
          { class: "btn plain" }, isOffice ? chiefArt(town, 32, old.face) : medallion(old.face, town.color, 32), `Read ${old.name}'s conversation${old.left ? " (unread)" : ""}`))))]);
      head.update();
      facts.update();
    },
  };
}
/** All that he directed. */
function directionsScreen(place) {
  const c = seatOf(OFFICE), head = heading(place, "Directions", { picture: h("span", { class: "art" }, chiefArt(c, 40)), below: h("small", null, "Given by " + c.governor.name) }), list = directionList();
  return { el: [head.el, h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Directions" }, list.box)], title: "Directions", update() { head.update(); list.update(); } };
}
function scoutScreen(place) {
  const { unit, name } = leadOf(place.id), head = heading(place), desk = researchDesk(place.id), top = h("div", { class: "arms" }), found = h("section");
  return {
    el: [head.el, h("div", { class: "body about", tabindex: -1 }, top, desk.form, desk.sent.box, found)], title: "About " + name,
    update() {
      const u = leadOf(place.id).unit, finds = game.state.finds.filter((f) => f.unitId === u.id);
      live(top, [u.study?.question, u.agent.status, u.agent.provider], () => [unitArt("scout", 96, unit.color), h("h1", { tabindex: -1 }, name),
        u.study && h("p", null, linked(u.study.question)), h("p", { class: "muted" }, STATUS.scout[u.agent.status] + ", " + u.agent.provider)]);
      live(found, [finds], () => finds.length > 0 && [h("h3", null, "What it has found"), h("ul", { class: "list" }, findRows(finds, (f) => select({ type: "find", id: f.id }, { fly: true })))]);
      head.update();
      desk.update(u);
    },
  };
}
/** A page of advisors. They are loaded when the first one is opened, so that nobody waits for them who has none. */
function advisorScreen(place) {
  const a = advisorOf(place.id), visit = place.page === "visit", body = h("div", { class: "body about", tabindex: -1 });
  const head = visit ? heading(place, a.name, { to: talkAt(a.id), picture: h("span", { class: "art" }, portrait(a, 40)), below: h("small", { class: "specialty" }, a.specialty) }) : heading(place);
  let page = null;
  const come = () => import("./advisor-pages.js").then(({ aboutPage, visitPage, newPage }) => {
    if (!body.isConnected) return;
    page = !a ? newPage(body, { leave: (id) => router.replace(talkAt(id)) }) : visit ? visitPage(a.id, place.agent, body) : aboutPage(a.id, body);
    page.update();
    document.title = page.title + " · Agent Civ";
    if (!wide.matches && !visit && !main.contains(document.activeElement)) body.querySelector("h1")?.focus({ preventScroll: true });
  }, () => body.replaceChildren(h("p", { class: "problem", role: "alert" }, "This page did not load. What you have written is still here. Check the connection, or sign in, and load it again."), h("div", { class: "actions" }, cmd("reload", "Load it again", () => window.location.reload()))));
  return { el: [head.el, body], title: a?.name ?? "Advisors", update() { head.update(); page?.update(); if (!page && !body.childElementCount) { body.append(h("div", { class: "ghost" })); come().finally(() => body.querySelector(":scope > .ghost")?.remove()); } } };
}
function preparedScreen(place) {
  const title = "Prepared towns", head = heading(place, title), body = h("div", { class: "body prepared-list" });
  let noting;
  return { el: [head.el, h("div", { class: "stage-of" }, body)], title, update() {
    head.update();
    const finds = game.state.finds.filter((f) => f.prepared);
    live(body, [finds.map((f) => [f.id, f.founding?.name ?? f.name, f.purpose, f.prepared.rank, f.founding?.governor ?? f.prepared.governor, preparedStatus(f)])], () => finds.length ? PREPARED_ORDER.map(([rank, label]) => {
      const group = finds.filter((f) => f.prepared.rank === rank);
      return group.length > 0 && h("section", null, h("h2", null, label), h("ul", { class: "list" }, group.map((f) =>
        row(f.id, icon("flag", 24),
          h("span", { class: "prepared-who" }, f.founding?.name ?? f.name, h("small", null, f.founding?.governor ?? f.prepared.governor)),
          [h("small", { class: "prepared-purpose" }, f.purpose), preparedStatus(f) && h("small", null, preparedStatus(f))],
          () => select({ type: "find", id: f.id }, { fly: true })))));
    }) : h("p", { class: "muted" }, "No prepared towns are waiting on the map."));
    const call = game.state.attention.find((a) => a.prepared);
    if (call && call.id !== noting && !document.hidden) {
      noting = call.id;
      post("ack", { id: call.id }).catch(() => { if (noting === call.id) noting = null; });
    }
  } };
}

function messagesScreen(place) {
  const head = heading(place, "Messages"), list = openList();
  return { el: [head.el, list.body], title: "Messages", update() { head.update(); list.update(); } };
}

function tapesScreen(place) {
  const head = heading(place, "Recordings"), list = tapePage();
  return { el: [head.el, list.body], title: "Recordings", update() { head.update(); list.update(); } };
}
function inboxScreen(place) {
  const note = h("small"), head = heading(place, "Waiting for you", {
    below: note, tools: link(historyAt(), { class: "btn plain history-link" }, "History"),
  }), list = inbox(before && (before.id || before.item || before.page === "history") && before.view !== "map"), tabs = cardTabs("decisions", waitingCount, heldSign);
  return {
    el: [head.el, tabs.el, list.body], title: "Waiting for you", stop: list.stop,
    update() {
      tabs.update();
      const text = inboxNote();
      if (note.textContent !== text) note.textContent = text;
      head.update();
      list.update();
    },
  };
}
function reportsScreen(place) {
  const note = h("small"), head = heading(place, "Reports", { below: note, tools: link(historyAt(), { class: "btn plain history-link" }, "History") }), tabs = cardTabs("reports", waitingCount, heldSign);
  const list = reportFeed(before && (before.id || before.item || before.page === "history") && before.view !== "map");
  return { el: [head.el, tabs.el, list.body], title: "Reports", stop: list.stop, update() {
    const text = reportsNote();
    if (note.textContent !== text) note.textContent = text;
    head.update();
    tabs.update();
    list.update();
  } };
}
function heldScreen(place) {
  const note = h("small"), head = heading(place, "Held back", { below: note }), tabs = cardTabs("held", waitingCount, heldSign), page = heldPage();
  return { el: [head.el, tabs.el, page.el], title: "Held back", stop: page.stop, update() {
    const n = heldCount(), text = isBroken() ? "" : n > 0 ? `${n} ${n === 1 ? "waits" : "wait"}, oldest first` : "";
    if (note.textContent !== text) note.textContent = text;
    head.update();
    tabs.update();
    page.update();
  } };
}
function reportScreen(place) {
  const r = reportOf(place.item), head = heading(place, "Report"), card = reportCard(r.id, { whole: true });
  return { el: [head.el, h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Report" }, card.el)], title: r.title, stop: card.stop, update() { head.update(); card.update(); } };
}
function researchScreen(place) {
  const head = heading(place, "Research"), tree = researchTree(), desk = researchAsk();
  return { el: [head.el, h("div", { class: "stage-of" }, tree.body), desk.form], title: "Research", stop: tree.stop, update() { head.update(); tree.update(); desk.update(); } };
}
function findingScreen(place) {
  const head = heading(place, "Research"), page = researchPage(place.item);
  return { el: [head.el, page.body], title: researchOf(place.item).title, stop: page.stop, update() { head.update(); page.update(); } };
}
function historyScreen(place) {
  const head = heading(place, "History"), list = historyList();
  return { el: [head.el, list.body], title: "History", update() { head.update(); list.update(); } };
}
/** One decision by itself: a plan to read, or what became of an answer. */
function decisionScreen(place) {
  const d = decisionOf(place.item), to = talkTo(d), name = nameOf(d);
  const head = heading(place, name, { to, picture: h("span", { class: "art" }, artOf(d, 40)), below: h("small", null, officeLine(d), to && icon("forward", 13)), written: !townOf(d.townId) }), card = decisionCard(d.id, { whole: true, head: false });
  // A plan can be long, and its button stands at its end.
  const body = h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Decision", onscroll: () => reach() }, card.el);
  const jump = h("button", { type: "button", class: "jump", hidden: true, title: "To the end", "aria-label": "To the end", onclick: () => { body.scrollTop = body.scrollHeight; body.focus({ preventScroll: true }); } }, icon("down", 20));
  const reach = () => { jump.hidden = body.scrollHeight - body.scrollTop - body.clientHeight < body.clientHeight; };
  return { el: [head.el, h("div", { class: "stage-of" }, body, jump)], title: d.question, update() { head.update(); card.update(); reach(); } };
}

/** Whether what an address names is still there. Without an ID there is always something to show. */
const exists = ({ id, page, agent, item }) => (item ? (page === "reports" ? reportOf : page === "research" ? researchOf : decisionOf)(item) : !id) || (page === "worker" ? townOf(id)?.workers.some((w) => w.id === agent)
  : page === "former" ? seatOf(id)?.formerGovernors?.some((g) => g.id === agent) : page === "visit" ? advisorOf(id)?.visits.some((v) => v.id === agent) : page === "directions" ? id === OFFICE && seatOf(id) : leadOf(id));
function build(place) {
  if (place.page === "decisions") return place.item ? decisionScreen(place) : inboxScreen(place);
  if (place.page === "reports") return place.item ? reportScreen(place) : reportsScreen(place);
  if (place.page === "research") return place.item ? findingScreen(place) : researchScreen(place);
  if (place.page === "held") return heldScreen(place);
  if (place.page === "history") return place.item ? decisionScreen(place) : historyScreen(place);
  if (place.page === "compute") {
    const title = "Account usage", head = heading(place, title), ledger = computeBody();
    return { el: [head.el, ledger.body], title, update() { head.update(); ledger.update(); } };
  }
  if (place.page === ADVISORS.page || (place.page && advisorOf(place.id))) return advisorScreen(place);
  if (place.page === "prepared") return preparedScreen(place);
  if (place.page === "messages") return messagesScreen(place);
  if (place.page === "recordings") return tapesScreen(place);
  if (place.page === "worker") return workerScreen(place);
  if (place.page === "former") return formerScreen(place);
  if (place.page === "directions") return directionsScreen(place);
  if (place.page === "about") return seatOf(place.id) ? townScreen(place) : scoutScreen(place);
  return place.id ? talkScreen(place) : null;
}

const main = h("section", { class: "screen" });
root.append(list, main);
let shown = null;
function paint() {
  paintSwitches();
  if (!game.away) return;
  paintCouncilLine();
  paintNews(list.querySelector(".renew"));
  if (!game.state) return;
  let { place } = router;
  if (!exists(place)) return router.replace(place.item ? (place.page === "history" ? historyAt() : place.page === "reports" ? reportsAt() : place.page === "research" ? researchAt() : inboxAt()) : place.agent && seatOf(place.id) ? { ...LIST, id: place.id, page: "about" } : LIST);
  // Where there is room for both, the list never stands alone.
  if (wide.matches && !place.id && !place.page) {
    const first = leadOf(last) ? last : (leadOf(OFFICE) ?? leads()[0])?.id;
    if (first) return router.replace(!last && waiting().length ? inboxAt() : talkAt(first));
  }
  start.update(place);
  if (shown !== address(place) || (!place.page && place.id && screen?.talk !== leadOf(place.id).agent.id)) { // a town and an advisor can have a new agent
    screen?.stop?.();
    shown = address(place);
    screen = build(place);
    main.replaceChildren(...(screen?.el ?? []).flat());
    game.talk = screen?.talk ?? null;
    document.title = (screen ? screen.title : "Governors") + " · Agent Civ";
    root.classList.toggle("one", !!screen);
  }
  screen?.update();
}
onRender(paint);
wide.addEventListener("change", render);

const isList = ({ view, id, page }) => view !== "map" && !id && !page;
/** The browser or the player has gone somewhere. */
function changed(place, from) {
  before = from;
  if (from && !wide.matches && isList(from)) start.leave();
  game.away = place.view !== "map";
  document.body.classList.toggle("council", game.away);
  root.hidden = !game.away;
  document.getElementById("map").hidden = game.away;
  if (!game.away) {
    screen?.stop?.();
    [shown, screen, game.talk] = [null, null, null];
    main.replaceChildren();
    document.title = "Agent Civ";
    if (from) loadTrades();
  }
  paint();
  render();
  if (!from || !game.away) return;
  // On a phone one screen takes the place of another. Say which, and go back to what the player came from.
  if (wide.matches) return;
  if (isList(place)) start.back(from);
  else main.querySelector("h1")?.focus({ preventScroll: true });
}
addEventListener("popstate", () => router.moved());
addEventListener("keydown", (e) => {
  if (!game.away || e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
  if (e.target.matches("input, textarea, select")) return e.target.blur();
  if (router.place.page || (router.place.id && !wide.matches)) router.up();
});

Object.assign(away, {
  /** What is selected elsewhere opens here, when it has a conversation or a page. Everything else is a thing of the map. */
  open(sel, fly) {
    if (!game.away) return false;
    const at = { town: () => talkAt(sel.id), messages: () => ({ ...LIST, page: "messages" }), recordings: () => ({ ...LIST, page: "recordings" }),
      agent: () => placeOfAgent(sel.id), unit: () => leadOf(sel.id) && { ...talkAt(sel.id), page: "about" } }[sel.type]?.();
    if (at) router.go(at);
    else router.go(MAP, () => select(sel, { fly }));
    return true;
  },
  /** From one thing to the next there is no way back in between: the way back leads to where the player began. */
  visit(item, then) {
    const to = placeOfCall(item);
    if (!to) return false;
    if (item.type === "maybe") leadTo(item);
    const there = then;
    if (item.modelOffer) then = () => { main.querySelector(".model-policy")?.focus(); there(); };
    const inside = game.away && address(router.place) !== address(LIST);
    if (address(to) === address(router.place)) then();
    else if (inside && history.state?.from !== address(to)) router.replace(to), then();
    else router.go(to, then);
    render();
    return true;
  },
  isAt(item) {
    const to = placeOfCall(item);
    return to ? game.away && address(to) === address(router.place) : !game.away && [item.unitId, item.findId, item.townId].includes(game.sel?.id);
  },
  map: (then) => (game.away ? router.go(MAP, then) : then?.()),
  talk: (id) => router.go(talkAt(id)),
  prepared: () => router.go({ ...LIST, page: "prepared" }),
  /** Opens what waits for the player. With one decision, that one. */
  decide: (id) => router.go(inboxAt(id)),
  report: (id) => router.go(reportsAt(id)),
  research: (id) => router.go(researchAt(id)),
  held: () => router.go(HELD),
});
/** Where a call is settled in this half of the app, or null: on the map. */
function placeOfCall({ decision, messageId, notice, findId, townId, unitId, agentId, advisorId, modelOffer, prepared, approval, chancellor, former }) {
  if (approval) return inboxAt();
  if (prepared) return { ...LIST, page: "prepared" };
  if (decision) return inboxAt(decision);
  if (chancellor && former) return formerAt(OFFICE, agentId);
  if (chancellor) return leadOf(OFFICE) && (modelOffer ? { ...talkAt(OFFICE), page: "about" } : talkAt(OFFICE));
  if (modelOffer) return townOf(townId) ? { ...talkAt(townId), page: "about" } : null;
  if (messageId || notice) return { ...LIST, page: "messages" };
  if (advisorId) return talkAt(advisorId); // the conversation says what is wrong
  if (findId || !agentId) return null;
  return townOf(townId)?.governor.id === agentId ? talkAt(townId) : unitId ? leadOf(unitId) && talkAt(unitId) : placeOfAgent(agentId) ?? null;
}
function placeOfAgent(id) {
  const town = game.state.towns.find((t) => t.workers.some((w) => w.id === id)), unit = game.state.units.find((u) => u.agent?.id === id);
  if (id && game.state.chancellor?.governor.id === id) return talkAt(OFFICE);
  const left = [...game.state.towns, game.state.chancellor].find((t) => t?.formerGovernors?.some((g) => g.id === id));
  return town ? workerAt(town.id, id) : left ? formerAt(left.id, id) : unit && talkAt(unit.id);
}

const toCard = doorway.isBack(); // drawing it takes the mark away
router.start(...left());
if (!toCard) returnTo(root);
rememberSpot(root);
