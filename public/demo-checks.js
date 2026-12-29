// Checks of rules in the demo world.
const HOUR = 3_600_000, CHECK_MS = 6000;
const FOUND = [
  { title: "Two orders about publishing contradict each other", weight: "must", evidence: "The charter says \"publish it right away\" and also \"I want to see every release before it goes out\". Whoever follows one of them breaks the other.",
    replacement: "Should I publish a release by myself, or show it to you first?", player: "Both are your own words, so only you can say which one counts." },
  { title: "A law sends the governor to repair things itself", weight: "should", evidence: "Law 2 says \"fix small bugs yourself\". The map tells every governor that workers build and that it never does.",
    replacement: "Give small bugs to one worker, without a review.", player: null },
];

export function demoChecks({ s, fail }, fresh) {
  const kept = new Map();
  const put = (it, at, findings) => {
    const id = "check-" + (it.id ?? it.name) + "-" + at;
    kept.set(id, { findings, tried: null, notChecked: null, model: "GPT-6.2 Sol" });
    it.check = { id, state: "done", at, verdict: findings.length ? "after changes" : "good", count: findings.length, why: null };
  };
  for (const it of [...s.towns, ...s.advisors]) it.check = null;
  if (!fresh) {
    put(s.towns[0], Date.now() - 26 * HOUR, FOUND);
    put(s.advisors[0], Date.now() - 5 * 24 * HOUR, []);
  }
  return {
    records: (id) => kept.get(id) ?? fail("That check is gone"),
    actions: {
      "rules/check"({ advisorId, townId }) {
        const it = [...s.towns, ...s.advisors].find((it) => it.id === (advisorId ?? townId)) ?? fail("Nobody is there");
        it.check = { id: null, state: "running", at: Date.now(), verdict: null, count: 0, why: null };
        setTimeout(() => put(it, Date.now(), []), CHECK_MS);
      },
    },
  };
}
