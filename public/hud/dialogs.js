// The two decisions that start or end real agents.
import { h, live, plural } from "./dom.js";
import { crest, icon } from "./icons.js";
import { claims, consider, demo, findAround, findOf, game, landName, onRender, render, tileAt, townOf, unitOf } from "./game.js";
import { cmd, clearFault, fault, head, isBusy, run, toast } from "./ui.js";
import { stars } from "./labels.js";
import { post } from "./link.js";
import { drafts } from "./drafts.js";
import { select } from "./orders.js";
import { isSpeaking, speakable } from "./voice.js";
import { NAME, appoint, preparedFace, sameName } from "/people.js";
import { candidate } from "./appointment.js";
import { backupPicker } from "./backups.js";
import { usualBackups } from "../model-routes.js";

const NAMES = ["Brightwater", "Stonebridge", "Alderwick", "Marrowdale", "Saltmarsh", "Highmoor", "Oakenshaw", "Larkspur", "Ravensford", "Thornbury", "Amberley", "Westering", "Coldspring", "Juniper Hill", "Greywater", "Millhaven"];
const freshName = () => {
  const taken = new Set(claims().map((c) => c.name));
  return NAMES.find((n) => !taken.has(n)) || "";
};
const shut = (dialog) => cmd("shut", null, () => dialog.close(), { symbol: "close", cls: "square plain", title: "Close" });
for (const dialog of document.querySelectorAll("dialog"))
  dialog.addEventListener("cancel", (e) => isBusy(dialog.id) && e.preventDefault());

const CHARTER = 2000; // letters, for the server
let found; // brings the button to found up to date: words can come by themselves
onRender(() => document.getElementById("found").open && found());

