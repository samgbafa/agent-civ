// Plays the server's part for /?demo, in memory. /?demo=new starts from nothing.
import { SAID, demoState } from "/demo.js";
import { demoAdvisors } from "/demo-advisors.js";
import { demoChancellor } from "/demo-chancellor.js";
import { demoParted } from "/demo-decisions.js";
import { demoChecks } from "/demo-checks.js";
import { MAX_WORKERS, TOWN_COLORS, buildable, canSettle, disk, findNear, findPath, findPlace, key } from "/world.js";
import { endTurn, revealFind, revealTown, runClock, sendUnit, skipJourney, wakeClock } from "/rules.js";
import { apart, gist } from "/files.js";
import { isShown } from "./said.js";
import { laterLimit } from "./life.js";
import { requestCommentProblem } from "./withheld.js";
import { appoint, sameName } from "/people.js";
import { repin } from "/pins.js";
import { demoHeld } from "/demo-held.js";
import { demoTalk } from "/demo-city.js";
import { demoIdea, demoReport } from "/demo-research.js";
import { reveal } from "./held-text.js";

const BUILD_MS = 16000, STUDY_MS = 24000;
const PLACES = ["Amber Reach", "Fernlight Hollow", "Tidewatch", "Copper Fen", "Larkrise", "Greyfell"];
const NOBODY = "This is a demo world, so nobody really looked this up.";
const REPORT = "Yes. Every browser we support can do it, and recovery is the part that needs design.\n\n## What I found\n\n- Passkeys work in Chrome, Safari and Firefox without an extension.\n- The session code expects a wallet signature in `src/session.ts`, in one place.\n- People who lose every device need a second way in. Most products use an emailed code.\n\n## First buildings\n\n1. Sign in with a passkey, end to end, behind a flag\n2. Recovery with an emailed code\n3. A page that shows and removes devices\n\n## Still unknown\n\nHow many people use a shared computer.";

