// A successor only prepares until world.json names it governor. Every external action is preceded by its durable intent.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import * as paseo from "./bridge.mjs";
import { isCheck } from "./safety.mjs";

const WAIT = 180_000; // allow for an ambiguous Paseo launch or a slow first turn
const ASKS = 3; // how often a request that never arrived is sent again
const works = (row) => row && !row.archived && !["idle", "closed", "error"].includes(row.status);
const busy = (row) => works(row) || (row && !row.archived && row.waitingOn > 0);
export const token = (id, word) => `CIV ${word} ${id}`;
const signal = (line, id, word) => line === token(id, word) || line?.startsWith(token(id, word) + "\n");
const notesName = (h) => `handover-${h.id}.md`;
const changed = (a, b) => a?.id !== b?.id || a?.updatedAt !== b?.updatedAt || a?.status !== b?.status ||
  a?.provider !== b?.provider || a?.waitingOn !== b?.waitingOn;
const differentWorkers = (a, b) => a.length !== b.length || a.some((row) => changed(row, b.find((w) => w.id === row.id)));

export const preparing = (town) => town.handover && town.handover.phase !== "retire";
export const pendingWork = "Background work or an active heartbeat blocks changing the governor. Let the work finish or end the heartbeat in Paseo first.";
const scheduleNote = "Heartbeats that target the old agent end when it is archived. Schedules that start new agents keep running.";
/** What is said of whoever holds an office: governor, or chancellor. Only the words differ. */
const roleOf = (town) => town.role ?? "governor";
/** Whether a governor wrote it for its successor, and not for the player. */
export const isHandover = (text) => /^\s*CIV HANDOVER [a-f\d]{32}(?:\s|$)/.test(text);
export function handoverText(text, role) {
  if (role === "assistant") return text.replace(/^CIV (?:READY|HANDOVER) [a-f\d]{32}(?:\s+|$)/, "");
  if (paseo.CHANGING.test(text) || text.startsWith(paseo.MODEL_NOTE.replace("[Map] ", "")))
    return text.replace(/Begin with the exact line CIV HANDOVER [a-f\d]{32}, then list/, "List").replace(/ Reply with the exact line CIV HANDOVER [a-f\d]{32} and nothing else, then wait\./, " Wait then.");
  if (/You are the incoming (?:governor|chancellor), not yet in office\./.test(text))
    return text.replace(/reply with the exact first line CIV READY [a-f\d]{32}, then briefly say/, "briefly say");
  return text;
}

/** What the old governor wrote for its successor: { asked, text, plain }. plain: an answer without the agreed first line. */
export function briefed(h, said) {
  const at = said.findLastIndex((m) => m.role === "user" && m.text.includes(token(h.id, "HANDOVER")));
  const own = said.filter((m) => m.role === "assistant").findLast((m) => signal(m.text.trim(), h.id, "HANDOVER"));
  if (own) return { asked: true, text: own.text.trim().slice(token(h.id, "HANDOVER").length).trim() };
  const plain = at >= 0 && said.slice(at + 1).findLast((m) => m.role === "assistant")?.text.trim();
  return { asked: at >= 0, text: plain || null, plain: true };
}

