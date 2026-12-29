# What a check of an agent's rules asks

The map gives these questions to the agent that checks the rules of a new governor or advisor. `checking.mjs` reads them from here: the first list goes to every check, the second or third only to one of that role.

## Every role

1. **Mandate.** Does each duty go back to the player's own words? Name what nobody ordered: a duty made out of a remark, or left over from an earlier role.
2. **Can it do that?** Go through the instructions one by one and hold each against the real limits. An instruction that the limits forbid or that no tool can carry out is a finding.
3. **The map's own prompt.** The agent gets the map's prompt and these rules together. Where do they contradict each other, in what to do, in form or in length? The map's prompt stays as it is, so the rules have to give way.
4. **Authority.** Is it clear what the agent may do alone, what needs the player and who decides when two disagree? Does that agree with the laws?
5. **The seam to others.** Does somebody else have the same job or a part of it? Would both know who takes a case that fits both?
6. **The player's words.** Compare every quote and every "the player wants" with the source. Watch for a paraphrase in quotation marks, a rule that reaches further than what was said, and an order that a later one has replaced.
7. **What is missing.** Which settled rule about just this job is not there, although the agent would need it and doesn't read it anyway? Look in the laws and, if they are there, in `AGENTS.md` and `docs/principles.md` at the top of the projects. Nowhere else.
8. **When to leave it.** Do the rules say when nothing needs doing, and what matters more than what? Which one comes from a single case and would do harm in others?
9. **Private things.** Are there keys, open weaknesses, private details or raw dictation in texts that travel further than they should?
10. **The trial.** Follow the rules alone, word for word, on two real examples from the projects and two that you make up, one of them made to go wrong. What would the agent do? A wrong or missing answer is a finding.

## Advisor

- For 2: a visit reads one town's directory, has no network and no live product, and gets pictures only when they were sent along. It does not get the section "You and your copies".
- For 3: compare the form of the report, the heading "## Not checked" and above all what a lesson may contain.
- For 4: an advisor advises. It holds nothing back, approves nothing, repairs nothing and orders nothing.
- For 5: compare `kinds`, `when` and the work itself with the jobs of the other advisors.
- For 9: lessons travel to every town.
- For 10: play a visit that gets only the visit prompt.

## Governor

- For 1: the charter is the player's own words. When it is unclear or contradicts itself, that is a question for the player, never a correction.
- For 2: laws are at most 20 lines of 200 characters. A governor plans and delegates; it does not build.
- For 3: a law that repeats the map's prompt only takes up room. One that contradicts it needs the player's word behind it.
- For 4: the map's prompt says what a governor may do alone and what waits for the player. Do the charter and the laws make that stricter or looser anywhere, is that the player's word, and is it clear for each case?
- For 5: compare the region and the purpose with those of the other towns.
- For 10: play two orders that fit the region, one that can be read in two ways, and one that a law or a limit forbids.
