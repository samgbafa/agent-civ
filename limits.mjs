// Agents that stopped because every account they can use was at its usage limit. The map waits until there is room and then
// tells them to go on. No model runs while they wait.
import { command, paseoOmp } from "./compute.mjs";
import { modelPool as poolOf } from "./public/model-routes.js";
import { stopOf } from "./public/hud/said.js";
import { isCheck, isOpen, noteStop } from "./safety.mjs";
import { digest } from "./text.mjs";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const STEP_MS = MINUTE; // between two agents that share accounts, so that they don't fill the first free one together
const READING_MS = MINUTE; // how long a look at the accounts counts
const SOON_MS = 5 * MINUTE; // omp has tried every account by itself when it gives up, so nothing goes on sooner
const NEON_REFRESH_MS = 10 * MINUTE;
const RELAPSE_MS = 15 * MINUTE; // who stops again within this has not really gone on
const RELAPSES = 5; // in a row. After that the player decides
const LOST_MS = 10 * MINUTE; // who still stands there this long after being told to go on needs the player
const REFUSALS = 3; // in a row, from Paseo
const LONGEST_MS = 14 * DAY;
/** 10, 20, 40 minutes and so on. */
const backoff = (tries) => 10 * MINUTE * 2 ** (tries - 1);

/**
 * What providers write when an account is used up. Nothing else counts: another program's 429, a provider without capacity, or an
 * error that only mentions limits says nothing about the accounts.
 */
const IS_ERROR = /^\s*\[System Error\](?! ?(?!429)[1-5]\d\d\b)/;
const IS_CODED = /\b(?:rate_limit_error|usage_limit_reached)\b/;
const IS_TOLD = new RegExp([
  "\\bresource_exhausted: Reached [^.\\n]{0,60}\\blimit\\b", "\\busage quota has been exhausted\\b", "\\busage limit (?:has been )?reached\\b",
  "\\byou['’]ve (?:hit|reached) your (?:[\\w'’-]+ ){0,4}limit\\b",
].join("|"), "i");
/** Limits of one conversation or one turn, which no waiting changes. "turn on" is advice in Devin's words. */
const IS_OTHER = /\b(?:context|conversation|turns?(?! on\b)|tools?|output|tokens?|messages?|images?|files?|requests?)\b/i;
/**
 * A short limit of one model that all who use it share. The provider says so, and no window of an account measures it: the quota of the
 * account can be used up and the model works, or the other way round. So only the provider's time counts, and what happens when one tries.
 */
const IS_OF_MODEL = /\bReached free model rate limit\b/i;
const HEAD = 400; // how far into an error to look
/** What rules a limit out, wherever it stands in an error: a wrong key, or another status. The numbers are codes, not times to wait or parts of an ID. */
const IS_DENIED = new RegExp([
  "(?<!ms=|reset in )(?<![a-z\\d])40[13](?![a-z\\d])", "(?<![a-z])(?:http|status)(?:[ _]?code)?[\\s_:=(]*(?!429)[45]\\d\\d(?![a-z\\d])",
  "authenticat|unauthori[sz]ed|(?<![a-z])(?:forbidden|permission[ _](?:error|denied)|(?:x-)?api[ _-]?key)",
  "(?<![a-z])(?:invalid|incorrect|wrong|missing|expired|revoked|disabled)[ _](?:[\\w-]+[ _]){0,3}?(?:key|token|credentials?)(?![a-z])",
  "(?<![a-z])(?:key|token|credentials?)[ _](?:[\\w'’-]+[ _]){0,4}?(?:(?:not|isn['’]t|no longer) valid|invalid|incorrect|wrong|missing|expired|revoked|disabled)(?![a-z])",
].join("|"), "i");
const UNITS = { second: 1000, minute: MINUTE, hour: HOUR, day: DAY };

/** What an agent's last words say about a usage limit: { wait: ms or null }, or null when it stopped for another reason. */
export function limitOf(text) {
  const head = text.slice(0, HEAD);
  if (!IS_ERROR.test(text) || !(IS_CODED.test(head) || (IS_TOLD.test(head) && !IS_OTHER.test(head)))) return null;
  if (IS_DENIED.test(text.replace(/\breq_\w+/g, ""))) return null;
  const [, exact] = /retry-after-ms=(\d+)/.exec(text) ?? [];
  const [, count, unit] = /reset in (\d+) (second|minute|hour|day)/i.exec(text) ?? [];
  const wait = exact ? Number(exact) : count ? count * UNITS[unit.toLowerCase()] : 0;
  return { wait: wait > 0 && wait < LONGEST_MS ? wait : null };
}

