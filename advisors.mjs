// The player's advisors: who they are, what they have learned, and the visits and letters they ask for. They only read and
// write text. Everything else the app does for them, so that what they may do does not depend on what they are told.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, watch } from "node:fs";
import { join } from "node:path";
import { wideReadingRule } from "./advisor-reading-policy.mjs";
import {
  LEAK, MAX_BRIEF, MAX_JOB, MAX_VISITS, NOT_CLAUDE, REPORT_END, accessWarning, acts, advisorText, advisorsText, answerRequests, changes, deedText, errandText, failedText, forbidden,
  evidenceFiles, jobText, lessonsText, letterText, modeFor, outsideAccess, providerOf, readBlocks, readFields, readJob, readLessons, readSkill, readingOnly, reportText, restricted, runsOn, unchecked, visitText,
  openedCredentials, readingObservation, wildDeeds, withoutReadingWarnings,
} from "./advising.mjs";
import { MAX_TOOL_TEXT, OUTSIDE_TOOL, TOOL_END, TOOL_MISSING, collectorRead, collectorText, namesToolSource, toolName, toolPath, toolShelf, toolSource, visitToolPins } from "./advisor-tools.mjs";
import { DEED_LOOKBACK } from "./bridge.mjs";
import { SKILL_DIR } from "./cards.mjs";
import { FORM_AGE } from "./charter.mjs";
import { isCheckNote } from "./checking.mjs";
import { sameness } from "./decisions.mjs";
import { viewAway } from "./failover.mjs";
import { limitOf } from "./limits.mjs";
import { looksLikeKey } from "./public/hud/code-block.js";
import { isSafetyStop } from "./public/hud/said.js";
import { switchesInPlace, usualBackups } from "./public/model-routes.js";
import { copySkills, readProfile } from "./profile.mjs";
import { refuse } from "./refusal.mjs";
import { digest, opening, shorten, squeeze } from "./text.mjs";
import { FACES, NAME, faceOfAdvisor, sameName } from "./public/people.js";

const RECENT = 60; // items in which a request that waits is to be found
const MAX_KEPT = 100; // visits
const MAX_LETTERS = 40;
const MAX_WORDS = 60; // messages of the player that are remembered, to know their words again
const MAX_STRAYS = 20;
const MAX_TRIES = 5;
const LINGER_MS = 60_000;
const MAX_REPORT = 12_000;
const MAX_UNCHECKED = 600; // of what a report left out, for the state. The report has all of it
const SHOWN_VISITS = 30;
const SETTLE_MS = 100; // a file is written in more than one step
const START_MS = 180_000; // Paseo makes an agent within this time, or never
const LONG_VISIT_MS = 60 * 60_000; // also how long one may stay when its report cannot be handed over
const COLLECT_MS = 5 * 60_000;
const COLLECT_READS = 6;
const MAX_TOOL_JOBS = 8;
const collecting = (tool) => tool.state !== "failed";
const DAY = 86_400_000;
const CHANGE = "change";
const NO = "The app refuses this for advisors and their visits. Go on without it, and name it under Not checked.";
const ASK_HERE = `The player does not see this. Ask in your message instead, in the section "Your decisions", as you were told.`;
const ASK_NOBODY = "Nobody sees this. Visits ask nobody. Put the question into your report.";
const BIRTH = /^You are .{1,40}, an advisor in Agent Civ/; // the first prompt is nothing the player wrote
const NOTE = "advisornote"; // what the IDs of messages begin with that the app writes, and not the player
/** Such an ID, always the same for the same parts. */
export const noteId = (...parts) => NOTE + digest(...parts);
export const isNote = (id) => [NOTE, "approvalnote", "limitnote"].some((kind) => id.startsWith(kind)) || isCheckNote(id); // the others: approvals.mjs and tellOfFull in game.mjs
const BLOCKS_STAND = " The blocks for the app that stand complete in your messages were carried out, so don't write them again. Write only those anew that were cut short.";
const STILL_A_VISIT = " Your last message has to be the whole report, with the last line you were told.";
const LIMITED_READING = "Use native reads and searches only in your allowed folders and evidence files. Do not use the network.";
const wideSince = (a) => a.wideReading?.on === true ? a.wideReading.since : null;
const afterCutoff = (deeds, cut) => cut ? deeds.filter((d) => !Object.hasOwn(cut.keys, d.key) && !(cut.through !== null && d.seq <= cut.through)) : deeds;
/** What an advisor says to the player: a message without the blocks for the app. */
export const forPlayer = (m) => (m.role === "assistant" ? { ...m, text: readBlocks(m.text).rest } : m);
/**
 * A message from the conversation with an advisor, for finding what it may want from the player. What the app tells it, like
 * the report of a visit, is not the player's word. Its blocks are not for the player, and a job it proposes is asked already.
 */
export function forWish(m) {
  if (m.role === "user") return m.mark && isNote(m.mark) ? { ...m, from: m.mark } : m;
  const { blocks, rest } = readBlocks(m.text);
  return { ...m, text: rest, asked: blocks.some((b) => b.kind === "job") };
}

const last = (list, max) => list.splice(0, Math.max(0, list.length - max));
const waits = (v) => v.state === "waiting", over = (v) => ["reported", "failed"].includes(v.state);
/** Whether a visit takes one of the places. */
const out = (v) => !waits(v) && !over(v);
/** Whether an agent stands at a usage limit or a safety stop and nobody has told it to go on, see limits.mjs and safety.mjs. */
const rests = (agent) => [agent?.limit, agent?.safety].some((stop) => stop?.on && !stop.sentAt);

/**
 * Keeps advisors in `all`, a list that belongs to the saved world: { id, specialty, summary, when, job, model, workspaceId,
 * founded, agent, past, lessons, removed, visits, letters, mail, words, strays, seen, wideReading?, ... }. `agent` is a lead like a
 * governor, so that game.mjs talks to it with the same code. docs/CONTRACT.md has the files next to it and what counts when
 * they differ.
 * @param {object} options what it shares with game.mjs. store, desk, paseo: the saved files, the decisions and the bridge.
 *   launches: agents that are starting right now, by the ID of whom they are for. reads: how far conversations were read.
 *   towns, others, status, text, command: how the game finds towns and people, reads a row, checks words, and runs a command
 *   for the player. pool: does something for several at once, but not for all. accept, fate, again: the messages.
 *   checks: what is known of an advisor's rules, see checks.mjs. chancellor: the name of the player's chancellor, or null.
 *   directed: the words of a verified direction of the chancellor; directText: the player's original words before app passages.
 */
