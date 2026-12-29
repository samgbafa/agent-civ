// Speaking instead of typing: a microphone on a text box. What it hears is kept from the first moment, see recordings.js.
// What the server understands meanwhile is shown below the box, to read along. The box belongs to the player. The final text
// goes into it once, when they have stopped, to be read before it is sent.
import { game, onRender, render } from "./game.js";
import { h } from "./dom.js";
import { icon } from "./icons.js";
import { toast } from "./ui.js";
import { drafts } from "./drafts.js";
import { carry } from "./carry.js";
import { secureAddress, uploads } from "./link.js";
import { listen, prepare } from "./microphone.js";
import { ownerOf, tapes, unsent } from "./tapes.js";
import { tapeList } from "./tapelist.js";
import { RATE, clock } from "/wav.js";
import { holds, touches } from "/words.js";
import { withoutFillers } from "/fillers.js";
import { speech } from "./usage.js";

const SHORTEST = RATE * 0.3, MUTE = RATE * 3; // samples
const LAST_MS = 20_000; // how long Send waits when nothing goes on with the last words
const HOLD_MS = 1200; // and at least this long, so that nobody is too slow to hold the message back
const LATE = "The last words could not be written down yet.";
const voices = new WeakMap(); // draft -> what its microphone is doing, which outlives the text box
const boxes = new WeakMap(); // element -> the same
let recording = null; // the one whose microphone is on, or was asked for

/**
 * A text box with a microphone in its corner. What is said goes into the box to be read before it is sent.
 * @param draft the object that keeps the unsent text, under `field`
 * @param box what the box is called, when the draft is none of those in drafts.js. Its recordings are found by that name
 * @param asks what the box answers, or null when nobody waits for that any more. When it changes while the player speaks,
 * the answer waits for them
 */
export function speakable(text, draft, field = "text", box = drafts.nameOf(draft) ?? "", asks = null) {
  if (!voices.has(draft)) voices.set(draft, { phase: "idle", problem: null, turn: Promise.resolve(), places: new Set(), pending: new Map(), unheard: new Map(), words: new Map(), placed: new Map() });
  const v = voices.get(draft);
  const button = h("button", { type: "button", onclick: () => tap(v) });
  const note = h("p", { class: "problem", role: "alert" }), list = h("div", { class: "taped" });
  const hold = h("button", { type: "button", class: "btn", onclick: () => v.hold?.() }), fate = h("span", { role: "status" });
  const live = h("div", { class: "live", tabindex: 0, role: "group", "aria-label": "Understood so far" });
  Object.assign(v, { text, draft, field, box, asks, button, live, note, list, hold: v.hold, holder: hold, fate, said: null, lasts: true });
  track(v, text.value);
  const whole = h("div", { class: "voiced" }, h("div", null, text, button), live, h("p", { class: "leaving" }, hold, fate), note, list);
  boxes.set(whole, v);
  let selection;
  text.addEventListener("beforeinput", () => {
    track(v, text.value);
    selection = [text.selectionStart, text.selectionEnd]; // the same words could stand elsewhere in the new text
  });
  text.addEventListener("input", () => { // the words of a recording may have come or gone
    if (text.value !== v.whole) v.hold?.(); // the player writes on, so the message is not finished
    track(v, text.value, selection ?? []);
    selection = null;
    paint(v);
  });
  prepare();
  paint(v);
  return whole;
}

