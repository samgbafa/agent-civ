// reads: nothing
// The map's own permission to see which secrets there are and to add new ones, used. A program of its own, because it needs TinyCloud's library, which comes with the
// CLI and is no part of this app: the map starts it for one step, hands it everything on stdin and gets the result on stdout. So the
// key is in no argument, no environment and no file of this program. vault-permit.mjs decides what may be done and checks what came of it.
//   node vault-session.mjs <the CLI's program> < { do, … }
import { createPrivateKey, randomUUID, sign } from "node:crypto";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";

const SPACE = "secrets", FOLDER = "vault/secrets/", KEYS = "secrets/";
const LIST = "tinycloud.kv/list", PUT = "tinycloud.kv/put", CREATE = "tinycloud.encryption/key.create", DAY = 86_400_000;
const PAGE = 1000, PAGES = 20; // names at a time, and how often

const load = createRequire(realpathSync(process.argv[2]));
const say = (it) => new Promise((done) => process.stdout.write(JSON.stringify(it) + "\n", done));
const refuse = (code, message = code) => { throw Object.assign(Error(message), { code }); };

/**
 * What the player signs: the map's key may see the names in all folders of his secrets, add there, and make a key for each. Nothing else.
 * To list gives names alone: the node keeps sizes and dates for whoever may read the entry (kv/get).
 */
async function message({ owner, jwk, domain, nonce, at, days }) {
  const { prepareSession } = load("@tinycloud/node-sdk-wasm"), address = owner.split(":").at(-1);
  const { siwe } = prepareSession({
    address, chainId: 1, domain, nonce, jwk, spaceId: `tinycloud:${owner.slice(4)}:${SPACE}`,
    issuedAt: new Date(at).toISOString(), expirationTime: new Date(at + days * DAY).toISOString(),
    abilities: { kv: { [FOLDER]: [LIST, PUT] } }, rawAbilities: { [`urn:tinycloud:encryption:${owner}:default/${KEYS}`]: [CREATE] },
  });
  return { siwe };
}
/** The session that a signed message stands for. */
async function sessionOf({ owner, jwk, siwe, signature }) {
  const { completeSessionSetup } = load("@tinycloud/node-sdk-wasm"), did = /^URI: (did:key:\S+)$/m.exec(siwe)?.[1] ?? refuse("BAD_MESSAGE");
  const { x, crv, kty } = jwk, spaceId = `tinycloud:${owner.slice(4)}:${SPACE}`;
  const made = completeSessionSetup({ siwe, signature, jwk: { kty, crv, x }, spaceId, verificationMethod: did });
  return { delegationHeader: made.delegationHeader, delegationCid: made.delegationCid, spaceId, jwk, verificationMethod: did, address: owner.split(":").at(-1), chainId: 1, siwe, signature };
}
/** Makes the permission known to the player's node, and lets the node renew it if he chose that. */
async function open(it) {
  const session = await sessionOf(it), { activateSessionWithHost } = load("@tinycloud/sdk-core");
  const known = await activateSessionWithHost(it.host, session.delegationHeader);
  if (!known.success) refuse("NOT_TAKEN", `the node answered ${known.status}`);
  if (!it.renewal) return { lease: null };
  const { admitOwnerRenewalLease } = load("@tinycloud/sdk-core/delegations/renewal"), { receipt } = it.renewal;
  // Without the renewal it still holds for its first days, and the map says so.
  if (!(Date.parse(receipt.leaseExpiresAt) <= Date.now() + 31 * DAY)) return { lease: null, why: "BAD_LEASE" };
  try { await admitOwnerRenewalLease({
    host: it.host, originalAuthorization: session.delegationHeader.Authorization, originalCid: session.delegationCid, ownerDid: it.owner, agentDid: session.verificationMethod.split("#")[0],
    spaceId: session.spaceId, nodeIdentity: receipt.nodeIdentity, leaseAuthorization: receipt.leaseAuthorization, leaseCid: receipt.leaseCid, leaseExpiresAt: receipt.leaseExpiresAt, signal: AbortSignal.timeout(15_000),
  }); } catch (error) { return { lease: null, why: String(error?.message ?? error).slice(0, 300) }; }
  return { lease: { authorization: receipt.leaseAuthorization, expiresAt: Date.parse(receipt.leaseExpiresAt) } };
}
/** Whether the node does not take this permission any more, or never did: it ran out, was ended, or is not renewed any longer. */
const isOver = (error) => [401, 403].includes(error?.status) || /^(AUTH_|PERMISSION_DENIED|SESSION_EXPIRED|RENEWAL_(LEASE_EXPIRED|AUTHORITY_INACTIVE|RENEWER_CHANGED)$)/.test(error?.code);
/**
 * Does something at the player's node, as the map's key. After its first days only the node knows whether it was renewed. When this
 * clock is behind the node's, that can be so earlier than it seems here.
 */
