// The key that a new secret gets for itself, as the player's TinyCloud node has signed it, and what a page may hand in that was sealed
// to it. The page encrypts, so the map never holds a secret's value. It checks the key before and the sealed entry afterwards.
import { createHash, createPublicKey, verify } from "node:crypto";
import { refuse } from "./refusal.mjs";
import { getAddress, verifyMessage } from "./vendor/ethereum-message.mjs";

const REGISTRY = "https://registry.tinycloud.xyz/v2/locations/";
const ALG = "x25519-mlkem768-hkdf-aes256gcm/v3";
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const MAX = 64_000; // of an entry, and of what the registry or a node answers

const sha = (bytes, form = "hex") => createHash("sha256").update(bytes).digest(form);
const canonical = (flat) => JSON.stringify(Object.fromEntries(Object.keys(flat).sort().map((k) => [k, flat[k]])));
const same = (a, b) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/** The Ed25519 key in a did:key. */
function nodeKey(id) {
  const text = /^did:key:z([1-9A-HJ-NP-Za-km-z]+)$/.exec(id)?.[1] ?? "";
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(BASE58.indexOf(c));
  const hex = n.toString(16).padStart(68, "0");
  if (hex.length !== 68 || !hex.startsWith("ed01")) throw Error("not an Ed25519 node");
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(hex.slice(4), "hex").toString("base64url") }, format: "jwk" });
}

async function read(url, fetch) {
  const response = await fetch(url, { redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`${new URL(url).host} answered ${response.status}`);
  return shortJson(response, MAX);
}
/** The JSON of an answer from outside, read no further than most bytes. */
export async function shortJson(response, most) {
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    if ((size += part.length) > most) throw Error("the answer is too long");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts));
}
/** What keeps a key from being used: said on the card instead of the field. */
export class Untrusted extends Error {}
const doubt = (why) => { throw new Untrusted(why); };

/**
 * The node that opens the player's secrets, as his own wallet has signed it: { did, url, sequence }. TinyCloud's programs find it the
 * same way (canonicalLocationPayloadV2 in its SDK). The registry only passes that record on, and no node has a say in it.
 * since: the sequence of the record that was used last, so that nobody can bring an older one back.
 */
export async function trustedNode(did, { fetch, since = 0 }) {
  const { record: r } = await read(REGISTRY + getAddress(did.split(":").at(-1)), fetch) ?? doubt("the account names no server");
  const by = (field) => (a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0);
  let signer = null;
  try {
    signer = verifyMessage(JSON.stringify({
      version: r.version, subject: r.subject, nodes: r.nodes.map(({ did, url }) => ({ did, url })).sort(by("did")),
      spaces: r.spaces.map(({ space, nodes }) => ({ space, nodes: nodes.map(({ did, mode }) => ({ did, mode })).sort(by("did")) })).sort(by("space")),
      encryptionNode: r.encryptionNode, updated_at: r.updated_at, sequence: r.sequence,
    }), r.signature);
  } catch { /* no record of that form */ }
  if (!signer || r.version !== 2 || !same(r.subject, did) || !same("did:pkh:eip155:1:" + signer, did) || !Number.isSafeInteger(r.sequence)) doubt("the account's server is not signed by its owner");
  const node = r.nodes.find((n) => n.did === r.encryptionNode) ?? doubt("the account names no server for its keys");
  if (URL.parse(node.url)?.protocol !== "https:") doubt("the account's server has no https address");
  if (r.sequence < since) doubt("the account's server comes from an older record");
  return { did: node.did, url: new URL(node.url).origin, sequence: r.sequence };
}

const SIGNED = "alg,keyPath,keyVersion,networkId,nodeId,nodeSignature,publicEncryptionKeyHash,publicKemKeyHash,type";
/**
 * The keys to seal one secret to: { networkId, keyPath, keyVersion, x25519, kem }. Only when the very node that the player has named has
 * signed them, for this very secret. d: what the node says of the key at keyPath.
 */
