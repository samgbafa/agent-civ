// Reads the conversations of the agents and notes what the app needs of them: reports, questions, what the player has not read,
// when things were said, messages between towns. It writes to no agent. docs/CONTRACT.md tells how it finds its place again.
import { accessWarning } from "./advising.mjs";
import { forPlayer, forWish, isNote } from "./advisors.mjs";
import { wishIn } from "./asking.mjs";
import * as paseo from "./bridge.mjs";
import { isStillNeeded } from "./cards.mjs";
import { ASKS, HANDS, WORKER_GUIDELINE, withoutAsking } from "./charter.mjs";
import { isCheckNote } from "./checking.mjs";
import { APPROVE, afterwards, isOnCards, readDecisions } from "./decisions.mjs";
import { letterFor, lineOf } from "./elsewhere.mjs";
import { handoverText, isHandover } from "./handovers.mjs";
import { isFullText, limitOf } from "./limits.mjs";
import { transcriptTo } from "./paseo-history.mjs";
import { apart } from "./public/files.js";
import { choiceName, isNote as isBrief, isSafetyStop, isShown, lastWords, stopOf } from "./public/hud/said.js";
import { TRAIL, placeOf, trailOf } from "./reading.mjs";
import { digest, firstLine, shorten, time } from "./text.mjs";

const BUSY_READ_MS = 20_000; // how often a transcript is read while its agent works
const MAX_GAP_WAIT_MS = 600_000; // at most this long until it tries again to read what it could not reach
const MAX_TRADES = 200;
const MAX_SEEN = 5000;
const MAX_TIMES = 60; // as many as a conversation shows
/** Why an answer to a question waits. */
export const TOO_FAR = "Agent Civ cannot read the conversation back to this question yet, and something may have been said after it";
export const NOT_THERE = "The conversation does not show this question any more, so nobody can tell what was said after it. Write in the conversation instead, or put it aside";
export const sentWords = (said) => said.slice(-MAX_TIMES).filter((m) =>
  m.role === "assistant" && isShown(m.text) && !limitOf(m.text) && !isSafetyStop(m.text)).map((m) => m.key);

/** The most recent moment the clock showed HH:MM:SSZ. */
function lastTime(clock, now) {
  const today = Date.parse(new Date(now).toISOString().slice(0, 11) + clock);
  return today > now + 60_000 ? today - 86_400_000 : today;
}

