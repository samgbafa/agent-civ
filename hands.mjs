// What an agent may do locally on the player's order. Unlisted actions and fields never reach game.act.
import { createHash, randomUUID } from "node:crypto";
import { brief, openHandsLog } from "./hands-log.mjs";
import { Refusal, refuse } from "./refusal.mjs";

export const HAND_ACTIONS = {
  "governor/rename": {
    fields: "townId name face?",
    example: { townId: "town-1234abcd", name: "Bram", face: "portrait1" },
    note: (b, { town, own }) => `renamed ${own ? "themself" : `the governor of ${town}`} to ${name(b.name)}.`,
  },
  "governor/backups": {
    fields: "townId backupModels",
    example: { townId: "town-1234abcd", backupModels: ["omp/openai-codex/gpt-6.2-sol"] },
    note: (b, { town }) => b.backupModels?.length ? `set the backup models for ${town} to ${b.backupModels.join(", ")}.` : `cleared the backup models for ${town}.`,
  },
  "governor/replace": {
    fields: "townId agentId name? face? model backupModels? temporary? withoutReport? despiteRunning?",
    example: { townId: "town-1234abcd", agentId: "CURRENT-GOVERNOR-ID", name: "Teraván", model: "antigravity/gemini-4-neon", backupModels: ["omp/openai-codex/gpt-6.2-sol"] },
    note: (b, { town, result }) => (b.temporary ? `asked the map to move the governor of ${town} to ${b.model} temporarily.`
      : `requested a handover at ${town} to ${name(b.name)} on ${b.model}.`) + (result.despite ? " " + result.despite : ""),
  },
  "town/rename": {
    fields: "townId name",
    example: { townId: "town-1234abcd", name: "Juniper Yard" },
    note: (b, { town }) => `renamed ${town} to ${name(b.name)}.`,
  },
  "advisor/create": {
    fields: "from name? specialty? face? model?",
    example: { from: "/absolute/path/to/profile", name: "Quill" },
    note: (b, { created }) => `added ${created} as an advisor and asked the map to start it.`,
  },
  "advisor/rename": {
    fields: "advisorId name face?",
    example: { advisorId: "advisor-1234abcd", name: "Quill" },
    note: (b, { advisor, own }) => `renamed ${own ? "themself" : advisor} to ${name(b.name)}.`,
  },
  "advisor/start": {
    fields: "advisorId",
    example: { advisorId: "advisor-1234abcd" },
    note: (b, { advisor }) => `asked the map to start ${advisor}.`,
  },
  "chancellor/create": {
    fields: "from name? face? model? backupModels?",
    example: { from: "/absolute/path/to/profile", name: "Merrick", model: "omp/anthropic/claude-opus-5-6", backupModels: ["omp/openai-codex/gpt-6.2-sol"] },
    note: (b, { chancellor }) => `made ${chancellor} the chancellor and asked the map to start them.`,
  },
  "chancellor/rename": {
    fields: "name face?",
    example: { name: "Merrick", face: "tousled" },
    note: (b, { own }) => `renamed ${own ? "themself" : "the chancellor"} to ${name(b.name)}.`,
  },
  "chancellor/capital": {
    fields: "name",
    example: { name: "Highgate" },
    note: (b) => `renamed the capital to ${name(b.name)}.`,
  },
  "chancellor/profile": {
    fields: "from",
    example: { from: "/absolute/path/to/profile" },
    note: (b, { chancellor }) => `gave ${chancellor} another profile.`,
  },
  "chancellor/backups": {
    fields: "backupModels",
    example: { backupModels: ["omp/openai-codex/gpt-6.2-sol"] },
    note: (b) => b.backupModels?.length ? `set the chancellor's backup models to ${b.backupModels.join(", ")}.` : "cleared the chancellor's backup models.",
  },
  "chancellor/replace": {
    fields: "agentId name? face? model? backupModels? from? temporary? withoutReport? despiteRunning?",
    example: { agentId: "CURRENT-CHANCELLOR-ID", name: "Orla", model: "omp/openai-codex/gpt-6.2-sol" },
    note: (b, { result }) => (b.temporary ? `asked the map to move the chancellor to ${b.model} temporarily.` : `requested a handover of the chancellor's office${b.name ? " to " + name(b.name) : ""}${b.model ? " on " + b.model : ""}.`) + (result.despite ? " " + result.despite : ""),
  },
  "chancellor/start": {
    fields: "",
    example: {},
    note: (b, { chancellor }) => `asked the map to start ${chancellor}.`,
  },
  "city/add": {
    fields: "townId name what home room profile? asks? sign? since? until? marks?",
    example: { townId: "town-1234abcd", name: "Beaconbot", what: "Another agent. It answers questions about its own work.", asks: "Edda, its agent", home: ".courier-team", profile: "owner", room: "ch_111111111111111111111111", until: "2027-01-25" },
    note: (b, { town, result }) => (result.changed ? `changed the city state ${name(b.name)}.` : `put the city state ${name(b.name)} on the map. ${town} talks to it.`),
  },
  "city/remove": {
    fields: "cityId",
    example: { cityId: "city-1234abcd" },
    note: (b, { result }) => `took the city state ${result.removed} off the map.`,
  },
};

