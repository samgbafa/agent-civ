// Local action receipts. Append ordinarily; replace atomically when shedding old rows or folding a retry.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { openStore } from "./store.mjs";

const FILE = "hands.jsonl";
const MAX_BYTES = 1024 * 1024;
const RECENT = 30;
const REPEAT_MS = 60_000;

export const brief = (text, max) => text.length > max ? text.slice(0, max - 1) + "…" : text;
const line = (row) => JSON.stringify(row) + "\n";

function sizeOf(file) {
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && !info.isFile()) throw Error("The local command log is not a regular file");
  return info?.size ?? 0;
}

/** Read at most one log's worth, even when upgrading from a world with an unbounded log. */
function tail(file, size) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw Error("The local command log is not a regular file");
    const buffer = Buffer.allocUnsafe(Math.min(size, MAX_BYTES)), offset = size - buffer.length;
    let used = 0;
    while (used < buffer.length) {
      const n = readSync(fd, buffer, used, buffer.length - used, offset + used);
      if (!n) break;
      used += n;
    }
    const bytes = buffer.subarray(0, used);
    // The leading line may be cut by the read limit, and the trailing line by a crash.
    const first = offset ? bytes.indexOf(10) + 1 : 0;
    return bytes.toString("utf8", first, Math.max(first, bytes.lastIndexOf(10)));
  } finally { closeSync(fd); }
}

export function openHandsLog(home, log) {
  const file = join(home, FILE), store = openStore(home);
  let rows = new Map(), latest, notes;
  function seen(row) {
    const old = rows.get(row.id);
    if (old || row.at !== undefined) rows.set(row.id, { ...old, ...row });
    notes = undefined;
  }

  function rewrite(next, budget, required) {
    // Preserve the changes the player can see even if refusals account for most of the bytes.
    const newest = Array.from(next.values()).reverse(), keep = new Map();
    let bytes = 0, changes = 0;
    const add = (row) => {
      if (keep.has(row.id)) return true;
      const text = line(row), size = Buffer.byteLength(text);
      if (bytes + size > budget) return false;
      keep.set(row.id, text);
      bytes += size;
      return true;
    };
    if (required && !add(next.get(required))) throw Error("The local command record is too big");
    for (const row of newest) if (row.outcome && row.outcome !== "refused" && changes++ < RECENT) add(row);
    for (const row of newest) if (!keep.has(row.id)) add(row);
    const kept = new Map(), lines = [];
    for (const [id, row] of next) if (keep.has(id)) {
      kept.set(id, row);
      lines.push(keep.get(id));
    }
    store.write(FILE, lines.join(""), { sure: true, again: true });
    rows = kept;
    notes = undefined;
  }

  try {
    const size = sizeOf(file);
    let damaged = false;
    if (size) for (const text of tail(file, size).split("\n")) if (text) {
      try {
        const { id, at, by, order, action, summary, outcome, reason, key, count } = JSON.parse(text);
        if (typeof id !== "string") throw Error();
        if (at !== undefined && (!Number.isFinite(at) || typeof by?.id !== "string" || typeof by.name !== "string" ||
          typeof order !== "string" || typeof action !== "string")) throw Error();
        const detail = {
          ...(typeof summary === "string" && { summary: brief(summary, 500) }),
          ...(typeof reason === "string" && { reason: brief(reason, 400) }),
          ...(["refused", "accepted", "uncertain"].includes(outcome) && { outcome }),
          ...(typeof key === "string" && key.length === 64 && { key }),
          ...(Number.isSafeInteger(count) && count > 1 && { count }),
        };
        if (at !== undefined) latest = id;
        seen(at === undefined ? { id, ...detail } : {
          id, at, by, order: brief(order, 1000), action: brief(action, 80), ...detail,
        });
      } catch { damaged = true; }
    }
    if (damaged) log("local command log", "Skipping unreadable records");
    if (size > MAX_BYTES) rewrite(rows, MAX_BYTES / 2);
  } catch (error) {
    // No latch: a missing, repaired or writable replacement can be used without a restart.
    if (error.code !== "ENOENT") log("local command log", error.message);
  }

  function record(row, whole) {
    try {
      const size = sizeOf(file);
      // A fresh line even if a crash cut the previous record short.
      const text = "\n" + line(row);
      if (!size) {
        // If the log vanished, include the intent in a result that would otherwise be an orphan.
        store.write(FILE, line(whole), { sure: true, again: true });
      } else if (size + Buffer.byteLength(text) > MAX_BYTES) {
        const next = new Map(rows).set(whole.id, whole);
        rewrite(next, MAX_BYTES / 2, whole.id);
        return;
      } else appendFileSync(file, text, { flag: constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW, flush: true });
    } catch (error) {
      throw Object.assign(Error("cannot write the local command log: " + error.message), { disk: true });
    }
    seen(rows.has(row.id) ? row : whole);
  }

  return {
    begin(row) {
      const previous = rows.get(latest);
      record(row, row);
      latest = row.id;
      return previous;
    },
    finish(row, previous, details) {
      if (latest === row.id && previous?.key && details.key === previous.key &&
        row.at >= previous.at && row.at - previous.at <= REPEAT_MS && rows.has(previous.id)) {
        const next = new Map(rows);
        next.delete(row.id);
        next.set(previous.id, { ...previous, at: row.at, count: (previous.count ?? 1) + 1 });
        rewrite(next, MAX_BYTES, previous.id);
        latest = previous.id;
      } else record(details, { ...row, ...details });
    },
    notes() {
      if (notes) return notes;
      const changes = [], pending = [], refused = [];
      for (const { id, at, by, order, summary, outcome, count } of Array.from(rows.values()).reverse()) {
        const list = outcome === "refused" ? refused : outcome ? changes : pending;
        if (list.length >= RECENT) continue;
        const said = summary ?? `${by.name} asked for a local change; the map has not recorded its result.`;
        list.push({ id, at, summary: count > 1 ? `${said} (${count} attempts)` : said, order: brief(order.replace(/\s+/g, " ").trim(), 500) });
        if (changes.length === RECENT && refused.length === RECENT) break;
      }
      return (notes = changes.concat(pending.slice(0, RECENT - changes.length), refused));
    },
  };
}
