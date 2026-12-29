// The player's messages on their way to agents: what became of each, where it was written and in a list of all.
import {
  addressee,
  agentOf,
  deskOf,
  game,
  onRender,
  render,
  townOf,
  unitOf,
} from "./game.js";
import {
  ago,
  h,
  linked,
  live,
  markdown,
} from "./dom.js";
import { icon } from "./icons.js";
import {
  cmd,
  fault,
  head,
  run,
  toast,
} from "./ui.js";
import { isAway, outbox, post, tooLate, uploads } from "./link.js";
import { apart } from "/files.js";
import { fileList, needs, warning } from "./attach.js";
import { isAnswer, isComment, isStored } from "./outbox.js";
import {
  isShownAsDecision,
  lifeOf,
  lifeOfLetter,
  mineOf,
  nameOf,
  outgoing,
  saidOn,
  waiting,
} from "./decisions.js";
import { address, historyAt } from "./route.js";
import { asksPlayer, isStuck } from "./life.js";
import { drafts } from "./drafts.js";
import { wasShown } from "./reading.js";
import { away, dismiss, select } from "./orders.js";
import { noteOf } from "./advice.js";
import { withVoices } from "./voice.js";
import { voicesIn } from "./tapes.js";
import { oneLine } from "./said.js";

const WRITTEN = { order: "order", send: "message", "unit/research": "question", "decision/comment": "comment" };
const written = ({ body }) => body.comment?.text ?? body.prompt ?? body.question ?? body.text;
const requestComment = (m) => m.body?.comment?.kind === "approval" || isComment(m) && m.body.request;
const whatOf = (m) => m.body?.comment ? "comment" : WRITTEN[m.path];
/** What a message says: { words, files }. Files that are not all there yet are not in its text. */
const contents = (m) => m.body?.fromTelegram ? { words: written(m), files: [] } : m.files ? { words: written(m), files: m.files } : apart(written(m));
const texts = new Map(); // message ID -> its contents, for the moment after the server has forgotten them

/** Sends a message to an agent. It is kept on this device until the server has it, and its files. */
export function send(path, body, files) {
  const town = townOf(body.townId), unit = unitOf(body.id), someone = agentOf(body.agentId);
  const agent = town ? town.governor : unit ? unit.agent?.status !== "gone" && unit.agent : someone.agent;
  // It answers the report only when the player has seen that. Otherwise the map keeps calling for it.
  const seen = body.approves || agent?.unread === 0 || wasShown(agent?.id, agent?.reportKey);
  outbox.write(path, withVoices(body), {
    to: agent?.id ?? unit.id, answers: (seen && agent?.reportKey) || null, town: town?.id ?? someone?.town?.id ?? null,
    name: town ? town.governor.name : unit || someone.unit ? "your scout" : someone.advisor?.name ?? (someone.governs || someone.chancellor ? agent.name : agent.title),
  }, files);
}

/** All that has not arrived, and what just has, also the answers to decisions. */
export function letters() {
  const there = game.state.messages, known = new Set(there.map((m) => m.id));
  return [...there, ...outbox.all().filter((m) => !known.has(m.id)).map((m) => ({ ...m, name: addressee(m), here: true }))];
}
/** The same without those answers, which stand with their decisions. With `to`, only those for one agent or unit. */
export function messages(...to) {
  const all = letters().filter((m) => !isShownAsDecision(m));
  for (const m of all) if (m.body) texts.set(m.id, contents(m));
  return all.filter((m) => !to.length || to.includes(m.to)).sort((a, b) => a.at - b.at);
}
const parked = (m) => m.files && m.state === "waiting";
/** The earlier message whose files hold this one up. */
const ahead = (m) => m.here && !m.dropping && !(parked(m) && !uploads.placed(m.files)) && outbox.behind(m);
const asks = (m) => asksPlayer(lifeOfLetter(m));
const open = () => messages().filter((m) => m.state !== "delivered");
/** How many have not arrived, and how many of them need the player. */
export function undelivered() {
  const list = open();
  return { count: list.length, asks: list.filter(asks).length };
}

/** Whether a message to one of them needs the player. */
export const troubled = (...to) => messages(...to).some(asks);

