// What agents need from the player, and what the player answers. The server finds the decisions, see docs/CONTRACT.md.
import { apart } from "/files.js";
import { advisorOf, agentOf, game, render } from "./game.js";
import { drafts, putBack } from "./drafts.js";
import { keep } from "./keep.js";
import { isAnswer, isComment, isHeld } from "./outbox.js";
import { requestCommentProblem, requestCommentBox } from "./withheld.js";
import { outbox, post, uploads } from "./link.js";
import { run } from "./ui.js";
import {
  asksPlayer,
  choiceOf,
  forLater,
  inInbox,
  isStuck,
  isVoid as isVoidChoice,
  letterLife,
  onDevice,
  onServer,
  requestLife,
} from "./life.js";
import { lifeWithout } from "./dismissed.js";
import { isComing } from "./voice.js";
import { agenda } from "./round.js";
import { orderCards } from "./priority.js";
import { choiceField, groupAnswer, groupField, responsesOf, spotsText, textField } from "./grouped.js";
import { clearSpots, saidSpots, spotsToSend } from "./spots.js";
import { pyramid } from "./pyramid.js";
import { unite } from "./unite.js";
import { chose, note } from "./usage.js";

/** How long an answer stays here, so that a slip of the thumb is taken back before anybody hears of it. */
export const REST_MS = 6000;

export const decisions = () => game.state.decisions;
export const decisionOf = (id) => decisions().find((d) => d.id === id);
/** What agents report. It never waits for the player, so nothing here counts it as that. */
export const reports = () => game.state.reports ?? [];
export const reportOf = (id) => reports().find((r) => r.id === id);
/** What agents have looked into, see research-tree.js. It has comments like a card, and is none. */
export const research = () => game.state.research ?? [];
export const researchOf = (id) => research().find((r) => r.id === id);
export const lifeOfReport = lifeWithout;
export const newReports = () => reports().filter((r) => lifeOfReport(r).phase === "new");
const NOTHING = { text: "", files: [], voices: undefined };
/** What the player has written for a decision and not sent. When it was asked anew meanwhile, that comes along, but not while they speak. */
export function draftOf(d) {
  const draft = drafts.get("answer:" + d.id);
  for (const old of decisions()) if (old.replacedBy === d.id && old.id !== d.id) {
    const begun = draftOf(old);
    if (!isBegun(begun) || isComing(begun)) continue;
    putBack(draft, begun);
    const group = Object.keys(begun).filter(groupField);
    if (group.length) drafts.patch(draft, unite(null, draft, Object.fromEntries(group.map((key) => [key, begun[key]]))).value);
    drafts.patch(begun, NOTHING, group);
  }
  // An answer to an earlier version came back. What was written in it is in the box again, once on each device.
  const { earlier } = d;
  if (earlier && d.state === "open" && keep.get(BACK + d.id) !== earlier.messageId) {
    keep.set(BACK + d.id, earlier.messageId);
    if (!earlier.arrived && (earlier.group || earlier.text && !draft.text.includes(apart(earlier.text).words))) putBack(draft, earlier);
  }
  return draft;
}
const BACK = "back:", UNSENT = "unsent:"; // decision ID -> the message whose words are in the box again, and what an answer was that never left this device
/** An answer to an earlier version of a card, which does not count for this one: { option, text, arrived? }, or null. */
export const earlierOf = (d) => (d.state !== "open" ? null : d.earlier ?? keep.get(UNSENT + d.id));
/** Takes an answer back that did not go out because the card had changed. The player sees what is new and answers again. */
export function recall(d) {
  const { phase, can } = lifeOf(d);
  if (d.state !== "open" || !["refused", "confirm"].includes(phase) || can.includes("send") || isVoid(d) || !mineOf(d)?.body.decisions) return false;
  const { option, text } = saidOn(d), { away } = mineOf(d);
  keep.set(UNSENT + d.id, { option: option?.label ?? null, text: text || null, ...(away && { away }) });
  takeBack(d);
  return true;
}

// ---- Which version of a card this device has shown
const CARDS = "cards", FULL = "cards-read";
export const lastSeen = (id) => (keep.get(CARDS) ?? {})[id] ?? null;
export const lastRead = (id) => (keep.get(FULL) ?? {})[id] ?? null;
export function noteSeen(d, full) {
  const note = (key) => {
    const known = keep.get(key) ?? {}, edition = d.edition ?? 0;
    if (known[d.id] === edition) return;
    const next = Object.fromEntries(Object.entries(known).filter(([id]) => decisionOf(id)));
    next[d.id] = edition;
    keep.set(key, next);
  };
  note(CARDS);
  if (full) note(FULL);
}

