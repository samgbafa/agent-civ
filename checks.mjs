// Checks of the rules that a governor or an advisor works by. For each, the app starts an agent of its own that only reads, gives
// it the rules, what the map itself tells that agent, the limits, the laws and the player's words, and reads what it found.
// Nobody waits for one for good: it ends with a verdict, or the player reads that it did not work.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answerRequests, deedText, forbidden, outsideAccess, readingOnly, restricted, runsOn, modeFor, wildDeeds } from "./advising.mjs";
import { againText, candidates, checkText, enoughWords, findingsText, limitsText, noteId, playersWords, readCheck, reportOf } from "./checking.mjs";
import { limitOf } from "./limits.mjs";
import { modelPool } from "./public/model-routes.js";
import { refuse } from "./refusal.mjs";
import { digest } from "./text.mjs";

const MINUTE = 60_000;
const HOLD_MS = 30 * MINUTE; // how long the first visits of a new advisor wait for it
const START_MS = 3 * MINUTE; // Paseo makes an agent within this time, or never
const LONG_MS = 30 * MINUTE; // for one attempt. Most take ten minutes
const PAUSE_MS = 10 * MINUTE; // until all models are tried again, when none had room
const ROUNDS = 6; // so often
const TRIES = 3; // attempts that went wrong for another reason
const RECENT = 60; // items in which a request that waits is to be found
const KEPT = 3; // for each agent
const NO = { tool: "The app refuses this in a check. Go on without it, and name it under notChecked.", question: "Nobody sees this. Put the question into your report." };

const isOpen = (c) => ["waiting", "starting", "looking"].includes(c.state);
const againId = (c) => noteId(digest("again", c.id, c.tries));
const labelOf = (c) => `${c.id}-${c.starts}`;

/**
 * Keeps checks in `all`, a list that belongs to the saved world: { id, advisorId|townId, name, by, print, state, askedAt, starts,
 * tries, rounds, used, model, agentId, workspaceId, startedAt, endedAt, verdict, findings, why, told, ... }.
 * by: "new", "change" (of governor) or "player". print: the name, the model and the rules it is about.
 * state: waiting -> starting -> looking -> done or failed, or dropped when nobody needs it any more.
 * @param {object} options what it shares with game.mjs. active: not on a copy of a world, which reaches the same agents.
 *   hasRoom: whether an account for a model certainly has room. prompt, laws: what a town's governor is told. accept, fate, again, drop: the messages.
 */
