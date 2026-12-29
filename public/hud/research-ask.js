// Asking for research, below the tree. What the player writes is an ordinary message to a governor, and stands in the tree as an idea.
import { game, townOf } from "./game.js";
import { h, live } from "./dom.js";
import { drafts } from "./drafts.js";
import { writingDesk } from "./desk.js";
import { keep } from "./keep.js";
import { send } from "./messages.js";
import { leads } from "./town.js";

const BOX = "research:new", LAST = "asked-town"; // whom the player asked last, on this device
/** The town that gets it: the one chosen last, or else the one where something happened last. */
const chosen = () => townOf(keep.get(LAST)) ?? leads().find((l) => l.town)?.town;

/** Puts an idea of the tree into the box, for the town it comes from. What stands there already stays. */
export function beginAsking({ title, townId }) {
  const draft = drafts.get(BOX);
  if (!draft.text.split("\n").includes(title)) draft.text = [title, draft.text].filter(Boolean).join("\n");
  if (townOf(townId)) keep.set(LAST, townId);
}

export function researchAsk() {
  const draft = drafts.get(BOX), whom = h("label", { class: "to-whom" });
  const desk = writingDesk(BOX, {
    above: whom, label: () => "What should we find out?", open: () => { const town = chosen(); return Boolean(town) && town.governor.status !== "gone"; },
    go() {
      const { id, governor } = chosen();
      keep.set(LAST, id);
      send("send", { agentId: governor.id, prompt: draft.text.trim(), research: true }, draft.files);
    },
  });
  return { form: desk.form, update() {
    const { towns } = game.state, town = chosen();
    desk.form.hidden = !town;
    desk.form.classList.toggle("begun", Boolean(draft.text.trim() || draft.files.length));
    live(whom, [towns.map((t) => [t.id, t.name, t.governor.name]), town?.id], () => ["Goes to", h("select", { "data-k": "to-whom", onchange: (e) => { keep.set(LAST, e.target.value); desk.update(); } },
      towns.map((t) => h("option", { value: t.id, selected: t.id === town?.id }, `${t.governor.name}, ${t.name}`)))]);
    desk.update();
  } };
}
