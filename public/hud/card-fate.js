// What became of an answer, on its card: one line, and what the player can do about it. Both follow life.js.
import { game, townOf } from "./game.js";
import { ALONE_MS } from "./outbox.js";
import { h, live } from "./dom.js";
import { icon } from "./icons.js";
import { needs } from "./attach.js";
import { cmd, fault } from "./ui.js";
import { isAway, outbox, uploads } from "./link.js";
import { inboxAt } from "./route.js";
import { goTo } from "./decision.js";
import {
  REST_MS,
  decisionOf,
  forget,
  insist,
  isVoid,
  mineOf,
  saidOn,
  sendAgain,
  takeBack,
} from "./decisions.js";
import { choiceOf } from "./life.js";
import { DEPARTED } from "./standing.js";
import { stamp, when } from "./said.js";
import { bringNow } from "./later.js";

/** Why an answer that is still on this device has not left. */
function holdsUp(d, name) {
  const m = mineOf(d);
  if (m.receipt) return "Saved by the map. Waiting for the inbox to catch up.";
  if (m.files && uploads.stuck(m.files).length) return "Not sent yet. " + needs(m.files);
  if (game.line === "chart") return "Reload the map to send this answer. Your choice is saved here.";
  if (isAway()) return "No connection. This goes out by itself when there is one." + (d.kind === "permission" && choiceOf(m)?.id === "allow" ? ` After ${ALONE_MS / 3_600_000 > 1 ? ALONE_MS / 3_600_000 + " hours" : "an hour"} you are asked again.` : "");
  if (game.line === "down") return "The app is restarting. This goes out in a moment.";
  if (m.files && !uploads.placed(m.files)) return "Goes out as soon as its files are there";
  const first = outbox.behind(m);
  if (first) return `Waits for your earlier message with ${first.files.map((f) => f.name).join(", ")}`;
  return m.trouble ? `Waiting. ${m.trouble}` : "On its way to " + name;
}
/** Why nobody waits for it any more, as a part of a sentence. */
const ending = (d, name) => (d.reason === "The agent does not need it any more" ? `${name} does not need it any more` : d.reason);
/** The same as when, inside a sentence. */
export const then = (at) => when(at).replace("Yesterday", "yesterday");
/** What became of an answer: { symbol, text, bad? } */
function fateOf(d, st, name) {
  const aside = mineOf(d)?.path === "decision/dismiss", said = saidOn(d);
  switch (st.phase) {
    case "later": return { symbol: "hourglass", text: "Back at " + stamp(st.until) };
    case "resting": return { symbol: "check", text: aside ? "Put aside" : d.kind === "permission" ? `${said.option.id === "allow" ? "Allowed" : "Denied"} in a moment` : `Goes to ${name} in a moment` };
    case "leaving": case "held": return { symbol: "hourglass", text: holdsUp(d, name) };
    case "returning": return { symbol: "hourglass", text: "Taking it back" };
    case "confirm": return { symbol: "hourglass", text: st.can.includes("send") ? "This answer waited more than an hour. Send it now?" : "This answer waited and the decision has changed." };
    case "waiting": return { symbol: "hourglass", text: townOf(d.townId)?.handover ? "Waits while the governor changes" : d.answer.delivery === "checking" ? "Checking whether it arrived" : game.line === "away" ? "Waits until Paseo is back" : st.reason ? `Waiting. ${st.reason}.` : "On its way to " + name };
    case "refused": return { symbol: "flame", bad: true, text: st.by === "mine" && d.state === "answered" ? `Not sent. You had answered already, ${d.answer.via === "feed" ? "at TinyCloud One" : "on another page"}.` : `Not ${st.by === "mine" ? "sent" : "delivered"}. ${ending(d, name) ?? st.reason ?? "Nobody knows why"}.` };
    case "unsure": return { symbol: "flame", bad: true, text: isVoid(d) ? `Nobody can say whether it reached ${d.former === name ? "the governor before the change" : d.former}, who may have acted on it. ${d.former === name ? "The new agent" : name} does not get it.` : "Nobody can say whether it arrived. Look at the conversation first." };
    case "old": return { symbol: "flame", bad: true, text: d.reason || isVoid(d) ? `Not sent. ${ending(d, name) ?? DEPARTED}.` : `${st.reason ?? "It has waited"}. Does it still hold?` };
    case "late": return { symbol: "minus", text: aside ? ending(d, name) : `Your answer${said?.option ? ` “${said.option.label}”` : ""} came after it was settled` };
    case "settled": return { symbol: "check", text: { feed: "Answered at TinyCloud One", conversation: "Settled in the conversation" }[d.answer.via]
      ?? (d.kind === "permission" ? (d.answer.option === "allow" ? "Allowed" : "Denied") : `${name} has ${d.answer.changed ? "your new answer" : "your answer"}`), time: d.answer.at };
    case "closed": return { symbol: "minus", text: ending(d, name), time: d.closedAt };
  }
}

