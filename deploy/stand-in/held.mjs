#!/usr/bin/env node
// reads: ../../public/demo-held.js
// Stands in for the check that holds feedback back, with invented texts. It answers like the real held.mjs. To try the page with a
// server, point your fixture at this stand-in, never at an installed check.
// What it knows is in held.json, next to the name it was started by: { items:[{ id, hold, kind, heldAt, reason, url, text }], decided:{ "<hold>": { id, decision, sha256 } } }.
// For tests: gone on an item: its original does not exist any more. sum on an item: another sha256 than its text has. wait: { <command>: ms }. fail: { <command>: a code }, or "crash", "garbage", "slow". calls: true writes every call to calls.jsonl.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { demoHeld } from "../../public/demo-held.js";

const [command, id, decision, sum, hold] = process.argv.slice(2), dir = dirname(resolve(process.argv[1])), file = join(dir, "held.json");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
function end(answer, code = 0) {
  writeFileSync(1, JSON.stringify(answer) + "\n");
  process.exit(code);
}
const no = (code, error) => end({ error, code }, 1);
function load() {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { items: demoHeld(), decided: {} };
  }
}
function save(all) {
  writeFileSync(file + process.pid, JSON.stringify(all));
  renameSync(file + process.pid, file);
}

const all = load(), trouble = all.fail?.[command], decided = all.decided ??= {};
if (all.calls) appendFileSync(join(dir, "calls.jsonl"), JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env), cwd: process.cwd() }) + "\n");
if (all.wait?.[command]) await new Promise((done) => setTimeout(done, all.wait[command]));
if (trouble === "crash") throw Error("It fell over while reading: " + all.items[0]?.text);
if (trouble === "garbage") { writeFileSync(1, all.items[0]?.text ?? "garbage"); process.exit(0); }
if (trouble === "slow") await new Promise((done) => setTimeout(done, 60_000));
if (trouble) no(trouble, "It did not work: " + all.items[0]?.text);

const it = all.items.find((it) => it.id === id);
if (command === "list") end({ items: all.items.map(({ text, sum, gone, ...it }) => it) });
const was = decided[hold];
if (command === "decide" && was?.id === id && was.decision === decision && was.sha256 === sum) end({ id, decision });
if (!it || (command === "decide" && it.hold !== hold)) no(was || Object.values(decided).some((d) => d.id === id) ? "decided" : "unknown", "This hold does not wait");
if (it.gone && (command === "show" || sum !== "-")) no("gone", "The original does not exist any more");
const { sum: other, ...rest } = it, right = other ?? sha256(it.text);
if (command === "show") end({ ...rest, sha256: right });
if (command !== "decide" || !["pass", "drop"].includes(decision) || (sum === "-" && decision !== "drop")) no("failed", "Use list, show or decide");
if (!it.gone && sum !== right) no("changed", "The text has changed");
all.items = all.items.filter((other) => other !== it);
decided[hold] = { id, decision, sha256: sum };
save(all);
end({ id, decision });
