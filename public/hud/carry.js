// From an address where the browser offers no microphone to the secure one, along with what the player was writing.
import { signInNeeded } from "/signin.js";
import { agentOf, findOf, game, onRender, render, townOf, unitOf } from "./game.js";
import { askToFound } from "./dialogs.js";
import { drafts } from "./drafts.js";
import { collect, handOver, uploads } from "./link.js";
import { select } from "./orders.js";
import { toast } from "./ui.js";

/** Goes to the other address. What is written stays here too: nobody knows yet whether it arrives. */
export async function carry(url, draft, field) {
  const found = document.querySelector("#found[open]")?.at ?? null;
  const id = await handOver({ name: drafts.nameOf(draft), draft: { ...draft }, field, sel: game.sel, found }).catch(() => null);
  location.assign(url + (id ? "?carry=" + id : "") + (game.away ? location.hash : "#map")); // over there, another half may have been open last
}
/**
 * Adds a draft from there to the one that is here. Nothing the player chose at either address gets lost.
 * What is only proposed for a new town, at either one, gives way to what they chose.
 */
function unite(mine, all, field) {
  const chosen = (of, key) => !(key in (of.proposed ?? {})) || JSON.stringify(of[key]) !== JSON.stringify(of.proposed[key]);
  const draft = Object.fromEntries(Object.entries(all).filter(([key]) => mine[key] == null || chosen(all, key)));
  for (const key in mine.proposed) if (draft[key] != null && !chosen(mine, key)) mine[key] = draft[key];
  const here = mine[field] ?? "", there = draft[field] ?? "";
  mine[field] = here.includes(there) ? here : [here, there].filter(Boolean).join("\n");
  mine.files = [...new Map([...mine.files, ...(draft.files ?? [])].map((f) => [f.id, f])).values()];
  for (const [key, value] of Object.entries(draft)) {
    if (key === field || key === "files" || value == null) continue;
    if (key === "way" || mine[key] == null) mine[key] = value; // of the way, what was chosen last counts
    else if (key === "regions" || key === "voices") mine[key] = [...new Set([...mine[key], ...value])];
  }
}
let signedOut = false;
onRender(() => {
  if (!signedOut || signInNeeded()) return;
  signedOut = false;
  arrive();
});
/** The other end of it. A draft that is here already is not replaced. */
export async function arrive() {
  const id = new URLSearchParams(location.search).get("carry");
  if (!id) return;
  let said = "Tap the microphone to speak.";
  try {
    const { name, draft, field, sel, found } = await collect(id);
    const mine = found?.findId ? drafts.forPrepared(found.findId) : drafts.get(name);
    unite(mine, draft, field);
    if (game.state) uploads.pump();
    for (const box of document.querySelectorAll(`[data-draft="${CSS.escape(name)}"]`)) box.value = mine[field];
    render();
    const there = { town: townOf, unit: unitOf, agent: agentOf, find: findOf }[sel?.type];
    if (!game.away && sel && (!there || there(sel.id))) select(sel);
    if (found?.findId) {
      const prepared = findOf(found.findId);
      if (prepared?.prepared && !prepared.prepared.blocked && (!prepared.founding || prepared.founding.retry)) askToFound(null, prepared);
    } else if (found && unitOf(found.id) && !unitOf(found.id).founding) askToFound(found.id, found);
    if (draft[field]) said = "What you wrote is here too. " + said;
  } catch (e) {
    signedOut = e.status === 401;
    if (!e.status || signedOut) return; // it is still there, and is asked for again after signing in or a reload
    said = "What you wrote did not come along. It is still at the other address.";
  }
  history.replaceState(history.state, "", location.pathname + location.hash);
  toast(said, { symbol: "mic" });
}
