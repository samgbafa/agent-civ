// The player's chancellor in the view with the governors: one person above all towns, the first among the pins. His conversation, his cards
// and the change of office are those of a governor. Here is what is his alone.
import { CAPITAL_COLOR } from "/capital.js";
import { attentionFor, chancellorOf, game, mayAskAgain, noAnswer, townOf } from "./game.js";
import { h, live, markdown } from "./dom.js";
import { crest, icon } from "./icons.js";
import { medallion, moodOf } from "./faces.js";
import { cmd, fault, isBusy, run } from "./ui.js";
import { chancellorPapers, post } from "./link.js";
import { away, dismiss, select } from "./orders.js";
import { fold } from "./town.js";
import { goTo } from "./decision.js";
import { talkAt } from "./route.js";
import { directionList } from "./directions.js";
import { telegramFold } from "./telegram.js";

export const OFFICE = "chancellor"; // also his ID wherever a town or an advisor has one

/** His picture: a governor's medallion in the colour of his city, with a second ring. */
export function chiefArt({ governor }, size, face = governor.face) {
  const el = medallion(face, CAPITAL_COLOR, size, moodOf(governor));
  el.classList.add("chief");
  return el;
}
/** What he is, below his name: with the shield and the name of his city, like a governor. */
export function chiefOffice() {
  const city = townOf(OFFICE);
  return h("span", { class: "office" }, city ? crest(city, 16) : icon("crown", 15), h("span", null, city ? "Chancellor · " + city.name : "Chancellor"));
}
/** Leads to his city on the map. */
export const findCapital = () => away.map(() => select({ type: "town", id: OFFICE }, { fly: true }));

const START = "chancellor-start";
const plea = (title, text, ...actions) => h("div", { class: "plea" }, h("strong", null, title), h("p", null, text), h("div", { class: "actions" }, actions));
export const chiefSign = (c) => [c.governor.name, c.governor.status, c.failure, Boolean(c.handover), game.rev];
/** What is wrong when he is not there, with a way on. */
export function chiefTroubles({ governor: { id, name, status }, failure, handover }) {
  if (status !== "gone" || handover) return [];
  const calls = attentionFor((a) => a.chancellor && a.type === "error" && (a.at === failure?.at || (id && a.id.startsWith(`error:${id}:`))));
  const start = (label) => cmd(START, label, () => run(START, () => post("chancellor/start")), { cls: "main" });
  const seen = calls.length > 0 && cmd("ack:" + calls[0].id, "Understood", () => calls.forEach(dismiss), { cls: "plain" });
  return [id ? plea(`${name} is not there`, "The agent was archived in Paseo. A new one takes over with the profile, the laws and the end of this conversation.", start(`Bring ${name} back`), seen)
    : plea(`${name} could not start`, failure?.detail ?? "Paseo did not start the agent.", start("Try again"), seen), fault(START)];
}
/** Stands where the conversation will be, as long as he has no agent. */
export function chiefAntechamber() {
  const body = h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Conversation" }), wrong = h("section", { class: "chat-trouble" }), words = h("div");
  body.append(words, wrong);
  return {
    body, jump: "", callout: "", follow() {}, stop() {},
    update() {
      const c = chancellorOf(OFFICE);
      live(words, [c.governor.name, c.governor.status], () => c.governor.status !== "gone" && h("p", { class: "muted" }, `${c.governor.name} is taking office, looks at the whole realm first, and then says here how it stands.`));
      live(wrong, chiefSign(c), () => chiefTroubles(c));
      wrong.hidden = !wrong.childElementCount;
    },
  };
}

/** Where all that he directed stands. */
export const DIRECTIONS = { ...talkAt(OFFICE), page: "directions" };

/** Who he is, on his page. It is too long for the state. */
export function profileFold() {
  const who = fold("Profile");
  let papers = null, asked = null; // asked: for which profile it was read
  async function read(sign) {
    asked = sign;
    try {
      papers = await chancellorPapers();
    } catch (error) {
      papers = { trouble: error.message, lost: noAnswer(error) };
    }
    update();
  }
  function update() {
    const c = chancellorOf(OFFICE);
    if (!c) return;
    const { name } = c.governor, sign = JSON.stringify([c.governor.id, c.profileOf]);
    if (who.el.open && (asked !== sign || mayAskAgain(papers?.lost))) read(sign);
    who.note("Who this is");
    live(who.inside, [papers, name], () => [
      !papers ? h("div", { class: "ghost" }) : papers.trouble ? [h("p", { class: "problem", role: "alert" }, papers.trouble), cmd("again", "Try again", () => read(sign))]
        : h("div", { class: "prose" }, markdown(papers.profile?.replace(/^\s*---\r?\n[^]*?\r?\n---[ \t]*(?:\r?\n|$)/, "").trim() || "There is no profile on the disk any more.")),
      h("p", { class: "muted" }, `To change it, tell ${name} what should be different.`)]);
  }
  who.el.addEventListener("toggle", update);
  return { el: h("div", { class: "folds" }, who.el), update };
}
/** What only his city has: what he directed, and the end of the office where other towns can be abandoned. */
export function officeParts() {
  const given = fold("Directions"), last = fold("End the office"), directions = directionList(3);
  const telegram = telegramFold(fold("Telegram"), (id) => away.decide(id));
  given.inside.append(directions.box);
  let asking = false;
  function update() {
    const c = chancellorOf(OFFICE);
    if (!c) return;
    const { name } = c.governor, key = "chancellor-end", busy = isBusy(key);
    given.note(c.directed?.count ? String(c.directed.count) : "None yet");
    if (given.el.open) directions.update();
    telegram.update();
    live(last.inside, [name, asking, busy, game.rev, Boolean(c.handover)], () => c.handover ? h("p", { class: "muted" }, "The chancellor is changing.")
      : !asking ? h("div", { class: "actions" }, cmd("end", "End the office", () => { asking = true; update(); last.inside.querySelector('[data-k="stay"]')?.focus(); }, { cls: "danger" }))
      : h("div", { class: "sure", role: "group", "aria-label": "End the office?" }, h("p", null, `Without a chancellor? The agent is archived, and this conversation with it. Cards of ${name} close. Directions that have not left are taken back, and you are told which. Your towns go on as before.`), fault(key),
        h("div", { class: "actions" }, cmd("stay", `Keep ${name}`, () => { asking = false; update(); }, { cls: "plain" }),
          cmd(key, "End the office", () => run(key, () => post("chancellor/end")), { cls: "danger" }))));
  }
  given.el.addEventListener("toggle", update);
  return { given, last, telegram, update };
}
