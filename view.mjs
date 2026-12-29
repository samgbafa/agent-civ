// The state as the page gets it, see docs/CONTRACT.md. It only reads. A new field goes in here, on a line of its own.
import { basename } from "node:path";
import { isNote } from "./advisors.mjs";
import { letterOf } from "./elsewhere.mjs";
import { forbidden } from "./advising.mjs";
import { viewAway } from "./failover.mjs";
import { backupsOf } from "./model-policy.mjs";
import { MAX_FILES } from "./public/files.js";
import { MAX_WORKERS } from "./public/world.js";
import { MAX_SIZE } from "./uploads.mjs";

/** s: the world. attention: see calls.mjs. The rest is what game.mjs knows of it. */
export function openView({
  s,
  now,
  world,
  regions,
  models,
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
}) {
  /** What the page needs to show what is new. `more`: unread messages that are not the report. news: those that stand on no card. answered: the player has written since. */
  const reading = (lead) => ({
    read: lead.read?.key ?? null, unread: unread(lead), news: (lead.spoken ?? []).filter((key) => isUnread(lead, key) && !isShownOnCard(lead, key)).length, more: unread(lead) - isUnread(lead, lead.reportKey),
    answered: Boolean(lead.heard && lead.owesReport && lead.reportKey === lead.owedAfter),
  });

  /** A governor or an advisor, as the page sees them. */
  const viewLead = (lead) => {
    const { id, name, face, title, provider, updatedAt, permissions, report, reportKey = null, reportAt = null } = lead, letter = report ? letterOf(lead) : null;
    return { id, name, face, title, provider, ...standing(lead), updatedAt, permissions, report, reportKey, reportAt, ...stirredAt(lead), plan: planOf(lead), ...reading(lead),
      // Pages from before the inbox read a plan in the report, so that stays whole.
      ...((letter?.cards.length > 0 || letter?.writing) && { letter: { ...letter, cards: letter.cards.map((c) => ({ ...c, id: cardOf(id, reportKey, c) })) } }) };
  };

  /** Who holds an office and on which model, and whether that can change: the same for a town and for the chancellor. block: why it cannot now, or null. */
  function viewOffice(t, team, block) {
    const offer = offeredModel(t);
    return {
      model: t.model, backupModels: backupsOf(t),
      formerGovernors: t.formerGovernors ?? [],
      handover: t.handover ? { name: t.handover.person.name, model: model(t.handover.model), retiring: t.handover.phase === "retire" } : null,
      handoverError: t.handoverError ?? null,
      canReplaceGovernor: !t.handover && !block,
      handoverBlock: block,
      handoverAsks: t.handover || block ? null : handoverAsks(t, team),
      heartbeats: heartbeatsOf(t.governor.id),
      modelOffer: offer?.model ?? null,
      modelOfferUnknown: offer?.unknown ?? false,
      modelMovingTo: t.modelMove?.to ?? null,
      modelMoveError: t.governor.modelMoveError ?? null,
      avoided: (t.governor.avoid ?? []).map((one) => one.model),
      modelChoices: models.map((m) => m.id).filter((id) => !t.profile || !forbidden(t.profile, id)),
      ...viewAway(t, { model: t.governor.model ?? t.model, since: t.governor.modelSince ?? t.founded, now: now() }),
      governor: {
        ...viewLead(t.governor),
        reportPlan: t.governor.reportPlan ?? null,
        model: t.governor.model ?? t.model,
        modelSince: t.governor.modelSince ?? t.founded,
        ...(t.governor.waits && { waits: t.governor.waits }),
        modelReason: byMachine(t) ? "OMP's own list on this machine chose it, probably at a usage limit." : t.governor.modelReason ?? null,
        outsideModelPolicy: isOutside(t),
        machineModels: !t.governor.ownList && t.model.startsWith("omp/"),
      },
    };
  }

  function viewFind({ founding: t, ...f }) {
    if (!t) return f;
    const retry = Boolean(t.opening.error) && !launches.has(t.id) && !abandoning.has(t.id);
    return { ...f, founding: {
      id: t.id, name: t.name, governor: t.governor.name, face: t.governor.face, attempt: t.opening.attempt, error: foundingIssue(t),
      ready: Boolean(t.governor.id), starting: !t.governor.id && !t.opening.error, retry, draft: retry ? draftOf(t) : null,
    } };
  }

  return function view({ online, unsaved }) {
    const statuses = new Map(everyone().map((a) => [a.id, a.status])), isAtWork = (id) => ["starting", "working"].includes(statuses.get(id));
    return {
      land: world.land,
      turn: s.turn,
      turnAt: s.turnAt,
      now: now(),
      online,
      unsaved,
      explored: s.explored,
      towns: s.towns.map((t) => {
        const team = workers(t);
        return {
          id: t.id, name: t.name, charter: t.charter, q: t.q, r: t.r, color: t.color, regions: t.regions,
          workspaceId: t.workspaceId, founded: t.founded, ...viewOffice(t, team, handoverBlock(t, team)),
          workers: team.map((a) => ({
            id: a.id, title: a.title, kind: a.kind, q: a.q, r: a.r, provider: a.provider, ...standing(a),
            startedAt: a.startedAt, updatedAt: a.updatedAt, ...stirredAt(a), permissions: a.permissions,
            ...(a.waits && { waits: a.waits }), ...(isLost(a) && { lost: true }),
          })),
          improvements: t.improvements.map(({ built, ...i }) => ({ ...i, ...(i.status === "building" && team.some((a) => a.id === i.workerId && (a.waits || isLost(a))) && { rests: true }) })),
          capacity: { used: team.length, max: MAX_WORKERS },
          laws: t.laws,
          notes: t.notes ?? null,
          check: checks.view({ townId: t.id }),
          ...(t.preparedDate && { prepared: true }),
          ...(t.foundingNotice && { foundingNotice: t.foundingNotice }),
        };
      }),
      finds: s.finds.some((f) => f.founding) ? s.finds.map(viewFind) : s.finds,
      chancellor: chancellor.seats().map((c) => ({
        id: c.id, founded: c.founded, summary: c.profile.summary, neverOnClaude: Boolean(c.profile.neverOnClaude), failure: c.failure ?? null, laws: c.laws,
        profileOf: basename(c.profile.folder), // another one for every change, so that the page reads it again
        capital: c.capital ?? null, directed: directions.sum(), pinned: !c.unpinned,
        ...viewOffice(c, [], officeBlock(c)),
      }))[0] ?? null,
      advisors: advisors.active().map((a) => ({ ...advisors.view(a, viewLead(a.agent)), check: checks.view({ advisorId: a.id }) })),
      units: s.units.map(({ asleep, failure, founding, workspaceId, agent, leaving, ...u }) => ({
        ...u,
        agent: agent && {
          id: agent.id, title: agent.title, provider: agent.provider, ...standing(agent), updatedAt: agent.updatedAt,
          permissions: agent.permissions, report: agent.report ?? null, reportKey: agent.reportKey ?? null, reportAt: agent.reportAt ?? null, ...stirredAt(agent),
          ...reading(agent),
        },
        founding: founding && {
          id: founding.id, name: founding.name, charter: founding.charter, regions: founding.regions, ...standing(founding.governor),
          governor: founding.governor.name, face: founding.governor.face, provider: founding.governor.provider,
        },
      })),
      trades: s.trades,
      cities: cities.view(),
      attention: attention(),
      messages: replies.view().filter((m) => !isNote(m.id) || m.state === "old")
        .map((m) => ({ ...m, name: addressee(m), ...(m.body?.note && { body: { prompt: m.body.note.text } }) })),
      regions,
      models,
      hands: hands.notes(),
      pins: pins.list(),
      approvals: approvals.view({ fate: messages.told, busy: isAtWork }).map((r) => ({ ...r, vote: votes.of(r.id) })),
      pasting: approvals.pasting(),
      decisions: desk.view({
        fate: messages.told,
        card: mirror?.card,
        from: speaker,
        busy: isAtWork,
        hears: (id) => ![undefined, "gone"].includes(statuses.get(id)),
        background: (d) => ({ title: d.background, id: reports.named(d.background, d)?.id ?? null }),
      }).map((d) => Object.assign(d, { vote: votes.of(d.id, d.terms) })),
      votes: true,
      comments: true,
      requestComments: true,
      grouped: true,
      timedLater: true,
      reports: reports.view({
        fate: messages.told,
        from: speaker,
        busy: isAtWork,
        to: listenerTo,
        asks: (r) => s.decisions.filter((d) => d.background && reports.named(d.background, d) === r).map(({ id, question }) => ({ id, question })),
      }).map((r) => Object.assign(r, { vote: votes.of(r.id, r.version) })),
      research: research.view({ fate: messages.told, busy: isAtWork }),
      feed: mirror?.view() ?? null,
      uploads: { size: MAX_SIZE, count: MAX_FILES, dir: uploads.dir },
    };
  };
}
