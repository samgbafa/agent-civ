// What the player says about a card, on its way to the agent: an answer settles the card, a comment leaves it open. Both are
// messages like any other. What can become of them stands in public/hud/life.js.
import { randomUUID } from "node:crypto";
import { FROM_FEED, answerText, carried, commentText } from "./decisions.mjs";
import { spokenIn } from "./messages.mjs";
import { letterLife } from "./public/hud/life.js";
import { requestCommentProblem } from "./public/hud/withheld.js";
import { refuse } from "./refusal.mjs";
import { reportComment } from "./reports.mjs";
import { researchComment } from "./research.mjs";
import { digest } from "./text.mjs";

const ALLOW_MS = 3_600_000; // how long an "Allow" may wait on a device before it asks the player again

/**
 * @param {{desk:object, reports:object, research:object, listenerTo:(report:object)=>string|null, messages:object, decisions:object[], now:()=>number, save:(options?:object)=>void, check:(body:object, id:string)=>void,
 *   written:(text:string)=>string, permit:(agentId:string, requestId:string, allow:boolean)=>Promise<void>, decided?:()=>void}} options
 * check refuses an answer that cannot be sent, before anything has gone out. written does so with the words of a comment.
 * listenerTo: who gets a comment on a report. permit allows or denies in Paseo. decided hears that something may have been settled, or opened again.
 */
