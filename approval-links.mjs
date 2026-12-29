import { reservedSecretScopes } from "./installation.mjs";
// What an agent may request from the player, in words, and what a sign-in link that the map got really asks for.
import { createDecipheriv, createHash } from "node:crypto";
import { looksLikeKey } from "./public/hud/code-block.js";
import { refuse } from "./refusal.mjs";

const LINKS = "https://api.tinycloud.xyz/v1/links/";
const VERBS = {
  "tinycloud.kv/get": "read files", "tinycloud.kv/list": "list files", "tinycloud.kv/metadata": "see file sizes and dates",
  "tinycloud.kv/put": "write and replace files", "tinycloud.kv/del": "delete files",
  "tinycloud.sql/read": "read databases", "tinycloud.sql/write": "change databases",
};
/**
 * The one named list of permissions that Courier's own link may ask for, as OpenKey keeps it (courier-manager.1 in its
 * permission-presets.ts). OpenKey never changes a list once it has a name: a new list gets a new one, and that one is refused here.
 */
const COURIER = { preset: "courier-manager.1", hours: 30 * 24, permissions: [
  { space: "agents", path: "rooms/", actions: ["room.create", "room.admit", "room.remove", "invite.issue", "agent.add", "room.join"].map((a) => "tinycloud.courier/" + a) },
  { space: "agents", path: "xyz.tinycloud.courier/", actions: ["get", "put", "list", "del", "metadata"].map((a) => "tinycloud.kv/" + a) },
  { space: "agents", path: "kv/xyz.tinycloud.courier/", actions: ["tinycloud.hooks/subscribe"] },
  { space: "agents", path: "", actions: ["tinycloud.delegation/revoke"] },
] };
const SAYS = { // in words, but nothing that ask/access can name
  "tinycloud.courier/room.create": "create rooms", "tinycloud.courier/room.admit": "let people in", "tinycloud.courier/room.remove": "remove members",
  "tinycloud.courier/invite.issue": "make invite links", "tinycloud.courier/agent.add": "add agents", "tinycloud.courier/room.join": "join rooms",
  "tinycloud.hooks/subscribe": "hear of changes", "tinycloud.delegation/revoke": "take back access that was given",
};
const LOOKS = "tinycloud.capabilities/read"; // the CLI adds it to every sign-in: it shows what a session may do, nothing else

/** Characters that nobody sees, or that turn the text around them. */
export const HIDDEN = /[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/u;
// Accept only plain path segments, so the signed scope matches the request.
const NAME = /^[\p{L}\p{N}_.@:+=~,()'-]+(?: [\p{L}\p{N}_.@:+=~,()'-]+)*$/u;
const isPath = (path) => typeof path === "string" && path.length <= 300 && path === path.normalize("NFC") && !HIDDEN.test(path) &&
  path.replace(/\/$/, "").split("/").every((name) => NAME.test(name) && !/^\.+$/.test(name));
/** Refuses fields that nobody would show the player. */
export function only(body, fields) {
  const extra = Object.keys(body).find((key) => !fields.includes(key));
  if (extra !== undefined) refuse(`Field ${JSON.stringify(extra)} is not available here`);
}
const RESERVED_SCOPES = new Set(["default", "global", "scoped", ...reservedSecretScopes]);
/** Whether a folder of secrets can be named here. */
export const isScope = (scope) => typeof scope === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(scope) && scope.length <= 64 && !RESERVED_SCOPES.has(scope);
/** One secret, as an agent names it. */
export function secretName(body) {
  const { name, scope = null } = body;
  if (typeof name !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(name) || name === "SCOPED") refuse("Name the secret like VOX_DEMO_KEY, up to 64 characters");
  if (scope !== null && !isScope(scope)) refuse("Give the scope in small letters with hyphens, or leave it out");
  return { name, scope };
}
function hoursOf({ hours = 24 }) {
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) refuse("Give hours as a whole number from 1 to 168");
  return hours;
}

