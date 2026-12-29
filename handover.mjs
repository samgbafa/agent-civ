// What the player was writing at one address of this server, on its way to another one. A browser keeps the two apart, and
// only the secure one may use the microphone. It is in memory only: until it has arrived, the first address keeps it too.
import { randomBytes } from "node:crypto";
import { refuse } from "./refusal.mjs";

const LIFE = 3_600_000; // enough to sign in over there
const MOST = 20;

export function createHandover(ticks = () => performance.now()) {
  const all = new Map(); // id -> { what, until }
  return {
    put(what) {
      for (const [id, { until }] of all) if (until < ticks() || all.size >= MOST) all.delete(id);
      const id = randomBytes(16).toString("hex");
      all.set(id, { what, until: ticks() + LIFE });
      return { id };
    },
    /** Gives it out, once. */
    take(id) {
      const { what, until } = all.get(id) ?? {};
      all.delete(id);
      return until >= ticks() ? what : refuse("It is not here any more", 404);
    },
  };
}