export function askToFound(unitId, hex, reason) {
  const dialog = document.getElementById("found");
  const { regions, models } = game.state;
  const nearby = unitId && findAround(hex), find = unitId ? (nearby?.prepared ? null : nearby) : hex;
  const prepared = !unitId && find.prepared, pending = prepared && find.founding;
  const otherFoundings = game.state.finds.flatMap((f) => f.founding && f.founding.id !== pending?.id ? [f.founding] : []);
  const governors = [...game.state.towns.map((t) => t.governor),
    ...game.state.units.flatMap((u) => u.founding ? [{ name: u.founding.governor, face: u.founding.face }] : []),
    ...otherFoundings.map((f) => ({ name: f.governor, face: f.face })),
    ...game.state.advisors.map((a) => a.agent), ...(game.state.chancellor ? [game.state.chancellor.governor] : [])];
  const old = pending?.draft ?? unitOf(unitId)?.draft;
  const initial = old ? {
    name: old.name, charter: old.charter, regions: old.regions, fresh: old.newProject, model: old.model, voices: old.voices,
    governor: old.governor, backupModels: old.backupModels ?? [],
  } : {
    name: find?.name || freshName(), charter: find ? find.purpose || find.question : "", regions: find?.regions ?? [],
    fresh: find ? !prepared && !find.regions.length : !regions.length, model: models[0]?.id, backupModels: usualBackups(models[0]?.id),
    proposed: {},
    ...(prepared && { governor: { name: prepared.governor, face: preparedFace(prepared.governor, governors, find.id) } }),
  };
  const draft = prepared ? drafts.forPrepared(find.id, initial) : drafts.forTown(unitId, hex, initial);
  if (!draft.governor) {
    const governor = {};
    appoint(governor, governors, drafts.nameOf(draft));
    draft.governor = governor;
  }
  /** The usual backup goes with the model, until the player has changed the list. An empty list of theirs stays empty. */
  const suggestBackups = () => {
    if (draft.backupModels && (!draft.proposed?.backupModels || draft.backupModels.join() !== draft.proposed.backupModels.join())) return;
    draft.backupModels = usualBackups(draft.model);
    if (draft.proposed) draft.proposed.backupModels = draft.backupModels;
  };
  suggestBackups();
  if (!regions.length && !draft.fresh) draft.fresh = true;
  if (!draft.regions.every((id) => regions.some((r) => r.id === id))) draft.regions = draft.regions.filter((id) => regions.some((r) => r.id === id));
  const backups = backupPicker(draft, models);
  if (!prepared && claims().some((c) => sameName(c.name, draft.name))) draft.name = freshName();
  if (draft.proposed && !draft.proposed.governor) { // so that the secure address can tell it from what the player chose
    const { name, charter, regions: proposed, fresh, model, governor, backupModels } = draft;
    draft.proposed = { name, charter, regions: proposed, fresh, model, governor, backupModels };
  }
  const plan = prepared ? {} : consider({ type: "found", id: unitId }, hex);
  clearFault("found");
  dialog.at = prepared ? { findId: find.id } : { id: unitId, q: hex.q, r: hex.r };
  let search = "";
  const list = h("div"), chosen = h("span", { class: "muted" }), foot = h("div", { class: "foot" });
  const groups = Map.groupBy(regions, (r) => r.group || "Other");
  const fill = () => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const found = [...groups].map(([name, all]) => [name, all.filter((r) => words.every((w) => (r.name + " " + r.description + " " + name).toLowerCase().includes(w)))]).filter(([, all]) => all.length);
    live(list, [search], () => h("div", { class: "regions", tabindex: -1 }, found.length ? found.map(([name, all]) => h("div", { role: "group", "aria-label": name }, h("h3", null, name), all.map((r) =>
      h("label", null, h("input", { type: "checkbox", checked: draft.regions.includes(r.id), onchange: (e) => { draft.regions = e.target.checked ? [...draft.regions, r.id] : draft.regions.filter((id) => id !== r.id); refresh(); } }), h("span", null, h("strong", null, r.name), h("small", null, r.description))))))
      : h("p", { class: "muted" }, "No region matches. Try another word.")));
  };
  const pickRegions = h("div", { class: "field" },
    h("div", { class: "split" }, h("label", { for: "region-search" }, "Regions it looks after"), chosen),
    regions.length > 6 && h("input", { id: "region-search", type: "search", placeholder: "Search regions", oninput: (e) => { search = e.target.value; fill(); } }), list);
  const modelAvailable = () => models.some((m) => m.id === draft.model);
  const problem = () => !draft.name.trim() ? "Give the town a name"
    : prepared && [...claims(), ...otherFoundings].some((c) => sameName(c.name, draft.name.trim().replace(/\s+/g, " "))) ? "Choose a name another town does not have"
    : !NAME.test(draft.governor.name.trim()) ? "Give the governor a name of 1 to 24 letters"
    : prepared && governors.some((g) => sameName(g.name, draft.governor.name.trim().replace(/\s+/g, " "))) ? "Choose a name another governor does not have"
    : !draft.charter.trim() && !isSpeaking(draft) ? "Say what the governor should specialise in"
    : draft.charter.trim().length > CHARTER ? `What it specialises in is too long by ${draft.charter.trim().length - CHARTER} letters`
    : !modelAvailable() ? "Choose an available primary model"
    : !draft.fresh && !draft.regions.length ? "Choose at least one region" : "";
  const refresh = () => {
    pickRegions.hidden = draft.fresh;
    chosen.textContent = draft.regions.length ? draft.regions.length + " chosen" : "";
    live(foot, [game.rev, problem(), draft.model], () => [
      h("p", null, demo !== null ? "Demo world: no real agent starts here." : prepared ? "The governor reads the prepared town file first." : "The governor starts as soon as the wagon sets out and can read and change the regions you choose."),
      fault("found"),
      h("div", { class: "actions" }, cmd("cancel", "Not yet", () => dialog.close(), { cls: "plain" }), cmd("found", "Found town", null, { submit: true, symbol: "town", cls: "main", disabled: !!problem(), title: problem() })),
      problem() && !isBusy("found") && h("p", { class: "muted", id: "found-need" }, problem() + "."),
    ]);
  };
  const choice = (label, value) => h("label", null, h("input", { type: "radio", name: "place", checked: draft.fresh === value, onchange: () => { draft.fresh = value; refresh(); } }), label);
  const person = { ...draft.governor };
  dialog.replaceChildren(h("form", {
    method: "dialog",
    onsubmit: async (e) => {
      e.preventDefault();
      if (problem()) return;
      const name = draft.name.trim();
      const done = run("found", () => post("found", {
        ...(prepared ? { findId: find.id, change: true, attempt: pending?.attempt } : { id: unitId, q: hex.q, r: hex.r }),
        name, charter: draft.charter.trim(), regions: draft.fresh ? [] : draft.regions,
        newProject: draft.fresh, model: draft.model, backupModels: draft.backupModels, governorName: draft.governor.name.trim(),
        face: draft.governor.face, voices: draft.voices,
      }));
      refresh();
      const made = await done;
      refresh();
      if (!made) return;
      if (prepared) drafts.preparedFounded(find.id);
      else drafts.founded(unitId); // a settler's draft comes back when no governor comes of it
      dialog.close();
      const selected = townOf(made.townId) ? { type: "town", id: made.townId }
        : prepared ? findOf(find.id) && { type: "find", id: find.id } : { type: "unit", id: unitId };
      select(selected || null, { fly: true });
      if (!prepared) toast(plan.turns ? `The wagon for ${name} sets out` : `${name} is being raised`, { symbol: "settler" });
    },
  },
  head({ art: icon("town", 34), title: "Found a town", sub: [landName(tileAt(hex)) + (plan.turns ? ", " + plural(plan.turns, "turn") + " away " : " "), plan.site?.stars > 0 && stars(plan.site.stars)], tools: shut(dialog) }),
  h("div", { class: "fields" },
    old && h("p", null, `${old.name} was not founded. This is what you wrote for it.`),
    find && h("p", null, prepared ? `This is the town prepared as ${find.name}.` : `This is ${find.name}. The governor starts from your scout's notes.`),
    prepared?.missing?.length > 0 && h("p", { class: "muted" }, `Regions not found: ${prepared.missing.join(", ")}.`),
    prepared && !regions.length && h("p", null, "There are no existing regions here. This town will start in a new empty project."),
    reason && h("p", { class: "muted", role: "status" }, reason),
    h("div", { class: "field" }, h("label", { for: "town-name" }, "Name"), h("input", { id: "town-name", maxlength: 48, autocomplete: "off", value: draft.name, oninput: (e) => { draft.name = e.target.value; refresh(); } })),
    h("div", { class: "field" }, h("label", { for: "town-charter" }, "What should its governor specialise in?"), speakable(h("textarea", { id: "town-charter", rows: 2, value: draft.charter, placeholder: "For example: everything visitors see on the website", oninput: (e) => { draft.charter = e.target.value; refresh(); } }), draft, "charter", "found:" + (find?.id ?? ""))),
    regions.length > 0 && h("fieldset", { class: "field" }, h("legend", null, "Where does it work?"), h("div", { class: "choice" }, choice("In existing regions", false), choice("In a new empty project", true))),
    regions.length > 0 && pickRegions,
    h("div", { class: "appointment" },
      candidate(person, { color: "var(--nobody)", taken: governors.map((g) => g.face), prefix: "found-governor",
        changed() { draft.governor = { ...person }; refresh(); } }).field,
      h("div", { class: "field" }, h("label", { for: "town-model" }, "Primary model"), h("select", { id: "town-model", onchange: (e) => {
        draft.model = e.target.value;
        suggestBackups();
        draft.backupModels = draft.backupModels.filter((id) => id !== draft.model);
        backups.update();
        refresh();
      } }, !modelAvailable() && h("option", { value: "", disabled: true, selected: true },
        draft.model ? `${draft.model} is unavailable — choose a model` : "Choose a primary model"),
      models.map((m) => h("option", { value: m.id, selected: m.id === draft.model }, m.name))))), backups.box),
  foot));
  dialog.querySelector(".head h2").id = "found-title";
  fill();
  (found = refresh)();
  if (!dialog.open) dialog.showModal();
  dialog.querySelector(prepared ? "#found-title" : "#town-charter").focus();
  dialog.onclose = () => {
    game.spot = null;
    render();
  };
}