export function openChecks({
  all, active, home, store, paseo, now, log, pool, launches, holds, models, hasRoom, save, trySave, expire, towns, advisors, directory, prompt, laws, accept, fate, again, drop, reports, moved,
}) {
  const nameOf = (id) => models.find((m) => m.id === id)?.name ?? String(id).split("/").at(-1);
  const isAbout = (c, { advisorId = null, townId = null }) => c.advisorId === advisorId && c.townId === townId;

  /** Whose rules it is about, as they stand now, or null when that one is gone. */
  function subject({ advisorId, townId }) {
    if (advisorId) {
      const a = advisors().find(advisorId);
      return a && !a.retiring ? { role: "advisor", advisor: a, lead: a.agent, name: a.agent.name, model: a.model, rules: a.job, apart: restricted(a), wideReading: a.wideReading?.on ? a.wideReading.since : null } : null;
    }
    const t = towns().find((t) => t.id === townId);
    if (!t) return null;
    const rules = `# Charter, in the player's words\n\n${t.charter}\n\n${laws(t)}`;
    return { role: "governor", town: t, lead: t.governor, name: t.governor.name, model: t.governor.model ?? t.model, rules, apart: /secur/i.test(`${t.name} ${t.charter}`) };
  }
  const printOf = (it) => digest(it.name, it.model, it.rules);
  /** Who wrote the rules and gets what was found: the governor who brought the advisor in, whoever governs there now, or else the agent itself. */
  function writer(it) {
    const id = it.advisor?.author, town = id && towns().find((t) => [t.governor, ...(t.formerGovernors ?? [])].some((g) => g.id === id));
    const lead = town ? town.governor : (id && advisors().leads().find((other) => other.id === id)) || it.lead;
    return { lead, town: town ?? (lead === it.lead ? it.town : null) ?? null, own: lead === it.lead, model: town ? town.governor.model ?? town.model : null };
  }

  // ---- When

  function begin(of, by) {
    const it = active && subject(of);
    if (!it) return;
    const print = printOf(it), running = all.find((c) => isAbout(c, of) && isOpen(c));
    if (running?.print === print) return;
    if (running) running.state = "dropped";
    all.push({
      id: "check-" + randomUUID().slice(0, 8), advisorId: of.advisorId ?? null, townId: of.townId ?? null, name: it.name, by, print, state: "waiting", askedAt: now(), next: 0,
      starts: 0, tries: 0, rounds: 0, used: [], model: null, agentId: null, workspaceId: null, startedAt: null, since: null, endedAt: null, asked: false, outside: [], verdict: null, findings: [], why: null, told: false, refused: 0,
    });
  }

  // ---- What it gets

  /** Puts everything into a folder of its own, and returns what the agent is told. */
  async function brief(c, it) {
    const dir = store.scratch("checks/" + c.id), files = [], from = writer(it);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const add = (name, what, text) => {
      writeFileSync(join(dir, name), text.trimEnd() + "\n", { mode: 0o600 });
      files.push({ path: join(dir, name), what });
    };
    const others = advisors().active().filter((a) => a !== it.advisor), places = towns();
    const jobs = others.map((a) => `# ${a.agent.name}, advisor for ${a.specialty}\n\n${a.job}`).join("\n\n");
    if (it.advisor) {
      const told = advisors().asTold(it.advisor, from.town ?? places[0] ?? { name: "<a town>", dir: "<its directory>" });
      add("rules.md", `the job of ${it.name}: the rules that you check`, it.rules);
      add("lessons.md", `the lessons that ${it.name} begins with or has learned. They count as rules too`, told.lessons);
      add("prompt.md", `the first prompt that the map gives ${it.name}`, told.own);
      add("visit-prompt.md", "what each visit is told, with the job in it", told.visit);
      add("laws.md", "the laws of all towns, because visits go into all of them", places.map((t) => `# ${t.name}\n\n${laws(t)}`).join("\n\n") || "There is no town yet.");
      for (const skill of told.skills) files.push({ path: skill.path, what: `a skill of ${it.name}` });
    } else {
      add("rules.md", `the charter, in the player's words, and the laws: the rules that you check`, it.rules);
      add("prompt.md", `the first prompt that ${it.name} gets from the map. The charter is in it`, prompt(it.town));
    }
    add("limits.md", "what the app really allows", limitsText(it.role, it.wideReading));
    add("others.md", "the jobs of the other advisors, and the towns", `${jobs || "There is no other advisor."}\n\n${directory()}`);
    add("player.md", "the player's own words, to compare quotes with. These are the latest messages and not all that was ever said, so a quote that is missing there belongs under notChecked, unless something there contradicts it", await words(it, from));
    const folders = [...new Set((it.town ? [it.town] : places).map((t) => t.dir))];
    return { folders: [dir, ...folders, ...(it.advisor ? [join(home, "advisors", it.advisor.id, "skills")] : [])], text: checkText({ name: it.name, role: it.role, files, folders, author: from.own ? it.name : from.lead.name }) };
  }
  /** What the player said to whoever wrote the rules, and to the governor before. */
  async function words(it, from) {
    const people = [...(it.town?.formerGovernors ?? []).slice(-1), from.lead, ...(from.own ? [] : [it.lead])].filter((p) => p.id), out = [];
    for (const { id, name } of people) {
      const said = await paseo.readBack(id, holds, enoughWords).then(({ messages }) => playersWords(messages), (error) => (log("check", error.message), null));
      if (said?.length !== 0) out.push(`# To ${name}, oldest first\n\n${said ? said.join("\n\n---\n\n") : "The map could not read this conversation."}`);
    }
    return out.join("\n\n") || "Nothing besides the rules themselves.";
  }

  // ---- One attempt

  /** The best model with room. When nobody can tell whether one has room, the best is tried: it says so itself. */
  async function pick(c, it) {
    const list = candidates(models.map((m) => m.id), { apart: it.apart, avoid: [it.model, writer(it).model].filter(Boolean), tried: c.used });
    for (const id of list) if (await hasRoom(id)) return id;
    return list[0] ?? null;
  }
  async function start(c, it) {
    try {
      const model = await pick(c, it);
      if (!model) {
        if (++c.rounds > ROUNDS) return fail(c, it, `no model could do it, at last because ${c.why ?? "none may"}`);
        return void Object.assign(c, { used: [], next: now() + PAUSE_MS });
      }
      const { text } = await brief(c, it);
      Object.assign(c, { state: "starting", name: it.name, print: printOf(it), model, starts: c.starts + 1, startedAt: now(), agentId: null, asked: false, outside: [] });
      save();
      const options = await readingOnly(paseo, model, () => paseo.fixedOmpModel(home, store));
      c.workspaceId ??= await paseo.createWorkspace({ path: join(home, "checks", c.id), title: "Rules of " + it.name });
      save();
      const { agentId } = await paseo.launch({ workspaceId: c.workspaceId, title: "Checks the rules of " + it.name, ...options, labels: { "civ.check": labelOf(c) }, prompt: text });
      if (c.state === "starting") Object.assign(c, { agentId, state: "looking", since: now() });
    } catch (error) {
      log("check", error.message);
      if (error.disk || error.code === "ENOSPC" || paseo.unreachable(error)) Object.assign(c, { state: "waiting", next: now() + MINUTE });
      else if (error.sure) another(c, it, "Paseo could not start it", true);
      else if (c.state === "waiting" || !c.workspaceId) { // no agent can have come of it
        another(c, it, "it could not be prepared");
        c.next = now() + MINUTE;
      } // Otherwise it may still come, see `step`.
    } finally {
      launches.delete(c.id);
      expire();
      trySave();
    }
  }
  /** Tries it with the next model, or gives up. isModel: only this model is not to be had now, which says nothing about the check. */
  function another(c, it, why, isModel = false) {
    if (c.asked) drop(againId(c));
    if (!isModel && ++c.tries >= TRIES) return fail(c, it, why);
    Object.assign(c, { state: "waiting", why, used: [...c.used, c.model].filter(Boolean), agentId: null, asked: false, next: 0 });
  }
  function fault(c, it, mode, model) {
    if (model && (!runsOn(c.model, model) || (it.apart && forbidden({ neverOnClaude: true }, model)))) return `it ran on ${model}, and not on ${c.model}`;
    return mode && mode !== modeFor(c.model).id ? "it ran in a mode in which it could have changed things" : null;
  }

  async function track(c, it, row) {
    if (!row || row.archived) return another(c, it, "its agent was archived before it reported");
    const scope = { cwd: join(home, "checks", c.id), folders: [join(home, "checks", c.id), ...(it.advisor ? [join(home, "advisors", it.advisor.id, "skills"), ...towns().map((t) => t.dir)] : [it.town.dir])] };
    const { mode, model, requests } = await paseo.inspect(c.agentId), wrong = fault(c, it, mode, model), atWork = ["running", "initializing"].includes(row.status);
    if (wrong) return another(c, it, wrong);
    const { messages, deeds } = atWork ? await paseo.transcriptWindow(c.agentId, holds, RECENT) : await paseo.readBack(c.agentId, holds, () => false);
    for (const d of deeds) if (d.status === "completed") {
      const note = outsideAccess(d, scope);
      if (note && !c.outside.includes(note)) c.outside.push(note);
    }
    const [wild] = wildDeeds(deeds, scope);
    if (wild) return another(c, it, `it did something that a check may not do: ${deedText(wild)}`);
    if (atWork) {
      await answerRequests(paseo, c.agentId, { requests, deeds, scope, sure: mode && model, no: NO });
      return now() - c.startedAt > LONG_MS ? another(c, it, "it took more than half an hour") : undefined;
    }
    // What it says after it was asked for the form once more counts, and not what it said before.
    const from = c.asked ? messages.findIndex((m) => m.mark === againId(c)) : 0, last = from < 0 ? null : messages.slice(from).findLast((m) => m.role === "assistant");
    if (last && limitOf(last.text)) return another(c, it, "no account had room", true);
    if (row.status === "error") return another(c, it, "it stopped with an error");
    if (!last) {
      const waits = !c.asked || [undefined, "waiting", "sending", "checking", "delivered"].includes(fate(againId(c)));
      if (waits && now() - c.startedAt < LONG_MS) return c.asked ? ask(c) : undefined;
      return another(c, it, "it ended without a report");
    }
    if (!mode || !model) return now() - c.startedAt > LONG_MS ? another(c, it, "Paseo did not confirm its model and mode") : undefined;
    const found = readCheck(last.text);
    if (!found.why) return close(c, it, found);
    if (row.waitingOn > 0 && now() - c.startedAt < LONG_MS) return; // it is not over yet
    if (c.asked) return fail(c, it, "twice, its report was not in the form that the map can read");
    Object.assign(c, { asked: true, formWhy: found.why });
    save();
    ask(c);
  }
  /** Under one ID, so that it hears this once, also after a restart. */
  function ask(c) {
    accept({ messageId: againId(c), answers: null, agentId: c.agentId, note: { text: againText(c.formWhy) } });
  }

  // ---- What comes of it

  /** The report for the player and the end of the check are saved in one step. */
  function close(c, it, found) {
    const from = writer(it), pools = [it.model, from.model].filter(Boolean).map(modelPool);
    if (c.asked && found.why) drop(againId(c));
    Object.assign(c, { why: null, ...found, state: found.why ? "failed" : "done", endedAt: now() });
    reports.put("map", { from: "Rule check", townId: null, unitId: null, hears: { agentId: from.lead.id, townId: from.town?.id ?? null } }, { key: c.id }, now(), reportOf({
      ...c, name: it.name, role: it.role, model: nameOf(c.model), minutes: Math.max(1, Math.round((c.endedAt - c.startedAt) / MINUTE)), writer: from.lead.name, own: from.own, sameProvider: pools.includes(modelPool(c.model)),
    }));
    if (!c.findings.length) c.told = true;
    trySave();
  }
  const fail = (c, it, why) => close(c, it, { why, verdict: null, findings: [] });

  /** Tells whoever wrote the rules. Nothing goes to an agent at its usage limit: that would wake it too early. */
  function tell(c, it) {
    const { lead, own, town } = writer(it), id = noteId(digest("found", c.id)), state = fate(id);
    if (state === "refused" && ++c.refused < TRIES) return again(id);
    if (state !== undefined) return void (c.told = !["waiting", "sending", "checking"].includes(state));
    if (!lead.id || lead.status === "gone" || lead.limit?.on) return;
    accept({ messageId: id, answers: null, agentId: lead.id, note: { text: findingsText({ ...c, name: it.name, own, advisor: it.advisor && { id: it.advisor.agent.id }, governs: Boolean(town), model: nameOf(c.model) }) } });
  }
  /** Takes away what a check that is over leaves behind. */
  async function clear(c) {
    if (c.workspaceId) await paseo.archiveWorkspace(c.workspaceId);
    c.workspaceId = null;
    store.scratch("checks/" + c.id);
    c.cleared = true;
  }

  async function step(c, rows, rowsAt) {
    const it = subject(c);
    if (!it && isOpen(c)) c.state = "dropped";
    if (isOpen(c)) {
      if (c.state === "waiting") {
        // Between two governors nobody can say what the rules are.
        if (now() >= c.next && !it.town?.handover) launches.set(c.id, start(c, it));
        return;
      }
      if (c.state === "starting") {
        const row = [...rows.values()].find((row) => !row.archived && row.labels["civ.check"] === labelOf(c));
        if (row) Object.assign(c, { agentId: row.id, state: "looking", since: now() });
        else if (now() - c.startedAt > START_MS) another(c, it, "Paseo never said whether it started");
      }
      if (c.state === "looking" && (rows.has(c.agentId) || c.since < rowsAt)) await track(c, it, rows.get(c.agentId));
    }
    if (isOpen(c)) return;
    if (it && c.state === "done" && !c.told) tell(c, it);
    if (!c.cleared) await clear(c);
  }

  return {
    begin,
    /** After a change of governor: only when the name, the model or the rules are not the ones that were checked. */
    changed(town) {
      const it = subject({ townId: town.id });
      if (it && !all.some((c) => c.townId === town.id && c.state === "done" && c.print === printOf(it))) begin({ townId: town.id }, "change");
    },
    /** Whether the first visits of an advisor still wait. */
    holds: (a) => active && all.some((c) => c.advisorId === a.id && c.by === "new" && isOpen(c) && now() - c.askedAt < HOLD_MS),
    /** What a visit's report has to say about the rules it went out with, or null. */
    doubt(a) {
      const c = active && all.findLast((c) => c.advisorId === a.id && c.state !== "dropped");
      if (!c || c.print !== printOf(subject({ advisorId: a.id }) ?? { rules: null })) return null;
      return isOpen(c) ? c.by === "new" ? `The rules of ${a.agent.name} had not been checked yet when this visit began.` : null
        : c.state === "failed" ? `The rules of ${a.agent.name} could not be checked: ${c.why}.`
        : c.verdict === "good" ? null : `A check found that the rules of ${a.agent.name} ${c.verdict === "not yet" ? "are not good enough yet" : "need changes"}, and they had not been changed when this visit began.`;
    },
    /** The agent of a check that is under way, to write to it: { name }. */
    by: (agentId) => all.find((c) => c.state === "looking" && c.agentId === agentId),
    busy: () => active && all.some((c) => isOpen(c) ? c.state !== "waiting" || now() >= c.next : !c.cleared),
    /** One look at all of them: `rows` is every agent Paseo has, as of `rowsAt`. */
    async look(rows, rowsAt) {
      if (!active) return;
      await pool(all.filter((c) => !launches.has(c.id)), (c) => step(c, rows, rowsAt).catch((error) => log("check", error.message))); // the next look tries again
      // Whoever came late, or belongs to an attempt that was given up. Agents of another world are none of this one's business.
      for (const row of rows.values()) {
        const label = row.labels["civ.check"], c = label && !row.archived && all.find((c) => label.startsWith(c.id + "-"));
        if (c && !launches.has(c.id) && !(isOpen(c) && c.state !== "waiting" && label === labelOf(c))) await paseo.archive(row.id).catch((error) => log("check", error.message));
      }
      const over = (c) => !isOpen(c) && c.cleared && (c.told || c.state !== "done" || !subject(c)) && now() - (c.startedAt ?? c.askedAt) > START_MS;
      const kept = all.filter((c, n) => !over(c) || (c.state !== "dropped" && subject(c) && all.slice(n + 1).filter((o) => isAbout(o, c) && o.state !== "dropped").length < KEPT));
      if (kept.length < all.length) all.splice(0, Infinity, ...kept);
    },
    /** The latest one, for the page, or null. */
    view(of) {
      const c = all.findLast((c) => isAbout(c, { advisorId: of.advisorId ?? null, townId: of.townId ?? null }) && c.state !== "dropped");
      return c ? { id: c.id, state: isOpen(c) ? "running" : c.state, at: c.endedAt ?? c.askedAt, verdict: c.verdict, count: c.findings.length, why: isOpen(c) ? null : c.why } : null;
    },
    /** What is too long for the state. */
    details(id) {
      const c = all.find((c) => c.id === id) ?? refuse("That check is gone", 404);
      return { findings: c.findings, tried: c.tried ?? null, notChecked: c.notChecked ?? null, model: nameOf(c.model) };
    },
    actions: {
      "rules/check"({ advisorId, townId }) {
        const of = advisorId ? { advisorId } : { townId };
        if (!active) refuse("This is a copy of a world. It starts no checks");
        if (!subject(of)) refuse(advisorId ? "That advisor no longer exists" : "That town no longer exists", 404);
        if (all.some((c) => isAbout(c, of) && isOpen(c))) refuse("These rules are being checked already", 409);
        begin(of, "player");
      },
    },
    start() {
      if (moved) for (const c of all) {
        c.told = true; // it may have been told after the backup
        const it = isOpen(c) && subject(c);
        if (it) fail(c, it, "a backup was put back before it ended");
      }
    },
  };
}
