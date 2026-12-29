// The game: one saved world, kept in step with the agents Paseo runs.
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import {
  mkdir,
  readFile,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import {
  handovers,
  preparing,
  handoverText,
  isHandover,
  pendingWork,
} from "./handovers.mjs";
import { isRequest, openApprovals } from "./approvals.mjs";
import { openDirections } from "./directions.mjs";
import { openProof } from "./proof.mjs";
import { isFirst } from "./public/hud/said.js";
import { realmText } from "./realm.mjs";
import { readOwner, recoveryLifted } from "./access-store.mjs";
import { openCities } from "./cities.mjs";
import { openHands } from "./hands.mjs";
import { backupsOf, checkModelPolicy, governorModels, homeOf, machineModels } from "./model-policy.mjs";
import { dirname, isAbsolute, join } from "node:path";
import { openAtlas } from "./atlas.mjs";
import * as paseo from "./bridge.mjs";
import { isNote, noteId, openAdvisors } from "./advisors.mjs";
import { readBlocks, toolRule } from "./advising.mjs";
import { openCalls } from "./calls.mjs";
import { cardNote } from "./cards.mjs";
import { OFFICE, aboutChancellor, chancellorCharter, chancellorNews, openChancellor, profileNews, readDirection } from "./chancellor.mjs";
import { CAPITAL_NAME, capitalOf, capitalSite, isCrowded } from "./public/capital.js";
import { openChecks } from "./checks.mjs";
import {
  FORM_AGE,
  advisedText,
  askingText,
  charter,
  directoryText,
  newsText,
  orderText,
  withoutAsking,
} from "./charter.mjs";
import {
  APPROVE,
  FROM_FEED,
  MAX_ANSWERS,
  carried,
  commentText,
  isForAnother,
  openDesk,
  quoteText,
  termsText,
} from "./decisions.mjs";
import { expedition, nextQuestion, parseNotes, TOWN_NAME } from "./scouting.mjs";
import { parsePrepared, preparedInbox, preparedRegions, PREPARED_LOOK_MS } from "./prepared.mjs";
import { machineChains } from "./compute.mjs";
import { comeBack, leaveMain, noteSwitch, planReturn } from "./failover.mjs";
import { checkedText, fullText, goOn, openLimits } from "./limits.mjs";
import { avoids, forgive, openSafety, safetyNote } from "./safety.mjs";
import { canGoBack, goBack } from "./rewind.mjs";
import { NOT_THERE, TOO_FAR, openListening, sentWords } from "./listening.mjs";
import { digest, firstLine, opening, shorten, time } from "./text.mjs";
import { openAnswers } from "./answers.mjs";
import { openMessages, spokenIn } from "./messages.mjs";
import { isMapOnly, openFeed, openMirror } from "./mirror.mjs";
import { older, writtenAt } from "./paseo-history.mjs";
import { isAbout } from "./asking.mjs";
import { leaveOut } from "./elsewhere.mjs";
import { prepare } from "./paseo-line.mjs";
import { openSender } from "./paseo-send.mjs";
import { openPictures } from "./pictures.mjs";
import { markOfAll, openWaits } from "./waits.mjs";
import { openPins } from "./pins.mjs";
import { programs } from "./programs.mjs";
import { openReports, versionOf } from "./reports.mjs";
import { askedText, isResearch, openResearch } from "./research.mjs";
import { nameFor } from "./public/research.js";
import { openCheck, openHeldBack } from "./held-back.mjs";
import {
  askedWith,
  decide,
  enrich,
  isAskTool,
  release,
} from "./permission.mjs";
import { Refusal, refuse } from "./refusal.mjs";
import { readRegions } from "./regions.mjs";
import { openStore } from "./store.mjs";
import { openTelegram } from "./telegram.mjs";
import { cardWords, tellPlayer } from "./telegram-notices.mjs";
import { isTelegramMark, RULE_AGE, TELEGRAM_RULE, telegramWire, telegramWords } from "./telegram-wire.mjs";
import { openUploads } from "./uploads.mjs";
import { MAX_FILES, MAX_LENGTH, apart, gist } from "./public/files.js";
import { DEPARTED } from "./public/hud/standing.js";
import { modelPool, switchesInPlace, usualBackups } from "./public/model-routes.js";
import { placed } from "./public/old-world.js";
import {
  FACES,
  NAME,
  appoint,
  preparedFace,
  sameName,
} from "./public/people.js";
import { openView } from "./view.mjs";
import { openVotes, shotOfDecision, shotOfReport, shotOfRequest } from "./votes.mjs";
import * as rules from "./public/rules.js";
import {
  KINDS,
  TOWN_COLORS,
  buildable,
  canSettle,
  disk,
  findFits,
  findNear,
  findPath,
  findPlace,
  habitable,
  key,
  kindOf,
  neighbors,
} from "./public/world.js";

const NEON = "antigravity/gemini-4-neon";

export const MODELS = [
  { id: "omp/anthropic/claude-opus-5-6", name: "Opus 5.6" },
  { id: "omp/openai-codex/gpt-6.2-sol", name: "GPT-6.2 Sol" },
  { id: "omp/openai-codex/gpt-6.2-astra", name: "GPT-6.2 Astra" },
  { id: "omp/devin/swe-2", name: "SWE-2" },
  { id: NEON, name: "Gemini 4 Neon" },
];
// Paseo advertises these as the providers' unattended modes. Let Neon use its model's default thinking option.
const LAUNCH_SETTINGS = {
  omp: { mode: "full", thinking: "high" },
  antigravity: { mode: "full-access" },
  codex: { mode: "full-access" },
};
const launchSettings = (provider) => ({ provider, ...LAUNCH_SETTINGS[provider.split("/", 1)[0]] });
const RESTARTS = "The app is restarting. Try again in a moment.";
const NOMAD = "#f1e6c8";
const START_SIGHT = 6;
const PLAN_MS = 2 * 60 * 60 * 1000;
const MAX_IDLE_SCOUTS = 2;
const ADVISOR_EDITION = "design-and-check";
const PATIENCE_MS = 4000; // a slow Paseo never holds up the map
const CATCH_UP_MS = 60_000;
const ASKED_ITEMS = 40; // where the call of a tool that still waits is found
const REREAD_MS = 60_000; // how long an answer waits before all of an unchanged conversation is read for it again
const WATCH_MS = 60_000; // how often the map looks at Paseo when nobody has it open
const BUSY_LOOK_MS = 5000; // the same while an advisor or a check is at work: its requests wait for an answer
const MODEL_SETTLE_MS = 120_000; // wait for a model change whose acknowledgement was lost
const MODEL_TRIES = 3; // at one stop. After that the player hears of it
const NO_PROGRAMS_MS = 10 * 60_000; // how soon to ask again whether Paseo can move an agent to another program. It may just have been away
const CROSS_AGAIN_MS = 30 * 60_000, CROSS_TRIES = 2; // for a governor that goes back to its own program. After that the player is asked
const NO_ROOM_MS = 5 * 60_000; // OMP reads an account that often. Before that, a missing reading looks like no room
const LEFT_MS = 15 * 60_000; // what an agent left running this long after its turn is more likely forgotten than awaited
const LOST_MS = 10 * 60_000; // how long a worker cannot be looked at before the map says that nobody knows how it ended
const PARALLEL = 4;
const MAX_ACKS = 500;
const MAX_MISSED = 5;
const MAX_LAWS = 20;
const LAW_LENGTH = 200;
const MAX_NOTES = 32_000;
const BUSY = ["starting", "working", "waiting"];

const at = (hex) => ({ q: hex.q, r: hex.r });

async function pool(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

/**
 * @param {{home:string, projects:string, checkout:string,
 *   saveGoal?:(goal:{workspaceId:string,goal:string,createdAt:string})=>Promise<void>,
 *   feed?:{profile:string, agent:string, dir:string, cli?:string, everyMs?:number}|null,
 *   spoken?:(use:{ids:string[], words:string, to:string})=>void,
 *   now?:()=>number, pollMs?:number, retryMs?:number, log?:(...args:any[])=>void, accounts?:()=>Promise<object[]>,
 *   goBack?:typeof goBack, changeModel?:typeof paseo.changeOmpModel, changeProgram?:typeof import("./programs.mjs").changeProgram, chains?:typeof machineChains, continues?:boolean, completes?:boolean, requests?:object, held?:{file:string, town:string, fresh?:number}|null, courier?:string|null}} options
 * retryMs: how soon an undelivered message is tried again. accounts: reads the accounts that agents use, see limits.mjs.
 * feed: where decisions are mirrored to, see mirror.mjs. spoken hears which recordings a text came from, once it has arrived.
 * continues: whether agents that stopped at a usage limit go on by themselves, and whether agents can request sign-ins. Not on a copy of a world.
 * completes: whether the map asks agents to complete their cards, see cards.mjs. The same holds for that. requests: more for openApprovals.
 * checking: whether it checks the rules of new governors and advisors, see checks.mjs. The same again.
 * held: the program that holds feedback back, and the ID of the town whose governor runs it, see held-back.mjs.
 * courier: the program that shows the rooms with city states, by its full path. Without it, nobody looks. See cities.mjs.
 * proofLooks: when to look whether an agent itself runs a command, see proof.mjs.
 */
export function createGame({
  home, projects, checkout, saveGoal = async () => {}, feed = null, now = Date.now, pollMs = 3000, retryMs = 5000, log = console.error,
  spoken = () => {}, accounts, changeModel = paseo.changeOmpModel, changeProgram, chains = machineChains, continues = true, completes = continues, checking = continues, requests = {}, held = null, courier = null,
  proofLooks, goBack: rewind = goBack, telegram: telegramOptions = null,
}) {
  const { store, world } = openAtlas(openStore(home));
  const uploads = openUploads({ dir: join(dirname(home), "uploads"), log }); // the world folder is copied every day
  const pictures = openPictures({ dir: join(dirname(home), "pictures"), log, now }); // the same
  /** The folders that an agent may show pictures from, or null. */
  function placesOf(agentId) {
    const town = offices().find((t) => t.governor.id === agentId || t.formerGovernors?.some((g) => g.id === agentId)) ?? townOf(s.agents[agentId]?.town);
    return town?.dir ? [town.dir, pictures.folder(town.id)] : null;
  }
  const settings = (provider) => ({
    ...launchSettings(provider), ...(provider.startsWith("omp/") && { configFile: paseo.fixedOmpModel(home, store) }),
  });
  const regions = readRegions(checkout);
  const launches = new Map(); // town or unit ID -> promise, for governors and scouts starting right now
  const abandoning = new Set(); // a workspace being archived cannot accept an appointment
  const clearing = new Set(); // what is given up for good after a restart, right now
  const moved = store.olderWrote(); // asked before the first save
  const s = store.load() ?? newWorld();
  s.finds ??= []; // worlds from before scouts did research
  s.decisions ??= []; // older versions keep the list and do not look at it
  s.reports ??= []; // the same
  s.research ??= []; // the same
  s.votes ??= []; // the same
  s.advisors ??= []; // the same
  s.checks ??= []; // the same
  s.prepared ??= []; // receipts survive a rollback, including for finds no longer on the map
  s.chancellor ??= null; // older versions keep the office and do not look at it
  const scanInbox = preparedInbox(home, log);
  let nextPrepared = now() + PREPARED_LOOK_MS;
  if (s.version !== 1) throw new Error("This world was saved by another version of Agent Civ: " + home);
  let online = false, unsaved = false, polling = null, polledAt = -Infinity, caughtUpAt = -Infinity, stale = false, openedAt = -Infinity;
  let lines = 0, onPages = new Set(); // lines: how many pages of the signed-in player are open. onPages: the open cards in the last state that one got
  let polls = 0, ending = false, leaving = false; // leaving: nothing new begins. ending: what comes now is not written down any more
  const acting = new Set(); // actions under way
  const stopping = new AbortController(); // the same for a change of program, whose answer can take a while
  const cut = Promise.withResolvers(); // rejected once the app is told to stop
  cut.promise.catch(() => {});
  let goals = Promise.resolve();
  const outOfSight = new Map(); // agent ID -> why an answer to it waits, as of which version of its conversation
  const shownPictures = () => new Set([...desk.pictures(), ...reports.pictures(), ...research.pictures()]), take = (agentId, text) => pictures.take(text, placesOf(agentId), shownPictures);
  const reports = openReports({ all: s.reports, now, pictures: take });
  let approvals;
  const desk = openDesk({ all: s.decisions, reports: s.reports, research: s.research, now, voided: s.voidedAnswers ??= [], cancel: (id) => messages.void(id), pictures: take, wroteTo: (id, at) => playerWrote(id, at),
    approvalCards: () => approvals?.cards() ?? [], touchTalk: (d) => approvals?.touchTalk(d), commentRecipient: (...args) => messages.commentRecipient(...args) });
  const research = openResearch({
    all: s.research, home, store, now, pictures, used: shownPictures, places: placesOf, who: (id) => agentAs(id), save: () => save({ sure: true }), notes: async (id) => (await readNotes(id))?.body ?? null,
    owners: () => new Map([...settlements().map((t) => [t.id, { name: t.name, agent: t.governor, town: t.id }]), ...advisors.active().map((a) => [a.id, { name: a.agent.name, agent: a.agent }]), ...chancellor.seats().map((c) => [c.id, { name: c.governor.name, agent: c.governor }]),
      ...s.units.flatMap((u) => (u.agent ? [[u.id, { name: "A scout", agent: u.agent, town: u.fromTown }]] : []))].map(([id, { agent, ...it }]) => [id, { ...it, to: agent.status === "gone" ? null : agent.id }])),
    studies: () => s.units.filter((u) => u.study && u.agent).map(({ id, fromTown, study, agent }) => ({ id: study.id, scout: true, title: nameFor(study.question), question: study.question, state: "researching", at: study.askedAt, owner: id, fromTown, name: "A scout", status: agent.status })),
    built: () => new Map(s.towns.flatMap((t) => (t.notes && !t.preparedDate ? [[t.notes, { id: t.id, name: t.name }]] : []))),
  });
  const votes = openVotes({ all: s.votes, now, cardOf(id, shown) {
    const d = desk.asSeen(id, shown), r = reports.find(id), asked = approvals.view().find((a) => a.id === id);
    return d ? shotOfDecision(d) : r ? versionOf(r) === shown ? shotOfReport(r) : null : asked ? shotOfRequest(asked) : null;
  } });
  const checks = openChecks({
    all: s.checks, active: checking, home, store, paseo, now, log, pool, launches, holds: uploads.holds, models: MODELS, save, trySave, expire, reports, moved,
    towns: () => settlements(), advisors: () => advisors, directory: () => directoryNow(),
    hasRoom: async (id) => (id === NEON ? (await limits.neonRoom(0)) === "open" : Boolean(await limits.available([id], 0, { staying: true }))),
    laws(town) {
      try {
        return readFileSync(lawsFile(town), "utf8");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return "";
      }
    },
    prompt(town) {
      const [, id] = /^handover-([a-f\d]{32})\.md$/.exec(town.handoverFile ?? "") ?? [];
      return governorOrder({ ...town, model: currentModel(town) }, id && { handover: { id, file: join(home, town.handoverFile) } }).prompt;
    },
    accept: (message) => messages.accept("send", message), fate: (id) => messages.fate(id), again: (id) => messages.again(id), drop: (id) => messages.drop(id),
  });
  const advisors = openAdvisors({
    all: s.advisors, home, store, desk, paseo, now, log, pool, launches, reads: s.reads, holds: uploads.holds, models: MODELS,
    save, trySave, renameLead, expire, command, towns: () => settlements(), others: (person) => otherPeople(person), text: (...given) => text(...given), status: (row) => status(row),
    accept: (message) => messages.accept("send", message), fate: (id) => messages.fate(id), again: (id) => messages.again(id),
    arrivedAt: (id) => messages.arrivedAt(id), moved, checks, chancellor: () => chancellor.known(), directed: (m, to) => directions.broughtBy(m, to, chancellor.isHis)?.d.text,
    directText: (id, to) => messages.directText(id, to),
    tileAt(q, r) { // an advisor can still know a tile by the name from before the map grew
      const now = placed(q, r);
      return world.tiles.get(key(now.q, now.r));
    },
  });
  /** The chancellor's office and what he directs. The office has the fields of a town, so that whatever serves a governor serves him, see `offices`. */
  const chancellor = openChancellor({
    s, home, store, paseo, now, log, models: MODELS, launches, save, trySave, expire, abandoning, order: (office) => governorOrder(office),
    others: (person) => otherPeople(person), directory: () => saveDirectory(), giveUp, vacate, forget, placeCapital: (office) => placeCapital(office),
  });
  const prove = openProof({ paseo, holds: uploads.holds, writtenAt, now, log, looks: proofLooks });
  const directions = openDirections({
    office: chancellor.office, prove, acked: (id) => s.acks.includes(id), now, log, save, trySave, noteId,
    leaveOut: (text) => leaveOut(text),
    accept: (message) => messages.accept("send", message), fate: (id) => messages.fate(id), told: (id) => messages.told(id), arrivedAt: (id) => messages.arrivedAt(id), drop: (id) => messages.drop(id),
    people: () => [
      ...s.towns.map((t) => ({ id: t.id, kind: "town", town: t.name, names: [t.id, t.name, t.governor.name, t.governor.id], agent: t.governor })),
      ...advisors.active().filter((a) => !a.retiring).map((a) => ({ id: a.id, kind: "advisor", names: [a.id, a.agent.name, a.agent.id], agent: a.agent })),
    ],
  });
  const modelOffers = new Map(); // refreshed from account readings; never changes the policy
  let scheduleTargets = [], schedulesUntil = -Infinity, readingSchedules;
  const heartbeatsOf = (id) => scheduleTargets.filter(a => id?.startsWith(a.prefix)).map(a => a.name);
  let machineLists = {}, listsAt = -Infinity, listsUntil = -Infinity;
  /** Reads which models OMP itself may choose here, while a governor that follows that list is on none of its own. */
  function refreshChains() {
    const isAway = (town) => !town.governor.ownList && town.governor.model && !governorModels(town).includes(town.governor.model);
    if (now() < listsUntil || !offices().some(isAway)) return;
    listsUntil = now() + 60_000;
    chains().then((lists) => { [machineLists, listsAt] = [lists, now()]; }, () => log("models", "OMP did not say which backup models this machine has"));
  }
  function refreshSchedules() {
    if (now() < schedulesUntil) return readingSchedules;
    schedulesUntil = now() + 60_000;
    readingSchedules = paseo.scheduleTargets().then(rows => { scheduleTargets = rows; }, error => log("schedules", error.message))
      .finally(() => { readingSchedules = null; });
    return readingSchedules;
  }
  const titled = new Map(); // town ID -> the latest change of its workspace's title, so that the last name wins

  function unit(type, spot, town) {
    return {
      id: type + "-" + randomUUID().slice(0, 8), type, fromTown: town?.id ?? null, color: town?.color ?? NOMAD, ...at(spot),
      path: null, movedAt: now(), moveMs: 0, plan: null, exploring: false, founding: null,
      study: null, agent: null, workspaceId: null, // scouts: the open question, and who is on it
    };
  }

  function newWorld() {
    const camp = neighbors(world.start.q, world.start.r).map(([q, r]) => ({ q, r }))
      .find((h) => habitable(world.tiles.get(key(h.q, h.r))));
    return {
      version: 1, turn: 1, turnAt: now(),
      explored: disk(world.start.q, world.start.r, START_SIGHT).map(([q, r]) => key(q, r)).filter((k) => world.tiles.has(k)),
      towns: [], units: [unit("settler", world.start), unit("scout", camp ?? world.start)],
      finds: [], // researched areas nobody has settled yet
      agents: {}, // every worker ever seen: which town, which building, how it ended
      trades: [], seen: [], acks: [], reads: {},
    };
  }

  const wagons = () => s.units.flatMap((u) => u.founding ? [u.founding] : []);
  /** Cities with land: the capital and the towns. The capital is not in s.towns, so whatever governs, employs, counts or backs up a town never meets it. */
  const landed = () => [capitalOf(s), ...s.towns].filter(Boolean);
  const claims = () => [...landed(), ...wagons()];
  const cities = openCities({ home, world, now, log, runs: courier !== null, program: courier, land: () => ({ claims: claims(), towns: s.towns, finds: s.finds, explored: s.explored }) });
  /** What new ground has to keep away from. City states are no claims: a town never gives way to one. */
  const taken = () => [...claims(), ...cities.placed()];
  /** Gives the office its city: when it begins, for one from before there were capitals, and when an older version has put a town in its way. */
  function placeCapital(office) {
    const spot = capitalSite(world, s, cities.placed());
    if (!spot) return;
    office.capital = { name: office.capital?.name ?? CAPITAL_NAME, ...spot };
    rules.revealTown(world, s, spot);
  }
  if (s.chancellor && isCrowded(s.chancellor.capital, [...s.towns, ...wagons(), ...cities.placed()])) placeCapital(s.chancellor);
  const foundings = () => [...wagons(), ...s.finds.flatMap((f) => f.founding ? [f.founding] : [])];
  /** Standing towns and foundations that have not yet raised a town. */
  const settlements = () => [...s.towns, ...foundings()];
  const settledLand = () => [...claims(), ...s.finds.flatMap((f) => f.founding && !f.prepared.blocked ? [f.founding] : [])];
  /** All that somebody governs: the settlements, and the chancellor's office, which has no land, workers or trade. For what is about the governor and not about a town. */
  const offices = () => [...settlements(), ...chancellor.seats()];
  const officeOf = (id) => offices().find((t) => t.id === id);
  /** Whose office this agent holds, or undefined. */
  const heldBy = (agent) => offices().find((t) => t.governor === agent);
  /** Offices whose governor can change, or change models: not while a town is still being founded. */
  const standingOffices = () => [...s.towns, ...chancellor.seats()];
  /** All whose model the map changes by itself. Advisors and their visits look like a town there, see advisors.mjs. */
  const movers = () => [...standingOffices(), ...advisors.seats()];
  /** The agents the player speaks to: governors, the chancellor, advisors, and scouts that have been given a question. */
  const leads = () => [...offices().map((t) => t.governor), ...advisors.leads(), ...s.units.flatMap((u) => (u.agent ? [u.agent] : []))].filter((a) => a.id);
  /** Those, the workers, and the agents of visits that are under way. */
  const everyone = () => [...leads(), ...Object.values(s.agents), ...advisors.visitors()];
  function save(options) {
    approvals?.saveTalk(); // keep replies before moving the durable transcript cursor past them
    store.save(s, options);
    unsaved = false;
  }
  /** Saves, or goes on without: the map says so, and the next save tries again. */
  function trySave() {
    try {
      save();
    } catch (error) {
      if (!unsaved) log("save", error.message);
      unsaved = true;
    }
  }
  function directoryNow() {
    const name = chancellor.known();
    return directoryText(settlements().filter((t) => t.governor.id), regions, name && { name, id: s.chancellor.governor.id });
  }
  const saveDirectory = () => store.write("towns.md", directoryNow());

  function renameLead(agent, name, face, directory) {
    const before = { name: agent.name, face: agent.face };
    Object.assign(agent, { name, ...(face && { face }) });
    try {
      save({ sure: true });
    } catch {
      Object.assign(agent, before);
      refuse("The app cannot write to its disk, so the name did not change. Try again later.", 507);
    }
    try {
      directory();
    } catch (error) {
      log("rename", error.message);
      return { notice: `The name is ${name} now, but the list that agents read could not be updated.` };
    }
  }

  // ---- Time

  function advance() {
    rules.runClock(world, s, now());
    arrive();
  }

  /** If the reservation was lost, look outward by hex distance for a legal site the wagon can reach. */
  function resite(town, wagon) {
    const others = claims().filter((t) => t !== town);
    if (canSettle(world, others, town).ok) return true;
    const queue = [], seen = new Set([key(town.q, town.r)]);
    const spread = ({ q, r }) => {
      for (const [a, b] of neighbors(q, r)) {
        const k = key(a, b), tile = world.tiles.get(k);
        if (!tile || seen.has(k)) continue;
        seen.add(k);
        queue.push(tile);
      }
    };
    spread(town);
    for (const spot of queue) {
      if (canSettle(world, others, spot).ok) {
        const plan = wagon && findPath(world, wagon, spot);
        if (!wagon || plan) {
          const when = now();
          Object.assign(town, at(spot), { resited: { ...at(town), at: when } });
          if (wagon) {
            rules.wakeClock(s, when);
            wagon.plan = plan.length > 1 ? plan : null;
          } else rules.revealTown(world, s, town);
          return true;
        }
      }
      spread(spot);
    }
    return false; // keep the wagon and its governor if nowhere is free
  }
  function repairSites() {
    const occupied = new Set();
    for (const town of s.towns.toSorted((a, b) => a.founded - b.founded)) {
      if (occupied.has(key(town.q, town.r))) resite(town);
      occupied.add(key(town.q, town.r));
    }
    for (const u of s.units) if (u.founding) resite(u.founding, u);
  }

  /** A town stands only when both the ground and the governor are ready. */
  function arrive() {
    const stand = (town) => {
      town.founded = now();
      if (town.opening) {
        const receipt = s.prepared.find((r) => r.townId === town.id);
        receipt.stood = town.founded;
        const recent = s.prepared.filter((r) => r.stood > town.founded - 86_400_000 && r.stood <= town.founded).length;
        if (recent === 3) town.foundingNotice = "This is your third prepared town in a day, and all governors share the same accounts.";
      }
      delete town.find;
      delete town.opening;
      s.towns.push(town);
      rules.revealTown(world, s, town);
    };
    for (const u of s.units.filter((u) => u.founding?.governor.id && !u.plan)) {
      const town = u.founding;
      if (abandoning.has(town.id) || !resite(town, u) || u.plan) continue;
      s.units = s.units.filter((other) => other !== u);
      stand(town);
    }
    if (!s.finds.some((f) => f.prepared)) return;
    placePrepared();
    if (!s.finds.some((f) => f.founding?.governor.id && !f.prepared.blocked && !abandoning.has(f.founding.id))) return;
    s.finds = s.finds.filter((f) => {
      const town = f.founding;
      if (!town?.governor.id || f.prepared.blocked || abandoning.has(town.id)) return true;
      stand(town);
      return false;
    });
  }

  // ---- Who governs

  /** Everybody else with a name: governors, the chancellor, those about to take over, and advisors. one: a town, the chancellor's office, or the agent of an advisor. */
  const otherPeople = (one) => [...offices().filter((t) => t !== one).flatMap((t) => preparing(t) ? [t.governor, t.handover.person] : [t.governor]),
    ...advisors.leads().filter((agent) => agent !== one)];
  /** The office that this agent held before somebody else did: a town, or the chancellor's. */
  const formerTown = (id) => offices().find((t) => t.formerGovernors?.some((g) => g.id === id));
  /** What a governor has not heard yet: its town's new name, its own, the rules its charter lacks, and who is chancellor. An advisor and the chancellor hear what concerns them. */
  function newsFor(agent, advise) {
    const town = settlements().find((t) => t.governor === agent), isHe = agent === s.chancellor?.governor, chief = !isHe && chancellor.known();
    const advisor = advisors.of(agent);
    if (!town && !isHe && !advisor) return;
    const tells = {
      ...(town?.renamed && { town: town.name }), ...(agent.knows !== agent.name && { name: agent.name }), ...(town && !agent.knowsStaffing && { rules: true }),
      ...(town && advise && agent.advised !== ADVISOR_EDITION && advisors.any() && { advised: ADVISOR_EDITION }),
      ...(advisor && !agent.knowsTools && { tools: true }),
      ...(town && !agent.knowsHands && { hands: true }),
      ...(town && !agent.knowsAsks && { asks: true }),
      ...(chief && agent.knowsChancellor !== chief && { chancellor: chief }),
      ...(isHe && s.chancellor.profileNews && { profile: s.chancellor.profile.folder }),
      ...(isHe && agent.knowsTelegram !== RULE_AGE && telegram?.isOn() && { telegram: RULE_AGE }),
    };
    if (Object.keys(tells).length) return tells;
  }
  /**
   * What a governor knows once a message has arrived. Only what that message carried counts.
   */
  function learned(governor, tells = {}) {
    const town = settlements().find((t) => t.governor === governor);
    if (tells.town && tells.town === town?.name) delete town.renamed;
    if (tells.name) governor.knows = tells.name;
    if (tells.rules) governor.knowsStaffing = true;
    if (tells.hands) governor.knowsHands = true;
    if (tells.asks) governor.knowsAsks = true;
    if (tells.advised && governor.advised !== ADVISOR_EDITION) governor.advised = tells.advised;
    if (tells.tools) governor.knowsTools = true;
    if (tells.chancellor) governor.knowsChancellor = tells.chancellor;
    if (tells.profile && tells.profile === s.chancellor?.profile.folder) delete s.chancellor.profileNews;
    if (tells.telegram) governor.knowsTelegram = tells.telegram; // true denotes the original wire format
    if (tells.votes) votes.told(tells.votes);
  }

  // ---- Paseo

  const townOf = (id) => settlements().find((t) => t.id === id);

  /** Which town an unfamiliar agent works for: its creators first, then its label. */
  function employer(row, rows) {
    if (["governor", OFFICE].includes(row.labels["civ.role"])) return;
    let parent = row.parentId;
    for (let depth = 0; parent && depth < 20; depth++) {
      const town = settlements().find((t) => t.governor.id === parent) ?? formerTown(parent) ?? townOf(s.agents[parent]?.town);
      if (town) return town === s.chancellor ? undefined : town; // he has no workers
      parent = rows.get(parent)?.parentId;
    }
    return townOf(row.labels["civ.town"]);
  }

  const status = (row) =>
    row.archived || row.status === "closed" ? "gone"
      : row.status === "error" ? "error"
      : row.status === "initializing" ? "starting"
      : row.status === "running" ? (row.permissions?.length ? "waiting" : "working")
      : "idle";
  const model = (provider) => MODELS.find((m) => m.id === provider)?.name ?? provider?.split("/").at(-1) ?? "";

  const crew = (improvement) => Object.values(s.agents).filter((a) => a.improvement === improvement.id);
  const busy = (improvement) => crew(improvement).some((a) => a.outcome === null);

  /** Finds the new worker a place to build, and the building it works on. */
  function employ(town, row) {
    const kind = Object.hasOwn(KINDS, row.labels["civ.kind"] ?? "") ? row.labels["civ.kind"] : kindOf(row.title);
    const [, q, r] = /^\s*(-?\d{1,3})\s*,\s*(-?\d{1,3})\s*$/.exec(row.labels["civ.tile"] ?? "") ?? [];
    const place = q && placed(+q, +r), wanted = place && key(place.q, place.r);
    const land = settledLand(), hasSite = land.includes(town);
    const own = (test) => hasSite ? town.improvements.find(test) : undefined;
    const free = hasSite ? buildable(world, land, town, cities.placed()) : [];
    const plan = own((i) => i.status === "planned" && key(i.q, i.r) === wanted);
    const spot = free.find((t) => t.key === wanted);
    let site = plan || (!spot && own((i) => key(i.q, i.r) === wanted));
    site ||= !spot && own((i) => i.status === "planned" && i.kind === kind);
    const tile = !site && (spot ?? free[0]);
    if (tile) {
      site = { id: "work-" + randomUUID().slice(0, 8), ...at(tile), level: 1, built: false };
      town.improvements.push(site);
    }
    if (!site && hasSite) {
      const standing = town.improvements.filter((i) => i.status !== "planned")
        .sort((a, b) => busy(a) - busy(b) || a.level - b.level);
      site = standing.find((i) => i.kind === kind) ?? standing[0];
    }
    const upgrade = Boolean(site?.built) && !busy(site);
    if (site && !site.built && !busy(site))
      Object.assign(site, { kind, title: row.title, status: "building", at: now(), workerId: row.id });
    return {
      town: town.id, title: row.title, kind, ...at(site ?? town), improvement: site?.id ?? null, upgrade,
      startedAt: time(row.createdAt, now()), outcome: null,
    };
  }

  /** Whether nobody can say how an agent ended that Paseo has unloaded. Then it stays as it was, and is not done. */
  const isUnsure = (row, isCertain) => Boolean(row) && !isCertain && ["closed", "idle"].includes(row.status);

  function track(agent, row, isCertain) {
    if (isUnsure(row, isCertain)) {
      if (!agent.status) Object.assign(agent, { status: "idle", provider: model(row.provider), updatedAt: row.updatedAt, permissions: [] });
      return;
    }
    const stopped = agent.status === "error"; // and unless it has failed, it waited to go on
    agent.status = status(row);
    agent.title = row.title;
    agent.provider = model(row.provider);
    agent.updatedAt = row.updatedAt;
    agent.permissions = row.permissions ?? [];
    linger(agent, row);
    if (["starting", "working", "waiting"].includes(agent.status) || agent.waits) agent.outcome = null;
    else if (agent.status === "error") agent.outcome = limits.waits(agent) ? null : "failed";
    else if (agent.outcome === null || (agent.outcome === "failed" && agent.status === "idle")) finish(agent, stopped);
  }

  /** Its turn is over, but it left something running or wants to hear from another agent. Then it may go on by itself, or never. */
  function linger(agent, row) {
    if (agent.status === "idle" && row.waitingOn > 0) agent.waits = waits.of(row, agent.waits);
    else delete agent.waits;
  }
  /** Whether nobody can say how a worker ended, and that for a while already. */
  const isLost = (agent) => agent.outcome === null && now() - agent.unseen > LOST_MS;
  /** Whether a worker is really at it, or will be soon. What it left running long ago no longer counts. */
  const isOut = (agent) => agent.outcome === null && !isLost(agent) && !(agent.waits && now() - agent.waits.at > LEFT_MS);

  /** @param stopped whether it was archived where an error had stopped it, so its work is not done */
  function finish(agent, stopped) {
    if (stopped && agent.status === "gone") return void (agent.outcome = "failed");
    agent.outcome = "done";
    const site = townOf(agent.town)?.improvements.find((i) => i.id === agent.improvement);
    if (!site) return;
    if (agent.upgrade) site.level = Math.min(3, site.level + 1);
    agent.upgrade = false;
    site.built = true;
  }

  function inspectSites(town) {
    town.improvements = town.improvements.filter((i) => i.status !== "planned" || now() - i.at < PLAN_MS || crew(i).length);
    for (const site of town.improvements) {
      const builders = crew(site);
      if (!builders.length) continue;
      const builder = builders.find((a) => a.outcome === null);
      const next = builder ? "building" : site.built ? "done" : "failed";
      if (next !== site.status) Object.assign(site, { status: next, at: now() });
      site.workerId = builder?.id ?? null;
    }
  }

  function trackLead(g, row, rowsAt, town) {
    if (!row && time(g.startedAt, 0) >= rowsAt) return; // started after the list was read
    // Paseo unloads quiet agents. A closed one wakes on the next message.
    const next = !row ? "gone" : row.status === "closed" ? "idle" : status(row);
    if (next !== g.status && ["error", "gone"].includes(next)) g.troubleAt = now();
    g.status = next;
    g.permissions = row?.permissions ?? [];
    if (!row) return;
    g.title = row.title;
    if (town) g.ownList = row.labels["civ.models"] === "listed";
    if (town && row.provider && row.provider !== g.model) {
      if (!town.modelMove) {
        delete g.backupAfter;
        if (g.model) noteSwitch(town, town.model, { at: now(), from: g.model, to: row.provider, why: "outside" });
      }
      g.model = row.provider;
      g.modelSince = g.model === town.model && !g.modelSince ? time(row.createdAt, now()) : now();
      g.modelReason = g.model === town.model ? null : "Paseo changed models without reporting why.";
    }
    g.provider = model(row.provider);
    g.updatedAt = row.updatedAt;
    linger(g, row);
    g.delegating = row.waitingOn > 0 || row.heartbeats > 0;
    g.running = row.running > 0; // programs of its own, which end when it changes to another one
  }

  async function poll() {
    const rowsAt = now();
    const list = await paseo.list();
    const rows = new Map(list.map((row) => [row.id, row]));
    // Archived agents leave the list. After a gap, ask for the ones that came and went.
    if (rowsAt - caughtUpAt > CATCH_UP_MS) {
      const employers = [...settlements().map((t) => t.governor), ...advisors.leads()].filter((lead) => lead.id);
      await pool(employers, async (lead) => {
        const made = await paseo.children(lead.id).catch((error) => (log("catch up", error.message), []));
        for (const row of made) if (!rows.has(row.id)) rows.set(row.id, row);
      });
      caughtUpAt = rowsAt;
    }
    await recover(rows);
    await chancellor.recover(rows);
    await dismissLate(rows.values());
    await changes.sweep(list);

    const fresh = [...rows.values()].filter((row) => !s.agents[row.id]).sort((a, b) => time(a.createdAt, 0) - time(b.createdAt, 0));
    for (const row of fresh) {
      if (leads().some((lead) => lead.id === row.id)) continue;
      if (advisors.sender(row)) continue; // a visit is no worker
      const town = employer(row, rows);
      if (town) s.agents[row.id] = { id: row.id, ...employ(town, row) };
    }
    // The map can be asked for while the inspections below are under way, so nobody may be half known by then.
    for (const row of fresh) if (s.agents[row.id]) track(s.agents[row.id], row);
    const ours = [...rows.values()].filter((row) => !row.archived &&
      (s.agents[row.id] || leads().some((lead) => lead.id === row.id)));
    // Inspections share a deadline. Start with another agent each time so none is always last.
    ours.push(...ours.splice(0, polls++ % (ours.length || 1)));
    const known = (id) => (s.agents[id] ?? leads().find((lead) => lead.id === id))?.permissions;
    const other = ours.filter((row) => !advisors.leads().some((lead) => lead.id === row.id)); // the app answers what advisors ask for with a tool
    for (const row of await enrich(other.map((row) => ({ ...row, permissions: known(row.id) }))))
      rows.set(row.id, { ...row, permissions: row.permissions.filter((p) => !desk.settledSince(row.id, p.id, rowsAt)) });
    await pool(other.filter((row) => rows.get(row.id).permissions.some((p) => isAskTool(p.tool))), async ({ id }) => {
      const asks = rows.get(id).permissions.filter((p) => isAskTool(p.tool)), fresh = asks.filter((p) => !Object.assign(p, desk.askedAs(id, p.id)).asks);
      const found = fresh.length && await paseo.tail(id, ASKED_ITEMS).then((items) => askedWith(items, fresh.map((p) => p.id), desk.calls(id)), (error) => log("question", error.message));
      if (found) for (const p of fresh) Object.assign(p, found.get(p.id));
    });

    await waits.see(ours.filter((row) => row.status === "idle" && row.waitingOn > 0));
    const moving = new Set(movers().filter((t) => t.modelMove).map((t) => t.governor.id));
    const certain = new Set();
    await pool(everyone(), async (agent) => {
      // The persisted model change owns this stop until we know whether the daemon applied it.
      if (!moving.has(agent.id) && await limits.see(agent, rows.get(agent.id), false, Boolean(advisors.visitBy(agent.id)))) certain.add(agent.id);
    });
    for (const agent of Object.values(s.agents)) {
      const row = rows.get(agent.id);
      if (row) track(agent, row, certain.has(agent.id));
      else if (agent.status !== "gone") {
        const stopped = agent.status === "error";
        Object.assign(agent, { status: "gone", permissions: [] });
        desk.gone((d) => d.agentId === agent.id, "Its agent was archived");
        if (agent.outcome === null) finish(agent, stopped);
      }
    }
    for (const lead of leads()) {
      const row = rows.get(lead.id), advisor = advisors.of(lead);
      if (moving.has(lead.id) || !isUnsure(row, certain.has(lead.id)))
        trackLead(lead, row, rowsAt, heldBy(lead) ?? (advisor && advisors.seat(advisor)));
    }
    if (offices().some(({ governor }) => governor.delegating)) refreshSchedules();
    refreshChains();
    for (const town of settlements()) inspectSites(town);
    await checks.look(rows, rowsAt); // first, because visits can wait for one
    await advisors.look(rows, rowsAt, certain);
    desk.permissions([
      // Advisors and their visits are not here: the app answers what they ask, see advisors.mjs.
      ...leads().filter((lead) => !advisors.of(lead)).map((lead) => {
        const u = s.units.find((u) => u.agent === lead);
          return { id: lead.id, by: asker(settlements().find((t) => t.governor === lead), u, undefined, lead), permissions: lead.permissions, at: time(lead.updatedAt, now()) };
      }),
      ...Object.values(s.agents).map((a) => ({
        id: a.id, by: { ...asker(townOf(a.town)), from: a.title }, permissions: a.permissions ?? [], at: time(a.updatedAt, now()),
      })),
    ]);
    await pool(ours, (row) => {
      const town = townOf(s.agents[row.id]?.town) ?? settlements().find((t) => t.governor.id === row.id);
      const lead = leads().find((lead) => lead.id === row.id);
      return (town || lead) && read(row, lead, town);
    });
    for (const u of s.units.filter((u) => u.study)) await conclude(u);
    advisors.post();
    directions.post();
    s.officeEnded = directions.follow(s.officeEnded);
    return certain;
  }

  async function refresh() {
    if (now() >= nextPrepared) {
      nextPrepared = now() + PREPARED_LOOK_MS;
      scanPrepared();
      trySave();
    }
    if (!polling && !leaving && now() - polledAt >= pollMs) {
      stale = false;
      let certain;
      polling = poll().then((seen) => {
        certain = seen;
        online = true;
      }, (error) => {
        online = false;
        log("poll", error.message);
      }).finally(() => {
        polledAt = stale ? -Infinity : now();
        polling = null;
        if (ending) return;
        advance();
        trySave();
        tellFeed();
        letGo();
        if (online) {
          if (!leaving) finishLeaving();
          noteCards();
          tend(certain); // what is told while Paseo is away would come too late
        }
      });
    }
    return polling;
  }

  const waiting = new Set(); // for whom a message waits because a safety check stopped them
  /** Why a message waits for its agent to get another model, or false. */
  function holdsFor(m) {
    const agent = [...leads(), ...advisors.visitors()].find((a) => a.id === m.to);
    if (!safety.holds(agent, m)) return false;
    waiting.add(m.to);
    return `${agent.name ?? "Your scout"} gets it on another model. A safety check stopped the one before`;
  }
  /** Lets go of what waited for an agent that has gone on. */
  function letGo() {
    if (!waiting.size) return;
    waiting.clear();
    messages.start(); // whoever still stands there is noted anew
  }

  function unpauseModel(town, move) {
    delete town.modelMove;
    try { save({ sure: true }); } catch (error) { town.modelMove = move; throw error; }
    messages.start();
    expire();
  }

  /** Archives everybody in a town and its workspace. Again, when the app stopped in the middle: who has gone already is left alone. */
  async function vacate(town) {
    const live = new Map((await paseo.list()).map((row) => [row.id, row]));
    const team = [...live.values()].filter((row) => row.id !== town.governor.id &&
      (s.agents[row.id] ? s.agents[row.id].town === town.id : employer(row, live) === town));
    const failed = [];
    // The governor goes last, so a failure never leaves workers without one.
    await pool(team, (row) => paseo.archive(row.id).catch(() => failed.push(row.id)));
    if (failed.length) throw new Error("could not archive " + failed.join(", "));
    for (const row of live.values())
      if (row.id === town.governor.id || (!s.towns.includes(town) && isFoundingGovernor(town, row)) || (town === s.chancellor && row.labels["civ.role"] === OFFICE && row.workspaceId === town.workspaceId)) await paseo.archive(row.id);
    if (town.workspaceId) await paseo.archiveWorkspace(town.workspaceId);
  }
  function strikeTown(town) {
    const wasTown = s.towns.includes(town);
    callOff(town);
    s.towns = s.towns.filter((t) => t !== town);
    // Someone always remains to found the next town.
    if (wasTown && !s.towns.length && !s.units.some((u) => u.type === "settler")) s.units.push(unit("settler", town));
    saveDirectory();
  }
  async function dismiss(u) {
    if (u.agent && u.agent.status !== "gone") await paseo.archive(u.agent.id);
    if (u.workspaceId) await paseo.archiveWorkspace(u.workspaceId);
  }
  function strikeUnit(u) {
    if (u.agent) delete s.reads[u.agent.id];
    s.units = s.units.filter((o) => o !== u);
    desk.gone((d) => d.by.unitId === u.id, "Its scout was disbanded");
  }
  /** Notes on disk that the player gives this up, before anybody is archived. If that fails, it stays, and is not given up later. */
  async function giveUp(it, archive, failure) {
    it.leaving = now();
    try {
      save({ sure: true });
      await command(archive, failure);
    } catch (error) {
      delete it.leaving;
      throw error;
    }
  }
  /** What the player gave up just before the app stopped comes to its end. */
  function finishLeaving() {
    const go = (it, archive, strike) => {
      abandoning.add(it.id);
      const mine = archive(it).then(() => strike(it), (error) => {
        log("give up", error.message);
        if (!paseo.unreachable(error)) delete it.leaving; // it stays, as when that fails at once
      }).catch((error) => log("give up", error.message)).finally(() => {
        abandoning.delete(it.id);
        clearing.delete(mine);
        expire();
        trySave();
        tellFeed();
      });
      clearing.add(mine);
    };
    for (const town of settlements().filter((t) => t.leaving && !abandoning.has(t.id))) go(town, vacate, strikeTown);
    for (const c of chancellor.seats().filter((c) => c.leaving && !abandoning.has(c.id))) go(c, vacate, (c) => chancellor.strike(c, directions.takeBack));
    for (const u of s.units.filter((u) => u.leaving && !abandoning.has(u.id))) go(u, dismiss, strikeUnit);
  }

  /** No change of model launches a governor. The saved intent is also the mail lock. */
  function finishModel(town, move, result) {
    const g = town.governor, stop = [g.limit, g.safety].find((one) => one?.id === move.stop) ?? null, checked = stop !== null && stop === g.safety;
    if (move.program && result === "unavailable") {
      noProgramsUntil = now() + NO_PROGRAMS_MS; // until then the player decides, see tendOffer
      if (move.manual) missWish(town, move, `Paseo cannot move ${g.name} to another program here.`);
      return unpauseModel(town, move);
    }
    if (result === "changed" || result === "untold") {
      if (move.manual) holdChoice(town, move.to);
      const primary = move.to === homeOf(town);
      if (!move.manual) { // otherwise the player wants it there, see holdChoice
        if (stop && !checked && (primary || move.from === homeOf(town))) town.primaryLimit ??= { ...stop };
        else if (primary) delete town.primaryLimit;
        if (primary) reachHome(town);
        else if (checked && move.from === homeOf(town)) town.away = { chosen: true }; // back there, the same check would wait
        else if (move.from === homeOf(town) || !town.away) leaveMain(town, { at: now(), frees: move.frees ?? null });
      }
      if (checked && !move.manual) town.checked = { from: move.from, to: move.to, at: now() };
      else delete town.checked;
      noteSwitch(town, move.manual ? town.model : homeOf(town), { ...move, why: move.manual ? (move.by ? "agent" : "player") : checked ? "safety" : move.removed ? "removed" : "limit" });
      Object.assign(g, {
        model: move.to, provider: model(move.to), modelSince: move.at,
        modelReason: move.to === town.model ? null : move.by ? `${move.by} requested this listed backup locally.` : move.manual || primary ? "The player chose this listed backup." :
          checked ? "The map switched to this backup." : // the page says why, see `stoppedBy` in failover.mjs
          move.removed ? "The previous backup was removed. The map switched to the next listed model with room." :
          `${model(move.from)} hit its usage limit. The map switched to this backup.`,
      });
      delete g.modelMoveError;
      delete g.backupAfter;
      if (stop) {
        if (BUSY.includes(g.status)) stop.on = false; // a turn started outside the map meanwhile
        checked ? safety.moved(g, move.to) : limits.moved(stop, move.to);
        if (move.program && result === "changed") (checked ? safety : limits).told(g, stop.id); // its first message there says it
      }
      if (move.program) {
        const old = town.memory;
        town.memory = move.id; // names the file that a governor who lost its memory reads
        if (old) changes.forget(old).catch((error) => log("change of model", error.message));
        if (result === "untold") g.modelMoveError = `${g.name} runs on ${model(move.to)} now, but the map could not tell what it was doing. Write to it.`;
      }
    } else if (result === "busy" && move.program) {
      if (move.manual && town.wish) town.wish.again = now() + MODEL_SETTLE_MS; // it costs the governor a report each time
      else if (stop) stop.moveAfter = now() + MODEL_SETTLE_MS;
      else g.returnAfter = now() + MODEL_SETTLE_MS;
    } else if (result !== "busy" && result !== "unchanged") {
      if (move.program) changes.forget(move.id).catch((error) => log("change of model", error.message));
      if (stop) {
        const failed = (stop.failed ??= []);
        failed.push(move.to);
        stop.moveAfter = now() + MODEL_SETTLE_MS * 2 ** (failed.length - 1);
        if (failed.length >= MODEL_TRIES) checked ? stop.end ??= "failed" : stop.modelTried = true;
      } else if (move.manual); // the map does not try that again by itself
      else if (move.program) { // each attempt costs the governor a report
        const failures = (town.away ??= { stay: 0 }).failures = (town.away.failures ?? 0) + 1;
        g.returnAfter = now() + CROSS_AGAIN_MS * failures;
      } else g.returnAfter = now() + MODEL_SETTLE_MS;
      if (move.manual && town.wish) missWish(town, move, result === "unavailable" ? "The map could not reach Paseo's model settings." : "Paseo did not confirm the change.");
      else g.modelMoveError = (result === "unavailable" ? "The map could not reach Paseo's model settings. Nothing changed." : "Paseo did not confirm the model change.") +
        (stop?.modelTried || stop?.end || (move.manual && !stop) ? "" : " The map tries again.");
    }
    unpauseModel(town, move);
  }

  /** It has the model again that the map leads it back to. On one that the player chose, nothing waits for the main one. */
  function reachHome(town) {
    comeBack(town, now());
    if (homeOf(town) !== town.model) town.away = { chosen: true };
  }
  /**
   * The player's choice counts from now on. It takes the place of the main model without changing the saved policy: at a limit the
   * map finds another listed one and comes back here, and no reset of the main model takes it away.
   */
  function holdChoice(town, id) {
    for (const old of ["choice", "wish", "primaryLimit"]) delete town[old];
    if (id !== town.model) town.choice = id;
    reachHome(town);
    delete town.lastBack; // how long the one before lasted says nothing about this one
    forgive(town.governor, id);
  }
  /** What the player chose did not come. It stands with the choice until they choose again. */
  function missWish(town, { to, from }, why) {
    if (town.wish) town.wish = { to, at: now(), error: `${why} ${town.governor.name} is still on ${model(from)}.` };
  }

  /** An answer to a question that is out of sight can wait for long. The agent does not wait for it. */
  const isStuck = (m) => m.state === "waiting" && [TOO_FAR, NOT_THERE].includes(m.reason);
  const currentModel = (town) => town.governor.model ?? town.model;
  /**
   * Whether OMP's own list on this machine put a governor on a model. Those started before governors had a list keep following it
   * until the next change of governor, because Paseo cannot change that in a running agent. The player wrote that list too, so
   * such a model is no reason to hold back orders. One that the player took off the governor's list is. OMP may start from any
   * model the governor is allowed to use. What it said ten minutes ago no longer counts.
   */
  function byMachine(town, id = town.governor.model) {
    const g = town.governor;
    return !g.ownList && !g.takenOff?.includes(id) && !governorModels(town).includes(id) && now() - listsAt < 10 * 60_000 &&
      governorModels(town).some((from) => from.startsWith("omp/") && machineModels(machineLists, from).includes(id));
  }
  const isOutside = (town) => Boolean(town.governor.model) && !governorModels(town).includes(town.governor.model) && !byMachine(town);
  const knownModel = (id) => MODELS.some((m) => m.id === id);
  /** Between two turns. Its workers, what it left running and what waits in Paseo stay with the agent, so none of that is in the way. */
  const modelQuiet = (town) => !ending && !leaving && !town.handover && !abandoning.has(town.id) && !existsSync(home + ".updating") &&
    !messages.has((m) => m.to === town.governor.id && ["sending", "checking"].includes(m.state)) && !town.governor.permissions?.length;
  const quietTurn = (g) => g.status === "idle" && !g.limit?.on && g.limit?.on !== false;
  const stoppedTurn = (g, stop) => g.status === "error" && [g.limit, g.safety].includes(stop) && stop.version === g.updatedAt;
  const isWished = (town) => Boolean(town.wish && !town.wish.error);
  /** Whether the player's choice can be carried out now, and which stop it would end: { stop }, or null. */
  function readyToChoose(town) {
    const g = town.governor, stop = g.limit?.on ? g.limit : g.safety?.on ? g.safety : null;
    const rests = stop ? stoppedTurn(g, stop) && (stop === g.safety || !stop.sentAt || stop.off) : ["idle", "error"].includes(g.status);
    return modelQuiet(town) && rests ? { stop } : null;
  }
  const beginChoice = (town, to, stop, by) => beginModel(town, { from: currentModel(town), to, stop: stop?.id ?? null, at: now(), manual: true, by, ...(stop && stop === town.governor.safety && { safety: true }) });
  /**
   * Carries out what the player chose while the agent was in the middle of a turn, as soon as that is over. It needs no measured
   * room: the player knows best. `wish`: { to, at }, with `again`, not before when, or `error`, why it did not come.
   */
  async function tendWish(town) {
    const { governor: g, wish } = town, from = currentModel(town), ready = readyToChoose(town);
    if (g.status === "gone" || !knownModel(wish.to)) delete town.wish;
    else if (from === wish.to) holdChoice(town, from); // somebody in Paseo was faster
    // What it left running would end with a move to another program.
    else if (ready && now() >= (wish.again ?? 0) && !(g.running && !switchesInPlace(from, wish.to))) await beginChoice(town, wish.to, ready.stop);
  }

  const moves = programs({
    now, log, save: () => save({ sure: true }), nameOf: model, settings: launchSettings, sender: openSender, scratch: store.scratch("changing-model"), signal: stopping.signal,
    ...(changeProgram && { change: changeProgram }),
    brief: (town, move) => changes.brief(town, { id: move.id, plan: planOf(town.governor) ? town.governor.report : null, report: town.governor.report,
      charter: governorOrder({ ...town, model: move.to }, { moved: true }).prompt }),
  });
  let noProgramsUntil = -Infinity; // this Paseo cannot move an agent to another program
  /** Whether the map still tries to take a governor to a model in another program by itself. stop: the limit it stands at, or null. */
  const crosses = (town, stop) => now() >= noProgramsUntil && (stop ? !stop.modelTried : (town.away?.failures ?? 0) < CROSS_TRIES);
  async function stepProgram(town, move) {
    let result;
    try { result = await moves.step(town, move); }
    catch (error) { log("governor model", error.message); }
    if (ending || leaving || town.modelMove !== move) return;
    expire();
    if (result) finishModel(town, move, result);
  }
  async function beginModel(town, move) {
    // Paseo still calls that an error, or it is one that the player wants to end with another model.
    if (!move.stop && (town.governor.safety?.back || (move.manual && town.governor.status === "error"))) move.stands = true;
    if (!switchesInPlace(move.from, move.to)) Object.assign(move, moves.plan(randomUUID().replaceAll("-", ""), move.stop));
    town.modelMove = move;
    try { save({ sure: true }); } catch (error) { delete town.modelMove; throw error; }
    if (move.program) return stepProgram(town, move);
    let result;
    try { result = await changeModel(town.governor.id, move); }
    catch (error) { log("governor model", error.message); result = "unknown"; }
    if (ending) return;
    if (result === "changed" || result === "unknown") expire();
    else finishModel(town, move, result);
    return result;
  }

  function offeredModel(town) {
    const offer = modelOffers.get(town.id);
    return offer?.agent === town.governor.id && offer.from === currentModel(town) && offer.policy === town.backupModels &&
      !town.handover && !town.modelMove && !isPaused(town.governor) ? offer : null;
  }

  async function tendOffer(town) {
    const g = town.governor, from = currentModel(town), primary = homeOf(town), primaryLimit = town.primaryLimit;
    const models = governorModels(town), current = models.indexOf(from), policy = town.backupModels;
    const still = () => town.governor === g && policy === town.backupModels && currentModel(town) === from &&
      !town.handover && !town.modelMove && !isPaused(g);
    if (!g.id || g.status === "gone" || g.safety?.on || !still()) {
      modelOffers.delete(town.id);
      return;
    }
    const limit = g.limit;
    const stop = limit?.on && !limit.sentAt && limit.movedTo !== from ? limit : null;
    const removed = current < 0 && g.backupAfter !== undefined;
    const interrupted = stop && (current < 0 || !await limits.available([from], stop.at, { staying: true }));
    // A lower-priority cross-provider backup has nothing to do while the current one is doing its job.
    const options = interrupted || removed ? models.slice(removed ? g.backupAfter + 1 : 1)
      : primaryLimit && current > 0 ? models.slice(1, current) : [];
    const across = (id) => id !== from && knownModel(id) && !switchesInPlace(from, id) && !avoids(g, id);
    const returnNow = from !== primary && across(primary) && (primary !== NEON || quietTurn(g) || stop);
    const choices = (returnNow ? removed ? [...options, primary] : [primary, ...options] : options).filter(across);
    const since = stop?.at ?? g.modelSince ?? 0;
    let offer;
    for (const id of choices) {
      if (!still()) return;
      const room = id === NEON ? await limits.neonRoom(since) :
        await limits.available([id], since, { returning: id === primary }) ? "open" : "full";
      // What the map does by itself it does not offer, unless something that would end with the old program runs for too long.
      const heldUp = (stop ?? town.away)?.heldUp;
      if (room === "open" && crosses(town, stop) && !(heldUp && now() - heldUp >= LEFT_MS)) break;
      if (room !== "full") {
        offer = { agent: g.id, model: id, from, policy, unknown: room === "unknown",
          at: primaryLimit?.at ?? stop?.at ?? g.modelSince ?? town.founded };
        break;
      }
    }
    if (!still()) return;
    if (offer) modelOffers.set(town.id, offer);
    else modelOffers.delete(town.id);
  }

  /** Whether a model has measured room, see `available` and `neonRoom` in limits.mjs. */
  const hasRoom = async (id, since, how) => (id === NEON ? await limits.neonRoom(since, how) === "open" : Boolean(await limits.available([id], since, how)));

  /** The listed models that a governor can still go on with after a safety stop, the main one first. */
  const modelsLeft = (town, from = currentModel(town)) => governorModels(town).filter((id) => id !== from && id !== town.governor.safety?.model && knownModel(id) &&
    !avoids(town.governor, id) && (switchesInPlace(from, id) || now() >= noProgramsUntil));
  /**
   * A governor whose turn a safety check stopped goes on with another model, once: the main one or else the listed ones in their order, as
   * soon as one has room. The conversation stays as it is. Nobody goes back to a model that has stopped it.
   */
  async function tendStop(town, stop) {
    const g = town.governor, from = currentModel(town), policy = town.backupModels;
    // Somebody in Paseo has given it another model meanwhile.
    if (from !== (stop.movedTo ?? stop.model)) return safety.moved(g, from);
    const left = modelsLeft(town, from), tries = (id) => stop.failed?.filter((other) => other === id).length ?? 0;
    if (stop.end === "none" && left.length) stop.end = null; // the player has added one
    const still = () => modelQuiet(town) && !town.modelMove && town.governor === g && town.backupModels === policy && currentModel(town) === from &&
      g.safety === stop && stoppedTurn(g, stop) && !stop.end && !stop.movedTo && now() >= (stop.moveAfter ?? 0);
    if (!still()) return;
    if (!left.length) return void (stop.end = "none");
    let heldUp = false;
    for (const id of left.sort((a, b) => tries(a) - tries(b))) {
      // What the accounts said before the main one was used up says nothing about now.
      if (!(await hasRoom(id, id === homeOf(town) ? town.primaryLimit?.at ?? 0 : 0))) continue;
      if (g.running && !switchesInPlace(from, id)) {
        heldUp = true; // what it left running would end with a move to another program
        continue;
      }
      if (still()) await beginModel(town, { from, to: id, stop: stop.id, safety: true, at: now() });
      return;
    }
    if (!heldUp) stop.noRoom ??= now();
    else if (now() - (stop.heldUp ??= now()) >= LEFT_MS) stop.end = "failed";
  }

  async function tendModel(town) {
    const g = town.governor, pending = town.modelMove;
    if (pending?.program && g.status !== "gone") return stepProgram(town, pending);
    if (pending) {
      // The daemon may have applied the change before the reply or the app was lost.
      if (g.model === pending.to) finishModel(town, pending, "changed");
      else if (g.status === "gone" || now() >= pending.at + MODEL_SETTLE_MS) finishModel(town, pending, "rejected");
      return;
    }
    if (isWished(town)) return tendWish(town);
    const from = currentModel(town), primary = homeOf(town), policy = town.backupModels;
    const models = governorModels(town), current = models.indexOf(from);
    if (!modelQuiet(town)) return;
    const stop = g.limit?.on ? g.limit : null;
    if (from === primary && town.away && !(town.away.chosen && primary !== town.model)) reachHome(town); // not by the map
    if (g.safety?.on) return tendStop(town, g.safety);
    // A previous trip off primary is only over once a turn on primary has actually completed.
    if (from === primary && quietTurn(g)) {
      delete town.primaryLimit;
      delete g.modelMoveError;
    }
    const canMove = () => modelQuiet(town) && !town.modelMove && town.governor === g && town.backupModels === policy &&
      homeOf(town) === primary && !isWished(town) && currentModel(town) === from && (current < 0 || !messages.has((m) => m.to === g.id && !isStuck(m))) &&
      (stop ? stoppedTurn(g, stop) && limits.waits(g) && !stop.sentAt && !stop.modelTried && now() >= (stop.moveAfter ?? 0)
        : quietTurn(g) && now() >= (g.returnAfter ?? 0));
    if (!canMove() || (from === primary && !stop)) return;
    const isMachines = byMachine(town);
    if (stop && (current >= 0 || isMachines) && await limits.available([from], stop.at, { staying: true })) return void delete stop.noRoom;
    // No limit takes a governor back to a model whose safety check stopped it in this conversation, neither as a backup nor as the way back.
    const inPlace = (id) => knownModel(id) && switchesInPlace(from, id) && !avoids(g, id);
    const since = stop?.at ?? g.modelSince ?? 0;
    const removed = current < 0 && g.backupAfter !== undefined;
    // Nobody looks at the accounts before the time that is planned for the way back. Without a plan, OMP or somebody in Paseo moved it.
    // To another program it goes by itself too, unless something that it left running there would end with that.
    const across = (id) => id !== from && knownModel(id) && !switchesInPlace(from, id) && !avoids(g, id) && crosses(town, stop);
    const away = !stop && !removed && (inPlace(primary) || across(primary)) ? town.away ??= { stay: 0 } : null;
    if (away && (away.chosen || now() < away.look)) return;
    const failures = (id) => stop?.failed?.filter((other) => other === id).length ?? 0;
    const later = (removed ? models.slice(g.backupAfter + 1) : stop && (current >= 0 || isMachines) ? models.slice(current + 1) : [])
      .filter((id) => inPlace(id) || (stop && across(id))).sort((a, b) => failures(a) - failures(b));
    // Try forward through the list. The stop says nothing about the accounts there, so a reading from before it will do.
    // Return from the last backup only with fresh headroom, not just a past reset.
    const back = from !== primary && (inPlace(primary) || across(primary)) ? [primary] : [];
    let to, heldUp = false;
    for (const [n, id] of [...later, ...back].entries()) {
      if (!(await (n < later.length ? hasRoom(id, 0, { except: modelPool(from) }) : hasRoom(id, since, { returning: true })))) continue;
      if (g.running && !inPlace(id)) heldUp = true;
      else { to = id; break; }
    }
    const where = stop ?? away;
    if (where) heldUp ? where.heldUp ??= now() : delete where.heldUp;
    if (stop) to || heldUp ? delete stop.noRoom : stop.noRoom ??= now();
    if (to && canMove()) await beginModel(town, { from, to, stop: stop?.id ?? null, at: now(), removed, ...(stop && from === primary && { frees: limits.freeAt(primary) ?? stop.frees }) });
    else if (away && !to && !heldUp) planReturn(away, { at: now(), frees: limits.freeAt(primary) });
  }

  /** Since when the map has looked in vain for a model for a governor that stopped, or undefined. */
  const noRoomSince = ({ governor: g }) => (g.safety?.on ? safety.waits(g) && !g.safety.movedTo && g.safety.noRoom : limits.waits(g) && !g.limit.sentAt && g.limit.noRoom) || undefined;
  /** Which models a governor that stopped could go on with. At a limit, its present one is among them. */
  const modelsFor = (town) => (town.governor.safety?.on ? modelsLeft(town) : governorModels(town).filter((id) => id === currentModel(town) || !avoids(town.governor, id)));
  /** When the first of these models gets room, or null: nobody knows. */
  const firstFree = (models) => {
    const times = models.map((id) => limits.freeAt(id)).filter(Boolean);
    return times.length ? Math.min(...times) : null;
  };
  /**
   * The governors of whose listed models none has room, with the names of those and when the first gets some, or null: nobody knows.
   */
  function withoutRoom() {
    const towns = standingOffices().filter((t) => now() - noRoomSince(t) >= NO_ROOM_MS && backupsOf(t).length && !t.modelMove && !offeredModel(t) && !waitsForOwn(t));
    if (!towns.length) return null;
    const models = [...new Set(towns.flatMap(modelsFor))], times = models.map((id) => limits.freeAt(id)).filter(Boolean);
    return { since: s.noRoomAt, towns, models, goesOn: times.length ? Math.min(...times) : null };
  }

  /** Whether it waits at its limit although it has a list, because a safety check stopped it on every other model there. */
  const waitsForOwn = (t) => !t.governor.safety?.on && governorModels(t).length > 1 && modelsFor(t).length === 1;
  /** Those governors and advisors: [{ agent, model, avoided, at, goesOn }]. at: when the last of these models had stopped it. */
  const keptWaiting = () => movers().filter((t) => t.governor.name && now() - noRoomSince(t) >= NO_ROOM_MS && !t.modelMove && waitsForOwn(t)).map((t) => {
    const own = currentModel(t), avoided = governorModels(t).filter((id) => id !== own);
    return { agent: t.governor, model: own, avoided, at: Math.max(...t.governor.avoid.map((one) => one.at)), goesOn: firstFree([own]) };
  });

  /**
   * Tells a governor once that a model stays full for its workers, all of them in one message. Whoever joins them meanwhile adds
   * nothing new. A governor at its own limit hears it later: a message would wake it.
   */
  function tellOfFull(town) {
    const g = town.governor, team = workers(town);
    for (const [name, all] of limits.full(team)) {
      if (!team.some((a) => a.limit?.pool === name && a.limit.on !== null && a.limit.heard)) {
        if (!g.id || g.status === "gone" || g.limit?.on || town.handover || town.modelMove || abandoning.has(town.id)) return;
        const since = Math.min(...all.map((a) => a.limit.since ?? a.limit.at)), messageId = "limitnote" + digest(town.id, all.find((a) => a.limit.tries > 1).limit.id);
        try { messages.accept("send", { messageId, answers: null, agentId: g.id, note: { text: fullText({ model: model(name), workers: all, since }) } }); }
        catch (error) { return log("limits", error.message); } // the next look tries again
      }
      for (const a of all) a.limit.heard = true;
    }
  }

  /** The Git worktree in which an agent last did something, or null: a folder whose .git is a file. */
  async function worktreeOf(id, cwd) {
    const { deeds } = await paseo.transcriptWindow(id, uploads.holds).catch(() => ({ deeds: [] }));
    const places = deeds.toReversed().flatMap((d) => [d.cwd, d.path && dirname(d.path)]), seen = new Set();
    for (let dir of [...places, cwd]) {
      for (; typeof dir === "string" && isAbsolute(dir) && dir !== dirname(dir) && !seen.has(dir); dir = dirname(dir)) {
        seen.add(dir);
        if (lstatSync(join(dir, ".git"), { throwIfNoEntry: false })?.isFile()) return dir;
      }
    }
    return null;
  }
  /** Tells a governor at once about each worker that a safety check stopped, one note for each. What the worker runs on is the governor's to decide. */
  async function tellOfStops(town) {
    const g = town.governor;
    for (const a of workers(town)) {
      if (!a.safety?.on || a.safety.heard) continue;
      const { id, model: by, cwd } = a.safety, worktree = await worktreeOf(a.id, cwd);
      if (ending || leaving || a.safety.id !== id || town.governor !== g || !g.id || g.status === "gone" || g.limit?.on || town.handover || town.modelMove || abandoning.has(town.id)) return;
      try { messages.accept("send", { messageId: "limitnote" + digest(town.id, a.id, id), answers: null, agentId: g.id, note: { text: checkedText({ model: model(by), worker: a, worktree }) } }); }
      catch (error) { return log("safety", error.message); } // the next look tries again
      a.safety.heard = true;
    }
  }

  /** A stopped governor is considered for a move before the reset queue can claim the same interruption. */
  function tend(certain) {
    if (!continues || tending || ending || leaving) return;
    const since = ({ limit }) => limit.at ?? 0;
    const agents = [...leads().filter(a => a.limit), ...[...Object.values(s.agents), ...advisors.visitors()].filter(a => a.limit).sort((a, b) => since(a) - since(b))];
    const free = (agent) => {
      if (ending || leaving || formerTown(agent.id) || messages.has((m) => m.to === agent.id && !isStuck(m))) return false;
      const advisor = advisors.of(agent), t = townOf(agent.town) ?? heldBy(agent);
      if (movers().some((it) => it.modelMove && it.governor === agent)) return false;
      if (advisor) return advisor.verified && !advisor.retiring;
      return !t?.handover && !t?.modelMove && !(t?.governor === agent && isOutside(t));
    };
    tending = (async () => {
      for (const agent of agents) if (agent.limit.halt && !ending && !leaving) await halt(agent);
      await pool(movers(), (town) => {
        if (!ending && !leaving && (town.modelMove || certain.has(town.governor.id))) return tendModel(town);
      });
      if (!ending && !leaving) {
        const stopped = [...leads(), ...advisors.visitors()].filter((a) => a.safety?.on);
        stopped.forEach(safety.settle);
        for (const agent of safety.untold(stopped)) {
          if (formerTown(agent.id) || movers().some((it) => it.modelMove && it.governor === agent) || messages.has((m) => m.to === agent.id && (m.body.resumes || m.state !== "waiting"))) continue;
          const { id, model: by, movedTo } = agent.safety, town = heldBy(agent);
          const prompt = safetyNote({ by: model(by), to: model(movedTo), governs: Boolean(town) && town !== s.chancellor }) + advisors.onGoingOn(agent);
          if (messages.accept("send", { messageId: id, agentId: agent.id, prompt, answers: null, resumes: id }).state === "delivered") safety.told(agent, id); // the world is older than its messages
        }
        s.towns.forEach(tellOfFull);
        await pool(s.towns, tellOfStops);
      }
      await limits.tend(agents, {
        free,
        leaving: (agent) => messages.has((m) => m.to === agent.id && Boolean(m.body.resumes)),
        send(agent) {
          const { id, movedTo } = agent.limit, town = heldBy(agent), main = homeOf(movers().find((t) => t.governor === agent) ?? town ?? advisors.whose(agent) ?? {});
          const prompt = goOn(Boolean(town) && town !== s.chancellor, Boolean(movedTo && movedTo !== main)) + advisors.onGoingOn(agent);
          const { state } = messages.accept("send", { messageId: id, agentId: agent.id, prompt, answers: null, resumes: id });
          if (state === "delivered") limits.told(agent, id); // the world is older than its messages
          if (state === "dropped") limits.leave(agent); // another version asked the player, who did not want it sent
        },
      });
      await pool(standingOffices(), tendOffer);
      if (withoutRoom()) s.noRoomAt ??= now(); // one shortage is one call to the player, whoever runs out while it lasts
      else delete s.noRoomAt;
    })().catch((error) => log("limits", error.message)).finally(() => {
      tending = null;
      if (!ending) trySave();
    });
  }
  /**
   * What the map can ask this agent about its cards right now, { marks, text }, or null: only one that has come to rest by itself,
   * that nothing else is on its way to, and that stays. In doubt nothing.
   */
  function noteFor(agent) {
    if (agent.status !== "idle" || agent.stopped || agent.limit?.on || agent.unseen || agent.gap || formerTown(agent.id)) return null;
    const cards = desk.toNote(agent.id, openedAt), { marks } = cards;
    if (!marks.length || messages.has((m) => m.to === agent.id && !m.body.completes) || messages.queued(agent.id).length) return null;
    const advisor = advisors.of(agent), town = heldBy(agent) ?? townOf(agent.town);
    if (advisor ? !advisor.verified || advisor.retiring || advisor.modelMove : town && (town.handover || town.modelMove || abandoning.has(town.id) || isOutside(town))) return null;
    return { marks, text: cardNote(cards) };
  }
  /** Asks agents about cards that lack something, may be answered already or are hours old, all of an agent's in one note. The player sees the cards meanwhile. */
  function noteCards() {
    if (!completes || ending || leaving) return;
    for (const agent of [...leads(), ...Object.values(s.agents).filter((a) => a.direct)]) {
      const cards = noteFor(agent)?.marks;
      if (!cards || messages.has((m) => m.to === agent.id)) continue;
      const { state } = messages.accept("send", { messageId: digest("complete", ...cards), agentId: agent.id, answers: null, completes: cards });
      if (["delivered", "dropped"].includes(state)) desk.noted(cards); // the world is older than its messages
    }
  }
  /** Stops an agent that went on just when the player said it should not. Tried again until Paseo has done it. */
  async function halt(agent) {
    if (!continues) return;
    const { limit } = agent;
    limit.halt = true;
    try {
      await paseo.cancel(agent.id);
      delete limit.halt;
    } catch (error) {
      log("limits", error.message);
    }
  }

  /** The next state read asks Paseo again, even when a poll is under way. */
  function expire() {
    stale = true;
    if (!polling) polledAt = -Infinity;
  }

  // ---- Laws

  const lawsFile = (town) => join(home, "laws", town.id + ".md");

  /** Governors write their town's laws. The map only shows them. */
  async function readLaws(town) {
    try {
      const lines = (await readFile(lawsFile(town), "utf8")).split("\n");
      town.laws = lines.filter((l) => /^- \s*\S/.test(l)).slice(0, MAX_LAWS).map((l) => shorten(l.slice(2).trim(), LAW_LENGTH));
    } catch (error) {
      if (error.code === "ENOENT") town.laws = [];
      else log("laws", error.message);
    }
  }
  /**
   * Puts a town's present name over its laws. The rest is the governor's and the player's, and stays byte for byte.
   * Returns what to tell the player when the heading keeps the old name.
   */
  function retitleLaws(town) {
    try {
      const file = lawsFile(town), old = readFileSync(file, "latin1"); // one character for each byte
      const text = old.replace(/^# Laws of [^\r\n]*/, () => "# Laws of " + Buffer.from(town.name).toString("latin1"));
      if (text === old) return;
      const info = lstatSync(file);
      if (info.isSymbolicLink() || info.nlink > 1) return "its laws file is a link, so the heading there kept the old name";
      store.write("laws/" + town.id + ".md", Buffer.from(text, "latin1"), { mode: info.mode & 0o777 });
    } catch (error) {
      if (error.code === "ENOENT") return; // no laws, no heading
      log("laws", error.message);
      return "the heading of its laws could not be changed";
    }
  }

  // ---- Scouting

  const notesFile = (id) => join(home, "scouts", id + ".md");

  async function readNotes(id) {
    try {
      return parseNotes((await readFile(notesFile(id), "utf8")).slice(0, MAX_NOTES), regions);
    } catch (error) {
      if (error.code !== "ENOENT") log("notes", error.message);
      return null;
    }
  }
  /** What the map keeps of the notes. The rest is read when somebody opens them. */
  const brief = ({ body, ...notes }) => notes;

  /** Notes can still change: the player may ask the scout to look again. */
  async function rereadNotes(find) {
    if (find.prepared) return; // the town file is an immutable snapshot
    const notes = await readNotes(find.id);
    if (!notes) return;
    Object.assign(find, brief(notes));
    research.found({ ...find, fromTown: s.units.find((u) => u.id === find.unitId)?.fromTown }, true);
  }

  function preparedFits(find, towns, others) {
    return findFits(world, towns, others, find) && !towns.some((t) => t.improvements?.some((i) => i.q === find.q && i.r === find.r));
  }

  function placePrepared(restored = false) {
    const towns = taken(), anchors = s.towns.length ? s.towns : [world.start];
    const open = s.finds.filter((f) => !f.prepared);
    // Keep every site that still fits before looking for replacements for the displaced ones.
    const displaced = [];
    for (const find of s.finds) if (find.prepared) {
      if (restored) {
        // Old pages could read these as scout notes and have saved a different summary or region list.
        try {
          const { prepared, ...brief } = parsePrepared(readFileSync(notesFile(find.id), "utf8"));
          Object.assign(find, brief);
          Object.assign(find.prepared, prepared);
        } catch (error) {
          log("prepared", `Cannot read the snapshot of ${find.name}: ${error.message}`);
        }
        preparedRegions(find, regions);
      }
      if (find.prepared.blocked || !preparedFits(find, towns, open) || (restored && !s.explored.includes(key(find.q, find.r)))) displaced.push(find);
      else open.push(find);
    }
    for (const find of displaced) {
      const spot = findPlace(world, towns, open, s.explored, anchors);
      if (!spot) {
        find.prepared.blocked = true;
        continue;
      }
      delete find.prepared.blocked;
      Object.assign(find, spot);
      open.push(find);
    }
    for (const find of open) if (find.founding) Object.assign(find.founding, at(find));
    return { towns, anchors, open };
  }

  function scanPrepared(restored = false) {
    const { towns, anchors, open } = placePrepared(restored);
    scanInbox(s.prepared, (find, receipt, snapshot) => {
      const spot = findPlace(world, towns, open, s.explored, anchors);
      if (!spot) throw Error("waiting for a free explored site");
      preparedRegions(find, regions);
      Object.assign(find, spot, { at: now() });
      snapshot();
      s.finds.push(find);
      s.prepared.push(receipt);
      try {
        save({ sure: true });
      } catch (error) {
        s.finds.pop();
        s.prepared.pop();
        throw error;
      }
      open.push(find);
    });
  }

  /** Gives a scout an agent for its first question. Throws when it is not certain to have one. */
  async function startScout(u, study, question, model, messageId) {
    u.study = study;
    u.agent = {
      id: null, title: "Scout: " + firstLine(study.question), provider: model.name, status: "starting",
      updatedAt: null, permissions: [], report: null, read: { key: null },
    };
    rouse(u);
    let asked = false;
    try {
      const dir = join(home, "scouts");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      u.workspaceId ??= await paseo.createWorkspace({ path: dir, title: "Scout" });
      save();
      asked = true;
      const agent = await paseo.launch({
        workspaceId: u.workspaceId, title: u.agent.title, ...settings(model.id),
        labels: { "civ.unit": u.id, "civ.role": "scout", "civ.message": messageId },
        prompt: expedition({ question, notes: notesFile(study.id), checkout, regions }),
      });
      u.agent.id = agent.agentId;
      u.agent.startedAt = new Date(now()).toISOString();
    } catch (error) {
      throw asked ? error : Object.assign(error, { sure: true });
    } finally {
      launches.delete(u.id);
      expire();
      trySave();
    }
  }
  function rouse(u) {
    rules.wakeClock(s, now());
    Object.assign(u, awake, u.plan ? {} : { exploring: true });
  }
  const isScout = (row) => !row.archived && row.labels["civ.role"] === "scout";

  /** A scout whose agent did not come is a plain piece again. Without its workspace, a late agent has nowhere to go. */
  async function plainScout(u, keepWorkspace = false) {
    if (u.workspaceId && !keepWorkspace) {
      await paseo.archiveWorkspace(u.workspaceId);
      u.workspaceId = null;
    }
    Object.assign(u, { agent: null, study: null, exploring: false, plan: null, asleep: false });
  }

  /** Archives agents that came after their start was given up. Nobody would ever see them. */
  async function dismissLate(rows) {
    const cancelled = new Map(Object.entries(s.calledOff ?? {}));
    for (const { townId, cancelledWorkspace } of s.prepared) if (cancelledWorkspace) cancelled.set(townId, cancelledWorkspace);
    for (const row of rows) {
      const townId = row.labels["civ.town"], workspaceId = cancelled.get(townId);
      const lateGovernor = workspaceId && isFoundingGovernor({ id: townId, workspaceId }, row) && !townOf(townId);
      const lateScout = isScout(row) && messages.late(row.labels["civ.message"]) && !s.units.some((u) => u.agent?.id === row.id);
      if (lateGovernor || lateScout) await paseo.archive(row.id).catch((error) => log("cleanup", error.message));
    }
  }

  /** Once the notes are written, what they describe becomes an area on the map, near where the scout has got to. */
  async function conclude(u) {
    const { study, agent } = u;
    if (!agent.id || BUSY.includes(agent.status) || agent.delegating) return;
    const notes = await readNotes(study.id);
    if (!notes || u.study !== study || !s.units.includes(u)) return;
    research.found({ id: study.id, unitId: u.id, fromTown: u.fromTown, question: study.question, at: now(), ...brief(notes) });
    const spot = findPlace(world, taken(), s.finds.filter((f) => !f.prepared?.blocked), s.explored, u);
    rules.wakeClock(s, now());
    if (!spot) {
      study.done = true; // it walks on until it sees land for this
      if (!u.plan) u.exploring = true;
      return;
    }
    const find = { id: study.id, unitId: u.id, question: study.question, at: now(), ...spot, ...brief(notes) };
    s.finds.push(find);
    rules.revealFind(world, s, find);
    agent.owesReport = false;
    Object.assign(u, { study: null, stuck: false, asleep: true });
    if (u.plan && !u.exploring) return; // the player sent it somewhere
    Object.assign(u, { exploring: false, plan: null });
    rules.sendUnit(world, u, spot);
    if (u.plan?.length < 2) u.plan = null;
  }

  // ---- Founding

  /** How to start whoever governs a town, or the chancellor, whose office is no town. */
  function governorOrder(town, extra = {}) {
    const launch = settings(town.model);
    if (town.id === OFFICE) return {
      workspaceId: town.workspaceId, title: town.governor.name, ...launch,
      labels: { "civ.town": OFFICE, "civ.role": OFFICE, ...(launch.configFile && { "civ.models": "listed" }), ...extra.labels },
      prompt: chancellorCharter({ ...chancellor.papers(town, extra.handover), laws: lawsFile(town), directory: join(home, "towns.md"), advisors: advisors.file, handover: extra.handover, moved: extra.moved, pictures: pictures.folder(OFFICE) }),
    };
    return {
      workspaceId: town.workspaceId, title: town.governor.name, ...launch,
      labels: { "civ.town": town.id, "civ.role": "governor", "civ.advised": ADVISOR_EDITION, ...(launch.configFile && { "civ.models": "listed" }), ...extra.labels },
      prompt: charter(town, {
        regions, directory: join(home, "towns.md"), advisors: advisors.file, laws: lawsFile(town), notes: town.notes && notesFile(town.notes),
        ...launch, handover: extra.handover, moved: extra.moved, pictures: pictures.folder(town.id), chancellor: chancellor.known() && aboutChancellor(chancellor.known()),
      }),
    };
  }
  const governorLaunch = (town, extra) => paseo.launch(governorOrder(town, extra));

  async function lodgeGovernor(town) {
    await mkdir(join(home, "laws"), { recursive: true, mode: 0o700 });
    await writeFile(lawsFile(town), "# Laws of " + town.name + "\n\nStanding rules from the player, one \"- \" line each.\n\n", { mode: 0o600 });
    if (town.newProject && town.dir === checkout) town.dir = await makeProject(town);
    town.workspaceId = await paseo.createWorkspace({ path: town.dir, title: town.name });
    Object.assign(town.governor, { knows: town.governor.name, knowsStaffing: true, ...(!town.opening && { knowsHands: true, knowsAsks: true }) });
    save(town.opening ? { sure: true } : undefined);
  }

  const isFoundingGovernor = (town, row) => !row.archived && row.labels["civ.town"] === town.id &&
    row.labels["civ.role"] === "governor" && !row.labels["civ.handover"] && town.workspaceId === row.workspaceId;
  const unableToStart = "Paseo could not start the governor.";
  const unsureOfStart = "Paseo did not confirm the governor's start. The map is looking for it and will not send another start.";

  function governorStarted(town, id, startedAt, advised) {
    const before = town.governor;
    town.governor = { ...before, id, startedAt, told: FORM_AGE, advised, knowsChancellor: town.opening ? null : chancellor.known() }; // a start that is adopted may be from before him
    checks.begin({ townId: town.id }, "new");
    if (town.opening) try { save({ sure: true }); } catch (error) {
      town.governor = before;
      throw error;
    }
    heard(town.voices, town.charter, town.governor.name);
  }

  async function startGovernor(town) {
    const opening = town.opening;
    try {
      if (opening?.relodge) {
        if (town.workspaceId) await paseo.archiveWorkspace(town.workspaceId);
        town.workspaceId = null;
        delete opening.relodge;
      }
      if (!town.workspaceId) await lodgeGovernor(town);
      const order = governorOrder(town);
      if (opening) {
        // An adopted start from before this version may not have had the command in its charter.
        opening.sent = true;
        town.governor.knowsHands = true;
        town.governor.knowsAsks = true;
        try { save({ sure: true }); } catch (error) {
          delete opening.sent; // no command was issued
          delete town.governor.knowsHands;
          delete town.governor.knowsAsks;
          throw error;
        }
      }
      let id, startedAt = new Date(now()).toISOString();
      try {
        ({ agentId: id } = await paseo.launch(order));
      } catch (error) {
        if (error.sure || paseo.unreachable(error)) {
          if (opening) {
            delete opening.sent;
            delete town.governor.knowsHands;
            delete town.governor.knowsAsks;
          }
          throw error;
        }
        // A lost reply can still have registered this governor. Never start another on that evidence.
        const row = (await paseo.list()).find((a) => isFoundingGovernor(town, a));
        if (!row) throw error;
        ({ id, createdAt: startedAt } = row);
      }
      governorStarted(town, id, startedAt, ADVISOR_EDITION);
    } catch (error) {
      log("founding", error.message);
      if (opening) {
        if (!opening.sent) opening.error = unableToStart;
      } else {
        if (town.workspaceId) await paseo.archiveWorkspace(town.workspaceId).catch((e) => log("cleanup", e.message));
        if (town.newProject && town.dir !== checkout) await rmdir(town.dir).catch(() => {}); // only an empty directory goes
        await unlink(lawsFile(town)).catch(() => {});
        callOff(town, "Paseo could not start the governor. The settler is waiting for another try, with what you wrote.");
      }
      return;
    }
    remember(town, town.charter);
    advance();
    saveDirectory();
  }

  function launchGovernor(town) {
    launches.set(town.id, startGovernor(town).catch((error) => log("founding", error.message)).finally(() => {
      launches.delete(town.id);
      expire();
      trySave();
    }));
  }

  /** What the player wrote for a town that has no governor yet, for the next try. */
  const draftOf = ({ id, name, charter, regions, newProject = false, model, voices = [], backupModels = [], governor }) =>
    ({ id, name, charter, regions, newProject, model, voices, backupModels, governor: { name: governor.name, face: governor.face } });
  function callOff(town, failure) {
    const u = s.units.find((u) => u.founding === town);
    if (u) Object.assign(u, {
      founding: null, plan: null, asleep: false, draft: draftOf(town),
      failure: failure ? { at: now(), title: town.name + " could not be founded", detail: failure } : null,
    });
    if (town.opening) {
      const receipt = s.prepared.find((r) => r.townId === town.id);
      if (town.workspaceId) receipt.cancelledWorkspace = town.workspaceId;
      s.finds = s.finds.filter((f) => f.founding !== town);
    } else if (u && town.workspaceId) (s.calledOff ??= {})[town.id] = town.workspaceId;
    if (town.find) {
      // What the scout found is open to other settlers again.
      const scoutFinds = s.finds.filter((f) => !f.prepared);
      if (!findFits(world, taken(), scoutFinds, town.find))
        Object.assign(town.find, findPlace(world, taken(), scoutFinds, s.explored, town.find));
      s.finds.push(town.find);
    }
    forget(town);
    save(u || town.opening ? { sure: true } : undefined);
  }

  const handoverScratch = store.scratch("handing-over");
  /** Who wrote a message that an agent got, in words for whoever reads the conversation later: { who, quoted }. quoted: it is somebody else's, and nothing in it is the map's. */
  function writtenBy(m, agentId) {
    if (m.from) {
      const d = directions.broughtBy(m, agentId, chancellor.isHis)?.d, w = senderOf(m.from, agentId);
      if (d) return { who: `The chancellor ${d.by}, direction number ${d.n}, which the map delivered` };
      return { who: `${w.name}, ${w.chancellor ? "the chancellor, in a letter that is no direction" : w.advisor ? "an advisor" : w.visit ? "a visit of an advisor" : "another agent" + (townOf(w.town) ? " in " + townOf(w.town).name : "")}. Not the player`, quoted: true };
    }
    const sent = Boolean(m.mark) && messages.fate(m.mark) !== undefined; // anybody can write such a line below a message
    if (m.telegram) return { who: "The player, on Telegram. It counts like their words on the map, but answers no card and approves nothing that needs the map", quoted: true };
    if (m.byMap || (sent && isNote(m.mark)) || isFirst(m.text)) return { who: "The map" };
    return sent ? { who: "The player" } : { who: "Written in Paseo, without a sender: by the player, or by a program", quoted: true };
  }
  const changes = handovers({
    store, home, towns: standingOffices, writtenBy, now, retryMs: Math.max(100, retryMs), log, scratch: handoverScratch, sender: openSender,
    save: () => save({ sure: true }), directory: saveDirectory,
    mail: {
      has: (...args) => messages.has(...args), queued: (...args) => messages.queued(...args),
      confirm: (...args) => messages.confirm(...args), start: () => messages.start(),
      // An answer that the player gave meanwhile leaves when the change is over, like one given then.
      forWorkers: (town) => mailForWorkers(town, (m) => !(m.body.decisions && m.state === "waiting")),
    },
    waiting(town, stays) {
      const open = desk.open(town.governor.id);
      return open.length ? `The player still sees these and can answer them. The answers will come to you, with a quote of what was asked.${stays ? "" : " A plan here cannot be approved any more: write it anew if you still want it."}\n\n${termsText(open)}` : null;
    },
    allowed: mayUse,
    retarget: (town, old) => messages.retarget(town.id, old, town.governor),
    async readTown(town, h) {
      const [active, children] = await Promise.all([paseo.list(), paseo.children(h.old)]);
      const rows = new Map([...active, ...children.filter((row) => row.archived)].map((row) => [row.id, row]));
      const team = [...rows.values()].filter((row) => (s.agents[row.id]?.town === town.id || employer(row, rows) === town));
      await pool(team, async (row) => {
        const agent = s.agents[row.id] ??= { id: row.id, ...employ(town, row) };
        row.unread = await limits.see(agent, row, false, true) !== true; // it may stand at its limit
        row.limitStop = Boolean(agent.limit?.on);
        track(agent, { ...row, permissions: agent.permissions });
      });
      inspectSites(town);
      const old = rows.get(h.old);
      if (town.governor.id === h.old) {
        await limits.see(town.governor, old);
        if (old) old.limitStop = Boolean(town.governor.limit?.on);
      }
      const candidate = active.find((row) => row.labels["civ.handover"] === h.id &&
        row.labels["civ.town"] === town.id && row.workspaceId === town.workspaceId);
      return { old: old?.archived ? undefined : old, candidate, workers: team };
    },
    launch: (town, h, file) => governorLaunch({ ...town, governor: h.person, model: h.model }, {
      labels: { "civ.handover": h.id }, handover: { id: h.id, file },
    }),
    takeOffice(town, h, candidate, said) {
      const previous = { governor: town.governor, model: town.model, backupModels: town.backupModels,
        primaryLimit: town.primaryLimit, formerGovernors: town.formerGovernors, handover: h, away: town.away, lastBack: town.lastBack, choice: town.choice, wish: town.wish, switches: structuredClone(town.switches) };
      const primaryLimit = h.temporary && h.model !== town.model
        ? town.primaryLimit ?? ((town.governor.model ?? town.model) === town.model && town.governor.limit?.on ? { ...town.governor.limit } : null)
        : null;
      const { id, name, face, provider, read, missed } = town.governor, decisions = structuredClone(s.decisions), reported = structuredClone(s.reports), checked = structuredClone(s.checks);
      const spoken = sentWords(said.filter((m) => !isHandover(m.text)));
      const left = Math.max(unread({ spoken, read, quiet: town.governor.quiet }), missed?.length ?? 0, wishOf(town.governor) ? 1 : 0);
      // The last look at the old conversation. From here on the questions in it are the new governor's to hear about.
      decisionsIn(town.governor, town, { id, status: "idle", updatedAt: town.governor.updatedAt }, { messages: said, limited: false }, town.governor.trail ?? null);
      desk.succeed(id, candidate.id, name);
      reports.succeed(id, candidate.id, name);
      Object.assign(town, {
        governor: {
          ...h.person, id: candidate.id, title: h.person.name, provider: model(h.model), status: "idle",
          updatedAt: candidate.updatedAt, startedAt: candidate.createdAt, permissions: [], report: null,
          owesReport: true, knows: h.person.name, knowsStaffing: true, told: FORM_AGE, advised: candidate.labels?.["civ.advised"], knowsHands: true, knowsAsks: true, read: { key: null },
          ...(town === s.chancellor ? { ownList: true } : { knowsChancellor: chancellor.known() }),
          model: h.model, modelSince: now(), modelReason: h.temporary && h.model !== town.model ? h.reason : null,
        },
        model: h.temporary ? town.model : h.model,
        backupModels: h.temporary ? town.backupModels : backupsOf(h).filter(knownModel),
        primaryLimit,
        formerGovernors: [...(town.formerGovernors ?? []), { id, name, face, provider,
          ...(left && { left, read: read?.key ?? null, leftAt: now() }) }],
        handover: { ...h, phase: "retire", previousFile: town.handoverFile },
        ...(town.nextProfile && { profile: town.nextProfile, nextProfile: null }), ...(town.profileNews && { profileNews: false }), // the new one has just read it
      });
      for (const old of ["choice", "wish"]) delete town[old]; // that was for the one before
      if (h.temporary) {
        if (h.model === town.model) comeBack(town, now());
        else leaveMain(town, { at: now(), frees: primaryLimit?.frees ?? null });
        noteSwitch(town, town.model, { at: now(), from: previous.governor.model ?? town.model, to: h.model, why: primaryLimit ? "limit" : "player" });
      } else for (const old of ["away", "lastBack"]) delete town[old]; // of another main model
      if (town !== s.chancellor) checks.changed(town);
      try { save({ sure: true }); } catch (error) {
        Object.assign(town, previous);
        s.decisions.splice(0, Infinity, ...decisions);
        s.reports.splice(0, Infinity, ...reported);
        s.checks.splice(0, Infinity, ...checked);
        throw error;
      }
      modelOffers.delete(town.id);
      expire();
    },
  });

  function forget(town) {
    modelOffers.delete(town.id);
    for (const a of Object.values(s.agents)) if (a.town === town.id) {
      delete s.agents[a.id];
      delete s.reads[a.id];
    }
    delete s.reads[town.governor.id];
    desk.gone((d) => d.by.townId === town.id, "Its town was abandoned");
    if (town === s.chancellor) desk.gone((d) => d.agentId === town.governor.id, "The chancellor's office has ended");
    s.trades = s.trades.filter((t) => t.from !== town.id && t.to !== town.id);
  }

  /** A founding the last server never finished: adopt its governor or call it off. */
  async function recover(rows) {
    for (const town of foundings().filter((t) => !t.governor.id && !launches.has(t.id) && !abandoning.has(t.id))) {
      const row = [...rows.values()].find((a) => isFoundingGovernor(town, a));
      if (row) {
        governorStarted(town, row.id, row.createdAt, row.labels["civ.advised"]);
        if (town.opening) remember(town, town.charter);
        saveDirectory();
        continue;
      }
      if (town.opening) {
        if (!town.opening.sent && !town.opening.error) launchGovernor(town);
        continue;
      }
      try {
        if (town.workspaceId) await paseo.archiveWorkspace(town.workspaceId);
      } catch (error) {
        log("cleanup", error.message);
        continue; // the next poll tries again
      }
      callOff(town, "The server stopped while the governor was starting. The settler is waiting for another try, with what you wrote.");
    }
    for (const u of s.units.filter((u) => u.agent && !u.agent.id && !launches.has(u.id) && !messages.starting(u.id))) {
      const row = [...rows.values()].find((a) => isScout(a) && a.labels["civ.unit"] === u.id);
      if (row) {
        u.agent.id = row.id;
        continue;
      }
      try {
        await plainScout(u);
        u.failure = { at: now(), title: "A scout could not start its research", detail: "The server stopped while it was starting. Ask again." };
      } catch (error) {
        log("cleanup", error.message);
      }
    }
  }

  async function makeProject(town) {
    const slug = town.name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || town.id;
    await mkdir(projects, { recursive: true, mode: 0o700 });
    for (let n = 1; ; n++) {
      const dir = join(projects, n === 1 ? slug : slug + "-" + n);
      try {
        await mkdir(dir, { mode: 0o700 });
        return dir;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
  }

  /** Keeps the town's current goal in TinyCloud. Best effort, in order, never waited for. */
  function remember(town, goal) {
    const record = { workspaceId: town.workspaceId, goal, createdAt: new Date(now()).toISOString() };
    goals = goals.then(() => saveGoal(record)).catch((error) => log("tinycloud", error.message));
  }

  // ---- What the player sees

  /** Tells what became of recordings. When that fails they only stay longer. */
  function heard(ids, words, to) {
    if (ids?.length) try {
      spoken({ ids, words, to });
    } catch (error) {
      log("recordings", error.message);
    }
  }
  const callOf = (lead) => "report:" + lead.id + ":" + lead.reportKey;
  /** Whom a message is for. A governor goes by the name it has now. */
  const addressee = (m) => offices().find((t) => t.governor.id === m.to)?.governor.name ?? m.name;
  /** Whether the latest report came after the player's last message to this agent, and may answer it. */
  const due = (lead) => lead.owesReport && lead.reportKey !== lead.owedAfter;

  /** The ID of a card that a message holds, or null: what a worker asked its governor is none of the player's. */
  const cardOf = (agentId, key, { kind, title }) => (kind === "report" ? reports : desk).titled(agentId, key, title);
  /** What a governor may want from the player, unless they said it is no question, or have written since. */
  function wishOf({ id, wish }) {
    if (!wish || s.acks.includes("maybe:" + id + ":" + wish.key)) return null;
    // Its open decisions are shown already, so words like "I wait for your answers" are about them.
    const open = desk.waiting(id), asks = (wish.asks ?? []).filter((text) => !open.length || (text.includes("?") && !open.some((question) => text.includes(question) || isAbout(text, question))));
    if (!asks.length || messages.has((m) => m.to === id && m.at >= wish.at && isWord(m.body))) return null;
    return { key: wish.key, at: wish.at, text: asks[0], more: asks.length - 1 };
  }
  /** Whether a message is the player's own words to an agent: no answer to a decision, no comment on one, and no command. */
  const isWord = ({ prompt, decisions, comment, resumes, completes }) => typeof prompt === "string" && !decisions && !comment && !resumes && !completes && !paseo.isCommand(prompt);

  const workers = (town) => Object.values(s.agents).filter((a) => a.town === town.id && a.status !== "gone");
  const heartbeatBlock = (id) => {
    const names = heartbeatsOf(id);
    return pendingWork + (names.length ? " Heartbeats in Paseo: " + names.join(", ") + "." : "");
  };
  function mailForWorkers(town, counts = () => true) {
    return messages.has((m) => counts(m) && ["waiting", "sending", "checking"].includes(m.state) && s.agents[m.to]?.town === town.id);
  }
  /** What holds up a change of the chancellor, in his words. */
  const officeBlock = (c) => handoverBlock(c, [])?.replaceAll("governor", OFFICE) ?? null;
  /** Workers whose turn is over although nobody can call them done. The player decides whether that holds up a change of governor. */
  const isOpenEnded = (a) => a.outcome === null && !a.limit?.on && Boolean(a.waits || isLost(a));
  function handoverBlock(town, team = workers(town)) {
    const g = town.governor;
    if (g.delegating && (!g.waits || heartbeatsOf(g.id).length)) return heartbeatBlock(g.id);
    if (team.some((a) => (a.outcome === null && !isOpenEnded(a)) || a.limit?.on)) return "Wait for the town's workers to finish before changing governor";
    return mailForWorkers(town) ? "Wait until your message to a worker has gone out before changing governor" : null;
  }
  function mayUse(town, id) {
    return governorModels(town).includes(id) || byMachine(town, id);
  }
  /** Why a governor cannot be asked for a report before it goes, or null. */
  function muteOf(town) {
    const g = town.governor;
    return g.status === "gone" ? "its agent was archived in Paseo" : g.limit?.on ? "it stands at its usage limit" : g.safety?.on ? "a safety check stopped it" : g.status === "error" ? "it stopped with an error"
      : g.model && !mayUse(town, g.model) ? "its model is not on your list any more" : town.silent === g.id ? "it wrote none when the map asked" : null;
  }
  /** What the player has to know before a change of governor, because it would not wait for it: { mark, about }, or null. */
  function handoverAsks(town, team = workers(town)) {
    const g = town.governor, about = team.filter(isOpenEnded).map((a) => ({ id: a.id, name: a.title, ...(a.waits ? { waits: a.waits } : { lost: true }) }));
    // A governor who only wants to hear from those has nothing of its own running.
    const own = g.waits && (g.waits.things.length || !about.length || g.waits.count > g.waits.agents) ? { waits: g.waits } : null, mute = muteOf(town);
    if (own || mute) about.unshift({ id: g.id, name: g.name, governs: true, ...own, ...(mute && { mute }) });
    return about.length ? { mark: markOfAll(about), about } : null;
  }
  /**
   * How an agent stands, for the page. `held`: at a usage limit until about `continues`, or nobody knows (null). `paused`: at one, and stays there because the player said so.
   * limitStop: stopped by one, whether or not it goes on by itself. safetyStop: `held`, because a safety check stopped it and the map has it go on with another model.
   */
  const standing = (agent) => ({
    ...(safety.waits(agent) ? { status: "held", continues: agent.safety.noRoom ? firstFree(modelsLeft(movers().find((t) => t.governor === agent))) : now(), safetyStop: true } : limits.waits(agent) ? { status: "held", continues: agent.limit.blocked ? null : agent.limit.until } : { status: isPaused(agent) ? "paused" : agent.status }),
    ...(agent.limit?.on && { limitStop: true }),
  });
  const isPaused = (agent) => agent.status === "error" && Boolean(agent.limit?.on) && agent.limit.off === "player";

  const foundingIssue = ({ id, opening, governor }) =>
    opening.error ?? (!governor.id && opening.sent && !launches.has(id) ? unsureOfStart : null);

  // ---- Going back

  /**
   * What an agent would forget if it went back to before the last message to it: { key, mark, by, at, yours, map, others, running }. The map's own
   * "go on" is no such message. key: Paseo's name for it. mark: stands for all that would go, so that nothing goes that the player was not told of.
   * by: who wrote it. at: when, or null. The words stay in the conversation.
   */
  async function sinceLast(agentId) {
    const agent = leads().find((a) => a.id === agentId) ?? refuse("That agent is not here any more", 404), { safety: stop } = agent;
    if (agent.status !== "error" || !stop?.on || safety.waits(agent)) refuse("No safety check holds it up any more", 409);
    if (!canGoBack(stop.model)) refuse("Its program cannot go back in a conversation", 409);
    const said = await paseo.transcript(agentId, uploads.holds, true).catch(() => refuse("Paseo did not return the conversation, so nothing was changed. Try again.", 502));
    const isPrompt = (m) => m.role === "user" && !m.resumes && !m.key.startsWith("paseo-"); // what other agents write is an entry of another kind, and Paseo can't go back to it
    const n = said.findLastIndex(isPrompt), since = said.slice(n), byOf = (m) => (m.from ? "agent" : m.byMap || (m.mark && isNote(m.mark)) ? "map" : "you");
    if (n <= said.findIndex((m) => m.role === "user")) refuse("The last message is the first one, with its whole task. Going back would leave nothing", 409);
    const count = (by) => since.filter((m) => m.role === "user" && byOf(m) === by).length;
    return { agent, key: said[n].key, mark: digest(...since.map((m) => m.key)), by: byOf(said[n]), at: agent.times?.[said[n].key] || null, yours: count("you"), map: count("map"), others: count("agent"), running: Boolean(agent.running) };
  }

  // ---- Orders

  const text = (value, max, missing) => {
    if (typeof value !== "string" || !value.trim() || value.includes("\0")) refuse(missing);
    if (value.length > max) refuse("That is too long. Keep it under " + max + " characters.");
    return value.trim();
  };
  /** A name for a town that none of the others has. */
  const townName = (value, others) => {
    const name = text(value, 200, "Give the town a name").replace(/\s+/g, " ");
    if (!TOWN_NAME.test(name))
      refuse("Use 1 to 32 letters, numbers, spaces, hyphens or apostrophes for the name");
    if (others.some((t) => t.name.toLowerCase() === name.toLowerCase())) refuse("You already have a town called " + name, 409);
    return name;
  };
  const tile = ({ q, r }) => {
    // A message or a page from before the map grew says the old name.
    const hex = Number.isInteger(q) && Number.isInteger(r) && placed(q, r);
    return at((hex && world.tiles.get(key(hex.q, hex.r))) || refuse("That is beyond the edge of the map"));
  };
  function governorChoice(town, name, face) {
    if (name !== undefined) {
      name = text(name, 200, "Give the governor a name").replace(/\s+/g, " ");
      if (!NAME.test(name)) refuse("Use 1 to 24 letters, spaces, hyphens or apostrophes for the name");
      if (otherPeople(town).some((g) => sameName(g.name, name))) refuse("Somebody else is called " + name + " already", 409);
    }
    if (face !== undefined && !FACES.includes(face)) refuse("Choose a face from the list");
    return { name, face };
  }
  const findTown = (id) => s.towns.find((t) => t.id === id)
    ?? refuse(foundings().some((t) => t.id === id) ? "The wagon is still on its way" : "That town no longer exists", 404);
  function findUnit(id, { roaming = false, type } = {}) {
    const u = s.units.find((u) => u.id === id) ?? refuse("That unit no longer exists", 404);
    if (type && u.type !== type) refuse("Only a " + type + " can do that");
    if (roaming && u.founding) refuse("This wagon is on its way to found " + u.founding.name, 409);
    return u;
  }
  function findAgent(id) {
    const town = offices().find((t) => t.governor.id && t.governor.id === id);
    if (town) return { agent: town.governor, lead: town.governor };
    const scout = s.units.find((u) => u.agent?.id && u.agent.id === id);
    if (scout) return { agent: scout.agent, lead: scout.agent };
    const advisor = advisors.active().find((a) => a.agent.id && a.agent.id === id);
    if (advisor) return { agent: advisor.agent, lead: advisor.agent };
    const agent = Object.hasOwn(s.agents, String(id)) ? s.agents[id] : refuse("That agent does not belong to you", 404);
    return { agent, lead: townOf(agent.town).governor };
  }
  const ack = (id) => {
    if (!s.acks.includes(id)) s.acks = [...s.acks, id].slice(-MAX_ACKS);
  };
  /** Runs one Paseo command for the player. */
  async function command(run, failure) {
    try {
      return await run();
    } catch (error) {
      log("command", error.message);
      refuse(failure, 502);
    } finally {
      expire();
    }
  }
  const awake = { asleep: false, failure: null, stuck: false };
  function travel(u, to) {
    rules.wakeClock(s, now());
    if (!rules.sendUnit(world, u, to)) refuse("There is no way there");
    if (u.plan.length < 2) u.plan = null;
    Object.assign(u, awake);
  }

  // ---- Messages

  /** What the player wrote. Every file it names has to be here, also when it leaves, so it never goes without them. */
  function written(value, max, missing) {
    const words = text(value, max, missing), { files } = apart(words);
    if (files.length > MAX_FILES) refuse(`A message can have ${MAX_FILES} files. Put the others in another one`);
    uploads.check(files);
    return words;
  }
  const filesOf = ({ prompt, question, comment }) => apart(comment?.kind === "approval" ? comment.text : prompt ?? question).files;
  /** What a message to an agent needs. A page that does not say which report the player has read means the latest. */
  const toAgent = (agent, name, town, body, said) => {
    if (agent.status === "gone" && !(town?.governor === agent && town.handover)) refuse("Its agent was archived in Paseo", 409);
    if (town?.governor === agent && !town.handover && isOutside(town))
      refuse("Paseo is using a model outside this governor's list. Choose a listed model before sending more orders.", 409);
    return { to: agent.id, agentId: agent.id, answers: leads().includes(agent) ? agent.reportKey : null, name, town: town?.id ?? null, body, ...said };
  };
  const tileOf = (town, { q, r }) => town.improvements.find((i) => i.q === q && i.r === r);

  /** Who hears what the player thinks of a card: the governor, advisor or scout that wrote it, or else the governor of its town. */
  const readsVote = ({ agentId, townId }) => leads().find((a) => a.id === agentId)?.id ?? (formerTown(agentId) ?? townOf(townId))?.governor.id;
  /** A signed text for an agent. What a governor has not heard yet stands below the player's words, in one passage. player: whether it is the player who writes. */
  const withNews = (agent, text, id, advise = false, player = true) => {
    const marks = player && votes.untold((v) => readsVote(v) === agent.id), news = newsFor(agent, advise), tells = marks ? { ...news, votes: marks.names } : news;
    return { tells, text: paseo.signed([text, tells && (tells.town || tells.name || tells.rules || tells.hands || tells.asks) && newsText(tells), tells?.advised && advisedText(advisors.file),
      tells?.tools && `[Map] Your visits are fresh copies of you with your job, lessons and tools. They can look at designs before the work or check after it. ${toolRule}`,
      tells?.chancellor && chancellorNews(tells.chancellor, Boolean(advisors.of(agent))), tells?.profile && profileNews(tells.profile), tells?.telegram && `[Map] ${TELEGRAM_RULE} This needs no answer.`, marks && marks.text].filter(Boolean).join("\n\n"), id) };
  };

  /** How each kind of message goes out. Asked when the player sends it and again when it leaves, as the map may have changed. */
  const plans = {
    /** Read stored orders and accept their original envelope. */
    order({ townId, prompt, care = "standard", kind = null, q = null, r = null }, id) {
      const town = findTown(townId);
      prompt = written(prompt, MAX_LENGTH.prompt, "Write an order first");
      if (!["quick", "standard", "careful"].includes(care)) refuse("Choose quick, standard or careful");
      if (kind !== null && !Object.hasOwn(KINDS, String(kind))) refuse("Choose a kind of building from the list");
      const spot = q === null && r === null ? null : tile({ q, r }), chosen = spot && key(spot.q, spot.r);
      if (spot && !tileOf(town, spot) && !buildable(world, landed(), town, cities.placed()).some((t) => t.key === chosen)) refuse("The town cannot build there");
      return toAgent(town.governor, town.governor.name, town, { townId, prompt, care, kind, ...(spot ?? { q, r }) },
        withNews(town.governor, orderText(prompt, { care, kind, tile: chosen, open: desk.waiting(town.governor.id), folder: pictures.folder(town.id) }), id, care !== "quick"));
    },

    send({ agentId, prompt, approves = false, decisions, comment, visit, note, generated, resumes, completes, research: looks, telegram: via }, id, answers) {
      if (via) {
        if (!isTelegramMark(id) || !telegram?.accepts(via.session, agentId)) return null;
        const town = s.chancellor, agent = town.governor, words = telegramWire(via.text);
        const teaches = agent.knowsTelegram !== RULE_AGE;
        // An older version sees only an empty prompt, and will not send this message.
        return { to: agentId, agentId, name: agent.name, town: town.id, body: { agentId, prompt: "", telegram: via }, answers: null,
          text: paseo.signed(teaches ? `${words}\n\n[Map] ${TELEGRAM_RULE}` : words, id),
          tells: teaches ? { telegram: RULE_AGE } : undefined };
      }
      if (completes) { // for this agent alone, and as long as it is still true
        const agent = everyone().find((a) => a.id === agentId), asks = agent && noteFor(agent);
        if (asks?.marks.join() !== completes.join()) return null;
        const town = heldBy(agent)?.id ?? agent.town ?? null, note = asks.text;
        return { to: agentId, agentId, answers: null, name: agent.name ?? agent.title, town, body: { agentId, prompt: note, completes }, text: paseo.signed(note, id) };
      }
      if (decisions && desk.isVoid(id)) return null;
      if (comment?.kind === "approval") {
        const r = approvals.card(comment.id) ?? refuse("That request is no longer here", 404);
        const { id: to, words } = approvals.commentTo(r, written(comment.text, MAX_LENGTH.question * 2, "Write a comment first"));
        const { agent, lead } = findAgent(to), town = heldBy(lead), name = agent !== lead ? agent.title : lead.name ?? "your scout";
        return toAgent(agent, name, town, { agentId: to, prompt: "", comment },
          withNews(agent, `${words}\n\n[Map] The last words of your turn appear on the card as your reply.`, id));
      }
      // A continuation belongs to its original agent, never to the successor. By now that may have gone on, or be gone.
      const former = formerTown(agentId);
      if (resumes && (former || !everyone().some((a) => a.id === agentId && (limits.holds(a, resumes) || safety.awaits(a, resumes))))) return null;
      const looking = resumes && advisors.visitBy(agentId); // nobody writes to one otherwise
      if (looking) return { to: agentId, agentId, answers: null, name: looking.title, town: null, body: { agentId, prompt, resumes }, text: paseo.signed(prompt, id) };
      if (former && approves) refuse(DEPARTED, 409);
      if (former) agentId = former.governor.id;
      const checker = note && checks.by(agentId); // nobody else writes to one
      if (checker) return { to: agentId, agentId, answers: null, name: "the check of " + checker.name, town: null, body: { agentId, prompt: "", note }, text: paseo.signed(note.text, id) };
      // A direction of the chancellor leaves in the name of whoever holds the office then, and not after it has ended.
      const directed = note?.direction ? directions.asNow(note, id) : null;
      if (note?.direction && !directed) return null;
      if (directed) note = { ...note, ...directed };
      const { agent, lead } = findAgent(agentId), town = heldBy(lead), isHe = lead === s.chancellor?.governor, name = agent !== lead ? agent.title : lead.name ?? "your scout";
      // From the app or an advisor, not from the player: see advisors.mjs.
      // An empty player prompt keeps the old attachment reader happy; the old sender refuses it.
      if (note) {
        const a = advisors.of(lead), words = a ? advisors.shownNote(a, note.text) : note.text;
        return { ...toAgent(agent, name, town, { agentId, prompt: "", note }, { text: paseo.signed(words, id) }), answers: null, as: note.as };
      }
      if (isHe && town.leaving) refuse("The chancellor's office is being ended", 409);
      prompt = written(prompt, decisions ? MAX_ANSWERS : MAX_LENGTH.prompt, "Write a message first");
      if (decisions && isForAnother(decisions, agent.id)) refuse(DEPARTED, 409);
      // An answer to a worker waits, like everything else that was asked of the town. Other words can be written later.
      if (town?.handover && agent !== lead && !decisions && !comment) refuse("The town is changing governor. Write to this worker when that is done.", 409);
      if (town?.handover && agent === lead && (approves || decisions?.some((d) => d.writer))) refuse(`A change of ${town.role ?? "governor"} is under way. Ask the new ${town.role ?? "governor"} about this plan.`, 409);
      if (approves && !decisions) { // the button on a report
        if (messages.fate(id)) refuse("It was written in an older version and names no plan. Look at the plan and approve it again", 409);
        if (answers !== agent.reportKey) refuse("The governor has written again since. Read that before you approve", 409);
        if (!planOf(agent)) refuse("That plan is settled already", 409);
        decisions = [carried({ d: desk.find(agent.reportPlan), option: APPROVE, text: null, shown: desk.terms(agent.reportPlan) }, { via: "map" })]; // it was in that report
        prompt += "\n\n" + quoteText([desk.find(agent.reportPlan)], prompt);
      }
      const moot = decisions && desk.moot(decisions);
      if (moot) refuse(moot + ". Look at your decisions again", 409);
      // A governor or an advisor hears with every message of the player which of its questions are open. So it can say whether these
      // words answer one, and notices when one was lost. How to ask it hears once, and governors with every order.
      const discussed = comment && desk.find(comment.id), asked = discussed ?? decisions?.map((d) => desk.find(d.id)).find((d) => d?.former);
      const origin = asked?.former && `[Map] What the player saw came from ${asked.former === agent.name ? "the agent" : asked.former + ","} who governed before you. The ${comment ? "comment" : "answer"} is for you now.`;
      const onReport = comment?.kind === "report", letter = !comment || onReport ? prompt : commentText(
        discussed ?? { kind: comment.kind ?? "card", question: comment.question ?? "the earlier decision", state: "outdated" },
        comment.text, desk.ambiguous, discussed && desk.find(discussed.replacedBy ?? discussed.moot?.replacedBy));
      const known = agent === lead && Boolean(lead.name) && !resumes, advises = Boolean(advisors.of(lead)), about = known
        ? askingText(desk.waiting(agent.id), { told: agent.told === FORM_AGE, answers: Boolean(decisions), comments: Boolean(comment) && !onReport, onReport, advises, alone: isHe, folder: town && !advises ? pictures.folder(town.id) : null })
        : comment && "[Map] The last words of your turn appear on the card as your reply.";
      if (looks && (town?.governor !== agent || isHe)) refuse("Ask a governor to look into something");
      const words = [letter, looks && askedText(id), visit && errand(visit), known && origin, about].filter(Boolean).join("\n\n");
      return toAgent(agent, name, town, { agentId, prompt, ...(approves && { approves: true }), ...(decisions && { decisions }), ...(comment && { comment }), ...(visit && { visit }), ...(generated && { generated }), ...(resumes && { resumes }), ...(looks && { research: true }) },
        paseo.isCommand(prompt) ? { text: prompt } : withNews(agent, words, id, false, !resumes));
    },

    "unit/research"({ id: unitId, question, model = MODELS[0].id }, id) {
      const u = findUnit(unitId, { type: "scout" });
      question = written(question, MAX_LENGTH.question, "Ask the scout something first");
      const chosen = MODELS.find((m) => m.id === model) ?? refuse("Choose a model from the list");
      if (launches.has(u.id) || (u.study && (u.study.done || BUSY.includes(u.agent.status))))
        refuse("This scout is still on its last question. Talk to it to change course", 409);
      const study = studyOf(id, question), body = { id: unitId, question, model };
      if (u.agent && u.agent.status !== "gone")
        return toAgent(u.agent, "your scout", null, body, { text: paseo.signed(nextQuestion({ question, notes: notesFile(study.id), regions }), id) });
      return {
        to: u.id, name: "your scout", town: null, body,
        start() {
          launches.set(u.id, startScout(u, study, question, chosen, id));
          return launches.get(u.id);
        },
      };
    },
  };
  /** Where the player sends an advisor. */
  function errand({ townId, q = null, r = null }) {
    const town = findTown(townId), spot = q === null && r === null ? null : tile({ q, r });
    return advisors.errand({ town, tile: spot && key(spot.q, spot.r), work: spot && tileOf(town, spot)?.title });
  }
  const studyOf = (id, question = "") => ({ id: "find-" + id, question: gist(question), askedAt: now() });

  /** The scout whose start a message was the reason for, as long as it waits for its agent. */
  const starter = ({ id, body }) => s.units.find((u) => u.id === body.id && u.study?.id === studyOf(id).id && u.agent);
  async function started(m) {
    const u = starter(m);
    if (!u) return false;
    u.agent.id ??= (await paseo.list()).find((row) => isScout(row) && row.labels["civ.message"] === m.id)?.id ?? null;
    return Boolean(u.agent.id);
  }
  async function undo(m, keepWorkspace) {
    const u = starter(m);
    if (u) await plainScout(u, keepWorkspace);
    trySave();
  }

  /** Reads what a governor or a scout has said, so that a message never overtakes a report unnoticed. */
  async function look(id, row, { body }) {
    const answers = body.decisions, agent = everyone().find((a) => a.id === id);
    // To let an agent go on it takes certainty that it still stands there. What the player writes goes out anyway.
    const isCertain = agent && await limits.see(agent, row, Boolean(body.resumes));
    if (body.resumes || body.completes) return Boolean(isCertain) && await advisors.mayGoOn(agent, row) && (await lookAt(id, row, isCertain, undefined, Boolean(body.completes))) !== false;
    // An agent that asked with a tool stands still until that is closed, and could not read the answer.
    const requests = (answers ?? []).map((a) => desk.find(a.id)).filter((d) => d?.kind === "request");
    for (const d of requests) {
      const before = d.answer.closing;
      try {
        // Noted on disk first: when the app stops in between, the answer still belongs to the question that it closed.
        const closed = await release(id, d.key, () => { d.answer.closing = true; save({ sure: true }); });
        if (!closed && !before) desk.settledElsewhere(d);
      } catch (error) {
        if (error.sure && !before) delete d.answer.closing;
        return void log("question", error.message);
      }
    }
    if (requests.length && requests.length === answers.length) return true;
    const version = row && row.updatedAt + " " + row.status, stuck = answers && outOfSight.get(id);
    if (stuck && stuck.version === version && now() - stuck.at < REREAD_MS && answers.some((a) => desk.find(a.id)?.unseen)) return stuck.why;
    const seen = await lookAt(id, row, isCertain, answers, Boolean(body.comment));
    if (answers && seen === true && desk.checkPictures(answers)) trySave();
    if (typeof seen === "string") outOfSight.set(id, { version, at: now(), why: seen });
    else outOfSight.delete(id);
    return seen;
  }
  async function lookAt(id, row, isCertain, answers, comment = false) {
    const lead = leads().find((a) => a.id === id);
    if (!lead) {
      if ((!answers && !comment) || !row || !s.agents[id]?.direct) return true;
      const seen = await read(row, undefined, townOf(s.agents[id].town), answers);
      return answers ? seen : true;
    }
    if (isUnsure(row, isCertain)) return !answers;
    const office = heldBy(lead), town = office === s.chancellor ? undefined : office;
    trackLead(lead, row && { ...row, permissions: lead.permissions }, undefined, office);
    const advisor = advisors.of(lead);
    if (advisor && row) {
      await advisors.guard(advisor, row);
      if (!advisor.verified && lead.status !== "gone") return false;
    }
    if (!row) return true;
    const seen = await read(row, lead, town, answers);
    return answers ? seen : true;
  }

  // ---- Decisions

  /** Who gets a comment on a report: its agent or, when that is gone, the governor of its town. */
  const listenerTo = ({ agentId, by }) => {
    const to = by.hears ?? { agentId, townId: by.townId };
    return [...leads(), ...Object.values(s.agents)].find((a) => a.id === to.agentId && a.status !== "gone")?.id ?? townOf(to.townId)?.governor.id ?? null;
  };

  /** An agent that speaks for itself through the local socket: { id, name, townId, advisorId?, unitId? }, or null. For a former governor, the one in office. */
  function agentAs(id) {
    const next = formerTown(id);
    if (next) return next.governor.id ? { id: next.governor.id, name: next.governor.name, ...(next === s.chancellor ? { townId: null, office: OFFICE } : { townId: next.id }) } : null;
    if (!everyone().some((a) => a.id === id && a.status !== "gone")) return null;
    const { agent, lead } = findAgent(id), town = settlements().find((t) => t.governor === lead), advisorId = advisors.of(lead)?.id, unitId = s.units.find((u) => u.agent === lead)?.id;
    return { id, name: agent !== lead ? agent.title : lead.name ?? "a scout", townId: town?.id ?? null, ...(advisorId && { advisorId }), ...(unitId && { unitId }), ...(lead === s.chancellor?.governor && { office: OFFICE }) };
  }

  async function permit(agentId, requestId, allow) {
    const { agent } = findAgent(agentId);
    if (advisors.of(agent)) refuse("The app answers permission requests for advisors", 409);
    const request = agent.permissions.find((p) => p.id === requestId) ?? refuse("That request is no longer waiting", 409);
    if (typeof allow !== "boolean") refuse("Choose to allow or deny");
    if (allow && !request.description) refuse("Paseo gave no details for this request. Open it in Paseo to allow it.");
    const d = s.decisions.find((d) => d.kind === "permission" && d.agentId === agent.id && d.key === requestId && d.state === "open"), option = allow ? "allow" : "deny";
    if (d) d.trying = { option, text: null, via: "map", at: now() }; // if the answer of Paseo gets lost, the next look tells
    trySave();
    await command(() => decide(agent.id, requestId, allow, request).catch((error) => {
      if (d && error.sure) d.trying = null;
      throw error;
    }), "Paseo did not confirm the decision. Check the request again.");
    agent.permissions = agent.permissions.filter((p) => p !== request);
    if (d) desk.settle([{ d, option, text: null }], { via: "map" });
  }

  /** The player's own words reached an agent, through the map or in Paseo. */
  function playerWrote(agentId, at = now()) {
    const lead = leads().find((a) => a.id === agentId);
    if (lead) lead.playerAt = Math.max(lead.playerAt ?? 0, at);
  }
  /** What changes on the map once Paseo has a message. */
  function delivered({ id, path, body, agentId, answers, tells, voices, name }) {
    if (body.note) return expire();
    if (!body.completes && !body.resumes) playerWrote(agentId);
    if (body.completes) { // nothing that the player said
      desk.noted(body.completes);
      expire();
      return save();
    }
    const lead = leads().find((a) => a.id === agentId);
    if (body.decisions || body.comment) replies.arrived({ id, body, agentId });
    else if (lead && !body.resumes && !body.telegram) { // Only answers from the map can settle decisions
      desk.wrote(agentId);
      if (!body.approves && !body.generated && !paseo.isCommand(body.prompt ?? ""))
        advisors.playerMessage(lead, id, body.prompt);
    }
    if (lead && !body.resumes && !body.telegram && !paseo.isCommand(body.prompt ?? "")) lead.told = FORM_AGE;
    if (lead?.wish && isWord(body)) lead.wish = null;
    if (lead) learned(lead, tells);
    if (lead && lead.heard !== id && !body.resumes) {
      // Only the report the player had seen is answered. A newer one still waits to be read. From Telegram nobody can tell what they had seen.
      const newer = !body.telegram && answers !== lead.reportKey && attention().find((i) => i.id === callOf(lead));
      if (newer) lead.missed = [...(lead.missed ?? []).filter((c) => c.id !== newer.id), { id: newer.id, title: newer.title, detail: newer.detail, at: newer.at }].slice(-MAX_MISSED);
      if (answers) ack("report:" + lead.id + ":" + answers);
      Object.assign(lead, { heard: id, owesReport: true, owedAfter: lead.reportKey ?? null });
    }
    if (voices?.length && !body.generated && !body.resumes) {
      // The message can quote the question, its choices and a previous answer. Only this answer's own words count.
      const words = body.decisions ? body.decisions.map(({ text }) => apart(text ?? "").words).filter(Boolean).join("\n") : apart(body.comment?.text ?? body.prompt ?? body.question).words;
      if (words) heard(voices, words, addressee({ to: agentId, name }));
    }
    if (path === "order") ordered(body, id);
    if (path === "unit/research" && lead) asked(body, id, lead);
    const agent = everyone().find((a) => a.id === agentId);
    if (agent && !body.resumes) delete agent.stopped;
    const stop = continues && body.resumes && agent && !safety.told(agent, body.resumes) && agent.limit && limits.told(agent, body.resumes);
    if (stop) agent.limit.halt = true; // on disk before Paseo is asked
    else if (agent?.limit) delete agent.limit.halt; // the player has written to it since
    expire();
    save();
    if (stop) return halt(agent).then(trySave);
  }
  /** The map could not tell an agent to go on, or to complete its cards. */
  function returned({ to, body }, why) {
    const agent = everyone().find((a) => a.id === to);
    if (body.completes) {
      if (["refused", "unsure"].includes(why)) desk.noted(body.completes); // never twice, and never for ever
    } else if (agent) {
      limits.returned(agent, body.resumes, why);
      safety.returned(agent, body.resumes, why);
    }
    trySave();
  }
  function ordered({ townId, prompt, kind, q, r }, id) {
    const town = s.towns.find((t) => t.id === townId);
    if (!town) return;
    const words = gist(prompt);
    remember(town, words);
    const free = buildable(world, landed(), town, cities.placed()), spot = q === null ? kind && free[0] : placed(q, r);
    const there = spot && tileOf(town, spot), workId = "work-" + id;
    if (!spot || (there && there.status !== "planned") || town.improvements.some((i) => i.id === workId)) return;
    town.improvements = town.improvements.filter((i) => i !== there);
    if (there || free.some((t) => t.q === spot.q && t.r === spot.r))
      town.improvements.push({
        id: workId, kind: kind ?? kindOf(words), ...at(spot), title: firstLine(words),
        status: "planned", level: 1, at: now(), workerId: null, built: false, order: shorten(firstLine(words), 80),
      });
  }
  function asked({ id: unitId, question }, id, agent) {
    const u = s.units.find((u) => u.id === unitId), study = studyOf(id, question);
    if (!u || u.study?.id === study.id) return;
    u.study = study;
    Object.assign(agent, { status: "working", report: null });
    rouse(u);
  }

  const waits = openWaits({ now, log });
  const limits = openLimits({ now, transcript: (id, deep) => paseo.transcript(id, undefined, deep), log, active: continues,
    ...(accounts && { accounts }),
    governed: (agent) => {
      const t = townOf(agent.town), g = t?.governor;
      return Boolean(g?.id && g.status !== "gone" && !t.leaving);
    },
    reserveNeon(at, interval) {
      const was = s.neonUsageAskedAt;
      if (at - (was ?? -Infinity) < interval) return false;
      s.neonUsageAskedAt = at;
      try { save({ sure: true }); } catch { s.neonUsageAskedAt = was; return false; }
      return true;
    },
  });
  const safety = openSafety({ now, active: continues, seated: (agent) => movers().some((t) => t.governor === agent) });
  let tending = null;
  const messages = openMessages({
    store, scratch: store.scratch("outgoing"), now, retryMs, log, moved, sender: openSender, look, delivered, returned, started, undo,
    paused: (m) => {
      const town = officeOf(m.town);
      return Boolean(town?.handover || town?.modelMove) || (m.body?.telegram && town && isOutside(town)
        ? "Choose a listed model before the chancellor gets this message" : holdsFor(m));
    },
    plan: (path, body, ...more) => plans[path](body, ...more),
    retarget: ({ body }) => body.comment?.kind === "approval" && approvals.commentListener(body.comment.id),
    hold: ({ id, body }) => uploads.keep(filesOf(body), id), release: ({ id, body }) => uploads.release(filesOf(body), id),
    sweep: async () => dismissLate(await paseo.list()),
  });
  /** Whether a town reads what somebody outside writes. Nobody can tell which of its words came from there. */
  const readsStrangers = ({ by }) => Boolean(by.townId) && (by.townId === held?.town || cities.entries().some((c) => c.townId === by.townId));
  /** Whether the player has surely dealt with a card that is still open: put it off, commented on it, or marked it up or down. */
  const isKnown = (d) => d.laterUntil > now() || Boolean(d.talk?.some((it) => !it.copied)) || s.votes.some((v) => v.id === d.id);
  /** The cards and requests that wait for the player, for Telegram. Their words are asked for only when a message is written. */
  const waitingCards = () => [
    ...s.decisions.filter((d) => d.state === "open").map((d) => ({ id: d.id, get known() { return isKnown(d); }, deadline: d.deadline?.at ?? null, before: () => desk.before(d),
      words: () => cardWords(d, townOf(d.by.townId)?.name ?? d.by.from, d.kind === "request" || isMapOnly(d, readsStrangers)) })),
    ...approvals.asking().map(({ id, townId, name, opened }) => ({ id, known: opened, deadline: null, before: () => [], words: () => ({ asks: true, place: townOf(townId)?.name ?? name }) })),
  ];
  // Before the mirror, which takes one of these.
  const protectedOwner = () => recoveryLifted(home) ? null : readOwner(home);
  const telegramOffice = () => {
    const c = s.chancellor, g = c?.governor;
    return g?.id && g.status !== "gone" && !c.leaving ? { id: g.id, handover: Boolean(c.handover) } : null;
  };
  const telegram = telegramOptions && openTelegram({
    home, now, owner: protectedOwner, office: telegramOffice,
    take({ session, agent, mark, text }) {
      if (messages.fate(mark) === undefined) {
        desk.fromTelegram(agent, mark);
        save({ sure: true });
      }
      return messages.accept("send", { messageId: mark, answers: null, agentId: agent, telegram: { session, text } });
    },
    delivered: (mark, agent, resting) => messages.fate(mark) === "delivered" && (resting || !messages.queued(agent).includes(mark)),
    readToken: () => approvals.telegramToken(),
    cards: waitingCards, here: () => ({ open: lines > 0, shown: (id) => onPages.has(id), opened: openedAt }), log,
    ...telegramOptions,
  });
  const { asker, date, decisionsIn, hear, isShownOnCard, isUnread, planOf, read, senderOf, speaker, stirredAt, unread, watched } = openListening({
    s,
    now,
    log,
    uploads,
    reports,
    desk,
    advisors,
    messages,
    settlements,
    leads,
    townOf,
    callOf,
    chancellor,
    directions,
    telegram,
  });
  const replies = openAnswers({
    desk, reports, research, requestOf: (id) => approvals.card(id), listenerTo, messages, decisions: s.decisions, now, save, permit, decided: () => advisors.decided(),
    check: (body, id) => plans.send(body, id, null), written: (text) => written(text, MAX_LENGTH.question * 2, "Write a comment first"),
  });

  const mirror = feed && openMirror({
    feed: openFeed({ ...feed, dir: store.scratch("outgoing-cards") }), agent: feed.agent, everyMs: feed.everyMs, store: openStore(feed.dir), now, log,
    inbox: {
      look: refresh, find: (id) => s.decisions.find((d) => d.id === id && d.kind !== "request"), list: () => s.decisions.filter((d) => d.kind !== "request"), fate: messages.told, from: speaker, town: ({ by }) => townOf(by.townId)?.name ?? null,
      apart: readsStrangers,
      took: (id, response) => desk.took(id, response) || ["feed", "comment"].some((kind) => messages.fate(digest(kind, response))),
      async answer(id, given, response) {
        const messageId = digest("feed", response);
        if (!desk.took(id, response)) await replies.give([{ id, ...given, shown: desk.terms(id) }], { via: "feed", messageId, response });
        return messageId;
      },
      late: desk.late, dismiss: desk.dismiss,
      comment(id, text, response) {
        const { agentId, kind, question } = desk.find(id);
        messages.accept("send", { messageId: digest("comment", response), answers: null, agentId, generated: true, prompt: `${FROM_FEED}About your ${kind} "${question}", which I have not answered with this: ${text}` });
      },
      keep: () => save({ sure: true }),
    },
  });
  let shown = mirror && desk.signature();
  function tellFeed() {
    if (mirror && shown !== (shown = desk.signature())) mirror.nudge();
  }

  /** A question from the research view stands there as an idea from the moment its message is taken. */
  function lookInto({ id: messageId, body: { agentId, prompt } }) {
    const town = settlements().find((t) => t.governor.id === agentId) ?? formerTown(agentId);
    if (town) research.asked({ messageId, townId: town.id, question: apart(prompt).words });
  }

  const actions = {
    train({ townId, type }) {
      const town = findTown(townId);
      if (!Object.hasOwn(rules.UNITS, String(type))) refuse("Choose a settler or a scout");
      const mine = s.units.filter((u) => u.fromTown === town.id && u.type === type);
      if (type === "settler" && mine.some((u) => !u.founding))
        refuse(town.name + " already has a settler waiting for a home", 409);
      if (type === "scout" && mine.filter((u) => !u.study && !rules.travelling(u)).length >= MAX_IDLE_SCOUTS)
        refuse(town.name + " already has " + MAX_IDLE_SCOUTS + " scouts without orders", 409);
      const taken = new Set(s.units.map((u) => key(u.q, u.r)));
      const [q, r] = neighbors(town.q, town.r).find(([q, r]) => habitable(world.tiles.get(key(q, r))) && !taken.has(key(q, r)))
        ?? [town.q, town.r];
      const u = unit(type, { q, r }, town);
      s.units.push(u);
      return { id: u.id };
    },

    "unit/move"({ id, q, r }) {
      const u = findUnit(id, { roaming: true });
      travel(u, tile({ q, r }));
    },

    "unit/explore"({ id, on }) {
      const u = findUnit(id, { type: "scout" });
      if (typeof on !== "boolean") refuse("Say whether the scout should explore");
      rules.wakeClock(s, now());
      Object.assign(u, awake, { exploring: on, plan: null });
    },

    "unit/skip"({ id }) {
      rules.skipJourney(world, s, findUnit(id), now());
    },

    async "unit/disband"({ id }) {
      const u = findUnit(id, { roaming: true });
      if (u.type === "settler" && !s.towns.length && s.units.filter((o) => o.type === "settler").length === 1)
        refuse("This is your only settler, and you have no town to train another", 409);
      await launches.get(u.id)?.catch(() => {}); // its message deals with that
      if (u.agent && !u.agent.id) refuse("Its agent is still starting. Try again in a few minutes", 409);
      if (abandoning.has(u.id)) refuse("This scout is being sent home", 409);
      abandoning.add(u.id);
      try {
        if (u.agent || u.workspaceId) await giveUp(u, () => dismiss(u), "Paseo could not archive the scout. Try again.");
        strikeUnit(u);
      } finally {
        abandoning.delete(u.id);
      }
    },

    "find/discard"({ id }) {
      const finds = s.finds, find = finds.find((f) => f.id === id);
      if (!find) refuse("That place is no longer open", 404);
      if (find.founding) refuse("Call off the founding first", 409);
      s.finds = finds.filter((f) => f !== find); // the notes and the prepared receipt stay on disk
      if (find.prepared) try { save({ sure: true }); } catch (error) {
        s.finds = finds;
        throw error;
      }
    },

    found({ id, findId, change, attempt, q, r, name, charter: purpose, regions: chosen = [], newProject = false, model = MODELS[0].id, backupModels, governorName, face, voices }) {
      const fromFile = findId !== undefined;
      const receipt = fromFile && s.prepared.find((r) => r.id === findId);
      const already = receipt?.townId && townOf(receipt.townId);
      const prepared = fromFile && s.finds.find((f) => f.prepared && f.id === findId);
      const edit = fromFile && change === true && digest(JSON.stringify([attempt, name, purpose, chosen, newProject, model, backupModels, governorName, face, voices]));
      if (edit && receipt?.edits?.includes(edit)) return { townId: receipt.townId };
      if (already && !edit) return { townId: already.id };
      const retry = already && edit && already.opening?.error && attempt === already.opening.attempt &&
        !launches.has(already.id) && !abandoning.has(already.id);
      if (already && !retry) refuse(already.opening
        ? "Another founding attempt has already started. Your draft was kept."
        : "This town has already been founded. Your draft was kept.", 409);
      if (fromFile && (!prepared || (receipt?.townId && !retry))) refuse(edit
        ? "That prepared town is no longer open. Your draft was kept." : "That prepared town is no longer open", 409);
      const u = fromFile ? null : findUnit(id, { type: "settler", roaming: true });
      const spot = fromFile ? at(prepared) : tile({ q, r });
      const find = fromFile ? prepared : findNear(s.finds.filter((f) => !f.prepared), spot);
      if (fromFile && prepared.prepared.blocked) refuse("There is no free site for this town yet. Look again later.", 409);
      const fit = canSettle(world, taken(), spot);
      if (!fit.ok) refuse(fit.reason);
      if (fromFile && change !== true) {
        const { missing, governor } = prepared.prepared;
        let reason;
        if (missing.length) reason = `Regions not found: ${missing.join(", ")}. Choose where the town should work.`;
        else if (otherPeople(null).some((g) => sameName(g.name, governor))) reason = `Somebody else is called ${governor} already. Choose another name.`;
        else if (settlements().some((t) => sameName(t.name, prepared.name))) reason = `You already have a town called ${prepared.name}. Choose another name.`;
        if (reason) return { change: true, reason };
        [name, purpose, chosen, governorName] = [prepared.name, prepared.purpose, prepared.regions, governor];
        [newProject, model, backupModels, face, voices] = [false, MODELS[0].id, undefined, undefined, undefined];
      }
      if (fromFile && governorName === undefined) refuse("Give the governor a name");
      const others = settlements().filter((t) => t !== already);
      name = townName(name, [...landed(), ...foundings()].filter((t) => t !== already));
      purpose = text(purpose, 2000, "Say what this town is for");
      if (!Array.isArray(chosen) || !chosen.every((id) => regions.some((r) => r.id === id))) refuse("Choose regions from the list");
      if (typeof newProject !== "boolean") refuse("Say whether this is a new project");
      if (newProject === chosen.length > 0) refuse("Choose what the town governs: existing regions, or a new project");
      const policy = checkModelPolicy(MODELS, model, backupModels ?? usualBackups(model));
      const person = governorChoice(already || null, governorName, face);

      const finds = s.finds;
      const town = {
        id: already?.id ?? "town-" + randomUUID().slice(0, 8), name, charter: purpose, ...spot, newProject, ...policy, workspaceId: already?.workspaceId ?? null,
        color: TOWN_COLORS.find((c) => !others.some((t) => t.color === c)) ?? TOWN_COLORS[others.length % TOWN_COLORS.length],
        regions: [...new Set(chosen)], dir: checkout, founded: now(), improvements: [], laws: [],
        ...(fromFile ? { preparedDate: prepared.prepared.date, opening: {
          attempt: already ? already.opening.attempt + 1 : 1,
          ...(already?.workspaceId && { relodge: true }),
        } } : { find }),
        notes: find?.id ?? null, voices: spokenIn(voices),
        governor: {
          ...person, id: null, model, modelSince: now(), modelReason: null, provider: MODELS.find((m) => m.id === model).name, status: "starting",
          updatedAt: null, permissions: [], report: null, owesReport: true, read: { key: null },
        },
      };
      const people = otherPeople(already || town);
      if (fromFile && (!face || people.some((g) => g.face === face)))
        town.governor.face = preparedFace(governorName, people, findId);
      appoint(town.governor, people, town.id);
      town.governor.title = town.governor.name;
      if (fromFile) {
        prepared.founding = town;
        if (edit) (receipt.edits ??= []).push(edit);
        if (!retry) receipt.townId = town.id;
        try { save({ sure: true }); } catch (error) {
          if (edit) receipt.edits.pop();
          if (retry) prepared.founding = already;
          else {
            delete prepared.founding;
            delete receipt.townId;
          }
          throw error;
        }
        launchGovernor(town);
        return { townId: town.id };
      }
      travel(u, spot);
      s.finds = finds.filter((f) => f !== find);
      u.founding = town;
      delete u.draft;
      launchGovernor(town);
      return { townId: town.id };
    },

    "town/start"({ townId, attempt }) {
      const find = s.finds.find((f) => f.founding?.id === townId), town = find?.founding;
      if (launches.has(townId) || abandoning.has(townId) || !town?.opening.error || attempt !== town.opening.attempt || find.prepared.blocked)
        refuse("The governor's start cannot be retried", 409);
      const before = town.opening;
      town.opening = { ...before, attempt: before.attempt + 1, error: null };
      try { save({ sure: true }); } catch (error) {
        town.opening = before;
        throw error;
      }
      launchGovernor(town);
    },

    "governor/rename": ({ townId, ...body }) => renameHolder(findTown(townId), body),
    "governor/backups": ({ townId, ...body }) => setBackups(findTown(townId), body),
    "governor/replace": ({ townId, ...body }, by) => replaceHolder(findTown(townId), body, by),

    /**
     * The model that a governor, the chancellor or an advisor runs on from now on. Always the same agent. In the middle of a turn
     * the choice waits in `wish`, see tendWish. The model it has already means: stay on this one.
     */
    async "model/choose"({ agentId, model: id }) {
      const office = standingOffices().find((t) => t.governor.id && t.governor.id === agentId), a = !office && advisors.active().find((a) => a.agent.id && a.agent.id === agentId);
      if (!office && !a) refuse("Look again who that is", 404);
      const town = office || advisors.seat(a) || refuse(`${a.agent.name} has no other model`, 409), g = town.governor;
      if (g.status === "gone") refuse(g.name + " is gone", 409);
      if (a ? !a.verified || a.retiring : abandoning.has(town.id) || town.leaving) refuse(`${g.name} cannot change now`, 409);
      if (town.handover || town.modelMove) refuse("A change is already under way. Look again", 409);
      if (!knownModel(id)) refuse("Choose a model from the list");
      if (town === s.chancellor) chancellor.may(town, id);
      const { choice, wish, away, lastBack, primaryLimit } = town, { avoid, takenOff } = g, before = { choice, wish, away, lastBack, primaryLimit, ...(office && { backupModels: town.backupModels }) };
      if (!governorModels(town).includes(id)) {
        if (a) refuse(`${g.name} cannot run on that model`, 409);
        town.backupModels = [...backupsOf(town), id]; // the last one, so it changes nothing else
        if (takenOff) g.takenOff = takenOff.filter((other) => other !== id);
      }
      if (currentModel(town) === id) holdChoice(town, id);
      else town.wish = { to: id, at: now() };
      try { save({ sure: true }); } catch (error) { Object.assign(town, before); Object.assign(g, { avoid, takenOff }); throw error; }
      expire();
      if (town.wish) await tendWish(town);
    },

    "chancellor/create": (body) => chancellor.create(body, (face) => governorChoice(null, undefined, face)),
    "chancellor/rename": (body) => renameHolder(findOffice(), body),
    "chancellor/capital"({ name }) {
      const c = findOffice();
      if (!c.capital) refuse("There is no room for a capital on this map", 409);
      c.capital.name = townName(name, settlements());
      save({ sure: true });
    },
    "chancellor/profile": (body) => chancellor.profile(body),
    "chancellor/backups"(body) {
      const c = findOffice();
      if (Array.isArray(body.backupModels)) chancellor.may(c, ...body.backupModels);
      return setBackups(c, body);
    },
    /** Gives the office to somebody else, with a report of the one before. What is left out stays as it is. from: a folder with another profile. */
    async "chancellor/replace"({ from, ...body }, by) {
      const c = findOffice(), next = chancellor.prepare(c, from);
      const { model = next.model ?? currentModel(c), backupModels } = body;
      try {
        next.check(model, ...(Array.isArray(backupModels) ? backupModels : []));
        return await replaceHolder(c, { agentId: c.governor.id, face: c.governor.face, ...body, name: body.name ?? next.name ?? c.governor.name, model }, by);
      } catch (error) {
        next.undo();
        throw error;
      }
    },
    /** Another agent when his did not come, or was archived in Paseo. That one has a conversation, so its successor gets what stands there. */
    "chancellor/start"(body, by) {
      const c = findOffice(), { governor: g } = c;
      if (!g.id) return chancellor.start();
      if (g.status !== "gone") refuse(g.name + " is there", 409);
      return replaceHolder(c, { agentId: g.id, name: g.name, face: g.face, model: c.model, ...(by ? { withoutReport: true, despiteRunning: true } : { despite: handoverAsks(c, [])?.mark ?? null }) }, by);
    },
    "chancellor/end": () => chancellor.end(directions.takeBack),

    ...advisors.actions,
    ...checks.actions,
    order: (body) => messages.accept("order", body),
    send({ decisions, comment, visit, note, generated, resumes, completes, telegram: via, ...body }) { // only the map itself lets agents go on
      if (via !== undefined || isTelegramMark(body.messageId) || typeof body.messageId === "string" && isNote(body.messageId)) refuse("That message ID is reserved");
      if (body.research && !body.messageId) refuse("This message is damaged");
      const answer = messages.accept("send", body);
      if (body.research && answer.state !== "dropped") lookInto({ id: body.messageId, body });
      if (body.approves) replies.reconcile();
      return answer;
    },
    "unit/research": (body) => messages.accept("unit/research", body),
    "message/drop"({ id }) {
      const answer = replies.drop(id);
      if (answer.state === "dropped") research.unasked(id);
      return answer;
    },
    "message/again": ({ id }) => messages.again(id),
    "upload/start": (file) => uploads.start(file),
    "upload/sum": ({ id }) => uploads.sum(id),
    "upload/finish": ({ id, sum }) => uploads.finish(id, sum),
    "upload/drop": ({ id }) => uploads.drop(id),

    /** pause: the player wants an agent at its usage limit to stay there, which must never stop one that is at work again. */
    async cancel({ agentId, pause = false }) {
      const { agent } = findAgent(agentId);
      if (pause) {
        const rows = await command(() => paseo.list(), "Paseo does not answer, so nothing was paused. Try again.");
        const row = rows.find((r) => r.id === agent.id), isCertain = await limits.see(agent, row, true);
        if (!agent.limit?.on || isCertain === null) {
          expire();
          refuse(isCertain === null || row?.status === "running" ? "It is working again, so nothing was paused. To end what it is doing, press Stop."
            : "It no longer stands at its usage limit, so nothing was paused.", 409);
        }
      }
      if (pause || limits.waits(agent)) {
        const { limit } = agent, { off } = limit;
        limits.leave(agent);
        try {
          save({ sure: true });
        } catch {
          limit.off = off;
          refuse("The app cannot write to its disk, so the agent is not paused. Try again later.", 507);
        }
        messages.withhold(agent.id);
        if (!agent.limit.sentAt) return; // if the message to go on is just leaving, the agent is stopped once it has it
      }
      await command(() => paseo.cancel(agent.id), "Paseo could not stop the agent. Try again.");
      agent.stopped = true; // until somebody writes to it, the map has nothing to ask of it
    },

    /** What an agent would forget. It changes nothing. */
    async "rewind/look"({ agentId }) {
      const { agent, key, ...lost } = await sinceLast(agentId);
      return lost;
    },
    /** The player wants an agent to go back to before the last message to it. mark: from `rewind/look`. */
    async rewind({ agentId, mark }) {
      const { agent, key, mark: current } = await sinceLast(agentId), office = heldBy(agent);
      if (mark !== current) refuse("Something has come since you looked. Look again", 409);
      if (office?.handover || office?.modelMove || messages.has((m) => m.to === agentId && ["sending", "checking"].includes(m.state))) refuse("Something is on its way to it. Try again in a moment", 409);
      const result = await rewind(agentId, key), isGone = () => paseo.transcript(agentId, uploads.holds, true).then((said) => !said.some((m) => m.key === key), () => false);
      if (result === "busy") refuse("It is at work again, so nothing was changed", 409);
      if (result !== "done" && !(result === "unknown" && await isGone()))
        refuse(result === "unknown" ? "Paseo did not say whether it went back. Look at the conversation" : "Paseo could not go back in this conversation. Nothing was changed", 502);
      safety.tookBack(agent, agent.updatedAt);
      agent.status = "idle";
      delete s.reads[agentId]; // its conversation is another one now, although Paseo gives it no new time
      delete agent.readUp;
      expire();
      save({ sure: true });
    },

    async "decision/answer"({ decisions, messageId, age, voices, away }) {
      if (!Array.isArray(decisions) || !decisions.length || decisions.length > 50 || decisions.some((d) => !d || typeof d !== "object")) refuse("Choose what to answer");
      if (new Set(decisions.map((d) => d.id)).size !== decisions.length) refuse("Answer each decision once");
      if (decisions.length > 1 && decisions.some((d) => d.group || desk.find(d.id)?.questions)) refuse("Send grouped questions on their own card");
      return { decisions: await replies.give(decisions, { messageId, age, voices, away }) };
    },

    "card/vote": (body) => votes.give(body), // about the card alone. It settles nothing and wakes nobody
    "decision/dismiss": ({ id, shown, age }) => desk.dismiss(id, shown, age),
    "decision/later": ({ id, shown, delay }) => desk.defer(id, shown, delay, () => save({ sure: true })),
    "decision/now": ({ id }) => desk.bringNow(id, () => save({ sure: true })),
    "decision/comment": (body) => replies.comment(body),
    "report/mark": ({ id, seen, done }) => reports.mark(id, seen, done),
    "research/read": (body) => research.seen(body), // the player has, on the page
    "feed/ack": ({ id }) => mirror?.unstray(id),
    pin: (body) => pins.pin(body),

    ack({ id }) {
      // The list acknowledges only the arrivals in the view it actually rendered, not a town that came in after that.
      const through = typeof id === "string" && /^report:prepared:([1-9]\d*)$/.exec(id);
      if (through) {
        const seen = Number(through[1]), prior = s.preparedSeen ?? 0;
        if (seen <= prior || seen > s.prepared.length) return;
        s.preparedSeen = seen;
        try { save({ sure: true }); } catch (error) {
          s.preparedSeen = prior;
          throw error;
        }
        return;
      }
      const item = attention().find((i) => i.id === id);
      if (!item || (item.findId && item.type === "error")) return;
      const u = s.units.find((u) => u.id === item.unitId);
      if (item.notice === true) return messages.understood();
      if (item.ended) { // what is still on its way is told once that is known
        const left = s.officeEnded.left.filter((l) => l.leaving);
        return void (s.officeEnded = left.length ? { ...s.officeEnded, left } : null);
      }
      if (item.former) {
        const old = formerTown(item.agentId)?.formerGovernors.find(g => g.id === item.agentId);
        if (old) { delete old.left; delete old.read; delete old.leftAt; }
        return;
      }
      if (item.type === "unit") u.asleep = true;
      else if (u?.failure) u.failure = null;
      else ack(id);
      const lead = item.type === "report" && (townOf(item.townId)?.governor ?? u?.agent ?? advisors.find(item.advisorId)?.agent ?? offices().find((t) => t.governor.id && t.governor.id === item.agentId)?.governor);
      if (!lead) return;
      if (id === callOf(lead) && due(lead)) lead.owesReport = false;
      lead.missed = lead.missed?.filter((call) => call.id !== id);
    },

    read({ agentId, key }) {
      const { agent, lead } = findAgent(agentId);
      if (agent !== lead || !isUnread(lead, key)) return; // a worker's words are no news, and nobody reads backwards
      lead.read = { key };
      lead.missed = lead.missed?.filter((call) => isUnread(lead, call.id.slice(`report:${lead.id}:`.length)));
      if (isUnread(lead, lead.reportKey)) return;
      ack(callOf(lead)); // also when the map does not call for it yet, because workers are still busy
      if (due(lead)) lead.owesReport = false;
    },

    turn() {
      rules.endTurn(world, s, now());
    },

    /** Another name for a town that stands. The same name again puts right what Paseo did not take the first time. */
    async "town/rename"({ townId, name }) {
      const town = findTown(townId);
      if (town.handover) refuse("Wait for the change of governor to finish", 409);
      name = townName(name, [...landed(), ...foundings()].filter((t) => t !== town));
      const { name: old, renamed } = town;
      if (name !== old) Object.assign(town, { name, renamed: true }); // renamed: until the governor has heard of it
      try {
        save({ sure: true });
      } catch {
        Object.assign(town, { name: old, renamed });
        refuse("The app cannot write to its disk, so the town was not renamed. Try again later.", 507);
      }
      const kept = [retitleLaws(town)];
      try {
        saveDirectory();
      } catch (error) {
        log("rename", error.message);
        kept.push("the list that governors read could not be changed");
      }
      const turn = Promise.resolve(titled.get(town.id)).then(() => paseo.renameWorkspace(town.workspaceId, name)).catch((error) => {
        log("rename", error.message);
        kept.push("its workspace in Paseo kept its old title");
      });
      titled.set(town.id, turn);
      await turn;
      const but = kept.filter(Boolean).join(", and ");
      return but && { notice: `The town is called ${name} now, but ${but}.` };
    },

    "city/add": (body, by) => (by ? cities.add(body) : refuse("A governor adds one with civ.mjs", 403)),
    "city/remove": (body, by) => (by ? cities.remove(body) : refuse("A governor removes one with civ.mjs", 403)),

    async abandon({ townId }) {
      const town = townOf(townId) ?? refuse("That town no longer exists", 404);
      if (town.handover || town.modelMove) refuse("Wait for the change of model or governor to finish", 409);
      if (abandoning.has(town.id)) refuse("This town is being abandoned", 409);
      abandoning.add(town.id);
      try {
        await launches.get(town.id);
        if (!settlements().includes(town)) return; // its launch failed, so nothing is left to archive
        if (!town.opening || town.workspaceId || town.opening.sent)
          await giveUp(town, () => vacate(town), "Paseo could not archive everyone in " + town.name + ". The town stays. Try again.");
        strikeTown(town);
      } finally {
        abandoning.delete(town.id);
      }
    },
  };

  const findOffice = () => chancellor.office() ?? refuse("You have no chancellor", 404);
  /** Another name for whoever holds an office, and another face if one is given. They hear of the name with the next message. */
  function renameHolder(town, { name, face }) {
    if (town.handover) refuse(`Wait for the change of ${town.role ?? "governor"} to finish`, 409);
    const chosen = governorChoice(town, name ?? null, face);
    return renameLead(town.governor, chosen.name, face, saveDirectory);
  }
  function setBackups(town, { backupModels }) {
    if (town.handover || town.modelMove) refuse(`Wait for the change of model or ${town.role ?? "governor"} to finish`, 409);
    const policy = checkModelPolicy([...MODELS, { id: town.model }], town.model, backupModels);
    const { backupModels: old, choice, wish, away, governor: g } = town, { backupAfter: after, takenOff } = g, from = currentModel(town);
    const before = governorModels(town).slice(1), next = governorModels({ ...town, ...policy }).slice(1), index = before.indexOf(from), isTheirs = from === homeOf(town) && from !== town.model;
    if (policy.backupModels.includes(from) || from === town.model) delete g.backupAfter;
    else if (isTheirs) g.backupAfter = -1; // the player took back their choice, so the main model comes first again
    else if (index >= 0 || after !== undefined) {
      const earlier = before.slice(0, index >= 0 ? index : after);
      g.backupAfter = next.filter(id => earlier.includes(id)).length;
    }
    if (choice && !policy.backupModels.includes(choice)) for (const name of ["choice", "away"]) delete town[name];
    if (wish && ![town.model, ...policy.backupModels].includes(wish.to)) delete town.wish;
    if (!g.ownList) g.takenOff = [...new Set([...(takenOff ?? []), ...backupsOf(town)])].filter((id) => !policy.backupModels.includes(id));
    town.backupModels = policy.backupModels;
    try { save({ sure: true }); } catch (error) { Object.assign(town, { backupModels: old, choice, wish, away }); Object.assign(g, { backupAfter: after, takenOff }); throw error; }
  }
  /** Another agent for whoever holds an office, with a handover, or another model for the same one. by: the agent that carries out the player's order. */
  async function replaceHolder(town, { agentId, name, face, model: selected, backupModels, temporary = false, despite = null, withoutReport, despiteRunning }, by) {
    const g = town.governor, role = town.role ?? "governor", isOffice = town === s.chancellor, blockOf = () => (isOffice ? officeBlock(town) : handoverBlock(town));
    const ready = () => {
      if (town.handover || town.modelMove || town.governor.id !== agentId) refuse(`The ${role} is already changing. Look again.`, 409);
      if (abandoning.has(town.id) || !standingOffices().includes(town)) refuse(isOffice ? "The office is being ended" : "This town is being abandoned", 409);
      if (existsSync(home + ".updating")) refuse("Wait until the app has finished updating", 409);
      if (temporary && !governorModels(town).includes(selected)) refuse(`That model isn't in the ${role}'s list`, 409);
    };
    if (typeof temporary !== "boolean") refuse("Choose whether this is a temporary change");
    for (const [field, value] of Object.entries({ withoutReport, despiteRunning }))
      if (value !== undefined && (!by || typeof value !== "boolean")) refuse(`${field} is true or false, for an agent that carries out the player's order`);
    ready();
    const policy = checkModelPolicy(MODELS, selected, temporary ? [] : backupModels ?? backupsOf(town).filter((id) => id !== selected));
    const from = currentModel(town);
    if (temporary && selected === from) refuse(`The ${role} already uses that model`, 409);
    if (temporary && switchesInPlace(from, selected)) {
      const ready = readyToChoose(town) ?? refuse(`Wait until the ${role} is between turns to switch models`, 409);
      const result = await beginChoice(town, selected, ready.stop, by?.name);
      if (result === "busy" || result === "unchanged") refuse(`Paseo reports that the ${role} changed or is not between turns. Try again when it is quiet.`, 409);
      return;
    }
    const blocked = blockOf();
    if (blocked) refuse(blocked, 409);
    const [rows] = await Promise.all([
      paseo.list().catch(() => refuse("The map could not check for background work in Paseo. No handover started.", 502)),
      refreshSchedules(),
    ]);
    ready();
    const after = blockOf(), asks = handoverAsks(town);
    const old = rows.find((row) => row.id === agentId);
    if (after || (old?.waitingOn > 0 && !g.waits)) refuse(after ?? heartbeatBlock(agentId), 409);
    const without = asks?.about.find((a) => a.mute), open = asks?.about.filter((a) => a.waits || a.lost) ?? [];
    const silence = without && `${without.name} cannot write a report for its successor: ${without.mute}.`;
    const running = open.length > 0 && open.map((a) => `${a.name} (${a.lost ? "nobody knows how it ended" : a.waits.things.length ? "still running: " + a.waits.things.map((t) => t.what).join(", ")
      : a.waits.count > a.waits.agents ? "something still runs" : "waits to hear from another agent"})`).join("; ");
    if (by) {
      // The player reads neither on a page, so each needs a word of its own, with the player's order.
      const lost = [silence && !withoutReport && `${silence} The new ${role} would only get the end of the conversation. Only when the player wants that, add "withoutReport": true.`,
        running && !despiteRunning && `The change would not wait for this: ${running}. What the ${role} left running ends with it. Only when the player wants that, add "despiteRunning": true.`].filter(Boolean);
      if (lost.length) refuse(lost.join(" "), 409);
    } else if (asks && asks.mark !== despite) refuse(silence ? silence + " Look at it, then decide again." : "Something still runs. Look at it, then decide again.", 409);
    if (temporary && (currentModel(town) !== from || (old?.provider && old.provider !== from)))
      refuse(`The ${role} changed models. Look again.`, 409);
    const person = governorChoice(town, temporary ? town.governor.name : name ?? null, temporary ? town.governor.face : face ?? town.governor.face);
    const choice = by ? `${by.name} requested this listed backup locally.` : town.governor.limit?.on
      ? "The previous model hit its usage limit. The player chose this backup." : "The player chose this listed backup.";
    changes.request(town, person, policy.model, planOf(town.governor) ? town.governor.report : null, {
      temporary, backupModels: policy.backupModels, report: g.report, heartbeats: heartbeatsOf(agentId),
      ...(open.length && { despite: [agentId, ...open.map((a) => a.id)] }), // the governor may just wait for those. A change without a report is no yes to anything that runs
      ...((without || withoutReport) && { without: true }),
      reason: temporary && selected !== town.model ? choice : null,
    });
    const went = [silence ? `It goes without a report. ${silence}` : withoutReport && `It goes without a report if ${g.name} writes none.`, running && `It does not wait for ${running}.`].filter(Boolean);
    return by && went.length ? { despite: went.join(" ") } : undefined;
  }

  async function act(name, body, by) {
    if (!Object.hasOwn(actions, name)) refuse("Unknown action", 404);
    return finished(() => perform(name, body, by));
  }
  /** Begins something that the app finishes before it stops. */
  async function finished(begin) {
    if (leaving) refuse(RESTARTS, 503);
    const mine = begin();
    acting.add(mine);
    try {
      return await mine;
    } finally {
      acting.delete(mine);
    }
  }
  async function perform(name, body, by) {
    advance();
    let result;
    try {
      result = { ok: true, ...(await actions[name](body, by)) };
      return result;
    } finally {
      advance();
      // Renames already committed the name before touching their derived files.
      if (by && result && !name.endsWith("/rename")) save({ sure: true, again: true });
      else trySave();
      tellFeed();
    }
  }

  /** What an agent has to know of the chancellor's office to name it in a command. */
  const officeState = ({ governor: g, model, backupModels, handover, handoverError, modelMove, failure }) => ({
    name: g.name, agent: { id: g.id, name: g.name, status: g.status }, face: g.face, model: g.model ?? model, primaryModel: model, backupModels: backupModels ?? [],
    changingTo: handover?.model ?? modelMove?.to ?? null, error: failure?.detail ?? handoverError ?? g.modelMoveError ?? null,
  });
  const hands = openHands({
    home, now, log, act,
    state: () => ({
      ...(s.chancellor && { chancellor: officeState(s.chancellor) }),
      towns: s.towns.map(({ id, name, governor: g, model, backupModels, handover, handoverError, modelMove }) => ({
        id, name, governor: { id: g.id, name: g.name, face: g.face, model: g.model ?? model, status: g.status },
        model, backupModels: backupModels ?? [], changingTo: handover?.model ?? modelMove?.to ?? null,
        error: handoverError ?? g.modelMoveError ?? null,
      })),
      advisors: advisors.active().map(({ id, model, specialty, failure, agent: a }) => ({
        id, name: a.name, specialty, model, agent: { id: a.id, name: a.name, status: a.status }, error: failure?.detail ?? null,
      })),
      cities: cities.entries(),
      research: research.entries(),
      models: MODELS,
    }),
  });

  approvals = openApprovals({
    home, now, log, runs: continues, owner: protectedOwner,
    who: agentAs,
    stands(id) {
      const town = id && townOf(id);
      return town ? { id: town.governor.status === "gone" ? null : town.governor.id, name: town.governor.name } : null;
    },
    tell: (agentId, messageId, text) => messages.accept("send", { messageId, answers: null, agentId, note: { text } }),
    ...requests,
  });

  const heldBack = held && openHeldBack({
    check: openCheck(held), fresh: held.fresh, messages, log,
    governor() {
      const { governor: g, id } = townOf(held.town) ?? {};
      return g?.id && g.status !== "gone" ? { id: g.id, name: g.name, town: id } : null;
    },
    written: (words) => written(words, MAX_LENGTH.question * 2, "Write something first"), sendable: (body, id) => plans.send(body, id, null),
  });

  const pins = openPins({
    s, save,
    stands: (id) => typeof id === "string" && (s.towns.some((t) => t.id === id) || Boolean(advisors.find(id)) || s.units.some((u) => u.id === id && u.agent?.id)
      || (Object.hasOwn(s.agents, id) && s.towns.some((t) => workers(t).includes(s.agents[id])))),
  });

  const attention = openCalls({
    s,
    now,
    limits,
    safety,
    messages,
    replies,
    advisors,
    settlements,
    everyone,
    workers,
    townOf,
    model,
    offeredModel,
    withoutRoom,
    keptWaiting,
    addressee,
    due,
    wishOf,
    isPaused,
    isShownOnCard,
    foundingIssue,
    isOut,
    chancellor,
    directions,
  });
  const view = openView({
    s,
    now,
    world,
    regions,
    models: MODELS,
    launches,
    abandoning,
    heartbeatsOf,
    everyone,
    workers,
    model,
    offeredModel,
    addressee,
    planOf,
    standing,
    stirredAt,
    unread,
    isUnread,
    isShownOnCard,
    cardOf,
    byMachine,
    isOutside,
    draftOf,
    speaker,
    listenerTo,
    handoverBlock,
    officeBlock,
    handoverAsks,
    chancellor,
    directions,
    isLost,
    foundingIssue,
    reports,
    research,
    pins,
    desk,
    advisors,
    checks,
    messages,
    replies,
    mirror,
    hands,
    approvals,
    uploads,
    cities,
    votes,
    attention,
  });

  desk.restoreCommentReceipts(messages.restoreCommentReceipts);
  repairSites();
  scanPrepared(true);
  for (const receipt of s.prepared) {
    const standing = s.towns.find((t) => t.id === receipt.townId);
    if (standing) receipt.stood ??= standing.founded;
  }
  for (const town of offices()) if (town.backupModels !== undefined) town.backupModels = backupsOf(town).filter(knownModel);
  for (const town of settlements()) appoint(town.governor, otherPeople(town), town.id); // from before governors had names
  advisors.start();
  checks.start();
  for (const town of offices()) pictures.folder(town.id);
  research.start();
  pictures.sweep(shownPictures());
  const cleaning = setInterval(() => pictures.sweep(shownPictures()), 86_400_000).unref();
  // A version that knows no decisions may have changed a governor meanwhile, and left them with the old one.
  for (const { governor, formerGovernors = [] } of offices()) for (const old of formerGovernors) for (const cards of [desk, reports]) cards.succeed(old.id, governor.id, old.name);
  replies.reconcile();
  for (const m of messages.view()) if (m.body?.research) lookInto(m); // the app may have stopped in between
  advisors.saveDirectory();
  saveDirectory();
  save();
  messages.start();
  changes.kick();
  mirror?.start();
  approvals.start();
  telegram?.start();
  let hushed;
  const watch = setInterval(refresh, WATCH_MS).unref();
  const lookout = setInterval(() => { if (advisors.busy() || checks.busy() || telegram?.pending(s.chancellor?.governor.id)) refresh(); }, BUSY_LOOK_MS).unref();

  /**
   * A conversation as a page shows it: { messages, older }, the end of it, and whether there is more. With `before`, what was
   * said before that place, see paseo-history.mjs. Nothing about what the player has read depends on that.
   */
  async function conversation(id, before) {
    /** Marks a direction of the chancellor that the map really delivered to this agent. The page shows his words and the number. */
    const directed = (m) => {
      const found = m.role === "user" && m.from && directions.broughtBy(m, id, chancellor.isHis);
      return found && { text: readDirection(m.text).text, direction: { n: found.d.n, by: found.d.by } };
    };
    const former = formerTown(id)?.formerGovernors.find((g) => g.id === id);
    const { agent, lead } = former ? { agent: former, lead: null } : findAgent(id);
    const a = advisors.of(lead);
    const parted = (m) => leaveOut(a ? readBlocks(m.text, ["tool"]).rest : m.text, { growing: m.growing && ["starting", "working"].includes(agent.status), closes: (words) => desk.closes(agent.id, words) });
    const { messages: shown, said, ...more } = before ? await older(agent.id, before, uploads.holds, { leaveOut: parted }) : await paseo.activity(agent.id, uploads.holds, parted);
    if (more.older) prepare(); // the player may scroll up
    if (agent === lead && !before) {
      hear(lead, said);
      if (watched(lead)) date(lead, said); // otherwise the next look at Paseo knows more
    }
    return { ...more, messages: shown.map(({ from, byMap, cards, ...m }) => {
      const words = a && m.mark && isNote(m.mark)
        ? m.text.startsWith("[Map] Added a tool: ") ? m.text.split("\n", 1)[0] : advisors.shownNote(a, m.text) : m.text;
      return {
        ...m, ...(cards && { cards: cards.map((c) => ({ ...c, id: cardOf(agent.id, m.key, c) })) }), text: handoverText(m.mark ? withoutAsking(words) : words, m.role), ...(from && { from: senderOf(from, agent.id), ...directed({ ...m, from }) }),
        ...(byMap && { text: handoverText(words.replace("[Map] ", ""), m.role), from: { town: null, name: "The map" } }),
        ...(m.telegram && { text: telegramWords(m.mark, m.text) ?? m.text }), ...(agent === lead && lead.times?.[m.key] && { at: lead.times[m.key] }),
      };
    }) };
  }

  /** wait: whether to give Paseo a moment to say what is new. It is asked in any case. */
  async function stateNow({ wait = true } = {}) {
    advance();
    changes.kick();
    const looked = refresh();
    cities.look();
    if (wait) {
      let timer;
      await Promise.race([looked, new Promise((resolve) => { timer = setTimeout(resolve, PATIENCE_MS); })]);
      clearTimeout(timer);
    } else looked.catch((error) => log("poll", error.message));
    await Promise.all([...standingOffices().map(readLaws), ...s.finds.map(rereadNotes)]);
    for (const a of advisors.active()) advisors.study(a);
    advance();
    trySave();
    return view({ online, unsaved: unsaved || messages.full() });
  }

  return {
    terminalTown(id) {
      const t = townOf(id);
      return t && { cwd: t.dir, workspaceId: t.workspaceId };
    },
    state: stateNow,
    /** A page has come into sight on one of the player's devices. his: they have signed in there. Returns what to call when it is gone. */
    opened(his = false) {
      openedAt = now();
      if (his) lines++;
      return () => { if (his) lines--; his = false; };
    },
    /** A page where the player has signed in got this state. */
    shown({ decisions, approvals }) { onPages = new Set([...decisions.filter((d) => d.state === "open"), ...approvals].map((it) => it.id)); },
    act: (name, body) => act(name, body),
    actionNames: () => Object.keys(actions),
    /** The private local socket. What an agent requests of the player is not an action on the map: see approvals.mjs. */
    async hands(request) {
      const { action, body } = request ?? {};
      if (isRequest(action)) return finished(() => approvals.ask(request));
      if (isResearch(action)) return finished(() => research.take(request));
      if (action === "direct") return finished(() => directions.give(request));
      if (action === "tell") return finished(() => telegram ? tellPlayer(request, { office: chancellor.office, prove, relay: telegram }) : refuse("Telegram is not connected, so nothing was sent", 409));
      if (action === "direction") return { state: directions.show(body?.number) };
      // The same that the page gets, in words. It looks at Paseo first, and wakes nobody.
      if (action === "state" && body?.about !== undefined) return { text: realmText(await stateNow(), { about: body.about, directions: directions.all(), calls: telegram?.calls() }) };
      return hands.dispatch(request);
    },
    approvals,
    telegram: telegram && {
      view: telegram.view,
      configure(action, body) {
        if (leaving || existsSync(home + ".updating")) refuse("Wait until the map finishes updating", 503);
        if (action === "request") {
          const role = telegramOffice();
          if (!role) refuse("Wait until the chancellor is in office", 409);
          return approvals.telegramRequest(role.id);
        }
        // OpenKey may sign the owner out while the bot is being checked; configure rechecks before writing.
        return telegram.configure(action, body);
      },
    },
    /** What the player's own page wants of a request. Getting a link or a key changes nothing and can take long, so a restart does not wait for it. */
    async answer(name, ...about) {
      if (!["open", "key", "permit"].includes(name)) return finished(async () => approvals[name](...about));
      if (leaving) refuse(RESTARTS, 503);
      return Promise.race([approvals[name](...about), cut.promise]);
    },
    /** For the signed-in player's page alone. It is no action, so neither /api nor the local socket has it otherwise. */
    heldBack: heldBack && { ...heldBack, decide: (...all) => finished(() => heldBack.decide(...all)) },
    /** What is said with a city state, for the same page and on the same terms. */
    cities: { read: cities.read, seen: cities.seen },
    conversation,
    activity: async (id) => (await conversation(id)).messages,
    /** The notes about a find, including a prepared town's original file. */
    async notes(id) {
      const known = s.finds.some((f) => f.id === id) || settlements().some((t) => t.notes && t.notes === id);
      if (known && s.prepared.some((r) => r.id === id)) {
        const text = await readFile(notesFile(id), "utf8").catch((error) => {
          if (error.code !== "ENOENT") log("prepared", error.message);
          return null;
        });
        if (text !== null) return { text };
        refuse("That prepared file is gone", 404);
      }
      const notes = known && (await readNotes(id));
      return notes ? { text: notes.body } : refuse("Those notes are gone", 404);
    },
    /** All of a research report: { text, pictures }. */
    research: research.read,
    /** What is too long for the state: { job, reports, letters, history }. */
    advisor: advisors.details,
    advisorTool: advisors.tool,
    /** The same of the chancellor: { profile, memories }. */
    chancellor: chancellor.details,
    /** What the chancellor directed, newest first, and what came of it. */
    directions: directions.list,
    /** What a check of rules found. */
    check: checks.details,
    /** Resolves when nothing started here is still running. */
    async settled() {
      await mirror?.settled();
      await cities.settled();
      await messages.settled();
      await Promise.all([...launches.values(), polling, changes.kick()]);
      await Promise.all(clearing);
      await tending;
      await readingSchedules;
      await messages.settled(); // a model switch may just have released a town's mail
      await goals;
      await hushed;
    },
    uploads, pictures, mirror,
    /** Ends well: begins nothing new, lets what is under way come to its end, and keeps what came of it. */
    async quit() {
      leaving = true;
      cut.reject(new Refusal(503, RESTARTS));
      stopping.abort();
      for (const timer of [lookout, cleaning, watch]) clearInterval(timer);
      messages.leave();
      changes.leave();
      cities.close(); // a look changes nothing, so nobody waits for it
      telegram?.close();
      do await Promise.allSettled([...acting, this.settled()]); while (acting.size || launches.size);
      trySave();
      this.close();
      await hushed;
    },
    /** Stops at once, as a crash does: what is under way now is not written down. */
    close() {
      clearInterval(lookout);
      clearInterval(cleaning);
      advisors.close();
      cities.close();
      hushed = approvals.close();
      telegram?.close();
      mirror?.close();
      ending = true;
      changes.close();
      clearInterval(watch);
      messages.close();
      uploads.close();
    },
  };
}
