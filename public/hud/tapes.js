// The player's recordings on this page: where they are kept, how they reach the server, and what became of each.
import { decisionOf, lifeOfLetter, listenerOf, nameOf, reportOf, researchOf } from "./decisions.js";
import { drafts } from "./drafts.js";
import { asksPlayer, voiceLife } from "./life.js";
import { advisorOf, agentOf, chancellorOf, demo, game, onRender, render, townOf, unitOf } from "./game.js";
import { keep } from "./keep.js";
import { lost, mustBeSignedIn, read } from "./link.js";
import { letters } from "./messages.js";
import { newId } from "./outbox.js";
import { createRecordings } from "./recordings.js";
import { noShelf, shelf } from "./shelf.js";
import { demoVoice } from "./demo-voice.js";
import { holds } from "/words.js";
import { inboxAt } from "./route.js";

const BINARY = { "Content-Type": "application/octet-stream" }, JSONS = { "Content-Type": "application/json" };
async function post(path, headers, body, patience) {
  mustBeSignedIn();
  return read(await fetch("/api/voice" + path, { method: "POST", headers, body, signal: AbortSignal.timeout(patience) }));
}
const about = (what, patience = 20000) => (body) => post("/" + what, JSONS, JSON.stringify(body), patience);
const local = demo === null ? null : demoVoice();
const api = local ?? {
  start: about("start"), finish: about("finish", 120000), write: about("write", 60000), drop: about("drop"),
  part: (id, at, samples) => post(`?id=${id}&at=${at}`, BINARY, samples, 30000),
  async sound(id) {
    try {
      const response = await fetch("/api/voice?id=" + id, { signal: AbortSignal.timeout(120000) });
      return response.ok ? [(await response.blob()).slice(44)] : await read(response); // without the head of the file
    } catch (e) {
      throw lost(e);
    }
  },
};
/** Only one page looks after a recording. When that page is gone, however it ended, the browser lets the next one in. */
const alone = (name, work) => (demo === null && navigator.locks ? navigator.locks.request(name, work) : work());

export const tapes = createRecordings({ shelf: demo === null ? shelf : noShelf, keep, api, alone, changed: render, newId });
const listed = () => (local ? local.list(letters()) : game.state.recordings);

let heard = null;
onRender(() => {
  if (heard === game.state) return;
  heard = game.state;
  tapes.hear(listed());
});
addEventListener("beforeunload", (e) => tapes.fragile() && e.preventDefault());

/** Whose box it is: { name, place }. A box is called like its draft. place: what to select to get there, if it can be selected. */
export function ownerOf(box) {
  const at = box.indexOf(":"), kind = box.slice(0, at), id = box.slice(at + 1);
  const town = kind === "order" && townOf(id), advisor = (kind === "say" || kind === "job") && advisorOf(id), someone = kind === "say" && agentOf(id), unit = kind === "ask" && unitOf(id);
  const card = kind === "spot" ? id.split(":")[0] : id; // a spot on one of its pictures
  const d = ["answer", "comment", "spot"].includes(kind) && game.state && decisionOf(card);
  if (d) return { name: nameOf(d), place: { type: "decision", id: card } };
  const report = ["comment", "spot"].includes(kind) && game.state && reportOf(card);
  const request = kind === "comment" && id.startsWith("approval:") && game.state?.approvals?.find((r) => r.id === id.slice("approval:".length));
  if (request) return { name: listenerOf(request), place: inboxAt() };
  if (kind === "held") return { name: "held-back feedback", place: { type: "held" } };
  if (kind === "research") return { name: "the research view", place: { type: "research" } };
  if (kind === "comment" && game.state && researchOf(id)) return { name: listenerOf(researchOf(id)), place: { type: "research", id } };
  if (report) return { name: listenerOf(report), place: { type: "report", id: card } };
  if (town) return { name: town.governor.name, place: { type: "town", id } };
  if (kind === "say" && game.state && chancellorOf(id)) return { name: chancellorOf(id).governor.name, place: { type: "chancellor", id } };
  if (someone) return { name: someone.unit ? "your scout" : someone.governs ? someone.agent.name : someone.agent.title, place: { type: "agent", id } };
  if (unit) return { name: "your scout", place: { type: "unit", id } };
  if (advisor) return kind === "job" ? { name: "the job of " + advisor.name, place: null } : { name: advisor.name, place: { type: "advisor", id } };
  return { name: kind === "found" ? "a new town" : box === "advisor:new" ? "a new advisor" : "", place: null };
}

/** The recordings whose words were put into a message. */
export const voicesIn = (m) => m.voices ?? m.body?.voices ?? [];
/** Whether its words stand in the box where they were put. The list has only the beginning of long ones. */
export function isBoxed(r, draft = ownerOf(r.box).place && drafts.get(r.box)) {
  const said = r.text.replace(/\S*…$/, "");
  return Boolean(draft?.voices?.includes(r.id)) && Object.values(draft).some((text) => typeof text === "string" && holds(text, said));
}
/** How a recording stands, see life.js. draft: of the box it was made for, where that has one of its own. */
export const lifeOfTape = (r, draft) => voiceLife(r, { boxed: isBoxed(r, draft), letters: letters().filter((m) => voicesIn(m).includes(r.id)).map((m) => lifeOfLetter(m)) });
/** Those that still belong to a box: its words have not gone out from there. */
export const unsent = (box, draft) => tapes.all().filter((r) => (r.box === box || draft?.voices?.includes(r.id)) && !["leaving", "settled"].includes(lifeOfTape(r, draft).phase));
/** What the page says of all of them. unsent: whether some have words that nobody has. bad: whether the player has to do something about that. */
export function taped() {
  const all = tapes.all().map((r) => lifeOfTape(r)), bad = all.some(asksPlayer);
  return { all: all.length, unsent: bad || all.some(({ phase }) => phase === "boxed"), bad };
}
