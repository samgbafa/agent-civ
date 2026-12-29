// The wall in front of the map: exact-origin wallet proofs and local sessions.
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { addressOf, digest, ensureMachineKey, isSecret, openAccess, prepareRecovery, recoveryLifted, secret } from "./access-store.mjs";
import { Refusal } from "./refusal.mjs";
import { getAddress, verifyMessage } from "./vendor/ethereum-message.mjs";

const DAY = 86_400_000, LIFE = 30 * DAY, PROOF = 5 * 60_000;
const MINUTE = 60_000;
const publicFiles = new Set([
  "/signin", "/signin.css", "/signin.js", "/copy.js", "/vendor/openkey.js",
  "/app.webmanifest", "/icons/app-192.png", "/icons/app-512.png", "/icons/app-full-512.png", // a browser asks for these without the cookie. They say what the map is called and how it looks
  "/worker.js", // the browser asks for it by itself, also while nobody is signed in, and that is how a device hears that it is switched off
  "/look-first.js", "/today.css", "/mist.css", // how the page to sign in looks on this device
  "/fonts/cabin-latin.woff2", "/fonts/cinzel-latin.woff2", "/fonts/hanken-latin.woff2",
]);
const publicPosts = new Set(["/auth/challenge", "/auth/verify", "/auth/protect"]);
const devicePosts = new Set(["/auth/signout", "/auth/signout-all"]);
const machineReads = new Set(["/", "/app.js", "/style.css", "/api/state"]);
export const ADVISOR_READING = "/api/advisor/reading";
/** What only a signed-in owner of a protected map may use, under any network check. */
export const isOwnersOnly = (path) => path === ADVISOR_READING || /^\/api\/(?:terminals|approvals|drafts|held|usage|cities|telegram)(?:\/|$)/.test(path);
const noncePattern = /^[a-f0-9]{32}$/;
const badProof = () => new Refusal(401, "That proof did not sign you in. Try again with the map owner’s OpenKey.");
const cookieName = (origin, name) => (origin.startsWith("https:") ? "__Host-" : "") + "civ-" + name;
function cookie(req, name) {
  for (const pair of (req.headers.cookie ?? "").split(/;\s*/)) {
    if (pair.startsWith(name + "=")) return pair.slice(name.length + 1);
  }
}
function setCookie(res, origin, name, value, ms) {
  const secure = origin.startsWith("https:") ? "; Secure" : "";
  res.appendHeader("Set-Cookie", `${cookieName(origin, name)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ms / 1000}${secure}`);
}
function deviceOf(ua = "") {
  const system = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" :
    /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  const browser = /Edg\//.test(ua) ? "Edge" : /(?:Chrome|CriOS)\//.test(ua) ? "Chrome" :
    /(?:Firefox|FxiOS)\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  return system ? `${browser} on ${system}` : browser;
}

