// reads: nothing
// One sign-in flow, either in front of a fresh page or over an open map that must not reload.
import { admit, forget, isOurs, lastGone, ticket } from "/copy.js";

const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? "", className: cls ?? "" });
const standalone = document.querySelector("#signin");
let panel = standalone, protectedMap = null, resume, blocked = null, allow, flow = 0;
let isSure = true; // whether the server has said how this session stands. Not while there is no connection

/** OpenKey's program. Whoever is signed in never needs it, so it is loaded with the first sign-in prompt. */
let OpenKey = null, loading = null, tries = 0;
/** Prompts that follow each other wait for the same load. One that hangs is given up, but still counts when it arrives after all. */
function loadOpenKey() {
  if (OpenKey) return;
  return loading ??= new Promise((done, fail) => {
    setTimeout(fail, 12_000);
    // Some browsers remember that a module did not load, so another try gets another address.
    import("/vendor/openkey.js" + (tries++ ? "?try=" + tries : "")).then((it) => done(OpenKey = it.OpenKey), fail);
  }).catch((error) => {
    loading = null;
    throw error;
  });
}

async function call(path, body) {
  const options = { signal: AbortSignal.timeout(12_000) };
  if (body) Object.assign(options, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const response = await fetch("/auth/" + path, options);
  if (!isOurs(response)) throw new TypeError("Something else than Agent Civ has answered");
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(typeof data === "string" ? data : "Agent Civ could not sign you in."), { status: response.status });
  return data;
}
function emblem() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 42 46", width: 42, height: 46, class: "access-emblem", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const paths = document.createElementNS(svg.namespaceURI, "path");
  paths.setAttribute("d", "M21 2 39 12.5v21L21 44 3 33.5v-21ZM21 9l2.8 11.2L35 23l-11.2 2.8L21 37l-2.8-11.2L7 23l11.2-2.8ZM21 2v3m0 36v3M3 12.5l3 1.7m30 17.6 3 1.7m0-21-3 1.7M6 31.8l-3 1.7");
  paths.setAttribute("fill", "none");
  paths.setAttribute("stroke", "currentColor");
  paths.setAttribute("stroke-width", "1.35");
  svg.append(paths);
  return svg;
}
function button(text, fn, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
}
function screen(title, message, locked, devices = false) {
  const heading = el(standalone ? "h1" : "h2", title);
  heading.id = "access-title";
  const problem = el("p", "", "access-problem");
  problem.setAttribute("role", "alert");
  panel.replaceChildren(emblem(), heading, ...(message ? [el("p", message)] : []));
  panel.classList.toggle("access-locked", locked);
  panel.classList.toggle("device-sheet", devices);
  if (standalone) {
    panel.hidden = false;
    document.body.classList.remove("access-opening");
    document.title = title + " · Agent Civ";
  }
  return (error) => {
    problem.textContent = error;
    if (!problem.isConnected) panel.append(problem);
  };
}
function close() {
  if (panel.open) panel.close();
  flow++;
}
/**
 * The page to sign in stands where the map should be. A browser leaves the cookie out of the first request when the player comes from
 * another site, also with Back, so that alone does not mean that the session is over. A request from this page has the cookie.
 */
