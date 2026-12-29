// Which version of the app this is: the commit, when it went live here, and what the last merge brought, in its own words.
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { resolve } from "node:path";

/** What a merge brought: "Merge main: text while you speak" -> "Text while you speak". */
export const subjectOf = (merge) => merge.replace(/^Merge (?:[^:]*: *)?/, "").replace(/^./u, (c) => c.toUpperCase());

/** { commit, at, what }, or null where there is no repository. An update moves HEAD, so that file has its time. A restart does not. */
export function versionOf(dir) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();
  try {
    return {
      commit: git("rev-parse", "--short", "HEAD"),
      at: Math.round(statSync(resolve(dir, git("rev-parse", "--git-path", "HEAD"))).mtimeMs),
      what: subjectOf(git("log", "-1", "--first-parent", "--merges", "--format=%s") || git("log", "-1", "--format=%s")),
    };
  } catch {
    return null;
  }
}