/** Where a message was written, or null when that is gone. */
function placeOf(m) {
  if (requestComment(m)) return null;
  const { path, body, to } = m;
  if (path === "order") return townOf(body?.townId) ? { type: "town", id: body.townId } : null;
  if (path === "send") return deskOf(to);
  return unitOf(body?.id) ? { type: "unit", id: body.id } : null;
}
/** Opens a message that needs the player. */
export function openMessage(id) {
  const about = game.state.decisions?.find((d) => d.answer?.messageId === id || d.talk?.some((t) => t.id === id));
  if (about) return away.decide(about.id);
  const m = messages().find((m) => m.id === id);
  select((m && placeOf(m)) || { type: "messages" }, { fly: true });
}

/** Takes a message back. True when it is certain that it will not arrive. */
async function takeBack(m) {
  if (m.here) outbox.drop(m.id);
  else {
    const answer = await run("message:" + m.id, () => post("message/drop", { id: m.id }));
    if (answer && answer.state !== "dropped") tooLate(m);
    if (answer?.state !== "dropped") return false;
  }
  return true;
}
/** The player does not want this message any more, nor its files. */
async function discard(m) {
  const { files } = contents(m);
  if (await takeBack(m)) uploads.remove(files);
}
const sendAgain = (m) => m.here ? outbox.again(m.id) : run("message:" + m.id, () => post("message/again", { id: m.id }));

/** The box to edit a message in: where it was written, or else a town that can still be asked. */
function deskFor(m) {
  if (requestComment(m)) return null; // only the request's own box checks for secrets
  const place = placeOf(m);
  if (place) return { place, draft: { town: "order:", agent: "say:", advisor: "say:", chancellor: "say:", unit: "ask:" }[place.type] + place.id };
  const town = townOf(m.town) ?? game.state.towns[0];
  return town && { place: { type: "town", id: town.id }, draft: "order:" + town.id, town };
}
async function edit(m) {
  const desk = deskFor(m), { files } = contents(m);
  // If the line breaks now, the words come into the box later, and the player stays where they are.
  if (!(await (m.here ? outbox.drop(m.id, desk.draft) : outbox.reclaim({ ...m, body: { ...m.body, voices: voicesIn(m) } }, desk.draft)))) return;
  const draft = drafts.get(desk.draft), { model } = m.body;
  if (!m.files) uploads.recheck(files); // a message can come back because one of them is gone
  uploads.pump();
  if (model) draft.model = model;
  select(desk.place);
  const text = await boxOf(desk.draft);
  if (!text) return;
  text.value = draft.text; // one that was open already does not know it yet
  text.dispatchEvent(new Event("input"));
  text.focus();
}
/** The box of a draft, once the place where it stands has built itself. The browser takes its time to go back to one. */
async function boxOf(name) {
  for (let tries = 0; tries < 40; tries++) {
    await new Promise((done) => setTimeout(done, 25));
    const text = document.querySelector(`[data-draft="${CSS.escape(name)}"]`);
    if (text) return text;
  }
}

/** What a message with files is waiting for, or null when they are all there. */
function filesFate({ files }) {
  const need = needs(files);
  if (need) return ["flame", "Not sent yet. " + need];
  if (uploads.placed(files)) return null;
  return ["hourglass", game.line === "down" ? "File uploads resume when you reconnect." : "Sends when the files finish uploading."];
}

function fateOf(m) {
  if (m.dropping) return ["hourglass", "Canceling…"];
  const files = parked(m) && filesFate(m);
  if (files) return files;
  const first = ahead(m);
  if (first) return ["hourglass", `Waits for your earlier ${WRITTEN[first.path]} with ${first.files.map((f) => f.name).join(", ")}, so that they arrive in order.`];
  if (m.state === "waiting" && game.line === "down") return ["hourglass", game.restarts ? "Sends in a moment." : "Sends when you reconnect."];
  if (m.state === "waiting" && game.line === "away") return ["hourglass", "Sends when Paseo reconnects."];
  if (m.state === "waiting" && (m.trouble || m.reason)) return ["hourglass", "Waiting. " + (m.trouble || m.reason) + "."];
  return {
    waiting: ["hourglass", "On its way"],
    sending: ["hourglass", "On its way"],
    checking: ["hourglass", "Checking whether it arrived"],
    delivered: ["check", !m.id || texts.has(m.id) ? "Delivered" : `Your ${WRITTEN[m.path]} was delivered ${ago(m.at)}`],
    refused: ["flame", "Not delivered. " + m.reason + "."],
    unsure: ["flame", "May not have arrived. Check the conversation before sending again."],
    old: ["flame", `Written ${ago(m.at)}. ${m.reason}. Send it now?`],
  }[m.state];
}
export const delivered = () => fateLine({ state: "delivered" });
const fateLine = (m) => {
  const [symbol, text] = fateOf(m);
  return h("p", { class: "fate" + (asks(m) ? " asks" : m.state === "delivered" ? " done" : "") }, icon(symbol, 15), text);
};