// ---- Comments. They settle nothing
/** Comments on this device that the server has not confirmed. */
export const commentsOf = (d) => outbox.all().filter((m) => isComment(m) && m.body.id === d.id && !m.dropping && !d.talk?.some((t) => t.id === m.id));
/** Whether somebody can hear one. A report has its own listener. */
export const takesComments = (d) => d.agent ? Boolean(game.state.requestComments && d.talk && d.agent.now && isOpenApproval(d))
  : ["report", "research"].includes(d.kind) ? Boolean(d.to) : Boolean(game.state.comments) && lifeOf(d).can.includes("comment");
export const commentBox = (d) => d.agent ? requestCommentBox(d.id) : "comment:" + d.id;
export const commentDraft = (d) => drafts.get(commentBox(d));
/** Sends what was written as a comment. It rests as long as an answer does. */
export function comment(d) {
  const draft = commentDraft(d), said = draft.text.trim(), spots = commentSpots(d), text = [said, spots.length && spotsText(spots, galleryOf(d), d.kind !== "report" || d.parts.length === 1)].filter(Boolean).join("\n\n");
  const voices = [...(said && draft.voices || []), ...spots.flatMap((s) => s.voices ?? [])], request = Boolean(d.agent);
  if (request && (!takesComments(d) || requestCommentProblem(text))) return false;
  outbox.write("decision/comment", { id: d.id, text, ...(request && { request }), ...(spots.length && { said: { text: said, spots } }), ...(draft.part && { part: draft.part }), ...(voices.length && { voices }) }, { to: d.agent?.now ?? d.to ?? d.agentId, name: listenerOf(d), town: d.townId, answers: null, question: d.question }, draft.files, REST_MS);
  Object.assign(draft, NOTHING, { part: undefined });
  clearSpots(d.id, spots);
}
/** The pictures that stand large on a card or a report. */
export const galleryOf = (d) => d.kind === "report" ? d.parts.flatMap((p) => pyramid({ kind: "report", context: p.text }).gallery ?? []) : pyramid(d).gallery ?? [];
/** What the player says about spots on a post goes with its answers. On any other card it goes with a comment. */
export const commentSpots = (d) => (d.questions || d.agent ? [] : spotsToSend(d.id));
/** Takes a comment back into its box: one of this device, or one that the server could not deliver. */
export async function uncomment(d, m) {
  const box = commentBox(d), part = m.part ?? undefined, voices = game.state.messages.find((o) => o.id === m.id)?.voices;
  return m.body ? outbox.drop(m.id, box) : outbox.reclaim({ id: m.id, path: "decision/comment", body: { id: d.id, text: m.text, part, voices, ...(d.agent && { request: true }) }, to: d.agent?.now ?? d.to ?? d.agentId, name: listenerOf(d), town: d.townId }, box);
}
export const sendCommentAgain = (m) => (m.body ? outbox.again(m.id) : run("comment:" + m.id, () => post("message/again", { id: m.id })));

/** Whether words or files are still in a box, including dictation that's finishing. */
export const isBegun = (draft) => Boolean(draft.text.trim() || draft.files.length || isComing(draft)
  || Object.entries(draft).some(([key, value]) => groupField(key) && value?.length));

const about = (m) => (m.body.decisions ? m.body.decisions[0].id : m.body.id);
let own = null; // decision ID -> what this device has to say about it. For one drawing, because reading the storage takes time
function mine() {
  if (!own) {
    own = new Map(outbox.all().filter(isAnswer).map((m) => [about(m), m]));
    queueMicrotask(() => { own = null; });
  }
  return own;
}
/** What this device has to say about a decision and the server has not confirmed, or undefined. */
export const mineOf = (d) => mine().get(d.id);
/** Answers on this device to decisions that the server does not show any more, or does not know. */
export const lost = () => [...mine().values()].filter((m) => !decisionOf(about(m)));
/** What this device sends as soon as it can: answers, comments and other words, oldest first. */
export const outgoing = () => outbox.all().filter((m) => m.state === "waiting" && !m.dropping && !m.receipt && !(m.until > Date.now()));
const NOTED = "left-behind-noted";
/** The player has seen what became of these, and nothing can be done about them. History still has them. */
export const noteLeft = (ids) => { keep.set(NOTED, [...(keep.get(NOTED) ?? []).filter((id) => decisionOf(id)), ...ids]); render(); };
/**
 * Answers that waited on this device and did not go out by themselves, because something is different now. All of them stand in one place: { d, said, why,
 * send, over }. over: its card is closed. send: whether the player can still send it as it is. An "Allow" is not among those: it is looked at again on its card.
 */