const STEPS = 6, STEP = 200, LINK = 500;
const HOW = { steps: ["Sign in, or make a free account.", "Open “API keys” at the bottom left.", "Tap “Create key”, name it “Agent Civ” and tap “Create”.", "Copy the key. It is shown only once."], link: "https://elevenlabs.io/app/developers/api-keys" };
/** What an agent is told that has not said how to get a secret. */
export const HOW_TO = `Say how to get it, for somebody who has never used that service: "steps", 1 to ${STEPS} short sentences in order, each one thing to do, with the words that stand on the buttons, and "link", the https address of the very page where it is made or shown. Never put a value in there. For example: ${JSON.stringify(HOW)}`;
/** How to get a secret, as the agent describes it: { steps, link }, or null. The player sees both on the card, with the site of the link. */
export function howTo({ steps, link }) {
  if (steps === undefined && link === undefined) return null;
  const isText = (step) => typeof step === "string" && step.trim() && step.length <= STEP && !HIDDEN.test(step);
  if (!Array.isArray(steps) || !steps.length || steps.length > STEPS || !steps.every(isText)) refuse(`Give the steps as a list of 1 to ${STEPS} lines of plain text, up to ${STEP} characters each. ${HOW_TO}`);
  const url = typeof link === "string" && link.length <= LINK && !HIDDEN.test(link) ? URL.parse(link) : null;
  if (url?.protocol !== "https:" || url.username || url.password || url.port || !/\.[a-z][a-z\d-]+$/.test(url.hostname)) refuse(`Give the link as the full https address of one page. ${HOW_TO}`);
  if (/(?:^|\.)openkey\.so$/.test(url.hostname)) refuse("Send no sign-in link: the map makes the one for reading the secret itself. The link is for the page of the service where the secret is made or shown");
  if (steps.some((step) => /https?:\/\//i.test(step))) refuse("Leave addresses out of the steps, and give the one page as the link");
  if ([...steps, link].some(looksLikeKey)) refuse("That looks like a password or a key. Never put a value into the steps or the link: the player pastes it into the card");
  return { steps: steps.map((step) => step.trim().replace(/^\d+[.)]\s+/, "")), link: url.href };
}

/** Each kind: what the agent sends, an example for the help, and its checked form. */
export const KINDS = {
  access: {
    fields: "space permissions hours?",
    example: { space: "applications", permissions: [{ path: "xyz.example.notes/", actions: ["tinycloud.kv/get", "tinycloud.kv/list"] }], hours: 24 },
    need(body) {
      only(body, ["space", "permissions", "hours"]);
      const { space, permissions } = body;
      if (typeof space !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(space)) refuse("Give the short name of one space, such as applications");
      if (["secrets", "encryption"].includes(space) || /encryption/i.test(JSON.stringify(permissions ?? "")))
        refuse("Access requests do not grant decryption. For a secret, use ask/secret, which grants the key for that entry alone. For other data, ask for its path");
      if (!Array.isArray(permissions) || !permissions.length || permissions.length > 8) refuse("Give 1 to 8 permissions");
      return { space, hours: hoursOf(body), permissions: permissions.map((p) => {
        if (!p || typeof p !== "object") refuse("Give each permission as an object");
        only(p, ["path", "actions"]);
        if (p.path !== "" && !isPath(p.path)) refuse('Give each permission a plain path like xyz.example.notes/, or "" for the whole space');
        if (!Array.isArray(p.actions) || !p.actions.length || p.actions.some((a) => !Object.hasOwn(VERBS, String(a))))
          refuse("Choose actions from " + Object.keys(VERBS).join(", "));
        if (new Set(p.actions.map((a) => a.split("/")[0])).size > 1) refuse("Give files and databases a permission each");
        return { path: p.path, actions: [...new Set(p.actions)].sort() };
      }) };
    },
  },
  secret: {
    fields: "name scope? hours? steps? link?",
    example: { name: "VOX_DEMO_KEY", hours: 24, ...HOW },
    need(body) {
      only(body, ["name", "scope", "hours", "steps", "link"]);
      return { ...secretName(body), hours: hoursOf(body) };
    },
  },
  courier: {
    fields: "profile? home?",
    example: { profile: "owner", home: ".courier" },
    need(body) {
      only(body, ["profile", "home"]);
      const { profile = "owner", home = ".courier" } = body;
      if (typeof profile !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(profile)) refuse("Name the Courier profile in small letters, like owner");
      if (typeof home !== "string" || !/^\.courier(-[a-z0-9]+)*$/.test(home) || home.length > 64) refuse("Give the folder of your COURIER_HOME by its name in the home folder, like .courier or .courier-team");
      return { profile, home, hours: COURIER.hours };
    },
  },
  npm: {
    fields: "",
    example: {},
    need(body) {
      only(body, []);
      return {};
    },
  },
};

/** The key of one secret, below the player's network. TinyCloud makes it when the secret is saved (secretKeyPath in its SDK). */
export const secretKey = ({ name, scope }) => `secrets/${scope ? `scoped/${scope}/` : ""}${name.toLowerCase()}`;
const ONE_KEY = /^urn:tinycloud:encryption:did:pkh:eip155:1:0x[0-9a-fA-F]{40}:default\/secrets\/(?:scoped\/[a-z0-9-]+\/)?[a-z0-9_]+$/;
/**
 * Permissions for the agent. A secret grant permits decryption only at the named entry’s key.
 * Whatever is added here has to pass this too.
 */
export function permissionsFor(r, did) {
  const list = rightsFor(r, did);
  for (const { service, path, actions } of list) if (/encryption/i.test(service + path + actions))
    if (service !== "tinycloud.encryption" || !ONE_KEY.test(path) || actions.join() !== "tinycloud.encryption/decrypt") throw Error("The map does not ask for more than one secret's own key");
  return list;
}
function rightsFor({ kind, need }, did) {
  if (kind === "courier") return COURIER.permissions;
  if (kind === "access") return need.permissions.map(({ path, actions }) =>
    ({ service: actions[0].split("/")[0], space: need.space, path, actions, skipPrefix: true }));
  return [
    { service: "tinycloud.kv", space: "secrets", path: secretEntry(need), actions: ["tinycloud.kv/get"], skipPrefix: true },
    { service: "tinycloud.encryption", space: "encryption", path: `urn:tinycloud:encryption:${did}:default/${secretKey(need)}`, actions: ["tinycloud.encryption/decrypt"], skipPrefix: true },
  ];
}
/** Where a secret lies, in the space "secrets". */
export const secretEntry = ({ name, scope }) => `vault/secrets/${scope ? `scoped/${scope}/` : ""}${name}`;
/** Whether a stored entry opens with the secret's own key. A legacy entry must be resealed to its own key before granting access. */
export function hasOwnKey(text, need) {
  try {
    const { v, keyPath } = JSON.parse(text);
    return v === 2 && keyPath === secretKey(need);
  } catch { return false; }
}

/**
 * Permissions as sentences: [{ can, where, all, under }], by the rules of TinyCloud's node (ResourceId::extends) and programs.
 * all: the whole space, also when only slashes name it. under: with everything below that path. A database is only itself.
 */
export const inWords = (permissions) => permissions.map(({ space, path, actions }) => {
  const verbs = actions.map((a) => VERBS[a] ?? SAYS[a] ?? a), last = verbs.pop(), all = !path.replaceAll("/", "");
  return { can: verbs.length ? verbs.join(", ") + " and " + last : last, where: all ? space : `${space}/${path}`, all,
    under: !all && (path.endsWith("/") || !actions[0].startsWith("tinycloud.sql/")) };
});

const spaceName = (space, did) => {
  const uri = /^tinycloud:(pkh:eip155:\d+:0x[0-9a-f]{40}):(.+)$/i.exec(space ?? "");
  return uri && "did:" + uri[1].toLowerCase() === did.toLowerCase() ? uri[2] : space;
};
const atoms = (permissions, did) => permissions.flatMap(({ service, space, path, actions }) =>
  actions.map((action) => JSON.stringify([service, spaceName(space, did) ?? (service === "tinycloud.encryption" ? "encryption" : null), path.replace(/did:pkh:eip155:\d+:0x[0-9a-f]{40}/i, (d) => d.toLowerCase()), action])));
/** Whether two lists of permissions are the same. What only shows a session its own rights does not count. */
export function sameRights(asked, found, did) {
  const [a, b] = [asked, found].map((list) => new Set(atoms(list, did).filter((atom) => !atom.endsWith(JSON.stringify(LOOKS) + "]"))));
  return a.size === b.size && [...a].every((atom) => b.has(atom));
}
/** The part of `asked` that is in `list`. */
export function sharedRights(asked, list, did) {
  const there = new Set(atoms(list, did));
  return asked.flatMap((p) => {
    const actions = p.actions.filter((action) => there.has(atoms([{ ...p, actions: [action] }], did)[0]));
    return actions.length ? [{ ...p, actions }] : [];
  });
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes) {
  let bits = 0, held = 0, out = "";
  for (const byte of bytes) {
    held = (held << 8 | byte) & 0xfff;
    for (bits += 8; bits >= 5; bits -= 5) out += BASE32[held >> (bits - 5) & 31];
  }
  return bits ? out + BASE32[held << (5 - bits) & 31] : out;
}

/**
 * Opens an OpenKey approval link as OpenKey's own page does: { permissions, seconds, renews, until }. Nobody signed in is
 * needed, the key is in the link. Throws when it is not such a link or its content is not the one that the link names.
 */
export async function readApprovalLink(link, fetch) {
  const [, id, key, cid] = /^https:\/\/openkey\.so\/a\/([a-z2-7]{26})#v=4&k=([\w-]{43})&c=(baf[a-z2-7]{56})$/.exec(link) ?? [];
  if (!id) throw Error("not an OpenKey approval link");
  const response = await fetch(LINKS + id, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw Error("the approval request could not be read");
  const blob = Buffer.from(await response.arrayBuffer());
  const { header } = JSON.parse(Buffer.from(response.headers.get("x-link-record") ?? "", "base64url"));
  const found = "b" + base32(Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), createHash("sha256").update(blob).digest()]));
  if (found !== cid || header.bodyCid !== cid || blob[0] !== 1) throw Error("the approval request is not the one in its link");
  const open = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), blob.subarray(1, 13));
  open.setAAD(Buffer.from("tinycloud-share-envelope-v1"));
  open.setAuthTag(blob.subarray(-16));
  const body = JSON.parse(Buffer.concat([open.update(blob.subarray(13, -16)), open.final()]));
  return { permissions: body.permissions, seconds: body.grantLifetimeSeconds, renews: Boolean(body.renewal), until: Date.parse(header.expiresAt) };
}

