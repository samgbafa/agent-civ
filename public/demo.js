// A simulated civilization for trying the map without any agents: open /?demo
import { MAX_WORKERS, TOWN_COLORS, bestSites, buildable, disk, distance, findPlace, generate, habitable, key, kindOf } from "./world.js";
import { revealFind, revealTown, sendUnit } from "./rules.js";
import { MAX_FILES } from "./files.js";
import { ADVISORS, appoint } from "./people.js";
import { cityPlace } from "./city.js";
import { CAPITAL_NAME, capitalSite } from "./capital.js";
import { CHIEF_SAID, DIRECTION, demoOffice } from "./demo-chancellor.js";
import { demoResearch } from "./demo-research.js";
import { demoCity } from "./demo-city.js";
import { CHIEF, PLAN, asks, demoDecisions, demoFeed, demoRefused } from "./demo-decisions.js";

const TOWNS = [
  ["Keystone", "Catalogue and returns at the fictional library", 9, [
    "Implement batched reads in the SDK", "Write the storage guide", "Review the delegation change",
    "Design the console landing page", "Investigate slow cold starts", "Migrate the session schema",
    "Deploy the canary node", "Release 2.4", "Upgrade Rust dependencies", "Add retry to the client",
    "Audit token scopes", "Survey competing SDKs", "Implement streaming writes", "Document the KV API",
    "Rename the SDK examples", "Schedule the nightly smoke test", "Fix the retry guide link",
    "Tidy the release checklist", "Update the CLI help text", "Pin the formatter version",
    "Add a storage glossary entry", "Remove an old feature flag", "Refresh the sample config",
    "Label the nightly build artifacts",
  ], 5],
  ["Lantern", "The library website and everything visitors see", 5, [
    "Design the pricing page", "Write the launch post", "Review copy on mobile", "Implement the changelog feed",
    "Research visitor questions", "Payment onboarding flow",
  ], 3],
  ["Harbor Gate", "Borrower accounts and library cards", 3, [
    "Security review of passkeys", "Implement device login", "Docs for OAuth clients", "Deploy the admin dashboard",
  ], 2],
  ["Fernhollow", "Oral history and transcripts", 1, ["Investigate dropped audio", "Implement speaker labels"], 1],
];

