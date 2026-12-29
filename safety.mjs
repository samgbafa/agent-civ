// Agents whose turn a provider's automatic safety check stopped. A governor, the chancellor or an advisor goes on with another listed
// model, once, with its whole conversation. Nothing is reworded, and nothing is tried twice. Limits of an account are something else,
// see limits.mjs, which also reads the conversations for this. docs/CONTRACT.md, "Safety stops", tells the rest.
import { isSafetyStop } from "./public/hud/said.js";
import { digest } from "./text.mjs";

const MINUTE = 60_000;
const STEP_MS = MINUTE; // before the note is tried again
const LOST_MS = 10 * MINUTE; // who still stands there this long after the note needs the player
const REFUSALS = 3; // in a row, from Paseo

const STOPPED = "[Map] Your model's automatic safety check stopped your last turn.";
/** Whether a message is that note. Then the player has not said it, and the agent is still in the turn that it had begun. */
export const isSafetyNote = (text) => text.startsWith(STOPPED);
/** What an agent hears once it is on another model. by, to: the names of both. governs: whether it has workers. moved: it runs in another program now, and what follows tells it where to read. */
export const safetyNote = ({ by, to, governs, moved = false }) => `${STOPPED} It was the check of ${by}, and it says nothing about whether your work is right. ` +
  `You are on ${to} now${moved ? "" : ", and your conversation is as it was"}. Go on where you left off. First look at what was cut short, because it may have finished, or half finished, ` +
  `and catch up on the messages${governs ? " and the news of your workers" : ""} that came in meanwhile. This is no new order and approves nothing. What waits for the player still waits.`;

/** Whether a message is what Paseo writes for such a stop. */
export const isCheck = (m) => m.role === "assistant" && isSafetyStop(m.text);
/** Whether it is still open how the agent goes on: no turn has gone through since. */
export const isOpen = (stop) => Boolean(stop) && !stop.through;

/**
 * Notes a stop on an agent, as `safety`. Versions that don't know it leave it alone.
 *
 * - on: whether it stands there now. through: a whole turn has gone through since, so nothing here counts any more.
 * - id: names this stop and the note that follows it. place: where it stands in the conversation, see placeOf in limits.mjs.
 *   error: names the words of the error. version: what Paseo said when it was read. model: whose check it was. at: when.
 * - moves: how often it got another model in this row. A row is what comes before a turn has gone through: Paseo can wake an agent
 *   that stands there, and it stops again. After one move, the next stop is the player's.
 * - stops: the models that stopped it in this row. movedTo: the one it has now. sentAt: when it got the note.
 * - end: why the map does nothing more: "both" (the second model stopped it too), "none" (no other model can take over), "failed"
 *   (Paseo did not change the model) or "lost" (it has another model, and does not go on). call: names the call to the player, one for
 *   each row, until they write to it.
 * - back: the player took it back to before the last message. Paseo says "error" until its next turn, as of this version of the row.
 * - cwd: where Paseo has the agent. heard: for a worker, whose model the map leaves alone: its governor has the note about this row.
 *
 * `avoid` on the agent lists the models that stopped it in this conversation, [{ model, at }], for as long as it holds its office.
 */
export function noteStop(agent, row, { place, text }, now) {
  const was = agent.safety, id = digest("safety", row.id, place.by ?? "", String(place.nth)), error = digest(text);
  // After a move, the very words of the model before are its stop, even if Paseo calls the message before them something else by now.
  if (was?.id === id || (isOpen(was) && was.movedTo && was.error === error)) return void Object.assign(was, { on: true, place, version: row.updatedAt });
  // Somebody in Paseo can have given it the second model.
  const inRow = isOpen(was), model = row.provider, before = inRow ? was.stops.filter((one) => one !== model) : [], moves = inRow ? Math.max(was.moves, before.length) : 0, at = Math.min(Date.parse(row.updatedAt) || now, now);
  agent.safety = {
    on: true, id, place, error, version: row.updatedAt, model, at, moves, stops: [...before, model],
    end: moves ? "both" : inRow ? was.end : null, call: inRow && !(agent.playerAt > was.at) ? was.call : id, cwd: row.cwd ?? null, heard: inRow && Boolean(was.heard),
  };
  if (moves) for (const one of agent.safety.stops) remember(agent, one, at);
}
export const avoids = (agent, model) => Boolean(agent.avoid?.some((one) => one.model === model));
function remember(agent, model, at) {
  if (!avoids(agent, model)) agent.avoid = [...(agent.avoid ?? []), { model, at }];
}
/** The player has chosen this model for it, so they want it there. */
export function forgive(agent, model) {
  if (avoids(agent, model)) agent.avoid = agent.avoid.filter((one) => one.model !== model);
}

/**
 * @param {{now:()=>number, active:boolean, seated:(agent:object)=>boolean}} options active: whether agents go on by themselves here, as in
 * limits.mjs. seated: whether the map may change the agent's model at all.
 */
export function openSafety({ now, active, seated }) {
  /** Whether the map is still at it: looks for a model with room, or has the note on its way. */
  const waits = (agent) => active && Boolean(agent.safety?.on) && !agent.safety.end && seated(agent);
  return {
    waits,
    /** Whether a message has to wait. What the map writes by itself would only be stopped too. The player's words go out once the map has nothing more to try. */
    holds: (agent, { body }) => active && Boolean(agent?.safety?.on) && !agent.safety.sentAt && body?.resumes !== agent.safety.id && (Boolean(body?.note || body?.completes) || waits(agent)),
    /** The agent has another model now. The one before stopped it. */
    moved(agent, model) {
      const { safety: stop } = agent;
      remember(agent, stop.model, stop.at);
      Object.assign(stop, { moves: stop.moves + 1, movedTo: model, end: null, sentAt: null, earliest: now() });
      for (const old of ["noRoom", "heldUp", "failed", "fails", "moveAfter"]) delete stop[old];
    },
    /** Those that have another model and don't know it yet. */
    untold: (agents) => agents.filter((a) => waits(a) && a.safety.movedTo && !a.safety.sentAt && now() >= a.safety.earliest),
    /** Whether an agent still stands where the note with this ID belongs. */
    awaits: (agent, id) => waits(agent) && agent.safety.id === id && Boolean(agent.safety.movedTo) && !agent.safety.sentAt,
    /** Whether this ID names the note for this agent's stop. Then it has it now. */
    told({ safety: stop }, id) {
      if (stop?.id !== id) return false;
      stop.sentAt ??= now();
      return true;
    },
    /** The note did not reach its agent, see `returned` in limits.mjs. */
    returned({ safety: stop }, id, why) {
      if (stop?.id !== id || stop.sentAt) return;
      stop.earliest = now() + STEP_MS;
      if (why === "unsure" || (why === "refused" && (stop.fails = (stop.fails ?? 0) + 1) >= REFUSALS)) stop.end = "lost";
    },
    /** The player took it back to before its last message, so what stopped it is not in the conversation. version: as in noteStop. */
    tookBack({ safety: stop }, version) {
      Object.assign(stop, { on: false, through: true, back: version });
    },
    /** What time and place alone decide: it got the note and still stands there, or the map cannot change its model at all. */
    settle(agent) {
      const { safety: stop } = agent;
      if (!active || !stop?.on || stop.end) return;
      if (stop.sentAt && now() - stop.sentAt > LOST_MS) stop.end = "lost";
      else if (!seated(agent)) stop.end = "none";
    },
  };
}
