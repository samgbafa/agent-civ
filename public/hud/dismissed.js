// Reports that the player has put away. One leaves the list at once, also without a line and over a reload: this device remembers it
// until the server shows it in History. From then on the server knows, and with it every other device.
import { game, onRender, render } from "./game.js";
import { keep } from "./keep.js";
import { post } from "./link.js";
import { reportLife } from "./life.js";
import { REST_MS } from "./decisions.js";

const KEPT = "reports-done"; // report ID -> { seen, at, sent? }: up to which news, since when, and when the server took it
const SHOWS_MS = 3000; // so long after that a state can still be from before it
let all = null, last = null, trying = false;
const known = () => (all ??= keep.get(KEPT) ?? {});
function note(id, entry) {
  const { [id]: _, ...rest } = known();
  all = entry ? { ...rest, [id]: entry } : rest;
  keep.set(KEPT, all);
}
/** How a report stands for the player. What this device has put away and the server does not show yet is done, unless there is something new in it. */
export function lifeWithout(r) {
  const life = reportLife(r, Date.now()), mine = known()[r.id];
  return mine && life.archivedAt == null && r.news <= mine.seen ? { ...life, phase: "done", can: ["bringBack"], archivedAt: mine.at } : life;
}

export function putAway(r) {
  const at = Date.now();
  note(r.id, { seen: r.news, at });
  last = { id: r.id, at };
  setTimeout(render, REST_MS + 20);
  render();
  tell();
}
export async function bringBack(id) {
  const mine = known()[id];
  if (last?.id === id) last = null;
  note(id, null);
  render();
  await mine?.telling?.catch(() => {});
  const r = game.state.reports?.find((r) => r.id === id);
  if (r && (!mine || mine.sent || mine.telling)) await post("report/mark", { id, seen: r.news, done: false });
}
/** The one that was put away last, for the bar at the bottom, or null. */
export const restingReport = () => last && Date.now() < last.at + REST_MS ? { key: "report:" + last.id + last.at, at: last.at, until: last.at + REST_MS, text: "Report put away", id: last.id } : null;

/** Tells the server what it does not know yet, one after the other. What fails waits for the next state. */
async function tell() {
  if (trying) return;
  trying = true;
  try {
    for (const [id, entry] of Object.entries(known())) if (!entry.sent && known()[id] === entry) {
      const telling = post("report/mark", { id, seen: entry.seen, done: true });
      Object.defineProperty(entry, "telling", { value: telling, configurable: true }); // not kept
      try {
        await telling;
        if (known()[id] === entry) note(id, { ...entry, sent: Date.now() });
      } catch (error) {
        if (![400, 404, 409].includes(error.status)) return;
        if (known()[id] === entry) note(id, null); // it is gone, or not the same any more
      }
    }
  } finally {
    trying = false;
  }
}
addEventListener("storage", (e) => { if (e.key === KEPT) { all = null; render(); } });
let seen = null;
onRender(() => {
  if (seen === game.state || !game.state.reports) return;
  seen = game.state;
  let waits = false;
  for (const [id, { seen: upTo, sent }] of Object.entries(known())) {
    const r = game.state.reports.find((r) => r.id === id);
    // The server has it, or the report has something new, or another device has brought it back.
    if (!r || reportLife(r, Date.now()).archivedAt != null || r.news > upTo || (sent && Date.now() - sent > SHOWS_MS)) note(id, null);
    else waits ||= !sent;
  }
  if (waits) tell();
});
