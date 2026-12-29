import { h, live } from "./dom.js";
import { modelPool, switchesInPlace } from "../model-routes.js";

/** An ordered allowlist. The first entry is tried first; adding a choice never enables any other model. */
export function backupPicker(draft, models, changed = () => {}) {
  const body = h("div", { class: "backup-options" });
  const box = h("details", { class: "backup-picker" }, h("summary", null, "Backup models"), body);
  const name = (id) => models.find((m) => m.id === id)?.name ?? id;
  function update() {
    const list = draft.backupModels;
    function change(next) { draft.backupModels = next; update(); changed(); }
    function move(i, step) {
      const next = [...list];
      [next[i], next[i + step]] = [next[i + step], next[i]];
      change(next);
    }
    live(body, [draft.model, list], () => [
      h("p", { class: "muted" }, list.length ? "First choice at the top. When the main model is used up, the first one with room takes over by itself, until the main model has room again." : "No backups: the governor waits when its model is unavailable."),
      list.length > 0 && h("ol", { class: "backup-list" }, list.map((id, i) => {
        const pool = modelPool(id), shares = [draft.model, ...list.slice(0, i)].find((other) => modelPool(other) === pool);
        const note = shares ? "Shares its limit with " + name(shares) : !switchesInPlace(draft.model, id) && "Another program: it goes on from a written report";
        return h("li", { "data-k": id }, h("span", null, name(id)), note && h("p", { class: "muted backup-kind" }, note),
          h("div", { class: "actions" },
            h("button", { type: "button", class: "btn plain", "aria-label": `Move ${name(id)} up`, disabled: i === 0, onclick: () => move(i, -1) }, "Up"),
            h("button", { type: "button", class: "btn plain", "aria-label": `Move ${name(id)} down`, disabled: i === list.length - 1, onclick: () => move(i, 1) }, "Down"),
            h("button", { type: "button", class: "btn plain", "aria-label": `Remove ${name(id)}`, onclick: () => change(list.filter((other) => other !== id)) }, "Remove")));
      })),
      models.some((m) => m.id !== draft.model && !list.includes(m.id)) && h("select", { "aria-label": "Add a backup model", onchange: (e) => {
        if (e.target.value) change([...list, e.target.value]);
      } }, h("option", { value: "" }, "Add a backup model…"), models.filter((m) => m.id !== draft.model && !list.includes(m.id))
        .map((m) => h("option", { value: m.id }, m.name))),
    ]);
  }
  update();
  return { box, update };
}
