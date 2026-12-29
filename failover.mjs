// When somebody on a backup model goes back to the main one, or to the one that the player chose instead (`choice`), and the
// list of switches that the player sees. `it` is a town or an advisor. It keeps `away` while on a backup, `lastBack` after that, and `switches`. None of this moves anybody: game.mjs does.
import { homeOf } from "./model-policy.mjs";

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const RELAPSE_MS = HOUR; // whose main model lasted no longer than this stays longer on the backup next time
const STAY_MS = HOUR / 2; // at least. It doubles with every relapse in a row
const LONGEST_STAY_MS = 4 * HOUR;
const LOOK_MS = 10 * MINUTE; // how often to look for room when nobody knows the time
const EARLY_LOOK_MS = 30 * MINUTE; // and before a known time: somebody can add an account, or spend a saved reset
const DUE_MS = 15 * MINUTE; // OMP reads an account every five minutes, so room shows a little after its reset
const MAX_SWITCHES = 30;

/**
 * Leaves the main model. frees: when it gets room again, or null when nobody knows.
 * until: when to expect it back, for the player. look: when to look for room next. stay: not before this. relapses: how often in a row.
 */
export function leaveMain(it, { at, frees }) {
  const relapses = it.lastBack && at - it.lastBack.at < RELAPSE_MS ? it.lastBack.relapses + 1 : 0;
  const stay = relapses ? at + Math.min(STAY_MS * 2 ** (relapses - 1), LONGEST_STAY_MS) : at;
  it.away = { relapses, stay };
  planReturn(it.away, { at, frees });
}

/** There was no room, or it is too soon. frees: as above. */
export function planReturn(away, { at, frees }) {
  const due = away.until && at - away.until < DUE_MS && at >= away.until ? away.until : null;
  const next = frees ? Math.min(frees, at + EARLY_LOOK_MS) : due ? at + MINUTE : at + LOOK_MS;
  Object.assign(away, { until: frees ? Math.max(frees, away.stay) : due, look: Math.max(next, away.stay) });
}

/** Back on the main model. */
export function comeBack(it, at) {
  it.lastBack = { at, relapses: it.away?.relapses ?? 0 };
  delete it.away;
}

/**
 * For the page: `away` is null on the main model, otherwise { model, since, until, chosen, held }. until: when to expect the main one,
 * or null. held: something it left running has to end first. `switches`: see noteSwitch. `stoppedBy`: { model, since } when it has its
 * present model because a safety check of that one stopped it, also on the main model. `choice`: the model that the player chose
 * instead of the main one. Then `away` tells of that one while it has it, with chosen, and of any other, with when it goes back to that.
 * `modelWish`: { model, at, error }, a choice that is still to come, or did not.
 */
export const viewAway = (it, { model, since, now = Date.now() }) => ({
  stoppedBy: it.checked?.to === model ? { model: it.checked.from, since: it.checked.at } : null,
  choice: homeOf(it) === it.model ? null : homeOf(it),
  modelWish: it.wish && !(it.wish.error && now - it.wish.at > HOUR) ? { model: it.wish.to, at: it.wish.at, error: it.wish.error ?? null } : null,
  away: model === it.model && homeOf(it) === model ? null : { model, since, until: it.away?.until ?? null, chosen: Boolean(it.away?.chosen), held: Boolean(it.away?.heldUp) },
  switches: it.switches ?? [],
});

/**
 * Keeps what the player reads about it: { at, from, to, why, by?, back? }, oldest first. why: "limit", "player", "agent" (with its
 * name in `by`), "removed" (from the list) or "outside" (OMP by itself, or somebody in Paseo). back: when the main model had it again.
 * main: the one that it goes back to now, see homeOf. A change to that one stays open: the player may still choose the main one again.
 */
export function noteSwitch(it, main, { at, from, to, why, by }) {
  const all = it.switches ??= [];
  if (to === main) for (const one of all) (main !== it.model && one.to === main) || (one.back ??= at);
  else if (all.at(-1)?.at !== at || all.at(-1).to !== to) all.push({ at, from, to, why, ...(by && { by }) });
  all.splice(0, all.length - MAX_SWITCHES);
}
