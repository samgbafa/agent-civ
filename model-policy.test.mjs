import assert from "node:assert/strict";
import { test } from "node:test";
import { checkModelPolicy, governorModels, machineModels } from "./model-policy.mjs";

const neon = "antigravity/gemini-4-neon", swe = "omp/devin/swe-2", sol = "omp/openai-codex/gpt-6.2-sol";
const catalog = [neon, swe, sol, "omp/anthropic/claude-opus-5-6"].map((id) => ({ id }));

test("governors only use the primary and explicitly chosen backups, in player order", () => {
  assert.deepEqual(governorModels(checkModelPolicy(catalog, neon, [sol, swe])), [neon, sol, swe]);
  assert.deepEqual(governorModels({ model: swe }), [swe]); // before the setting existed
  assert.deepEqual(governorModels(checkModelPolicy(catalog, neon, [])), [neon]);
});

test("follows OMP's own lists as OMP does: the exact model before its provider, and on from there, without a circle", () => {
  const chains = { "anthropic/claude-opus-5-6": ["openai-codex/gpt-6.2-sol:high"], "openai-codex/*": ["devin/swe-2", "anthropic/claude-opus-5-6"], "devin/swe-2": [] };
  assert.deepEqual(machineModels(chains, "omp/anthropic/claude-opus-5-6"), [sol, swe]);
  assert.deepEqual(machineModels(chains, swe), []);
  assert.deepEqual(machineModels({}, sol), []);
});

test("the editor refuses repeat and removed backups rather than silently changing the list", () => {
  for (const list of [[neon], [swe, swe], ["antigravity/removed"], null])
    assert.throws(() => checkModelPolicy(catalog, neon, list), { status: 400 });
});
