// What the player did here, kept in this browser until they start over: the look and screen they were at, their changes, marks and choice.
import { LOOKS, changesThatHold } from "./palettes.js";

const KEY = "looks";
const FRESH = { v: 2, look: "painted", other: "today", screen: "map", changes: {}, marks: {}, chosen: null, more: "", sent: null, first: null };
const isLook = (id) => LOOKS.some((l) => l.id === id);

/** What was kept, as this version needs it. What came from the first round goes into `first`: it stays, and is never sent as if it were new. */
export function opened(kept) {
  const fresh = structuredClone(FRESH);
  if (!kept || typeof kept !== "object" || ![1, 2].includes(kept.v)) return fresh;
  const changes = Object.fromEntries(Object.entries(kept.changes ?? {}).filter(([id]) => isLook(id)).map(([id, all]) => [id, changesThatHold(all)]));
  if (kept.v === 1) return { ...fresh, changes, first: { marks: kept.marks ?? {}, chosen: kept.chosen ?? null, more: kept.more ?? "", sent: kept.sent ?? null } };
  const now = { ...fresh, ...kept, changes, chosen: isLook(kept.chosen?.id) ? { id: kept.chosen.id, changes: changesThatHold(kept.chosen.changes) } : null };
  for (const at of ["look", "other"]) if (!isLook(now[at])) now[at] = fresh[at];
  return now;
}
function read() {
  try {
    return opened(JSON.parse(localStorage.getItem(KEY)));
  } catch { return opened(null); } // a private window, or nothing that can be read
}
export const mine = read();
/** Whether it will still be there after the page was closed. */
export let lasts = true;
export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(mine));
    lasts = true;
  } catch { lasts = false; }
}
export const marksOf = (id) => (mine.marks[id] ??= { yes: [], no: [], words: "" });
/** Marks something, or takes the mark away when it is there already. */
export function mark(id, side, aspect) {
  const m = marksOf(id), had = m[side].includes(aspect);
  for (const s of ["yes", "no"]) m[s] = m[s].filter((a) => a !== aspect);
  if (!had) m[side].push(aspect);
  save();
}
/** Everything as at the start of this round, and what it was, to put it back. */
export function startOver() {
  const was = structuredClone(mine);
  Object.assign(mine, structuredClone(FRESH), { first: mine.first });
  save();
  return () => { Object.assign(mine, was); save(); };
}