const PHASES = { idle: "Speak instead of typing", asking: "Waiting for the microphone. Tap to cancel", recording: "Stop and write it down", ending: "Keeping the recording" };
const missed = (v) => v.unheard.size ? [...new Set(v.unheard.values())].join(" ") : "";
function paint(v) {
  const { button, phase } = v, look = "btn plain mic " + phase;
  if (button.className !== look) {
    button.className = look;
    button.title = PHASES[phase];
    button.setAttribute("aria-label", PHASES[phase]);
    button.setAttribute("aria-disabled", String(phase === "ending"));
    button.replaceChildren(...(phase === "recording" ? [h("span", null, "0:00"), icon("check", 18)] : phase === "idle" ? [icon("mic", 20)] : [phase === "asking" ? "Wait…" : ""]));
  }
  showLive(v);
  const [hold, fate] = fateOf(v);
  v.holder.hidden = !hold;
  if (v.holder.textContent !== hold) v.holder.textContent = hold;
  if (v.fate.textContent !== fate) v.fate.textContent = fate;
  const said = v.problem ?? ((phase === "recording" ? worry(v) : null) || (phase === "idle" && !v.hold ? missed(v) : null)), lasts = drafts.lasts(v.draft);
  if (v.said !== said || v.lasts !== lasts) {
    Object.assign(v, { said, lasts });
    v.note.replaceChildren(...[said, said && !lasts && h("br"), !lasts && "This device can't keep your text. Send it before you leave the page."].flat().filter(Boolean));
  }
  if (game.state) tapeList(v.list, unsent(v.box, v.draft).filter((r) => !r.live), { draft: v.draft, field: v.field, use: (r) => use(r, v) });
}
/** What has been understood of everything whose final text is still to come. It scrolls along, unless the player reads further up. */
function showLive(v) {
  const { live, phase, words } = v, now = phase === "recording" || phase === "ending", ids = new Set([...v.pending.keys(), ...(now && v.tape ? v.tape.ids : [])]);
  for (const r of tapes.all()) if (ids.has(r.id) && r.words !== undefined) words.set(r.id, r.words); // keep the last preview until the final text is ready
  for (const id of words.keys()) if (!ids.has(id)) words.delete(id);
  const text = [...ids].map((id) => words.get(id)).filter(Boolean).join(" ") || (phase === "recording" ? "Listening…" : "");
  if (live.textContent === text) return;
  const along = live.scrollHeight - live.scrollTop - live.clientHeight < 40;
  live.textContent = text;
  if (along) live.scrollTop = live.scrollHeight;
}

// On a card or in a form, the box is in the middle of a page that scrolls. While the player speaks, its buttons stay in reach
// when the words grow, the keyboard comes up or the bar at the foot comes back, until the player scrolls away from them.
let near = null; // { v, page, room, stays }. page: what scrolls. room: how high it was. stays: the player has not scrolled away
const sizes = new ResizeObserver(() => {
  if (!near) return;
  near.room = near.page.clientHeight;
  if (near.stays) reach(near.v);
});
function reach({ text, live, button, holder }) {
  for (const el of [live, button, text.form.querySelector(".send"), holder]) if (el?.checkVisibility()) el.scrollIntoView({ block: "nearest" });
}
function follow(v) {
  leaveIt();
  let page = v.text.parentElement;
  while (page && !/auto|scroll/.test(getComputedStyle(page).overflowY)) page = page.parentElement;
  if (!page) return; // the box stands still
  near = { v, page, room: page.clientHeight, stays: true };
  for (const el of [page, v.text.form, v.live]) sizes.observe(el);
}
function leaveIt() {
  near = null;
  sizes.disconnect();
}
addEventListener("scroll", ({ target }) => {
  if (target !== near?.page || target.clientHeight !== near.room) return; // the browser has moved it, because there is less room
  const { v: { button, holder } } = near, el = [button, holder].find((b) => b.checkVisibility()), page = target.getBoundingClientRect(), at = el?.getBoundingClientRect();
  near.stays = Boolean(at) && at.top >= page.top && at.bottom <= page.bottom;
}, true);
/**
 * What becomes of the words, where that is not plain from the buttons: [what holds the message back, what happens now].
 * In a desk, Send itself says that it also stops.
 */
