// Keeps the drafts of this device and those on the server the same. A draft is always written here first, and goes to the server
// a moment later. The server says when another device has written something. How they agree: docs/CONTRACT.md
import { plain, same, unite } from "./unite.js";

const SOON = 1200, LATE = 5000; // how long after the last letter it goes out, and after the first one at the latest
const AGAIN = 5000, PATIENCE = 60_000; // how soon after a failure
const ROOM = 150_000; // letters in one request
const blank = () => ({ store: null, since: 0, seen: {} });

/**
 * @param {{ids:()=>string[], read:(id:string)=>object|null, write:(id:string, value:object|null, both:boolean)=>void, isBusy:(id:string)=>boolean,
 *   memory:{get:()=>object|null, set:(state:object)=>void}, ask:(body:object, last:boolean)=>Promise<object>, newId:()=>string, later?:Function, cancel?:Function, now?:()=>number}} options
 * ids: the drafts that are kept here. isBusy: whether a draft must not be changed from outside now, because the player is
 * speaking or its form is open. memory: what this device last agreed on, which has to outlive a reload like the drafts do. It
 * is { store, since, seen: { id: { rev, value, sent:[{ op, value }] } } }: how the server had each draft, and what went out since
 * without an answer. Several tabs share it, so it is read anew each time.
 */
export function createDraftSync({ ids, read, write, isBusy, memory, ask, newId, later = (fn, ms) => setTimeout(fn, ms), cancel = (timer) => clearTimeout(timer), now = Date.now }) {
  let on = false, going = null, timer = null, due = 0, first = null, wait = AGAIN, behind = false, stirred = false, heard = null;
  const refused = new Set(); // too large for the server. They stay here
  const recall = () => ({ ...blank(), ...memory.get() });
  const seenOf = (state, id) => state.seen[id] ?? { rev: state.since, value: null, sent: [] };

  /** What this device has written since it last heard from the server. */
  function changes(state) {
    const out = [];
    let room = ROOM;
    for (const id of new Set([...ids(), ...Object.keys(state.seen)])) {
      const mine = read(id), seen = seenOf(state, id);
      if (refused.has(id) || (same(mine, seen.value) && !seen.sent.length)) continue;
      const size = JSON.stringify(mine).length;
      if (size > ROOM) continue;
      if ((room -= size) < 0) break; // the next request takes the rest
      let last = seen.sent.at(-1);
      if (!last || !same(last.value, mine)) seen.sent.push(last = { op: newId(), value: mine });
      state.seen[id] = seen;
      out.push({ id, base: seen.rev, op: last.op, after: seen.sent.slice(0, -1).map((s) => s.op), value: mine });
    }
    return out;
  }
  function take(answer, asked) {
    let state = recall();
    if (state.store !== answer.store) state = { ...blank(), store: answer.store, // nothing is agreed on any more, but what is on its way there still counts
      seen: Object.fromEntries(Object.entries(state.seen).filter(([, { sent }]) => sent.length).map(([id, { sent }]) => [id, { rev: 0, value: null, sent }])) };
    const came = new Set(answer.drafts.map((d) => d.id)), held = new Set(state.held);
    for (const { id } of asked.changes) if (!came.has(id)) refused.add(id);
    // Every draft there is has come. One that both had, and that is not among them, was cleared long ago.
    const gone = answer.whole ? Object.entries(state.seen).filter(([id, seen]) => seen.value !== null && !came.has(id)).map(([id]) => ({ id, rev: answer.rev, value: null })) : [];
    for (const { id, rev, yours, common, value } of [...answer.drafts, ...gone]) {
      const seen = seenOf(state, id), change = asked.changes.find((c) => c.id === id);
      if (rev < seen.rev || (rev === seen.rev && !change && !held.has(id))) continue; // another tab has seen to it
      const sent = seen.sent.slice(seen.sent.findIndex((s) => s.op === change?.op) + 1); // written by another tab since
      if (yours) {
        state.seen[id] = { rev, value: change.value, sent };
        continue;
      }
      const theirs = plain(value), mine = read(id), base = common ? seen.sent.find((s) => s.op === common)?.value ?? null : seen.value;
      const next = same(mine, base) ? { value: theirs, both: false } : unite(base, mine, theirs);
      held.delete(id);
      if (!same(next.value, mine)) {
        if (isBusy(id)) {
          state.seen[id] = seen; // it stays as it was agreed on before, and is asked for again
          held.add(id);
          continue;
        }
        write(id, next.value, next.both);
      }
      state.seen[id] = { rev, value: theirs, sent: change ? sent : [] };
    }
    state.since = Math.max(state.since, answer.rev);
    state.held = [...held];
    for (const [id, seen] of Object.entries(state.seen)) if (seen.value === null && !seen.sent.length && !held.has(id)) delete state.seen[id];
    memory.set(state);
  }

  async function round(last) {
    const state = recall(), out = changes(state);
    if (!out.length && !behind && !state.held?.length) return;
    behind = false;
    memory.set(state);
    const asked = { store: state.store, since: state.since, want: state.held ?? [], changes: out };
    try {
      take(await ask(asked, last), asked);
    } catch (error) {
      behind = true;
      throw error;
    }
    const { held = [] } = recall();
    if (changes(recall()).some((c) => !held.includes(c.id))) plan(SOON); // written meanwhile, or put together just now
    else if (held.length) plan(LATE);
  }
  function plan(ms) {
    const at = now() + ms;
    if (timer !== null && due <= at) return;
    cancel(timer);
    due = at;
    timer = later(() => { timer = null; void run(); }, ms);
  }
  function run(last = false) {
    if (!on) return Promise.resolve();
    if (going) { stirred = true; return going; }
    cancel(timer);
    timer = first = null;
    stirred = false;
    return going = round(last).then(() => { wait = AGAIN; }, () => {
      plan(wait); // everything is still here
      wait = Math.min(wait * 2, PATIENCE);
    }).finally(() => {
      going = null;
      if (stirred) plan(0);
    });
  }
  return {
    /** The player has written something. */
    changed() {
      if (!on) return;
      first ??= now();
      cancel(timer);
      timer = null;
      plan(Math.max(0, Math.min(SOON, first + LATE - now())));
    },
    /** What the state says of the drafts: null while the server keeps none, because the map is not protected or an older version runs. */
    hear(mark) {
      if (mark === heard) return;
      heard = mark;
      const was = on;
      on = Boolean(mark);
      if (!on) {
        cancel(timer);
        timer = null;
        return;
      }
      const { store, since } = recall(), [there, rev] = mark.split(".");
      if (was && there === store && Number(rev) <= since) return;
      behind = true;
      if (!going) run();
      else stirred = true;
    },
    /** The page goes to the background. */
    leave() { if (on && changes(recall()).length) void run(true); },
    run,
  };
}
