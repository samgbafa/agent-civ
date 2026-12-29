// The player's No to a request, for as long as it can be undone in a tap. The server tells the agent only after that time.
import { render } from "./game.js";
import { post } from "./link.js";
import { REST_MS } from "./decisions.js";

let last = null; // the No that was said last: { id, at, until, said }
/** The one that rests now, for the bar at the bottom: { id, at, until, text, undo }, in this device's time, or null. */
export const restingNo = () => last && last.until > Date.now() ? { id: last.id, at: last.at, until: last.until, text: "No", undo } : null;

export async function sayNo(id) {
  const mine = last = { id, at: Date.now(), until: Date.now() + REST_MS };
  setTimeout(render, REST_MS + 20);
  render();
  try {
    await (mine.said = post("approvals/deny", { id }));
  } catch (error) {
    if (last === mine) last = null;
    throw error;
  }
}
/** Asks the player again, at once or from History later. */
export async function askAgain(id) {
  await post("approvals/again", { id });
  document.dispatchEvent(new CustomEvent("approval-back", { detail: { id } }));
}
async function undo() {
  const mine = last;
  if (!mine) return;
  last = null;
  render();
  await mine.said?.catch(() => {}); // it may still be on its way
  await askAgain(mine.id);
}