export function ownKey(d, { did, node, keyPath }) {
  const id = `urn:tinycloud:encryption:${did}:default`;
  let good = false, key = null;
  try {
    const { nodeSignature, ...signed } = d.keyAttestation, x25519 = Buffer.from(d.publicEncryptionKey, "base64"), kem = Buffer.from(d.publicKemKey, "base64");
    good = same(d.networkId, id) && d.keyPath === keyPath && d.state === "active" && x25519.length === 32 && kem.length === 1184 &&
      Object.keys(d.keyAttestation).sort().join() === SIGNED && signed.type === "tinycloud.encryption.network-key-attestation/v1" && signed.alg === ALG &&
      signed.networkId === d.networkId && signed.keyPath === keyPath && signed.publicEncryptionKeyHash === sha(x25519) && signed.publicKemKeyHash === sha(kem) &&
      Number.isSafeInteger(signed.keyVersion) && signed.keyVersion > 0 && signed.nodeId === node.did &&
      verify(null, Buffer.from(canonical(signed)), nodeKey(node.did), Buffer.from(nodeSignature, "base64"));
    key = { networkId: d.networkId, keyPath, keyVersion: signed.keyVersion, x25519: x25519.toString("base64"), kem: kem.toString("base64") };
  } catch { /* not a key of that form */ }
  return good ? key : doubt("the key is not signed by the account's server");
}

/** What binds an entry to its place, so that it opens nowhere else. path: vault/secrets/… */
export const boundTo = (path, did) => `tinycloud.vault:tinycloud:${did.slice(4)}:secrets:${path.slice("vault/".length)}`;

/**
 * Returns the text to store when this is an entry sealed to that key and place. Anything else is refused, so that a mistake
 * of the page cannot store a readable value.
 */
export function sealedEntry(entry, key, place) {
  const bad = () => refuse("That is not a sealed entry. Nothing was saved");
  try {
    const { metadata, ...flat } = entry;
    if (["aad", "alg", "ciphertext", "encryptedSymmetricKey", "encryptedSymmetricKeyHash", "networkId"].some((field) => typeof flat[field] !== "string")) bad();
    if (Object.keys(flat).sort().join() !== "aad,alg,ciphertext,encryptedSymmetricKey,encryptedSymmetricKeyHash,keyPath,keyVersion,networkId,v") bad();
    const wrapped = Buffer.from(flat.encryptedSymmetricKey, "base64"), size = wrapped.readUInt32BE(4), header = JSON.parse(wrapped.subarray(8, 8 + size));
    const text = JSON.stringify(entry);
    if (text.length > MAX || flat.v !== 2 || flat.alg !== ALG || header.alg !== ALG || flat.networkId !== key.networkId || flat.keyPath !== key.keyPath || flat.keyVersion !== key.keyVersion ||
      JSON.stringify(metadata) !== JSON.stringify(ENTRY) || JSON.stringify(header.metadata) !== JSON.stringify(ENTRY) ||
      Buffer.from(flat.aad, "base64").toString() !== place || wrapped.toString("latin1", 0, 4) !== "TCW3" || wrapped.length !== 8 + size + 12 + 48 ||
      header.networkId !== key.networkId || header.keyVersion !== key.keyVersion || header.keyPath !== key.keyPath || header.purpose !== "network-key" ||
      header.recipientPublicKey !== key.x25519 || header.recipientKemKeyId !== sha(Buffer.from(key.kem, "base64"), "base64") ||
      flat.encryptedSymmetricKeyHash !== sha(JSON.stringify(flat.encryptedSymmetricKey)) || Buffer.from(flat.ciphertext, "base64").length < 28) bad();
    return text;
  } catch {
    return bad();
  }
}
const ENTRY = { "x-vault-cipher": "tinycloud-network-envelope", "x-vault-content-type": "application/json", "x-vault-version": "2" };