let recheck; // brings the open question up to date
onRender(() => document.getElementById("abandon").open && recheck());
/** Asks before a town is given up. The question goes by the name the town has now, also when it is renamed meanwhile. */
export function askToAbandon({ id, name, wagon = false, prepared = false }) {
  const dialog = document.getElementById("abandon"), k = "abandon", town = townOf(id);
  clearFault(k);
  let typed = "";
  const foot = h("div", { class: "foot" });
  const who = () => !wagon && (townOf(id) ?? town).governor.name;
  const sure = () => wagon || typed.trim().toLowerCase() === name.toLowerCase();
  const refresh = recheck = () => {
    name = townOf(id)?.name ?? name;
    live(form, [name, who()], ask);
    form.querySelector(".head h2").id = "abandon-title";
    live(foot, [game.rev, sure()], () => [fault(k), h("div", { class: "actions" },
      cmd("keep", wagon ? "Keep going" : "Keep the town", () => dialog.close(), { cls: "plain" }), cmd(k, wagon ? "Call it off" : "Abandon town", null, { submit: true, cls: "danger", disabled: !sure() }))]);
  };
  const form = h("form", {
    method: "dialog",
    onsubmit: async (e) => {
      e.preventDefault();
      if (!sure()) return;
      const done = run(k, () => post("abandon", { townId: id }));
      refresh();
      const gone = await done;
      refresh();
      if (!gone) return;
      dialog.close();
      if (!wagon) select(null);
      toast(prepared ? `Called off ${name}` : wagon ? "The settlers wait for new orders" : name + " is abandoned", { symbol: wagon && !prepared ? "settler" : "town" });
    },
  });
  const ask = () => [head({ art: town && crest({ ...town, name }, 40), title: wagon ? `Call off ${name}?` : `Abandon ${name}?`, tools: shut(dialog) }),
  h("div", { class: "fields" },
    h("p", null, prepared ? "The governor is archived if it started. The prepared place is removed from the map." : wagon ? "The governor that is preparing the town is archived. The settlers stop where they are." : `This archives ${who()}, the governor of ${name},` + (town.workers.length ? ` and stops its ${plural(town.workers.length, "worker")}` : "") + ". What they built in your projects stays there. The town disappears from the map."),
    !wagon && h("div", { class: "field" }, h("label", { for: "abandon-name" }, `Type ${name} to confirm`), h("input", { id: "abandon-name", "data-k": "name", autocomplete: "off", value: typed, oninput: (e) => { typed = e.target.value; refresh(); } }))),
  foot];
  dialog.replaceChildren(form);
  refresh();
  dialog.showModal();
}
