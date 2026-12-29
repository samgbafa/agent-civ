// What calls for the player, apart from the cards: trouble, reports, units without orders. One list, made anew for every state.
import { isNote } from "./advisors.mjs";
import { lostCall } from "./directions.mjs";
import { letterOf } from "./elsewhere.mjs";
import { isCheckNote } from "./checking.mjs";
import { isAskTool } from "./permission.mjs";
import * as rules from "./public/rules.js";
import { canGoBack } from "./rewind.mjs";
import { opening } from "./text.mjs";

const UNSEEN_MS = 3_600_000; // how long an agent that should be looked at cannot be, before the player hears of it
const RIGHT = "That says nothing about whether the work is right.";
const URGENCY = ["permission", "error", "maybe", "report", "unit"];
const WRITTEN = { order: "order", send: "message", "unit/research": "question" };

/**
 * s: the world. The rest is what game.mjs knows of it. due: whether a lead owes the player a report. wishOf: what a lead may be asking.
 * isShownOnCard: whether a message stands on a card, which says it already. foundingIssue: why a governor has not started.
 * isOut: whether a worker is at it, or will be soon.
 */
export function openCalls({
  s,
  now,
  limits,
  safety,
  messages,
  replies,
  advisors,
  settlements,
  everyone,
  workers,
  townOf,
  model,
  offeredModel,
  withoutRoom,
  keptWaiting,
  addressee,
  due,
  wishOf,
  isPaused,
  isShownOnCard,
  foundingIssue,
  isOut,
  chancellor,
  directions,
}) {
  /** Why an agent at its usage limit no longer goes on by itself, unless the player wanted that. */
  const staysFor = ({ limit }) => (limit?.on && limit.off && {
    often: "It went on several times and stopped at its limit again each time, so the map leaves it there. Send it a message when it should try again.",
    old: "It had stood there for more than a day when the map saw it. Send it a message if it should still go on.",
    lost: "The map wanted it to go on, but it does not move. Look at the conversation, then send it a message.",
  }[limit.off]) || null;
  /** Whether every attempt to move somebody to a backup model has failed, and the call about that: a title and what to do. */
  const isStranded = (g) => Boolean(g.limit?.on && g.limit.modelTried && !g.limit.movedTo && g.modelMoveError) && limits.waits(g);
  const strandedIn = (g, place) => [`${g.name} could not switch to a backup model`,
    `${g.modelMoveError} ${place} waits at its usage limit, and goes on by itself when the main model has room. You can try the switch on its page.`];
  /**
   * When a safety check stopped an agent and the map has nothing more to try: { key, title, detail, stopped }, or null. chooses: whether the player
   * can give it another model. stopped: what the call offers: another model, and to go back to before the last message.
   */
  function checkedStop({ status, safety: stop }, name, chooses) {
    if (status !== "error" || !stop?.on) return null;
    const by = stop.stops.map(model), last = model(stop.model), end = stop.end ?? "none", on = stop.movedTo ? model(stop.movedTo) : null;
    const ways = [chooses && "choose another one", canGoBack(stop.model) && "go back to before the last message"].filter(Boolean);
    const next = ways.length ? `You can ${ways.join(", or ")}.` : "Write to it if it should try again.";
    return { key: `safety:${stop.call}:${end}`, stopped: { name, models: chooses, back: end !== "lost" && canGoBack(stop.model) },
      title: by.length > 1 ? `The safety checks of ${by.length} models stopped ${name}` : `A safety check stopped ${name}`, detail: {
      both: `${by.length > 1 ? `First ${by[0]}'s automatic check stopped the turn, then ${last}'s` : `${last}'s automatic check stopped the turn, also after a change of model`}. ${RIGHT} The map tries no further model by itself. ${next}`,
      none: `${last}'s automatic check stopped the turn, and there is no other listed model to go on with. ${RIGHT} ${next}`,
      failed: `${last}'s automatic check stopped the turn, and the map could not switch to another model. ${RIGHT} ${next}`,
      lost: `${last}'s automatic check stopped the turn. ${RIGHT} The map switched to ${on}, but nothing moves. Look at the conversation, then send a message.`,
    }[end] };
  }
  /** Names the call about that, so that one the player has seen stays away and a new one does not. */
  const callFor = ({ limit }) => limit.call + ":" + limit.off;

  return function attention() {
    const items = [];
    /** Reports the player had not read when a message of theirs overtook them. */
    const missed = (lead, where) => {
      for (const call of lead.missed ?? [])
        if (!items.some((i) => i.id === call.id)) items.push({ ...call, type: "report", earlier: true, ...where, agentId: lead.id });
    };
    const preparedPlaces = new Map(s.finds.flatMap((f) => f.founding ? [[f.founding.id, f.id]] : []));
    const add = (type, id, title, detail, when, more) => {
      const findId = preparedPlaces.get(more?.townId);
      items.push({ id: type + ":" + id, type, title, detail, at: when, ...(findId && { findId }), ...more });
    };
    const ask = (agent, name, where) => {
      if (agent.gap && agent.direct !== false) // what a worker asks is not for the player
        add("error", "decision-gap:" + agent.id + ":" + agent.gap.at, `Some decisions from ${name} may be missing`,
          "Agent Civ could not read the conversation back to where it had stopped. It goes on from the newest words and tries again. Answers to older questions wait until then.",
          agent.gap.at, { ...where, agentId: agent.id });
      for (const p of agent.permissions)
        add("permission", agent.id + ":" + p.id, name + (isAskTool(p.tool) ? " asks you something" : " asks permission"),
          p.description ? p.tool + ": " + p.description : p.tool + ". Open it in Paseo for the details.",
          Date.parse(agent.updatedAt) || now(), { ...where, agentId: agent.id });
    };
    const trouble = (agent, lost, failed, where, name = agent.name) => {
      if (safety.waits(agent)) return;
      const stop = checkedStop(agent, name, !where.advisorId && !where.unitId);
      if (stop) add("error", agent.id + ":" + stop.key, stop.title, stop.detail, agent.safety.at, { ...where, agentId: agent.id, stopped: stop.stopped });
      else if (["error", "gone"].includes(agent.status) && !limits.waits(agent) && !isPaused(agent))
        add("error", agent.id + ":" + (staysFor(agent) ? callFor(agent) : agent.troubleAt), agent.status === "gone" ? lost : failed,
          agent.status === "gone" ? "Its agent was archived in Paseo." : staysFor(agent) ?? "Open the conversation, then send it a message to continue.",
          agent.troubleAt, { ...where, agentId: agent.id });
    };
    const hidden = (agent, name, where) => {
      const isKnown = agent.status === "error" && !limits.waits(agent) && !safety.waits(agent); // to have failed, and that has its own call
      if (now() - agent.unseen > UNSEEN_MS && !isKnown)
        add("error", agent.id + ":unseen:" + agent.unseen, name + " cannot be looked at",
          "Its conversation has been unreadable for more than an hour, so the map cannot tell whether its work is done. Look at it in Paseo.",
          agent.unseen, { ...where, agentId: agent.id });
    };
    for (const town of settlements()) {
      const g = town.governor, where = { townId: town.id };
      const prior = town.resited;
      if (prior) add("report", `site:${town.id}:${prior.at}`, "Town site changed",
        `${town.name}'s site changed from (${prior.q},${prior.r}) to (${town.q},${town.r}) because the original site was no longer free.`,
        prior.at, { notice: "site" });
      ask(g, town.name, where);
      const offer = offeredModel(town);
      if (offer) add("error", `model:${g.id}:${offer.model}:${offer.at}`, offer.unknown ? `Try ${model(offer.model)} for ${town.name}?` : `${model(offer.model)} has room for ${town.name}`,
        (offer.unknown ? "The map could not check its quota. " : "") + "This model needs a handover. Review the change before starting it.",
        offer.at, { ...where, agentId: g.id, modelOffer: offer.model });
      for (const a of workers(town)) {
        ask(a, a.title + " (" + town.name + ")", where);
        hidden(a, a.title + " (" + town.name + ")", where);
        // Other errors of a worker are for its governor. This one was to be left to the map.
        if (staysFor(a)) add("error", a.id + ":" + callFor(a), a.title + " (" + town.name + ") has stopped at its usage limit", staysFor(a), a.limit.at, { ...where, agentId: a.id });
      }
      if (isStranded(g)) add("error", `model-move:${g.id}:${g.limit.id}`, ...strandedIn(g, town.name), g.limit.at, { ...where, agentId: g.id });
      trouble(g, town.name + " has lost its governor", "The governor of " + town.name + " hit an error", where);
      hidden(g, "The governor of " + town.name, where);
      const wish = wishOf(g);
      if (wish) add("maybe", g.id + ":" + wish.key, town.name + " may be asking you something", wish.text, wish.at, { ...where, agentId: g.id, key: wish.key, more: wish.more });
      const delegating = g.delegating && workers(town).some(isOut);
      // A governor who only answered another town owes the player nothing.
      const neighborly = g.toNeighbor && !due(g);
      if (s.towns.includes(town) && g.status === "idle" && g.report && !delegating && !neighborly && wish?.key !== g.reportKey && !isShownOnCard(g, g.reportKey))
        add("report", g.id + ":" + g.reportKey, town.name + " has a report", opening(letterOf(g).text), g.reportAt, { townId: town.id, agentId: g.id });
      missed(g, { ...where, title: town.name + " has a report" }); // it may have had another name then
      for (const old of town.formerGovernors ?? []) {
        if (old.left) add("report", `former:${old.id}`, `${old.name} left you something to read`,
          `Open the former governor's conversation for ${town.name}.`, old.leftAt, { ...where, agentId: old.id, former: true });
      }
    }
    // One call for all governors who have no model left, however many run out while it lasts. They still go on by themselves.
    const none = withoutRoom(), short = new Set(none?.towns.map((t) => t.governor.limit?.pool)), listed = new Set([...settlements(), ...chancellor.seats()].filter((t) => t.backupModels?.length).map((t) => t.governor));
    if (none?.since) {
      const { towns: [town, ...others], models } = none, names = models.map(model);
      add("error", "no-room:" + none.since, `No listed model has room for ${others.length ? `${others.length + 1} governors` : town.name}`,
        `${names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0]} ${names.length > 1 ? "are" : "is"} used up. ${others.length ? "They go" : `${town.governor.name} goes`} on without you, on the first model that has room again.`,
        none.since, { ...(town.role ? { chancellor: true } : { townId: town.id }), agentId: town.governor.id, goesOn: none.goesOn });
    }
    // And one for each whose other models are left out because of a safety check. Seen once, it stays away, also at the next limit.
    const kept = keptWaiting();
    for (const { agent: a, model: own, avoided, at, goesOn } of kept) {
      const town = settlements().find((t) => t.governor === a), advisor = advisors.of(a), names = avoided.map(model).join(" and "), many = avoided.length > 1;
      add("error", `avoided:${a.id}:${at}`, `${town?.name ?? a.name} waits for ${model(own)}`, `Its accounts are used up. The map leaves ${names} out, because ${many ? "their safety checks" : "its safety check"} stopped ${a.name} earlier in this conversation. ` +
        (advisor ? "" : `If it can't wait, add another backup${many ? "" : `, or switch to ${names} yourself`}.`), a.limit.at,
      { ...(advisor ? { advisorId: advisor.id } : town ? { townId: town.id } : { chancellor: true }), agentId: a.id, goesOn });
    }
    // And one for all others who wait for the same accounts, when nobody knows how long.
    const blocked = everyone().filter((a) => limits.waits(a) && a.limit.blocked && !listed.has(a) && !kept.some((one) => one.agent === a) && !short.has(a.limit.pool)).sort((a, b) => a.limit.at - b.limit.at);
    for (const [n, a] of blocked.entries()) {
      if (blocked.findIndex((other) => other.limit.pool === a.limit.pool) !== n) continue;
      const { length } = blocked.filter((other) => other.limit.pool === a.limit.pool), town = settlements().find((t) => t.governor === a) ?? townOf(a.town), advisor = advisors.whose(a);
      add("error", "blocked:" + a.limit.id, "No account has room for " + a.provider,
        `${length === 1 ? "One agent waits" : length + " agents wait"}, and nobody knows when an account will be free. As soon as one is, they go on by themselves. To help them, sign in to an account again or add one.`,
        a.limit.at, advisor ? { advisorId: advisor.id } : { ...(town && { townId: town.id }), agentId: a.id });
    }
    for (const c of chancellor.seats()) {
      const g = c.governor, name = g.name;
      if (c.failure) add("error", c.id + ":" + c.failure.at, name + " could not start", c.failure.detail, c.failure.at, { chancellor: true });
      // Whoever was directed did not hear of it, and he does not notice by himself.
      const lost = directions.lost();
      for (const { d, t } of lost) add("error", lostCall(c, d, t), t.state === "unsure" ? `Did ${name}'s direction reach ${t.name}?` : `${name}'s direction did not reach ${t.name}`,
        `Number ${d.n}${t.why ? ": " + t.why.replace(/\.$/, "") : ""}. It is not sent again by itself. Tell ${name} if it still matters.`, d.at, { chancellor: true, ...(g.id && { agentId: g.id }) });
      if (!g.id) continue;
      for (const b of directions.brakes()) add("error", `often:${g.id}:${b.id}:${b.at}`, `${name} and ${b.name} keep waking each other`,
        `Ten times within an hour, without a word from you. The map holds ${name}'s next direction to ${b.name} back. Write to one of them, and it goes out. Otherwise it waits until it has been quieter.`, b.at, { chancellor: true, agentId: g.id });
      const where = { chancellor: true }, offer = offeredModel(c), wish = wishOf(g);
      ask(g, name, where);
      if (offer) add("error", `model:${g.id}:${offer.model}:${offer.at}`, offer.unknown ? `Try ${model(offer.model)} for ${name}?` : `${model(offer.model)} has room for ${name}`,
        (offer.unknown ? "The map could not check its quota. " : "") + "This model needs a handover. Review the change before starting it.", offer.at, { ...where, agentId: g.id, modelOffer: offer.model });
      if (isStranded(g)) add("error", `model-move:${g.id}:${g.limit.id}`, ...strandedIn(g, "The chancellor"), g.limit.at, { ...where, agentId: g.id });
      trouble(g, `Your chancellor ${name} is gone`, name + " hit an error", where);
      hidden(g, name, where);
      if (wish) add("maybe", g.id + ":" + wish.key, name + " may be asking you something", wish.text, wish.at, { ...where, agentId: g.id, key: wish.key, more: wish.more });
      // What he does with governors is not for the player, unless they asked for something.
      if (g.status === "idle" && g.report && (!g.toNeighbor || due(g)) && wish?.key !== g.reportKey && !isShownOnCard(g, g.reportKey))
        add("report", g.id + ":" + g.reportKey, name + " has a report", opening(letterOf(g).text), g.reportAt, { ...where, agentId: g.id });
      missed(g, where);
      for (const old of c.formerGovernors) if (old.left) add("report", `former:${old.id}`, `${old.name} left you something to read`, "Open the conversation with your former chancellor.", old.leftAt, { ...where, agentId: old.id, former: true });
    }
    if (s.officeEnded) {
      const { at, name } = s.officeEnded, left = s.officeEnded.left.filter((l) => !l.leaving), who = new Set(left.map((l) => l.by ?? name));
      if (left.length) add("report", "office:" + at, `${left.length === 1 ? "A direction" : left.length + " directions"} of ${who.size > 1 ? "former chancellors" : [...who][0]} ${left.some((l) => l.unsure) ? "may not have arrived" : "did not go out"}`,
        "The office ended first. " + left.map((l) => `To ${l.to}${l.unsure ? ", and nobody knows whether it arrived" : ""}: “${l.text}”`).join(" "), at, { notice: "office", ended: true });
    }
    for (const a of advisors.active()) {
      const g = a.agent, where = { advisorId: a.id };
      if (a.failure) add("error", a.id + ":" + a.failure.at, g.name + " could not start", a.failure.detail, a.failure.at, where);
      for (const call of advisors.calls(a)) add("error", call.key, call.title, call.detail, call.at, where);
      if (!g.id) continue;
      ask(g, g.name, where);
      trouble(g, "Your advisor " + g.name + " is gone", g.name + " hit an error", where);
      hidden(g, g.name, where);
      const wish = wishOf(g);
      if (wish) add("maybe", g.id + ":" + wish.key, g.name + " may be asking you something", wish.text, wish.at, { ...where, agentId: g.id, key: wish.key, more: wish.more });
      // What it does with governors and visits is not for the player, unless they asked for something.
      if (g.status === "idle" && g.report && (!g.toNeighbor || due(g)) && wish?.key !== g.reportKey && !isShownOnCard(g, g.reportKey))
        add("report", g.id + ":" + g.reportKey, g.name + " has a report", opening(letterOf(g).text), g.reportAt, { ...where, agentId: g.id });
      missed(g, where);
    }
    let prepared = 0, firstPrepared;
    for (let i = s.preparedSeen ?? 0; i < s.prepared.length; i++) {
      const find = s.finds.find((f) => f.id === s.prepared[i].id);
      if (find) {
        firstPrepared ??= find.at;
        prepared++;
      }
    }
    if (prepared) add("report", `prepared:${s.prepared.length}`, "Prepared towns",
      `${prepared} ${prepared === 1 ? "town is" : "towns are"} ready to look over.`, firstPrepared, { prepared: true });
    for (const f of s.finds) {
      if (!f.prepared) add("report", f.id, "A scout has found " + f.name, f.summary, f.at, { findId: f.id });
      else if (f.founding) {
        const t = f.founding, failure = foundingIssue(t);
        if (failure) add("error", `opening:${t.id}:${t.opening.attempt}`, `${t.name}'s governor has not started`, failure, t.founded, { findId: f.id });
      }
    }
    for (const u of s.units) {
      const where = { unitId: u.id }, a = u.agent;
      if (u.failure) {
        add("error", u.id + ":" + u.failure.at, u.failure.title, u.failure.detail, u.failure.at, where);
        continue;
      }
      if (a?.id) {
        ask(a, "A scout", where);
        hidden(a, "A scout", where);
        if (u.study || a.status === "error") trouble(a, "A scout was lost on the way", "A scout ran into an error", where, "a scout");
        // Quiet without notes: it needs to know something, or it was stopped.
        if (a.status === "idle" && a.report && !a.delegating && (u.study ? !u.study.done : due(a)) && !isShownOnCard(a, a.reportKey))
          add("report", a.id + ":" + a.reportKey, u.study ? "A scout has a question" : "A scout has an answer", opening(letterOf(a).text), a.reportAt, { ...where, agentId: a.id });
        missed(a, where);
      }
      if (u.founding || u.study || u.asleep || rules.travelling(u)) continue;
      const origin = s.towns.find((t) => t.id === u.fromTown);
      add("unit", u.id + ":" + u.movedAt, "A " + u.type + " needs orders",
        u.stuck ? "Nothing left to explore from here" : origin ? "Trained in " + origin.name : "Waiting on the open land", u.movedAt, { unitId: u.id });
    }
    for (const m of replies.calls().filter((m) => !isNote(m.id) || m.state === "old")) {
      const town = townOf(m.town), u = s.units.find((u) => u.id === m.to || u.agent?.id === m.to);
      const directed = Boolean(m.body?.note?.direction);
      const what = directed ? "direction" : m.id.startsWith("approvalnote") ? "answer to a request" : m.id.startsWith("limitnote") ? "note about stopped workers" : isCheckNote(m.id) ? "check of rules" : isNote(m.id) ? "advisor letter" : WRITTEN[m.path], name = addressee(m);
      const [title, detail] = {
        refused: [`Your ${what} for ${name} was not delivered`, m.reason + "."],
        unsure: [`Did your ${what} reach ${name}?`, "Paseo cannot say. Look at the conversation, then decide."],
        old: [`Does ${directed ? "your chancellor's" : "your"} ${what} for ${name} still hold?`, m.reason + ". Send it or discard it."],
      }[m.state];
      add("error", m.id, title, detail, m.at, { ...(town && { townId: town.id }), ...(u && { unitId: u.id }), messageId: m.id });
    }
    const damaged = messages.damaged();
    if (damaged) add("error", "damaged:" + damaged.name, "Your waiting messages could not be read",
      `Messages that had not gone out are in the file ${damaged.name}, next to the saved world. The app began a new list, and will not send them by itself.`,
      damaged.at, { notice: true });
    return items.filter((i) => !s.acks.includes(i.id)) // towns before advisors, where it is equally pressing
      .sort((a, b) => URGENCY.indexOf(a.type) - URGENCY.indexOf(b.type) || Boolean(a.advisorId) - Boolean(b.advisorId) || a.at - b.at);
  };
}
