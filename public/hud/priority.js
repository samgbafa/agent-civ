// How the inbox and Next Turn order the same decisions. A topic can join cards only inside a single urgency band.
import { asksPlayer, nearDeadline } from "./life.js";

const HOUR = 3_600_000;

export function deadlineLabel(deadline, now) {
  const when = new Date(deadline.at).toISOString(), clock = when.slice(11, 16) + " UTC";
  const localAt = deadline.localAt ?? deadline.at, serverDay = new Date(now - (localAt - deadline.at)).toISOString().slice(0, 10);
  return localAt <= now ? "Deadline passed" : `Until ${when.slice(0, 10) === serverDay ? clock : when.slice(0, 10) + " " + clock}`;
}

/** entries are { decision, phase }, already filtered to what waits for the player. */
export function orderCards({ towns }, entries, now) {
  const byTown = new Map(towns.map((t) => [t.id, t])), groups = new Map(), ranked = [];
  for (const { decision: d, phase } of entries) {
    const town = byTown.get(d.townId), order = d.order, work = order && `work-${order.id}`;
    const deadline = d.deadline ?? null, soon = nearDeadline(deadline, now);
    const blocked = d.state === "open" && (d.kind === "permission" || d.kind === "request");
    const workerStopped = blocked && town?.workers.some((w) => w.id === d.agentId);
    const governor = town && town.governor.id === d.agentId ? town.governor : null;
    const townWaits = !blocked && d.state === "open" && governor?.status === "idle" && !town.handover
      && (d.id === governor.reportPlan || work && town.improvements.some((i) => i.id === work && i.status === "planned"));
    const failed = phase !== "open" && asksPlayer({ phase }), days = Math.floor((now - d.askedAt) / (24 * HOUR));
    const band = blocked ? 0 : soon ? 1 : townWaits ? 2 : failed ? 3 : days > 0 ? 4 : 5;
    const reason = blocked ? workerStopped ? "Worker stopped" : d.kind === "permission" ? "Permission needed" : "Agent stopped"
      : townWaits ? "Town waiting"
      : phase === "confirm" ? "Confirm to send" : failed ? "Answer not delivered" : days > 0 ? `Open ${days} ${days === 1 ? "day" : "days"}` : "";
    const link = d.topic ? { id: `topic:${d.topic}`, label: d.topic } : order ? { id: `order:${order.id}`, label: order.label }
      : d.planGroup && { id: `plan:${d.planGroup.id}`, label: d.planGroup.label };
    const entry = { id: d.id, at: d.askedAt, cutoff: soon ? deadline.at : Infinity, band, reason, now, group: null };
    if (link) {
      const key = `${band}:${soon ? deadline.at : ""}:${link.id}`, group = groups.get(key) ?? { heading: { key, label: link.label }, count: 0 };
      group.count++;
      entry.group = group;
      groups.set(key, group);
    }
    ranked.push(entry);
  }
  ranked.sort((a, b) => a.band - b.band || a.cutoff - b.cutoff || a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Iterate in priority order, so a group occupies its first member's place and its members stay sorted.
  const deck = [], placed = new Map();
  for (const entry of ranked) {
    const group = entry.group;
    if (!group || group.count === 1) {
      entry.group = null;
      deck.push(entry);
    } else {
      let bucket = placed.get(group);
      if (!bucket) {
        bucket = [];
        placed.set(group, bucket);
        deck.push(bucket);
      }
      entry.group = group.heading;
      bucket.push(entry);
    }
  }
  return deck.flat();
}
