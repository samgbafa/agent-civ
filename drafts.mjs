// What the player has written but not sent, so that they can go on with it on another device. It is private: only the signed-in
// owner of a protected map gets to it, and it stands outside the world, so no backup has it. How devices agree: docs/CONTRACT.md
import { randomBytes } from "node:crypto";
import { refuse } from "./refusal.mjs";
import { openStore } from "./store.mjs";
import { digest } from "./text.mjs";
import { isRequestCommentBox, requestCommentProblem } from "./public/hud/withheld.js";

const NAME = /^[a-z]+:[\w:.,-]{1,200}$/, OP = /^[\w-]{8,40}$/;
const MOST = 400, LARGEST = 200_000, OPS = 40; // drafts, letters in one of them, and writes that are remembered of each
const GONE_MS = 90 * 86_400_000; // how long it is known that a draft was sent or cleared

const newStore = () => randomBytes(6).toString("hex");
const isDraft = (value) => value === null || (typeof value === "object" && !Array.isArray(value));

/** @param {{dir:string, now?:()=>number, log?:Function}} options dir: beside the world, not in it */
export function openDrafts({ dir, now = Date.now, log = console.error }) {
  let files, held = null; // held: { owner, all } of the one owner a map has
  const nameOf = (owner) => digest("drafts", owner.toLowerCase()) + ".json";
  function of(owner) {
    if (held?.owner === owner) return held.all;
    files ??= openStore(dir);
    const name = nameOf(owner);
    let all;
    try {
      all = files.load(name);
    } catch (error) {
      log("drafts", error.name, "kept as", files.setAside(name));
    }
    // store: another one after a loss, so that every device brings along what it has. rev: counts every change. floor: up to
    // where it is no longer known what was cleared.
    all ??= { store: newStore(), rev: 0, floor: 0, drafts: {} };
    held = { owner, all };
    return all;
  }
  function tidy(all) {
    for (const [id, it] of Object.entries(all.drafts)) if (it.value === null && now() - it.at > GONE_MS) {
      all.floor = Math.max(all.floor, it.rev);
      delete all.drafts[id];
    }
  }

  return {
    /** Which state the drafts are in, for a page to know whether there is something new for it. */
    mark(owner) {
      const { store, rev } = of(owner);
      return store + "." + rev;
    },
    /**
     * Takes what a device has written, and tells what it does not know yet.
     * @param body { store, since, want?:[id], changes:[{ id, base, op, after:[op], value }] }. since: the last state this device knows.
     *   want: drafts it wants to hear of again. base: the state its text began from. op names this write, after those before it
     *   that it never heard back about. value: null when it was sent or cleared
     * @returns { store, rev, whole, drafts:[{ id, rev, value?, yours?, common? }] }. yours: it is taken as it came. Otherwise it was
     *   changed meanwhile, `value` is how it is now, and `common` is the write of this device that it was made from, if it was one.
     *   A change that is not among them was too large. whole: this is every draft there is
     */
    sync(owner, { store, since, want = [], changes }) {
      if (!Number.isSafeInteger(since) || since < 0 || !Array.isArray(changes) || !Array.isArray(want)) refuse("These drafts are damaged");
      for (const c of changes) if (!NAME.test(c?.id) || !Number.isSafeInteger(c.base) || !OP.test(c.op) || !Array.isArray(c.after) || !isDraft(c.value)) refuse("These drafts are damaged");
      for (const { id, value } of changes) if (isRequestCommentBox(id) && typeof value?.text === "string") {
        const problem = requestCommentProblem(value.text);
        if (problem) refuse(problem);
      }
      const all = of(owner), yours = new Set(), common = {};
      let news = false;
      if (store === all.store && since > all.rev) { // an older copy of the file was put back. Counting on would hide what is new
        all.store = newStore();
        news = true;
      }
      const known = store === all.store, from = known ? since : 0;
      for (const { id, base, op, after, value } of changes) {
        const it = Object.hasOwn(all.drafts, id) ? all.drafts[id] : null, last = it?.ops.at(-1);
        if (value !== null && JSON.stringify(value).length > LARGEST) continue; // it stays on its device
        if (last === op) yours.add(id); // it had arrived, only the answer had not
        else if (!it || (known && base >= it.rev) || after.includes(last)) {
          if (!it && value !== null && Object.keys(all.drafts).length >= MOST) continue;
          if (it || value !== null) all.drafts[id] = { rev: ++all.rev, at: now(), value, ops: [...(it?.ops ?? []), op].slice(-OPS) };
          yours.add(id);
          news ||= Boolean(it) || value !== null;
        } else common[id] = [op, ...after.toReversed()].find((o) => it.ops.includes(o));
      }
      if (news) {
        tidy(all);
        try {
          files.write(nameOf(owner), JSON.stringify(all) + "\n");
        } catch (error) {
          held = null; // as it is on the disk
          throw error;
        }
      }
      const whole = from < all.floor || from === 0, asked = new Set([...want, ...changes.map((c) => c.id)]);
      const drafts = Object.entries(all.drafts).filter(([id, it]) => !yours.has(id) && (it.rev > from || asked.has(id))).map(([id, { rev, value }]) => ({ id, rev, value, ...(common[id] && { common: common[id] }) }));
      return { store: all.store, rev: all.rev, whole, drafts: [...[...yours].map((id) => ({ id, rev: all.drafts[id]?.rev ?? all.rev, yours: true })), ...drafts] };
    },
  };
}