const MAX_ORDER = 20_000;
const name = (text) => text.trim().replace(/\s+/g, " ");
const object = (value) => value && typeof value === "object" && !Array.isArray(value);

export function openHands({ home, now, log, state, act }) {
  const journal = openHandsLog(home, log);
  return {
    notes: journal.notes,
    async dispatch(request) {
      if (!object(request) || typeof request.action !== "string") refuse("Name a local command");
      const { action, body, by, order } = request;
      if (action === "state") return { state: state() };
      if (typeof by !== "string" || !by.trim()) refuse("Use --by with your governor, chancellor or advisor agent ID");
      if (typeof order !== "string" || !order.trim() || order.includes("\0")) refuse("Use --order with the player's words");
      if (order.length > MAX_ORDER) refuse(`Keep --order under ${MAX_ORDER} characters`);
      const current = state(), gov = current.towns.find((t) => t.governor.id === by)?.governor;
      const chief = current.chancellor?.agent, agent = gov ?? (chief?.id === by ? chief : undefined) ?? current.advisors.find((a) => a.agent.id === by)?.agent;
      if (!agent || agent.status === "gone") refuse("--by must name the agent ID of a current governor or advisor, or of the chancellor, that is not gone", 403);
      const actor = { id: agent.id, name: agent.name };
      const id = randomUUID(), row = { id, at: now(), by: actor, order: brief(order, 1000), action: brief(action, 80) };
      const previous = journal.begin(row);
      let result, summary;
      try {
        if (!Object.hasOwn(HAND_ACTIONS, action)) refuse("That action is not available to agents locally", 403);
        if (!object(body)) refuse("Send a JSON object");
        const spec = HAND_ACTIONS[action], fields = spec.fields.split(" ").filter(Boolean);
        const extra = Object.keys(body).find((key) => !fields.some((field) => field.replace(/\?$/, "") === key));
        if (extra !== undefined) refuse(`Field ${JSON.stringify(extra)} is not available for ${action} locally`);
        const missing = fields.find((key) => !key.endsWith("?") && !Object.hasOwn(body, key));
        if (missing) refuse(`Give ${missing} for ${action}`);
        if (["advisor/create", "chancellor/create"].includes(action) && (typeof body.from !== "string" || !body.from.trim())) refuse("Give the absolute path of a profile folder in 'from'");
        const town = current.towns.find((t) => t.id === body.townId), advisor = current.advisors.find((a) => a.id === body.advisorId);
        result = await act(action, body, actor);
        const created = result.advisorId && state().advisors.find((a) => a.id === result.advisorId)?.name;
        const own = action.startsWith("chancellor/") ? chief?.id === by : (town?.governor.id ?? advisor?.agent.id) === by;
        summary = `${actor.name} ${spec.note(body, { town: town?.name, advisor: advisor?.name, chancellor: state().chancellor?.name, own, created, result })}`;
      } catch (error) {
        const refused = error instanceof Refusal;
        const reason = refused ? brief(error.message, 400) : "The map could not confirm what happened. Check state before trying again.";
        // Compare the actual request and refusal, not their clipped display text.
        const key = refused && createHash("sha256").update(JSON.stringify([by, order, action, body, error.status, error.message])).digest("hex");
        journal.finish(row, previous, { id, summary: brief(`${actor.name} asked for ${row.action}. ${reason}`, 500),
          outcome: refused ? "refused" : "uncertain", reason, ...(key && { key }) });
        throw error;
      }
      journal.finish(row, previous, { id, summary: brief(summary, 500), outcome: "accepted" });
      return { summary, ...result };
    },
  };
}
