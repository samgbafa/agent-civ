// Takes an agent back to before a message in its conversation, only when the player asks for it, see "Safety stops" in docs/CONTRACT.md.
// Paseo keeps the agent, its workers and its model. What came since is gone from the conversation, and files stay as they are.
import { reload } from "./bridge.mjs";
import { reach } from "./paseo-line.mjs";

const BACK_MS = 90_000;
const PROGRAMS = ["omp", "codex", "claude"]; // whose conversations Paseo 0.21 can take back. Paseo itself has the last word

/** Whether the program of a model can do that at all. */
export const canGoBack = (model) => PROGRAMS.includes(String(model).split("/")[0]);

/**
 * messageId: what the agent was told, as Paseo names it. It goes too, with all that came after it.
 * "done". "busy": it is at work. "unavailable": this Paseo can't, or the program can't. "rejected": nothing changed. "unknown": nobody
 * knows, so the conversation has to tell. Then Paseo refuses messages to the agent until it was loaded anew, which this does.
 */
export async function goBack(id, messageId) {
  const line = new AbortController();
  let asked = false;
  try {
    const daemon = await reach(line.signal, { client: "rewind", capabilities: { all_providers: true }, permissions: ["workspace.read", "workspace.write"], longest: 4 * 1024 * 1024 });
    if (!daemon.features.rewind) return "unavailable";
    const look = async () => (await daemon.request("fetch_agent", { agentId: id })).agent;
    let agent = await look();
    if (agent?.id !== id || agent.archivedAt) return "rejected";
    if (agent.activeTurn || agent.nextTurnPending || agent.pendingPermissions?.length || !["idle", "closed", "error"].includes(agent.status)) return "busy";
    if (agent.status === "closed" || !agent.capabilities?.supportsRewindConversation) { // Paseo has unloaded it, and only knows what a loaded one can do
      await reload(id);
      agent = await look();
    }
    if (!agent.capabilities?.supportsRewindConversation) return "unavailable";
    asked = true;
    const { ok, error } = await daemon.request("agent.rewind", { agentId: id, messageId, mode: "conversation" }, undefined, BACK_MS);
    if (ok) return "done";
    if (!/could not confirm/.test(error)) return "rejected";
  } catch {
    if (!asked) return "unavailable";
  } finally {
    line.abort();
  }
  // Closing the old program can take longer than Paseo waits. The second time it is closed already.
  for (let tries = 0; tries < 2; tries++) if (await reload(id).then(() => true, () => false)) break;
  return "unknown";
}