/**
 * @param whole whether the card has a page of its own
 * @param stay does something that takes away the button it was done with
 * @param change opens the card for another answer
 * @returns {{el:HTMLElement, update:(now:{d:object, st:object, name:string, said:object|null, review:boolean, can:boolean})=>void}}
 * st: its life. said: what the player said. review: whether a command has to be seen whole first. can: whether the card can be answered now
 */
export function cardFate(id, { whole, stay, change }) {
  const key = "decision:" + id, el = h("div", { class: "fate-of", role: "status" });
  let d, st, name, said, review; // as of the last update, which is what the buttons act on
  return {
    el,
    update(now) {
      ({ d, st, name, said, review } = now);
      const { phase } = st, m = mineOf(d), fate = now.can ? null : fateOf(d, st, name), files = m?.files;
      const picked = choiceOf(m)?.label, unsafe = m && !outbox.safe(m.id);
      live(el, [fate, st, now.can, game.rev, d.replacedBy && !!decisionOf(d.replacedBy), files && uploads.signature(files), m?.until, picked, unsafe], () => {
        if (!fate) return null;
        const act = (label, go, cls = "plain") => cmd(key, label, () => stay(go), { cls });
        const next = d.replacedBy && decisionOf(d.replacedBy) && goTo(inboxAt(d.replacedBy), { class: "btn plain", "data-k": "next", onclick: () => ["refused", "late"].includes(phase) && takeBack(d) }, "See the new one");
        // What life.js says that can be done, as buttons.
        const back = () => takeBack(d), again = { confirm: "Send", old: d.kind === "permission" ? "Allow now" : "Send now" }[phase] ?? "Send again";
        const buttons = {
          undo: () => (whole || mineOf(d)?.path === "decision/dismiss") && act("Undo", back), // in the feed the card is about to go, so that of an answer is in the bar below: see turn.js
          takeBack: () => act("Take back", back), putBack: () => act("Not now", back),
          bringNow: () => game.state.timedLater && act("Bring back now", () => bringNow(d.id)),
          // A command that is too long to stand here has to be seen again before it is allowed.
          send: () => !(review && phase === "old") && act(again, () => sendAgain(d), ""),
          anew: () => act("Answer anew", back, st.can.includes("send") ? "plain" : ""),
          insist: () => phase === "late" ? act("Send it as a change", () => insist(d)) : act(picked && picked.length < 20 ? `Change it to “${picked}”` : "Send mine as a change", () => insist(d), ""),
          change: () => act("Change", change),
          leave: () => act("Leave it", () => forget(d)), understood: () => act("Understood", () => (next ? takeBack : forget)(d)), next: () => next,
        };
        const actions = st.can.map((what) => buttons[what]()).filter(Boolean);
        return [
          h("div", { class: "choice fate" + (fate.bad ? " bad" : ""), "data-phase": phase }, icon(fate.symbol, 20),
            h("span", null, picked && (phase !== "resting" || !d.options.some((o) => o.id === said?.option?.id && o.label === picked))
              && h("strong", { class: "picked" }, picked), fate.text, whole && fate.time && ", " + then(fate.time)),
            !fate.bad && actions.length < 2 && actions),
          unsafe && h("p", { class: "problem", role: "alert" }, "This browser cannot save your choice. Keep this page open until the map receives it."),
          (fate.bad || actions.length > 1) && h("div", { class: "actions" }, actions), fault(key),
          phase === "resting" && h("i", { class: "rest", vars: { left: m.until - Date.now() + "ms", from: (m.until - Date.now()) / REST_MS } }),
        ];
      });
    },
  };
}
