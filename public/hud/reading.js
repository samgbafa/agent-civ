// What the player has really seen. Something an agent said counts as read once its end was on the screen for a moment.
import { present } from "./game.js";

const SETTLE = 400; // ms. Flicking past is not reading
const shown = new Set(); // agent ID and key of every message whose end was in sight, in the panel or in a conversation
const name = (agent, key) => agent + " " + key;
export const wasShown = (agent, key) => shown.has(name(agent, key));

/**
 * Watches the ends of messages in something that scrolls: { look, stop }.
 * @param ends the messages that are there now: [[key, element]]
 * @param seen called when another one has been read
 */
export function eyes(agent, scroller, ends, seen) {
  const since = new Map(); // key -> when its end came into sight
  let timer;
  function look() {
    clearTimeout(timer);
    const now = performance.now(), { top, bottom } = scroller.getBoundingClientRect(), here = new Set();
    let next = Infinity, news = false;
    for (const [key, el] of present() && scroller.clientHeight ? ends() : []) {
      if (wasShown(agent, key)) continue;
      const end = el.getBoundingClientRect().bottom;
      if (end <= top || end > bottom + 8) continue;
      here.add(key);
      if (!since.has(key)) since.set(key, now);
      const wait = since.get(key) + SETTLE - now;
      if (wait > 0) next = Math.min(next, wait);
      else news = Boolean(shown.add(name(agent, key)));
    }
    for (const key of since.keys()) if (!here.has(key)) since.delete(key);
    if (next < Infinity) timer = setTimeout(look, next + 10);
    if (news) seen();
  }
  return { look, stop: () => clearTimeout(timer) };
}