/**
 * The accounts in what `omp usage --json` prints: when each was read, whether it certainly has room (open) or certainly none (full),
 * whether it is disabled, and when it frees up. A report has to agree with itself: an account has room when omp would use it, and
 * at least one of its windows was measured and none is full. An account without a report is disabled, or nothing is known of it.
 */
export function accountsOf({ reports, disabledCredentials = [], accountsWithoutUsage = [], generatedAt }) {
  const isReported = ({ id }) => reports.some((r) => id && r.metadata?.credentialId === id);
  const silent = (accounts, disabled) => accounts.filter((a) => !isReported(a))
    .map(({ provider }) => ({ pool: "omp/" + provider, readAt: generatedAt, disabled, full: false, near: false, open: false, freeAt: null }));
  return reports.map(({ provider, fetchedAt, limits = [], policy, metadata }) => {
    const reserve = (policy?.reservePct ?? 0) / 100, id = metadata?.credentialId;
    const disabled = disabledCredentials.some((c) => id && c.id === id);
    const shared = limits.filter((l) => l.scope?.shared !== false);
    const spent = shared.filter((l) => l.status === "exhausted" || l.amount?.usedFraction >= 1 - reserve);
    const resets = spent.map((l) => l.window?.resetsAt);
    return {
      pool: "omp/" + provider, readAt: fetchedAt, disabled, full: spent.length > 0,
      near: shared.some((l) => l.amount?.usedFraction >= 0.9),
      open: !disabled && !spent.length && shared.some((l) => Number.isFinite(l.amount?.usedFraction)) && (!policy || policy.state === "eligible"),
      freeAt: !disabled && resets.length && resets.every(Number.isFinite) ? Math.max(...resets) : null,
    };
  }).concat(silent(disabledCredentials, true), silent(accountsWithoutUsage, false));
}

/** Asks omp about its accounts. That needs no model and spends nothing. */
async function readAccounts() {
  const [direct, daemon] = await Promise.allSettled([command("omp").then(accountsOf), command("Paseo")]);
  if (direct.status === "rejected" && daemon.status === "rejected") throw new Error("Account usage is unavailable");
  const accounts = direct.value ?? [];
  return accounts.concat(paseoAccounts(daemon.value, !accounts.length));
}

function paseoAccounts(rows, includeOmp = false) {
  const accounts = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const usage = includeOmp && paseoOmp(row);
    const gemini = row?.sourceId === "antigravity" && row.report?.status === "available" &&
      row.report.windows?.filter((w) => ["gemini-5h", "gemini-weekly"].includes(w.id));
    if (!usage?.at && !gemini?.length) continue;
    const windows = usage ? usage.windows : gemini;
    const at = usage ? usage.at : Date.parse(row.successfulAt);
    if (!at || !Number.isFinite(at)) continue;
    const complete = usage ? usage.complete : new Set(windows.map(w => w.id)).size === 2;
    const spent = windows.filter((w) => w.usedPct === 100);
    const resets = spent.map((w) => Date.parse(w.resetsAt));
    accounts.push({
      pool: usage ? "omp/" + usage.provider : "antigravity", readAt: at,
      open: complete && !spent.length && windows.every(w => Number.isFinite(w.usedPct) && w.usedPct >= 0 && w.usedPct < 100),
      full: spent.length > 0, near: windows.some((w) => w.usedPct >= 90),
      freeAt: resets.length && resets.every(Number.isFinite) ? Math.max(...resets) : null,
    });
  }
  return accounts;
}

