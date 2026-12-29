// The map's own permission for the player's secrets: to see which there are, and to add what he pastes into a card. He gives it in OpenKey's
// window, to a key that is made here and never leaves this machine. It can list the names in his folders of secrets, put entries there and
// make one key per entry. The app requests no read or delete access and writes only when the entry is absent.
// Keep the grant alongside the world and retire it on the server when the owner ends it.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { secretEntry, secretKey } from "./approval-links.mjs";
import { Refusal, refuse } from "./refusal.mjs";
import { openSightings } from "./sightings.mjs";
import { boundTo, ownKey, sealedEntry, trustedNode, Untrusted } from "./vault-keys.mjs";
import { verifyMessage } from "./vendor/ethereum-message.mjs";

export const FILE = "adding.json";
const MINUTE = 60_000, DAY = 86_400_000;
const WINDOW = 7; // days on an individual grant before renewal
const LEASE = 30 * DAY; // the longest that he can let it do so
const OFFER = 15 * MINUTE; // to approve
const FRESH = 5 * MINUTE, AGAIN = MINUTE; // how long what is known of the node counts, and when to ask again after it did not answer
const CONFIRM = 15 * MINUTE; // no refusal from the node ends a permission on its own
const KEPT = 200; // names of what was added
/** Whether a permission is also for seeing which secrets there are, by what he has signed. */
export const lists = (siwe) => /'tinycloud\.kv': [^.]*'list'/.test(siwe);

const expiry = /^Expiration Time: (\S+)$/m, unended = (message) => message.replace(expiry, "Expiration Time: -");
/** Where the program is that a command of this name starts. */
export const programOf = (name) => (name.includes("/") ? name : (process.env.PATH ?? "").split(delimiter).map((dir) => join(dir, name)).find((file) => existsSync(file)) ?? name);

/**
 * @param {{store:{load:Function,write:(text:string)=>void}, now:()=>number, log:Function, did:()=>string|null, fetch:Function, tool:(step:object)=>Promise<object>}} options
 * did: of the map's owner. tool: does one step with TinyCloud's library, see vault-session.mjs.
 */