const AGAIN = "civ-again", SOON_MS = 5000;
async function begin() {
  const id = ++flow;
  panel.hidden = true;
  document.body.classList.add("access-opening");
  let status;
  try {
    status = await call("status");
  } catch (error) {
    if (id !== flow) return;
    screen("Agent Civ did not answer", error.status ? error.message : "Check your connection. Your drafts, waiting messages and files are still here.", false);
    panel.append(button("Try again", begin, "access-primary"), button("Sign in", () => signIn(false, false), "access-secondary"));
    return;
  }
  if (id !== flow) return;
  if (!status.signedIn) {
    void forget(); // the texts of the offline copy
    return signIn(!status.protected, false);
  }
  if (!isAgain()) return mapAgain();
  // The session is valid, but the map did not come even so. By itself this page would go round in circles.
  screen("You are signed in", "Your browser did not open the map by itself.", false);
  panel.append(button("Open the map", () => mapAgain(), "access-primary"));
}
/** Whether this page has just tried to open the map. The map takes the mark away. */
function isAgain() {
  try {
    const was = Number(sessionStorage.getItem(AGAIN));
    sessionStorage.setItem(AGAIN, Date.now());
    return Date.now() - was < SOON_MS;
  } catch {
    return performance.getEntriesByType("navigation")[0]?.type === "reload";
  }
}
function mapAgain(protectedState = true) {
  if (standalone) {
    if (location.pathname === "/signin") location.replace("/" + location.search + location.hash);
    else location.reload();
    return;
  }
  close();
  showAccount(protectedState);
  const done = allow;
  blocked = allow = null;
  document.body.classList.remove("access-checking", "access-refused");
  done?.();
  resume?.();
  document.dispatchEvent(new Event("civ:signed-in"));
}
/** Signed in just now. On the page of the map, the offline copy begins again. */
function opened() {
  mapAgain();
  if (!standalone) void ask();
}
function problem(error) {
  if (error?.code === "USER_CANCELLED") return "OpenKey was closed. Try again when you’re ready.";
  if (error?.code === "POPUP_BLOCKED") return "Allow pop-ups for this address, or open this same address in Safari or Chrome and try again.";
  if (/^SIWE_ORIGIN_REFUSED\b/.test(error?.message ?? "") || error?.code === "SIWE_ORIGIN_REFUSED") {
    return "OpenKey refused to sign this request because the map address didn’t match. Reopen your usual Agent Civ address and try again.";
  }
  if (error?.status || error?.message && !error?.code && error.name === "Error") return error.message;
  return "OpenKey did not answer. Check your connection and try again.";
}
function pending(button, text) {
  button.disabled = true;
  button.textContent = text;
}
function signIn(protect, expired, error) {
  const id = ++flow;
  const showError = screen(protect ? "Protect your map" : expired ? "Sign in again" : "Sign in to Agent Civ",
    protect ? "Choose the OpenKey that should be allowed to open this map." : expired ?
      "Your session ended. Your drafts, waiting messages and files are still here." :
      "Use the OpenKey that protects this map.", expired);
  /** The button works only once the program is here: a browser lets a popup open in the tap itself, not after a wait. */
  async function ready() {
    if (!OpenKey) pending(action, "Loading OpenKey…");
    try {
      await loadOpenKey();
      if (id !== flow) return;
      action.textContent = "Continue with OpenKey";
    } catch {
      if (id !== flow) return;
      showError("OpenKey did not load. Check your connection and try again.");
      action.textContent = "Try again";
    }
    action.disabled = false;
    if (!standalone) action.focus();
  }
  const action = button("Continue with OpenKey", async () => {
    if (!OpenKey) {
      showError("");
      return ready();
    }
    // OpenKey's popup starts in this tap. On HTTP, only the popup needs WebAuthn, on openkey.so itself.
    const openkey = new OpenKey({ host: "https://openkey.so", appName: "Agent Civ", mode: "popup" });
    pending(action, "Waiting for OpenKey…");
    try {
      const { address, keyId, keyType } = await openkey.connect();
      if (id !== flow) return;
      if (keyType !== "MANAGED") throw Error("Choose a key managed by OpenKey, not an external wallet.");
      const { message, nonce } = await call("challenge", { address });
      if (id !== flow) return;
      screen("Sign the request", "OpenKey will ask you to sign a message for this map. It is not a transaction.", expired);
      const sign = button("Sign with OpenKey", async () => {
        pending(sign, "Waiting for your signature…");
        try {
          const { signature } = await openkey.signMessage({ message, keyId });
          if (id !== flow) return;
          const result = await call("verify", { nonce, signature });
          if (id !== flow) return;
          if (result.signedIn) return opened();
          screen("Is this your OpenKey?", "Once you confirm, only this address can sign in to your map.", expired);
          const confirm = button("Protect this map", async () => {
            pending(confirm, "Protecting the map…");
            try {
              await call("protect", { ticket: result.ticket });
              opened();
            } catch (error) {
              if (id === flow) signIn(true, expired, problem(error));
            }
          }, "access-primary");
          panel.append(el("code", result.address), confirm);
          secondary(expired);
          confirm.focus();
        } catch (error) {
          if (id === flow) signIn(protect, expired, problem(error));
        }
      }, "access-primary");
      panel.append(sign);
      secondary(expired);
      sign.focus();
    } catch (error) {
      if (id === flow) {
        showError(problem(error));
        action.disabled = false;
        action.textContent = "Continue with OpenKey";
      }
    }
  }, "access-primary");
  panel.append(action);
  secondary(expired);
  if (error) showError(error);
  if (!standalone) {
    if (!panel.open) panel.showModal();
  }
  ready();
}
function secondary(locked) {
  if (!locked && !standalone) panel.append(button("Cancel", close, "access-secondary"));
}
function paintAccount(account) {
  account.hidden = protectedMap === null;
  account.setAttribute("aria-label", protectedMap ? "Devices" : "Protect this with your OpenKey");
  account.textContent = protectedMap ? "Devices" : "Protect map";
}
export function accountButton() {
  const account = button("", () => protectedMap ? devices() : signIn(true, false), "access-account");
  paintAccount(account);
  return account;
}
function showAccount(state) {
  protectedMap = state;
  document.querySelectorAll(".access-account").forEach(paintAccount);
}
async function devices() {
  const id = ++flow;
  const showError = screen("Signed-in devices", "", false, true);
  const waiting = el("p", "Looking for your devices…", "access-note");
  panel.append(waiting);
  secondary(false);
  if (!panel.open) panel.showModal();
  try {
    const { address, devices: sessions } = await call("devices");
    if (id !== flow) return;
    waiting.remove();
    const list = el("ul", "", "access-devices");
    async function signOut(b, path, body) {
      pending(b, "Signing out…");
      try {
        const { signedOut } = await call(path, body);
        if (signedOut) return requireSignIn();
        if (id === flow) devices();
      } catch (error) {
        if (error.status === 401) return requireSignIn();
        if (id === flow) { showError(problem(error)); b.disabled = false; b.textContent = path === "signout" ? "Sign out" : "Sign out everywhere"; }
      }
    }
    for (const device of sessions) {
      const row = el("li"), label = el("span", device.device + (device.current ? " · This device" : ""));
      label.append(el("small", `${new URL(device.origin).host} · ${new Date(device.seen).toLocaleDateString()}`));
      const out = button("Sign out", () => signOut(out, "signout", { id: device.id }));
      out.setAttribute("aria-label", "Sign out " + (device.current ? "this device" : device.device));
      row.append(label, out);
      list.append(row);
    }
    const all = button("Sign out everywhere", () => {
      if (window.confirm("Sign out of Agent Civ on every device, including this one?")) signOut(all, "signout-all", {});
    }, "access-secondary");
    const [{ versionLine }, { usageBox }, { offlineBox }, { installLine }] = await Promise.all([import("/hud/version.js"), import("/hud/usage-box.js"), import("/hud/offline-box.js"), import("/hud/install.js")]); // not on the page to sign in
    if (id !== flow) return;
    panel.lastChild.before(el("code", address), list, all);
    panel.append(...[offlineBox(), installLine(), usageBox(), versionLine()].filter(Boolean));
  } catch (error) {
    if (id !== flow) return;
    if (error.status === 401) return requireSignIn();
    waiting.remove();
    showError(!error.status && ticket() ? "There is no connection. Your devices, and signing out, need one." : problem(error));
    panel.append(button("Try again", devices, "access-secondary"));
    if (!error.status) document.addEventListener("civ:connected", () => { if (id === flow && panel.open) devices(); }, { once: true });
    if (!ticket()) return;
    const { offlineBox } = await import("/hud/offline-box.js").catch(() => ({}));
    if (id === flow && offlineBox) panel.append(offlineBox());
  }
}