/** What was said before the player came, oldest first: [minutes ago, who, text]. Two reports as long as real ones are. */
export const SAID = {
  [CHIEF]: CHIEF_SAID,
  "gov-0": [
    [2905, "user", "Find a quicker way to sort the books in the returns cart."],
    [2904, "assistant", "I will ask the volunteers how they sort returns."],
    [2880, "assistant", "One worker is measuring where the time goes. I will bring you a plan once we know."],
    [2790, "assistant", "The measurements are in, and I am checking them myself."],
    [2784, "assistant", "**The shelf marks vary from room to room.** A volunteer checks the catalogue for each unfamiliar book.\n\n## What I suggest\nUse the same coloured and lettered tags on the shelves and on the returns carts. Try it on one floor first."],
    [2700, "user", "Yes. Keep the labels readable without colours."],
    [2698, "assistant", "The first set of lettered labels is ready."],
    [1500, "assistant", "**Batched reads work: 200 small keys now take 0.3 seconds instead of 4.1.** An independent review found no way to get another space's data through a batch.\n\n| Keys | Before | Now |\n|---|---|---|\n| 10 | 0.21 s | 0.05 s |\n| 200 | 4.1 s | 0.3 s |\n| 1000 | 20.6 s | 1.2 s |\n\nApps get this with the next release and don't have to change anything. The new route is in `node/src/routes/batch.rs`, the client side in `sdk/src/reads.ts`.\n\n" + asks("name")],
    [240, "town-2", "Could the borrowing desk have a copy of the large-print labels? The evening volunteers arrive on Thursday."],
    [238, "assistant", "I printed a large-print set for Harbor Gate. It is at the returns desk."],
    [94, "chancellor", DIRECTION],
    [93, "assistant", "We will try the new labels on Friday."],
    [64, "assistant", "The new cart labels are ready. A volunteer will try them."],
    [18, "assistant", "The volunteers are still sorting books. I will count the spare labels afterwards."],
    [12, "assistant", PLAN],
    [12, "assistant", "Lantern is still printing the signs for the tall shelves. Use the small shelves for the trial."],
  ],
  "gov-1": [
    [1620, "user", "Design a pricing page people understand at once."],
    [1500, "assistant", "**The pricing page is ready for you to look at.** It says what a space is before it says what one costs, because five of six people we asked did not know."],
    [55, "user", "Good. Now look at what visitors ask us most."],
    [52, "assistant", "Reading the last 300 questions from the site."],
    [1, "assistant", "**Half of all visitors ask one thing: who can read my data?** The site answers it on the fourth page, in a paragraph about encryption. I read 300 questions from the last two months and sorted them.\n\n## What people ask\n- **Who can read it (148).** They mean us, first of all. Many write that they have been promised privacy before.\n- **What it costs (61).** Nearly all of these came before the new pricing page.\n- **How to leave (39).** Export works, but nothing on the site says so.\n- **Everything else (52)**, with no question more than six times.\n\n## What I would change\n1. **Answer the first question on the first screen**, in one sentence that a lawyer and a teenager both understand:\n   > Only you hold the key. We could not read your data if we wanted to.\n2. **Show how to leave.** A page with one button and what the file contains. People trust a door they can see.\n3. **Take the diagram away.** It has eleven arrows, and nobody mentioned it.\n\nTwo workers are still on the copy for phones. Nothing is live before you have seen it.\n\n" + asks("sentence", "quotes")],
  ],
  "gov-2": [
    [400, "user", "Let people sign in on a TV by typing a code on their phone."],
    [397, "assistant", "One worker is on the code screen, another on the phone side."],
    [2, "assistant", "Device login works on both sides. I want to push the branch, so that the preview builds.\n\n" + asks("signedIn")],
  ],
  "gov-3": [
    [4400, "user", "Find out why recordings lose their first second."],
    [4300, "assistant", "**The microphone starts before the file does.** The recorder drops what it hears in between, up to 1.1 seconds on older phones. The fix is small: keep the last two seconds in memory and write them first.\n\nIt is built and has been running on three phones since yesterday, without a gap.\n\n" + asks("recordings")],
    [38, "assistant", "**The three phones still record without a gap**, now for the fourth day.\n\nThe battery lasts as long as before. I measured it over two nights.\n\n**Shall I put the fix on the other phones this week?** It takes ten minutes for each, and nobody can record meanwhile.\n\nThe work on speaker labels goes on beside it."],
  ],
};
const MODELS = [["omp/anthropic/claude-opus-5-6", "Opus 5.6"], ["omp/openai-codex/gpt-6.2-sol", "GPT-6.2 Sol"], ["antigravity/gemini-4-neon", "Gemini 4 Neon"]].map(([id, name]) => ({ id, name }));
const lastSaid = (id) => SAID[id].findLast(([, who]) => who === "assistant");

