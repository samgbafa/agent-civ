// The folder that describes an advisor or the chancellor, wherever it lies: read once, and copied into the world.
import { chmodSync, cpSync, existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { refuse } from "./refusal.mjs";

export const MAX_SKILLS = 5 * 1024 * 1024;

/** What a folder with a profile holds: specialist.md or profile.md, and perhaps memories.md and skills/. */
export function readProfile(folder) {
  if (typeof folder !== "string" || !folder.trim() || folder.includes("\0")) refuse("Name the folder with the profile");
  folder = folder.trim();
  if (folder.length > 1000) refuse("That is too long. Keep it under 1000 characters.");
  if (!isAbsolute(folder)) refuse("Give the whole path of the folder");
  const one = (...names) => {
    for (const name of names) try {
      const path = join(folder, name);
      if (!lstatSync(path).isFile()) refuse(`${name} must be a regular file`);
      return readFileSync(path, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") refuse("That folder cannot be read");
    }
    return null;
  };
  let size = 0;
  const measure = (path) => {
    const info = lstatSync(path);
    if (info.isDirectory()) for (const name of readdirSync(path)) measure(join(path, name));
    else if ((size += info.size) > MAX_SKILLS) refuse("Its skills are larger than 5 MB");
  };
  const skillsPath = join(folder, "skills");
  const skills = existsSync(skillsPath) && lstatSync(skillsPath).isDirectory() ? skillsPath : null;
  if (skills) measure(skills);
  return { job: one("specialist.md", "profile.md") ?? refuse("There is no specialist.md or profile.md in that folder"), memories: one("memories.md"), skills };
}

/** Copies them for the owner alone. */
export function copySkills(from, to) {
  cpSync(from, to, { recursive: true, filter: (path) => {
    const info = lstatSync(path);
    return info.isDirectory() || info.isFile();
  } });
  // For the owner alone, who has to be able to write them: a restore writes into every file of the world.
  function own(dir) {
    chmodSync(dir, 0o700);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) own(path);
      else chmodSync(path, 0o600);
    }
  }
  own(to);
}
