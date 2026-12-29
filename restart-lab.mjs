// A restart at every moment. Runs something the player does, keeps a copy of the disk and of Paseo after every single change to
// either, starts the app on each copy and lets it come to rest. Then it must be as if nothing had been asked, or all done.
import fs from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { NOWHERE, standInDaemon, standInReceipts } from "./testing-daemon.mjs";
import { inlinePaseo, openStage } from "./testing.mjs";

let watch = null;
inlinePaseo();
// Only now, or each of their calls would start a process.
const bridge = await import("./bridge.mjs"), { lookAgain } = await import("./paseo-send.mjs");
const rename = fs.renameSync;
mock.method(fs, "renameSync", (from, to) => {
  rename(from, to);
  watch?.(String(to));
});
syncBuiltinESMExports();

const plain = (t) => t.replace(/[a-f\d]{8}-[a-f\d-]{27}|\b[a-f\d]{12,40}\b/g, "ID").replace(/\s+/g, " ");
/** What each agent was told. */
const heard = (p) => Object.fromEntries(p.agents.map((a) => [a.name + (a.archivedAt ? " (archived)" : ""), p.logs[a.id].filter((i) => i.type === "user_message").map((i) => plain(i.text).slice(0, 60)).sort()]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));

/** What everybody would see: who runs, who heard what how often, and how the world stands. IDs made after the cut differ, so they are left out. */
export async function scene(stage) {
  const p = await stage.read(), w = await stage.game.state(), title = (id) => p.agents.find((a) => a.id === id)?.name ?? "nobody";
  return {
    agents: p.agents.filter((a) => !a.archivedAt).map((a) => a.name).sort(),
    workspaces: p.workspaces.filter((x) => !x.archived).length,
    heard: heard(p),
    permits: (p.permits ?? []).map(([, r]) => r),
    towns: w.towns.map((t) => ({ name: t.name, governor: t.governor.name, is: title(t.governor.id), handover: t.handover?.phase ?? null, error: t.handoverError ?? null, agents: t.agents?.length })),
    units: w.units.map((u) => [u.type, u.study ? [u.study.done ? "done" : "at it", u.agent?.id ? "has agent" : "no agent"].join(", ") : null, u.failure ? "FAILED: " + plain(String(u.failure.title ?? u.failure.message ?? u.failure)) : null].filter(Boolean).join(" ")),
    advisors: (w.advisors ?? []).map((a) => [a.name, a.failure?.detail, a.agent?.status].join(" ")),
    messages: w.messages.filter((m) => m.state !== "delivered").map((m) => m.path + " " + m.state),
    decisions: w.decisions.map((d) => [d.state, d.answer?.state ?? "", d.answer?.option ?? "", d.moot?.reason ?? ""].join(" ")),
    comments: w.decisions.flatMap((d) => d.comments ?? []).map((c) => c.text),
  };
}

/** Lets the app work until nothing changes any more, also what it leaves for later. Returns when the last change came. */
export async function rest(stage, minutes = 6) {
  let was = "", changed = stage.clock;
  for (let n = 0, same = 0; n < 60 && same < 3; n++) {
    await stage.game.state();
    await stage.game.settled();
    stage.clock += n < 8 ? 3_000 : 30_000;
    const is = JSON.stringify(await scene(stage));
    if (is !== was) changed = stage.clock;
    same = is === was && n >= 8 + minutes * 2 ? same + 1 : 0;
    was = is;
  }
  return changed;
}

/**
 * @param {(stage:object, receipts:object)=>Promise<Function>} setting prepares a stage, and returns what the player does then. receipts: see standInReceipts
 * @param again whether each cut is also tried with a device that got no answer and asks the same again after the restart
 * @param line whether messages go to Paseo directly, as on a real one, or else through its command line
 * @param meanwhile what happens while the app is down
 * @returns {Promise<{before:object, after:object, cuts:{at:string, had:object, scene:object, waited:number, logged:string[], again:boolean, refused?:string}[]}>}
 * had: the scene's `heard` at the cut.
 */
export async function cutEverywhere(setting, { options = {}, minutes, again = false, line = true, meanwhile } = {}) {
  const stage = await openStage(options), copies = [];
  const receipts = standInReceipts((id, text, as) => bridge.send(id, text, join(stage.root, "daemon"), undefined, as)), daemon = line && standInDaemon({}, { ...receipts, take: (message) => receipts.take(message), onPath: false });
  try {
    const act = await setting(stage, receipts);
    await stage.game.settled();
    if (line) await stage.paseo((p) => { p.listen = NOWHERE; });
    lookAgain();
    const before = await scene(stage), kept = await mkdtemp(join(tmpdir(), "civ-cuts-"));
    try {
      const keep = (at) => {
        const dir = join(kept, String(copies.length));
        fs.cpSync(stage.root, dir, { recursive: true, filter: (f) => !/\.lock$|\.tmp$|checkout/.test(f) });
        // The stand-in writes a receipt before it delivers. When something else changes in between, this copy of Paseo has no such message yet.
        const talks = fs.readFileSync(join(dir, "bin/paseo.json"), "utf8"), isThere = ([, { print }]) => talks.includes(JSON.stringify(JSON.parse(print)[0]).slice(1, -1));
        copies.push({ dir, at, clock: stage.clock, taken: [...receipts.receipts].filter(isThere) });
      };
      watch = (to) => { if (to.startsWith(stage.root)) keep(to.slice(stage.root.length + 1).replace(/^bin\/paseo\.json$/, "PASEO") + " #" + copies.length); };
      await Promise.resolve(act()).catch((error) => copies.push({ error: error.message }));
      await rest(stage, minutes);
      watch = null;
      const after = await scene(stage), cuts = [];
      await stage.stop();
      for (const { dir, at, clock, taken, error, repeats } of copies.flatMap((copy) => (again && !copy.error ? [copy, { ...copy, repeats: true }] : [copy]))) {
        if (error) { cuts.push({ at: "refused", error }); continue; }
        await cp(dir, stage.root, { recursive: true, force: true }); // the same path, because the world names its folders
        for (const name of await gone(dir, stage.root)) await rm(join(stage.root, name), { recursive: true, force: true });
        Object.assign(stage, { clock: clock + 4000 });
        stage.logged.length = 0;
        receipts.receipts.clear();
        for (const [key, receipt] of taken) receipts.receipts.set(key, receipt); // Paseo went on running
        const had = heard(await stage.read());
        await meanwhile?.(stage);
        stage.open();
        const from = stage.clock;
        let refused;
        if (repeats) {
          await stage.game.state();
          await Promise.resolve(act()).catch((e) => { refused = e.message; });
        } else await stage.game.settled(); // no page is open: what waits goes out before anybody looks
        const until = await rest(stage, minutes);
        cuts.push({ at, had, scene: await scene(stage), logged: [...stage.logged], waited: Math.round((until - from) / 1000), again: Boolean(repeats), refused });
        await stage.stop();
      }
      return { before, after, cuts };
    } finally {
      watch = null;
      await rm(kept, { recursive: true, force: true });
    }
  } finally {
    if (daemon) daemon.stop();
    await stage.close().catch(() => {});
  }
}
async function gone(dir, root) {
  const list = (d) => new Set(fs.readdirSync(d, { recursive: true }).map(String)), had = list(dir);
  return [...list(root)].filter((n) => !had.has(n) && !n.startsWith("checkout") && !/\.lock$/.test(n));
}
/** Where two scenes differ, in one line each. */
export const differs = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
