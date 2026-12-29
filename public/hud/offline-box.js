// What this device keeps for times without a connection, at the foot of the devices window: how much of it is there, from when, and a button to
// bring all of it up to date, before a flight.
import { bytes } from "/files.js";
import { LASTS } from "/copy.js";
import { h, live, plural } from "./dom.js";
import { isAway } from "./link.js";
import { whatIsKept } from "./offline.js";
import { near } from "./said.js";
import { ROOM, saveNow, saving } from "./saving.js";

const LOOK_MS = 3000, SOON_MS = 400;
const FRESH_MS = 600_000; // so long all of it counts as here, although something can be new since
export function offlineBox() {
  const title = h("h3", { id: "offline-title" }), says = h("p", { role: "status" }), bar = h("progress", { "aria-label": "How much is saved", hidden: true }), more = h("p");
  const button = h("button", { type: "button", class: "access-secondary", onclick: () => { saveNow(); void look(); } }, "Save everything now");
  const box = h("section", { class: "access-usage", "aria-labelledby": "offline-title", hidden: true }, title, says, bar, h("div", null, button), more);
  let timer = null;
  async function look() {
    clearTimeout(timer);
    const it = await whatIsKept().catch(() => null), { running, now, done, total, failed } = saving, isWhole = it?.ready && it.whole && Date.now() - it.whole.at < FRESH_MS;
    box.hidden = !it;
    if (it) {
      title.textContent = "Without a connection: " + (now ? "saving…" : !it.ready ? "not ready yet" : isWhole || isAway() ? "ready" : running ? "getting the newest" : "ready");
      live(says, [it, now, failed, isWhole], () => [!it.ready ? "Leave the map open for a minute with a connection, or save everything now."
        : `This device has the app, your cards, ${plural(it.chats, "chat")}, ${plural(it.pages, "report")} and ${plural(it.pictures, "picture")}, from ${near(it.asOf)}. ${bytes(it.text)} of text${it.shown ? ` and ${bytes(it.shown)} of pictures` : ""}.`,
      isWhole ? " That is everything." : it.whole ? ` Everything was here at ${near(it.whole.at)}.` : "", it.whole?.left > 0 && ` ${plural(it.whole.left, "picture")} stay out: there is room for ${bytes(ROOM)}.`, failed && !running && !isAway() && " Something did not come. It is tried again."]);
      Object.assign(bar, { hidden: !now, max: Math.max(1, total), value: done });
      button.disabled = now || isAway();
      button.textContent = now ? `Saving… ${done} of ${total}` : "Save everything now";
      live(more, [], () => `Chats of workers stay when you have opened them. Secrets, and links to sign in, are not kept, but nobody looks into a picture. All of it goes when you sign out, and ${LASTS / 86_400_000} days after the last connection.`);
    }
    if (box.isConnected) timer = setTimeout(look, saving.now ? SOON_MS : LOOK_MS);
  }
  setTimeout(look);
  return box;
}
