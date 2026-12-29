// reads: nothing
// The map's own permission to see which secrets there are and to add new ones: the player gives and renews it in OpenKey's window, over this page. What he signs there is for a
// key that only the server has (vault-permit.mjs), so nothing in this page is worth stealing.
import { game } from "./game.js";
import { post } from "./link.js";
import { isBusy, run, toast } from "./ui.js";

const KEY = "adding", SOON = 2 * 24 * 60 * 60_000;
const NONE = { state: "none", lists: false, problem: null, since: null, expiresAt: null, renews: false, leaving: false, key: "checking", added: [] };
export const adding = () => game.state.pasting ?? NONE;
/** Whether the map may add secrets now, and whether that ends within two days. */
export const mayAdd = () => adding().state === "granted" && adding().expiresAt > Date.now();
export const endsSoon = () => mayAdd() && adding().expiresAt - Date.now() < SOON;
export const isAsking = () => isBusy(KEY);
export const addingKey = KEY;
export const day = (at) => new Date(at).toLocaleDateString([], { day: "numeric", month: "long" });

/** Summarize the permission before asking the player to allow it. */
export const MEANS = "With this, the map may see the names of your secrets and add new ones, but never read one. Each new secret gets its own encryption key. Keep the map’s grant private until it is revoked.";
/** Renewing an add-only permission adds listing. */
export const ALSO = "Renewing it also lets the map see the names of your secrets. ";
export const TICK = "Tick “Renew automatically” at OpenKey for 30 days, or it ends after an hour.";
/** What he got, once it is there. */
export const lasting = () => (adding().renews ? "TinyCloud renews it by itself up to its end." : "It is not renewed.");

/** The SDK used for approval and renewal of this grant. */
let OpenKey = null, loading = null, tries = 0;
export function loadOpenKey() {
  if (OpenKey || loading) return loading;
  // Some browsers remember that a module did not load, so another try gets another address.
  loading = import("/vendor/openkey-renew.js" + (tries++ ? "?try=" + tries : "")).then((it) => { OpenKey = it.OpenKey; }, () => {}).finally(() => { loading = null; });
  return loading;
}
const said = (error) => (error?.code === "USER_CANCELLED" ? "OpenKey was closed, so nothing was allowed"
  : error?.code === "POPUP_BLOCKED" ? "This browser did not open OpenKey. Allow pop-ups for the map and tap again"
  : /^(authorize|begin)TinyCloud/.test(error?.message ?? "") ? "OpenKey answered in a way the map does not understand. Tap again"
  : error?.name === "Error" && !error.code || error?.status ? error.message : "OpenKey did not answer. Tap again").replace(/[.\s]+$/, "");

/**
 * Asks for the permission, or for a new one before it ends. Call it in the tap itself: a browser opens a window only there. Resolves to
 * null once the map has it, or to the words for what went wrong.
 */
export async function allowAdding() {
  if (!OpenKey) {
    await loadOpenKey();
    return OpenKey ? "OpenKey was still loading. Tap again" : "OpenKey did not load. Check your connection and tap again";
  }
  if (isBusy(KEY)) return "OpenKey is open already";
  const flow = new OpenKey({ host: "https://openkey.so", appName: "Agent Civ", mode: "popup" }).beginTinyCloudSignIn({ chainId: 1, async verify({ result }) {
    const { signedMessage, signature, renewal } = result;
    for (let tries = 1; ; tries++) try { // what he has approved is not lost because TinyCloud was away for a moment
      await post("approvals/permitted", { signedMessage, signature, renewal }, 60_000);
      return true;
    } catch (error) {
      if (error.status !== 502 || tries === 3) throw error;
    }
  } });
  let wrong = null;
  await run(KEY, async () => {
    try {
      await flow.authorize(async ({ address, keyType }) => {
        if (keyType !== "MANAGED") throw Error("Choose a key managed by OpenKey, not an external wallet");
        const { siwe, jwk, host, lease } = await post("approvals/permit", { address }, 30_000);
        return { protocolVersion: 1, siwe, jwk, host, expiryChangeable: true, renewal: { version: 1, leaseLifetimeSeconds: lease } };
      });
    } catch (error) { wrong = said(error); }
  });
  return wrong;
}
/** The same from a button of its own. */
export async function renew() {
  const wrong = await allowAdding();
  toast(wrong ? wrong + "." : "Done. The map can see which secrets you have, and add new ones.", { bad: Boolean(wrong) });
}