const GO_ON = "[Map] You stopped because every account for your model had reached its usage limit.";
/** Whether a message says that. Then it is not from the player, and the agent is still in the turn that it had begun. */
export const isGoOn = (text) => text.startsWith(GO_ON);
/** What an agent is told. A governor also hears that its workers are looked after. */
export const goOn = (governs, backup = false) => GO_ON +
  (backup ? " The map changed to a backup with room: go on where you left off. " : " There is room again: go on where you left off. ") +
  "First look at what was cut short, because it may have finished, or half finished. This is no new order and approves nothing. What waits for the player still waits." +
  (governs ? " The map also continues workers of yours that stopped for the same reason, one after the other. Don't restart or replace them, unless the map says that you may." : "");

const FULL = "[Map] About your workers: ";
/** Whether a message is that note, or the one about a safety check. The player has not said it. */
export const isFullText = (text) => text.startsWith(FULL);
/** For a governor one of whose workers a safety check stopped, see safety.mjs. worker: { id, title }. worktree: its path, or null. */
export const checkedText = ({ model, worker, worktree }) => `${FULL}the automatic safety check of ${model} stopped "${worker.title}" (${worker.id}). That says nothing about whether its work is right. ` +
  `${worktree ? `Its worktree: ${worktree}.` : "The map does not know its worktree."}\n\n` +
  `The map leaves its model alone, because you chose it. You may replace this worker with a fresh one on another model, although you otherwise leave a stopped worker alone. See first whether it has gone on by itself. ` +
  `If not, look for uncommitted work, then archive it, so that no two do the same work. Tell the new one what the work is and what is there already. It begins with a fresh context. ` +
  `If the check of a second model stops this work too, try no third one, and tell the player.`;
/** For a governor whose workers wait for a model that stays full. workers: [{ id, title }]. since: in ms. */
export const fullText = ({ model, workers, since }) => `${FULL}${model} has no room for ${workers.map((w) => `"${w.title}" (${w.id})`).join(", ")}. ` +
  `Its limit is short, but every agent here that uses this model shares it, and it has been full since ${new Date(since).toISOString().slice(0, 16).replace("T", " ")} UTC. Going on did not help: it stopped again before anything was done.\n\n` +
  `The map goes on trying, one agent at a time and with longer waits. If the work cannot wait, you may give it to a new worker on another model, although you otherwise leave a stopped worker alone. ` +
  `Archive the one that waits first, so that no two do the same work, and tell the new one what is there already. If it can wait, do nothing. The player does not need to hear of this.`;

const isLimit = (m) => m.role === "assistant" && Boolean(limitOf(m.text));
/** Whether an agent stands at a limit, or another stop, by the last message in its conversation. after: it did something since, so it stopped for another reason. */
const stoppedBy = (last, is = isLimit) => Boolean(last) && !last.after && is(last);
const nameOf = (m) => m.mark ?? m.key ?? null;
/** Where the last stop in a conversation stands: after which message to the agent, and as which limit since then. is: what counts as one. */
async function placeOf(near, further, is = isLimit) {
  const isWritten = (m) => m.role === "user", all = near.some(isWritten) ? near : await further(), n = all.findLastIndex(isWritten);
  return { by: n < 0 ? null : nameOf(all[n]), nth: all.slice(n + 1).filter(is).length };
}
/** What stands in a conversation after a stop, however alike the errors are. */
async function sinceStop({ id, place, error }, near, further, is = isLimit) {
  const after = (all) => {
    if (!place) { // kept by the version before places. In doubt nothing has come since, so that a pause holds
      const from = all.findLastIndex((m) => m.mark === id), stop = all.findLastIndex((m) => digest(m.text) === error);
      return all.slice(from < 0 ? stop + 1 || all.length : from);
    }
    const n = place.by ? all.findLastIndex((m) => m.role === "user" && nameOf(m) === place.by) : -1;
    if (n < 0) return;
    let nth = 0;
    const stop = all.findIndex((m, i) => i > n && is(m) && ++nth === place.nth);
    return all.slice((stop < 0 ? n : stop) + 1);
  };
  // When even that shows no such message, everything that was written there came later.
  return after(near) ?? after(await further()) ?? (await further()).filter((m) => m.role === "user");
}
/** Whether a whole turn has gone through since a safety stop. rests: the agent is not in an error now, so its last words ended a turn. */
async function wentThrough(stop, rests, near, further) {
  const since = await sinceStop(stop, near, further, isCheck), last = since.at(-1), isWord = (m) => m.role === "assistant" && !stopOf(m.text);
  return since.some((m) => m.ended && isWord(m)) || Boolean(rests && last && !last.after && isWord(last));
}