export function openAnswers({ desk, reports, research, requestOf = () => null, listenerTo, messages, decisions: all, now, save, check, written, permit, decided = () => {} }) {
  function takeComment(message) {
    const { state, comment, at } = messages.accept("send", { ...message, answers: null });
    // Only the stored words count. A receipt without a body has already been noted on the card.
    if (comment && state !== "dropped") desk.comment(comment.id, { messageId: message.messageId, text: comment.text, part: comment.part, at, accepted: true });
    save({ sure: true });
    return { state };
  }

  /** Takes a comment on a report to whoever hears it. Nothing waits there for a yes, so it can also be an order. */
  function commentOnReport(r, { text, part = null, messageId, age, voices }) {
    if (part !== null && !r.parts.some((p) => p.key === part)) refuse("That part is not on the report any more", 409);
    text = written(text);
    const agentId = listenerTo(r) ?? refuse("Nobody is left who could read this comment", 409);
    return takeComment({ messageId, age, voices, agentId,
      prompt: reportComment(r, part, text, { other: agentId !== r.agentId || Boolean(r.former) }), comment: { id: r.id, text, kind: "report", question: r.title, ...(part && { part }) } });
  }

  /** The same on research, which belongs to a town and not to whoever wrote it. To older versions it is a comment on a report too. */
  function commentOnResearch(r, { text, messageId, age, voices }) {
    text = written(text);
    const agentId = research.listener(r) ?? refuse("Nobody is left who could read this comment", 409);
    return takeComment({ messageId, age, voices, agentId, prompt: researchComment(r, text), comment: { id: r.id, text, kind: "report", question: r.title } });
  }

  return {
    /**
     * Settles decisions. An answer to an agent is a message like any other, so it is on disk before this returns, and is
     * neither lost nor told twice. Whoever comes first wins: there is no pause between looking and settling.
     * via: 'map' or 'feed'. response: what names the answer in the feed. away: it was given without a connection, so the page did not ask
     * again before it sent this, however long ago that was.
     */
    async give(answers, { via = "map", messageId, age, voices, response, away = false } = {}) {
      const given = answers.map((a) => desk.given(a)), fresh = given.filter((g) => !g.repeat);
      if (given.length > 1 && given.some(({ d }) => d.kind === "permission")) refuse("Answer each permission on its own");
      // It lets a command run, perhaps long after the player thought of it. A "Deny" does no harm, however late.
      if (age > ALLOW_MS && fresh.some((g) => g.d.kind === "permission" && g.option === "allow")) refuse("It waited for more than an hour", 410);
      if (away && fresh.some(({ d: { deadline } }) => deadline && deadline.at <= now() && deadline.at > now() - age)) refuse("Its deadline passed before this could go out", 410);
      // The ID of a request names the message to its first agent. Any other one has its own, the same whenever this is asked again.
      const [first] = given.filter((g) => g.d.kind !== "permission");
      const letters = [...Map.groupBy(fresh.filter((g) => g.d.kind !== "permission"), (g) => g.d.agentId)].flatMap(([agentId, group]) => {
        const decisions = group.map((g) => carried(g, { via, ...(response && { response }) }));
        const id = !messageId ? desk.letter(group) : agentId === first.d.agentId ? messageId : digest(messageId, agentId);
        if (desk.isVoid(id)) return [];
        const body = { agentId, prompt: (via === "feed" ? FROM_FEED : "") + answerText(group, desk.ambiguous), decisions };
        check(body, id);
        return [{ id, group, body }];
      });
      for (const { id, group, body } of letters) {
        const { state } = messages.accept("send", { messageId: id, age, answers: null, voices, ...body });
        if (state !== "dropped") desk.settle(group, { via, messageId: id, response, voices: spokenIn(voices) });
        save({ sure: true }); // a power cut after the message has gone must not open the question again
      }
      decided();
      for (const g of fresh.filter((g) => g.d.kind === "permission")) await permit(g.d.agentId, g.d.key, g.option === "allow");
      return given.map(({ d }) => ({ id: d.id, state: d.state, messageId: d.answer?.messageId ?? null }));
    },

    /** Takes a comment on a card to its agent. On a decision it never settles anything. */
    comment({ id, text, part, request: onRequest, messageId = randomUUID().replaceAll("-", ""), age = 0, voices }) {
      const request = requestOf(id);
      if (onRequest && !request) refuse("That request is no longer here", 404);
      if (request) {
        const problem = typeof text === "string" && requestCommentProblem(text);
        if (problem) refuse(problem);
        text = written(text);
        // An older server refuses the empty prompt visibly, without losing the text or treating it as an answer.
        return takeComment({ messageId, age, voices, agentId: request.agent.id, prompt: "", comment: { id, text, kind: "approval" } });
      }
      const report = reports.find(id);
      if (report) return commentOnReport(report, { text, part, messageId, age, voices });
      const looked = research.find(id);
      if (looked) return commentOnResearch(looked, { text, messageId, age, voices });
      const d = desk.find(id) ?? refuse("That decision is gone", 404);
      if (["permission", "request"].includes(d.kind)) refuse("The agent stands still until you answer, so it cannot read a comment", 409);
      text = written(text);
      return takeComment({ messageId, age, voices, agentId: d.agentId,
        prompt: commentText(d, text, desk.ambiguous, desk.find(d.replacedBy ?? d.moot?.replacedBy)), comment: { id, text, kind: d.kind, question: d.question } });
    },

    /** Takes back a message of any kind. When it carried an answer or a comment, its card knows nothing of that any more. */
    drop(id) {
      const answer = messages.drop(id);
      if (answer.state === "dropped") {
        desk.reopen(id);
        desk.uncomment(id);
      }
      decided();
      return answer;
    },

    /** Brings decisions in line with the messages that carry their answers. A crash or another version may have come in between. */
    reconcile() {
      for (const { earlier } of all) if (earlier?.messageId) desk.rememberVoid(earlier.messageId);
      for (const { id, state, body, voices } of messages.view()) for (const { id: of, option, text, group, via, response } of body?.decisions ?? []) {
        const d = desk.find(of);
        if (d && state !== "dropped") desk.settle([{ d, option, text, group }], { via, messageId: id, response, voices });
      }
      for (const { id, state, at, body } of messages.view()) if (body?.comment && state !== "dropped" && (desk.find(body.comment.id) ?? reports.find(body.comment.id) ?? research.find(body.comment.id) ?? requestOf(body.comment.id)))
        desk.comment(body.comment.id, { messageId: id, text: body.comment.text, part: body.comment.part, at, accepted: true });
      for (const { id, answer } of desk.unsure()) {
        const fate = messages.fate(answer.messageId);
        if (fate === "delivered") desk.delivered([id], answer.messageId);
        if (messages.wasVoided(answer.messageId)) desk.recover(answer.messageId);
        else if (fate === "dropped" || fate === undefined) desk.reopen(answer.messageId);
      }
      decided();
    },

    /** What the player wrote, for the page. Without answers to a question that was closed before they got there: its card says so. */
    view: () => messages.view().filter((m) => !desk.isLate(m)).map((m) => Object.assign(m, { life: letterLife(m) })),
    /** The messages that need the player and that no card says so of. */
    calls: () => messages.asks().filter((m) => !desk.isLate(m) && !desk.says(m)),

    /** Its agent has a message. */
    arrived({ id, body, agentId }) {
      if (body.decisions) desk.delivered(body.decisions.map((d) => d.id), id);
      else if (body.comment) desk.arrived(id, body.comment.id, agentId);
    },
  };
}
