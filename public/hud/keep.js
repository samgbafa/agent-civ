// What this device remembers. When the browser keeps nothing (private browsing, a full disk), it lasts as long as the page.
import { demo } from "./game.js";

function storage(area) {
  const memory = new Map(); // the demo stays in here, away from the real world's things
  const names = () => { try { return Object.keys(area()); } catch { return []; } };
  return {
    get(key) {
      try { return JSON.parse(memory.get(key) ?? (demo === null ? area().getItem(key) : null)); } catch { return null; }
    },
    set(key, value) {
      const text = JSON.stringify(value);
      try {
        if (demo !== null) throw null;
        area().setItem(key, text);
        memory.delete(key);
      } catch { memory.set(key, text); }
    },
    remove(key) {
      memory.delete(key);
      try { if (demo === null) area().removeItem(key); } catch { /* it was never there */ }
    },
    keys: (prefix) => [...new Set([...memory.keys(), ...(demo === null ? names() : [])])].filter((k) => k.startsWith(prefix)),
    /** Whether all of it survives a reload. */
    whole: () => demo !== null || !memory.size,
    /** Whether something kept here survives a reload. Nothing in the demo has to. */
    safe: (key) => demo !== null || !memory.has(key),
  };
}
export const keep = storage(() => localStorage);
export const tab = storage(() => sessionStorage);