async function atNode(it, act) {
  const renewed = it.lease && Date.parse(/^Expiration Time: (.+)$/m.exec(it.siwe)[1]) <= Date.now();
  try { return await act(await node(it, renewed)); } catch (error) {
    if (renewed || !it.lease || !isOver(error)) throw error;
    return act(await node(it, true));
  }
}
async function node(it, renewed) {
  const { TinyCloudNode } = load("@tinycloud/node-sdk"), to = new TinyCloudNode({ host: it.host, ...(process.env.TC_REGISTRY_URL && { tinycloudRegistryUrl: process.env.TC_REGISTRY_URL }) }), session = await sessionOf(it);
  if (renewed) await to.restoreSessionWithRenewal(session, it.lease.authorization);
  else await to.restoreSession(session);
  return { to, session };
}
/** Makes the key of one new secret, or finds the one that an earlier try has left. Returns its public half. */
async function key(it) {
  const { createNamedKeyClient } = load("@tinycloud/node-sdk/encryption-keys");
  return { descriptor: await atNode(it, ({ to }) => createNamedKeyClient(to).ensureKey(it.key)) };
}
/** Stores a sealed secret. Never over one that is there: the node refuses that in the same step as the write. */
const put = (it) => atNode(it, async ({ to, session }) => {
  const result = await to.kvForSpace(session.spaceId).put(it.entry, it.sealed, { ifNoneMatch: "*" });
  if (result.ok) return { existed: false };
  if (result.error.code === "KV_PRECONDITION_FAILED") return { existed: true };
  throw Object.assign(Error(result.error.message), { code: result.error.code });
});
/**
 * In which folders there is a secret of each of these names: { NAME: [folder, …] }, null for none. The node can only list them all, so the
 * list ends here, and the map learns nothing about any other name.
 */
const find = (it) => atNode(it, async ({ to, session }) => {
  const found = Object.fromEntries(it.names.map((name) => [name, []])), kv = to.kvForSpace(session.spaceId);
  for (let page = 0, cursor; page < PAGES; page++) {
    const result = await kv.list({ prefix: FOLDER, limit: it.names.length ? PAGE : 1, ...(cursor && { cursor }) });
    if (!result.ok) throw Object.assign(Error("the list was refused"), { code: result.error.code });
    if (!Array.isArray(result.data?.keys) || result.data.keys.some((key) => typeof key !== "string")) refuse("BAD_LIST");
    if (!it.names.length) return { found }; // only whether the node answers
    for (const key of result.data.keys) {
      const [, folder = null, name] = /^vault\/secrets\/(?:scoped\/([^/]+)\/)?([^/]+)$/.exec(key) ?? [];
      if (Object.hasOwn(found, name) && !found[name].includes(folder)) found[name].push(folder);
    }
    if (!result.data.truncated) return { found };
    cursor = result.data.nextCursor ?? refuse("CUT_SHORT");
  }
  return refuse("TOO_MANY"); // what was not found could still be there
});
/** Tells the node to take nothing from this key any more, so that a copy of it is worth nothing either. */
async function retire(it) {
  const { delegationHeader, verificationMethod } = await sessionOf(it);
  const { nodeId } = await (await fetch(it.host + "/info", { redirect: "error", signal: AbortSignal.timeout(10_000) })).json();
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const said = part({ alg: "EdDSA", typ: "JWT", ucv: "0.10.0" }) + "." + part({ iss: verificationMethod, aud: nodeId, exp: Math.floor(Date.now() / 1000) + 60, nnc: randomUUID(), prf: [], att: { "urn:tinycloud:session:self": { "tinycloud.session/retire": [{}] } } });
  const signature = sign(null, Buffer.from(said), createPrivateKey({ key: it.jwk, format: "jwk" })).toString("base64url");
  const response = await fetch(it.host + "/session/retire", { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${said}.${signature}`, "Content-Type": "application/json" }, body: JSON.stringify({ delegations: [delegationHeader.Authorization] }) });
  if (!response.ok || (await response.json().catch(() => null))?.recorded !== true) refuse("NOT_RETIRED", `the node answered ${response.status}`);
  return { retired: true };
}

/** The codes that a look at the list can end with. It says no other word of what the library said, as that could be a name. */
const LOOKS = ["BAD_LIST", "CUT_SHORT", "TOO_MANY", "BAD_MESSAGE", "NETWORK_ERROR", "NODE_NOT_RESPONDING", "TIMEOUT", "AUTH_UNAUTHORIZED", "AUTH_EXPIRED", "PERMISSION_DENIED"];
let what = null;
try {
  let text = "";
  for await (const part of process.stdin.setEncoding("utf8")) text += part;
  const it = JSON.parse(text);
  what = it.do;
  const step = { message, open, key, find, put, retire }[it.do] ?? refuse("BAD_STEP");
  await say({ ok: true, ...(await step(it)) });
  process.exit(0);
} catch (error) {
  const code = String(error?.code ?? ""), known = what === "find" ? LOOKS.includes(code) : /^[A-Z][A-Z0-9_]{0,59}$/.test(code);
  await say({ ok: false, code: known ? code : "FAILED", ended: isOver(error), ...(what !== "find" && { why: String(error?.message ?? error).slice(0, 300) }) });
  process.exit(1);
}
