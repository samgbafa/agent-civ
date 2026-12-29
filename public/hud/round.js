// One round through everything that waits for the player, as the big button makes it. What settles a thing is what the
// player did about it, not that they looked at it.
import { quieter } from "./advice.js";
import { isStuck } from "./life.js";

/**
 * All that calls, most pressing first: decisions, then what the server calls for. Only the decisions are in the number that
 * the page shows, see waitingCount. open: the decisions that wait, in inbox order. named: what a decision is called in the list.
 */
export function agenda({ attention }, open, named = (d) => d.question) {
  const others = quieter(attention).filter((a) => a.type !== "permission"); // the decisions say what those say
  return [...open.map((d) => ({
    id: "decide:" + d.id, type: "decide", kind: d.kind, decision: d.id, title: named(d), detail: d.question, at: d.askedAt, ...(d.talk?.at(-1)?.mine === false && { replied: true }), ...(d.talk?.some((t) => isStuck(t.state)) && { stuck: true }), townId: d.townId, unitId: d.unitId, agentId: d.agentId, ...(d.advisorId && { advisorId: d.advisorId }),
  })), ...others];
}

const LATER = "later";
/** What the player has put off. It comes back with the next turn, behind the rest. keep: what this device remembers, see keep.js. */
export function createRound(keep) {
  const known = () => Object.entries(keep?.get(LATER) ?? {});
  const off = new Map(known()); // ID -> the turn in which it was put off
  const note = () => keep?.set(LATER, Object.fromEntries(off));
  return {
    putOff(id, turn) {
      for (const [other, when] of known()) if (when === turn) off.set(other, when); // another page of this device
      off.set(id, turn);
      note();
    },
    /** next: what the button leads to, or null. rest: what comes after that. later: how many are put off for this turn. */
    plan(items, turn, timed = false) {
      const settled = [...off.keys()].filter((id) => !items.some((i) => i.id === id && !(timed && i.decision)));
      for (const id of settled) off.delete(id);
      if (settled.length) note();
      const since = (i) => off.get(i.id) ?? -1; // what was put off longest ago comes first again
      const now = items.filter((i) => since(i) !== turn), [next = null, ...rest] = now.sort((a, b) => Boolean(b.decision) - Boolean(a.decision)
        || (a.decision && b.decision ? 0 : since(a) - since(b)));
      return { next, rest, later: items.length - now.length };
    },
  };
}
