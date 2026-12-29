// What the player can see of the usage notes and do about them, at the foot of the devices window.
import { h } from "./dom.js";
import { lost, read } from "./link.js";

const WHAT = "They say which screens you open and for how long, how long a card was in view before you decided, and where taps, the connection, dictation or uploads went wrong. They never hold anything you write, say or read. Agents that work on this app use them to improve it. After 90 days they are deleted.";

export function usageBox() {
  const box = h("section", { class: "access-usage", "aria-labelledby": "usage-title" });
  async function ask(wish) {
    try {
      paint(await read(await fetch("/api/usage/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(wish), signal: AbortSignal.timeout(12_000) })), wish.forget);
    } catch (error) {
      box.querySelector("[role=status]")?.replaceChildren(lost(error).message);
    }
  }
  function paint({ on, days }, deleted) {
    const focused = box.contains(document.activeElement) && document.activeElement.dataset.k;
    const act = (key, label, wish) => h("button", { type: "button", "data-k": key, onclick: () => ask(wish) }, label);
    box.replaceChildren(h("h3", { id: "usage-title" }, on ? "Usage notes: on this machine only" : "Usage notes: off"), h("p", null, on ? WHAT : "Nothing is noted." + (days ? " The notes from before are still on this machine." : "")),
      h("div", null, act("usage", on ? "Turn off" : "Turn on", { on: !on }), days > 0 && act("usage-forget", "Delete all", { forget: true })), h("p", { role: "status" }, deleted && "All notes are deleted."));
    if (focused) (box.querySelector(`[data-k="${focused}"]`) ?? box.querySelector("button")).focus();
  }
  ask({});
  document.addEventListener("civ:connected", () => box.isConnected && !box.childElementCount && ask({}));
  return box;
}
