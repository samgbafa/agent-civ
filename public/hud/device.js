// What this device is called, so that another one can say where a file still is: "phone 3fk2c91a". The word is for the player,
// the rest tells two phones apart.
import { newId } from "./outbox.js";
import { keep } from "./keep.js";

const { userAgent = "", maxTouchPoints = 0 } = globalThis.navigator ?? {};
export const KIND = /iPhone|Android.*Mobile/.test(userAgent) ? "phone" : /iPad|Android/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1) ? "tablet" : "computer";
let id = keep.get("device");
if (typeof id !== "string") keep.set("device", id = newId().slice(0, 12));
export const HERE = KIND + " " + id;
/** Whether this is the app on the home screen. */
export const isApp = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
/** Whether that app has no pages beside it: on an iPhone what it opens has another session, or does not open. On a computer it opens in the browser, with the same one. */
export const isAlone = () => isApp() && !("onbeforeinstallprompt" in globalThis);
/** Where a file was attached, when that was another device: "your phone". Null when it was this one, or nobody knows. */
export function elsewhere(file) {
  if (!file.by || file.by === HERE) return null;
  const [kind] = file.by.split(" ");
  return (kind === KIND ? "your other " : "your ") + (["phone", "tablet"].includes(kind) ? kind : "computer");
}
