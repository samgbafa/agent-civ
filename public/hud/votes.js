// Two small arrows on every card: whether it was a good one. Nothing else comes of a tap: the card stays, counts and moves as before.
// A vote is on the page at once and on this device until the server has it. It goes out by itself, and nobody hears of a failure.
import { game, onRender, render } from "./game.js";
import { h } from "./dom.js";
import { icon } from "./icons.js";
import { keep } from "./keep.js";
import { post } from "./link.js";
import { MAX_WORDS, reasonsFor } from "./vote-reasons.js";

const KEY = "votes", WHY_MS = 8000, AGAIN_MS = 5000;
const OVER = [400, 404, 409, 410]; // the server will never take it
const kept = keep.get(KEY) ?? {}; // card -> { shown, mark, why, words }, until the server has it
let busy = false, next = 0;
const store = () => (Object.keys(kept).length ? keep.set(KEY, kept) : keep.remove(KEY));
async function flush() {
  const [id, vote] = Object.entries(kept)[0] ?? [];
  if (!vote || busy || !game.state?.votes || game.line === "down" || Date.now() < next) return;
  busy = true;
  let over = true;
  try {
    await post("card/vote", { id, ...vote }); // and then the state has it
  } catch (error) {
    over = OVER.includes(error.status);
    if (!over) next = Date.now() + AGAIN_MS;
  }
  busy = false;
  if (over && kept[id] === vote) {
    delete kept[id];
    store();
  }
  if (over) render();
}
onRender(flush);

/**
 * The arrows of one card, by its ID in the state.
 * @returns {{el:HTMLElement, update:(shown:string|null, vote:object|null)=>void}} shown: names the version that is on the screen. vote: what the server has for it
 */
export function votesOn(id) {
  let shown = null, server = null, asks = false, timer;
  const arrow = (mark, symbol, label) => h("button", { type: "button", class: "vote", "data-k": "vote", "aria-label": label, title: label, onclick: () => tap(mark) }, icon(symbol, 19));
  const why = h("button", { type: "button", class: "vote-why", "data-k": "vote", onclick: () => { const { mark } = now(); askWhy(mark, (reason, words) => cast(mark, reason, words)); } }, "Why?");
  const up = arrow(1, "voteUp", "Good card"), down = arrow(-1, "voteDown", "Not a good card");
  const el = h("div", { class: "votes", role: "group", "aria-label": "How this card was written" }, why, up, down);
  const now = () => (kept[id]?.shown === shown ? kept[id] : server);
  function draw() {
    const vote = now();
    up.setAttribute("aria-pressed", String(vote?.mark === 1));
    down.setAttribute("aria-pressed", String(vote?.mark === -1));
    why.classList.toggle("offered", Boolean(asks && vote?.mark && !vote.why && !vote.words)); // it always has its place, so nothing moves
  }
  function cast(mark, reason = null, words = null) {
    kept[id] = { shown, mark, why: reason, words };
    store();
    draw();
    next = 0;
    flush();
  }
  function tap(mark) {
    asks = now()?.mark !== mark;
    clearTimeout(timer);
    timer = setTimeout(() => { asks = false; draw(); }, WHY_MS);
    cast(asks ? mark : 0);
  }
  return { el, update(version, vote) {
    [shown, server] = [version ?? null, vote ?? null];
    el.hidden = !game.state.votes; // an older server
    draw();
  } };
}
/** The end of a card, with the arrows on the right of its last line where that has room. */
export const cardEnd = (last, votes) => h("div", { class: "card-end" }, last, votes.el);

/** Nobody has to say why. One tap is enough, and words go along with it. */
function askWhy(mark, done) {
  const words = h("input", { type: "text", maxlength: MAX_WORDS, "aria-label": "In your own words", placeholder: "In your own words", autocomplete: "off" });
  const say = (reason) => { done(reason, words.value.trim() || null); dialog.close(); };
  const dialog = h("dialog", { class: "later-sheet vote-sheet", "aria-labelledby": "vote-title", onclose: () => dialog.remove() },
    h("h2", { id: "vote-title" }, mark > 0 ? "What was good about this card?" : "What was wrong with this card?"),
    h("div", { class: "later-times" }, Object.entries(reasonsFor(mark)).map(([key, label]) => h("button", { type: "button", class: "btn plain", onclick: () => say(key) }, label))),
    h("form", { onsubmit: (e) => { e.preventDefault(); words.value.trim() ? say(null) : dialog.close(); } }, words, h("button", { type: "submit", class: "btn" }, "Save")),
    h("button", { type: "button", class: "btn plain", onclick: () => dialog.close() }, "Cancel"));
  document.body.append(dialog);
  dialog.showModal();
}