/** What cards are drawn from, to know when to draw them again. */
export const signature = (list) => [list, game.line, game.rev, list.some((m) => m.state === "old") && Math.floor(Date.now() / 60000),
  list.some((m) => m.files) && list.map((m) => m.files && uploads.signature(m.files)), list.map((m) => [ahead(m)?.id, asks(m) && deskFor(m)?.town?.name])];
/** One message with what became of it and what can be done about it. */
export function card(m, named = false) {
  const note = noteOf(m), said = note ? { words: note.text, files: [] } : texts.get(m.id), key = "message:" + m.id, what = note ? "letter" : whatOf(m);
  const desk = asks(m) && !m.body.approves && !note && deskFor(m); // a page from before decisions approved a plan like this. The plan has its own button now
  const button = (name, label, go, cls = "plain") => cmd(key + name, label, () => go(m), { cls, title: `${label}: ${what} for ${m.name}` });
  return h("div", { class: "note" },
    (named || note) && h("strong", null, (note ? note.who + ", to " : "To ") + m.name),
    said && h("div", { class: "said prose user", tabindex: 0, "aria-label": `${note ? "The" : "Your"} ${what} for ${m.name}` },
      m.body?.fromTelegram ? h("p", { class: "telegram-words" }, said.words) : markdown(said.words), fileList(said.files)),
    m.body?.fromTelegram && h("p", { class: "fate" }, "Via Telegram"),
    h("div", { class: "row" }, fateLine(m), m.state === "waiting" && !m.dropping && !asks(m) && button("cancel", "Cancel", discard)),
    m.files && !m.dropping && warning(m.files),
    ahead(m) && h("div", { class: "actions" }, button("hurry", "Send this one now", () => outbox.hurry(m.id), "")),
    m.here && !m.dropping && !outbox.safe(m.id) && h("p", { class: "fate asks" }, "This browser cannot save it. Keep the page open until it is delivered."),
    asks(m) && h("div", { class: "actions" },
      m.state === "old" && button("again", "Send now", sendAgain, "main"),
      (m.state === "unsure" || m.state === "refused" && requestComment(m)) && button("again", "Send again", sendAgain),
      desk && button("edit", desk.town ? "Edit for " + desk.town.governor.name : "Edit", edit),
      button("discard", "Discard", discard)),
    fault(key));
}

const FAILED = { refused: "Not delivered", unsure: "May not have arrived", old: "Not sent" };
/** Whether nothing more happens to a message by itself. */
export const hasFailed = (m) => isStuck(lifeOfLetter(m).phase);
/** Such a message as one line, for its place in the conversation. It opens to all that was written, and why. */
export function failedLine(m) {
  const note = noteOf(m), { words, files } = note ? { words: note.text, files: [] } : texts.get(m.id), key = "message:" + m.id;
  const desk = !m.dropping && !m.body.approves && !note && deskFor(m);
  const button = (name, label, go) => cmd(key + name, label, () => go(m), { cls: "plain" });
  return h("div", { class: "failed" },
    h("details", { class: "aside" }, h("summary", null, icon("flame", 16), h("span", null, h("b", null, FAILED[m.state]), ": " + (oneLine(words) || files.map((f) => f.name).join(", ")))),
      h("div", { class: "prose" }, h("p", null, (note ? note.who + ", to " + m.name + ". " : "") + fateOf(m)[1]),
        m.body?.fromTelegram ? [h("p", { class: "telegram-words" }, words), h("p", { class: "fate" }, "Via Telegram")] : markdown(words), fileList(files), desk && h("p", null, button("edit", desk.town ? "Edit for " + desk.town.governor.name : "Edit", edit)))),
    !m.dropping && [button("again", "Send again", sendAgain), button("discard", "Discard", discard)], fault(key));
}

/** The messages for an agent, below the box they were written in, newest first. */
export function trail() {
  const box = h("section", { class: "trail", "aria-live": "polite" });
  return {
    box,
    update(...to) {
      // Of those whose words are forgotten, only the last says something.
      const list = messages(...to).reverse().filter((m, i, all) => m.state !== "delivered" || texts.has(m.id) || all.findIndex((o) => o.state === "delivered") === i);
      live(box, signature(list), () => list.map((m) => card(m)));
    },
    /** Brings what was just sent into view. On a phone the box it was written in fills the panel. */
    show: () => box.firstElementChild?.scrollIntoView({ block: "nearest" }),
  };
}