export const leftBehind = () => decisions().flatMap((d) => {
  if (keep.get(NOTED)?.includes(d.id)) return [];
  const m = mineOf(d), unsent = !m && d.state === "open" && keep.get(UNSENT + d.id);
  if (unsent?.away) return [{ d, said: [unsent.option, unsent.text].filter(Boolean).join(". "), why: "The card has changed since", send: false }];
  if (!m?.body.decisions || !(m.away || m.confirm) || !["refused", "old"].includes(m.state)) return [];
  const { option, text } = saidOn(d), { phase, can } = lifeOf(d);
  return [{ d, said: [option?.label, text].filter(Boolean).join(". "), why: phase === "late" ? d.reason ?? "It is settled already" : m.confirm ? "It waited for more than an hour" : m.reason, over: phase === "late", send: can.includes("send") && d.kind !== "permission" }];
});
/** Whether an answer of this device cannot leave it now. */
const held = (m) => !m.receipt && Boolean(!outbox.safe(m.id) || m.trouble || m.files || outbox.behind(m) || game.line === "chart" || (game.line === "down" && !m.away)); // without a connection it goes out by itself later
/** How a card stands, see life.js: what the server says, and what only this device knows of. An older server says nothing. */
export function lifeOf(d) {
  const m = mineOf(d), now = Date.now();
  const there = !d.life || d.state === "open" && d.laterUntil != null
    ? onServer(d, { now: game.state.timedLater ? now : null, hears: agentOf(d.agentId)?.agent.status !== "gone" })
    : d.life;
  return m ? onDevice(d, there, m, { now, held: held(m) }) : there;
}
/** The same for a comment on a card, on this device or on the server. */
export const lifeOfComment = (m) => (m.body ? letterLife(m, { here: true }) : m.life ?? letterLife(m));
/** Whether a card stands in Waiting for you, and not in History. One in which something was begun stays until that is sent or gone. */
export const needsCard = (d) => {
  const life = lifeOf(d);
  return !forLater(life) && (inInbox(life) || d.words && isBegun(draftOf(d)) || ["question", "plan"].includes(d.kind) && (isBegun(commentDraft(d)) || saidSpots(d.id).length > 0));
};
export const laterCards = () => decisions().filter((d) => forLater(lifeOf(d)));

/** What agents request, see approvals.js. */
export const isOpenApproval = (r) => asksPlayer(r.life ?? requestLife(r));
const openApprovals = () => (game.state.approvals ?? []).filter(isOpenApproval);
/** The cards that wait for the player. All that is counted, listed, named in a conversation or called for comes from here. */
export const waiting = (test = () => true) => decisions().filter((d) => test(d) && asksPlayer(lifeOf(d)));
/** All that needs the player's answer or approval, and nothing else. test: whose, by agentId and townId. */
export const asked = (test = () => true) => [...openApprovals().filter((r) => test({ agentId: r.agent.now ?? r.agent.id, townId: r.townId })), ...waiting(test)];
/** The one number. There is no other for what waits: see tally.js. */
export const waitingCount = (test) => asked(test).length;
/** Whether something of calls() is in that number. */
export const isAsked = (call) => Boolean(call.decision || call.approval);
/** Whose a conversation is about: a governor's own, and those of its town. */
export function inTalkWith(agentId) {
  const { governs, town } = agentOf(agentId) ?? {};
  return (it) => it.agentId === agentId || Boolean(governs && it.townId === town.id);
}
let ordered;
export const rankWaiting = (cards) => orderCards(game.state, cards.map((decision) => ({ decision, phase: lifeOf(decision).phase })), Date.now());
/** Only opening Waiting for you or advancing Next Turn adopts a new order. */
export function refreshOrder(entries = rankWaiting(waiting())) { ordered = new Map(entries.map((entry) => [entry.id, entry])); }
export const priorityOf = (id) => ordered?.get(id);
export function orderedWaiting() {
  const open = waiting();
  if (!ordered) refreshOrder();
  const byId = new Map(open.map((d) => [d.id, d])), sorted = [];
  for (const id of ordered.keys()) if (byId.has(id)) { sorted.push(byId.get(id)); byId.delete(id); }
  return sorted.concat([...byId.values()]);
}
/** How an order, a comment or other words stand, on this device or on the server. */
export function lifeOfLetter(m, here = Boolean(m.here)) {
  const held = Boolean(m.files) && uploads.stuck(m.files).length > 0;
  return m.life && !held ? m.life : letterLife(m, { here, held });
}
/** All that waits for the player, most pressing first. What this device could not send is stuck here, and the server does not know. */
export function calls() {
  const open = orderedWaiting(), known = new Set(game.state.messages.map((m) => m.id));
  const stuck = outbox.all().filter((m) => !known.has(m.id) && !isAnswer(m) && !isHeld(m) && !(isComment(m) && decisionOf(m.body.id)?.state === "open") && asksPlayer(lifeOfLetter(m, true)));
  return [...openApprovals().map((r) => ({ id: "approval:" + r.id, type: "permission", approval: r.id, title: `${r.agent.name} requests access`, detail: r.why, at: r.at, townId: r.townId })),
    ...agenda(game.state, open, (d) => nameOf(d) + " waits for your answer"),
    ...stuck.map((m) => ({ id: "stuck:" + m.id, type: "error", title: "What you wrote to " + m.name + " was not sent", detail: m.reason ?? "", at: m.at, messageId: m.id }))];
}
/** The first thing that calls for the player in a town or its governor, or undefined. What waits for an answer is not in it: that has its number and its own list. */
export const callOf = (townId) => calls().find((a) => (a.chancellor ? "chancellor" : a.townId) === townId && !isAsked(a));

