// Goes on with drafts on another device: what is typed on the phone stands in the same box on the computer. This connects
// draft-sync.js with the boxes on the page. Only a map that is protected with OpenKey does it.
import { demo, game, onRender, render } from "./game.js";
import { createDraftSync } from "./draft-sync.js";
import { draftFiles, drafts, onWritten, owed, shared } from "./drafts.js";
import { elsewhere } from "./device.js";
import { keep } from "./keep.js";
import { shareDrafts, uploads } from "./link.js";
import { newId } from "./outbox.js";
import { ownerOf } from "./tapes.js";
import { toast } from "./ui.js";
import { isComing } from "./voice.js";
import { signInNeeded } from "/signin.js";

const AGREED = "drafts:agreed"; // what this device last agreed on with the server
const TYPING_MS = 1500, LOOK_MS = 5000; // how often to ask how far a file is that another device sends
// The box of a draft, and for an answer to several questions one for each, which names its field.
const boxesOf = (id) => document.querySelectorAll(["draft", "group-draft"].map((name) => `[data-${name}="${CSS.escape(id)}"]`).join());
let typed = null, composing = false; // typed: the box that was written in last, and when
document.addEventListener("input", (e) => { if (e.isTrusted) typed = { box: e.target, at: performance.now() }; }, true);
document.addEventListener("compositionstart", () => { composing = true; }, true);
document.addEventListener("compositionend", () => { composing = false; }, true);

/** Whether a draft is not to be touched now: its words are still coming, the player is typing, or its form was built from it. */
function isBusy(id) {
  if (isComing(drafts.get(id))) return true;
  if (id.startsWith("found:")) return document.getElementById("found").open;
  const boxes = [...boxesOf(id)];
  if (/^(job|advisor):/.test(id)) return boxes.length > 0;
  return boxes.some((box) => box === document.activeElement && (composing || (typed?.box === box && performance.now() - typed.at < TYPING_MS)));
}
/** Changes only what is different in a box, so that the caret stays with the words around it. */
export function retype(box, text) {
  const was = box.value, most = Math.min(was.length, text.length);
  let start = 0, end = 0;
  while (start < most && was[start] === text[start]) start++;
  while (end < most - start && was.at(-1 - end) === text.at(-1 - end)) end++;
  if (was === text) return;
  box.setRangeText(text.slice(start, text.length - end), start, was.length - end, "preserve");
  box.dispatchEvent(new Event("input"));
}
function write(id, value, both) {
  shared.write(id, value);
  for (const box of boxesOf(id)) if (box.getAttribute("aria-invalid") !== "true") retype(box, drafts.get(id)[box.dataset.field ?? "text"] ?? "");
  if (both) {
    const { name } = ownerOf(id);
    toast(`You wrote ${name ? `to ${name} ` : ""}on two devices. Both texts are in the box now.`);
  }
  render();
}

if (demo === null) {
  const sync = createDraftSync({
    ids: shared.ids, read: shared.read, write, isBusy, newId, ask: shareDrafts,
    memory: { get: () => keep.get(AGREED), set: (state) => keep.set(AGREED, state) },
  });
  onWritten(sync.changed);
  onRender(() => { if (game.state) sync.hear(signInNeeded() ? null : game.state.drafts ?? null); });
  document.addEventListener("visibilitychange", () => document.hidden && sync.leave());
  addEventListener("pagehide", sync.leave);
  // Nothing says when a file has come from another device.
  setInterval(() => {
    owed.settle((f) => uploads.look(f)?.phase === "there");
    if (!document.hidden && game.state && draftFiles().some((f) => elsewhere(f) && uploads.look(f)?.phase !== "there")) uploads.pump();
  }, LOOK_MS);
}
