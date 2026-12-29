// What an agent that has ended its turn still waits for. Paseo's list says how much that is, its daemon says what.
import { createHash } from "node:crypto";
import { reach } from "./paseo-line.mjs";
import { squeeze } from "./text.mjs";

const PATIENCE_MS = 3000; // the map does not wait longer for this
const AGAIN_MS = 60_000; // what runs can change without a sign in the list
const LONGEST = 1024 * 1024;

/** Asks the daemon what these agents left running: a Map of agent ID -> [{ id, kind, what, since }]. */
async function running(ids) {
  const daemon = await reach(AbortSignal.timeout(PATIENCE_MS), { client: "waits", permissions: ["workspace.read"], longest: LONGEST });
  try {
    return new Map(await Promise.all(ids.map(async (id) => {
      const { items, error } = await daemon.request("agent.background_work.list", { agentId: id });
      if (error || !Array.isArray(items)) throw Error("Paseo did not say what still runs");
      return [id, items.filter((i) => i.kind !== "heartbeat").map((i) => ({
        id: i.id, kind: i.kind, what: squeeze((i.description || i.command || "a program").replace(/\s+/g, " ").trim(), 100), since: Date.parse(i.startedAt) || null,
      }))];
    })));
  } finally {
    daemon.close();
  }
}

export function openWaits({ now, log, ask = running }) {
  const known = new Map(); // agent ID -> { mark, at, things }
  const markOf = (row) => row.updatedAt + " " + row.waitingOn;
  let quiet = false; // whether it was said already that nobody answers
  return {
    /** Looks up what is new about these rows of Paseo's list. Never fails: then only the number is known. */
    async see(rows) {
      for (const id of known.keys()) if (!rows.some((row) => row.id === id)) known.delete(id);
      const open = rows.filter((row) => known.get(row.id)?.mark !== markOf(row) || now() - known.get(row.id).at > AGAIN_MS);
      if (!open.length) return;
      let found = new Map();
      try {
        found = await ask(open.map((row) => row.id));
        quiet = false;
      } catch (error) {
        if (!quiet) log("waits", error.message);
        quiet = true;
      }
      for (const row of open) known.set(row.id, { mark: markOf(row), at: now(), things: found.get(row.id) ?? known.get(row.id)?.things ?? [] });
    },
    /** What an agent waits for: { at, count, things, agents }. at: since when. agents: how many others it wants to hear from. */
    of(row, before) {
      const things = known.get(row.id)?.things ?? [];
      return { at: before?.at ?? (Date.parse(row.updatedAt) || now()), count: row.waitingOn, things, agents: Math.max(0, row.waitingOn - row.running) };
    },
  };
}

/** Names exactly what the player was asked about, so that a yes to it is not a yes to something else. */
export const markOfAll = (list) => createHash("sha256").update(JSON.stringify(list.map(({ id, lost = false, mute = null, waits }) =>
  [id, lost, mute, waits?.count ?? 0, (waits?.things ?? []).map((t) => t.id)]))).digest("hex").slice(0, 24);
