// The way from a card to the page of OpenKey or npm. The map needs a few seconds to prepare the sign-in, and a phone lets a page
// open only in the tap itself. So the tap opens an empty page that goes on once the link is there. Where there is none, as in an
// app on the home screen, this page itself goes there. The link then stays on the card, to tap or to copy: it never leads nowhere
// without a word. It is only in this page's memory, and approving takes the player's passkey.
// An app on the home screen has no other pages: what it opens has another session, or does not open at all.
import { isAlone } from "./device.js";
import { copy, h } from "./dom.js";
import { game } from "./game.js";
import { icon } from "./icons.js";
import { isAway, post, uploads } from "./link.js";
import { cmd, fault, isBusy, run, toast } from "./ui.js";
import { isBusySpeaking } from "./voice.js";

const HOSTS = ["openkey.so", "www.npmjs.com"], BACK = "civ-doorway", PATIENCE = 70_000;
const links = new Map(); // request ID -> { url, until }: what the map has checked and handed to this page
const going = new Map(); // request ID -> the folder of the secret whose sign-in is being prepared: a card can offer several
const keyOf = (id) => "doorway:" + id;
/**
 * The link that is out, or null. A sign-in has one end, and the server says in the state which one holds now. A link with another end
 * is from a sign-in that the map has deleted since, after a No for example, and an approval there would be worth nothing.
 */
const linkOf = (id, until) => {
  const link = links.get(id);
  return link && link.until === until && until > Date.now() ? link.url : null;
};

const valueOf = (name) => getComputedStyle(document.documentElement).getPropertyValue(name);
const isSite = (url) => { const { protocol, host } = new URL(url); return protocol === "https:" && HOSTS.includes(host); };
/** Whether this page may go away: what is being uploaded or said would be cut off, and what was pasted would be gone. */
const isFree = () => !uploads.busy() && !isBusySpeaking() && ![...document.querySelectorAll("input.paste")].some((field) => field.value);

/**
 * Leads to the sign-in in the tap that calls this. scope: the folder of the secret that is meant. first: what has to be done before, such as
 * saving what was pasted, so that one tap does for both. When it says false, nothing is opened. Null when something is under way already.
 */
export function prepare(id, { scope, first } = {}) {
  if (isBusy(keyOf(id))) return null;
  going.set(id, scope);
  const page = isAlone() ? null : window.open("", "_blank");
  if (page) Object.assign(page.document.body, { textContent: `${first ? "Saving it, and preparing" : "Preparing"} the sign-in. This takes a few seconds.`, style: `margin:20vh 24px;text-align:center;font:20px system-ui;background:${valueOf("--surface")};color:${valueOf("--ink")}` });
  return run(keyOf(id), async () => {
    try {
      if (first && !(await first())) return page?.close();
      const { url, until } = await post("approvals/open", { id, scope }, PATIENCE);
      if (!isSite(url)) throw Error("That is not a page for a sign-in");
      links.set(id, { url, until });
      if (page) {
        if (page.closed) return;
        page.opener = null; // OpenKey learns nothing of the map
        page.location.replace(url);
      } else if (isFree()) here(id, url); // or the link on the card is enough
    } catch (error) {
      page?.close();
      throw error;
    }
  });
}
/** The link for a next step that is sure to come, so that the tap leads there at once. */
export const fetchLink = (id, scope) => !isBusy(keyOf(id)) && run(keyOf(id), async () => {
  going.set(id, scope);
  const { url, until } = await post("approvals/open", { id, scope }, PATIENCE);
  if (!isSite(url)) throw Error("That is not a page for a sign-in");
  links.set(id, { url, until });
});
function here(id, url) {
  try { sessionStorage.setItem(BACK, id); } catch { /* then the feed opens at its beginning */ }
  location.assign(url);
}

/** The choice that leads there. until: when the link ends that is out for this request and folder, by the server's state, and ends says it in words. */
export function doorway(id, { label, site, until, ends, scope }) {
  const url = linkOf(id, until), waits = isBusy(keyOf(id)), busy = waits && going.get(id) === scope, k = keyOf(id) + (scope ? ":" + scope : ""), inside = [icon("seal", 22), h("span", null, busy ? `Preparing ${site === "openkey.so" ? "OpenKey" : "npm"}…` : label), h("small", null, ends && !busy ? `${site}, until ${ends}` : site)];
  if (!url) return [h("button", { type: "button", class: "choice", "data-k": k, "aria-disabled": waits ? "true" : null, onclick: () => prepare(id, { scope }) }, inside), going.get(id) === scope && fault(keyOf(id))];
  return [h("a", { class: "choice", "data-k": k, href: url, target: "_blank", rel: "noopener", onclick: (e) => {
    if (!isAlone() || !isFree()) return;
    e.preventDefault();
    here(id, url);
  } }, inside),
    h("div", { class: "doorway" }, h("span", null, "Did nothing open?"),
      h("a", { class: "btn plain", href: url, onclick: (e) => { e.preventDefault(); here(id, url); } }, "Open it here"),
      cmd("copy:" + id, "Copy the link", async () => toast(await copy(url) ? "Copied. Open it where you are signed in to OpenKey" : "This browser does not let the map copy it"), { cls: "plain" }))];
}
// Whatever leads out needs a connection. Without one, an empty page would say so worse.
globalThis.document?.addEventListener?.("click", (e) => {
  const link = isAway() && e.target.closest?.("a[target=_blank]");
  if (!link || /^(?:blob|data):/.test(link.href)) return;
  e.preventDefault();
  toast("That page needs a connection, and there is none right now");
}, true);
globalThis.addEventListener?.("pageshow", (e) => { if (e.persisted) doorway.cameFrom(); }); // the page is as it was left
/** What a card has to be drawn anew for. */
doorway.stateOf = (id) => [linkOf(id, links.get(id)?.until), isBusy(keyOf(id))];
/** Whether the player comes back from there: then the card of the request is the place to show. */
doorway.isBack = () => { try { return sessionStorage.getItem(BACK) !== null; } catch { return false; } };
/** The request whose page the player comes back from, once. */
doorway.cameFrom = () => {
  try {
    const id = sessionStorage.getItem(BACK);
    sessionStorage.removeItem(BACK);
    return id;
  } catch { return null; }
};
