// An on-disk inbox for finds prepared on the player's behalf. Never writes to the inbox.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { NAME } from "./public/people.js";
import { TOWN_NAME } from "./scouting.mjs";
import { openStore } from "./store.mjs";

export const PREPARED_LOOK_MS = 60_000;
const MAX = 32_000;
const HEADER = /^# ([^\r\n]+)\r?\nPurpose: ([^\r\n]+)\r?\nRegions: ([^\r\n]+)\r?\nGovernor: ([^\r\n]+)\r?\n[\t ]*\r?\n/;

export function parsePrepared(text) {
  const header = HEADER.exec(text);
  if (!header) throw Error("needs Name, Purpose, Regions and Governor at the top");
  const [, title, charter, regions, person] = header;
  const name = title.trim().replace(/\s+/g, " "), governor = person.trim().replace(/\s+/g, " "), purpose = charter.trim();
  const names = regions.split(",").map((part) => part.trim());
  if (!TOWN_NAME.test(name) || !purpose || purpose.length > 400 || names.some((n) => !n) || !NAME.test(governor))
    throw Error("invalid town name, purpose, regions or governor name");
  const [summary, urgency, ...rest] = text.slice(header[0].length).trimEnd().split(/\r?\n[\t ]*\r?\n/);
  const rank = /^How urgent: (found now|soon|can wait)\b[\s\S]+$/i.exec(urgency ?? "")?.[1].toLowerCase();
  if (!summary?.trim() || /^\s*#/.test(summary) || !rank) throw Error("needs a summary and a How urgent paragraph");
  const body = rest.join("\n\n"), start = body.search(/^## /m);
  const sections = start < 0 ? "" : body.slice(start);
  if (!/\n[^\s#]/.test(sections) || /(?:^|\n)## [^\n]+$/.test(sections) || !text.endsWith("\n"))
    throw Error("needs finished sections and a final newline");
  return { name, purpose, summary: summary.trim(), prepared: { governor, names, rank, urgency: urgency.slice("How urgent: ".length).trim() } };
}

export function preparedRegions(find, regions) {
  const missing = [], ids = new Set();
  for (const name of find.prepared.names) {
    const region = regions.find((r) => r.name === name);
    if (region) ids.add(region.id);
    else missing.push(name);
  }
  find.regions = [...ids];
  find.prepared.missing = missing;
}

const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.nlink === b.nlink && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

function read(path) {
  const before = lstatSync(path);
  if (!before.isFile()) throw Error("not a plain Markdown file");
  if (before.nlink !== 1) throw Error("has more than one hard link");
  if (before.size > MAX * 4) throw Error(`longer than ${MAX} characters`);
  if (Date.now() - before.mtimeMs < 2_000) throw Error("still fresh; waiting for the writer to finish");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!sameFile(before, fstatSync(fd))) throw Error("changed while opening it");
    const bytes = Buffer.allocUnsafe(before.size);
    let read = 0;
    while (read < bytes.length) {
      const n = readSync(fd, bytes, read, bytes.length - read, null);
      if (!n) throw Error("ended while reading it");
      read += n;
    }
    if (!sameFile(before, fstatSync(fd)) || !sameFile(before, lstatSync(path))) throw Error("changed while reading it");
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (text.length > MAX) throw Error(`longer than ${MAX} characters`);
    if (text.includes("\0")) throw Error("contains a NUL; not Markdown text");
    return { text, date: before.mtime.toISOString().slice(0, 10) };
  } finally {
    closeSync(fd);
  }
}

/** Each accepted file has a permanent receipt in world.json, even when the find has gone. */
export function preparedInbox(home, log) {
  const dir = join(dirname(home), "prepared"), skipped = new Map();
  let notes;
  const skip = (name, reason) => {
    if (skipped.get(name) !== reason) log("prepared", `${JSON.stringify(name)}: ${reason}`);
    skipped.set(name, reason);
  };
  return function scan(receipts, accept) {
    let names;
    try {
      if (!lstatSync(dir).isDirectory()) throw Error("inbox is not a plain directory");
      names = readdirSync(dir).sort();
      skipped.delete("prepared/");
    } catch (error) {
      if (error.code !== "ENOENT") skip("prepared/", error.message);
      return;
    }
    const seenNames = new Set(receipts.map((r) => r.file)), seenIds = new Set(receipts.map((r) => r.id));
    for (const name of names) {
      if (name.startsWith(".") || name === "FORMAT.md" || seenNames.has(name)) continue;
      try {
        if (!/\.md$/i.test(name)) throw Error("not a plain Markdown file");
        const { text, date } = read(join(dir, name));
        const id = "prepared-" + createHash("sha256").update(text).digest("hex");
        if (seenIds.has(id)) continue;
        const find = { id, ...parsePrepared(text), unitId: null, question: "" };
        find.prepared.date = date;
        accept(find, { id, file: name }, () => {
          notes ??= openStore(join(home, "scouts"));
          notes.write(id + ".md", text, { sure: true });
        });
        seenIds.add(id);
        skipped.delete(name);
      } catch (error) {
        skip(name, error.message);
      }
    }
  };
}
