// reads: nothing
// Whether a command of civ.mjs really comes from the agent that it names. Any program of this Linux user can claim an agent ID. But only the agent
// itself can have this very command running in its own conversation, which Paseo writes.
//
// The command is not taken apart, because whoever reads a shell can be fooled. Instead the map writes down the few plain forms that the command can
// have, with the very JSON that arrived in it, and one of them has to be all of a shell call that is running now. So receivers, words and every other
// letter are bound, a quotation of the command is no command, and in doubt it is no.
import { homedir } from "node:os";
import { refuse } from "./refusal.mjs";

const HERE = import.meta.dirname;
const RUNS = /^(?:running|pending|in_progress)$/;
const RECENT = 1000; // incoming messages can leave a backgrounded call further back
const MOVED = "incoming message"; // the one reason to be moved to the background with which a call still counts
const LIVES_MS = 120_000; // so long. The command itself takes seconds, and nobody notes when a call in the background has ended
const LOOKS_MS = [0, 400, 1600]; // Paseo can note a command a moment after it has begun

/** All ways to write a command that count. json: what the command got, letter for letter. */
export function plainForms(action, json) {
  const folders = [HERE, ...(HERE.startsWith(homedir() + "/") ? ["~" + HERE.slice(homedir().length)] : [])];
  return ["node civ.mjs", ...folders.flatMap((f) => [`cd ${f} && node civ.mjs`, `node ${f}/civ.mjs`])].flatMap((civ) => [
    `${civ} ${action} - <<'EOF'\n${json}\nEOF`, // JSON has no line that is only EOF, so the shell ends it where it ends here
    ...(json.includes("'") ? [] : [`${civ} ${action} '${json}'`]),
  ]);
}
/** What to tell an agent whose command has another form. */
export const askForPlain = (action, example) => `Write the command as all of one shell call, with nothing before, behind or around it, in this form:\nnode civ.mjs ${action} - <<'EOF'\n${example}\nEOF\nIf you are in another folder, only "cd ${HERE} && " may stand before it. Without an apostrophe in the JSON, node civ.mjs ${action} '<JSON>' counts too`;

/** The shell calls that are this very command, and run or were moved to the background, newest first. */
export function callsOf(deeds, action, json) {
  const forms = plainForms(action, json);
  // Only empty lines around it are nothing: a space behind EOF, and the shell does not end the JSON there.
  return deeds.filter((d) => d.key && d.kind === "shell" && (RUNS.test(d.status) || d.backgrounded) && typeof d.command === "string" && forms.includes(d.command.replace(/^\n+|\n+$/g, ""))).toReversed();
}

/** @param holds see bridge.mjs. writtenAt: see paseo-history.mjs. looks: when to look, in milliseconds after each other */
export function openProof({ paseo, holds, writtenAt, now, log, looks = LOOKS_MS }) {
  /** Why a call of the right form does not count, or null. */
  async function flaw(id, call) {
    const runs = RUNS.test(call.status);
    if (!runs && call.backgrounded !== MOVED) return "it was moved to the background";
    const at = await writtenAt(id, call.key, { since: now() - LIVES_MS, most: RECENT }).catch((error) => { log("proof", error.message); return null; });
    // Also a call that seems to run can be long over: one that was cut off stays like that when Paseo reads the conversation in anew.
    if (at !== null) return Math.abs(now() - at) < LIVES_MS ? null : "it began too long ago";
    return runs ? null : "it was moved to the background, and Paseo does not say when";
  }
  /**
   * Looks for this command in the conversation of that agent, and refuses when it is not there. Returns the ID of the call. spent: whether a call
   * has done its work already. Such a one is returned only when no other has come until the last look.
   */
  return async function prove(id, action, json, { whose, example, spent = () => false }) {
    let newest, why = null;
    for (const wait of looks) {
      if (wait) await new Promise((done) => setTimeout(done, wait));
      let deeds;
      try {
        ({ deeds } = await paseo.transcriptWindow(id, holds, RECENT));
      } catch (error) {
        log("proof", error.message);
        refuse(`Paseo does not answer, so the map cannot see that this command is ${whose}. Nothing was done. Try again in a moment`, 502);
      }
      const calls = callsOf(deeds, action, json), fresh = calls.find((d) => !spent(d.key));
      [newest] = calls;
      why = fresh ? await flaw(id, fresh) : null;
      if (fresh && !why) return fresh.key;
    }
    if (newest && spent(newest.key)) return newest.key;
    if (why) refuse(`Your command has the right form, but ${why}, so the map cannot tell whether it still runs. Nothing was done. Run the same command again`, 409);
    refuse(`The map does not see this very command running in ${whose} conversation, so nothing was done. ${askForPlain(action, example)}`, 403);
  };
}
