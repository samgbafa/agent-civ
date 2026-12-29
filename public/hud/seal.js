// Encrypts a secret on this device to that secret's own key at the player's TinyCloud, in the form that TinyCloud's programs open
// (x25519-mlkem768-hkdf-aes256gcm/v3). Loaded only when a secret is saved. The map gets the result and cannot open it.
import { ml_kem768 } from "/vendor/ml-kem.js";

const ALG = "x25519-mlkem768-hkdf-aes256gcm/v3";
// In the order of the alphabet, as the canonical header needs it
const ENTRY = { "x-vault-cipher": "tinycloud-network-envelope", "x-vault-content-type": "application/json", "x-vault-version": "2" };
const text = new TextEncoder(), random = (n) => crypto.getRandomValues(new Uint8Array(n));
const encode = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")), decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const sha = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const hmac = async (key, bytes) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), bytes));
async function lock(key, nonce, plain, bound) {
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  return join(nonce, new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: bound }, aes, plain)));
}

/** @param to { networkId, keyPath, keyVersion, x25519, kem, place } from the map, which has checked who signed the keys */
export async function seal(value, { networkId, keyPath, keyVersion, x25519, kem, place }) {
  const { subtle } = crypto, at = new Date().toISOString(), aad = text.encode(place), secrets = [];
  const secret = (bytes) => { secrets.push(bytes); return bytes; }; // wiped at the end, whatever happens
  try {
    const once = secret(random(32)), plain = secret(text.encode(JSON.stringify({ value, createdAt: at, updatedAt: at })));
    const ciphertext = await lock(once, random(12), plain, aad);
    // The key for this one entry goes along, wrapped for the secret's own key: with X25519 and ML-KEM-768 together.
    const to = decode(x25519), toKem = decode(kem), pair = await subtle.generateKey("X25519", false, ["deriveBits"]);
    const mine = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
    const agreed = secret(new Uint8Array(await subtle.deriveBits({ name: "X25519", public: await subtle.importKey("raw", to, "X25519", false, []) }, pair.privateKey, 256)));
    const { cipherText: sent, sharedSecret } = ml_kem768.encapsulate(toKem), shared = secret(sharedSecret), salt = random(32), kemId = await sha(toKem);
    const header = { v: 3, alg: ALG, kem: "x25519+ml-kem-768", kdf: "hkdf-sha256", aead: "aes-256-gcm", salt: encode(salt), ephemeralPublicKey: encode(mine),
      recipientPublicKey: x25519, recipientKemKeyId: encode(kemId), kemCiphertext: encode(sent), purpose: "network-key", networkId, keyPath, keyVersion, metadata: ENTRY };
    const head = text.encode(JSON.stringify(Object.fromEntries(Object.keys(header).sort().map((k) => [k, header[k]])))), size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, head.length);
    const frame = join(text.encode("TCW3"), size, head);
    const info = join(text.encode("tinycloud.encryption.key-wrap/v3"), sent, mine, to, kemId);
    // HKDF-SHA256 for one block, by hand: some engines limit "info" to 1024 bytes, and this one is longer.
    const wrap = secret(await hmac(secret(await hmac(salt, secret(join(shared, agreed)))), join(info, new Uint8Array([1]))));
    const encryptedSymmetricKey = encode(join(frame, await lock(wrap, random(12), once, frame)));
    return { v: 2, networkId, keyPath, alg: ALG, keyVersion, encryptedSymmetricKey,
      encryptedSymmetricKeyHash: Array.from(await sha(text.encode(JSON.stringify(encryptedSymmetricKey))), (b) => b.toString(16).padStart(2, "0")).join(""),
      ciphertext: encode(ciphertext), aad: encode(aad), metadata: ENTRY };
  } finally {
    for (const bytes of secrets) bytes.fill(0);
  }
}
