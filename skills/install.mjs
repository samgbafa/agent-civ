// Shows agents the skills in this folder, with links, so that an update of the app is an update of its skills.
//   node skills/install.mjs            says what is where, and changes nothing
//   node skills/install.mjs install    adds the links that are missing
//   node skills/install.mjs remove     takes away the links that lead here, and nothing else
import { lstatSync, mkdirSync, readdirSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve, sep } from "node:path";

import { skillDirectories } from "../installation.mjs";

const HERE = import.meta.dirname, home = homedir();
/** Where programs look for the skills of a user. */
const PLACES = process.env.CIV_SKILL_DIRS === undefined
  ? skillDirectories.map(([path, label]) => [join(home, path), label])
  : process.env.CIV_SKILL_DIRS.split(delimiter).filter(Boolean).map((path) => [resolve(home, path), "configured"]);
const command = process.argv[2];
if (process.argv.length > 3 || ![undefined, "install", "remove"].includes(command)) {
  console.error("Use: node skills/install.mjs [install|remove]");
  process.exit(2);
}
// The links would lead nowhere as soon as the worktree is gone.
if (command === "install" && HERE.split(sep).includes(".worktrees")) {
  console.error("This is a worktree. Run it in the folder that the app runs from.");
  process.exit(1);
}

let taken = false;
for (const { name } of readdirSync(HERE, { withFileTypes: true }).filter((entry) => entry.isDirectory())) for (const [place, who] of PLACES) {
  const source = join(HERE, name), link = join(place, name), there = lstatSync(link, { throwIfNoEntry: false });
  const ours = there?.isSymbolicLink() && readlinkSync(link) === source;
  let state = ours ? "there" : there ? "TAKEN by something else, left alone" : "missing";
  if (command === "remove" && ours) {
    unlinkSync(link);
    state = "removed";
  } else if (command === "install" && !there) {
    mkdirSync(place, { recursive: true });
    symlinkSync(source, link);
    state = "added";
  }
  taken ||= Boolean(there) && !ours;
  console.log(`${link} (${who}): ${state}`);
}
if (taken) process.exitCode = 1;