export function demoServer(world, fresh) {
  const s = demoState(Date.now(), world);
  const talks = new Map();
  const due = new Map(); // worker id -> when it finishes
  const sinceFounding = new Map();
  let serial = 0;
  const id = (kind) => kind + "-demo-" + ++serial;
  const town = (tid) => s.towns.find((t) => t.id === tid) || fail("That town is gone");
  const unit = (uid) => s.units.find((u) => u.id === uid) || fail("That unit is gone");
  const fail = (message) => { throw Object.assign(Error(message), { status: 409 }); };
  const calm = (test) => { s.attention = s.attention.filter((a) => !test(a)); };
  const call = (item) => s.attention.push({ id: id("call"), at: Date.now(), ...item });
  const urgency = ["permission", "error", "report", "unit"];
  const report = (t, text) => {
    const { key, at } = says(t.governor.id, text);
    Object.assign(t.governor, { report: text, reportKey: key, reportAt: at, answered: false });
  };
  const decision = (did) => s.decisions.find((d) => d.id === did) || fail("That decision is gone");
  /** An answer is on its way for a moment, as in the real world. */
  const deliver = (d) => {
    d.answer.delivery = "waiting";
    setTimeout(() => { if (d.answer) d.answer.delivery = "delivered"; }, 1500);
  };
  const governors = () => s.towns.map((t) => t.governor), others = () => [...governors(), ...s.advisors, ...(s.chancellor ? [s.chancellor.governor] : [])];
  const person = (aid) => {
    for (const t of s.towns) {
      if (t.governor.id === aid) return { agent: t.governor, town: t };
      const agent = t.workers.find((w) => w.id === aid);
      if (agent) return { agent, town: t };
    }
    const scout = s.units.find((u) => u.agent?.id === aid);
    if (scout) return { agent: scout.agent, unit: scout };
    if (s.chancellor?.governor.id === aid) return { agent: s.chancellor.governor, chancellor: s.chancellor };
    const advisor = council.find(aid);
    if (advisor) return { agent: advisor.agent, advisor };
    return fail("That agent has gone home");
  };
  const line = (role, text, more) => ({ key: id("line"), at: Date.now(), role, text, ...more });
  /** An agent, or the player, says something. */
  const says = (aid, text, role = "assistant") => {
    const said = line(role, text);
    talk(aid).push(said);
    return said;
  };
  const before = (aid) => SAID[aid]?.map(([minutes, who, text], n) => ({
    key: `${aid}:${n}`, at: Date.now() - minutes * 60000, role: who === "assistant" ? who : "user", text, ...(who.startsWith("town-") && { from: { town: who, name: town(who).governor.name } }), ...(who === "chancellor" && { from: { town: null, chancellor: true, name: "Merrick" }, direction: { n: 1, by: "Merrick" } }),
  }));
  const talk = (aid) => {
    if (!talks.has(aid) && before(aid)?.length) talks.set(aid, before(aid));
    if (!talks.has(aid)) {
      const { agent, town: t, unit: scout, chancellor: c } = person(aid);
      talks.set(aid, c ? [] : scout
        ? [
            line("user", scout.study?.question || agent.title),
            line("assistant", "On my way. I am reading the code first, then what others have written about this."),
          ]
        : agent === t.governor
        ? [
            line("user", "You are " + t.governor.name + ", the governor of " + t.name + ", a town in Agent Civ. " + t.charter + "."),
          ]
        : [
            line("user", agent.title),
            line("assistant", "Started. I read the current code first:\n\n```\nsrc/client.ts\nsrc/session.ts\n```\n\nThe change is small. I am writing the test before I touch `session.ts`."),
          ]);
    }
    return talks.get(aid);
  };

  if (fresh) {
    Object.assign(s, { turn: 1, chancellor: null, towns: [], finds: [], research: [], cities: [], pins: [], trades: [], attention: [], messages: [], decisions: [], feed: { ...s.feed, stray: [] }, explored: disk(world.start.q, world.start.r, 6).map(([q, r]) => key(q, r)).filter((k) => world.tiles.has(k)) });
    s.units = s.units.slice(0, 2);
    const [settler, scout] = s.units;
    const camp = disk(world.start.q, world.start.r, 1).find(([q, r]) => findPath(world, world.start, { q, r })?.length === 2);
    Object.assign(settler, world.start, { fromTown: null, color: TOWN_COLORS[0] });
    Object.assign(scout, { q: camp[0], r: camp[1], fromTown: null, color: TOWN_COLORS[0], exploring: false, study: null, agent: null });
    call({ type: "unit", unitId: settler.id, title: "Your settlers are waiting", detail: "Found your first town" });
  }
  const council = demoAdvisors({ s, talks, says, fail, call, calm, id }, fresh);
  const checks = demoChecks({ s, fail }, fresh);
  const chief = demoChancellor({ s, says, fail, calm, id, others });
  s.towns.flatMap((t) => t.workers).forEach((w, n) => w.status === "working" && due.set(w.id, Date.now() + 30000 + n * 19000));
  for (const u of s.units) if (u.study) due.set(u.id, Date.now() + 50000);
  const reports = new Map(); // town id -> the find it stands on

  const promised = () => s.units.filter((x) => x.founding).map((x) => ({ name: x.founding.name, ...(x.plan?.at(-1) || { q: x.q, r: x.r }) }));
  function discover(u, now) {
    const place = findPlace(world, [...s.towns, ...promised()], s.finds, s.explored, u);
    if (!place) return;
    const find = {
      id: u.study.id, unitId: u.id, question: u.study.question, at: now, ...place,
      name: PLACES[serial++ % PLACES.length], purpose: "Whatever comes of the question: " + u.study.question.slice(0, 120), regions: [],
      summary: NOBODY,
    };
    s.finds.push(find);
    revealFind(world, s, find);
    due.delete(u.id);
    const { text, key, at } = says(u.agent.id, "I found it. My notes are on the map as **" + find.name + "**.");
    Object.assign(u.agent, { report: text, reportKey: key, reportAt: at });
    Object.assign(u, { study: null, exploring: false, plan: null, told: true });
    u.agent.status = "idle";
    sendUnit(world, u, place);
    call({ type: "report", findId: find.id, title: "A scout has found " + find.name, detail: find.summary });
  }

  function staff(t, job, now) {
    const worker = {
      id: id("worker"), title: job.title, kind: job.kind, q: job.q, r: job.r, provider: t.governor.provider,
      startedAt: now, status: "working", updatedAt: new Date(now).toISOString(), permissions: [],
    };
    t.workers.push(worker);
    Object.assign(job, { status: "building", workerId: worker.id });
    due.set(worker.id, now + BUILD_MS + findPath(world, t, job).length * 3000);
  }
  function finish(t, worker, now) {
    t.workers = t.workers.filter((w) => w !== worker);
    due.delete(worker.id);
    const job = t.improvements.find((i) => i.workerId === worker.id);
    Object.assign(job, { status: "done", at: now, workerId: null });
    const text = "**" + job.title + "** is finished and stands at the edge of town.\n\n" + (t.workers.length ? t.workers.length + " still out working." : "Everyone is home. What should we build next?");
    report(t, text);
    calm((a) => a.type === "report" && a.townId === t.id);
    call({ type: "report", townId: t.id, agentId: t.governor.id, title: t.name + " has a report", detail: job.title + " is finished" });
    const other = s.towns.filter((o) => o !== t)[serial % Math.max(1, s.towns.length - 1)];
    if (other) s.trades.push({ id: id("trade"), from: t.id, to: other.id, at: now, text: job.title + " is done here. You can build on it." });
  }
  function settle(u, now) {
    const f = u.founding;
    const t = {
      id: f.id, name: f.name, charter: f.charter, q: u.q, r: u.r, color: TOWN_COLORS[s.towns.length % TOWN_COLORS.length],
      regions: f.regions, laws: [], notes: reports.get(f.id) ?? null, workspaceId: "demo", founded: now,
      governor: { id: "gov-" + f.id, title: "Governor of " + f.name, provider: "Opus 5.6", status: "idle", updatedAt: new Date(now).toISOString(), permissions: [] },
      workers: [], improvements: [], capacity: { used: 0, max: MAX_WORKERS },
    };
    if (f.governor) Object.assign(t.governor, { name: f.governor, face: f.face, model: f.model, modelSince: now, provider: s.models.find((m) => m.id === f.model)?.name ?? t.governor.provider });
    t.model = f.model ?? s.models[0].id;
    t.backupModels = f.backupModels ?? [];
    appoint(t.governor, others(), t.id);
    s.towns.push(t);
    s.units = s.units.filter((x) => x !== u);
    revealTown(world, s, t);
    report(t, "We have arrived. I read the region on the way and I am ready for our first order.");
    call({ type: "report", townId: t.id, agentId: t.governor.id, title: t.name + " has a report", detail: "Ready for its first order" });
  }
  function live(now) {
    runClock(world, s, now);
    council.live(now);
    for (const u of s.units) if (u.study && u.agent.status === "working" && now > due.get(u.id)) discover(u, now);
    for (const u of [...s.units])
      if (u.founding && !u.plan && now > u.movedAt + (u.path ? u.moveMs : 0) && now > sinceFounding.get(u.id) + 2500) settle(u, now);
      else if (!u.founding && !u.study && !u.plan && !u.exploring && u.path && !u.told) {
        u.told = true;
        call({ type: "unit", unitId: u.id, title: "A " + u.type + " needs orders", detail: "Arrived" });
      }
    for (const t of s.towns) {
      for (const w of [...t.workers]) if (w.status === "working" && now > due.get(w.id)) finish(t, w, now);
      for (const i of t.improvements)
        if (i.status === "planned" && now - i.at > 2500) staff(t, i, now);
      t.capacity.used = t.workers.length;
      if (!t.governor.permissions.length && t.governor.status !== "waiting") t.governor.status = t.workers.length ? "working" : "idle";
    }
    s.attention.sort((a, b) => urgency.indexOf(a.type) - urgency.indexOf(b.type) || a.at - b.at);
    s.now = now;
  }
  const depart = (u, now) => {
    wakeClock(s, now);
    calm((a) => a.unitId === u.id);
    u.told = false;
  };
  for (const u of s.units) if (u.founding) sinceFounding.set(u.id, Date.now());

  const actions = {
    ...council.actions,
    ...checks.actions,
    ...chief.actions,
    train({ townId, type }, now) {
      const t = town(townId);
      if (type === "scout" && s.units.filter((u) => u.type === "scout" && u.fromTown === t.id && !u.exploring && !u.plan).length >= 2) fail("Two scouts already wait in " + t.name);
      const camp = buildable(world, s.towns, t).find((c) => !s.units.some((u) => u.q === c.q && u.r === c.r)) || t;
      const u = { id: id(type), type, fromTown: t.id, color: t.color, q: camp.q, r: camp.r, path: null, movedAt: now, moveMs: 4000, plan: null, exploring: false, founding: null };
      s.units.push(u);
      call({ type: "unit", unitId: u.id, title: "A " + type + " needs orders", detail: "Trained in " + t.name });
      return { id: u.id };
    },
    "unit/move"({ id: uid, q, r }, now) {
      const u = unit(uid);
      depart(u, now);
      if (!sendUnit(world, u, { q, r })) fail("There is no way to get there");
    },
    "unit/explore"({ id: uid, on }, now) {
      const u = unit(uid);
      depart(u, now);
      Object.assign(u, { exploring: on, plan: null, stuck: false });
    },
    "unit/research"({ id: uid, question }, now) {
      const u = unit(uid);
      depart(u, now);
      const study = { id: id("find"), question, askedAt: now };
      if (u.agent) says(u.agent.id, question, "user");
      Object.assign(u, { study, stuck: false, exploring: u.exploring || !u.plan });
      u.agent ||= { id: id("scout-agent"), title: "Scout: " + question.slice(0, 80), provider: "Opus 5.6", permissions: [] };
      Object.assign(u.agent, { status: "working", updatedAt: new Date(now).toISOString() });
      due.set(u.id, now + STUDY_MS);
    },
    "find/discard"({ id: fid }) {
      s.finds = s.finds.filter((f) => f.id !== fid);
      calm((a) => a.findId === fid);
    },
    "unit/skip"({ id: uid }, now) { skipJourney(world, s, unit(uid), now); },
    "unit/disband"({ id: uid }) {
      const gone = unit(uid);
      s.units = s.units.filter((u) => u !== gone);
      calm((a) => a.unitId === uid);
    },
    found({ id: uid, q, r, name, charter, regions, governorName, face, model, backupModels }, now) {
      const u = unit(uid);
      const can = canSettle(world, [...s.towns, ...promised()], { q, r });
      if (!can.ok) fail(can.reason);
      depart(u, now);
      if (!sendUnit(world, u, { q, r })) fail("There is no way to get there");
      if (u.plan.length < 2) u.plan = null;
      const people = [...others(), ...s.units.flatMap((o) => o.founding ? [{ name: o.founding.governor, face: o.founding.face }] : [])];
      if (people.some((g) => sameName(g.name, governorName))) fail("Somebody else is called " + governorName + " already");
      const governor = { name: governorName, face };
      appoint(governor, people, name);
      u.founding = { id: id("town"), name, charter, regions, status: "working", governor: governor.name, face: governor.face, model, backupModels };
      const find = findNear(s.finds, { q, r });
      if (find) {
        reports.set(u.founding.id, find.id);
        actions["find/discard"](find);
      }
      sinceFounding.set(u.id, now);
      return { townId: u.founding.id };
    },
    "model/choose"({ agentId, model }) {
      const t = [...s.towns, s.chancellor].find((t) => t?.governor.id === agentId) ?? fail("Look again who that is");
      const settle = () => {
        const g = t.governor, away = model === t.model ? null : { model, since: Date.now(), until: null, chosen: true, held: false };
        Object.assign(t, { modelWish: null, choice: away && model, away });
        Object.assign(g, { model, provider: s.models.find((m) => m.id === model).name, modelSince: Date.now(), modelReason: away && "The player chose this listed backup." });
      };
      if (!(t.backupModels ??= []).includes(model) && model !== t.model) t.backupModels.push(model);
      if (t.governor.model === model) return settle();
      t.modelWish = { model, at: Date.now(), error: null };
      setTimeout(() => t.modelWish?.model === model && settle(), t.governor.status === "working" ? 8000 : 1500);
    },
    "governor/backups"({ townId, backupModels }) {
      town(townId).backupModels = backupModels;
    },
    "governor/replace"({ townId, agentId, name, face, model, backupModels, temporary }, now) {
      const t = town(townId), old = t.governor, provider = s.models.find((m) => m.id === model)?.name;
      if (t.workers.length) fail("Wait for the town's workers to finish before changing governor");
      if (old.id !== agentId || !provider) fail("Look at the town and choose a model again");
      if (others().some((g) => g !== old && sameName(g.name, name))) fail("Somebody else is called " + name + " already");
      (t.formerGovernors ??= []).push({ id: old.id, name: old.name, face: old.face, provider: old.provider });
      if (temporary) ({ name, face } = old);
      t.governor = { id: id("gov"), name, face, title: name, provider, status: "idle", updatedAt: new Date(now).toISOString(), permissions: [],
        model, modelSince: now, modelReason: temporary && model !== t.model ? "The player chose this backup." : null };
      if (!temporary) Object.assign(t, { model, backupModels: backupModels ?? [] });
      for (const d of s.decisions) if (d.agentId === old.id) Object.assign(d, { agentId: t.governor.id, former: d.former ?? old.name, ...(d.kind === "plan" && d.state === "open" && { options: [] }) });
      calm((a) => a.agentId === old.id);
      report(t, "I have read the handover and am ready for your orders.");
    },
    "town/rename"({ townId, name }) {
      const t = town(townId);
      if (s.towns.some((o) => o !== t && sameName(o.name, name))) fail("You already have a town called " + name);
      t.name = name;
    },
    "governor/rename"({ townId, name, face }) {
      const { governor } = town(townId);
      if (others().some((g) => g !== governor && sameName(g.name, name))) fail("Somebody else is called " + name + " already");
      Object.assign(governor, { name, face });
    },
    "research/read"({ id: rid, seen }) { s.research.find((r) => r.id === rid).isNew = seen < s.research.find((r) => r.id === rid).news; },
    send({ agentId, prompt, research }, now) {
      const { agent, town: t, advisor, chancellor } = person(agentId);
      for (const d of s.decisions) if (d.agentId === agentId && d.state === "open" && d.kind !== "permission") d.wroteAt = now;
      if (chancellor || (t && agent === t.governor)) agent.answered = true;
      if (chancellor) setTimeout(() => chief.pass(prompt), 1500);
      says(agentId, prompt, "user");
      if (research) s.research.push(demoIdea(t, prompt, now, id("asked")));
      if (advisor) return council.heard(advisor, prompt);
      if (agent.status === "waiting" && !agent.permissions.length) {
        agent.status = "working";
        due.set(agentId, Date.now() + BUILD_MS);
      }
      const answer = "Heard. This is a demo world, so nobody real is thinking about it, but in your own civilization this is where the answer appears.";
      setTimeout(() => (t && agent === t.governor ? report(t, answer) : says(agentId, answer)), 1500);
    },
    cancel({ agentId, pause }) {
      const { agent } = person(agentId);
      if (agent.status === "held") return void (agent.status = "paused");
      if (pause) throw new Error("It no longer stands at its usage limit, so nothing was paused.");
      agent.status = "idle";
      says(agentId, "Stopped. Send a message when I should go on.");
    },
    permission({ agentId, requestId, allow }) {
      const { agent } = person(agentId);
      agent.permissions = agent.permissions.filter((p) => p.id !== requestId);
      agent.status = "working";
      calm((a) => a.type === "permission" && a.agentId === agentId);
      for (const d of s.decisions) if (d.kind === "permission" && d.agentId === agentId && d.state === "open") Object.assign(d, { state: "answered", closedAt: Date.now(), answer: { option: allow ? "allow" : "deny", text: null, via: "map", at: Date.now(), changed: false, messageId: null, delivery: "delivered" } });
      says(agentId, allow ? "Thank you. I ran it and the branch is up." : "Understood. I will find another way.");
    },
    "decision/answer"({ decisions: [{ id: did, option = null, text = null, change }], messageId = null, voices }, now) {
      const d = decision(did), before = d.answer;
      if (d.state !== "open" && !change) fail("That is settled already");
      Object.assign(d, { state: "answered", closedAt: now, answer: { option, text, via: "map", at: now, changed: Boolean(before), messageId, delivery: "delivered" } });
      if (d.kind === "permission") return actions.permission({ agentId: d.agentId, requestId: person(d.agentId).agent.permissions[0]?.id, allow: option === "allow" });
      deliver(d);
      if (d.advisorId) council.decided(d, option);
      const { words, files } = apart(text ?? ""), { agent, town: t } = person(d.agentId), label = d.options.find((o) => o.id === option)?.label;
      Object.assign(says(d.agentId, [label, words].filter(Boolean).join(". "), "user"), { mark: messageId, ...(files.length && { files }) });
      if (t && agent === t.governor) agent.answered = true;
      if (voices) s.messages.push({ id: messageId, path: "send", to: d.agentId, name: "", town: t?.id ?? null, at: now, state: "delivered", body: null, reason: null, voices, words });
      if (d.advisorId) return;
      const thanks = before ? "Understood, I will do it that way instead." : "Thank you. I go on with that.";
      setTimeout(() => (t && agent === t.governor ? report(t, thanks) : says(d.agentId, thanks)), 2500);
    },
    "decision/later"({ id, delay }, now) {
      const d = decision(id), limit = laterLimit(d, now);
      if (limit == null || !Number.isSafeInteger(delay) || delay < 1 || now + delay > limit) fail("Choose an earlier time to bring this card back");
      d.laterUntil = now + delay;
    },
    "decision/now"({ id }) { delete decision(id).laterUntil; },
    "card/vote"({ id, mark, why, words }) { [...s.decisions, ...(s.reports ?? []), ...s.approvals].find((c) => c.id === id).vote = mark ? { mark, why, words } : null; },
    "decision/comment"({ id: did, text, messageId }, now) {
      const request = s.approvals.find((r) => r.id === did), d = request ?? s.research.find((r) => r.id === did) ?? decision(did);
      const { words, files } = apart(text), it = { id: messageId, mine: true, text, at: now, state: "delivered", reading: true };
      const problem = request && requestCommentProblem(words);
      if (problem) fail(problem);
      d.talk = [...(d.talk ?? []), it];
      Object.assign(says(request?.agent.now ?? d.agentId, words, "user"), { mark: messageId, ...(files.length && { files }) });
      setTimeout(() => {
        delete it.reading;
        const { id: key, at } = { id: id("reply"), at: Date.now() };
        d.talk = [...d.talk, { id: key, mine: false, at, text: "Good point. This is a demo world, so nobody real looks into it. In your own civilization the agent answers here, and writes the card anew when that changes what it asks." }];
      }, 3500);
    },
    async "approvals/key"() { // a key that nobody holds
      const { ml_kem768 } = await import("/vendor/ml-kem.js"), pair = await crypto.subtle.generateKey("X25519", true, ["deriveBits"]);
      const text = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
      return { networkId: "demo", keyPath: "demo", keyVersion: 1, x25519: text(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))), kem: text(ml_kem768.keygen().publicKey), place: "demo" };
    },
    "approvals/save"({ id }, now) {
      const r = s.approvals.find((r) => r.id === id);
      Object.assign(r, { saved: { at: now, by: r.agent.name }, found: { is: "here", folders: [] }, life: { phase: "open", can: ["allow", "deny"] } });
      s.pasting.added.push({ name: r.name, scope: r.scope, at: now, by: "Lantern" });
      return { existed: false };
    },
    "approvals/code"({ id }, now) { Object.assign(s.approvals.find((r) => r.id === id), { state: "granted", settledAt: now, expiresAt: now + 30 * 86400000, life: { phase: "settled", can: [] } }); },
    "approvals/open"({ id, scope }, now) { // takes as long as the real one, and leads to OpenKey's own page
      const r = s.approvals.find((r) => r.id === id);
      Object.assign(r, { state: "open", until: now + 900_000, problem: null, ...(r.kind === "secret" && scope !== r.scope && { chosen: { scope } }) });
      return new Promise((done) => setTimeout(done, 1200, { url: "https://openkey.so/", until: now + 900_000 }));
    },
    "approvals/end"({ id }, now) { if (id === "vault") Object.assign(s.pasting, { state: "none", expiresAt: null }); else Object.assign(s.approvals.find((r) => r.id === id), { state: "ended", by: "map", settledAt: now, life: null }); },
    "approvals/again"({ id }) { Object.assign(s.approvals.find((r) => r.id === id), { state: "waiting", by: null, settledAt: null, life: null }); },
    "approvals/deny"({ id }, now) { Object.assign(s.approvals.find((r) => r.id === id), { state: "declined", by: "map", settledAt: now, life: null }); },
    "decision/dismiss"({ id: did }, now) { Object.assign(decision(did), { state: "withdrawn", reason: "You put it aside", closedAt: now }); },
    "feed/ack"({ id: rid }) { s.feed.stray = s.feed.stray.filter((r) => r.id !== rid); },
    "message/drop"({ id: mid }, now) {
      const d = s.decisions.find((d) => d.answer?.messageId === mid);
      if (!d || d.answer.delivery === "delivered") return { state: "delivered" };
      Object.assign(d, { answer: null }, d.reason ? { state: "withdrawn", closedAt: now } : { state: "open", closedAt: null });
      s.messages = s.messages.filter((m) => m.id !== mid);
      return { state: "dropped" };
    },
    "message/again"({ id: mid }) {
      const d = s.decisions.find((d) => d.answer?.messageId === mid);
      if (d) deliver(d);
    },
    ack({ id: aid }) {
      calm((a) => a.id === aid);
    },
    read({ agentId, key }) {
      const { agent } = person(agentId);
      agent.read = key;
      if (key === agent.reportKey) calm((a) => a.type === "report" && a.agentId === agentId);
    },
    pin(change) { change.id === s.chancellor?.id ? s.chancellor.pinned = change.on : s.pins = repin(s.pins, change); },
    turn(_, now) { endTurn(world, s, now); },
    abandon({ townId }) {
      const wagon = s.units.find((u) => u.founding?.id === townId);
      if (wagon) return void Object.assign(wagon, { founding: null, plan: null, path: null });
      s.towns = s.towns.filter((t) => t !== town(townId));
      calm((a) => a.townId === townId);
      s.decisions = s.decisions.filter((d) => d.townId !== townId);
      s.trades = s.trades.filter((t) => t.from !== townId && t.to !== townId);
      for (const u of s.units) if (u.fromTown === townId) u.fromTown = null;
    },
  };

  // Feedback that was held back. Its texts are in no state, as in the real world.
  s.held = true;
  for (const r of s.approvals ?? []) r.talk = [];
  const waiting = fresh ? [] : demoHeld().map((it, n) => ({ ...it, heldAt: Date.parse(it.heldAt), sha256: String(n).padStart(64, "0") }));
  const held = {
    async list() {
      const t = s.towns.at(-1);
      return { state: fresh ? "none" : "ok", items: waiting.map(({ id, hold, kind, heldAt }) => ({ id, hold, kind, heldAt })), odd: 0, to: t ? { id: t.governor.id, name: t.governor.name, town: t.id } : null };
    },
    async show({ id }) {
      await new Promise((done) => setTimeout(done, 200));
      const it = waiting.find((it) => it.id === id);
      return it ? { state: "ok", why: reveal(it.text).why, codes: reveal(it.text).codes, ...it } : { state: "gone" };
    },
  };
  actions["held/decide"] = ({ id, decision, text }, now) => {
    const at = waiting.findIndex((it) => it.id === id);
    if (at < 0) return { outcome: "decided" };
    waiting.splice(at, 1);
    if (text) actions.send({ agentId: s.towns.at(-1).governor.id, prompt: `Held-back feedback ${id}. My decision: ${decision}.\n\n${text}` }, now);
    return { outcome: "done" };
  };

  // What a city state wrote is in no state either.
  const opened = Date.now();
  const cities = {
    async read() {
      await new Promise((done) => setTimeout(done, 200));
      return demoTalk(s.towns, opened);
    },
    async seen({ id: cid }) {
      s.cities.find((c) => c.id === cid).news = 0;
      return {};
    },
  };

  // Attached files stay in the page.
  const files = new Map(); // id -> { size, parts, url }
  const come = (f) => ({ received: f.received, done: Boolean(f.url), path: f.path, type: f.type });
  const upload = {
    async start({ id: fid, name, size, type }) {
      if (!files.has(fid)) files.set(fid, { size, type, parts: [], received: 0, path: `/demo/uploads/${fid}/${name.replace(/[\s/]+/g, "-")}` });
      return come(files.get(fid));
    },
    async part(fid, _, blob) {
      const f = files.get(fid);
      await new Promise((done) => setTimeout(done, Math.ceil(blob.size / 1e6) * 60));
      f.parts.push(blob);
      f.received += blob.size;
      return come(f);
    },
    async finish({ id: fid }) {
      const f = files.get(fid);
      f.url ??= URL.createObjectURL(new Blob(f.parts, { type: f.type }));
      return come(f);
    },
    async drop({ id: fid }) { files.delete(fid); },
    picture: (fid) => files.get(fid)?.url,
  };

  /** What is new to the player. The server counts it the same way. */
  function count(agent) {
    const spoken = talk(agent.id).filter((m) => m.role === "assistant" && isShown(m.text)).map((m) => m.key), at = spoken.indexOf(agent.read);
    agent.unread = spoken.length - 1 - at;
    agent.more = agent.unread - (spoken.indexOf(agent.reportKey) > at);
  }

  /** Nothing gets lost in here, so a message has arrived as soon as it is sent. */
  function receipt(path, body, id, full) {
    const u = path === "unit/research" && unit(body.id), to = u ? u.agent.id : body.agentId, person = [...(s.chancellor ? [[s.chancellor.governor.id, s.chancellor.governor.name]] : []), ...s.advisors.map((a) => [a.agent.id, a.name]), ...s.towns.map((o) => [o.governor.id, o.governor.name]), ...s.towns.flatMap((o) => o.workers.map((w) => [w.id, w.title]))];
    const words = talk(to).findLast((m) => m.role === "user");
    if (words) Object.assign(words, { mark: id, text: apart(full).words, files: apart(full).files });
    s.messages.push({ id, path, to, name: new Map(person).get(to) ?? "your scout", town: null, at: Date.now(), state: "delivered", body: null, reason: null, voices: body.voices, words: full });
  }

  return {
    state() {
      live(Date.now());
      for (const agent of [...governors(), ...(s.chancellor ? [s.chancellor.governor] : []), ...s.units.flatMap((u) => u.agent ?? []), ...s.advisors.flatMap((a) => (a.agent.id ? [a.agent] : []))]) count(agent);
      for (const town of s.towns) town.canReplaceGovernor = !town.workers.length;
      for (const g of [...governors(), ...(s.chancellor ? [s.chancellor.governor] : [])]) {
        const letter = demoParted(g.report ?? "");
        if (letter.cards) g.letter = letter;
        else delete g.letter;
      }
      return structuredClone(s);
    },
    async post(path, body) {
      await new Promise((done) => setTimeout(done, path === "found" ? 900 : 180));
      if (/^(decision|message|feed|held)\//.test(path)) return { ok: true, ...actions[path](body, Date.now()) };
      const { messageId, age, ...order } = body, field = "question" in order ? "question" : "prompt", full = order[field];
      if (messageId) order[field] = gist(full); // the map only ever names files
      const result = await actions[path](order, Date.now());
      if (messageId) receipt(path, order, messageId, full);
      return { ok: true, ...result };
    },
    upload, held, cities,
    async activity(aid) {
      await new Promise((done) => setTimeout(done, 200));
      return structuredClone(talk(aid)).map((m) => (m.role === "assistant" ? { ...m, ...demoParted(m.text) } : m));
    },
    async advisor(aid) {
      await new Promise((done) => setTimeout(done, 200));
      return structuredClone(council.records(aid));
    },
    async chancellor() {
      await new Promise((done) => setTimeout(done, 200));
      return chief.papers();
    },
    async directions() {
      await new Promise((done) => setTimeout(done, 200));
      return structuredClone(chief.directions());
    },
    async check(cid) {
      await new Promise((done) => setTimeout(done, 200));
      return structuredClone(checks.records(cid));
    },
    async research(rid) {
      await new Promise((done) => setTimeout(done, 200));
      return demoReport(rid);
    },
    async notes(fid) {
      await new Promise((done) => setTimeout(done, 200));
      return { text: fid === "find-0" ? REPORT : NOBODY + " In your own civilization, the scout's answer stands here, with its sources, the first three buildings it suggests, and what it could not settle." };
    },
  };
}