/**
 * Keeps `limit` on an agent of the saved world. Versions that don't know it leave it alone.
 *
 * - on: true while it stands at a limit, false when it has gone on, null when a turn has ended without one. Then nothing before counts.
 * - id: names this stop, and the message that ends it. error: names the words of the error. place: where it stands in the conversation,
 *   see placeOf. version: what Paseo said when it was read.
 * - pool: the accounts. at: when it stopped. earliest, until: when it can go on, and about when it will.
 * - pool is the model itself when the limit is one of the model, see IS_OF_MODEL. Then `since` says when the first stop in this row was,
 *   and `heard` that its governor knows. Such a row ends when the agent went on for a while.
 * - tries: which stop in a row this is, with only the map letting it go on in between. sentAt: when it got the message, before: the
 *   same of the stop before. fails, unseen: how often Paseo refused, and since when nobody could look at it.
 * - blocked: every account certainly has no room, and nobody knows when one will.
 * - off: why it does not go on by itself: "player" (said so), "often" (stopped again each time), "old" (had stopped long before
 *   anybody saw it) or "lost" (was told, or should have been, and still stands there). call: names the call to the player about that.
 *
 * An agent also has `unseen` while it should be looked at and cannot be: since when.
 *
 * @param {{now:()=>number, transcript:(id:string, deep?:boolean)=>Promise<object[]>, accounts?:()=>Promise<object[]>, log:Function, active?:boolean, governed?:(agent:object)=>boolean}} options
 * deep: all of it. active: whether agents go on by themselves here. Of two maps that reach the same agents, only one may do that.
 */