function fateOf(v) {
  const { form } = v.text, desk = form?.matches(".desk"), button = !desk && form?.querySelector("[type=submit]");
  if (v.hold) return [form?.closest("dialog") ? "Don't found it" : desk ? "Don't send" : "Not yet", v.slow ? "This machine is busy. Still writing the last words" : v.phase !== "idle" || v.pending.size ? "Stopped. Writing the last words" : button ? button.textContent + "…" : "Sending"];
  return ["", v.phase === "recording" && button ? `“${button.textContent}” also stops the recording.` : ""];
}
/** Whether words for a draft are still coming. It can be sent then, also before the first of them are there. */
export function isSpeaking(draft) {
  const v = voices.get(draft);
  return Boolean(v && (v.phase === "recording" || v.phase === "ending" || v.hold));
}
/** The same, from the tap on the microphone on. */
export function isListening(draft) {
  const v = voices.get(draft);
  return Boolean(v && (v.phase !== "idle" || v.hold));
}
/** The same, until the final text of all that was said is there. */
export const isComing = (draft) => isListening(draft) || voices.get(draft)?.pending.size > 0;
/** Whether anything is being said in any box, or its words will be in the box in a moment. Late ones do not count: the next page offers their recording. */
export const isBusySpeaking = () => Boolean(recording) || loose || [...document.querySelectorAll(".voiced")].some((el) => { const v = boxes.get(el); return v.phase !== "idle" || v.hold || owes(v); });
/** Why what was said does not fit to what the box answers now, or null. */
function moved(v) {
  if (v.asked === undefined) return null;
  const now = v.asks?.() ?? null;
  return now === null ? "It was answered or closed while you spoke." : now !== v.asked ? "The question has changed since you began to speak." : null;
}
/** Whether words have to wait that would go out by another button than Send. When the player does not know why, it is said, once. */
export function holdsBack(draft) {
  const v = voices.get(draft);
  if (isListening(draft)) return true;
  if (!v || !(v.unheard.size || moved(v) || owes(v))) return false;
  notSent(v);
  return true;
}
/** What the player should know while speaking, or null. A recording is only called safe where somebody has confirmed it. */
function worry(v) {
  const r = v.tape && tapes.all().find((r) => r.id === v.tape.ids.at(-1));
  if (v.mute > MUTE) return "No sound arrives. Is the microphone muted?";
  if (!r || (r.device && r.server)) return null;
  const why = r.server ? "This browser does not save the recording." : r.trouble ? r.trouble + "." : "The app does not answer.";
  if (r.safe) return why + (r.server ? " Go on: it is safe on the server." : " Go on: the recording is safe on this device.");
  return why + " This browser does not save the recording either. Only this page has it, so keep it open.";
}
onRender(() => {
  for (const el of document.querySelectorAll(".voiced")) paint(boxes.get(el));
  loose = tapes.all().some((r) => r.here && !r.safe);
  onAir();
});

function set(v, phase, problem = null) {
  Object.assign(v, { phase, problem });
  paint(v);
}

/**
 * From the tap until the microphone is off, this stays in sight, wherever the player goes. So does what must not be missed:
 * that nobody has confirmed what was said. Nothing outside an open dialog can be tapped, so it goes into the uppermost.
 * That can be the one to sign in: a session that ends does not cut off somebody who is speaking. The device keeps the sound.
 */