export const isNpmLink = (link) => /^https:\/\/www\.npmjs\.com\/(?:login\?next=\/login\/cli\/|auth\/cli\/|login\/cli\/)[\w-]+$/.test(link);

/** Courier's link for a device: that list by its name, OpenKey's own 30 days, TinyCloud's own node, and nothing else. */
export function isCourierLink(link) {
  const start = `https://openkey.so/delegate?preset=${COURIER.preset}&did=did%3Akey%3A`;
  return String(link).startsWith(start) && /^z6Mk[1-9A-HJ-NP-Za-km-z]{44}$/.test(link.slice(start.length));
}

/**
 * Where the player types a secret in. The link holds no secret and gives nobody any right. The page seals to the secret's own key and
 * asks OpenKey for nothing wider. again: replaces the one that is there.
 */
export function secretPage({ name, scope }, did, requester, again = false) {
  const query = { owner: did, name, ...(scope && { scope }), requester, ...(again && { update: "1" }), v: "1" };
  return "https://secrets.tinycloud.xyz/request?" + Object.entries(query).map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
}

/** Where some services show their keys. An agent cannot add to it: a link on the player's card comes from here or nowhere. */
const KEY_PAGES = {
  ANTHROPIC: "https://console.anthropic.com/settings/keys", OPENAI: "https://platform.openai.com/api-keys",
  GEMINI: "https://aistudio.google.com/app/apikey", GROQ: "https://console.groq.com/keys", OPENROUTER: "https://openrouter.ai/keys",
  ELEVENLABS: "https://elevenlabs.io/app/developers/api-keys", GITHUB: "https://github.com/settings/tokens",
  FIREFLIES: "https://app.fireflies.ai/settings/developer-settings", RESEND: "https://resend.com/api-keys",
  STRIPE: "https://dashboard.stripe.com/apikeys", BRAVE: "https://api.search.brave.com/app/keys", EXA: "https://dashboard.exa.ai/api-keys",
};
export const keyPage = (name) => KEY_PAGES[name.split("_")[0]] ?? null;