export function demoState(now = Date.now(), world = generate()) {
  const spots = [world.start];
  const open = (t) => disk(t.q, t.r, 2).filter(([q, r]) => habitable(world.tiles.get(key(q, r)))).length;
  const shore = [...world.tiles.values()].filter((t) => habitable(t) && t.relief === "flat" && open(t) > 11);
  for (const want of [6, 7, 13]) {
    const gap = (t) => Math.min(...spots.map((s) => distance(s, t)));
    spots.push(shore.filter((t) => gap(t) === want).sort((a, b) => open(b) - open(a) || a.r - b.r)[0]);
  }
  const towns = TOWNS.map(([name, charter, done, jobs], n) => ({
    id: "town-" + n, name, charter, q: spots[n].q, r: spots[n].r, color: TOWN_COLORS[n], regions: [],
    workspaceId: "demo", founded: now - (9 - n) * 86400000,
    governor: {
      id: "gov-" + n, title: "Governor of " + name, provider: "Opus 5.6",
      status: ["working", "idle", "waiting", "working"][n], updatedAt: new Date(now - n * 60000).toISOString(),
      permissions: n === 2 ? [{ id: "p1", tool: "Bash", description: "Publish the library-card preview" }] : [],
      report: lastSaid("gov-" + n)[2], reportKey: `gov-${n}:${SAID["gov-" + n].length - 1}`, reportAt: now - lastSaid("gov-" + n)[0] * 60000,
      read: n ? `gov-${n}:${SAID["gov-" + n].length - (n === 3 ? 1 : 2)}` : "gov-0:9",
    },
    workers: [], improvements: [], capacity: { used: 0, max: MAX_WORKERS },
    laws: n === 0 ? ["Put a sample label beside every new sign.", "Ask the librarian before closing a reading room."] : [],
  }));
  // One of them works on its backup until its main model has room again.
  const [opus, sol] = MODELS.map((m) => m.id), at = (minutes) => now + minutes * 60000;
  Object.assign(towns[1], {
    model: opus, backupModels: [sol], away: { model: sol, since: at(-95), until: at(80), chosen: false, held: false },
    switches: [{ at: at(-4000), from: opus, to: sol, why: "limit", back: at(-3850) }, { at: at(-95), from: opus, to: sol, why: "limit" }],
  });
  Object.assign(towns[1].governor, { model: sol, provider: "GPT-6.2 Sol", modelSince: at(-95), modelReason: "The first model ran out of turns. This is the reserve." });
  for (const t of towns) Object.assign(t, { model: opus, backupModels: [sol], ...t, modelChoices: MODELS.map((m) => m.id) });
  for (const t of towns) appoint(t.governor, [...towns.filter((o) => o !== t).map((o) => o.governor), ...ADVISORS], t.name);
  TOWNS.forEach(([, , done, jobs, active], n) => {
    const town = towns[n];
    jobs.forEach((title, i) => {
      const spot = buildable(world, towns, town)[0];
      if (!spot) return;
      const status = i < done ? "done" : n === 1 && i === jobs.length - 1 ? "planned" : "building";
      const kind = kindOf(title), id = "job-" + n + "-" + i, at = now - (jobs.length - i) * 3600000;
      town.improvements.push({
        id, kind, q: spot.q, r: spot.r, title, level: 1 + (i % 5 === 0 ? 1 : 0) + (i === 0 ? 1 : 0), at,
        status, workerId: status === "building" ? id : null,
      });
      if (status === "building")
        town.workers.push({
          id, title, kind, q: spot.q, r: spot.r, provider: "Opus 5.6", startedAt: now - 2000 * i,
          status: i % 4 === 3 ? "waiting" : "working", updatedAt: new Date(now).toISOString(), permissions: [],
          ...(n === 2 && i === jobs.length - 1 && { status: "held", continues: now + 95 * 60000 }),
        });
    });
    town.capacity.used = town.workers.length;
  });
  const home = towns[0], camp = buildable(world, towns, home);
  const unit = (id, type, spot, more) => ({
    id, type, fromTown: home.id, color: home.color, q: spot.q, r: spot.r,
    path: null, movedAt: now, moveMs: 4000, plan: null, exploring: false, founding: null, ...more,
  });
  const state = {
    demo: true, turn: 42, turnAt: now, now, online: true, explored: [], towns,
    units: [
      unit("settler-1", "settler", camp[2]),
      unit("scout-1", "scout", camp[5], {
        exploring: true,
        study: { id: "find-1", question: "How do other local-first tools let people share a space?", askedAt: now - 90000 },
        agent: { id: "scout-agent-1", title: "Scout: How do other local-first tools let people share a space?", provider: "Opus 5.6", status: "working", updatedAt: new Date(now).toISOString(), permissions: [] },
      }),
    ],
    finds: [], pins: ["town-0"], research: demoResearch(now, towns),
    trades: [
      { id: "t1", from: "town-0", to: "town-1", at: now - 60000, text: "The catalogue signs are printed. The website can list the rooms." },
      { id: "t2", from: "town-2", to: "town-0", at: now - 15000, text: "Device login needs a longer session TTL in the node. Can you expose it?" },
      { id: "t3", from: "town-3", to: "town-1", at: now - 5 * 3600000, text: "Speaker labels are live if you want a screenshot." },
    ],
    attention: [
      { id: "a1", type: "permission", townId: "town-2", agentId: "gov-2", title: "Harbor Gate asks permission", detail: "Bash: git push origin device-login", at: now - 30000 },
      { id: "a2", type: "report", townId: "town-1", agentId: "gov-1", title: "Lantern has a report", detail: "Half of all visitors ask one thing: who can read my data?", at: now - 60000 },
      { id: "maybe:gov-3", type: "maybe", townId: "town-3", agentId: "gov-3", key: "gov-3:" + (SAID["gov-3"].length - 1), title: "Fernhollow may be asking you something", detail: "Shall I put the fix on the other phones this week?", at: now - 38 * 60000 },
      { id: "a3", type: "unit", unitId: "settler-1", title: "A settler needs orders", detail: "Trained in Keystone", at: now - 90000 },
    ],
    pasting: { state: "granted", lists: true, problem: null, since: now - 3 * 86400000, expiresAt: now + 27 * 86400000, renews: true, leaving: false, key: "ok", added: [{ name: "ECHO_DEMO_KEY", scope: null, at: now - 3 * 86400000, by: "Harbor" }] },
    approvals: [
      { id: "demo-allowed", kind: "access", agent: { id: "gov-1", name: "Lantern", now: "gov-1" }, sure: true, townId: "town-1", why: "To compare the notes of your last three calls.", at: now - 3 * 3600000, state: "granted", settledAt: now - 2.9 * 3600000, expiresAt: now + 4 * 86400000, hours: 168,
        rights: [{ can: "read files and list files", where: "applications/xyz.example.calls/", all: false, under: true }] },
      { id: "demo-npm", kind: "npm", agent: { id: "gov-3", name: "Fernhollow", now: "gov-3" }, sure: true, townId: "town-3", why: "To publish the version you ordered.", at: now - 5 * 3600000, state: "ended", settledAt: now - 4 * 3600000, hours: 2 },
      { id: "demo-secret", kind: "secret", agent: { id: "gov-1", name: "Lantern", now: "gov-1" }, sure: true, townId: "town-1", why: "I want to read the release notes aloud for the launch page.", at: now - 4 * 60000,
        state: "waiting", problem: null, hours: 24, name: "VOX_DEMO_KEY", scope: null, chosen: null, shared: [], life: { phase: "open", can: ["allow", "paste", "deny"] }, addUrl: "https://secrets.tinycloud.xyz/", keyUrl: "https://voices.example.org/settings/api-keys", found: { is: "absent", folders: [] },
        how: { steps: ["Sign in, or make a free account.", "Open “API keys” at the bottom left.", "Tap “Create key”, name it “Agent Civ” and tap “Create”.", "Copy the key. It is shown only once."], link: "https://voices.example.org/settings/api-keys" } },
      { id: "demo-stored", kind: "secret", agent: { id: "gov-2", name: "Harbor", now: "gov-2" }, sure: true, townId: "town-2", why: "To turn the recorded test calls into text.", at: now - 7 * 60000,
        state: "waiting", problem: null, hours: 4, name: "ECHO_DEMO_KEY", scope: "voice", chosen: null, shared: [], life: { phase: "open", can: ["allow", "paste", "deny"] }, addUrl: "https://secrets.tinycloud.xyz/", keyUrl: null, found: { is: "elsewhere", folders: [null] }, how: null },
      { id: "demo-courier", kind: "courier", agent: { id: "gov-2", name: "Harbor", now: "gov-2" }, sure: true, townId: "town-2", why: "To invite the two testers you named into a room.", at: now - 6 * 60000,
        state: "open", until: now + 14 * 60000, problem: null, hours: 720, life: { phase: "open", can: ["allow", "code", "deny"] }, rights: [
          { can: "create rooms, let people in, remove members, make invite links, add agents and join rooms", where: "agents/rooms/", all: false, under: true },
          { can: "read files, write and replace files, list files, delete files and see file sizes and dates", where: "agents/xyz.tinycloud.courier/", all: false, under: true },
          { can: "hear of changes", where: "agents/kv/xyz.tinycloud.courier/", all: false, under: true },
          { can: "take back access that was given", where: "agents", all: true, under: false }] },
      { id: "demo-access", kind: "access", agent: { id: "gov-2", name: "Harbor", now: "gov-2" }, sure: true, townId: "town-2", why: "To match the TV sign-in to your own notes about it.", at: now - 9 * 60000,
        state: "waiting", problem: "expired", hours: 24, rights: [{ can: "read files and list files", where: "applications/xyz.example.notes/", all: false }] },
    ],
    messages: [demoRefused(now)], decisions: demoDecisions(now), comments: true, requestComments: true, votes: true, timedLater: true, feed: demoFeed(now),
    regions: [
      { id: "workspace", name: "All repositories", group: "Workspace", description: "The whole workspace" },
      { id: "workspace/field-notes", name: "field-notes", group: "Core", description: "Offline notebook and index" },
      { id: "workspace/landing", name: "landing", group: "Knowledge", description: "Public reading room" },
    ],
    models: MODELS,
    uploads: { size: 10e9, count: MAX_FILES },
  };
  state.chancellor = { ...demoOffice(now, state.models[0], towns.map((t) => t.governor)), modelChoices: MODELS.map((m) => m.id) };
  for (const t of towns) revealTown(world, state, t);
  const known = new Set(state.explored);
  for (const h of disk(home.q, home.r, 9)) if (world.tiles.has(key(...h))) known.add(key(...h));
  state.explored = [...known];
  const pilgrim = unit("settler-2", "settler", spots[1]);
  const goal = bestSites(world, towns, known, spots[1], 1, 12)[0];
  if (goal && sendUnit(world, pilgrim, goal)) {
    pilgrim.founding = { id: "town-new", name: "Willowmere", charter: "Billing and growth", regions: [], status: "working", governor: "Orla" };
    state.units.push(pilgrim);
  }
  const claims = [...towns, ...(pilgrim.founding ? [{ ...goal, name: "Willowmere" }] : [])];
  const place = findPlace(world, claims, [], state.explored, camp.at(-1));
  if (place) {
    state.finds.push({
      id: "find-0", unitId: "scout-0", question: "Could people sign in with a passkey instead of a wallet?", at: now - 40 * 60000, ...place,
      name: "Latchkey Vale", purpose: "Passkey sign-in, from the first prompt to account recovery", regions: ["workspace/field-notes"],
      summary: "Yes. Every browser we support can do it, and recovery is the part that needs design.",
    });
    revealFind(world, state, state.finds[0]);
  }
  const spot = cityPlace(world, { claims, towns, finds: state.finds, explored: state.explored, cities: [] }, home);
  state.cities = spot ? [demoCity(towns, spot, now)] : [];
  state.chancellor.capital = { name: CAPITAL_NAME, ...capitalSite(world, state) };
  revealTown(world, state, state.chancellor.capital);
  return state;
}
