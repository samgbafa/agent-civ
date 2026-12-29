// Sends a message under an ID of its own. Paseo keeps a receipt for each, so the same message under the same ID is taken once,
// however often it is sent: after a crash, a lost answer, or while its agent is busy. The command line cannot name one.
import { isPlainNo } from "./bridge.mjs";
import { reach } from "./paseo-line.mjs";

const SEND_MS = 160_000; // Paseo answers when the agent has begun its turn, or gives up on that after 150 seconds
const AGAIN_MS = 60_000; // how soon to look again for a line that was not there
const LONGEST = 1024 * 1024;
let without = -Infinity;

/**
 * Opens a line for messages, or null when there is none that keeps receipts. Then the command line has to do.
 * send(agentId, { id, text, as, behavior }) resolves like the send in bridge.mjs. Its error is `sure` when Paseo plainly said no.
 * Otherwise nobody knows, and the same again tells.
 */
export async function openSender(now = performance.now()) {
  if (now - without < AGAIN_MS) return null;
  const line = new AbortController();
  let daemon;
  try {
    daemon = await reach(line.signal, { client: "messages", permissions: ["workspace.write"], longest: LONGEST });
    if (!daemon.features.agentRequestReceipts || !daemon.features.agentMessageProvenance) throw Error("It keeps no receipts");
  } catch {
    line.abort();
    without = now;
    return null;
  }
  return {
    async send(agentId, { id, text, as = null, behavior }) {
      const got = await daemon.request("send_agent_message", {
        agentId, messageId: id, text, activeTurnBehavior: behavior, ...(as && { sourceAgentId: as }),
      }, undefined, SEND_MS);
      if (got.accepted) return { agentId, status: got.deliveryStatus ?? "sent" };
      // What Paseo says can quote the message, so it stays here.
      throw Object.assign(Error("Paseo did not take the message"), { sure: isPlainNo(got.error ?? "") && !got.error.startsWith("agent_request_") });
    },
    close: () => line.abort(),
  };
}
/** For tests: the line can be there again at once. */
export const lookAgain = () => { without = -Infinity; };