export function openLimits({ now, transcript, accounts = readAccounts, log, active = true, reserveNeon = () => true, governed = () => false }) {
  const woke = new Map(); // pool -> when an agent there last got the message to go on
  let reading = null, checking = null, failures = 0;
  let neonReading = [], refreshingNeon = null, askedNeonAt = -Infinity;
  const wake = (pool, at) => woke.set(pool, Math.max(at, woke.get(pool) ?? 0));
  const reread = new Set(); // stops that were read once more, see isOverlong
  /** Held for longer than the provider said. A version that did not know the limits of a model did that by the account, so its words are read again, once. */
  const isOverlong = (was) => Boolean(was.on && was.frees && !was.sentAt) && was.until > Math.max(was.earliest, was.frees) + MINUTE && !reread.has(was.id);

  /**
   * Looks whether an agent has stopped at a limit, has gone on, or is gone. A turn that fails leaves its agent in "error". Paseo
   * soon unloads it, and then it is "closed", or "idle" once somebody has opened it. The conversation still tells, so this puts
   * the error back into the row. The same look tells whether a safety check stopped it, and notes that as `safety`, see safety.mjs.
   * @param again read the conversation even if Paseo reports no change
   * @param idle also look at an idle agent that nobody has seen stop. Without that, it counts as done
   * @returns whether that is certain now: false when the conversation cannot be read, null when somebody has just written to the agent
   */
  async function see(agent, row, again = false, idle = false) {
    const was = agent.limit, check = agent.safety;
    if (was?.pool) wake(was.pool, was.sentAt ?? was.before ?? 0); // also after a restart
    if (!row || row.archived || !(["error", "closed"].includes(row.status) || (row.status === "idle" && (idle || agent.unseen || isOpen(check) || (was && was.on !== null))))) {
      if (was?.on) was.on = false;
      if (check?.on) check.on = false;
      if (check && row?.status === "running") delete check.back;
      if (!row || row.archived) delete was?.halt;
      delete agent.unseen;
      return true;
    }
    if (was?.on && was.sentAt && now() - was.sentAt > LOST_MS) was.off ||= "lost";
    if (!again && was?.version === row.updatedAt && was.on !== false && !isOverlong(was)) {
      if (was.on || check?.on) row.status = "error";
      else if (check?.back === row.updatedAt) row.status = "idle";
      delete agent.unseen;
      return true;
    }
    let last, since, place, checked, through;
    try {
      let far;
      const near = await transcript(row.id), further = async () => (far ??= await transcript(row.id, true));
      last = near.at(-1);
      if (stoppedBy(last)) [since, place] = [isOurs(was) ? await sinceStop(was, near, further) : [], await placeOf(near, further)];
      else if (stoppedBy(last, isCheck)) checked = await placeOf(near, further, isCheck);
      through = isOpen(check) && await wentThrough(check, row.status !== "error", near, further);
    } catch (error) {
      log("limits", error.message);
      if (was?.on || check?.on) row.status = "error";
      agent.unseen ??= now();
      return false;
    }
    delete agent.unseen;
    if (agent.limit !== was || agent.safety !== check) return see(agent, row, again, idle); // somebody else has looked meanwhile
    if (was?.on) reread.add(was.id);
    // The player took it back to before the error. Paseo keeps the status until the next turn, and the conversation shows no error.
    if (check?.back && row.status === "error" && last && !stopOf(last.text)) {
      check.back = row.updatedAt;
      row.status = "idle";
    }
    if (last?.role !== "assistant" && row.status === "error") return null;
    if (through) check.through = true;
    if (checked) {
      noteStop(agent, row, { place: checked, text: last.text }, now());
      row.status = "error";
    } else if (check) check.on = false;
    if (!place) {
      agent.limit = { ...was, on: null, version: row.updatedAt };
      return true;
    }
    row.status = "error";
    const { wait } = limitOf(last.text), error = digest(last.text), told = since.some((m) => m.mark === was.id), ofModel = IS_OF_MODEL.test(last.text);
    // Somebody else has written to it, or a turn has ended without a limit. Then nothing before counts, a pause neither.
    const fresh = !isOurs(was) || since.some((m) => (m.role === "user" ? m.mark !== was.id : m.ended && !isLimit(m)));
    // Keep the ID of an existing stop, including one saved before the error and place were recorded.
    const isSame = isOurs(was) && (was.place
      ? was.error === error && was.place.by === place.by && was.place.nth === place.nth
      : was.error === error || (!was.error && was.id === digest("continue", row.id, last.text, place.by ?? "")));
    if (!fresh && !told && isSame) {
      Object.assign(was, { on: true, error, place, version: row.updatedAt });
      if (ofModel && !was.movedTo && was.pool !== row.provider)
        Object.assign(was, { pool: row.provider, blocked: false, until: Math.max(was.earliest, (was.frees ?? 0) + MINUTE) });
      return true;
    }
    const at = Math.min(Date.parse(row.updatedAt) || now(), now()), inARow = !fresh;
    const went = inARow && (told || Boolean(was.sentAt)), relapsed = went && !(was.sentAt && at - was.sentAt >= RELAPSE_MS);
    // Many share the limit of a model, so somebody who got on for a while and meets it again has not failed.
    const isRow = inARow && !(ofModel && went && !relapsed);
    const tries = isRow ? was.tries + Number(went) : 1, stays = inARow && ["player", "often"].includes(was.off);
    const id = digest("continue", row.id, last.text, place.by ?? "", place.nth);
    // Its governor hears about a worker that waits for a model, and the player does not. So the map never gives up on that one.
    const isGoverned = ofModel && governed(agent);
    const earliest = at + (relapsed ? backoff(ofModel ? Math.min(tries - 1, RELAPSES) : tries - 1) : Math.min(wait ?? SOON_MS, SOON_MS));
    agent.limit = {
      on: true, id, error, place, version: row.updatedAt, pool: ofModel ? row.provider : poolOf(row.provider), at, earliest, frees: wait && at + wait,
      // A provider that says "3 minutes" has left out the seconds.
      until: Math.max(earliest, at + (wait ? wait + (ofModel ? MINUTE : 0) : backoff(relapsed ? ofModel ? Math.min(tries, RELAPSES) : tries : 1))), tries, sentAt: null, before: was?.sentAt ?? was?.before ?? null,
      off: stays ? was.off : tries > RELAPSES && !isGoverned ? "often" : now() - at > DAY ? "old" : false, call: stays ? was.call : id,
      ...(ofModel && { since: isRow ? was.since ?? was.at : at, heard: isRow && Boolean(was.heard) }),
    };
    return true;
  }
  /** Whether what is known of an agent's last stop still counts: since then no turn has ended without a limit. */
  const isOurs = (was) => Boolean(was?.id) && was.on !== null;

  /** Whether a stop is at the limit of a model, and not of accounts. */
  const isOfModel = ({ pool }) => pool !== poolOf(pool);

  /** Whether an agent goes on by itself. */
  const waits = ({ limit }) => active && Boolean(limit?.on) && !limit.off;

  async function look() {
    if (reading && now() < reading.good) return reading.accounts;
    checking ??= (async () => {
      try {
        reading = { accounts: await accounts(), good: now() + READING_MS };
        failures = 0;
      } catch (error) {
        if (!failures) log("limits", error.message);
        reading = { accounts: null, good: now() + Math.min(HOUR, SOON_MS * 2 ** failures++) };
      }
      return reading.accounts;
    })().finally(() => { checking = null; });
    return checking;
  }

  const isFreshlyOpen = (a) => a.open && a.readAt <= now() && now() - a.readAt <= SOON_MS;
  /** Whether accounts have so much room that nobody has to queue for it. */
  const isWide = (accounts) => accounts.some((a) => isFreshlyOpen(a) && !a.near);

  function neonState(accounts, since, returning) {
    const nowAt = now();
    const fresh = accounts?.filter(a => a.pool === "antigravity" && a.readAt >= since && a.readAt <= nowAt && nowAt - a.readAt <= SOON_MS);
    if (fresh?.some(a => a.open && !(returning && a.near))) return "open";
    if (fresh?.length && fresh.every(a => a.full || (returning && a.near))) return "full";
    return "unknown";
  }

  /** "open", "full" or "unknown". returning: nearly full counts as full. Asks Paseo for a new reading when there is none, once in ten minutes at most. */
  async function neonRoom(since, { returning = false } = {}) {
    const rows = await look();
    const cached = rows?.filter(a => a.pool === "antigravity") ?? [];
    const latest = (list) => Math.max(-Infinity, ...list.map(a => a.readAt));
    const known = neonState(latest(cached) >= latest(neonReading) ? cached : neonReading, since, returning);
    if (known !== "unknown" || accounts !== readAccounts) return known;
    if (!refreshingNeon && now() - askedNeonAt >= NEON_REFRESH_MS && reserveNeon(now(), NEON_REFRESH_MS)) {
      askedNeonAt = now();
      refreshingNeon = command("Paseo", { refresh: true }).then(rows => {
        neonReading = paseoAccounts(rows);
      }, () => log("limits", "Paseo could not refresh Gemini usage")).finally(() => { refreshingNeon = null; });
    }
    await refreshingNeon;
    return neonState(neonReading, since, returning);
  }

  /**
   * Whether there is room for an agent. It takes proof: an account read as open, or a reset that has passed, since the agent
   * stopped and since the last one there went on. So one proof lets one agent go. Any account will do, because omp moves an agent
   * to one with room. When nobody can tell, the time counts that the provider gave, or a guess that grows. Then the one before has
   * to have lasted a while, if there are accounts that should say more soon. A plain no is no guess.
   */
  function due(limit, accounts) {
    const last = woke.get(limit.pool) ?? 0, isNews = (at) => at && at <= now() && at >= limit.at && at > last;
    const pool = accounts.filter((a) => !a.disabled && a.readAt <= now()); // a time still to come is no reading
    limit.blocked = false;
    if (isOfModel(limit)) return now() >= limit.until;
    if (pool.some((a) => isNews(a.open ? a.readAt : a.freeAt))) return true;
    const soonest = Math.min(...pool.map((a) => a.freeAt).filter((t) => t > now()));
    if (soonest === Infinity && accounts.length && accounts.every((a) => a.disabled || (a.full && isNews(a.readAt)))) {
      limit.blocked = true;
      return false;
    }
    if (soonest === Infinity) return now() >= limit.until && (!accounts.length || now() - last >= RELAPSE_MS);
    limit.until = soonest;
    return false;
  }

  /**
   * Tells the next agents to go on, one for each kind of account. The first in the list goes first.
   * @param {object[]} agents that have a limit
   * @param {{send:(agent:object)=>void, free:(agent:object)=>boolean, leaving:(agent:object)=>boolean}} mail
   * send throws when it can't. free: whether nothing else is on its way to an agent. leaving: whether it is being told right now.
   * The minute between two agents begins when the first has got its message.
   */
  async function tend(agents, { send, free, leaving }) {
    const ready = agents.filter((a) => waits(a) && !a.limit.sentAt && now() >= a.limit.earliest);
    if (!ready.length) return;
    const all = await look();
    for (const name of new Set(ready.map((a) => a.limit.pool))) {
      const pool = all?.filter((a) => a.pool === name) ?? [], here = ready.filter((a) => a.limit.pool === name);
      // Whoever has just moved here did so because there is plenty. In turn, the last of a dozen would wait an hour for its proof.
      const moved = isWide(pool) ? here.filter((a) => a.limit.movedTo && waits(a) && !leaving(a) && free(a)) : [];
      moved.forEach(send);
      const gap = isOfModel({ pool: name }) ? SOON_MS : STEP_MS;
      if (moved.length || now() - (woke.get(name) ?? -Infinity) < gap || agents.some((a) => a.limit.pool === name && leaving(a))) continue;
      // What the provider told one of them about a model is true for all who use it.
      if (isOfModel({ pool: name }) && agents.some((a) => a.limit.pool === name && waits(a) && !a.limit.sentAt && now() < a.limit.until)) continue;
      const next = here.find((a) => waits(a) && !a.limit.sentAt && free(a) && due(a.limit, pool));
      if (next) send(next);
    }
  }

  return {
    see, waits, tend, neonRoom,
    /** Those of a town's workers who wait for a model that stays full, by model: [[model, agents]]. Only when one of them has gone on in vain. */
    full(agents) {
      const here = agents.filter((a) => waits(a) && !a.limit.sentAt && isOfModel(a.limit));
      return [...new Set(here.map((a) => a.limit.pool))].map((name) => [name, here.filter((a) => a.limit.pool === name)]).filter(([, all]) => all.some((a) => a.limit.tries > 1));
    },
    /** When the first of the accounts for a model gets room again, by the last reading, or null. */
    freeAt(model) {
      const soonest = Math.min(...(reading?.accounts ?? []).filter((a) => a.pool === poolOf(model) && !a.disabled && a.freeAt > now()).map((a) => a.freeAt));
      return soonest === Infinity ? null : soonest;
    },
    /** The same stop, now waiting for delivery on a different account pool. */
    moved(limit, model) {
      Object.assign(limit, { modelTried: true, movedTo: model, pool: poolOf(model), earliest: now(), blocked: false });
    },
    /**
     * Unlike a retry on the same model, a move needs measured room, not an estimated reset. An account that is nearly full takes
     * one agent for each reading, any other all who come.
     */
    async available(models, since, { except, returning = false, staying = false } = {}) {
      if (!models.length) return;
      const all = await look();
      return models.find((id) => {
        const name = poolOf(id), last = woke.get(name) ?? -Infinity;
        return name !== except && all?.some((a) => a.pool === name && isFreshlyOpen(a) && (!returning || !a.near) &&
          a.readAt >= since && (staying || !a.near || a.readAt > last));
      });
    },
    /** Whether an agent still stands where the message with this ID wants it to go on. */
    holds: (agent, id) => waits(agent) && agent.limit.id === id && !agent.limit.sentAt,
    /** An agent has got its message. Returns whether the player has said meanwhile that it should stay. */
    told({ limit }, id) {
      wake(limit.pool, now());
      if (limit.id !== id) return false; // it has stopped again already
      limit.sentAt ??= now();
      return limit.off === "player";
    },
    /** The message with this ID did not reach its agent: Paseo is "away" or "refused" it, the agent has "changed" or could not be looked at ("unseen"), or nobody knows ("unsure"). */
    returned({ limit }, id, why) {
      if (limit?.id !== id || limit.sentAt) return;
      limit.earliest = now() + STEP_MS;
      if (why === "unseen" && now() - (limit.unseen ??= now()) > HOUR) limit.off ||= "lost";
      if (why === "unsure" || (why === "refused" && (limit.fails = (limit.fails ?? 0) + 1) >= REFUSALS)) limit.off ||= "lost";
    },
    /** The player wants an agent to stay where it is. */
    leave(agent) {
      agent.limit.off = "player";
    },
  };
}