/** s: the world. chancellor, directions: his office, and what he directs. The rest is what game.mjs knows of it. */
export function openListening({ s, now, log, uploads, reports, desk, advisors, messages, settlements, leads, townOf, callOf, chancellor, directions, telegram }) {
  /** Whether this agent governs that town, or is the chancellor. He is read like a governor, only that there is no town. */
  const governs = (lead, town) => Boolean(lead) && (town?.governor === lead || lead === chancellor.office()?.governor);
  const readAt = new Map(); // agent ID -> when its transcript was last read, by this run of the app
  const heardAt = new Map(); // agent ID -> until when nothing it said has been missed, by this run of the app

  /**
   * Notes when something last happened in a conversation: `at` when somebody said something or the agent did, `saidAt` when
   * somebody said something. Paseo's own time also moves without either. The words count, not their IDs, which can change.
   */
  function stir(agent, row, { messages: all, deeds = [] }) {
    const words = (m) => m.role === "assistant" ? lineOf(m.text, { growing: m.growing && row.status === "running", closes: closesOf(row.id) }) : withoutAsking(m.text);
    if (!s.agents[row.id]) agent.line = lastWords(forDesk(agent, all).map((m) => ({ ...m, text: handoverText(words(m), m.role) })), (mark) => settledBy(mark, row.id)) ?? agent.line;
    const said = withoutStops(all).filter((m) => !m.byMap), last = said.at(-1), deed = deeds.at(-1), was = agent.stirred;
    if (!last && !deed) return;
    const print = digest(last?.role, last?.text), work = digest(deed?.key, deed?.status, last?.after);
    if (was?.words === print && was.work === work) return;
    // On the first look, a report that is still the last word has its time already.
    const first = !was && row.status !== "running" && last?.key === agent.reportKey && agent.reportAt;
    const at = first || Math.max(was?.at ?? 0, Math.min(time(row.updatedAt, now()), now()));
    agent.stirred = { words: print, work, at, saidAt: was?.words === print ? was.saidAt : at };
  }
  const closesOf = (agentId) => (words) => desk.closes(agentId, words);
  /** The player's own words in the message that took an answer or a comment to an agent. */
  function settledBy(mark, agentId) {
    const comment = desk.remarkText(mark, agentId);
    if (comment) return apart(comment).words;
    for (const { answer, options } of s.decisions) {
      if (answer?.messageId === mark) return [choiceName(options.find((o) => o.id === answer.option)?.label), apart(answer.text ?? "").words].filter(Boolean).join(". ");
    }
    return null;
  }
  /** The same for the page, with the last words. Null until the conversation has been read. */
  const stirredAt = ({ stirred, line }) => ({ lastAt: stirred?.at ?? null, saidAt: stirred?.saidAt ?? null, ...(line && { line }) });

  /** Reads a transcript: a lead's for its report, a town's agents for messages from other towns. */
  async function read(row, lead, town, answers) {
    const version = row.updatedAt + " " + row.status;
    // A plan may have been settled while another version of the app ran, so a lead is read once whatever was noted.
    // readUp is how this version notes it: the one before may have read on, but it sees no decisions.
    const agent = lead ?? s.agents[row.id], fresh = Boolean(answers), gap = agent?.gap;
    const back = gap && (fresh || now() >= gap.next); // tries again to reach what it could not
    if (!fresh && !back && s.reads[row.id] === version && (!agent || agent.readUp === version) && (!lead || readAt.has(row.id))) return void (lead && heardAt.set(row.id, now()));
    if (!fresh && row.status === "running" && now() - (readAt.get(row.id) ?? -Infinity) < BUSY_READ_MS) return;
    const trail = agent && (agent.trail ?? (agent.readTo ? [[agent.readTo]] : null));
    const relay = lead === chancellor.office()?.governor && telegram?.pending(row.id);
    const relayAtRest = () => !["running", "waiting", "error"].includes(row.status);
    const relayInSight = (all) => !relay || telegram.inSight(row.id, all, relayAtRest());
    const reaches = (all) => {
      const said = withoutStops(all);
      return relayInSight(all) && (!agent || (placeIn(said, trail) !== null && (!back || placeIn(said, gap.trail) !== null) && advisors.inSight(lead, said) && desk.inSight(row.id, forDesk(lead, said), fresh || back)));
    };
    let window;
    const readingCutoff = lead?.readingCutoff;
    try {
      window = await paseo.readBack(row.id, uploads.holds, reaches);
    } catch (error) {
      log("transcript", error.message);
      return false;
    }
    // The list that says an agent rests is some seconds old. It may have begun to write since, and half a message makes half a card.
    const sure = row.status === "running" || !agent || !isGrowing(window.messages, trail) || await isAtRest(row);
    if (!sure) row = { ...row, status: "running" };
    if (town ? !settlements().includes(town) : !leads().includes(lead)) return false;
    const advisor = advisors.of(lead);
    if (advisor && (!advisor.verified || lead.status === "gone" || advisor.retiring)) return false;
    let relayMissing = false;
    if (relay) {
      // The filtered words-only fallback skips daemon wakes and letters, so it cannot say whose turn it is.
      let timeline = window.near ?? window.messages;
      if (!relayInSight(timeline) && (window.near || window.limited || window.short)) {
        try {
          timeline = await transcriptTo(row.id, uploads.holds, relayInSight);
        } catch {
          try { timeline = await paseo.transcript(row.id, uploads.holds, true); } catch { /* try again next look */ }
        }
      }
      relayMissing = !relayInSight(timeline);
      telegram.hear(row.id, timeline, relayAtRest());
    }
    // What a worker asks is its governor's business, until the player has written to the worker itself. What its governor
    // tells it has a sender. Its first prompt may have none, when the governor started it from the command line.
    const { messages: said, near = said } = window, first = trail && !lead && !agent.direct;
    if (!lead && agent) agent.direct = Boolean(agent.direct) || said.some((m, n) => isPlayer(m) && (m.mark || n > 0 || window.limited));
    // What it answers to a check of its rules is for the map too: the player has a report of that. So is what it writes for a change of model.
    const checked = new Set(said.flatMap((m) => (isCheckNote(m.mark) || (m.byMap && (m.text.startsWith(paseo.MODEL_NOTE) || isFullText(m.text))) ? [m.turn] : [])));
    const toMap = answersMap(agent, said), quiet = (m) => m?.role === "assistant" && (checked.has(m.turn) || (toMap(m) && isOnlyCards(m.text)));
    if (agent) decisionsIn(agent, town, row, window, first && agent.direct ? null : trail);
    if (agent) agent.readUp = version;
    if (agent && said.at(-1)?.turn > 0) {
      if (toMap(said.at(-1))) agent.completing = true;
      else delete agent.completing;
    }
    if (lead) lead.quiet = said.filter(quiet).map((m) => m.key);
    if (governs(lead, town)) {
      const queued = messages.queued(row.id);
      if (queued.length) messages.confirm(queued.filter((id) => said.some((m) => m.mark === id)));
    }
    readAt.set(row.id, now());
    if (sure && !relayMissing) s.reads[row.id] = version;
    else delete s.reads[row.id];
    // Nothing that anybody said could be read, so what is known stays as it is until that works again.
    if (!said.length && agent?.gap) return answers ? TOO_FAR : false;
    if (agent) stir(agent, row, window);
    const last = said.at(-1);
    if (row.status !== "running" && last?.role === "assistant") desk.rested(row.id);
    if (lead) {
      // An older version can confirm a send without recording which rules it taught the governor.
      if (town?.governor === lead && (!lead.knowsStaffing || !lead.knowsHands || !lead.knowsAsks)) {
        for (const m of said) {
          if (!m.mark || m.from) continue;
          for (const passage of m.text.split("\n\n[Map] ").slice(1)) {
            if (passage.includes(WORKER_GUIDELINE)) lead.knowsStaffing = true;
            if (passage.endsWith(HANDS + " This needs no answer.")) lead.knowsHands = true;
            if (passage.includes(ASKS)) lead.knowsAsks = true;
          }
          if (lead.knowsStaffing && lead.knowsHands && lead.knowsAsks) break;
        }
      }
      hear(lead, said);
    }
    if (advisor) advisors.hear(lead, window, row.status === "running", readingCutoff);
    if (lead && row.status !== "running") directions.heard(lead.id, forDesk(lead, near), time(row.updatedAt, now()));
    if (lead && row.status !== "running" && last?.role === "assistant" && !limitOf(last.text) && !isSafetyStop(last.text)) {
      const asked = near.findLast((m) => m.role === "user" && !m.byMap);
      const told = forDesk(lead, said), written = told.findLast((m) => m.turn === last.turn && desk.planIn(lead.id, m.key));
      const warning = advisor && !stopOf(last.text) && accessWarning(advisor.model, advisor.wideReading?.on);
      // The report before stays the one to read.
      if (last.key !== lead.reportKey && (written || !quiet(last))) {
        const report = shorten(handoverText(told.at(-1).text.trim(), "assistant"), 4000);
        Object.assign(lead, { report: report && warning ? report + "\n\n" + warning : report, reportKey: last.key, reportAt: time(row.updatedAt, now()),
          toNeighbor: Boolean(asked?.from) || Boolean(advisor && asked?.mark && isNote(asked.mark)) });
      }
      if (written) lead.report = planReport(written, told) + (warning ? "\n\n" + warning : "");
      if (lead.reportKey === last.key) {
        const letter = letterFor(last.key, handoverText((written ?? told.at(-1)).text.trim(), "assistant"), { closes: closesOf(lead.id) }, written && (afterwards(written, told) ?? ""));
        if (letter) lead.letter = { ...letter, text: [shorten(letter.text, 4000), warning].filter(Boolean).join("\n\n") };
        else delete lead.letter;
      }
      if (written || !quiet(last)) lead.reportPlan = written ? desk.planIn(lead.id, written.key).id : null;
    }
    if (lead) {
      date(lead, said, row.status !== "running" && time(row.updatedAt, now()));
      for (const old of ["plan", "planKey", "last"]) delete lead[old]; // how earlier versions knew
      const finished = said.filter((m) => !(m.growing && row.status === "running") && !quiet(m));
      const wish = advisor ? wishIn(finished.map(forWish)) : governs(lead, town) ? wishIn(finished.filter((m) => !isHandover(m.text))) : null;
      if (wish !== undefined) lead.wish = wish && { ...wish, at: lead.wish?.key === wish.key ? lead.wish.at : lead.times[wish.key] || time(row.updatedAt, now()) };
    }
    if (town) for (const m of near) if (m.from) trade(m, row.id, town);
    if (lead && chancellor.office()) letters(near, row.id, lead);
    if (answers?.some((a) => desk.find(a.id)?.unseen)) return window.limited || agent?.gap ? TOO_FAR : NOT_THERE;
    // Do not send an answer while the text at the end could still revise its terms.
    return row.status !== "running" || (last?.role !== "assistant" && !isGrowing(said, agent?.trail));
  }
  /** Whether more of the agent's last words can follow, as far as the conversation tells. Not when they have been read like this before. */
  function isGrowing(messages, trail) {
    const said = withoutStops(messages), at = said.findIndex((m) => m.growing), place = trail ? placeOf(said, trail) : null;
    return at >= 0 && (place === null || place < at);
  }
  /** Whether nothing has moved an agent since the list was made, so that what was read in between is whole. */
  async function isAtRest({ id, updatedAt }) {
    try {
      const { status, updatedAt: latest } = await paseo.inspect(id);
      return status !== "running" && (latest === null || Date.parse(latest) === Date.parse(updatedAt));
    } catch (error) {
      log("transcript", error.message);
      return false;
    }
  }

  /**
   * Notes which messages of an agent the player can read in its conversation, oldest first, and from where on they are new:
   * `read.key` is the last one that was on a screen to its end, with every one before it.
   */
  function hear(lead, said) {
    lead.spoken = sentWords(said);
    lead.onCards = said.filter((m) => m.role === "assistant" && lead.spoken.includes(m.key) && isOnCards(m.text)).map((m) => m.key);
    if (lead.read) return;
    // From before the map kept this. Older things count as known, but not a report that the player has not dismissed.
    const at = lead.spoken.indexOf(lead.reportKey) - (s.acks.includes(callOf(lead)) ? 0 : 1);
    lead.read = { key: lead.spoken[at] ?? null };
  }
  /** How many messages the player has not read. When the last one they read is gone from the conversation, all of them. What is `quiet` calls for nobody. */
  const unread = ({ spoken = [], read, quiet = [] }) => spoken.slice(spoken.indexOf(read?.key) + 1).filter((key) => !quiet.includes(key)).length;
  /** Whether the player gets to read it on a card, so that the conversation does not have to call for it. */
  const isShownOnCard = (lead, key) => Boolean(lead.onCards?.includes(key) || lead.quiet?.includes(key)) || desk.isReply(lead.id, key);
  /** Tells which messages of a conversation answer the map's note about cards. The turn that it begins in the middle of counts as it did before. */
  function answersMap(agent, messages) {
    const turns = new Set(messages.flatMap((m) => (m.completes ? [m.turn] : [])));
    if (agent?.completing && !turns.size) turns.add(0);
    return (m) => turns.has(m.turn);
  }
  /** Whether such an answer has nothing to read besides its cards. */
  function isOnlyCards(text) {
    const { questions, closings } = readDecisions(text);
    return questions.length + closings.length > 0 || isBrief(text) || isStillNeeded(text);
  }
  const isUnread = (lead, key) => lead.spoken?.indexOf(key) > lead.spoken?.indexOf(lead.read?.key);

  /**
   * Notes when things were said, because Paseo does not tell. What came while nobody looked has no time.
   * @param ended when the agent said the last of them, if that is certain
   */
  function date(lead, said, ended) {
    const times = {}, seen = lead.times ?? {}, fresh = watched(lead) ? now() : 0; // 0: nobody knows any more
    for (const m of said.slice(-MAX_TIMES))
      times[m.key] = seen[m.key] || messages.arrivedAt(m.mark) || (ended && m === said.at(-1) ? ended : m.key in seen ? 0 : fresh);
    lead.times = times;
    heardAt.set(lead.id, now());
  }
  const watched = (lead) => now() - (heardAt.get(lead.id) ?? -Infinity) < 2 * BUSY_READ_MS;

  /**
   * All of a plan, for the panel that shows a report as one text. What the governor said after it comes first, as a quote:
   * that way no code block which the plan leaves open can hide it.
   */
  function planReport(plan, messages) {
    const rest = afterwards(plan, messages);
    return (rest ? "After this plan, the governor wrote:\n\n" + rest.replace(/^/gm, "> ") + "\n\n" : "") + plan.text.trim();
  }

  /** Who asks, to read: "Ada, Governor of Keystone" once the governor has a name, or "Aster, your advisor". */
  function speaker({ agentId, by }) {
    const advisor = advisors.find(by.advisorId)?.agent;
    if (advisor?.id === agentId) return advisor.name + ", your advisor";
    if (chancellor.isHis(agentId)) return chancellor.office().governor.name + ", your chancellor";
    const town = townOf(by.townId), name = town?.governor.id === agentId && town.governor.name;
    return typeof name === "string" && name.trim() ? `${name.trim()}, Governor of ${town.name}` : by.from;
  }
  const asker = (town, u, a, lead) => ({ from: town?.name ?? a?.agent.name ?? (governs(lead) ? lead.name : "A scout"), townId: town?.id ?? null, unitId: u?.id ?? null, ...(a && { advisorId: a.id }) });

  /** What an agent said, as far as it is for the player. The blocks of an advisor are for the app. */
  const forDesk = (lead, messages) => (advisors.of(lead) ? messages.map(forPlayer) : messages);
  /**
   * Reads on in what an agent and the player said, from where the trail ends. lead: also a worker. The questions of a worker
   * count only when the player talks to it. When the place is not to be found, reading starts afresh from the newest
   * words, and what could not be reached is tried again later: { trail, at, tries, next }.
   */
  function decisionsIn(lead, town, row, { messages: transcript, limited, short }, trail) {
    // What an agent says last may still be growing. Until it is whole, it waits, with all that came meanwhile.
    const all = withoutStops(transcript), grows = row.status === "running" && isGrowing(all, trail);
    const said = grows ? all.slice(0, all.findIndex((m) => m.growing)) : all;
    // There were words once, and now there are none, or only tool calls and no way to read on: that is no look at all.
    const blind = short || (Boolean(trail) && !transcript.length);
    if (!said.length && !blind) return;
    const words = forDesk(lead, said), worker = s.agents[row.id] === lead, at = time(row.updatedAt, now()), renamed = [];
    const by = { ...asker(town, s.units.find((u) => u.agent === lead), advisors.of(lead), lead), ...(worker && { from: lead.title }) };
    const site = worker && town?.improvements.find((i) => i.id === lead.improvement && i.order);
    const routing = {
      toMap: answersMap(lead, transcript),
      directs: (m) => chancellor.wasHis(m.from), // whatever he wrote, also without the map, and also when his office has ended since
      byApp: (m) => Boolean(m.mark) && isNote(m.mark),
      workOrder: site ? { id: site.id.slice(5), label: site.order } : null,
      orderOf: (m) => m.mark && messages.wasOrder(m.mark, lead.id)
        ? { id: m.mark, label: shorten(firstLine(m.text.split("\n\n[Map] ", 1)[0]), 80) || "Same order" } : null,
    };
    const gapped = () => { lead.gap ??= { trail, at: now(), tries: 0, next: 0 }; };
    let place = trail && placeOf(all, trail, renamed), again = false;
    if (renamed.length) rename(lead, new Map(renamed));
    // A report asks for nothing, so also a worker can give one that the player never wrote to.
    const since = lead.gap && place !== null && !blind ? placeIn(said, lead.gap.trail) : place;
    reports.read(lead.id, by, words, { from: since === null ? 0 : since + 1, at, again: since === null || since < place });
    if (!worker || lead.direct) {
      if (lead.last?.plan && lead.last.key === lead.reportKey && transcript.at(-1)?.key === lead.reportKey) desk.restorePlan(lead.id, by, transcript, at);
      if (lead.gap && place !== null && !blind) {
        const from = placeIn(said, lead.gap.trail);
        desk.doubt(lead.id); // what lay in the gap can belong to a question that was asked after it began
        if (from !== null) desk.read(lead.id, by, words, { from: from + 1, to: place + 1, at, again: true, limited, whole: !limited, ...routing });
        if (from !== null || !limited) delete lead.gap;
      }
      if (place === null) {
        // On the first look, or when the conversation is another one now, whatever came before the player's last words is
        // old. They may have answered it. A question that is open and still there says better where to begin.
        place = said.findLastIndex(isPlayer);
        if (desk.isRemark(said[place]?.mark, lead.id)) place--; // a comment on the report of a worker: what follows is the reply
        if ((again = Boolean(trail))) {
          desk.doubt(lead.id);
          place = Math.min(place, ...desk.places(lead.id, words));
          if (limited || blind) gapped();
          else delete lead.gap;
        }
      }
      if (blind) gapped();
      desk.read(lead.id, by, words, { from: place + 1, at, again, limited: limited && (again || place < 0), whole: !limited, ...routing });
    } else if (blind) gapped();
    else delete lead.gap;
    if (lead.gap && now() >= lead.gap.next) lead.gap.next = now() + Math.min(MAX_GAP_WAIT_MS, 1000 * 2 ** lead.gap.tries++);
    if (said.length) lead.trail = trailOf(said, worker ? TRAIL : MAX_TIMES);
    delete lead.readTo; // how the version before knew
  }
  const isPlayer = (m) => m.role === "user" && !m.from && !m.byMap && !m.telegram;
  /** What Paseo writes when a turn fails is not the agent's word. */
  const withoutStops = (messages) => messages.filter((m) => m.role !== "assistant" || !stopOf(m.text));
  /** Where to read on: where the trail ends or, without one, at the player's last words. Null when that is not here. */
  function placeIn(said, trail) {
    if (trail) return placeOf(said, trail);
    const at = said.findLastIndex(isPlayer);
    return at < 0 ? null : at;
  }

  /** Paseo has given the messages of a governor or a scout new IDs. What is noted under the old ones goes on under the new. */
  function rename(lead, names) {
    const now = (key) => names.get(key) ?? key;
    for (const field of ["reportKey", "owedAfter"]) if (lead[field]) lead[field] = now(lead[field]);
    if (lead.read) lead.read.key = now(lead.read.key);
    if (lead.wish) lead.wish.key = now(lead.wish.key);
    if (lead.spoken) lead.spoken = lead.spoken.map(now);
    if (lead.onCards) lead.onCards = lead.onCards.map(now);
    if (lead.quiet) lead.quiet = lead.quiet.map(now);
    desk.rename(lead.id, now, (id) => messages.fate(id) === undefined);
    reports.rename(now);
    if (lead.times) lead.times = Object.fromEntries(Object.entries(lead.times).map(([key, at]) => [now(key), at]));
    const noted = (id) => ["report:", "maybe:"].map((type) => type + lead.id + ":").filter((start) => id.startsWith(start)).map((start) => start + now(id.slice(start.length)))[0] ?? id;
    s.acks = s.acks.map(noted);
    for (const call of lead.missed ?? []) call.id = noted(call.id);
  }
  /** Whether the latest report is a plan that waits, so that a button with the report is enough. */
  const planOf = (lead) => {
    const d = lead.reportPlan && desk.find(lead.reportPlan);
    return Boolean(d) && d.state === "open" && d.options.some((o) => o.id === APPROVE);
  };

  /** Who wrote to an agent, by an ID that may be cut short: { town, name }, a governor's or a worker's, or { town, advisor, name }. */
  function senderOf(from, to) {
    const advisor = advisors.writer(from, to);
    if (advisor) return advisor;
    if (chancellor.isHis(from) && !to.startsWith(from)) return { town: null, chancellor: true, name: [chancellor.office().governor, ...chancellor.office().formerGovernors].find((g) => g.id?.startsWith(from)).name };
    const sender = (id) => id && id !== to && id.startsWith(from);
    const town = settlements().find((t) => sender(t.governor.id) || t.formerGovernors?.some((g) => sender(g.id)));
    const fromGovernor = town?.formerGovernors?.find((g) => sender(g.id)) ?? town?.governor;
    const agent = !town && Object.values(s.agents).find((a) => sender(a.id));
    return { town: town?.id ?? agent?.town ?? null, name: fromGovernor?.name ?? agent?.title ?? "Another agent" };
  }

  // The same message can come back under another key after Paseo restarts.
  const letterId = (message, to) => digest(message.from.slice(0, 8), to, message.clock ?? message.key, message.text);
  /** Notes what the chancellor and others wrote to each other without the map. On the first look at a conversation nobody can tell how old that is, so it counts for nothing. */
  function letters(messages, to, lead) {
    const his = lead === chancellor.office().governor, first = !lead.lettersRead, own = settlements().find((t) => t.governor === lead)?.id ?? advisors.of(lead)?.id;
    // A worker's letters are not its governor's, and a visit's not its advisor's.
    const leadBy = (id) => settlements().find((t) => [t.governor, ...(t.formerGovernors ?? [])].some((g) => g.id?.startsWith(id)))?.id ?? advisors.writer(id, to)?.advisor;
    for (const m of messages) if (m.from && !(m.mark && isNote(m.mark))) {
      const from = !his && chancellor.isHis(m.from) ? own : his && leadBy(m.from), id = from && "letter" + letterId(m, to);
      if (!from || s.seen.includes(id)) continue;
      s.seen = [...s.seen, id].slice(-MAX_SEEN);
      if (!first) directions.letter(from, m.clock ? lastTime(m.clock, now()) : now());
    }
    lead.lettersRead = true;
  }

  function trade(message, to, town) {
    const from = senderOf(message.from, to).town;
    if (!from || from === town.id) return;
    const id = letterId(message, to);
    if (s.seen.includes(id)) return;
    s.seen = [...s.seen, id].slice(-MAX_SEEN);
    s.trades.push({
      id, from, to: town.id, at: message.clock ? lastTime(message.clock, now()) : now(), text: shorten(message.text.trim(), 600),
    });
    s.trades = s.trades.sort((a, b) => a.at - b.at).slice(-MAX_TRADES);
  }

  return { asker, date, decisionsIn, hear, isShownOnCard, isUnread, planOf, read, senderOf, speaker, stirredAt, unread, watched };
}
