// Moves a governor to a model in another program, like from Gemini 4 Neon to OMP, and back. Paseo keeps the agent: its ID, its
// conversation, its workers and whoever wants to hear from it. But the new program starts with an empty head. So the governor
// writes down what is open before, or the map takes it from the conversation when it can't, and the first message names that file.
import * as paseo from "./bridge.mjs";
import { MODEL_NOTE } from "./bridge.mjs";
import { briefed, token } from "./handovers.mjs";
import { goOn } from "./limits.mjs";
import { reach } from "./paseo-line.mjs";
import { safetyNote } from "./safety.mjs";

const WAIT_MS = 180_000; // for a report, and for a switch whose answer got lost
const CHANGE_MS = 90_000; // Paseo answers once the new program has begun its first turn
const TELLS = 5; // attempts to tell a governor that Paseo has moved without its first message
const BUSY = ["starting", "working", "waiting"];

const connect = (signal) => reach(signal, { client: "programs", capabilities: { all_providers: true }, permissions: ["workspace.read", "workspace.write"], longest: 4 * 1024 * 1024 });
/** Whether this Paseo can do that at all. */
export async function canChange() {
  const line = new AbortController();
  try { return Boolean((await connect(line.signal)).features.providerSwitching); } catch { return false; } finally { line.abort(); }
}
/**
 * Asks Paseo to move an agent, with its first message there. The same messageId is taken once, however often it is asked.
 * "unavailable": this Paseo can't, or is not there. "busy": it is at work, or a program of its own still runs. "rejected": Paseo
 * said no, and the agent stays where it is. "unknown": nobody heard the answer, so the agent has to be looked at.
 */
export async function changeProgram(id, { to, text, messageId, mode, thinking }, signal) {
  const line = new AbortController(), stop = () => line.abort();
  signal?.addEventListener("abort", stop, { once: true });
  let asked = false;
  try {
    const daemon = await connect(line.signal);
    if (!daemon.features.providerSwitching) return "unavailable";
    const { agent } = await daemon.request("fetch_agent", { agentId: id });
    if (!agent || agent.id !== id || agent.archivedAt) return "rejected";
    if (agent.activeTurn || agent.nextTurnPending || agent.pendingPermissions?.length || paseo.countedWork(agent) || !["idle", "closed", "error"].includes(agent.status)) return "busy";
    const [provider, ...model] = to.split("/");
    asked = true;
    const { accepted, error } = await daemon.request("agent.provider.switch", {
      agentId: id, provider, model: model.join("/"), modeId: mode, ...(thinking && { thinkingOptionId: thinking }), text, messageId,
    }, undefined, CHANGE_MS);
    if (accepted) return "changed";
    return /agent_request_outcome_unknown/.test(error) ? "unknown" : /is running|pending permission/.test(error) ? "busy" : "rejected";
  } catch {
    return asked ? "unknown" : "unavailable";
  } finally {
    signal?.removeEventListener("abort", stop);
    line.abort();
  }
}

const REMEMBER = (file) => `You run in another program now, so you no longer remember this conversation yourself. You are still the same agent, and your workers report to you as before. First read ${file}: it has your charter, what is open, your workers and the end of the conversation.`;
const askFor = (id, name) => `${MODEL_NOTE}The map moves you to ${name}, which starts without your memory. Do not start or resume anything now. Only write down what you will need there. Begin with the exact line ${token(id, "HANDOVER")}, then list open orders and exactly what was done or still needs doing, each worker and its result, decisions awaiting the player, questions the player has not answered, and promises to others. Mark uncertainties. Then stand by.`;
const arriving = (id, name, file) => `${MODEL_NOTE}You are on ${name} now. ${REMEMBER(file)} This is no order: start and send nothing. Reply with the exact line ${token(id, "HANDOVER")} and nothing else, then wait.`;

/**
 * `modelMove` on the town carries such a move, like one in place, with program: true and an `id`. phase: "report" while the governor
 * writes, then "move". file: what was written down. mark: what names the first message in the conversation.
 * nameOf: the name of a model. brief: writes the file and returns its path. settings: mode and thinking for a model.
 */
export function programs({ now, log, save, nameOf, settings, brief, sender, scratch, change = changeProgram, able = change === changeProgram ? canChange : async () => true, signal }) {
  function put(move, more) {
    const before = { ...move };
    Object.assign(move, more);
    try { save(); } catch (error) {
      for (const key of Object.keys(more)) delete move[key];
      Object.assign(move, before);
      throw error;
    }
  }
  async function send(agentId, id, text) {
    const line = await sender();
    try {
      await (line ? line.send(agentId, { id, text, behavior: "steer" }) : paseo.send(agentId, text, scratch));
    } catch (error) {
      log("change of model", error.message); // the conversation tells whether it arrived
    } finally {
      line?.close();
    }
  }
  const first = (town, move) => paseo.signed(!move.stop ? arriving(move.id, nameOf(move.to), move.file)
    : `${move.safety ? safetyNote({ by: nameOf(move.from), to: nameOf(move.to), governs: true, moved: true }) : goOn(true, true)} ${REMEMBER(move.file)}`, move.mark);

  /**
   * Takes a move one step further. Undefined while it is under way, otherwise how it ended: "changed" when the governor is there and
   * knows it, "untold" when it is there and could not be told, or what changeProgram says.
   */
  async function step(town, move) {
    const g = town.governor;
    if (g.model === move.to) {
      if (await paseo.arrived(g.id, move.mark)) return "changed";
      if (BUSY.includes(g.status)) return;
      const told = (move.told ?? 0) + 1;
      if (told > TELLS || !move.file) return "untold";
      put(move, { told });
      return void await send(g.id, `${move.id}-${told}`, first(town, move));
    }
    if (move.phase === "report") {
      const late = now() >= move.until, writes = g.status !== "error";
      if (!move.asked) {
        if (!(await able())) return "unavailable"; // before it costs the governor a report
        put(move, { asked: true, until: now() + WAIT_MS });
        return void await send(g.id, move.id + "-ask", askFor(move.id, nameOf(move.to)));
      }
      if (BUSY.includes(g.status)) return late ? "busy" : undefined;
      const { text, plain } = briefed(move, await paseo.transcript(g.id, undefined, 250));
      if (writes && !late && (!text || plain)) return;
      put(move, { phase: "move", until: now() + WAIT_MS });
    }
    const late = now() >= move.until;
    if (BUSY.includes(g.status)) return late ? "busy" : undefined;
    if (!move.file) put(move, { file: await brief(town, move) });
    const result = await change(g.id, { to: move.to, text: first(town, move), messageId: move.id + "-0", ...settings(move.to) }, signal);
    if (result === "changed" || (["busy", "unknown"].includes(result) && !late)) return; // the next look sees where it is
    // Paseo also says no when it has moved the agent and only the first turn there did not begin.
    if (["rejected", "unknown"].includes(result) && (await paseo.inspect(g.id)).model === move.to) return;
    return result;
  }
  return {
    step,
    /** The part of a move that this needs. A governor that stopped can write nothing any more. */
    plan: (id, stop) => ({ program: true, id, mark: stop ?? id, phase: stop ? "move" : "report", until: now() + WAIT_MS }),
  };
}