export function openAdvisors({
  all, home, store, desk, paseo, now, log, pool, launches, reads, holds, models, save, trySave, renameLead, expire, command, towns, others, text, status, accept, fate, again, arrivedAt, tileAt, moved, checks,
  chancellor = () => null, directed = () => undefined, directText = () => undefined,
}) {
  const watchers = new Map();
  let closed = false;
  const nameOf = (a) => `advisors/${a.id}/`, dirOf = (a) => join(home, "advisors", a.id);
  const shelfOf = (a) => toolShelf(dirOf(a), home, log);
  const toolJobs = (a) => a.toolJobs ?? [];
  const jobsFor = (a) => toolJobs(a).filter(collecting);
  const shelfView = (a) => [...shelfOf(a).list(), ...toolJobs(a).map(({ id, name, source, why, at, state, trouble }) =>
    ({ id, name, source, why, at, state: state === "failed" ? state : "collecting", trouble }))];
  const active = () => all.filter((a) => !a.retiredAt);
  const find = (id) => all.find((a) => a.id === id && !a.retiredAt);
  const of = (lead) => all.find((a) => a.agent === lead && !a.retiredAt);
  const inForce = (a) => a.lessons.filter((l) => !a.removed.some((r) => r.id === l.id));
  const here = (a) => Boolean(a.agent.id) && a.agent.status !== "gone" && !a.retiring && !a.retiredAt;
  const modelName = (id) => models.find((m) => m.id === id)?.name ?? String(id).split("/").at(-1);
  const noClaude = (a) => restricted(a) || restricted(readJob(a.job));
  const blocked = (a, model) => forbidden({ neverOnClaude: noClaude(a) }, model);
  /** Where an advisor and its visits go on when the accounts of its model are used up: only within OMP, and never against the player's rule. */
  const backupsFor = (a) => (typeof a.model === "string" ? usualBackups(a.model).filter((id) => switchesInPlace(a.model, id) && models.some((m) => m.id === id) && !blocked(a, id)) : []);
  /** Which of its models that is, as Paseo says it, or undefined. */
  const given = (a, model) => [a.model, ...backupsFor(a)].find((id) => typeof id === "string" && runsOn(id, model));
  const townOf = (id) => towns().find((t) => t.id === id);
  const townCalled = (name) => towns().find((t) => sameness(t.name) === sameness(name ?? "") || t.id === name?.trim());

  // ---- Files

  const townList = () => (existsSync(join(home, "towns.md")) ? readFileSync(join(home, "towns.md"), "utf8") : "");
  function slurp(a, file) {
    try {
      return readFileSync(join(dirOf(a), file), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      throw error;
    }
  }
  const put = (a, file, text) => { if (slurp(a, file) !== text) store.write(nameOf(a) + file, text, { again: true }); };

  /** Brings an advisor's folder and what the app knows in line. Asked whenever a file changes, and at every look. */
  function study(a) {
    try {
      for (const d of desk.jobs()) if (d.by.advisorId === a.id && d.state === "open") d.agentId = a.agent.id; // it may have a new agent
      for (const folder of ["history", "visits"]) mkdirSync(join(dirOf(a), folder), { recursive: true, mode: 0o700 });
      const job = slurp(a, "job.md")?.trim();
      if (job && readJob(job).neverOnClaude) a.neverOnClaude = true;
      if (job && job !== a.job.trim() && job !== a.wrote?.trim()) propose(a, job, "Its file job.md was changed outside the map. The job stays as it was until you agree.");
      put(a, "job.md", a.job);
      a.wrote = a.job;
      takeLessons(a);
      put(a, "towns.md", townList());
    } catch (error) {
      log("advisor", error.message);
    }
  }

  /** The job is what the player agreed to. Anything else is a question for them. Returns why they are not asked, or undefined. */
  function propose(a, text, who) {
    const next = proposedJob(a, text), job = jobText(next);
    if (!next.instructions) return "it says nothing about what to check";
    if (job.length > MAX_JOB) return `it has more than ${MAX_JOB} characters`;
    if (job === a.job) return "it changes nothing";
    if (forbidden(next, a.model)) return "the player decided that security never runs on Claude, and you do";
    const fence = "`".repeat(Math.max(3, ...[...(a.job + job).matchAll(/`+/g)].map(([run]) => run.length + 1))), id = digest("job", a.id, a.job, job);
    const open = desk.offer({
      id, key: "job:" + a.id, agentId: a.agent.id, by: { from: a.agent.name, townId: null, unitId: null, advisorId: a.id }, question: `Change the job of ${a.agent.name}?`, job,
      context: `${who} Use the “Change the job” button to accept; replying in words does not change it.\n\n${fence}diff\n${changes(a.job, job)}\n${fence}\n\nThe whole new text:\n\n${fence}\n${job}${fence}`,
      options: [{ id: CHANGE, label: "Change the job" }, { id: "keep", label: "Keep the job as it is" }],
    });
    if (!open) return "the player has decided against exactly this before";
  }

  /** Does what the player decided about jobs. Safe to repeat, so nothing gets lost when the app stops in between. */
  function decided() {
    for (const d of desk.jobs()) {
      if (d.state === "answered" && d.answer.via !== "map") continue; // nobody can agree to a job anywhere else
      const a = find(d.by.advisorId), choice = d.state === "answered" ? d.answer.option : null;
      if (!a || (d.done ?? null) === choice) continue;
      if (choice === CHANGE) {
        d.before = a.job;
        setJob(a, d.job);
        settledBefore(a, d);
      } else if (d.done === CHANGE && a.job === d.job) setJob(a, d.before); // the player has changed their mind
      d.done = choice;
      trySave();
      study(a);
    }
  }
  /** The job has changed. What the player answered to other proposals was about another one, so it cannot be turned around any more. */
  const settledBefore = (a, now) => desk.fix((d) => d.job && d !== now && d.by.advisorId === a.id, "The job was changed after this. Change it on the advisor's page");
  function proposedJob(a, text) {
    const next = { specialty: a.specialty, summary: a.summary, kinds: a.kinds, when: a.when, ...readJob(text) };
    return { ...next, neverOnClaude: noClaude(a) || restricted(next) };
  }
  function setJob(a, job) {
    const { specialty, summary = null, kinds = [], when = null, neverOnClaude = false } = readJob(job);
    const marked = a.neverOnClaude || restricted({ specialty, neverOnClaude });
    if (forbidden({ neverOnClaude: marked }, a.model)) refuse(NOT_CLAUDE);
    Object.assign(a, { job, specialty, summary, kinds, when, neverOnClaude: marked });
  }

  /** Takes over the lessons in the file. Until they can be used, the ones before stay in force. */
  function lessonProblem(lessons) {
    const privateText = /`|https?:\/\/|(?:^|\s)(?:\.{0,2}\/\S+|\S+\.\w{1,8}:\d+)|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|\b[\da-f]{20,}\b/i;
    const names = towns().flatMap((t) => [t.name, t.governor.name]).filter((name) => name?.length >= 4).map(sameness);
    return lessons?.some((l) => {
      const details = `${l.text} ${l.case ?? ""}`, words = ` ${sameness(details)} `;
      return privateText.test(details) || names.some((name) => ["town", "project", "governor"].some((role) => words.includes(` ${role} ${name} `)));
    }) ? "a lesson names a project, person, path, or other private detail" : null;
  }

  function takeLessons(a) {
    const text = slurp(a, "lessons.md");
    if (text === undefined) return put(a, "lessons.md", lessonsText(a.agent.name, inForce(a)));
    const seen = digest(text);
    if (seen === a.source) return;
    const { lessons, why: unreadable } = readLessons(text, a.removed), privateDetail = lessonProblem(lessons), why = unreadable ?? privateDetail;
    if (why !== LEAK && !privateDetail) store.write(`${nameOf(a)}history/${String((a.versions ?? 0) + 1).padStart(4, "0")}-${now()}${why ? "-refused" : ""}.md`, text);
    Object.assign(a, { source: seen, versions: (a.versions ?? 0) + 1, trouble: why ? { why, at: now() } : null, ...(!why && { lessons }) });
  }

  const toolSkill = (name, folder) => ({ name, path: join(folder, "SKILL.md"), fileOnly: true, warning: OUTSIDE_TOOL });
  /** Profile files keep their existing paths and may use their own supporting files. None of the live tool aliases grant access. */
  function profileSkills(a, shelf) {
    const folder = join(dirOf(a), "skills"), profile = { folders: [], files: [], skills: [] };
    if (!existsSync(folder)) return profile;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory() && !shelf.managed(entry.name)) profile.folders.push(entry.name);
      else if (entry.isFile()) profile.files.push(entry.name);
      else continue;
      const relative = entry.isDirectory() ? `${entry.name}/SKILL.md` : entry.name.endsWith(".md") ? entry.name : null;
      if (!relative) continue;
      const path = join(folder, relative);
      if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
      const { about, fileOnly } = readSkill(slurp(a, "skills/" + relative) ?? "");
      profile.skills.push({ name: entry.name + (about ? ` (${shorten(about, 200)})` : ""), path, fileOnly });
    }
    return profile;
  }
  function skillsOf(a) {
    const shelf = shelfOf(a);
    try {
      return [...profileSkills(a, shelf).skills, ...shelf.list().filter((t) => t.state === "ready")
        .map((t) => toolSkill(t.name, join(dirOf(a), "skills", t.name)))];
    } catch (error) {
      log("skills", error.message);
      return [];
    }
  }
  function visitSkills(a) {
    const shelf = shelfOf(a), { folders, files, skills } = profileSkills(a, shelf), toolVersions = [];
    for (const t of shelf.list()) if (t.state === "ready") {
      skills.push(toolSkill(t.name, shelf.pin(t)));
      toolVersions.push(t.id);
    }
    return { skills, toolVersions, profileReading: { folders, files } };
  }
  function keepTools(a) {
    try {
      const mail = a.mail.flatMap(({ key }) => key.startsWith("tool-added:") ? [key.slice("tool-added:".length)] : []);
      shelfOf(a).prune(visitToolPins(a.visits), mail);
    } catch (error) {
      log("tools", error.message);
    }
  }

  /** Looks as soon as a file changes by hand, also when nobody has the map open. */
  function watchOver(a) {
    study(a);
    let timer = null;
    try {
      watchers.get(a.id)?.close();
      watchers.set(a.id, watch(dirOf(a), { persistent: false }, () => {
        timer ??= setTimeout(() => {
          timer = null;
          if (closed || !all.includes(a)) return;
          study(a);
          trySave();
        }, SETTLE_MS).unref();
      }).on("error", (error) => log("advisor", error.message)));
    } catch (error) {
      log("advisor", error.message); // the look at every state still sees it
    }
  }

  // ---- Who is who

  /** The town whose governor this is, or was: a request can be on its way while a town changes governor. */
  const governed = (id) => typeof id === "string" && id.length >= 8 && towns().find((t) => [t.governor, ...(t.formerGovernors ?? [])].some((g) => g.id?.startsWith(id)));
  /** Visits under way, as agents for limits.mjs, which keeps `limit` on each `runner`. */
  const visitors = () => active().filter((a) => !a.retiring).flatMap((a) => a.visits.filter((v) => v.state === "looking").map((v) => (v.runner ??= { id: v.agentId, provider: modelName(given(a, v.model) ?? a.model) })));
  /**
   * An advisor, or a visit of its, in the shape of a town, so that game.mjs moves it to its backup and back like a governor. What
   * that keeps, like `modelMove`, `away` and `switches`, lands on the advisor or the visit itself.
   */
  function seat(a, it = a) {
    const backupModels = backupsFor(a), own = { governor: it === a ? a.agent : it.runner, model: a.model, backupModels };
    return backupModels.length ? new Proxy(it, { get: (target, name) => (Object.hasOwn(own, name) ? own[name] : target[name]) }) : null;
  }
  const seats = () => active().filter(here).flatMap((a) => [seat(a), ...a.visits.filter((v) => v.state === "looking" && (v.modelMove || v.runner?.limit?.on || v.runner?.safety?.on)).map((v) => seat(a, v))]).filter(Boolean);
  function visiting(id) {
    for (const a of active()) {
      const v = a.visits.find((v) => v.state === "looking" && v.agentId === id);
      if (v) return { a, v };
    }
  }
  /** The advisor whose agent started this one, or whose visit did. */
  const sender = (row) => all.find((a) => row.parentId && ([a.agent.id, ...a.past].includes(row.parentId) || a.visits.some((v) => v.agentId === row.parentId)))
    ?? all.find((a) => a.visits.some((v) => v.id === row.labels["civ.visit"]) ||
      row.labels["civ.collector"] === a.id);

  /** Whether something is new. A conversation is read many times. */
  function first(a, id) {
    if (a.seen.includes(id)) return false;
    a.seen.push(id);
    return true;
  }
  function stray(a, key, what) {
    if (!first(a, key)) return;
    const notice = { key, at: now(), what };
    a.strays.push(notice);
    last(a.strays, MAX_STRAYS);
    return notice;
  }

  // ---- Letters

  /** Puts something in the mail: to an advisor, or to a town's governor in the advisor's name. The key makes it one message. */
  function mail(a, key, text, { to = null, as = null, visit = null } = {}) {
    if (first(a, "mail:" + key)) a.mail.push({ key, to, as, text, visit, tries: 0, ...(a.holdLetters && (to || key.startsWith("report:")) && { held: true }) });
  }
  const targetOf = (a, m) => (m.to ? townOf(m.to)?.governor : a.agent);
  /**
   * Hands the mail to the messages, and forgets what has arrived. They keep it safe from then on. Nothing goes to an agent at its
   * usage limit: that would wake it too early, or although the player has paused it.
   */
  function post(a) {
    for (const m of [...a.mail]) {
      const done = () => { a.mail = a.mail.filter((other) => other !== m); };
      const target = targetOf(a, m);
      if (m.to && !target) done(); // an abandoned town
      if (!target?.id || target.status === "gone" || (!m.to && !a.verified)) continue;
      // A letter to a town keeps its ID when the town changes governor. The messages bring it to the new one, so it is not sent again.
      const id = (m.to && m.id) || NOTE + digest(m.key, target.id), state = fate(id);
      if (state === undefined && target.limit?.on) continue;
      try {
        if (state === undefined) {
          m.id = id;
          accept({ messageId: id, answers: null, agentId: target.id, note: { as: m.as, text: m.text, ...(m.held && { held: true }) } });
        }
        else if (state === "delivered") {
          const visit = m.visit && a.visits.find((v) => v.id === m.visit);
          if (visit) visit.toldAt = arrivedAt(id);
          done();
        } else if (state === "dropped") done(); // the player did not want it sent
        else if (state === "unsure") {
          stray(a, "mail:" + id, `It is not known whether a message ${m.to ? `to ${townOf(m.to)?.name ?? "its town"}` : "to this advisor"} arrived.`);
          done();
        } else if (state === "refused" && !m.held && ++m.tries < MAX_TRIES) again(id);
        else if (state === "refused") {
          done();
          stray(a, "mail:" + id, `A message ${m.to ? `from it to ${townOf(m.to).name}` : "to it"} could not be delivered.`);
        }
      } catch (error) {
        log("advisor mail", error.message);
      }
    }
  }

  // ---- What an advisor says

  // Paseo can give a message another key, and the reader can start afresh. So its words tell whether it is done already.
  const saidId = (m) => digest("said", m.text);
  const toolTurnId = (m) => m.mark ?? digest("tool-caller", m.text);
  /** Whether a conversation, as far as it was read, shows who asked for each thing that an advisor still wants done. */
  function inSight(lead, messages) {
    const a = of(lead), n = a ? messages.findIndex((m) => m.role === "assistant" && readBlocks(m.text).blocks.length && !a.seen.includes(saidId(m))) : -1;
    return !a || messages.slice(0, n < 0 ? messages.length : n).some((m) => m.role === "user" && !m.byMap);
  }
  /** What a block asks for, to know it again when an advisor writes it anew after its usage limit had cut it short. */
  function printOf({ kind, text }) {
    if (kind !== "visit") return digest(kind, text.replace(/\s+/g, " "));
    const { town, tile, work } = readFields(text, ["town", "tile", "work"]);
    return digest(kind, ...[town, tile, work].map((s) => sameness(s ?? "")));
  }
  /**
   * Reads what an advisor has said, and does what its blocks ask for. An agent's last words may still be growing while it is busy.
   * window: as `readBack` in bridge.mjs returns it.
   */
  function hear(lead, { messages, near = messages, deeds, limited }, busy, cutoff) {
    const a = of(lead);
    if (!a) return;
    for (const m of near) if (m.from) {
      const town = governed(m.from);
      if (town && first(a, digest(town.id, m.clock ?? "", m.text))) keepLetter(a, { town, out: false, text: m.text });
    }

    const whole = busy ? near.filter((m) => !m.growing) : near;
    // Of what is further back, only the words are here, and not who else wrote to it.
    const there = new Set(near.map((m) => m.text)), before = near === messages ? [] : messages.filter((m) => m.role === "assistant" && !there.has(m.text));
    let caller = limited || near !== messages ? undefined : null, resumed = false, toolCaller = null;
    const said = [...before, ...whole];
    for (const [n, m] of said.entries()) {
      if (m.role === "user") {
        // When the map lets it go on after its usage limit, it is still on what it was asked before.
        if (m.byMap && !isCheckNote(m.mark)) resumed = true;
        else [caller, resumed] = [m, false];
        if (!m.resumes) toolCaller = m;
        continue;
      }
      const { blocks } = readBlocks(m.text);
      if (!a.verified || !here(a) || !blocks.length) continue;
      const freshWords = first(a, saidId(m));
      const cut = limitOf(said[n + 1]?.text ?? "") || isSafetyStop(said[n + 1]?.text ?? "");
      const wrong = blocks.flatMap((block, n) => {
        if (["visit", "tool"].includes(block.kind) && a.holdLetters) return [];
        if (block.text === null && cut) return []; // it goes on by itself, and writes the block anew
        if (block.kind === "tool") {
          const turn = toolCaller && toolTurnId(toolCaller), sameTurn = turn && a.closedToolTurn !== turn && m.turn === toolCaller.turn;
          const direction = sameTurn && directed(toolCaller, lead.id);
          const mayTool = sameTurn && (direction || !toolCaller.from && !toolCaller.byMap &&
            !(toolCaller.mark && isNote(toolCaller.mark)) && !BIRTH.test(toolCaller.text));
          // A new player message can ask to renew even if the request block has exactly the same words.
          if (!mayTool && !freshWords) return [];
          const id = digest("tool", turn ?? "", block.text ?? m.text);
          if (!first(a, id)) return [];
          const why = !mayTool ? "a tool needs a message from the player or a direction from the chancellor in this turn, not a visit, an app note, or an earlier turn"
            : !block.text ? "it is empty or its end is missing" : act.tool(a, block.text, id, toolCaller, direction);
          if (why) mail(a, "tool-refused:" + id, `[Map] Your tool block was not used: ${why}.`);
          return [];
        }
        if (!freshWords) return [];
        const fresh = !block.text || first(a, digest("block", caller?.mark ?? "", caller?.text ?? "", printOf(block)));
        if (resumed && !fresh) return [];
        const mayVisit = caller && (directed(caller, lead.id) || !(caller.mark && isNote(caller.mark)) && (caller.from ? governed(caller.from) : !BIRTH.test(caller.text)));
        const why = block.text === null ? "its end is missing" : !block.text ? "it is empty"
          : block.kind === "visit" && caller === undefined ? "so much has happened since that the app cannot see who asked for it. Write it again if it is still wanted"
          : block.kind === "visit" && !mayVisit ? "a visit needs a request from the player or a governor, or a direction from the chancellor, not an earlier visit or an app notice"
          : act[block.kind](a, block.text, digest(m.text, n), caller);
        return why ? [`Your ${block.kind} block was not used: ${why}.`] : [];
      });
      if (wrong.length) mail(a, digest("wrong", m.text), "[Map] " + wrong.join("\n"));
    }
    if (a.verified && !busy) {
      delete a.holdLetters;
      const end = said.at(-1);
      if (toolCaller && end?.role === "assistant" && end.turn === toolCaller.turn && !limitOf(end.text) && !isSafetyStop(end.text))
        a.closedToolTurn = toolTurnId(toolCaller);
    }
    if (cutoff !== lead.readingCutoff) return; // the transcript read began under an earlier rule
    const scope = advisorScope(a), later = afterCutoff(deeds, cutoff);
    disclose(a, null, later, scope);
    for (const d of wildDeeds(later, scope)) stray(a, d.key, `It did something that the app would have refused: ${deedText(d)}.`);
  }
  function keepLetter(a, { town, ...letter }) {
    a.letters.push({ id: randomUUID(), townId: town.id, town: town.name, at: now(), quotes: [], ...letter, text: shorten(letter.text.trim(), 4000) });
    last(a.letters, MAX_LETTERS);
  }

  /** What the app does for an advisor. Each returns why not, or nothing. */
  const act = {
    visit(a, block, id, caller) {
      const { town: called, tile, work, text: brief } = readFields(block, ["town", "tile", "work"]), town = townCalled(called);
      if (!town) return `there is no town called "${shorten(called ?? "", 60)}"`;
      if (!town.workspaceId) return town.name + " has no workspace yet";
      if (!work || !brief) return "it has to say which work, and what to look at";
      if (brief.length > MAX_BRIEF) return `it has more than ${MAX_BRIEF} characters`;
      const [, q, r] = /^\s*(-?\d{1,3})\s*,\s*(-?\d{1,3})\s*$/.exec(tile ?? "") ?? [];
      const spot = q && tileAt(+q, +r);
      if (tile && !spot) return "that tile is not on the map";
      if (a.visits.some((v) => v.id === "visit-" + id)) return;
      if (a.visits.filter((v) => !over(v)).length >= MAX_KEPT) return "too many visits are already waiting";
      const requester = caller.from && governed(caller.from), uploads = join(home, "..", "uploads");
      const evidence = requester === town || !caller.from
        ? evidenceFiles(caller.text, (caller.files ?? []).map(({ id, name }) => join(uploads, id, name)), uploads) : [];
      a.visits.push({
        id: "visit-" + id, agentId: null, title: shorten(work.replace(/\s+/g, " "), 120), brief, townId: town.id, town: town.name, q: spot?.q ?? null, r: spot?.r ?? null,
        state: "waiting", why: null, askedAt: now(), startedAt: null, since: null, endedAt: null, status: null, updatedAt: null, summary: null, notChecked: null, model: null, mode: null,
        ran: [], refused: [], evidence, knew: 0, toldAt: null, read: null, tries: 0,
      });
      const old = a.visits.filter(over);
      a.visits = a.visits.filter((v) => !old.slice(0, Math.max(0, a.visits.length - MAX_KEPT)).includes(v));
    },
    letter(a, block, id) {
      const { to, visit, player, text } = readFields(block, ["to", "visit", "player"]), town = townCalled(to);
      if (!town) return `there is no town called "${shorten(to ?? "", 60)}"`;
      if (!text) return "it is empty";
      if (text.length > MAX_BRIEF) return `it has more than ${MAX_BRIEF} characters`;
      if (visit && !a.visits.some((v) => v.id === visit && v.townId === town.id && v.state === "reported")) return "that visit has not reported for this town";
      const original = player && a.words.find((m) => m.id === player)?.text;
      if (player && !original) return "that ID does not name one of the player's messages to you";
      mail(a, "letter:" + id, letterText({ name: a.agent.name, id: a.agent.id, text, player: original }), { to: town.id, as: a.agent.id, visit });
      keepLetter(a, { town, out: true, text, quotes: original ? [original] : [] });
    },
    lessons(a, block) {
      const text = `# Lessons of ${a.agent.name}\n\n${block.replace(/^#.*$/gm, "").trim()}\n`, { why, lessons } = readLessons(text, a.removed);
      const problem = why ?? lessonProblem(lessons);
      if (problem) return problem + ". The lessons from before stay in force";
      if (!lessons.length) return "there are no lessons to publish";
      if (lessons.some((l) => !l.date || !l.case)) return "every lesson needs its date and case";
      put(a, "lessons.md", lessonsText(a.agent.name, lessons));
      takeLessons(a);
    },
    tool(a, block, id, caller, direction) {
      const field = readFields(block, ["name", "from", "why", "remove"]);
      const { name, from, why, remove, text } = field, key = remove ?? name, shelf = shelfOf(a);
      if (text || !toolName(key) || (remove !== undefined ? Object.keys(field).length !== 2 : !from || !why || why.length > 240 || looksLikeKey(why)))
        return "use name, from and a short why, or just remove and a tool name";
      if (jobsFor(a).some((t) => t.name === key)) return "that tool is already being collected";
      try {
        if (remove) {
          shelf.remove(remove);
          mail(a, "tool-remove:" + id, `[Map] Removed a tool: ${remove}. No later visit gets it.`);
        } else {
          const via = toolSource(from);
          if (shelf.conflict(name)) return "that name belongs to a skill from the starting profile";
          const meta = { id, name, source: via === "file" ? toolPath(from, caller, home) : from, why, at: now() };
          if (via === "file") {
            shelf.install(meta);
            a.toolJobs = toolJobs(a).filter((t) => t.name !== name);
            added(a, meta);
            keepTools(a);
          } else {
            const words = direction || (caller.mark ? directText(caller.mark, a.agent.id) ?? a.words.find((m) => m.id === caller.mark)?.text : caller.text);
            if (shelf.current(name)?.source !== from && !(typeof words === "string" && namesToolSource(words, from)))
              return "use the whole HTTPS address named in the player’s message or the chancellor’s direction";
            if (jobsFor(a).length >= MAX_TOOL_JOBS) return "too many tools are waiting to be collected";
            a.toolJobs = [...toolJobs(a).filter((t) => t.name !== name), { ...meta, state: "waiting" }];
          }
        }
      } catch (error) {
        return error.status ? error.message : "the tool could not be read or saved";
      }
    },
    job: (a, block) => propose(a, block, `${a.agent.name} proposes this.`),
  };

  // ---- Agents, as they really are

  /** Where an advisor and its visits may read. */
  const advisorScope = (a) => ({ cwd: dirOf(a), folders: [dirOf(a), SKILL_DIR, join(home, "..", "uploads"), ...towns().map((t) => t.dir)], wideReading: wideSince(a), world: home });
  function visitScope(a, v, town) {
    const skills = join(dirOf(a), "skills"), profile = v.profileReading, shelf = shelfOf(a);
    return {
      cwd: town.dir, folders: [town.dir, ...(profile ? profile.folders.map((name) => join(skills, name)) : [skills]),
        ...(v.toolVersions ?? []).map(shelf.version).filter(Boolean)],
      evidence: profile?.files.length ? [...(v.evidence ?? []), ...profile.files.map((name) => join(skills, name))] : v.evidence,
      wideReading: v.wideReading, world: home,
    };
  }

  /** OMP must not move an advisor to another model by the list of this machine: it can lead to one that the player ruled out. */
  async function settings(a, model = a.model) {
    if (blocked(a, model)) throw Object.assign(new Error(NOT_CLAUDE), { sure: true });
    return readingOnly(paseo, model, () => paseo.fixedOmpModel(home, store));
  }

  /**
   * Looks after an agent at work: checks the mode and the model it really has, and answers what it asks. Nobody else does,
   * so it never waits for long. Returns what is wrong with it, or null, and what it was refused.
   */
  async function oversee(a, id, visit, town) {
    const { mode, model, requests } = await paseo.inspect(id), wrong = fault(a, mode, model);
    if (wrong) return { mode, model, wrong, refused: [] };
    const cutoff = a.agent.readingCutoff;
    const { deeds } = await paseo.transcriptWindow(id, holds, RECENT), scope = visit ? visitScope(a, visit, town) : advisorScope(a);
    const later = visit ? deeds : cutoff === a.agent.readingCutoff ? afterCutoff(deeds, cutoff) : [];
    disclose(a, visit, later, scope);
    const [wild] = wildDeeds(later, scope);
    const refused = await answerRequests(paseo, id, { requests, deeds, scope, sure: mode && model && !wild, no: { tool: NO, question: visit ? ASK_NOBODY : ASK_HERE } });
    return { mode, model, wrong: wild ? `it used a tool outside its permissions: ${deedText(wild)}` : wrong, refused };
  }
  /** Why an agent must not go on as it is, or null. */
  function fault(a, mode, model) {
    if (blocked(a, a.model) || (model && blocked(a, model))) return NOT_CLAUDE;
    if (model && !given(a, model)) return `it ran on ${model}, and not on ${a.model}`;
    return mode && mode !== (typeof a.model === "string" && modeFor(a.model)?.id) ? `it ran in the mode "${mode}", in which it could have changed things without asking` : null;
  }

  // ---- Tool collectors

  function added(a, { name, id }) {
    mail(a, "tool-added:" + id, `[Map] Added a tool: ${name}\nRead ${join(shelfOf(a).version(id), "SKILL.md")} as a file, and decide whether it teaches a lesson worth keeping. ${OUTSIDE_TOOL}`);
  }

  function collectionFailed(a, t, trouble) {
    Object.assign(t, { state: "failed", trouble });
    // Recent failures stay on the page, without collecting an unbounded history of errors.
    const old = toolJobs(a).filter((job) => job.state === "failed").slice(0, -MAX_TOOL_JOBS);
    a.toolJobs = toolJobs(a).filter((job) => !old.includes(job));
    mail(a, "tool-failed:" + t.id, `[Map] Could not add the tool ${t.name}: ${trouble}.`);
    save({ sure: true, again: true });
  }

  async function collect(a, t) {
    Object.assign(t, { state: "starting", startedAt: now(), model: given(a, a.agent.model) ?? a.model });
    try {
      save({ sure: true });
      const options = await settings(a, t.model);
      const { agentId } = await paseo.launch({
        workspaceId: a.workspaceId, title: `${a.agent.name}: collect ${t.name}`, ...options, as: a.agent.id,
        labels: { "civ.collect": t.id, "civ.collector": a.id }, prompt: collectorText(t),
      });
      Object.assign(t, { agentId, state: "looking" });
    } catch (error) {
      if (error.disk || paseo.unreachable(error)) t.state = "waiting";
      else if (error.sure) collectionFailed(a, t, "Paseo could not start a collector on the advisor's model");
      // An uncertain start is matched by its label, never attempted twice.
    } finally {
      launches.delete(t.id);
      expire();
      trySave();
    }
  }

  async function followCollection(a, t, rows, rowsAt) {
    if (t.state === "waiting" || launches.has(t.id)) return;
    try {
      const found = t.agentId ? rows.get(t.agentId) : [...rows.values()].find((row) =>
        row.labels["civ.collect"] === t.id && row.labels["civ.collector"] === a.id);
      if (!found && rowsAt <= t.startedAt) return;
      if (found && !t.agentId) Object.assign(t, { agentId: found.id, state: "looking" });
      const shelf = shelfOf(a);
      const reject = (why) => collectionFailed(a, t, why);
      const done = () => {
        added(a, t);
        a.toolJobs = toolJobs(a).filter((job) => job !== t);
      };
      if (shelf.current(t.name)?.id === t.id) return done(); // the app stopped after installing
      if (!found) {
        if (now() - t.startedAt > START_MS) reject("Paseo did not return the collector");
        return;
      }
      if (found.archived) return reject("the collector was archived before it answered");
      if (now() - t.startedAt > COLLECT_MS) return reject("the collector did not answer within five minutes");
      const { mode, model, requests } = await paseo.inspect(found.id);
      if ((model && (!runsOn(t.model, model) || blocked(a, model))) || (mode && mode !== modeFor(t.model)?.id))
        return reject("the collector did not run on the advisor's model and mode");
      const state = status(found), busy = ["starting", "working", "waiting"].includes(state);
      const window = await paseo.transcriptWindow(found.id, holds, 120), allowed = (deed) => collectorRead(deed, t.source);
      if (window.limited) return reject("the collector's activity could not all be checked");
      const did = window.deeds.filter((d) => d.status === "completed" && d.name);
      const reads = did.filter(allowed);
      if (did.some((d) => !allowed(d) && !/^(?:think|update_steps|todo|report_tool_issue)$/.test(d.name)) || reads.length > COLLECT_READS)
        return reject("the collector used a tool outside its reading limits");
      if (busy) {
        await answerRequests(paseo, found.id, {
          requests, deeds: window.deeds, allowed: (deed) => reads.length < COLLECT_READS && allowed(deed),
          sure: Boolean(model && mode), no: { tool: "Only native public HTTPS reads on the source's origin are allowed.", question: ASK_NOBODY },
        });
        return;
      }
      if (!mode || !model || state === "error") return reject("the collector stopped without a confirmed answer");
      const answer = window.messages.findLast((m) => m.role === "assistant")?.text.trim(), footer = "\n" + TOOL_END;
      if (!answer || answer === TOOL_MISSING || !reads.length) return reject("the collector could not read the source");
      if (!answer.endsWith(footer)) return reject("the collector did not return a complete answer");
      const body = answer.slice(0, -footer.length).trim();
      if (!body || body.length > MAX_TOOL_TEXT || /[\0\uFFFD]/.test(body)) return reject("the answer was empty, damaged or too long");
      if (looksLikeKey(body)) return reject("the answer looks as if it contains a key or password");
      const { id, name, source, why } = t;
      try {
        shelf.install({ id, name, source, why, at: now() }, body);
      } catch (error) {
        return reject(error.status ? error.message : "the tool could not be saved");
      }
      done();
      keepTools(a);
    } catch {
      log("collector", "could not check collection; will try again");
    }
  }

  // ---- Visits

  async function begin(a, v, { skills, toolVersions, profileReading }) {
    const town = townOf(v.townId), lessons = inForce(a);
    Object.assign(v, { state: "starting", why: null, rules: checks.doubt(a), startedAt: now(), knew: lessons.length, wideReading: wideSince(a), toolVersions, profileReading });
    try {
      save();
      const options = await settings(a, given(a, a.agent.model)); // on a backup, its visits begin there too
      if (!townOf(v.townId)?.workspaceId) return fail(a, v, "the town is gone");
      const { agentId } = await paseo.launch({
        workspaceId: town.workspaceId, title: `${a.agent.name}: ${v.title}`, ...options, as: a.agent.id,
        labels: { "civ.visit": v.id }, // no civ.town: it is not a worker, for a version from before advisors either
        prompt: visitText({
          name: a.agent.name, specialty: a.specialty, instructions: readJob(a.job).instructions, lessons, skills, evidence: v.evidence ?? [], town, tile: v.q === null ? null : `${v.q},${v.r}`, work: v.title, brief: v.brief, wideReading: v.wideReading,
        }),
      });
      if (v.state === "starting") Object.assign(v, { agentId, state: "looking", since: now(), status: "starting", model: options.provider });
    } catch (error) {
      log("visit", error.message);
      if (error.disk || paseo.unreachable(error)) Object.assign(v, { state: "waiting", startedAt: null });
      else if (error.sure) fail(a, v, "Paseo could not start it"); // otherwise it may still come, see `follow`
    } finally {
      launches.delete(v.id);
      expire();
      trySave();
    }
  }
  const visitWarning = (a, v) => accessWarning(v.model ?? a.model, v.wideReading);
  const visibleOutside = (a, v) => wideSince(a) && over(v) ? (v.outside ?? []).filter((note) => !readingObservation(note)) : v.outside ?? [];
  const accessNote = (a, v) => {
    const outside = v.outside ?? [];
    return [v.rules, outside.length ? "Observed outside access: " + outside.join("; ") + "." : null, visitWarning(a, v)]
      .filter(Boolean).map((text) => "\n\n" + text).join("");
  };
  /** Old app notes can still wait in the outbox or appear in an earlier conversation. */
  const shownNote = (a, text) => wideSince(a) && /^\[Map\] (?:The report of your visit|Your visit) "/.test(text)
    ? withoutReadingWarnings(text, true) : text;
  function shownStrays(a) {
    if (!wideSince(a)) return a.strays;
    return a.strays.flatMap((s) => {
      if (!s.key.startsWith("outside:")) return [s];
      const v = a.visits.find((v) => v.id === s.key.slice("outside:".length));
      if (v && over(v)) {
        const outside = visibleOutside(a, v);
        return outside.length ? [{ ...s, what: visitStray(v, outside) }] : [];
      }
      // Old advisor notices have no evidence for telling what kind of read it was.
      if (s.outside?.length && s.outside.every(readingObservation)) return [];
      return [s];
    });
  }
  /** Nothing was checked. Whoever waits for it hears that: the advisor, the governor that asked, and the player (see `calls`). */
  function fail(a, v, why) {
    Object.assign(v, { state: "failed", why, endedAt: now(), permissions: [] });
    mail(a, "failed:" + v.id, failedText({ v, model: modelName(given(a, v.model) ?? a.model) }) + accessNote(a, v));
    if (townOf(v.townId))
      mail(a, "failed:" + v.id + v.townId, letterText({ name: a.agent.name, id: a.agent.id, text: `The check you asked for has not happened: "${v.title}". ${why[0].toUpperCase() + why.slice(1)}. Nothing was checked, so don't count on it.` }), { to: v.townId, as: a.agent.id });
  }

  /** Follows a visit: `rows` is every agent Paseo has, as of `rowsAt`. certain: of whom it is known whether they stopped at a limit. */
  async function follow(a, v, rows, rowsAt, certain) {
    try {
      if (v.state === "starting" && !launches.has(v.id)) { // the last server never heard
        const row = [...rows.values()].find((row) => !row.archived && row.labels["civ.visit"] === v.id);
        if (row) Object.assign(v, { agentId: row.id, state: "looking", since: v.startedAt });
        else if (now() - v.startedAt > START_MS) fail(a, v, "Paseo never said whether it started");
      }
      if (v.state === "looking" && (rows.has(v.agentId) || v.since < rowsAt)) await track(a, v, rows.get(v.agentId), certain.has(v.agentId));
      const row = rows.get(v.agentId);
      if (over(v) && row && !row.archived && (!a.mail.some((m) => m.as === v.agentId) || now() - v.endedAt > LONG_VISIT_MS)) await paseo.archive(v.agentId);
    } catch (error) {
      log("visit", error.message); // the next look tries again
    }
  }
  /** Sends home whom the app did not send, and starts the visits that wait for a place. */
  async function dispatch(a, rows) {
    for (const row of rows.values()) if (!row.archived && sender(row) === a && !a.visits.some((v) => v.agentId === row.id || (v.id === row.labels["civ.visit"] && !over(v)))) {
      if (row.labels["civ.collector"] === a.id) {
        if (!jobsFor(a).some((t) => t.agentId ? t.agentId === row.id : t.id === row.labels["civ.collect"] && t.state === "starting")) {
          try {
            save({ sure: true, again: true }); // keep the actual outcome and mail even if the archive reply never comes back
            await paseo.archive(row.id);
          } catch (error) {
            log("collector", error.message);
          }
        }
        continue;
      }
      const late = a.visits.some((v) => v.id === row.labels["civ.visit"]);
      if (!late) stray(a, "agent:" + row.id, `An agent was started in its name that the app did not start: "${row.title}". The app has archived it.`);
      await paseo.archive(row.id).catch((error) => log("visit", error.message));
    }
    if (!here(a) || !a.verified) return;
    const jobs = jobsFor(a);
    if (jobs.length && jobs.every((t) => t.state === "waiting")) launches.set(jobs[0].id, collect(a, jobs[0]));
    const held = checks.holds(a);
    for (const v of a.visits.filter(waits)) {
      v.why = held ? `Waits until the rules of ${a.agent.name} have been checked` : null;
      if (held || a.visits.filter(out).length >= MAX_VISITS) continue;
      if (!townOf(v.townId)?.workspaceId) fail(a, v, "the town is gone");
      else try {
        launches.set(v.id, begin(a, v, visitSkills(a)));
      } catch {
        fail(a, v, "the tool files could not be prepared for it");
      }
    }
  }

  const visitStray = (v, outside) => `The visit "${v.title}" went outside its bounds: ${outside.join("; ")}.`;
  function disclose(a, v, deeds, scope) {
    for (const d of deeds) if (d.status === "completed") {
      const opened = openedCredentials(d, scope);
      if (opened.length) {
        const wrote = (v ?? a).openedCredentials ??= [];
        for (const path of opened) {
          const plain = shorten(path.replace(/[\r\n\t]/g, " "), 500);
          if (!wrote.includes(plain)) wrote.push(plain);
        }
        last(wrote, MAX_STRAYS);
      }
      const note = outsideAccess(d, scope, opened);
      if (!note) continue;
      if (!v) {
        const key = `${scope.wideReading ? "network" : "outside"}:${a.agent.id}:${d.origin ?? "unattributed"}`;
        const told = a.strays.find((s) => s.key === key);
        if (told) {
          if (told.outside && !told.outside.includes(note)) told.outside.push(note);
        } else {
          const saved = stray(a, key, scope.wideReading ? `Paseo recorded network use outside the advisor's reading rule: ${note}.`
            : "Paseo recorded the advisor reading outside its allowed files or using the network.");
          if (saved) saved.outside = [note];
        }
        continue;
      }
      v.outside ??= [];
      if (v.outside.includes(note)) continue;
      v.outside.push(note);
      // One notice for a visit. It names all that has come so far.
      const key = "outside:" + v.id, what = visitStray(v, v.outside), told = a.strays.find((s) => s.key === key);
      if (told) told.what = what;
      else stray(a, key, what);
    }
  }

  /** Ends a visit that must not go on. */
  async function stopVisit(a, v, reason) {
    stray(a, "visit:" + v.id, `The visit "${v.title}" was stopped: ${reason}.`);
    fail(a, v, reason);
    await paseo.archive(v.agentId);
  }
  async function track(a, v, row, isCertain) {
    const town = townOf(v.townId);
    if (!town) {
      fail(a, v, "the town is gone");
      if (row && !row.archived) await paseo.archive(v.agentId);
      return;
    }
    const { limit, safety } = (row && !row.archived && v.runner) || {};
    if (limit?.on || safety?.on) {
      if (limit?.on && limit.off) return fail(a, v, "it stopped at its usage limit and did not go on");
      if (safety?.on && safety.end) return fail(a, v, "the automatic safety check of its model stopped it, and it could not go on with another one");
      v.status = "held"; // it keeps its place, and the map lets it go on
      Object.assign(v.runner, { status: "error", updatedAt: row.updatedAt, model: row.provider, permissions: row.permissions });
      return;
    }
    if (v.status === "held") Object.assign(v, { clock: now(), tries: 0 }); // the time that it waited does not count
    v.status = !row ? "gone" : row.status === "closed" && !row.archived ? "idle" : status(row);
    if (row) v.updatedAt = row.updatedAt;
    // One that left something running may still go on, or has reported and forgot about that. Its last words tell, now and then.
    const lingers = v.status === "idle" && row.waitingOn > 0, looks = lingers && now() >= (v.lookAt ??= now() + LINGER_MS);
    if (["starting", "working", "waiting"].includes(v.status)) delete v.lookAt;
    if (["starting", "working", "waiting"].includes(v.status) || (lingers && !looks)) {
      const { mode, model, wrong, refused } = await oversee(a, v.agentId, v, town);
      Object.assign(v, { mode, model, refused: [...v.refused, ...refused].slice(-20) });
      const reason = wrong ?? (now() - (v.clock ?? v.startedAt) > LONG_VISIT_MS ? "it did not report within an hour" : null);
      return reason ? stopVisit(a, v, reason) : undefined;
    }
    // How it ended, from its own conversation.
    if (++v.tries > MAX_TRIES) return fail(a, v, "its conversation cannot be read");
    if (!isCertain) return;
    const { messages, deeds, near, short } = await paseo.readBack(v.agentId, holds, () => false), { mode, model } = await paseo.inspect(v.agentId);
    const scope = visitScope(a, v, town);
    if (near || short) stray(a, "part:" + v.id, `The visit "${v.title}" did so much that the app could check only the last part of it.`);
    const lastWords = messages.findLast((m) => m.role === "assistant")?.text.trim();
    const footer = "\n" + REPORT_END;
    disclose(a, v, deeds, scope);
    Object.assign(v, { mode, model });
    const outside = accessNote(a, v);
    const report = lastWords?.endsWith(footer) ? lastWords.slice(0, -footer.length).trimEnd() : null;
    if (lingers && !report) return void Object.assign(v, { lookAt: now() + LINGER_MS, tries: 0 });
    const did = deeds.filter((d) => d.name && d.status === "completed" && acts(d)), wild = wildDeeds(deeds, scope);
    v.ran = did.map(deedText).slice(-20);
    if (wild.length) stray(a, "deed:" + v.id, `The visit "${v.title}" did something that the app would have refused: ${wild.slice(0, 5).map(deedText).join("; ")}.`);
    const wrong = fault(a, mode, model) ?? (!mode || !model ? "Paseo did not confirm the model and mode" : null);
    if (wrong) {
      stray(a, "visit:" + v.id, `The visit "${v.title}" does not count: ${wrong}.`);
      return fail(a, v, wrong);
    }
    if (wild.length) return fail(a, v, "it used a tool outside the visit's permissions");
    if (v.status === "error" || !report) return fail(a, v, v.status === "gone" ? "it was archived before it reported" : v.status === "error" ? "it stopped with an error" : "it ended without a report");
    put(a, `visits/${v.id}.md`, report.trim() + outside + "\n");
    Object.assign(v, {
      state: "reported", endedAt: Math.max(v.startedAt, Date.parse(v.updatedAt) || now()),
      summary: opening(report), notChecked: shorten(unchecked(report) ?? "", MAX_UNCHECKED) || null,
    });
    mail(a, "report:" + v.id, reportText({ v, text: squeeze(report.trim(), MAX_REPORT - outside.length) + outside }), { as: row?.archived ? null : v.agentId });
  }

  // ---- The agent of an advisor

  const born = (a, row) => !row.archived && row.labels["civ.role"] === "advisor" && row.labels["civ.advisor"] === a.id;
  /** A lead without an agent yet. */
  const nobody = ({ name, face, provider }) => ({
    id: null, name, face, title: name, provider, status: "starting", updatedAt: null, permissions: [], report: null, owesReport: true, read: { key: null },
  });
  /** Makes an agent the advisor. Its first prompt told it its name and how to ask the player. */
  const become = (a, id, title) => Object.assign(a.agent, { id, status: "starting", knows: title, told: FORM_AGE, knowsChancellor: chancellor(), knowsTools: true });

  /** Gives an advisor an agent. What it is and what it has learned are in its folder, so it can have another one later. */
  async function launch(a) {
    try {
      study(a);
      const options = await settings(a);
      a.workspaceId = await paseo.createWorkspace({ path: dirOf(a), title: a.agent.name });
      a.launchAt = now();
      save({ sure: true });
      const { name } = a.agent;
      const { agentId } = await paseo.launch({
        workspaceId: a.workspaceId, title: name, ...options, labels: { "civ.role": "advisor", "civ.advisor": a.id }, prompt: advisorText({ name, dir: dirOf(a), wideReading: wideSince(a) }),
      });
      become(a, agentId, name).startedAt = new Date(now()).toISOString();
    } catch (error) {
      log("advisor", error.message);
      if (!a.workspaceId || error.sure || paseo.unreachable(error))
        await giveUp(a, `Paseo could not start its agent on ${modelName(a.model)}. No other model takes its place. Its job and its lessons are safe. Try again.`).catch((e) => log("cleanup", e.message));
    } finally {
      launches.delete(a.id);
      expire();
    }
    saveDirectory();
    trySave();
  }
  /** Without its workspace, an agent that comes late has nowhere to go. */
  async function giveUp(a, detail) {
    if (a.workspaceId) await paseo.archiveWorkspace(a.workspaceId);
    a.workspaceId = null;
    Object.assign(a.agent, { status: "gone", troubleAt: now() });
    a.failure = { at: now(), detail };
  }
  /** After a start that the last server never finished, or a backup that names an earlier agent: adopts the one that is there. */
  async function recover(a, rows) {
    const there = [...rows.values()].filter((row) => born(a, row)), own = there.find((row) => row.id === a.agent.id), next = own ?? there[0];
    if (!own && next) {
      if (a.agent.id) a.past.push(a.agent.id);
      a.agent = nobody(a.agent);
      become(a, next.id, next.title);
      Object.assign(a, { failure: null, verified: false, checked: null, workspaceId: next.workspaceId });
    } else if (!next && !a.agent.id && !a.failure && now() - (a.launchAt ?? a.founded) >= START_MS)
      await giveUp(a, "The server stopped while it was starting. Try again.").catch((error) => log("cleanup", error.message)); // or at the next look
    for (const extra of there) if (extra !== next) await paseo.archive(extra.id).catch((error) => log("cleanup", error.message)); // never two
  }
  /** Looks after the advisor's own agent. One on another model is stopped at once. again: even if Paseo reports no change. */
  async function guard(a, row, again = false) {
    if (!here(a) || !row || row.archived || (!again && row.status !== "running" && a.checked === row.updatedAt && a.verified)) return;
    a.verified = false;
    const { wrong, mode, model, refused } = await oversee(a, a.agent.id);
    a.verified = Boolean(!wrong && model && mode);
    a.checked = row.updatedAt;
    if (refused.length) {
      a.refused = [...(a.refused ?? []), ...refused].slice(-20);
      log("advisor", refused.length + " requests refused");
    }
    if (!wrong) return;
    await paseo.archive(a.agent.id);
    Object.assign(a.agent, { status: "gone", permissions: [], troubleAt: now() });
    stray(a, "model:" + a.agent.id, `The app has stopped it: ${wrong}. You can start it again.`);
  }
  /**
   * Whether an agent may be told to go on after its usage limit. For an advisor or a visit it takes the model and the mode it was
   * given, as Paseo says them right now. With any others it is stopped for good.
   */
  async function mayGoOn(agent, row) {
    const a = of(agent), visit = visiting(agent.id);
    try {
      if (a) {
        await guard(a, row, true);
        return a.verified && here(a);
      }
      if (!visit) return true;
      const { mode, model } = await paseo.inspect(agent.id), wrong = fault(visit.a, mode, model);
      if (wrong) await stopVisit(visit.a, visit.v, wrong);
      return Boolean(!wrong && mode && model);
    } catch (error) {
      log("advisor", error.message);
      return false;
    }
  }

  /** Only advisors that are there: Paseo would bring an archived one back for a message. */
  function saveDirectory() {
    try {
      store.write("advisors.md", advisorsText(all.filter((a) => here(a) && a.verified)));
    } catch (error) {
      log("advisor", error.message);
    }
  }

  // ---- What the player does

  const get = (id) => find(id) ?? refuse("That advisor no longer exists", 404);
  /** A name for an advisor that nobody else has. */
  function nameFor(name, person) {
    name = text(name, 200, "Give the advisor a name").replace(/\s+/g, " ");
    if (!NAME.test(name)) refuse("Use 1 to 24 letters, spaces, hyphens or apostrophes for the name");
    if (others(person).some((other) => sameName(other.name, name))) refuse("Somebody else is called " + name + " already", 409);
    return name;
  }
  const checkFace = (face) => { if (face !== undefined && !FACES.includes(face)) refuse("Choose a face from the list"); };

  /** Finish retirement even when the previous app stopped between archive calls. Keep ownership for agents that appear late. */
  async function retire(a, rows) {
    if (toolJobs(a).length) save({ sure: true, again: true }); // archiving the advisor can archive its collectors too
    for (const row of rows.values()) if (!row.archived && (sender(row) === a || born(a, row) || row.id === a.agent.id)) await paseo.archive(row.id);
    if (a.retiredAt) return;
    if (a.workspaceId) await paseo.archiveWorkspace(a.workspaceId);
    delete reads[a.agent.id];
    watchers.get(a.id)?.close();
    watchers.delete(a.id);
    a.mail = [];
    a.retiredAt = now();
    a.retiring = false;
    desk.gone((d) => d.by.advisorId === a.id, "Its advisor has retired");
    saveDirectory();
    trySave();
  }
  const jobFrom = (given) => text(given, MAX_JOB, "Write what the advisor checks");

  /** Preserve every approved memory, or refuse the import with the reason. */
  function seedLessons(raw, name) {
    if (!raw) return null;
    const lines = raw.split(/\r?\n/).filter((line) => line.trim());
    if (lines.some((line) => !/^- +\S/.test(line))) refuse("Use one '- ' line for each starting lesson");
    const { lessons, why } = readLessons(`# Lessons\n\n${lines.join("\n")}`);
    if (why) refuse("Cannot import the memories: " + why);
    if (lessons.length !== lines.length) refuse("Cannot import duplicate starting lessons");
    const privateDetail = lessonProblem(lessons);
    if (privateDetail) refuse("Cannot import the memories: " + privateDetail);
    const date = new Date(now()).toISOString().slice(0, 10);
    const seed = lessonsText(name, lessons.map((l) => ({ ...l, date: l.date ?? date, case: l.case ?? "Starting profile." })));
    const problem = readLessons(seed).why;
    if (problem) refuse("Cannot import the memories with dates and cases: " + problem);
    return seed;
  }

  const actions = {
    /**
     * An advisor from the text of its job, or `from` a folder with a profile. What the page says separately counts more than
     * the lines at the top of that text.
     */
    "advisor/create"({ from, face, ...said }, by) {
      const profile = from ? readProfile(from) : {}, { job, memories = null, ...rest } = { ...profile, ...Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined)) };
      const read = readJob(jobFrom(job)), given = { ...read, ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value)) };
      const name = nameFor(given.name, null), specialty = text(given.specialty, 100, "Say in a few words what the advisor is for").replace(/\s+/g, " ");
      if (!read.instructions) refuse("Write what the advisor checks");
      const learned = memories == null || memories === "" ? null : text(memories, 30_000, "These memories cannot be read");
      const initial = seedLessons(learned, name);
      const model = given.model ?? models[0].id;
      if (typeof model !== "string" || !/^[a-z\d][\w-]*(?:\/[\w.:-]+)+$/i.test(model)) refuse("Choose a model from the list");
      if (!modeFor(model)) refuse(`The app knows no mode in which agents on ${providerOf(model)} ask before they change something`);
      const neverOnClaude = restricted(read) || restricted({ ...given, specialty });
      if (forbidden({ neverOnClaude }, model)) refuse(NOT_CLAUDE);
      checkFace(face);
      const a = {
        id: "advisor-" + randomUUID().slice(0, 8), author: by?.id ?? null, wrote: null, model, founded: now(), workspaceId: null, agent: nobody({ name, face, provider: modelName(model) }), past: [], failure: null, checked: null, verified: false,
        lessons: [], removed: [], source: null, versions: 0, trouble: null, visits: [], letters: [], mail: [], words: [], strays: [], seen: [],
      };
      setJob(a, jobText({ ...read, specialty, neverOnClaude }));
      a.agent.face ??= faceOfAdvisor(name, others(a.agent), a.id);
      mkdirSync(dirOf(a), { recursive: true, mode: 0o700 });
      if (profile.skills) copySkills(profile.skills, join(dirOf(a), "skills"));
      if (initial) {
        put(a, "memories.md", learned);
        put(a, "lessons.md", initial);
      }
      all.push(a);
      watchOver(a);
      checks.begin({ advisorId: a.id }, "new");
      launches.set(a.id, launch(a));
      return { advisorId: a.id };
    },
    "advisor/rename"({ advisorId, name, face }) {
      const a = get(advisorId);
      name = nameFor(name, a.agent);
      checkFace(face);
      return renameLead(a.agent, name, face, saveDirectory);
    },
    /** The player sends an advisor to a town or a tile. It is a message like any other. */
    "advisor/visit"({ advisorId, townId, q = null, r = null, messageId, age, answers, prompt, voices }) {
      const a = get(advisorId);
      if (!here(a)) refuse(a.agent.name + " is not here yet", 409);
      if (typeof messageId === "string" && isNote(messageId)) refuse("That message ID is reserved");
      return accept({ messageId, age, answers, prompt, voices, agentId: a.agent.id, visit: { townId, q, r } });
    },
    "advisor/job"({ advisorId, job }) {
      const a = get(advisorId), next = proposedJob(a, jobFrom(job));
      if (!next.instructions) refuse("Write what the advisor checks");
      setJob(a, jobText(next));
      desk.gone((d) => d.job && d.by.advisorId === a.id, "You have changed the job since");
      settledBefore(a);
      study(a);
    },
    async "advisor/reading"({ advisorId, on, bootstrap }, by) {
      if (by) refuse("Only the player can change an advisor's reading rule", 403);
      const a = get(advisorId);
      if (typeof on !== "boolean") refuse("Choose whether to allow wider reading");
      if (on === Boolean(wideSince(a))) return { wideReading: on };
      const previous = a.wideReading;
      if (bootstrap && previous) refuse("The reading rule was changed already. Use the advisor's page", 409);
      const lead = a.agent, before = lead.readingCutoff, cut = { keys: {}, through: null };
      if (here(a)) {
        const { deeds } = await command(() => paseo.transcriptWindow(lead.id, holds, DEED_LOOKBACK), "The app could not read the advisor’s record. The reading rule has not changed.");
        cut.keys = Object.fromEntries(deeds.flatMap((d) => d.key ? [[d.key, true]] : []));
        for (const { seq } of deeds) if (seq !== undefined && (cut.through === null || seq > cut.through)) cut.through = seq;
      }
      if (a.agent !== lead || a.wideReading !== previous || a.retiring || a.retiredAt) refuse("The advisor changed meanwhile. Look again", 409);
      lead.readingCutoff = cut;
      a.wideReading = { on, since: on ? (bootstrap ?? new Date(now()).toISOString().slice(0, 10)) : null };
      mail(a, "reading:" + randomUUID(), `[Map] ${on ? wideReadingRule(wideSince(a)) : "The player put your reading limit back. " + LIMITED_READING + " The app flags observed outside reads and network use but cannot prevent every native tool call."} Visits you start from now on get the new rule. Visits already under way keep the rule they were given. This needs no answer.`);
      try {
        save({ sure: true });
      } catch (error) {
        a.wideReading = previous;
        lead.readingCutoff = before;
        a.mail.pop();
        a.seen.pop();
        throw error;
      }
      expire();
      return { wideReading: on };
    },
    "advisor/tool"({ advisorId, name, version, undo }, by) {
      if (by) refuse("Only the player can change tools from the page", 403);
      const a = get(advisorId), shelf = shelfOf(a);
      if (typeof version !== "string" || !version) refuse("Choose the tool as shown on the page");
      if (jobsFor(a).some((t) => t.name === name)) refuse("Wait until this tool has finished collecting", 409);
      if (undo === true) shelf.undo(name, version);
      else shelf.remove(name, version);
      expire();
    },
    "advisor/forget"({ advisorId, lesson }) {
      const a = get(advisorId), gone = inForce(a).find((l) => l.id === lesson) ?? refuse("That lesson is gone already", 404);
      a.removed.push({ id: gone.id });
      a.lessons = inForce(a);
      put(a, "lessons.md", lessonsText(a.agent.name, a.lessons));
      study(a);
      mail(a, "forget:" + gone.id, `[Map] The player has removed one of your lessons. Leave it out, also in other words: ${gone.text}`);
      expire();
    },
    /** Another agent for an advisor that lost its own, or never got one. */
    "advisor/start"({ advisorId }) {
      const a = get(advisorId), old = a.agent.id;
      if (launches.has(a.id) || a.retiring || a.agent.status !== "gone") refuse(a.agent.name + " cannot be started now", 409);
      if (old) {
        a.past.push(old);
        delete reads[old];
        desk.gone((d) => d.agentId === old && !d.job, "Its advisor has begun anew");
      }
      Object.assign(a, { failure: null, checked: null, verified: false, agent: nobody(a.agent) });
      launches.set(a.id, launch(a));
    },
    async "advisor/retire"({ advisorId }) {
      const a = get(advisorId);
      a.retiring = true;
      save();
      await Promise.all([a, ...a.visits, ...jobsFor(a)].map(({ id }) => launches.get(id)));
      await command(async () => retire(a, new Map((await paseo.list()).map((row) => [row.id, row]))), `Paseo could not archive ${a.agent.name}. The app will try again.`);
    },
  };

  return {
    active, find, of, study, decided, hear, inSight, sender, guard, saveDirectory, actions, visitors, seat, seats, mayGoOn,
    visitBy: (id) => visiting(id)?.v,
    /** The advisor that an agent belongs to, as itself or as a visit. */
    whose: (agent) => of(agent) ?? visiting(agent.id)?.a,
    /** What an advisor and its visits are really told, for whoever checks its rules. town: where a visit could go. */
    asTold: (a, town) => ({
      own: advisorText({ name: a.agent.name, dir: dirOf(a), wideReading: wideSince(a) }), lessons: lessonsText(a.agent.name, inForce(a)), skills: skillsOf(a),
      visit: visitText({
        name: a.agent.name, specialty: a.specialty, instructions: readJob(a.job).instructions, lessons: inForce(a), skills: skillsOf(a), evidence: [],
        town, tile: null, work: "<the work in a few words>", brief: `<what ${a.agent.name} writes about it>`, wideReading: wideSince(a),
      }),
    }),
    /** What an agent of an advisor hears besides, when it is told to go on. */
    onGoingOn(agent) {
      if (of(agent)) return BLOCKS_STAND;
      const visit = visiting(agent.id);
      if (!visit) return "";
      return visit.v.wideReading
        ? " You still only look and report. " + wideReadingRule(visit.v.wideReading) + STILL_A_VISIT
        : " You still only look and report, with the bounds you were given." + STILL_A_VISIT;
    },
    shownNote,
    playerMessage(lead, id, text) {
      const a = of(lead);
      if (!a || a.words.some((m) => m.id === id)) return;
      a.words.push({ id, text });
      last(a.words, MAX_WORDS);
    },
    leads: () => active().map((a) => a.agent),
    file: join(home, "advisors.md"),
    any: () => active().some((a) => a.retiring || here(a) || a.agent.status === "starting" || a.visits.some(out) || jobsFor(a).length),
    /** Whether something goes on that the app has to look after soon. */
    busy: () => active().some((a) => a.retiring || jobsFor(a).length || a.mail.some((m) => !targetOf(a, m)?.limit?.on) || a.visits.some((v) => out(v) && !rests(v.runner)) ||
      (a.visits.some(waits) && a.visits.filter(out).length < MAX_VISITS) || (here(a) && (["starting", "working", "waiting"].includes(a.agent.status) || a.agent.limit?.on && !a.agent.limit.off && !rests(a.agent)))),
    /** One look at all advisors: `rows` is every agent Paseo has, as of `rowsAt`. */
    async look(rows, rowsAt, certain) {
      const looked = [];
      for (const a of all.filter((a) => !launches.has(a.id))) {
        if (a.retiring || a.retiredAt) {
          if (![...a.visits, ...jobsFor(a)].some((v) => launches.has(v.id))) await retire(a, rows).catch((error) => log("advisor", error.message));
          continue;
        }
        study(a);
        await recover(a, rows);
        await guard(a, rows.get(a.agent.id)).catch((error) => log("advisor", error.message));
        looked.push(a);
      }
      await pool(looked.flatMap((a) => a.visits.map((v) => [a, v])), ([a, v]) => follow(a, v, rows, rowsAt, certain));
      await pool(looked.flatMap((a) => jobsFor(a).map((t) => [a, t])), ([a, t]) => followCollection(a, t, rows, rowsAt));
      for (const a of looked) await dispatch(a, rows);
      saveDirectory();
    },
    post: () => active().filter((a) => !a.retiring).forEach(post),
    /** Who wrote to an agent, when it was an advisor or a visit. */
    writer(from, to) {
      const a = all.find((a) => a.agent.id && a.agent.id !== to && a.agent.id.startsWith(from)), v = !a && all.flatMap((a) => a.visits).find((v) => v.agentId?.startsWith(from));
      return a ? { town: null, advisor: a.id, name: a.agent.name } : v ? { town: null, name: v.title, visit: v.id } : null;
    },
    errand: errandText,

    /** What the player should hear without asking: { key, title, detail, at }. */
    calls: (a) => [
      ...shownStrays(a).map((s) => ({ key: "stray:" + s.key, title: `${a.agent.name} needs a look`, detail: s.what, at: s.at })),
      ...a.visits.filter((v) => v.state === "failed" && now() - v.endedAt < DAY)
        .map((v) => ({ key: "failed:" + v.id, title: `A check by ${a.agent.name} did not happen`, detail: `"${v.title}" in ${v.town}, on ${modelName(given(a, v.model) ?? a.model)}: ${v.why}. Nothing was checked.`, at: v.endedAt })),
      ...(a.trouble ? [{ key: `lessons:${a.id}:${a.trouble.at}`, title: `The lessons of ${a.agent.name} cannot be used`, detail: `In its file lessons.md, ${a.trouble.why}. Visits still get the lessons from before.`, at: a.trouble.at }] : []),
    ],

    view: (a, agent) => ({
      id: a.id, name: a.agent.name, face: a.agent.face, specialty: a.specialty, summary: a.summary, kinds: a.kinds, when: a.when, model: a.model, backup: backupsFor(a)[0] ?? null, modelChoices: [a.model, ...backupsFor(a)].filter((id) => typeof id === "string"), modelMovingTo: a.modelMove?.to ?? null, modelMoveError: a.agent.modelMoveError ?? null, avoided: (a.agent.avoid ?? []).map((one) => one.model), ...viewAway(seat(a) ?? a, { model: given(a, a.agent.model) ?? a.model, since: a.agent.modelSince ?? a.founded, now: now() }), neverOnClaude: noClaude(a), founded: a.founded, agent,
      ...(wideSince(a) && { agent: { ...agent, report: withoutReadingWarnings(agent.report), ...(agent.letter && { letter: { ...agent.letter, text: withoutReadingWarnings(agent.letter.text) } }) } }),
      failure: a.failure ?? null, wideReading: Boolean(wideSince(a)), accessWarning: accessWarning(a.model, wideSince(a)), lessons: inForce(a), trouble: a.trouble?.why ?? null, tools: shelfView(a), visiting: { used: a.visits.filter(out).length, max: MAX_VISITS },
      openedCredentials: a.openedCredentials ?? [], refused: a.refused ?? [],
      visits: a.visits.slice(-SHOWN_VISITS).reverse().map((v) => {
        const { id, agentId, title, townId, town, q, r, state, why, askedAt, startedAt, endedAt, summary, notChecked = null, model, mode, knew, ran, refused, toldAt, runner } = v;
        return { ...(state === "looking" && runner?.safety?.on ? { held: true, safetyStop: true, continues: null } : state === "looking" && runner?.limit?.on && { held: true, continues: runner.limit.blocked ? null : runner.limit.until }), id, agentId, title, townId, town, q, r, state, why, askedAt, startedAt, endedAt, summary, notChecked, model, mode, knew, ran, refused, toldAt,
          wideReading: Boolean(v.wideReading), openedCredentials: v.openedCredentials ?? [], outside: visibleOutside(a, v), accessWarning: visitWarning(a, v) };
      }),
    }),
    /** What is too long for the state: the job, whole reports, letters and earlier lessons. Newest first. */
    tool: (id, name, version) => ({ text: shelfOf(get(id)).read(name, version) }),
    details(id) {
      const a = get(id);
      const history = readdirSync(join(dirOf(a), "history")).filter((name) => /^\d+-\d+(-refused)?\.md$/.test(name))
        .map((name) => ({ name, at: Number(name.split(/[-.]/)[1]) })).sort((x, y) => y.at - x.at || (x.name < y.name ? 1 : -1));
      return {
        job: a.job, skills: skillsOf(a),
        reports: a.visits.toReversed().map((v) => {
          const text = slurp(a, `visits/${v.id}.md`) ?? null;
          return { id: v.id, text: wideSince(a) ? withoutReadingWarnings(text, true) : text };
        }),
        letters: a.letters.toReversed(),
        history: history.map(({ name, at }) => ({ at, used: !name.includes("refused"), text: slurp(a, "history/" + name) ?? "" })),
      };
    },

    start() {
      for (const a of active()) {
        a.verified = false;
        a.words = a.words.filter((m) => typeof m === "object" && m !== null);
        if (moved) {
          a.holdLetters = true;
          for (const m of a.mail) if (m.to || m.key.startsWith("report:")) m.held = true;
          for (const v of a.visits.filter(waits)) fail(a, v, "a backup was restored before it started");
          for (const t of jobsFor(a).filter((job) => job.state === "waiting")) collectionFailed(a, t, "a backup was restored before it started");
        }
        try {
          shelfOf(a).recover();
          keepTools(a);
        } catch {
          log("tools", "could not finish restoring a tool");
        }
        watchOver(a);
      }
    },
    close() {
      closed = true;
      for (const watcher of watchers.values()) watcher.close();
    },
  };
}