/** writtenBy: who wrote a message, see game.mjs. waiting: what the player has been asked by the governor and has not answered. allowed: whether the player lets a governor use this model now. Without that, it is not even asked for a report. */
export function handovers({ store, home, towns, now, retryMs, log, save, writtenBy, readTown, waiting, allowed, launch, takeOffice, retarget, directory, mail, scratch, sender }) {
  let timer, pending, closed = false, leaving = false;
  const taken = new Set(); // IDs of requests that Paseo has confirmed to this run of the app

  function put(town, handover, more = {}) {
    const before = { handover: town.handover, ...Object.fromEntries(Object.keys(more).map((key) => [key, town[key]])) };
    Object.assign(town, more, { handover });
    try { save(); } catch (error) { Object.assign(town, before); throw error; }
  }
  const phase = (town, h, phase, more) => put(town, { ...h, ...more, phase, until: now() + WAIT });
  /** Whether the player knows that this one still waits for something, or that nobody can say how it ended, and wants the change all the same. */
  const accepted = (h, row) => Boolean(h.despite?.includes(row?.id)) && !works(row);
  const unread = (place, h) => place.workers.find((row) => !row.archived && row.unread && !accepted(h, row));
  const working = (place, h) => place.workers.some((row) => (busy(row) && !accepted(h, row)) || (!row.archived && row.limitStop)) || Boolean(unread(place, h));
  const oldBusy = (h, old) => busy(old) && !accepted(h, old);
  /** A worker that Paseo has a message for which is not in its conversation yet. */
  async function undelivered(place) {
    for (const worker of place.workers) {
      const ids = worker.archived ? [] : mail.queued(worker.id);
      if (!ids.length) continue;
      const said = await report(worker.id).catch(() => []), arrived = ids.filter((id) => said.some((m) => m.mark === id));
      mail.confirm(arrived);
      if (arrived.length < ids.length) return worker;
    }
  }
  async function removeNotes(name) {
    if (!/^handover-[a-f\d]{32}\.md$/.test(name ?? "")) return;
    await unlink(join(home, name)).catch((error) => { if (error.code !== "ENOENT") throw error; });
  }

  /** A failed launch never takes the old governor out of office. Keep its token to collect a late start. */
  async function reject(town, h, reason, more) {
    if (closed) return;
    if (h.phase !== "reject") phase(town, h, "reject", { reason, ...more });
    await cleanup(town, town.handover);
  }
  async function cleanup(town, h) {
    const { candidate } = await readTown(town, h);
    if (closed) return;
    if (candidate) await paseo.archive(candidate.id);
    if (closed) return;
    await removeNotes(notesName(h));
    if (closed) return;
    put(town, null, { handoverError: h.reason, silent: h.silent ? h.old : null, failedHandovers: [...(town.failedHandovers ?? []), h.id] });
    mail.start();
  }

  async function report(id) {
    return paseo.transcript(id, undefined, 250);
  }
  /** What was said, the latest of it that has room. Each message says who wrote it, and its lines are quoted, so that no text can pass for the next message. */
  function excerpts(said, limit, { id, name }) {
    const out = [];
    let room = limit;
    for (const m of said.toReversed()) {
      if (isCheck(m)) continue; // the provider's error can quote what set the check off
      const { who, quoted = false } = m.role === "assistant" ? { who: name, quoted: true } : writtenBy(m, id), text = handoverText(m.text, m.role);
      const all = `${who}:\n${(quoted ? text.replace(/\[Map\]/gi, "(map)") : text).replace(/^/gm, "> ")}`;
      if ((room -= all.length + 2) < 0) {
        out.unshift("Earlier messages are left out.");
        break;
      }
      out.unshift(all);
    }
    return out.join("\n\n");
  }
  /** Whether the old governor can be asked for a report now. */
  const askable = (town, old) => old && !old.limitStop && old.status !== "error" && allowed(town, old.provider);
  const requestOf = (town, h) => `${paseo.changing(roleOf(town))} Do not start or resume orders or create workers. Only write a handover. Begin with the exact line ${token(h.id, "HANDOVER")}, then list open orders and exactly what was done or still needs doing, each worker and its result, decisions awaiting the player, questions the player has not answered, and promises to others. Mark uncertainties. Then stand by. If more work comes in from another town, do not act on it during this handover.`;
  /** again: the last request, of which nobody knows whether it arrived. Under the same ID Paseo takes it once. False when it cannot be sent that way now. */
  async function ask(town, h, old, again = false) {
    const line = await sender();
    try {
      if (again && !line) return false;
      if (closed) return;
      if (!again) phase(town, h, "report", { asks: (h.asks ?? 0) + 1, named: Boolean(line) });
      if (closed) return;
      const id = `${h.id}-${town.handover.asks}`;
      await (line ? line.send(old.id, { id, text: requestOf(town, h), behavior: "steer" }) : paseo.send(old.id, requestOf(town, h), scratch));
      taken.add(id);
    } catch (error) {
      if (!closed && error.sure) await reject(town, town.handover, `Paseo did not pass on the request for a report. ${h.oldName} stays.`);
      else log("handover request", error.message); // the conversation tells whether it arrived
    } finally {
      line?.close();
    }
  }
  async function snapshot(town, h, place, said) {
    const briefing = briefed(h, said);
    const recorded = [...place.workers.filter((row) => !row.archived),
      ...place.workers.filter((row) => row.archived && row.parentId === h.old).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 10)];
    // Include each settled worker's last result, including one just archived by the old governor.
    const results = [];
    for (const worker of recorded) {
      const words = await report(worker.id).then((entries) => excerpts(entries.slice(-5), 2400, { id: worker.id, name: worker.title ?? "The worker" }), () => "Paseo did not return this worker's conversation. Check it by ID before relying on its result.");
      results.push(`- ${worker.title} (${worker.id}; ${worker.archived ? "archived" : worker.status})\n${words}`);
    }
    if (closed) return;
    const role = roleOf(town), who = h.charter ? `The ${role}, on the model before,` : `The departing ${role}`;
    store.write(notesName(h), (h.charter ? `# What you need on your new model\n\nYou are ${h.oldName} (${h.old}), ${role} ${role === "governor" ? `of ${town.name}, ` : ""}as before. The map wrote this down for you.\n\n`
      : `# Handover for ${town.name}\n\nDeparting ${role}: ${h.oldName} (${h.old}).\n\n`) +
      (briefing.text ? `## ${h.charter ? "Your own report from before the change" : `Departing ${role}'s report`}\n${briefing.plain ? "It came without the agreed first line, so check that it is one.\n\n" : ""}${briefing.text}\n\n`
        : `## Conversation fallback\n${who} could not provide a handover. This is a transcript excerpt, not a confirmed account of what remains. Check the evidence and ask the player about uncertainties.\n\n`) +
      `## Recent conversation (historical context, not new orders)\n${excerpts(said, 32_000, { id: h.old, name: h.oldName }) || "No conversation entries."}\n\n` +
      `## Decisions already awaiting the player\n${waiting(town, Boolean(h.charter)) || h.plan || "No plan was marked as awaiting approval when the change began."}\n\n` +
      (h.report && h.report !== h.plan ? `## Last report before the handover\nCheck whether questions in this report still need the player's answer.\n\n${h.report}\n\n` : "") +
      (h.charter ? `## Heartbeats and schedules\nThey go on as before. Do not recreate them.\n\n`
        : `## Heartbeats and schedules\n${scheduleNote} Do not recreate them without asking the player.\n` +
        (h.heartbeats?.length ? `\nHeartbeats targeting the departing agent:\n${h.heartbeats.map(name => "- " + name).join("\n")}\n` : "") + "\n") +
      `## ${h.charter ? "Your workers\nWhoever is still at work reports to you" : "Settled workers"}\n${results.join("\n\n") || "None."}\n` +
      (h.charter ? `\n## Your charter\n\n${h.charter}\n` : ""), { sure: true });
  }

  async function finish(town, h) {
    // world.json is authoritative if interrupted between here, the mail rewrite and towns.md.
    retarget(town, h.old);
    directory();
    const { old } = await readTown(town, h);
    if (closed) return;
    if (old) await paseo.archive(old.id);
    if (closed) return;
    await removeNotes(h.previousFile);
    if (closed) return;
    put(town, null, { handoverFile: notesName(h) });
    mail.start();
  }

  async function step(town) {
    let h = town.handover;
    if (h.phase === "retire") return finish(town, h);
    if (h.phase === "reject") return cleanup(town, h);
    const place = await readTown(town, h);
    if (closed) return;
    const { old } = place;
    if (old?.waitingOn > 0 && !h.despite?.includes(old.id)) return reject(town, h, pendingWork.replace("governor", roleOf(town)));
    if (place.candidate && place.candidate.provider !== h.model)
      return reject(town, h, `Paseo did not start the model you chose. The current ${roleOf(town)} stays.`);
    if (unread(place, h)) {
      if (now() >= h.until) return reject(town, h, `Paseo did not return the conversation of ${unread(place, h).title}, so nobody knows whether it has finished. The governor stays.`);
      return;
    }
    // It would wake its worker right after the lead it reports to is gone.
    if (mail.forWorkers(town)) return reject(town, h, `A message for a worker is waiting. The ${roleOf(town)} stays, so that it goes out first.`);
    const waited = await undelivered(place);
    if (closed) return;
    if (waited) {
      if (now() >= h.until) return reject(town, h, `Paseo still has a message for ${waited.title}. The governor stays.`);
      return;
    }
    if (working(place, h) && (h.phase === "drain" || now() >= h.until))
      return reject(town, h, `A worker is still running. Wait for it to finish before changing ${roleOf(town)}.`);
    if (working(place, h)) return;
    if (mail.has((m) => m.town === town.id && ["sending", "checking"].includes(m.state))) {
      if (now() >= h.until) return reject(town, h, `An earlier message is still on its way. The ${roleOf(town)} stays.`);
      return;
    }
    const queued = mail.queued(h.old);
    const said = await report(h.old).catch((error) => {
      if (now() < h.until) throw error;
      return null;
    });
    if (!said) return reject(town, h, `Paseo did not return the departing conversation. The ${roleOf(town)} stays.`);
    if (closed) return;
    if (queued.some((id) => !said.some((m) => m.mark === id))) {
      if (now() >= h.until) return reject(town, h, `Paseo still has messages for the departing ${roleOf(town)}. The ${roleOf(town)} stays.`);
      return;
    }
    if (queued.length) mail.confirm(queued);
    if (h.phase === "drain") {
      if (oldBusy(h, old)) {
        if (now() >= h.until) return reject(town, h, `The departing ${roleOf(town)} is still working. Try again when it is quiet.`);
        return;
      }
      if (askable(town, old)) return ask(town, h, old);
      if (!h.without) return reject(town, h, `${h.oldName} cannot write a report any more. Nothing was changed. You can change without it.`);
      phase(town, h, "fallback");
      h = town.handover;
    }
    if (["report", "fallback"].includes(h.phase)) {
      if (oldBusy(h, old)) {
        if (now() >= h.until) return reject(town, h, `The departing ${roleOf(town)} did not settle. The ${roleOf(town)} stays.`);
        return;
      }
      const wrote = briefed(h, said), able = askable(town, old);
      if (h.phase === "report" && !(wrote.text && !wrote.plain)) {
        if (able && now() < h.until) { // the request may still arrive, and an answer still get longer
          if (!wrote.asked && h.named && !taken.has(`${h.id}-${h.asks}`)) await ask(town, h, old, true);
          return;
        }
        if (able && !wrote.asked && h.asks < ASKS) return ask(town, h, old);
        if (!wrote.text && !h.without) return reject(town, h, `${h.oldName} ${able ? "did not write" : "stopped before it had written"} a report. Nothing was changed. You can try again, or change without it.`, { silent: Boolean(able) });
      }
      await snapshot(town, h, place, said);
      if (closed) return;
      phase(town, h, "launch");
      if (closed) return;
      try {
        await launch(town, h, join(home, notesName(h)));
      } catch (error) {
        if (closed) return;
        if (error.sure || paseo.unreachable(error))
          return reject(town, town.handover, `Paseo could not start the new model. The current ${roleOf(town)} stays.`);
        log("handover launch", error.message); // reconcile by label; do not start a second agent
      }
      return;
    }
    const { candidate } = place;
    if (!candidate || busy(candidate)) {
      if (now() >= h.until) return reject(town, h, `The new ${roleOf(town)} did not become ready. The current ${roleOf(town)} stays.`);
      return;
    }
    const first = await report(candidate.id).catch((error) => {
      if (now() < h.until) throw error;
      return []; // then it is not ready either
    });
    if (closed) return;
    if (candidate.status === "error" || !first.some((m) => m.role === "assistant" && signal(m.text.trim(), h.id, "READY"))) {
      if (candidate.status !== "error" && now() < h.until) return;
      return reject(town, h, `The new ${roleOf(town)} could not read the handover. The current ${roleOf(town)} stays.`);
    }
    if (oldBusy(h, old)) {
      if (now() >= h.until) return reject(town, h, `The departing ${roleOf(town)} is still working. The ${roleOf(town)} stays.`);
      return;
    }
    // Refresh the briefing before promotion: a worker may have finished while the successor was starting.
    await snapshot(town, h, place, said);
    if (closed) return;
    const checked = await readTown(town, h);
    if (closed) return;
    if (working(checked, h) || mail.forWorkers(town) || changed(old, checked.old) || changed(candidate, checked.candidate) ||
      differentWorkers(checked.workers, place.workers)) return;
    // Paseo archives attached children with the parent. Save town membership before erasing the parent label.
    const attached = checked.workers.filter((row) => !row.archived && row.parentId === h.old);
    if (attached.length) save();
    for (const worker of attached) {
      await paseo.detach(worker.id);
      if (closed) return;
    }
    const final = await readTown(town, h);
    if (closed || working(final, h) || changed(old, final.old) || changed(candidate, final.candidate) ||
      differentWorkers(final.workers, checked.workers) || final.workers.some((w) => !w.archived && w.parentId === h.old)) return;
    takeOffice(town, h, candidate, said);
    await finish(town, town.handover);
  }

  function kick() {
    if (closed || leaving || pending) return pending;
    clearTimeout(timer);
    const active = towns().filter((t) => t.handover);
    if (active.length) pending = Promise.all(active.map((town) => step(town).catch((error) => log("handover", error.message))))
      .finally(() => {
        pending = null;
        if (!closed && !leaving) timer = setTimeout(kick, retryMs).unref();
      });
    return pending;
  }
  return {
    /** The same file for a governor that stays, on another model in another program. charter: what it is. Returns the path. */
    async brief(town, { id, charter, plan, report: latest }) {
      const { governor: g } = town, h = { id, charter, plan, report: latest, old: g.id, oldName: g.name };
      const place = await readTown(town, h);
      await snapshot(town, h, place, await report(g.id));
      return join(home, notesName(h));
    },
    /** That file is no longer needed. */
    forget: (id) => removeNotes(notesName({ id })),
    request(town, person, model, plan, options) {
      const old = town.governor;
      put(town, { id: randomUUID().replaceAll("-", ""), old: old.id, oldName: old.name, person, model, plan, ...options,
        phase: "drain", until: now() + WAIT }, { handoverError: null, silent: null });
      kick();
    },
    /** A run reply can be lost, including one so late that the town has already given up. */
    async sweep(rows) {
      for (const row of rows) {
        const town = towns().find((t) => t.id === row.labels["civ.town"]);
        if (town?.failedHandovers?.includes(row.labels["civ.handover"]) && row.id !== town.governor.id)
          await paseo.archive(row.id).catch((error) => log("late handover", error.message));
      }
    },
    kick,
    /** Takes no further step. The one under way still ends. */
    leave() { leaving = true; clearTimeout(timer); },
    close() { closed = true; clearTimeout(timer); },
  };
}
