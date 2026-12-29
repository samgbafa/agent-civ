// The model that an agent runs on, on the line above the box to write in, and the sheet that chooses another one.
import { switchesInPlace } from "../model-routes.js";
import { roomFor } from "./compute.js";
import { game } from "./game.js";
import { h, live } from "./dom.js";
import { icon } from "./icons.js";
import { post } from "./link.js";
import { awayLine, nameOf } from "./model-line.js";
import { near } from "./said.js";
import { sheet } from "./start.js";
import { fault, isBusy, run } from "./ui.js";

/** For an agent whose model nobody chooses here: a worker or a scout. */
export function modelSign(agent) {
  const el = h("span", { class: "model-chip plain" });
  return { el, update(now = agent()) { el.hidden = !now?.provider; live(el, [now?.provider], () => [h("span", { class: "sr" }, "Model: "), h("span", { class: "pill" }, h("span", { class: "model-name" }, now.provider))]); } };
}

const roomText = (id) => {
  const room = roomFor(id);
  return !room ? "Room unknown" : room.state === "open" ? "Has room" : room.state === "near" ? "Nearly used up" : room.next ? `Used up until about ${near(room.next)}` : "Used up. Nobody knows until when";
};

/**
 * The same with the sheet, for a governor, the chancellor or an advisor. find: { it, agent, advisor }, the town, office or advisor as the state has it now.
 * toBackups: goes to where the backups are.
 */
export function modelChip(find, toBackups) {
  const el = h("button", { type: "button", class: "model-chip", "data-k": "model", "aria-haspopup": "dialog", onclick: show });
  const said = h("div", { class: "model-said" }), rows = h("div"), key = () => "model:" + find().agent.id;
  const foot = toBackups && h("button", { type: "button", class: "btn plain", "data-k": "model:backups", onclick: () => { picker.close(); toBackups(); } }, "Backups and earlier changes", icon("forward", 16));
  const picker = sheet("model-sheet", "Choose a model", fill, foot, said, rows);
  let tapped = null; // what the player has just chosen, until the server has it

  function show() {
    const { left, top } = el.getBoundingClientRect();
    for (const [name, at] of [["left", left], ["top", top]]) picker.dialog.style.setProperty("--chip-" + name, at + "px"); // on a wide screen it stands above the chip
    picker.show();
  }
  /** What it runs on, what comes next, and which ones there are, first those that the map uses too. */
  function look() {
    const { it, agent, advisor } = find(), now = advisor ? it.away?.model ?? it.model : agent.model ?? it.model;
    const listed = [it.model, ...(advisor ? it.modelChoices ?? [] : it.backupModels ?? [])].filter((id, n, all) => all.indexOf(id) === n);
    const next = it.modelMovingTo ?? (it.modelWish && !it.modelWish.error ? it.modelWish.model : null);
    return { it, agent, advisor, now, next, listed: listed.filter((id) => it.modelChoices?.includes(id)), others: (it.modelChoices ?? []).filter((id) => !listed.includes(id)),
      isBackup: Boolean(it.away && (!it.away.chosen || it.stoppedBy)), failed: it.modelWish?.error ? it.modelWish : null, away: awayLine(it) };
  }
  function choose(id) {
    const { agent } = find();
    if (isBusy(key())) return;
    tapped = id;
    run(key(), () => post("model/choose", { agentId: agent.id, model: id }).finally(() => { tapped = null; }));
  }
  function option(id, { it, agent, now, next, advisor }) {
    const isNow = id === now, comes = id === (tapped ?? next), locked = Boolean(it.handover || it.modelMovingTo);
    const role = id === it.choice ? "Your choice" : id === it.model ? "Main model" : !advisor && it.backupModels?.includes(id) ? "Backup" : null;
    return h("li", null, h("button", { type: "button", "data-k": "model:" + id, "aria-current": isNow ? "true" : null, disabled: locked, onclick: () => choose(id) },
      comes ? icon("hourglass", 24) : isNow ? icon("check", 24) : h("i", { class: "no-sign" }),
      h("span", { class: "grow" }, nameOf(id), isNow && h("span", { class: "sr" }, ", runs now"),
        h("small", null, [role, roomText(id)].filter(Boolean).join(" · ")),
        !isNow && !switchesInPlace(now, id) && h("small", null, "Another program: it goes on from a written report"),
        it.avoided?.includes(id) && h("small", { class: "caveat" }, `Its safety check stopped ${agent.name} before. You can still choose it.`),
        isNow && it.away && !it.away.chosen && !next && h("small", null, "Tap to stay on it"))));
  }
  function fill() {
    const seen = look(), { it, agent, advisor, now, next, listed, others, failed, away } = seen, busy = ["starting", "working", "waiting"].includes(agent.status), sending = isBusy(key());
    live(said, [away, failed, it.modelMoveError, it.handover, busy, agent.name, next, now, advisor && it.modelChoices, sending, game.rev], () => [
      h("h2", null, `${agent.name}’s model`),
      failed && !sending && h("p", { class: "problem", role: "alert" }, `The change to ${nameOf(failed.model)} did not work. ${failed.error}`),
      !failed && it.modelMoveError && h("p", { class: "problem", role: "alert" }, it.modelMoveError),
      fault(key()),
      it.handover ? h("p", { role: "status" }, "Somebody else is taking over. Choose when they are there.") : away && h("p", { role: "status" }, away.replace(/\.?$/, ".")),
      !it.handover && !it.modelMovingTo && (next ? h("p", { class: "soft" }, `The conversation stays. To call it off, tap ${nameOf(now)}.`)
        : it.modelChoices.length > 1 && h("p", { class: "soft" }, busy ? "The conversation stays. A turn is under way, so a change comes when that is over." : "The conversation stays, and the change comes at once.")),
      advisor && h("p", { class: "soft" }, it.modelChoices.length > 1 ? `Only models on which the limits of an advisor are proven. Its visits begin on ${nameOf(it.model)}.` : `It cannot change: the limits of an advisor are proven only on some models, and ${agent.name} has no other one of those.`),
    ]);
    live(rows, [listed, others, now, next, tapped, it.handover, it.modelMovingTo, it.backupModels, it.avoided, it.away, agent.name, [...listed, ...others].map(roomText)], () => [
      h("ul", { class: "items" }, listed.map((id) => option(id, seen))),
      others.length > 0 && [h("p", { class: "soft apart" }, "Not among the backups. Choosing one also puts it last there."), h("ul", { class: "items" }, others.map((id) => option(id, seen)))],
    ]);
  }
  return {
    el, dialog: picker.dialog, stop: () => picker.dialog.open && picker.close(),
    update() {
      const { it, agent, now, next, isBackup, failed } = look(), plain = !it.modelChoices || agent.status === "gone"; // an older server chooses nothing
      el.hidden = !agent.provider;
      el.disabled = plain;
      el.classList.toggle("plain", plain);
      live(el, [agent.provider, now, next, isBackup, failed], () => h("span", { class: "pill" }, failed && icon("flame", 15), h("span", { class: "model-name" }, agent.provider),
        next && next !== now ? [icon("hourglass", 14), h("span", { class: "model-next" }, nameOf(next))] : isBackup && h("small", null, "backup")));
      const says = `Model: ${agent.provider}` + (next ? `, changes to ${nameOf(next)}` : failed ? `. The change to ${nameOf(failed.model)} did not work` : isBackup ? ", a backup" : "");
      if (el.getAttribute("aria-label") !== says) el.setAttribute("aria-label", says), el.title = says;
      if (picker.dialog.open) picker.update();
    },
  };
}
