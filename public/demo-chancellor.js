// A chancellor for the demo, and the server's part for him. Everything is invented, and in memory.
import { CHIEF, asks } from "./demo-decisions.js";
import { sameName } from "./people.js";
const PROFILE = `---
name: Merrick
specialty: Direction across all towns
summary: Keeps the overview of every town and sees that the right people know.
---

# Who you are

You are calm and direct. You say what matters first, in plain words, and you say so when you don't know something.

## How you sort

1. What stands still because somebody waits for the player.
2. Where two towns get in each other's way.
3. Everything else, and often it can wait.

## How you word a direction

One thing, why it matters, and what you want to hear back. Never how to do it: the governor knows the town better than you.`;

/** What was said before the player came, in the form of SAID in demo.js. */
export const CHIEF_SAID = [
  [2000, "user", "How does everything stand?"],
  [1998, "assistant", "**Three towns are working and one waits for an answer.**\n\n- **Keystone** is ready to label the returns carts.\n- **Lantern** is printing signs for the tall shelves.\n- **Fernhollow** has the oral history recording ready.\n- **Harbor Gate** wants to know when to put up the catalogue notice."],
  [95, "user", "Keep the reading room open until Thursday evening."],
  [93, "assistant", "**Keystone and Harbor Gate will keep the reading room open.** The cart trial starts Friday.\n\n" + asks("launch")],
];
export const DIRECTION = "Keep the reading room open until Thursday evening. Try the returns carts on Friday, when the volunteers arrive.";

/** What he directed so far, oldest first, as /api/directions has it the other way round. */
const GIVEN = [
  { n: 1, ago: 94, text: DIRECTION, to: [["town-0", "Keystone", "We will try the new labels on Friday.", 93], ["town-2", "Harbor Gate", "The room will stay open. The catalogue notice can wait for the large-print signs.", 90]] },
  { n: 2, ago: 6, text: "Tell visitors which rooms stay open until Thursday. Lantern can decide how to word the sign.", to: [["town-1", "Lantern", null, null]] },
];

/** His office in the state of the demo. */
export function demoOffice(now, model, others) {
  const [minutes, , report] = CHIEF_SAID.at(-1);
  return {
    directed: { count: GIVEN.length, sign: "2" },
    id: "chancellor", founded: now - 6 * 86400000, summary: "Keeps the overview of every town and sees that the right people know.", neverOnClaude: false, failure: null, profileOf: "demo", pinned: true,
    laws: ["Say what stands still first."], model: model.id, backupModels: [], formerGovernors: [], canReplaceGovernor: true,
    governor: {
      id: CHIEF, title: "Merrick", name: "Merrick", face: ["tousled", "brim", "scarf"].find((f) => !others.some((o) => o.face === f)), provider: model.name, model: model.id, modelSince: now - 6 * 86400000, modelReason: null,
      status: "idle", updatedAt: new Date(now - minutes * 60000).toISOString(), permissions: [], report, reportKey: `${CHIEF}:${CHIEF_SAID.length - 1}`, reportAt: now - minutes * 60000, read: `${CHIEF}:${CHIEF_SAID.length - 2}`,
    },
  };
}

/** @param calm drops the calls of an agent. says: puts words into a conversation. others: everybody else with a name */
export function demoChancellor({ s, says, fail, calm, id, others }) {
  const office = () => s.chancellor ?? fail("There is no chancellor");
  const whose = (townId) => s.towns.find((t) => t.id === townId)?.governor.name, start = Date.now();
  const given = !s.chancellor ? [] : GIVEN.map(({ n, ago, text, to }) => ({ n, at: start - ago * 60000, by: "Merrick", text, to: to.map(([townId, town, answer, back]) => ({ id: townId, town, name: whose(townId), state: "delivered", at: start - ago * 60000 + 4000, ...(answer && { answer, answeredAt: start - back * 60000 }) })) }));
  const note = () => { s.chancellor.directed = { count: given.length, sign: String(Date.now()) }; };
  const free = (name) => { if (others().some((o) => o !== s.chancellor.governor && sameName(o.name, name))) fail("Somebody else is called " + name + " already"); };
  return {
    papers: () => ({ profile: PROFILE, memories: null }),
    directions: () => given.toReversed(),
    /** Whatever the player tells him goes to the next town, so that one can see it among his directions. It answers a little later. */
    pass(text) {
      const town = s.towns[given.length % s.towns.length], to = town && { id: town.id, town: town.name, name: town.governor.name, state: "delivered", at: Date.now() };
      if (!to) return;
      given.push({ n: given.length + 1, at: Date.now(), by: s.chancellor.governor.name, text, to: [to] });
      note();
      setTimeout(() => {
        if (!s.chancellor) return;
        Object.assign(to, { answer: "Understood. Nobody real is thinking about it: this is a demo world.", answeredAt: Date.now() });
        note();
      }, 25_000);
    },
    actions: {
      "chancellor/rename"({ name, face }) { office(); free(name); Object.assign(s.chancellor.governor, { name, face }); },
      "chancellor/capital"({ name }) { office().capital.name = name.trim() || fail("Give the town a name"); },
      "chancellor/backups"({ backupModels }) { office().backupModels = backupModels; },
      "chancellor/replace"({ agentId, name, face, model, backupModels, temporary }, now) {
        const c = office(), old = c.governor, provider = s.models.find((m) => m.id === model)?.name;
        if (old.id !== agentId || !provider) fail("Look at the office and choose a model again");
        if (temporary) ({ name, face } = old);
        else Object.assign(c, { model, backupModels: backupModels ?? [] });
        free(name);
        c.formerGovernors.push({ id: old.id, name: old.name, face: old.face, provider: old.provider });
        c.governor = { ...old, id: id("chancellor-agent"), name, face, title: name, provider, model, modelSince: now, modelReason: temporary ? "The player chose this backup." : null, answered: false, read: null };
        calm((a) => a.agentId === old.id);
        const { text, key, at } = says(c.governor.id, "I have read the handover and am ready for your orders.");
        Object.assign(c.governor, { report: text, reportKey: key, reportAt: at });
      },
      "chancellor/end"() {
        const { governor } = office();
        calm((a) => a.agentId === governor.id);
        s.decisions = s.decisions.filter((d) => d.agentId !== governor.id);
        s.chancellor = null;
      },
    },
  };
}
