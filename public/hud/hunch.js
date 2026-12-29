// What calls for the player and is no decision: a governor who may be asking something, or an agent in trouble.
import { game, render, seatOf } from "./game.js";
import { h, linked, markdown, plural } from "./dom.js";
import { near, stopOf } from "./said.js";
import { post } from "./link.js";
import { icon } from "./icons.js";
import { goesOn } from "./labels.js";
import { clearFault, cmd, fault, run, toast } from "./ui.js";
import { away, dismiss } from "./orders.js";

const asking = new Map(); // agent ID -> what it would forget, while the player decides whether it goes back
/** What is lost, in words. Nothing of what was said stands here: it may be what set the check off. */
function lostText({ by, at, yours, map, others, running }, name) {
  const from = { you: "your last message", map: "the last note of the map", agent: "the last message of another agent" }[by];
  const all = [yours && plural(yours, "message") + " of yours", map && plural(map, "note") + " of the map", others && plural(others, "message") + " of other agents"].filter(Boolean);
  return `${name} forgets everything from ${from}${at ? ` (${near(at)})` : ""} on: ${all.join(", ")}, news that came by itself, and what ${name} said and did.${running ? " What it left running ends." : ""}`;
}
/** What the player can do when a safety check stopped somebody and the map has nothing more to try: another model, or back to before the last message, which asks first. */
function waysOn(a) {
  const id = a.agentId, { name } = a.stopped, key = "back:" + id, lost = asking.get(id), stay = () => { asking.delete(id); clearFault(key); game.rev++; render(); };
  if (lost) return h("div", { class: "go-back" }, h("h3", null, "Go back to before the last message?"), h("p", null, lostText(lost, name)),
    h("p", null, `Files stay as they are, also what was changed since then. Cards stay too. ${name} then waits for you, and nothing is sent. You can't undo this.`),
    h("div", { class: "actions" }, cmd(key, "Go back", () => run(key, async () => {
      try { await post("rewind", { agentId: id, mark: lost.mark }); } finally { asking.delete(id); }
      toast(`${name} has gone back and waits for you`);
    }), { cls: "danger" }), cmd("stay:" + id, "Cancel", stay, { cls: "plain" })), fault(key));
  return [h("div", { class: "actions" },
    a.stopped.models && cmd("models:" + id, "Choose another model", () => away.visit({ ...a, modelOffer: true }, () => {}), { cls: "main" }),
    a.stopped.back && cmd(key, "Go back to before the last message", () => run(key, async () => { asking.set(id, await post("rewind/look", { agentId: id })); })),
    cmd("ack:" + a.id, "Understood", () => dismiss(a), { cls: "plain" })), fault(key), fault("ack:" + a.id)];
}

/** What an agent said, as a page shows it. When a turn failed, that is a short word, and Paseo's own behind it. */
export function saying(text) {
  const stop = stopOf(text);
  return stop ? h("div", { class: "stopped" }, h("p", null, icon("flame", 17), stop), h("details", null, h("summary", null, "What Paseo reported", icon("down", 16)), h("pre", null, linked(text, true)))) : markdown(text);
}
/** What a call says, with the time when those go on whom it is about, on the player's clock. */
export const detailOf = (a) => (a.goesOn === undefined ? a.detail : `${a.detail} ${goesOn({ continues: a.goesOn })}.`);
export const hunches = (agentId) => game.state.attention.filter((a) => a.former ? seatOf(a.chancellor ? "chancellor" : a.townId)?.governor.id === agentId
  : a.agentId === agentId && (a.type === "maybe" || (a.type === "error" && !a.messageId)));
/** One of them. It ends when the player writes, or with the button. show: leads to where it was said. */
export function hunch(a, { show } = {}) {
  if (a.stopped) return h("div", { class: "hunch", "data-k": a.id }, h("h3", { class: "bad" }, icon("flame", 17), a.title), h("p", null, linked(a.detail)), waysOn(a));
  // Neither is trouble: a model that has room, or what a governor who has left had still said.
  if (a.modelOffer || a.former) return h("div", { class: "hunch", "data-k": a.id }, h("h3", null, a.title), h("p", null, linked(a.detail)), h("div", { class: "actions" },
    cmd("show:" + a.id, a.former ? "Read it" : "Review the change", () => away.visit(a, () => {})), cmd("ack:" + a.id, a.former ? "Mark as read" : "Not now", () => dismiss(a), { cls: "plain" })), fault("ack:" + a.id));
  return h("div", { class: "hunch", "data-k": a.id }, a.type === "maybe" ? [h("h3", null, "May be asking you something"), h("blockquote", null, linked(a.detail)), a.more > 0 && h("p", { class: "soft" }, `And ${a.more} more`)] : [h("h3", { class: "bad" }, icon("flame", 17), a.title), h("p", null, linked(detailOf(a)))],
  h("div", { class: "actions" }, show && cmd("show:" + a.id, a.type === "maybe" ? "Read and answer" : "Open the conversation", show),
    cmd("ack:" + a.id, a.type === "maybe" ? "Not a question" : "Understood", () => dismiss(a), { cls: "plain" })), fault("ack:" + a.id));
}
