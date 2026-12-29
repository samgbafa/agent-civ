// Notes on how the player uses the app, for whoever improves it: usage-report.mjs reads them. They stay on this machine, outside
// the world and so in no backup. public/usage-list.js has all that one can say. Losing some is fine, so nothing here is ever sure.
//   usage/<day>.jsonl   one line for each note: { t: when, v: which opening of the page, what: its name, and its fields }
//   usage/off           is there when the player has turned them off
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fits } from "./public/usage-list.js";

const DAY = 86_400_000;
export const KEEP_DAYS = 90, MOST_BYTES = 512 * 1024; // of one day, so never more than 47 MB
const SWEEP_MS = 6 * 3_600_000;
const MOST = 100; // notes at once
const EARLIER_MS = 3_600_000; // a note can be this old when it comes
export const FILE = /^(\d{4}-\d\d-\d\d)\.jsonl$/;
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);

/** @param {{dir:string, now?:()=>number, log?:Function}} options dir: beside the world, not in it */
export function openUsage({ dir, now = Date.now, log = console.error }) {
  const switchedOff = join(dir, "off");
  let on = !existsSync(switchedOff), from = 0; // from: what a page noted before that, and still brings, is not wanted any more
  const days = () => (existsSync(dir) ? readdirSync(dir).filter((name) => FILE.test(name)) : []);
  const room = () => { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); };
  function sweep() {
    try {
      const oldest = dayOf(now() - KEEP_DAYS * DAY);
      for (const name of days()) if (name.slice(0, 10) < oldest) rmSync(join(dir, name), { force: true });
    } catch (error) {
      log("usage", error.code);
    }
  }
  sweep();
  setInterval(sweep, SWEEP_MS).unref();

  return {
    on: () => on,
    /** Writes notes down, all in one go. One that says anything else than the list allows is left out. v: a number that the page drew when it was opened. notes: [[name, ms ago, fields]] */
    take({ v, notes }) {
      if (!on || !Number.isInteger(v) || v < 0 || v >= 2 ** 32 || !Array.isArray(notes)) return;
      const lines = notes.slice(0, MOST).flatMap((note) => {
        if (!Array.isArray(note) || note.length !== 3) return [];
        const [name, ago, fields] = note;
        return Number.isSafeInteger(ago) && ago >= 0 && ago <= EARLIER_MS && now() - ago >= from && fits(name, fields) ? [JSON.stringify({ t: now() - ago, v, what: name, ...fields }) + "\n"] : [];
      }).join("");
      if (!lines) return;
      const file = join(dir, dayOf(now()) + ".jsonl");
      try {
        room();
        if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) + lines.length <= MOST_BYTES) appendFileSync(file, lines, { mode: 0o600 });
      } catch (error) {
        log("usage", error.code);
      }
    },
    /** What the player sees of it and can do: { on?, forget? } -> { on, days } */
    settings({ on: wanted, forget }) {
      if (forget === true) {
        for (const name of days()) rmSync(join(dir, name), { force: true });
        from = now();
      }
      if (typeof wanted === "boolean" && wanted !== on) {
        room();
        if (wanted) rmSync(switchedOff, { force: true });
        else writeFileSync(switchedOff, "", { mode: 0o600 });
        [on, from] = [wanted, now()];
      }
      return { on, days: days().length };
    },
  };
}