export const signInNeeded = () => blocked !== null;
/** The session was refused, or the player has signed out. The offline copy goes with it. */
export function requireSignIn() {
  void forget();
  if (!blocked) {
    document.body.classList.add("access-refused"); // nothing of the map can be seen. What was not sent yet is still there afterwards
    blocked = new Promise((resolve) => { allow = resolve; });
    signIn(false, true);
    document.dispatchEvent(new Event("civ:signin-required"));
  }
  return blocked;
}
export function attachSignIn(onResume) {
  resume = onResume;
  panel = el("dialog", "", "access-panel");
  panel.setAttribute("aria-labelledby", "access-title");
  panel.addEventListener("cancel", (e) => { e.preventDefault(); if (!blocked) close(); });
  document.body.append(panel);
  try { sessionStorage.removeItem(AGAIN); } catch { /* then there is no mark either */ }
  /** The line is often not there yet in the moment the player comes back. That is no reason to ask for the key. */
  async function patient(tries) {
    try {
      return await call("status");
    } catch (error) {
      if (error.status || !tries) throw error;
      await new Promise((go) => setTimeout(go, 700));
      return patient(tries - 1);
    }
  }
  async function check(back = false) {
    try {
      const since = lastGone(), status = await patient(back ? 3 : 0);
      isSure = true;
      if (status.protected && !status.signedIn) return void requireSignIn();
      // Without an owner nobody could sign out, and an older server or one where it is switched off says nothing of a copy.
      if (!(status.signedIn && status.offline)) await forget();
      else if (!(await admit(status.offline, since))) return check(back); // signed out in another tab meanwhile. The server says how it is now
      const state = status.recovery ? null : status.protected;
      if (blocked) mapAgain(state);
      else {
        showAccount(state);
        if (back) resume();
      }
    } catch (error) {
      isSure = Boolean(error.status);
      const mayStay = !error.status && Boolean(ticket()); // no connection, and the copy may be read for as long as that lasts
      // An old version can still run the map but cannot manage its devices.
      showAccount(mayStay || null);
      if (mayStay) {
        if (back) resume();
      } else if (error.status === 404) {
        if (blocked) {
          close();
          allow();
          blocked = allow = null;
          document.body.classList.remove("access-refused");
        }
        if (back) resume();
      } else if (back) {
        requireSignIn();
        panel.append(button("Check again", () => check(true), "access-secondary"));
        return;
      }
    }
    document.body.classList.remove("access-checking");
  }
  addEventListener("pagehide", (e) => { if (e.persisted) document.body.classList.add("access-checking"); });
  addEventListener("pageshow", (e) => { if (e.persisted) check(true); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && (blocked || protectedMap === null || !isSure)) check(); });
  ask = check;
  check();
}
let ask = () => {};
/** The server answers again. If it could not say before how this session stands, it says so now. */
export function confirmSession() {
  if (isSure) return;
  isSure = true;
  ask();
}
/** The worker leaves /signin alone. Remove only its registration, not the copy, the session, or what is waiting to go out. */
function repairOpening() {
  const problem = screen("Repair the map", "Use this if Agent Civ does not open. Your drafts and waiting messages stay on this device.", false);
  const repair = button("Repair opening the map", async () => {
    repair.disabled = true;
    let timer;
    try {
      const remove = async () => (await navigator.serviceWorker?.getRegistration("/"))?.unregister();
      await Promise.race([remove(), new Promise((_, no) => { timer = setTimeout(no, 3000); })]);
    } catch {
      problem("The browser did not answer. Close the other Agent Civ tabs, then try again.");
      repair.disabled = false;
      return;
    } finally {
      clearTimeout(timer);
    }
    screen("Ready to reopen", "Sign-in and saved work have not been changed.", false);
    const open = button("Open the map", () => location.replace("/" + location.hash), "access-primary");
    panel.append(open);
    open.focus();
  }, "access-primary");
  panel.append(repair);
}
if (standalone) {
  if (location.pathname === "/signin" && new URLSearchParams(location.search).has("repair")) repairOpening();
  else {
    begin();
    addEventListener("pageshow", (e) => {
      if (e.persisted) call("status").then((s) => { if (s.signedIn) mapAgain(); }).catch(() => {});
    });
  }
}