let loose = false; // whether something that was said is neither on the device nor on the server
const time = h("span"), alarm = h("strong", { role: "alert" }), off = h("button", { type: "button", class: "btn", onclick: () => recording?.stop() }, icon("stop", 18), "Stop");
const air = h("div", { id: "air", role: "group", "aria-label": "Recording" }, icon("mic", 18), time, alarm, off);
function onAir() {
  if (!recording && !loose) return air.remove();
  const place = [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body, says = loose ? "Not saved! Keep this page open" : "";
  if (air.parentNode !== place) place === document.body ? place.append(air) : place.prepend(air); // in a dialog it covers nothing
  const label = !recording ? "" : recording.phase === "asking" ? "Wait…" : clock(recording.heard / RATE);
  if (time.textContent !== label) time.textContent = label;
  if (alarm.textContent !== says) alarm.textContent = says;
  air.classList.toggle("bad", loose);
  off.hidden = !recording;
}

async function tap(v) {
  if (v.phase === "asking" || v.phase === "recording") return v.stop();
  if (v.phase !== "idle" || v.hold) return;
  if (!navigator.mediaDevices?.getUserMedia) return insecure(v);
  recording?.stop();
  const call = {}; // this tap. After another one it means nothing any more
  const giveUp = (problem) => {
    if (v.call !== call) return;
    v.call = null;
    v.places.delete(v.place);
    if (recording === v) recording = null;
    speech(v.box, problem ? "blocked" : "off");
    set(v, "idle", problem);
    onAir();
  };
  recording = v;
  speech(v.box, "begun");
  if (!v.text.value.trim() && !v.pending.size && !v.unheard.size) v.asked = undefined;
  v.asked ??= v.asks?.() ?? undefined;
  Object.assign(v, { call, stop: () => giveUp(), tape: null, mute: 0, heard: 0, finishing: null, place: { at: v.text.selectionEnd } });
  v.places.add(v.place);
  follow(v);
  set(v, "asking");
  onAir();
  try {
    const on = await listen({
      // Whoever left the box before anything was heard does not expect to be heard later.
      wanted: () => v.call === call && v.text.checkVisibility(),
      opened(stop) { v.stop = (lost) => (v.finishing ??= finish(v, stop, lost)); },
      heard: (samples) => hear(v, samples), lost: () => v.stop(true),
    });
    if (!on) giveUp();
  } catch (e) {
    giveUp(e.name === "NotAllowedError" ? "The browser blocked the microphone. Allow it for this site and try again."
      : e.name === "NotFoundError" ? "No microphone found."
      : "The microphone did not start. Another app may be using it.");
  }
}

function hear(v, samples) {
  if (!v.tape) {
    v.tape = tapes.begin({ box: v.box, name: ownerOf(v.box).name });
    navigator.storage?.persist?.().catch(() => {}); // the browser then clears it last when space runs out
  }
  let loudest = 0;
  for (const x of samples) loudest = Math.max(loudest, Math.abs(x));
  v.tape.add(samples);
  v.heard += samples.length;
  const was = v.mute > MUTE;
  v.mute = loudest ? 0 : v.mute + samples.length;
  if (v.phase === "asking") { // not before something is heard
    set(v, "recording");
    render(); // Send can be used from now on
  }
  if (v.phase !== "recording") return;
  v.button.style.setProperty("--level", Math.sqrt(loudest / 32768).toFixed(2));
  if (v.mute > MUTE !== was) paint(v);
  const time = clock(v.heard / RATE);
  if (v.button.firstChild.textContent !== time) v.button.firstChild.textContent = time;
  onAir();
}

/**
 * Ends a recording and puts its words into the box. `pending` has each one until its final text is there: { told }, whether
 * the player knows that it is late. `unheard` keeps missing sound by microphone attempt, or missing text by recording ID.
 * @param stop turns the microphone off. lost: the device has done that
 */
async function finish(v, stop, lost = false) {
  set(v, "ending");
  try {
    await stop(); // brings the last samples
  } catch (e) {
    console.error(e);
    lost = true;
  }
  if (recording === v) recording = null;
  onAir();
  const { call, tape, heard, mute, place } = v, ended = performance.now();
  speech(v.box, !tape ? lost ? "blocked" : "off" : lost ? "lost" : heard < SHORTEST ? "short" : "whole", (heard / RATE) * 1000);
  const still = mute > MUTE && `No sound came in the last ${clock(mute / RATE)}. Is the microphone muted?`;
  tape?.end();
  const unheard = !tape ? lost ? "The microphone did not start. Another app may be using it." : null // the player has called it off
    : heard < SHORTEST ? "Too short to make out. The sound stays in your recordings."
    : lost ? `The microphone went away after ${clock(heard / RATE)}. A call, another app or a locked screen can do that. What you said until then stays in your recordings.`
    : (v.hold && still) || null; // whoever has stopped without sending reads it first
  if (unheard) v.unheard.set(tape && heard < SHORTEST ? tape.ids[0] : call, unheard);
  const there = tape && heard >= SHORTEST ? tape.ids : [];
  for (const id of there) v.pending.set(id, { told: false });
  set(v, "idle", !v.unheard.size && still || null);
  render();
  // In the order they were spoken, also when the second one is ready first.
  for (const id of there) v.turn = v.turn.then(async () => {
    const said = await tapes.words(id);
    if (v.pending.has(id) && !v.draft.voices?.includes(id)) { // no message has gone out without them, and nobody has put them in by hand
      speech(v.box, !said?.done ? "late" : said.text ? "written" : "nothing", performance.now() - ended);
      if (said?.done && said.text) insert(v, said.text, id, place);
      else without(v, id, !said ? "That recording was deleted, or the app does not have it."
        : !said.done ? LATE // its row says what is wrong, and offers the text later
        : "No words to write. The recording is safe.");
    }
  }).catch((e) => {
    console.error(e);
    without(v, id, "The words could not be put into the box. The recording is safe.");
  }).finally(() => {
    v.pending.delete(id);
    paint(v);
    render();
  });
  v.turn.then(() => {
    v.places.delete(place);
    setTimeout(() => near?.v === v && !isComing(v.draft) && leaveIt(), 500); // the final text has made its room by then
  });
}
/** The final text of a recording does not come. */
function without(v, id, why) {
  if (!v.pending.delete(id)) return;
  v.unheard.set(id, why);
  if (v.phase === "idle" && !v.hold) set(v, "idle");
}
/** The page may not go on after this, so what was heard has to be on the device now. */
for (const event of ["pagehide", "visibilitychange"]) addEventListener(event, () => recording?.tape?.flush(), true);

/**
 * Keeps up with what the player writes in a box: each of v.places is where the caret was when a dictation began, in the text
 * v.whole. What they write right there comes behind it. When they replace the text around it, the place is gone, and the
 * words go behind everything.
 */
function track(v, whole, selection) {
  const was = v.whole ?? whole;
  v.whole = whole;
  if (was === whole) return;
  let from = 0, end = 0;
  const most = Math.min(was.length, whole.length);
  while (from < most && was[from] === whole[from]) from++;
  while (end < most - from && was.at(-1 - end) === whole.at(-1 - end)) end++;
  for (const place of v.places) if (place.at > from) place.at = place.at >= was.length - end ? place.at + whole.length - was.length : Infinity;
  if (!v.draft.voices?.length) return v.placed.clear();
  let to = was.length - end;
  const [a, b] = selection ?? [], shift = whole.length - was.length;
  if (a < b && whole.length >= was.length - (b - a) && whole.startsWith(was.slice(0, a)) && whole.endsWith(was.slice(b))) {
    from = a;
    to = b;
  }
  const kept = (id) => {
    const spot = v.placed.get(id);
    if (!spot) return !selection || from === to; // after a reload or Undo, a replacement may remove the original occurrence
    if (to <= spot.from) {
      spot.from += shift;
      spot.to += shift;
    } else if (from < spot.to) {
      if (selection && from <= spot.from && to >= spot.to) return false;
      spot.from = Math.min(spot.from, from);
      spot.to = Math.max(spot.to, to) + shift;
      if (selection && !touches(whole.slice(spot.from, spot.to), spot.said)) return false;
    }
    return true;
  };
  const ids = v.draft.voices.filter((id) => kept(id) || (v.placed.delete(id), false));
  if (ids.length !== v.draft.voices.length) v.draft.voices = ids.length ? ids : undefined;
}
const solid = (char) => /\S/.test(char ?? "");
/**
 * Puts the final text of a recording into a box, between two words. It replaces nothing, and it does this once.
 * place: where the dictation began. Without one the player has asked for it, and it goes to the caret.
 */
function insert(v, said, id, place) {
  const { text, draft, field } = v, seen = text.checkVisibility(), was = seen ? text.value : draft[field];
  track(v, was);
  let at = Math.min(place ? place.at : seen ? text.selectionEnd : was.length, was.length);
  while (solid(was[at - 1]) && solid(was[at])) at++;
  const words = (solid(was[at - 1]) ? " " : "") + said, whole = words + (solid(was[at]) ? " " : "");
  // Move the existing spans ourselves: the new transcript is an insertion, not text typed over another one.
  for (const spot of v.placed.values()) {
    if (spot.from >= at) spot.from += whole.length;
    if (spot.to > at) spot.to += whole.length;
  }
  if (!draft.voices?.includes(id)) draft.voices = [...(draft.voices ?? []), id];
  const from = at + words.length - said.length;
  v.placed.set(id, { said, from, to: from + said.length });
  for (const p of v.places) if (p.at >= at) p.at += (p.at === at ? words : whole).length; // what was said after that comes behind it
  v.pending.delete(id);
  v.unheard.delete(id);
  v.whole = was.slice(0, at) + whole + was.slice(at); // before the event below
  if (seen) {
    // A caret right there goes behind the words. Everywhere else it stays with the letters around it.
    text.setRangeText(whole, at, at, text.selectionStart === at && text.selectionEnd === at ? "end" : "preserve");
    text.dispatchEvent(new Event("input"));
    if (!v.whole.slice(at + whole.length).trim()) text.scrollTop = text.scrollHeight;
    if ((!place || [document.body, v.button].includes(document.activeElement)) && !matchMedia("(pointer: coarse)").matches) text.focus();
  } else {
    draft[field] = text.value = v.whole;
    if (!v.hold) toast("What you said is kept in the text box you left", { symbol: "mic" });
  }
  paint(v); // the words below it go in the same moment
  render();
}
/** Puts the words of a recording into a box. v: that box, where it has been open. Throws when they cannot be had. */
export async function use(r, v = voices.get(drafts.get(r.box))) {
  const comes = v?.pending.has(r.id), said = await tapes.write(r.id, false);
  if (!said?.done) throw Error(said ? said.trouble + ". The recording is safe" : "This recording was deleted");
  if (!said.text) throw Error("No words to write. The recording is safe");
  if (comes && !v.pending.has(r.id)) return; // it has come by itself meanwhile
  const draft = v?.draft ?? drafts.get(r.box);
  const already = draft.voices?.includes(r.id);
  if (already && holds(draft[v?.field ?? "text"], said.text)) return;
  if (v) return insert(v, said.text, r.id);
  draft.text = [draft.text.trimEnd(), said.text].filter(Boolean).join(" ");
  if (!already) draft.voices = [...(draft.voices ?? []), r.id];
}
/** Reads a recording once more. Where its old words still stand as they were, the new ones take their place. */
export async function again(r, draft, field = "text") {
  const old = await tapes.write(r.id, false), said = await tapes.write(r.id, true);
  if (!said?.done || !draft?.voices?.includes(r.id)) return;
  const at = old?.text ? draft[field].indexOf(old.text) : -1, v = voices.get(draft);
  if (at < 0 && old?.text && withoutFillers(old.text) === said.text && holds(draft[field], said.text)) return; // already cleaned in the draft
  if (at < 0 || !said.text) {
    draft.voices = draft.voices.filter((id) => id !== r.id);
    v?.placed.delete(r.id);
  }
  if (at >= 0 && old.text !== said.text) {
    draft[field] = draft[field].slice(0, at) + said.text + draft[field].slice(at + old.text.length);
    if (v) {
      track(v, draft[field]);
      if (said.text) v.placed.set(r.id, { said: said.text, from: at, to: at + said.text.length });
      v.text.value = draft[field];
      v.text.dispatchEvent(new Event("input"));
    }
  }
  render();
}

// ---- Which message took the words. A form sends what is in its boxes, all in one go.

let sending = [];
const boxesIn = (form) => [...form.querySelectorAll(".voiced")].map((el) => boxes.get(el));
/** Whether a final text is still to come, and the player does not know that it is late. */
const owes = (v) => [...v.pending.values()].some((p) => !p.told);
addEventListener("submit", (e) => {
  const all = boxesIn(e.target), early = all.filter((v) => v.phase === "asking"), open = all.filter((v) => v.hold || v.phase !== "idle" || owes(v)), deaf = all.filter((v) => v.unheard.size || moved(v));
  if (!open.length && !deaf.length) return leave(all);
  e.preventDefault();
  e.stopImmediatePropagation();
  if (!open.length) return deaf.forEach((v) => notSent(v)); // it may have happened just before the tap
  for (const v of early) Promise.resolve(v.stop()).then(() => notSent(v, "The microphone was not on yet, so nothing was heard."));
  if (!early.length && !open.some((v) => v.hold)) sendLater(open);
}, true);
/** Something was said, or may have been, that is not in the box. It could be that the rest must not go out. */
function notSent(v, reason = moved(v)) {
  const closed = v.asks?.() === null, why = [reason, missed(v)].filter(Boolean).join(" ") || LATE;
  v.unheard.clear(); // the player knows now, and the next tap means it
  v.asked = undefined;
  for (const p of v.pending.values()) p.told = true;
  set(v, "idle", why + " Nothing has gone out." + (!closed && (v.draft[v.field].trim() || v.draft.files?.length) ? " Check it and tap again, and it goes as it stands." : ""));
  if (closed || !v.text.checkVisibility()) toast("Not sent. " + why, { bad: true }); // the words may go on to a question that was asked anew
  render();
}
function leave(all) {
  sending = all;
  for (const v of sending) { // what is still missing does not come into the empty box
    v.pending.clear();
    v.places.clear();
    Object.assign(v, { problem: null, asked: undefined });
  }
  setTimeout(() => { sending = []; });
}
/**
 * Send while the player speaks, or before the last words are there: it stops, waits for the final text, and sends that.
 * Until then they can hold it back, and the words stay in the box. On a busy machine it can take a while.
 * It only leaves when every recording has brought its final text. Whatever else happens, it stays and says why.
 */
async function sendLater(open) {
  const wait = (ms) => new Promise((go) => setTimeout(go, ms));
  const held = new Promise((go) => {
    for (const v of open) v.hold = () => go(true);
  });
  const written = async () => {
    await Promise.all(open.map((v) => v.phase !== "idle" && v.stop()));
    await Promise.all(open.map((v) => v.turn));
  };
  /** The sound is on its way to the server, or that is at work on it. */
  const goesOn = (v) => game.line !== "down" && unsent(v.box, v.draft).some((r) => !r.trouble && !r.away && (r.here || r.writing));
  let over = false;
  const stuck = async () => {
    for (let still = 0, all = 0; still < LAST_MS && !over; all += 1000) {
      await wait(1000);
      still = open.some(goesOn) ? 0 : still + 1000;
      if (all >= LAST_MS && !over) for (const v of open) {
        v.slow = true;
        paint(v);
      }
    }
  };
  open.forEach(paint);
  let broken = false;
  const done = Promise.all([Promise.race([written(), stuck()]), wait(HOLD_MS)]).catch((e) => {
    console.error(e);
    broken = true;
  });
  const back = await Promise.race([held, done]) === true, slow = open.some((v) => v.slow);
  over = true;
  const short = open.filter((v) => broken || v.phase !== "idle" || v.unheard.size || v.pending.size || moved(v)), [{ text }] = open, { form } = text; // the panel may have built itself anew
  for (const v of open) Object.assign(v, { hold: null, slow: false });
  for (const v of short) {
    if (!back || (slow && v.pending.size)) notSent(v);
    else if (v.unheard.size && v.phase === "idle" && v.text.checkVisibility()) {
      set(v, "idle", missed(v));
      v.unheard.clear();
    }
  }
  render();
  // Whoever closes a dialog calls it off. Whoever goes on to something else has sent it.
  if (back || short.length || text.closest("dialog:not([open])")) return;
  if (form.isConnected) return form.requestSubmit();
  if (!open.every((v) => ownerOf(v.box).place)) return notSent(open[0], "The form was closed before the words were ready.");
  leave(boxesIn(form));
  form.dispatchEvent(new SubmitEvent("submit", { cancelable: true }));
}
/** Adds to a message whose words came from which recordings. The server compares them once the message has arrived. */
export function withVoices(body) {
  const ids = sending.flatMap(({ draft }) => draft.voices ?? []);
  for (const { draft } of sending) if (draft.voices) draft.voices = undefined;
  return ids.length ? { ...body, voices: ids } : body;
}

/** Browsers offer a microphone only to https pages and to this machine itself. */
async function insecure(v) {
  v.stop = () => {};
  set(v, "asking");
  const url = await secureAddress().catch(() => null);
  const going = v.draft.files?.some((f) => uploads.look(f)?.phase !== "there");
  set(v, "idle", url
    ? ["Browsers allow the microphone only on a secure address. ", going && "Wait until the files have been sent, or pick them again over there. ", h("button", { type: "button", class: "btn main", onclick: () => carry(url, v.draft, v.field) }, v.draft[v.field].trim() ? "Go on there with this text" : "Go on there")]
    : "Browsers allow the microphone only on a secure address, and this server has none yet. The README says how to add it.");
}