export function createAccess(world, { now = Date.now, elapsed = () => performance.now(), requireOwner = false } = {}) {
  prepareRecovery(world);
  let ledger;
  function accessStore() {
    try { return ledger ??= openAccess(world); }
    catch { throw new Refusal(503, "The sign-in ledger is unavailable. Use the local recovery command."); }
  }
  const machine = Buffer.from(ensureMachineKey(world), "hex");
  const challenges = new Map(), confirmations = new Map();
  const attempts = new Map();
  const watches = new Map(); // what stays open -> its session, or null on an unprotected map
  function endWatches(target) {
    for (const [stop, id] of watches) if (target === undefined || target === id) stop();
  }
  const tooMany = () => new Refusal(429, "Too many sign-in requests. Wait a minute and try again.");
  function limit(req) {
    const at = elapsed();
    // Do not trust a forwarding header for throttling. Bound memory and work even across many tailnet addresses.
    for (const [key, wait] of attempts) if (at >= wait.until) attempts.delete(key);
    for (const map of [challenges, confirmations]) for (const [key, proof] of map) if (at >= proof.until) map.delete(key);
    const peer = req.socket.remoteAddress, total = attempts.get("all"), count = attempts.get(peer);
    if (total?.n >= 60 || count?.n >= 8) throw tooMany();
    for (const [key, saved] of [["all", total], [peer, count]]) {
      if (saved) saved.n++;
      else attempts.set(key, { n: 1, until: at + MINUTE });
    }
  }
  function fromMachine(req, origin) {
    if (req.socket.remoteAddress !== "127.0.0.1" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) return false;
    const value = req.headers.authorization;
    return value?.startsWith("Bearer ") && isSecret(value.slice(7)) && timingSafeEqual(machine, Buffer.from(digest(value.slice(7)), "hex"));
  }
  function browser(req, origin) {
    const value = cookie(req, cookieName(origin, "proof"));
    return isSecret(value) ? value : null;
  }
  function pending(map, id, req, origin) {
    const entry = map.get(id), binding = browser(req, origin);
    if (!entry || entry.origin !== origin || !binding || entry.browser !== digest(binding)) throw badProof();
    map.delete(id);
    if (elapsed() >= entry.until || now() >= entry.expiresAt) throw badProof();
    return entry;
  }
  function challenge(req, res, origin, body) {
    limit(req);
    const address = addressOf(body.address);
    if (!address) throw new Refusal(400, "OpenKey did not give an Ethereum address.");
    const { owner, generation } = accessStore().current();
    const nonce = randomBytes(16).toString("hex"), at = now(), expiresAt = at + PROOF;
    const message = `${new URL(origin).host} wants you to sign in with your Ethereum account:\n${getAddress(address)}\n\n` +
      (owner ? "Sign in to Agent Civ." : "Confirm this account before protecting Agent Civ.") +
      `\n\nURI: ${origin}/\nVersion: 1\nChain ID: 1\nNonce: ${nonce}` +
      `\nIssued At: ${new Date(at).toISOString()}\nExpiration Time: ${new Date(expiresAt).toISOString()}`;
    const binding = browser(req, origin) ?? secret();
    setCookie(res, origin, "proof", binding, PROOF * 2);
    challenges.set(nonce, { address, message, origin, generation, browser: digest(binding), until: elapsed() + PROOF, expiresAt });
    return { nonce, message };
  }
  function issue(res, req, proof, protect = false) {
    const token = secret(), at = now(), store = accessStore();
    store.prune(at - LIFE + 1, at);
    if (!store.issue({
      hash: digest(token), id: randomUUID(), origin: proof.origin, device: deviceOf(req.headers["user-agent"]),
      now: at, owner: proof.address, generation: proof.generation,
    }, protect)) throw badProof();
    setCookie(res, proof.origin, "session", token, LIFE);
  }
  function verify(req, res, origin, { nonce, signature }) {
    if (typeof nonce !== "string" || !noncePattern.test(nonce)) throw badProof();
    const proof = pending(challenges, nonce, req, origin);
    const { owner, generation } = accessStore().current();
    if (generation !== proof.generation || (owner !== null && owner !== proof.address)) throw badProof();
    let recovered;
    if (typeof signature === "string" && /^0x[0-9a-f]{130}$/i.test(signature)) {
      try { recovered = verifyMessage(proof.message, signature).toLowerCase(); } catch { /* malformed signature */ }
    }
    if (recovered !== proof.address) throw badProof();
    if (owner !== null) {
      issue(res, req, proof);
      return { signedIn: true };
    }
    const ticket = secret();
    confirmations.set(digest(ticket), { ...proof, until: elapsed() + PROOF, expiresAt: now() + PROOF });
    return { address: getAddress(proof.address), ticket };
  }
  function session(req, res, origin) {
    const token = cookie(req, cookieName(origin, "session"));
    if (!isSecret(token)) return null;
    const at = now(), store = accessStore();
    const id = store.touch(digest(token), origin, at, at - LIFE + 1);
    if (id) setCookie(res, origin, "session", token, LIFE);
    else store.prune(at - LIFE + 1, at); // expired cookies cannot spring back when the clock is corrected
    return id;
  }

  /** Who asks, for what stays open after the answer has begun: it must end with their right to it. */
  function holder(id, origin) {
    return {
      id,
      alive() {
        try {
          const at = now(), lifted = recoveryLifted(world);
          if (!id) return lifted || accessStore().current().owner === null;
          return !lifted && accessStore().active(id, origin, at, at - LIFE + 1);
        } catch { return false; }
      },
      watch(stop) {
        watches.set(stop, id);
        return () => watches.delete(stop);
      },
    };
  }

  /** Runs after host, Tailscale and origin checks, before any game or static route. */
  async function gate({ req, res, origin, path, json, sendFile, read, offline = () => null }) {
    const get = req.method === "GET";
    if (get && publicFiles.has(path)) {
      await sendFile(path === "/signin" ? "/signin.html" : path);
      return false;
    }
    const lifted = recoveryLifted(world);
    const owner = lifted ? null : accessStore().current().owner;
    if (requireOwner && owner === null) throw new Refusal(503, "Set the map owner using the local recovery command.");
    if (get && path === "/auth/status") {
      const signedIn = owner !== null && !!session(req, res, origin), app = signedIn && await offline();
      // The leave to keep a copy. The mark is another one after a new owner or "Sign out everywhere", and then the copy from before goes.
      const mark = app && digest(`offline:${owner}:${accessStore().current().generation}`).slice(0, 24);
      await json(200, { protected: owner !== null, signedIn, ...(app && { offline: { mark, app } }), ...(lifted && { recovery: true }) });
      return false;
    }
    if (publicPosts.has(path) || devicePosts.has(path)) {
      if (req.method !== "POST" || req.headers.origin !== origin || req.headers["content-type"] !== "application/json") {
        throw new Refusal(403, "Access denied");
      }
      const raw = await read(2048);
      if (!raw) throw new Refusal(413, "Sign-in request is too long.");
      let body;
      try { body = JSON.parse(raw); } catch { /* below */ }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new Refusal(400, "Send a JSON object");
      if (recoveryLifted(world)) throw new Refusal(503, "Emergency lift is on. Use the local recovery command to set an owner.");
      if (path === "/auth/challenge") await json(200, challenge(req, res, origin, body));
      else if (path === "/auth/verify") await json(200, verify(req, res, origin, body));
      else if (path === "/auth/protect") {
        if (!isSecret(body.ticket)) throw badProof();
        const proof = pending(confirmations, digest(body.ticket), req, origin);
        issue(res, req, proof, true);
        await json(200, { signedIn: true });
      } else {
        const id = session(req, res, origin);
        if (!id) throw new Refusal(401, "Sign in to Agent Civ.");
        const target = typeof body.id === "string" ? body.id : id;
        if (path === "/auth/signout-all") {
          accessStore().reset();
          challenges.clear();
          confirmations.clear();
          endWatches();
        } else {
          accessStore().drop(target);
          endWatches(target);
        }
        const signedOut = path === "/auth/signout-all" || target === id;
        if (signedOut) setCookie(res, origin, "session", "", 0);
        await json(200, { signedOut });
      }
      return false;
    }
    if (get && path === "/auth/devices") {
      const id = owner && session(req, res, origin);
      if (!id) throw new Refusal(401, "Sign in to Agent Civ.");
      const at = now(), store = accessStore();
      store.prune(at - LIFE + 1, at);
      await json(200, { address: store.current().owner, devices: store.list().map((d) => ({ ...d, current: d.id === id })) });
      return false;
    }
    if (path === ADVISOR_READING && req.method === "POST" && fromMachine(req, origin)) return { machine: true };
    if (isOwnersOnly(path)) {
      const what = path.startsWith("/api/terminals") ? "use terminals" : path === "/api/drafts" ? "share drafts" : path.startsWith("/api/held") ? "go through held-back feedback" : path.startsWith("/api/usage") ? "keep usage notes" : path.startsWith("/api/cities") ? "read what city states say" : path.startsWith("/api/telegram") ? "manage Telegram" : path === ADVISOR_READING ? "change the reading rule" : "answer requests";
      if (owner === null) throw new Refusal(403, `Protect this map with OpenKey to ${what}.`);
      const id = session(req, res, origin);
      if (!id) throw new Refusal(401, `Sign in with the map owner’s OpenKey to ${what}.`);
      return holder(id, origin);
    }
    if (owner === null || (get && machineReads.has(path) && fromMachine(req, origin))) return holder(null, origin);
    const id = session(req, res, origin);
    if (id) return holder(id, origin);
    if (get && ["/", "/index.html", "/terminal.html", "/looks", "/looks/"].includes(path)) await sendFile("/signin.html", 401); // it first asks /auth/status: after a way back from another site, the browser leaves the cookie out once
    else await json(401, "Sign in to Agent Civ. Your unsent work will stay here.");
    return false;
  }
  /** Whose map it is, or null while anybody on the network may use it. */
  const owner = () => (recoveryLifted(world) ? null : accessStore().current().owner);
  return { gate, owner, close: () => { endWatches(); ledger?.close(); } };
}
