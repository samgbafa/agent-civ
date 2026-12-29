import { chmodSync, copyFileSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { transientToolDir } from "./advisor-tools.mjs";

const ADVISOR = /^advisors\/[^/]+$/;
const TOOLBELT = /^advisors\/[^/]+\/toolbelt$/;
const VERSIONS = /^advisors\/[^/]+\/toolbelt\/versions(?:\/|$)/;
const POINTERS = /^advisors\/[^/]+\/toolbelt\/current$/;

/** Puts a copy of a file in the place of another one, whatever that one's rights are. Only the owner may read it. */
export function replace(source, target) {
  const fresh = target + ".tmp";
  rmSync(fresh, { force: true });
  copyFileSync(source, fresh);
  chmodSync(fresh, 0o600);
  renameSync(fresh, target);
}

/** Copies a world for the owner's eyes only. A .tmp file is one the server is still writing. */
export function copyWorld(from, to) {
  copyTree(from, to);
}

export function copyTree(from, to, path, strict = path !== undefined) {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  chmodSync(to, 0o700);
  const immutable = path && VERSIONS.test(path), shelf = strict && TOOLBELT.test(path), pointers = strict && POINTERS.test(path);
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = join(from, entry.name), target = join(to, entry.name);
    const child = path === undefined ? undefined : path ? path + "/" + entry.name : entry.name;
    // Validate the source entries before a file-only copy can silently make them look absent.
    if (strict && (shelf && entry.name === "current" || entry.name === "toolbelt" && ADVISOR.test(path)) && !entry.isDirectory())
      throw new InconsistentSnapshot(`${child} is not a directory`);
    if (pointers && !entry.isFile()) throw new InconsistentSnapshot(`${child} is not a regular file`);
    if (entry.isDirectory()) {
      if (shelf && transientToolDir(entry.name)) continue;
      copyTree(source, target, child, strict);
    } else if (entry.isFile() && (immutable || !entry.name.endsWith(".tmp"))) {
      try {
        if (immutable) {
          // No app temporaries inside a published version. Tool files may themselves end in .tmp.
          rmSync(target, { force: true });
          copyFileSync(source, target);
          chmodSync(target, 0o600);
        } else replace(source, target);
      } catch (error) {
        if (error.code !== "ENOENT" || strict && (immutable || pointers)) throw error;
      }
    }
  }
}

export class InconsistentSnapshot extends Error {}

