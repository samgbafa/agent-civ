// Whether the connection is a thin one: slow, or with long delays, as on a plane. Nobody has to say so. It is measured on the answers that come
// anyway. On a thin line the page sends first what the player wrote, then gets the cards, then the rest. It asks less often, gives an answer more
// time, brings nothing on its own account, and loads pictures on a tap.
const LATE_MS = 1500, VERY_LATE_MS = 4000, SOON_MS = 300; // until an answer begins that the server has ready
const ENOUGH = 8000, SLOW = 25, FAST = 60; // bytes that say something about the speed, and bytes in a millisecond
const OFTEN = 3; // so many good answers in a row end it. One big one that came fast does so alone
export const LASTS = 6 * 3_600_000; // so long a page that is opened anew begins as the last one ended

/** @param {{memory:{get:()=>number|null, set:(at:number|null)=>void}, changed?:(is:boolean)=>void, now?:()=>number}} options memory: outlives the page */
export function createThin({ memory, changed = () => {}, now = Date.now }) {
  let is = now() - (memory.get() ?? -Infinity) < LASTS, late = 0, good = 0;
  function set(next) {
    good = late = 0;
    if (next) memory.set(now()); // each time, so that it lasts from the last one on
    else if (memory.get() !== null) memory.set(null);
    if (is === next) return;
    is = next;
    changed(is);
  }
  return {
    is: () => is,
    /** An answer began, which the server had ready, after so long. */
    began(ms) {
      if (ms > VERY_LATE_MS || (ms > LATE_MS && ++late > 1)) return set(true); // one alone that is a little late can be the server
      good = ms < SOON_MS ? good + 1 : 0;
      if (ms > LATE_MS) return;
      late = 0;
      if (is && good >= OFTEN) set(false);
    },
    /** An answer came to its end: bytes on the line, and ms from its beginning. */
    ended(bytes, ms, wait = 0) {
      if (!(bytes >= ENOUGH)) return;
      const speed = bytes / Math.max(1, ms);
      if (speed < SLOW) set(true);
      else if (is && speed > FAST && wait < SOON_MS) set(false);
    },
    /** Nothing came for a long time. The next answer is not trusted at once. */
    silent: () => set(true),
  };
}
