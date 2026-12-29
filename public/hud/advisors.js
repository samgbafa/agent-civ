// The player's advisors in the view with the governors: who they are, what they do, and what is wrong with one.
// Their own pages are in advisor-pages.js, which is only loaded when somebody opens one.
import { advisorOf, attentionFor, game } from "./game.js";
import { h, live, markdown, plural } from "./dom.js";
import { icon } from "./icons.js";
import { medallion, moodOf } from "./faces.js";
import { cmd, fault, run } from "./ui.js";
import { post } from "./link.js";
import { drafts } from "./drafts.js";
import { writingDesk } from "./desk.js";
import { send } from "./messages.js";
import { away, dismiss } from "./orders.js";
import { goTo } from "./decision.js";
import { LIST, visitAt } from "./route.js";
import { byLast, lastAt, oneLine } from "./said.js";
import { troubleOf } from "./town.js";
import { hunch } from "./hunch.js";
import { goesOn } from "./labels.js";
import { deedsIn, isRunning, lessonsIn, strayed } from "./advice.js";

export const advisors = () => game.state.advisors;
export const ADVISORS = { ...LIST, page: "advisors" };
const PAPER = "#e8d9b5"; // a town's colour is for towns

/** An advisor as a small picture: the same faces, but a framed portrait on paper, where a governor is a medallion. */
export function portrait(advisor, size) {
  return framed(advisor.face, size, moodOf(advisor.agent, advisor.visits.some((v) => isRunning(v) && !v.held)));
}
export function framed(face, size, mood) {
  const el = medallion(face, PAPER, size, mood);
  el.classList.add("framed");
  return el;
}
/** What an advisor is, below the name: "Advisor for security". */
const officeOf = (a) => "Advisor for " + a.specialty.replace(/^\p{Lu}(?!\p{Lu})/u, (c) => c.toLowerCase());
export const specialtyOf = (a) => h("span", { class: "office" }, h("span", null, officeOf(a)));
export const stateOf = ({ agent }) => ({ starting: "Setting out", working: "Thinking", idle: "Ready", waiting: "Waits", held: agent.safetyStop ? "Stopped by a safety check" : "Paused at the usage limit", paused: "Paused by you", error: "In trouble", gone: "Not there" })[agent.status];

/** The model it was given, by the name it has in the list. */
export const nameOfModel = (id) => game.state.models.find((m) => m.id === id)?.name;
export const modelOf = (a) => nameOfModel(a.model) ?? a.agent.provider;

/** Advisors as those who can be spoken to, see leads in town.js. The one where something happened last comes first. */
export const advisorLeads = () => advisors().map((advisor) => ({ id: advisor.id, name: advisor.name, agent: advisor.agent, advisor, at: lastAt(advisor.agent, advisor.founded) })).sort(byLast);

/** What an advisor and its visits are doing now, in one line, or null. */
export function doingOf({ agent, visits }) {
  if (agent.status === "held") return goesOn(agent);
  const out = visits.filter((v) => isRunning(v) && !v.held), [held] = visits.filter((v) => v.held);
  if (!out.length && held && agent.status !== "working") return `Visit to ${held.town} paused. ${goesOn(held)}`;
  if (out.length) return `${out.length > 1 ? plural(out.length, "visit") + " looking at" : "Looking at"} ${out.map((v) => `${v.title} in ${v.town}`).join(", ")}`;
  return { starting: "Setting out", working: "Thinking" }[agent.status] ?? null;
}

// ---- What is wrong, and what the player can do about it

/** Whether a call is about the advisor's agent being gone or in trouble. */
const isOwn = ({ id, agent, failure }, c) => c.type === "error" && c.advisorId === id && ((agent.id && c.id.startsWith(`error:${agent.id}:`)) || c.at === failure?.at);
/**
 * What the app has to tell about an advisor and nobody has put away: [{ title, text, call, visit? }]. That its agent is gone
 * or in trouble is told by itself.
 */