/** Whether a message brings an answer that is shown with its decision, and so nowhere else. A choice about held-back feedback has its own page. */
export const isShownAsDecision = (m) => isAnswer(m) || isHeld(m) || !["refused", "unsure", "old"].includes(m.state) && [...reports(), ...research()].some((r) => (isComment(m) && m.body.id === r.id) || r.talk.some((t) => t.id === m.id)) || (isComment(m) && Boolean(decisionOf(m.body.id))) || decisions().some((d) => d.answer?.messageId === m.id || d.earlier?.messageId === m.id || d.talk?.some((t) => t.id === m.id))
  || (game.state.approvals ?? []).some((r) => (!isStuck(m.state) || isOpenApproval(r)) && (r.talk?.some((t) => t.id === m.id) || (isComment(m) && m.body.request && m.body.id === r.id)));

/**
 * Conversations with something new to read that nothing calls for, in the order of the list. They come after everything that waits.
 * One that is still at work is not done talking, and what stands on a card is no news.
 */
export function talks(called = calls()) {
  const { towns, units, advisors = [], chancellor } = game.state;
  const all = [...(chancellor ? [{ agent: chancellor.governor, chancellor: true }] : []), ...towns.map((t) => ({ agent: t.governor, townId: t.id })), ...units.map((u) => ({ agent: u.agent, unitId: u.id })), ...advisors.map((a) => ({ agent: a.agent, advisorId: a.id }))];
  return all.filter(({ agent }) => agent?.id && (agent.news ?? agent.unread) > 0 && !["starting", "working"].includes(agent.status) && !called.some((a) => a.type !== "decide" && a.agentId === agent.id))
    .map(({ agent, ...where }) => ({ id: `talk:${agent.id}:${agent.reportKey}`, type: "talk", agentId: agent.id, title: `${agent.name ?? "Your scout"} has written`, detail: "", at: agent.reportAt ?? 0, ...where }));
}

/** What `from` says of somebody who is not on the map any more, or not yet: [name, office]. */
export const partsOf = ({ from }) => /^(.+), (Governor of .+|your advisor|your chancellor)$/.exec(from)?.slice(1) ?? [from, null];
/** Who asks, in one word. */
export function nameOf(d) {
  const found = agentOf(d.agentId), advisor = advisorOf(d.advisorId);
  if (advisor) return advisor.name;
  return !found ? partsOf(d)[0] : found.governs || found.chancellor ? found.agent.name : found.unit ? "Your scout" : found.agent.title;
}

/** Who hears a comment on a card. The report of an agent that is gone has another one. */
export const listenerOf = (d) => d.agent ? d.agent.nowName ?? d.agent.name : nameOf(d.to && d.to !== d.agentId ? { ...d, agentId: d.to } : d);

/** Whether what the player had said came back to an earlier version of a card, which was closed before they could answer anew. */
const isStale = (d) => d.state !== "open" && Boolean(d.earlier) && !d.earlier.arrived;
/** What the player has said about a decision: { option, text, files }, or null. */
export function saidOn(d) {
  const m = mineOf(d), given = m ? m.body.decisions?.[0] : d.answer, { earlier } = d;
  if (!m && isStale(d)) {
    const { words, files } = apart(earlier.text ?? "");
    return { option: earlier.option && { label: earlier.option }, text: words, files };
  }
  if (!given) return null;
  const { words, files } = apart(given.text ?? "");
  const choice = choiceOf(m);
  const option = choice?.id === given.option ? choice : d.options.find((o) => o.id === given.option);
  return { option: option ?? null, text: words, files: m?.files ?? files };
}

