import { FACES } from "/people.js";
import { h } from "./dom.js";
import { medallion } from "./faces.js";
import { icon } from "./icons.js";

/** A name and a portrait, shared by founding, renaming and appointment. */
export function candidate(draft, { color, taken, prefix, changed = () => {}, role = "governor" }) {
  const id = prefix + "-name";
  const input = h("input", { id, maxlength: 24, autocomplete: "off", spellcheck: "false", value: draft.name,
    oninput: (e) => { draft.name = e.target.value; changed(); } });
  const picture = h("span", null, medallion(draft.face, color, 40));
  const faces = FACES.filter((f) => f === draft.face || !taken.includes(f));
  const field = h("div", { class: "field" }, h("label", { for: id }, role[0].toUpperCase() + role.slice(1) + "'s name"), input,
    h("details", { class: "portrait-picker" }, h("summary", null, icon("forward", 15), picture, "Choose a face"),
      h("div", { class: "faces", role: "radiogroup", "aria-label": "Governor's face" }, faces.map((f) => h("label", null,
        h("input", { type: "radio", name: prefix + "-face", "aria-label": `Portrait: ${f}`, checked: f === draft.face, onchange: () => {
          draft.face = f;
          picture.replaceChildren(medallion(f, color, 40));
          changed();
        } }), medallion(f, color, 40))))));
  return { field, input };
}