export function openVault({ store, now, log, did, fetch, tool }) {
  // permit: { jwk, siwe, signature, host, lease, renews, since, expiresAt }. added: [{ path, name, scope, at, by }], the newest last. sequence: of
  // the player's record that named his node. old: permissions that TinyCloud has not been told yet to refuse
  const blank = { owner: null, permit: null, problem: null, added: [], sequence: 0, old: [] };
  let it = { ...blank, ...store.load() }, where = null, taking = false, unsaved = false;
  const offers = new Map(), keys = new Map(), saving = new Set(), retiring = new Set();
  const seen = openSightings(now); // where the secrets of open requests lie. Never written down
  let finding = null, blind = null; // finding: the look under way. blind: { at, code }, when the map could not reach TinyCloud
  let refusedAt = null; // first refusal of this permission since it last worked; a restart starts the wait anew

  function save() {
    try {
      store.write(JSON.stringify(it) + "\n");
      unsaved = false;
    } catch (error) {
      if (!unsaved) log("requests", error.message);
      unsaved = true;
    }
  }
  /** Everything here belongs to one owner. The next one starts with nothing, and the permission of the one before is over. */
  function mine() {
    const him = did();
    if (it.owner !== him) {
      const old = it.permit ? [...it.old, session(it)] : it.old;
      it = { ...blank, owner: him, old };
      where = null;
      offers.clear();
      keys.clear();
      seen.clear();
      blind = refusedAt = null;
      if (old.length || existsSync(store.file)) save();
    }
    return him;
  }
  const session = ({ owner, permit: { jwk, siwe, signature, host, lease, expiresAt } }) => ({ owner, jwk, siwe, signature, host, lease, expiresAt });
  const may = () => Boolean(mine() && it.permit && it.permit.expiresAt > now());
  const sees = () => may() && lists(it.permit.siwe);

  /** The player's node, by his own signature. It is asked for before there is a field, so that none is offered in vain. */
  function node() {
    const him = mine();
    if (where?.asking) return where.asking;
    if (where?.node && where.at > now() - FRESH) return Promise.resolve(where.node);
    const old = where, here = where = { at: now(), node: old?.node, problem: old?.problem };
    here.asking = trustedNode(him, { fetch, since: it.sequence }).then((node) => {
      Object.assign(here, { node, problem: null });
      if (it.owner === him && it.sequence !== node.sequence) {
        it.sequence = node.sequence;
        save();
      }
      return node;
    }, (error) => {
      Object.assign(here, { node: null, problem: error instanceof Untrusted ? "untrusted" : "away" });
      if (old?.problem !== here.problem) log("requests", error.message);
      throw error;
    }).finally(() => { here.asking = null; });
    return here.asking;
  }
  const lookAgain = () => { if (mine() && !where?.asking && !(where?.at > now() - (where?.node ? FRESH : AGAIN))) node().catch(() => {}); };
  async function trusted(ask) {
    try { return await ask; } catch (error) {
      if (error instanceof Refusal) throw error;
      return error instanceof Untrusted ? refuse("The map could not confirm which TinyCloud server opens your secrets. Add it at TinyCloud Secrets", 409) : refuse("TinyCloud did not answer. Try again", 502);
    }
  }

  /** What the player signs in OpenKey's window: { siwe, jwk, host }. The key's private half stays here. origin: of the page that asks. */
  async function offer({ origin, address }) {
    const him = mine() ?? refuse("Protect this map with your OpenKey first", 409);
    if (typeof address !== "string" || address.toLowerCase() !== him.split(":").at(-1).toLowerCase()) refuse("That was another OpenKey account. Use the one that protects this map", 409);
    for (const [nonce, o] of offers) if (o.until <= now()) offers.delete(nonce);
    if (offers.size >= 5) offers.delete(offers.keys().next().value);
    const { url: host } = await trusted(node());
    const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" }), { kty, crv, x } = jwk, nonce = randomBytes(16).toString("hex");
    const made = await tool({ do: "message", owner: him, jwk: { kty, crv, x }, domain: new URL(origin).host, nonce, at: Math.floor(now() / 1000) * 1000, days: WINDOW });
    if (!made.ok) {
      log("requests", `the permission to add secrets could not be prepared: ${made.code}`);
      refuse("The map could not prepare this. Try again", 502);
    }
    if (mine() !== him) refuse("This map has another owner now", 409);
    offers.set(nonce, { owner: him, origin, jwk, siwe: made.siwe, host, until: now() + OFFER });
    return { siwe: made.siwe, jwk: { kty, crv, x }, host, lease: LEASE / 1000 };
  }
  /**
   * What came of it. It counts only when the map's owner has signed exactly what was offered to this page, with another end at most:
   * OpenKey changes that when he lets the node renew it.
   */
  async function take({ origin, signedMessage, signature, renewal }) {
    const him = mine(), nonce = typeof signedMessage === "string" ? /^Nonce: ([0-9a-f]{32})$/m.exec(signedMessage)?.[1] : null, asked = offers.get(nonce);
    if (!asked || asked.owner !== him || asked.origin !== origin || asked.until <= now() || taking) refuse("That approval is not one the map is waiting for. Try again", 409);
    if (unended(signedMessage) !== unended(asked.siwe)) {
      offers.delete(nonce);
      it.problem = "changed";
      save();
      refuse("OpenKey sent back something else than the map asked for, for example with a permission taken out. Nothing was allowed. Try again and leave all of it in", 409);
    }
    let signer = null;
    try { signer = verifyMessage(signedMessage, signature).toLowerCase(); } catch { /* no signature */ }
    if (signer !== him.split(":").at(-1).toLowerCase()) refuse("That is not signed by the owner of this map", 409);
    const ends = Date.parse(expiry.exec(signedMessage)?.[1]);
    if (!(ends > now()) || ends > now() + LEASE + DAY) refuse("That approval has no valid end. Try again", 409);
    offers.delete(nonce);
    taking = true;
    try {
      const grant = { owner: him, jwk: asked.jwk, siwe: signedMessage, signature, host: asked.host }, made = await tool({ do: "open", ...grant, renewal: renewal?.receipt ? renewal : null });
      if (!made.ok) {
        offers.set(nonce, asked); // the page can hand in the same approval again
        log("requests", `the permission to add secrets was not taken: ${made.code}`);
        refuse("TinyCloud did not take the approval. Try again", 502);
      }
      if (made.why) log("requests", `it will not be renewed: ${made.why}`);
      if (mine() !== him) {
        it.old.push({ ...grant, lease: made.lease, expiresAt: made.lease?.expiresAt ?? ends });
        save();
        refuse("This map has another owner now", 409);
      }
      if (it.permit) it.old.push(session(it));
      it.permit = { jwk: asked.jwk, siwe: signedMessage, signature, host: asked.host, lease: made.lease, renews: Boolean(made.lease), since: now(), expiresAt: made.lease?.expiresAt ?? ends };
      it.problem = blind = refusedAt = null;
      save();
      retire();
      return { ok: true };
    } finally { taking = false; }
  }

  /** Ends it here at once, and tells TinyCloud, so that a copy of the key is worth nothing either. */
  async function end(problem = null) {
    if (!it.permit) return;
    if (it.permit.expiresAt > now()) it.old.push(session(it));
    Object.assign(it, { permit: null, problem });
    blind = refusedAt = null;
    seen.blind();
    save();
    await retire();
  }
  /** What TinyCloud has not confirmed is tried again until its time is up. */
  function retire() {
    const left = it.old.filter((s) => s.expiresAt > now());
    if (left.length !== it.old.length) {
      it.old = left;
      save();
    }
    return Promise.all(left.filter((s) => !retiring.has(s.siwe)).map(async (s) => {
      retiring.add(s.siwe);
      try {
        const { ok, code } = await tool({ do: "retire", ...s });
        if (!ok) return log("requests", `an ended permission is not confirmed: ${code}`);
        it.old = it.old.filter((o) => o.siwe !== s.siwe);
        save();
      } finally { retiring.delete(s.siwe); }
    }));
  }

  function refusalConfirmed() {
    const at = now();
    return at - (refusedAt ??= at) >= CONFIRM;
  }
  function lostSight(code) {
    blind = { at: now(), code };
    seen.blind();
  }
  /** Looks which folders have secrets of these names. Whether that is known now. No name is logged. */
  async function find(names) {
    if (!sees()) return false;
    const at = now(), by = it.permit, still = () => sees() && it.permit === by; // at: what is added from now on may not be in the list
    let made;
    try {
      const moved = (await node()).url !== by.host;
      if (!still()) return false;
      made = moved ? { code: "MOVED" } : await tool({ do: "find", ...session(it), names });
    } catch { made = { code: "AWAY" }; } // the node says why in the log
    if (!still()) return false;
    if (made.ok) {
      for (const name of names) seen.looked(name, made.found[name], at);
      blind = refusedAt = null;
      return true;
    }
    const over = made.ended && refusalConfirmed(), { code } = made;
    if (over || blind?.code !== code) log("requests", `looking which secrets there are ended with ${code}`);
    if (over) end("ended");
    else lostSight(code);
    return false;
  }
  /** Keeps what the open cards need up to date, and forgets the rest. What is missing can be added elsewhere at any time, so that is looked at more often. */
  function follow(names) {
    if (!finding) seen.keep(names);
    const old = (name) => {
      const look = seen.lookOf(name);
      return !look || look.at <= now() - (look.in.length ? FRESH : AGAIN);
    };
    if (finding || !sees() || blind?.at > now() - AGAIN) return;
    // With no names wanted, wait until a look could confirm the refusal.
    if (!names.some(old) && (refusedAt === null || refusedAt > now() - CONFIRM)) return;
    finding = find(names).finally(() => { finding = null; });
  }

  const failed = (what, { code, ended }, by) => {
    log("requests", `${what} ended with ${code}`);
    still(by);
    if (ended) {
      if (refusalConfirmed()) {
        end("ended");
        refuse("The permission to add secrets has ended. Allow it again", 409);
      }
      lostSight(code);
      refuse("TinyCloud did not answer. Try again", 502);
    }
    refuse(code === "STORAGE_FULL" || code === "KEY_LIMIT_EXCEEDED" ? "Your TinyCloud is full" : "TinyCloud did not take it. Try again", 502);
  };
  /** It can end, or go over to a new one, while something takes its time. */
  const still = (by) => { if (!may() || it.permit !== by) refuse("The map may not add secrets any more. Nothing was saved", 409); };
  const allowed = () => (may() ? it.permit : refuse("The map may not add secrets right now. Allow it first", 409));
  /** The key of one secret: a new one, or the one that a try before has left. An entry that is there keeps its own. */
  async function keyOf(need) {
    const by = allowed(), him = it.owner, path = secretKey(need), known = keys.get(path);
    if (known?.by === by && known.until > now()) return known.key;
    const here = await trusted(node());
    still(by);
    if (here.url !== by.host) refuse("Your TinyCloud has moved to another server. Allow adding secrets again", 409);
    const made = await tool({ do: "key", ...session(it), key: path });
    if (!made.ok) failed("making a key", made, by);
    still(by);
    if (refusedAt !== null) refusedAt = blind = null;
    const key = await trusted((async () => ownKey(made.descriptor, { did: him, node: here, keyPath: path }))());
    still(by);
    keys.set(path, { by, key, until: now() + FRESH });
    return key;
  }
  /** Stores what the page has sealed: { existed }, true when there was one already, which stays. agent: whom it is added for. */
  async function put(need, entry, agent) {
    const path = secretEntry(need), by = allowed(), him = it.owner;
    if (saving.has(path)) refuse("That is being saved already", 409);
    saving.add(path);
    try {
      const sealed = sealedEntry(entry, await keyOf(need), boundTo(path, him));
      still(by);
      const made = await tool({ do: "put", ...session(it), entry: path, sealed });
      if (!made.ok) failed("adding a secret", made, by);
      if (mine() !== him) refuse("This map has another owner now", 409); // whose requests this entry does nothing for
      if (it.permit === by && refusedAt !== null && by.expiresAt > now()) refusedAt = blind = null;
      if (!made.existed) {
        it.added = [...it.added.filter((a) => a.path !== path), { path, name: need.name, scope: need.scope ?? null, at: now(), by: agent }].slice(-KEPT);
        save();
      }
      return { existed: made.existed };
    } finally { saving.delete(path); }
  }

  return {
    offer, take, end, put, seen,
    /** What the page needs to seal a secret. */
    async key(need) {
      return { ...(await keyOf(need)), place: boundTo(secretEntry(need), it.owner) };
    },
    /** When and for whom the entry of a secret was added here, or null. */
    added(need) {
      mine();
      const one = it.added.find((a) => a.path === secretEntry(need));
      return one ? { at: one.at, by: one.by } : null;
    },
    /** For the page. No key and no message that was signed is in here. */
    view() {
      const on = may(), { permit, problem } = it;
      return { state: on ? "granted" : "none", lists: sees(), problem: permit && !on ? "ended" : problem, since: on ? permit.since : null, expiresAt: on ? permit.expiresAt : null, renews: on && permit.renews,
        leaving: it.old.length > 0, key: where?.node ? "ok" : where?.problem ?? "checking", added: it.added.map(({ name, scope, at, by }) => ({ name, scope, at, by })) };
    },
    /** Why it is not known where a secret is: "looking", "away" when TinyCloud does not answer, or null when the map may not look. */
    why: () => (!sees() ? null : blind ? "away" : "looking"),
    /** The same, looked up now, for one name: the folders, or null. */
    async ask(name) {
      if (!(await find([name]))) return null;
      return seen.lookOf(name)?.in ?? null;
    },
    /** names: of the secrets that open cards ask for. */
    tick(names) {
      if (unsaved) save();
      mine();
      if (it.permit && !may()) end("ended");
      if (it.old.length) retire();
      this.look(names);
    },
    look(names) {
      if (names.length) lookAgain();
      follow(names);
    },
  };
}