/** Whether the answer is a choice on a plan whose governor has left. */
export const isVoid = (d) => isVoidChoice(d, (mineOf(d) ? mineOf(d).body.decisions?.[0] : d.answer));
/** Whether it is a plan whose governor has left. It takes words, and no choice. */
export const isLeft = (d) => d.kind === "plan" && Boolean(d.former);

function hand(path, body, d, files) {
  const before = mineOf(d);
  if (before?.state === "waiting") return false; // a second tap cannot replace an answer, even during Undo
  // What Paseo or nobody hears does not wait behind the files of an earlier message to the agent.
  const to = path === "decision/dismiss" || d.kind === "permission" ? "decision:" + d.id : d.agentId;
  const given = body.decisions?.[0], choice = d.options.find((o) => o.id === given?.option);
  chose(d.id, !given ? "aside" : given.group ? "questions" : given.option === null ? "words" : given.text ? "both" : "choice");
  outbox.write(path, body, { to, name: nameOf(d), town: d.townId, answers: null, question: d.question, ...(choice && { choice }) }, files, REST_MS);
  if (before) outbox.drop(before.id);
  own = null;
  return true;
}
/**
 * Answers with an option, in words, or both. What was written for it goes along, and so does what was on the screen.
 * summary: the player did not open Details. partial: they want to leave some of its questions out. heard: the last reply to a comment that stood there.
 */
export function answer(d, option = null, { summary = false, partial = false } = {}) {
  const heard = d.talk?.findLast((t) => !t.mine)?.id;
  const draft = draftOf(d), spots = d.questions && d.gallery ? spotsToSend(d.id).filter(({ src }) => d.gallery.some((p) => p.src === src)) : [];
  const group = d.questions && game.state.grouped && groupAnswer(d, responsesOf(d, draft, spots), { partial });
  if (d.questions && !group) return false;
  const text = group ? group.text : d.words ? draft.text.trim() : "", files = !group && d.words ? draft.files : [], voices = (text && [...(draft.voices ?? []), ...spots.flatMap((s) => s.voices ?? [])]) || [];
  const written = hand("decision/answer", { decisions: [{ id: d.id, option, text: text || null, shown: d.terms, ...(group && { group: group.group, ...(partial && { partial }) }),
    ...(d.state === "answered" && { change: true }), ...(summary && { summary, folded: true }), ...(heard && { heard }) }], ...(voices.length && { voices }), ...(spots.length && { said: { spots } }) }, d, files);
  if (written) {
    clearSpots(d.id, spots);
    if (group) drafts.patch(draft, d.gallery ? { text: "" } : {}, ["voices", ...group.group.flatMap(({ title }) => [textField(title), choiceField(title)])]);
    else if (d.words) Object.assign(draft, NOTHING);
    for (const name of [BACK, UNSENT]) keep.remove(name + d.id);
  }
  return written;
}
/** The player's answer counts, although another one was first. It must still be what this player saw. */
export function insist(d) {
  if (!lifeOf(d).can.includes("insist")) return;
  const { decisions: [given], ...body } = mineOf(d).body;
  hand("decision/answer", { ...body, decisions: [{ ...given, change: true }] }, d);
}
/** Puts a decision aside without telling anybody. */
export const putAside = (d) => hand("decision/dismiss", { id: d.id, shown: d.terms }, d);

/** Takes an answer back. Its words come back into the box they were written in. */
export async function takeBack(d) {
  const m = mineOf(d), box = "answer:" + d.id;
  if (lifeOf(d).phase === "resting") note("undo", { kind: d.kind, card: d.id });
  own = null;
  if (m) return outbox.drop(m.id, box);
  if (isStale(d)) return putBack(draftOf(d), d.earlier);
  const { messageId: id, option, text, group } = d.answer, voices = game.state.messages.find((o) => o.id === id)?.voices;
  return outbox.reclaim({ id, path: "decision/answer", body: { decisions: [{ id: d.id, option, text, ...(group && { group }) }], voices }, to: d.agentId, name: nameOf(d), town: d.townId }, box);
}
/** Forgets an answer that did not arrive, or sends it once more. */
export function forget(d) {
  const m = mineOf(d);
  return m ? outbox.drop(m.id) : run("decision:" + d.id, () => post("message/drop", { id: d.answer.messageId }));
}
export function sendAgain(d) {
  const m = mineOf(d);
  if (!lifeOf(d).can.includes("send")) return;
  return m ? outbox.again(m.id) : run("decision:" + d.id, () => post("message/again", { id: d.answer.messageId }));
}
