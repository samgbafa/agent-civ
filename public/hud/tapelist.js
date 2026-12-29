// Recordings to look at: below the box they were made for, and all of them in one panel.
import { game, onRender, render } from "./game.js";
import { h, live } from "./dom.js";
import { icon } from "./icons.js";
import { cmd, fault, head, run } from "./ui.js";
import { drafts } from "./drafts.js";
import { select } from "./orders.js";
import { lifeOfTape, ownerOf, tapes } from "./tapes.js";
import { again, use } from "./voice.js";
import { clock, wavHeader } from "/wav.js";
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? "Today" : day.format(at)) + ", " + time.format(at);
const percent = (share) => Math.floor(share * 100) + "%";
function repaint() {
  game.rev++;
  render();
}

// ---- Listening

let playing = null; // { id, el? }; also while its sound is on the way
function silence() {
  const el = playing?.el;
  playing = null;
  if (!el) return;
  el.pause();
  URL.revokeObjectURL(el.src);
}
onRender(() => {
  if (playing && !tapes.has(playing.id)) silence();
});
async function play(r) {
  const same = playing?.id === r.id;
  silence();
  if (same) return;
  const play = playing = { id: r.id };
  try {
    const parts = await tapes.sound(r.id);
    if (playing !== play || !tapes.has(r.id)) return;
    const size = parts.reduce((n, p) => n + (p.size ?? p.byteLength), 0);
    const el = play.el = h("audio", { controls: true, src: URL.createObjectURL(new Blob([wavHeader(size), ...parts], { type: "audio/wav" })) });
    el.play().catch(() => {}); // a phone may want another tap for that
  } catch (error) {
    if (playing !== play) return;
    silence();
    if (tapes.has(r.id)) throw error;
  }
}

// ---- One of them

const deleting = new Set(); // those that the player is asked about
/** What there is to know about it. asks: something is wrong. */
function fate(r, { phase, by }) {
  const safe = r.device ? "The recording is safe on this device" : r.safe ? "The recording is safe on the server" : "Only this page has the recording, so keep it open";
  if (r.live) return { says: "Recording now" };
  if (r.elsewhere) return { says: "Uploading from another page or device" };
  if (r.here && r.trouble) return { says: `${r.trouble}. ${safe}. It goes on by itself once that is settled`, asks: true };
  if (r.here && (r.away || game.line === "down")) return { says: `${safe}. Upload resumes when you reconnect`, asks: !r.safe };
  if (r.here) return { says: r.share < 1 ? `Uploading, ${percent(r.share)}` : "Checking the upload" };
  if (by === "letter") return phase === "leaving" ? { says: "Goes out with your message" } : { says: "Its message has not arrived and waits for you", asks: true };
  if (r.trouble) return { says: `${r.trouble}. The recording is safe`, asks: true };
  if (r.writing) return { says: "Turning it into text" + (r.progress ? ", " + percent(r.progress) : "") };
  if (phase === "settled" && r.sent !== null) return { says: "Sent. Kept for up to seven days" };
  const said = phase === "settled" ? `Used in your message to ${r.partly}`
    : !r.done ? "Waiting to turn speech into text" : phase === "closed" ? "No words to write" : phase === "boxed" ? "Text is in your draft" : "Text ready. Not sent";
  return { says: said + (r.cut ? ". Its page went away before you stopped it, so the end may be missing"
    : r.whole ? "" : ". The end of it may still be on the device that recorded it. It comes when you open the map there") };
}

/**
 * @param draft the box it stands under, or undefined in the list of all
 * @param put puts its words into its box, where there is one
 */
function row(r, { draft, field, put }) {
  const key = "tape:" + r.id, life = lifeOfTape(r, draft), { can } = life, target = draft ?? (life.by === "letter" || !ownerOf(r.box).place ? null : drafts.get(r.box));
  const { says, asks } = fate(r, life), length = clock(r.seconds), whose = !draft && (ownerOf(r.box).name || r.name);
  const act = (name, label, go, more) => cmd(key + name, label, () => run(key, go), more);
  const busy = r.live || r.elsewhere, there = !busy && !r.here, mine = playing?.id === r.id;
  return h("li", { class: "tape" + (asks ? " asks" : "") },
    h("div", { class: "row" },
      !busy && act("play", null, () => play(r), { symbol: mine ? "stop" : "play", cls: "square plain", title: mine ? "Stop playing" : "Play the recording" }),
      h("div", { class: "grow" }, h("strong", null, whose ? "For " + whose : `Recording, ${length}`),
        h("small", null, (whose ? length + ", " : "") + when(r.at)), h("small", { class: "says" }, says + ".")),
      !busy && !deleting.has(r.id) && cmd(key + "delete", null, () => { deleting.add(r.id); repaint(); }, { symbol: "close", cls: "square plain", title: "Delete the recording" })),
    mine && playing.el,
    r.text && !(draft && life.phase === "boxed") && h("p", { class: "quote", tabindex: 0 }, r.text),
    deleting.has(r.id) ? h("div", { class: "actions" }, h("span", { class: "grow" }, "Delete it for good?"),
      cmd(key + "keep", "Keep", () => { deleting.delete(r.id); repaint(); }),
      cmd(key + "sure", "Delete", () => {
        deleting.delete(r.id);
        if (mine) silence();
        if (target?.voices) target.voices = target.voices.filter((id) => id !== r.id);
        tapes.drop(r.id);
      }, { cls: "danger" }))
      : there && h("div", { class: "actions" },
        r.trouble && act("retry", "Try again", () => tapes.write(r.id, false), { cls: "main" }),
        can.includes("use") && put && act("use", "Use this text", () => put(r), { cls: "main" }),
        r.done && life.by !== "letter" && act("again", "Turn into text again", () => again(r, target, field), { cls: "plain" })),
    fault(key));
}
/** What rows are drawn from, to know when to draw them again. */
const signature = (list, draft) => list.length > 0 && [list, game.rev, game.line, new Date().toDateString(), list.map((r) => lifeOfTape(r, draft))];

/** Draws recordings into an element, below their box. */
export const tapeList = (el, list, { draft, field, use: put }) =>
  live(el, signature(list, draft), () => list.length > 0 && h("ul", { class: "tapes", "aria-label": "Recordings that were not sent" }, list.map((r) => row(r, { draft, field, put }))));

// ---- All of them

/** Puts the words of a recording where they were meant to go, and goes there. */
async function bring(r) {
  await use(r);
  const { place } = ownerOf(r.box);
  select(place, { fly: true });
}
const GOES = "Unsent recordings stay until you delete them. Sent recordings may be kept for up to seven days.";
export function tapesPanel(panel, closer) {
  const book = tapeBook();
  panel.append(head({ art: icon("mic", 34), title: "Recordings", sub: GOES, tools: closer() }), book.body);
  return { alive: () => true, update: book.update };
}
/** The list itself: { body, update }. */
export function tapeBook(...above) {
  const list = h("div", { class: "book" }), body = h("div", { class: "body" }, above, list);
  const rows = (list) => h("ul", { class: "tapes" }, list.map((r) => row(r, { put: ownerOf(r.box).place && bring })));
  return {
    body,
    update() {
      const all = tapes.all().reverse();
      live(list, signature(all), () => all.length ? rows(all)
        : h("p", { class: "muted" }, "No recordings yet."));
    },
  };
}
/** The same among the governors, where the bar above it has no room for what it says. */
export const tapePage = () => tapeBook(h("p", { class: "muted" }, GOES));