const goToCard = (d) => { const to = address(historyAt(d.id)); return h("a", { href: to, "data-go": to, "data-k": "going:" + d.id }, h("strong", null, d.question)); };
const sayOf = (d) => { const said = saidOn(d); return said ? "Your answer: " + oneLine([said.option?.label, said.text].filter(Boolean).join(". ")) : "Put aside"; };
/** Everything that has not arrived: { body, update }. */
export function openList() {
  const body = h("div", { class: "body" });
  return {
    body,
    update() {
      const list = open(), answers = isAway() ? game.state.decisions.filter((d) => outgoing().some((m) => isAnswer(m) && m.id === mineOf(d)?.id)) : [], notices = game.state.attention.filter((a) => a.notice), changes = game.state.hands ?? [];
      live(body, [signature(list), answers.map((d) => [d.id, saidOn(d)]), notices, changes], () => [
        (answers.length > 0 || list.length > 0) && isAway() && h("p", { class: "muted" }, "There is no connection. This goes out by itself when there is one, also if you close the app until then."),
        answers.length > 0 && h("ul", { class: "going-out" }, answers.map((d) => h("li", null, goToCard(d), h("p", { class: "fate" }, icon("hourglass", 15), sayOf(d))))),
        notices.map((a) => h("div", { class: "plea" }, h("strong", null, a.title), h("p", null, linked(a.detail)),
          h("div", { class: "actions" }, cmd("ack:" + a.id, "Understood", () => dismiss(a), { cls: "main" })))),
        list.map((m) => card(m, true)),
        !list.length && !answers.length && !notices.length && !changes.length && h("p", { class: "muted" }, "Everything you wrote has arrived."),
        changes.map(({ at, summary, order }) => h("div", { class: "note" },
          h("strong", null, summary),
          h("p", { class: "said prose" }, "Order the agent quoted: ", linked(order)),
          h("p", { class: "fate" }, icon("scroll", 15), "Map change · " + ago(at)))),
      ]);
    },
  };
}
export function messagesPanel(panel, closer) {
  const list = openList();
  panel.append(head({ art: icon("scroll", 34), title: "Messages", sub: "What you wrote that has not arrived yet", tools: closer() }), list.body);
  return { alive: () => true, update: list.update };
}

// What became of messages, told once wherever the player is looking.
const NEWS = { refused: "was not delivered", unsure: "may not have arrived", old: "is still waiting. Send it now?" };
const before = new Map();
let first = true, failed = new Set();
onRender(() => {
  for (const m of messages()) {
    const was = before.get(m.id);
    before.set(m.id, m.state);
    if (first || was === m.state) continue;
    const { sel } = game, seen = (game.away ? [game.talk] : [sel?.id, townOf(sel?.id)?.governor.id, unitOf(sel?.id)?.agent?.id]).includes(m.to);
    const name = m.name[0].toUpperCase() + m.name.slice(1), what = whatOf(m);
    if (m.state === "delivered" && !seen) toast(`${name} has your ${what}`, { symbol: "check" });
    const note = noteOf(m);
    if (asks(m) && !seen && sel?.type !== "messages") toast(`${note ? `The message of ${note.who},` : "Your " + what} for ${m.name} ${NEWS[m.state]}`, { bad: true, go: () => openMessage(m.id) });
  }
  // An answer that did not arrive. Where its decision is on the page, that says it.
  const stuck = waiting((d) => lifeOf(d).phase !== "open");
  // Those from a time without a connection come back at the same moment, so they are told as one.
  const flown = stuck.filter((d) => !failed.has(d.id) && mineOf(d)?.away);
  if (!first && flown.length && !document.querySelector(".left-behind")) toast(flown.length === 1 ? `Your answer to ${nameOf(flown[0])} did not go out by itself` : `${flown.length} of your answers did not go out by themselves`, { go: () => away.decide() });
  for (const d of stuck) if (!first && !failed.has(d.id) && !flown.includes(d) && !document.querySelector(`.decision[data-id="${d.id}"]`))
    toast(`Your answer to ${nameOf(d)} did not arrive`, { bad: true, go: () => away.decide(d.id) });
  failed = new Set(stuck.map((d) => d.id));
  first = false;
});
addEventListener("storage", (e) => isStored(e.key) && render());
