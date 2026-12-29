// What a town can specialise in: a workspace and its repositories.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { projectCheckout, projectLabel, regionGroups } from "./installation.mjs";

export const WHOLE = projectCheckout;

/** Regions of a checkout, whole workspace first. Empty when there is no checkout. */
export function readRegions(checkout) {
  const manifest = join(checkout, "projects.json");
  if (!existsSync(manifest)) return [];
  const { projects } = JSON.parse(readFileSync(manifest, "utf8"));
  const described = new Map(projects.map((p) => [p.path, p.description]));
  const groups = regionGroups
    ? Object.entries(regionGroups).map(([group, names]) => [group, names.split(" ")])
    : [["Repositories", projects.map((p) => p.path).filter((name) => /^[\w-][\w.-]*$/.test(name))]];
  return [
    { id: WHOLE, ...projectLabel, description: "The whole workspace" },
    ...groups.flatMap(([group, names]) =>
      names
        .filter((name) => existsSync(join(checkout, "repositories", name, ".git")))
        .map((name) => ({ id: WHOLE + "/" + name, name, group, description: described.get(name) || "" }))),
  ];
}

/** Where a region lives, relative to the checkout. */
export const regionPath = (id) => (id === WHOLE ? "." : "repositories/" + id.slice(WHOLE.length + 1));