function notices(a) {
  const { id, visits } = a, out = [];
  for (const call of attentionFor((c) => c.advisorId === id && c.type === "error" && !c.messageId && !isOwn(a, c))) {
    const visit = visits.find((v) => call.id.includes(v.id)), beyond = visit && visit.state !== "failed" && strayed(visit);
    out.push({ title: beyond ? "A visit went outside its bounds" : call.title, text: beyond ? `"${visit.title.replace(/^./u, (c) => c.toUpperCase())}" in ${visit.town} ${beyond}. Read its report with that in mind.` : call.detail, call, visit });
  }
  return out;
}
/** For one line in the list: { text, symbol, trouble }, or undefined. */
export function troubleIn(a) {
  const { status } = a.agent, [notice] = notices(a), text = status === "gone" ? (a.failure ? "Could not start" : "Is not there any more") : notice?.title;
  return text && { text, symbol: "flame", trouble: true };
}
export const troubleSign = (a) => [a.name, a.agent.status, a.failure, notices(a), a.visits.map((v) => v.id), game.rev];
/** Everything that is wrong with an advisor, each with a way on. */
export function troubles(a) {
  const { name, agent, failure } = a, key = "start:" + a.id;
  const plea = (title, text, ...actions) => h("div", { class: "plea" }, h("strong", null, title), h("p", null, text), h("div", { class: "actions" }, actions));
  const own = attentionFor((c) => isOwn(a, c)), seen = own.length > 0 && cmd("ack:" + own[0].id, "Understood", () => own.forEach(dismiss), { cls: "plain" });
  const again = (label) => cmd(key, label, () => run(key, () => post("advisor/start", { advisorId: a.id })), { cls: "main" });
  return [
    agent.status === "gone" && (failure ? plea(`${name} could not start`, failure.detail + " If that does not help, let it go and bring it in on another model.", again("Try again"), seen)
      : plea(`${name} is not there`, "Its agent was archived. Its job, lessons and reports are safe. A new agent takes over with all of them, but does not know this conversation.", again(`Bring ${name} back`), seen)),
    fault(key),
    own.find((c) => c.stopped) ? hunch(own.find((c) => c.stopped)) : agent.status === "error" && plea(`${name} ran into an error`, "Write to it, and it goes on.", seen),
    troubleOf({ status: agent.status === "paused" && agent.status }),
    notices(a).map(({ title, text, call, visit }) => {
      const lessons = a.trouble && call.id.includes(":lessons:"), done = () => dismiss(call);
      return plea(title, text,
        lessons && cmd("anew:" + a.id, "Ask for them again", () => { suggest(a, `The app could not use your last lessons: ${a.trouble}. Please write them again, all of them.`); done(); }, { cls: "main" }),
        visit && goTo(visitAt(a.id, visit.id), { class: "btn" }, "See the visit"),
        cmd("ack:" + call.id, "Understood", done, { cls: lessons || visit ? "plain" : "main" }));
    }),
  ];
}

// ---- Talking

/** Puts words into the box for an advisor, below what the player has begun there, to be read before they go. */
export async function suggest(a, words) {
  const name = "say:" + a.id, draft = drafts.get(name);
  if (!draft.text.includes(words)) draft.text = [draft.text, words].filter(Boolean).join("\n");
  away.talk(a.id);
  for (let tries = 0; tries < 40; tries++) {
    await new Promise((done) => setTimeout(done, 25));
    const box = document.querySelector(`[data-draft="${CSS.escape(name)}"]`);
    if (!box) continue;
    box.value = draft.text;
    box.dispatchEvent(new Event("input"));
    return box.focus();
  }
}
/** The box to write to an advisor in. What stands in it belongs to the advisor, and survives a new agent. */
export function advisorDesk(id, sent) {
  const name = "say:" + id, draft = drafts.get(name);
  return writingDesk(name, {
    label: () => "Write to " + advisorOf(id).name,
    open: () => { const a = advisorOf(id); return a ? Boolean(a.agent.id) && a.agent.status !== "gone" : null; },
    go() {
      send("send", { agentId: advisorOf(id).agent.id, prompt: draft.text.trim() }, draft.files);
      sent();
    },
  });
}
/** Stands where the conversation will be, as long as an advisor has no agent. */
export function antechamber(id) {
  const body = h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Conversation" }), wrong = h("section", { class: "chat-trouble" }), words = h("div");
  body.append(words, wrong);
  return {
    body, jump: "", follow() {}, stop() {},
    update() {
      const a = advisorOf(id);
      live(words, [a.name, a.agent.status], () => a.agent.status !== "gone" && h("p", { class: "muted" }, `${a.name} is setting out. It reads its job first, and then says here what it looks for.`));
      live(wrong, troubleSign(a), () => troubles(a));
      wrong.hidden = !wrong.childElementCount;
    },
  };
}

const deed = (symbol, title, text) => h("details", { class: "aside deed" }, h("summary", null, icon("down", 16), icon(symbol, 18), h("span", null, title)), h("div", { class: "prose" }, markdown(text)));
/** What an advisor said, with what it asked the app to do as lines that open, and not as code. */
export function wordsOf(text) {
  const { words, deeds } = deedsIn(text);
  return [words && markdown(words), deeds.map(({ kind, text, town, to, work }) => text === null ? h("p", { class: "muted" }, "Writing it down") : {
    visit: () => deed("search", [h("b", null, "Sends a visit"), ` to ${town ?? "a town"}: ${work ?? oneLine(text)}`], text),
    letter: () => deed("scroll", [h("b", null, "Wrote"), ` to the governor of ${to ?? "a town"}: ${oneLine(text)}`], text),
    lessons: () => deed("pen", [h("b", null, "Wrote its lessons"), `: ${plural(lessonsIn(text).length, "lesson")}`], text),
    job: () => deed("pen", [h("b", null, "Proposes another job"), ". Only you can accept it, under “Waiting for you”"], text),
    tool: () => null, // the app's note, not the request block, confirms that the tool arrived
  }[kind]())];
}

