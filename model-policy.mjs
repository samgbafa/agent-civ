import { refuse } from "./refusal.mjs";

// Saved world v1: town.model is the primary Paseo model ID; town.backupModels is the ordered list
// chosen by the player (missing means none). Runtime state belongs to the governor, never the policy:
// governor.model is the actual Paseo model ID; governor.modelSince is epoch ms; governor.modelReason is plain text or null.
// Continuation owns timing, account selection and quiet-turn checks. This function only says where it may go.
export const backupsOf = (town) => Array.isArray(town.backupModels) ? town.backupModels : [];

/**
 * The model that the map leads a governor back to: the one that the player chose for it (`choice`), else the main one. A choice
 * that the player has taken off the list since counts no more.
 */
export const homeOf = (town) => (town.choice && backupsOf(town).includes(town.choice) ? town.choice : town.model);

/** Where the map may take a governor by itself: that one first, the others in the player's order. */
export function governorModels(town) {
  const all = [town.model, ...backupsOf(town)], home = homeOf(town);
  return home === town.model ? all : [home, ...all.filter((id) => id !== home)];
}

/** Where OMP itself may move an agent, by its settings on this machine: the list of its model, then the lists of those. Paseo model IDs. */
export function machineModels(chains, model) {
  const found = [], ask = [model.replace(/^omp\//, "")];
  for (const id of ask) for (const entry of chains[id] ?? chains[id.split("/")[0] + "/*"] ?? chains.default ?? []) {
    const next = String(entry).replace(/:[a-z]+$/, "");
    if (!ask.includes(next)) ask.push(next), found.push("omp/" + next);
  }
  return found;
}

/** Validate at the player's write boundary. A removed model may still be read from an older world. */
export function checkModelPolicy(catalog, model, backupModels = []) {
  const known = (id) => catalog.some((m) => m.id === id);
  if (!known(model)) refuse("Choose a model from the list");
  if (!Array.isArray(backupModels) || backupModels.some((id) => !known(id))) refuse("Choose backup models from the list");
  if (backupModels.includes(model) || new Set(backupModels).size !== backupModels.length)
    refuse("Choose each model only once");
  return { model, backupModels };
}
