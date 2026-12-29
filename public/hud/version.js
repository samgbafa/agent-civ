// Which version of the app this page runs, and whether the server has another one by now.
import VERSION from "/version.js";
import { game } from "./game.js";
import { h, live } from "./dom.js";
import { keep, tab } from "./keep.js";
import { isAway, outbox } from "./link.js";
import { stamp } from "./said.js";
import { isBusySpeaking } from "./voice.js";

/** One quiet line for the foot of a list. A tap shows the commit. */
export function versionLine() {
  if (!VERSION) return h("p", { class: "version" });
  const { commit, at, what } = VERSION, text = h("span"), el = h("button", { type: "button", class: "version", title: `${what} (${commit})`, onclick: () => paint(!whole) }, text);
  let whole = false;
  function paint(next) {
    whole = next;
    text.textContent = `Version ${stamp(at)} · ${whole ? commit : what}`;
  }
  paint(false);
  return el;
}

/** Whether a reload would cost the player something now: a recording, words on their way into a box, the time to undo an answer, or what this browser could not save. */
const wouldLose = () => isBusySpeaking() || !keep.whole() || !tab.whole() || outbox.all().some((m) => m.until > Date.now());
const newer = () => {
  const there = game.state?.version;
  return there && there.commit !== VERSION?.commit && !isAway() && !wouldLose() ? there : null; // without a connection there is no other one to load
};
/** The line that offers a newer version. Nothing but a tap on it reloads the page. */
export const newsLine = () => h("button", { type: "button", class: "renew", hidden: true, onclick: (e) => (newer() ? location.reload() : paintNews(e.currentTarget)) });
export function paintNews(el, away = false) {
  const there = away ? null : newer();
  el.hidden = !there;
  if (there) live(el, there, () => [h("span", null, "New version: " + there.what), h("b", null, "Reload")]);
}
