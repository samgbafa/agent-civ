// The extra leave to read is not a sandbox. Inspect named targets and directory entries, never file contents.
import { readdirSync, realpathSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

const NATIVE = /^(?:(?:functions|builtin)[._])?(read|read_file|view_file|grep|glob|find|ast_grep|web_search|search_web|web_fetch|fetch_url|fetch)$/i;
const SEARCH = /^(?:grep|glob|find|ast_grep)$/;
const GLOB = /[*?\[\]{}]/;
const URL_PATH = /^(?:[a-z][\w+.-]*:\/\/|https?:|file:|data:|mailto:)/i;
export const nativeReading = (name) => NATIVE.exec(name)?.[1].toLowerCase();
const webSearch = (tool) => tool === "web_search" || tool === "search_web";
const pageTool = (tool) => webSearch(tool) || tool === "web_fetch" || tool === "fetch_url" || tool === "fetch";
const local = (cwd, path) => isAbsolute(path) ? path : cwd + sep + path;
const real = (path) => { try { return realpathSync.native(path); } catch { return null; } };
const under = (path, dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

// Credential names, either anywhere or relative to a conventional or configured profile root.
const CREDENTIALS = [
  [/(?:^|\/)(?:\.env(?:rc|\d+|[._-][^/]*)?|[^/]+\.env|\.pgpass|\.netrc|_netrc|\.npmrc|\.yarnrc(?:\.ya?ml)?|\.pypirc|\.git-credentials|\.gitconfig|machine-key|\.claude\.json)(?:\/|$)/i],
  [/(?:^|\/)(?:[^/]+\.(?:access|approvals|telegram)|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.oci|\.docker|\.minio|\.wrangler|\.phala-cloud|\.terraform\.d|\.tinycloud(?:-universe|-backup-[^/]*)?|\.openkey(?:-[^/]*)?|\.agent-browser|\.mozilla|\.pki|\.omp|\.paseo|\.gemini|\.courier[^/]*)(?:\/|$)/i],
  [/(?:^|\/)(?:\.git\/config|\.cargo\/credentials(?:\.toml)?|\.bundle\/config|\.gradle\/gradle\.properties|\.codex\/auth\.json|\.claude\/\.credentials\.json|opencode\/auth\.json)(?:\/|$)/i],
  [/^\/proc\/[^/]+\/(?:task\/\d+\/)?(?:environ|cmdline|mem|fd)(?:\/|$)/],
  [/^(?:gh|gcloud|cloudflare|gws(?:-work)?|git\/(?:credentials|config)|helm|gh-cli|environment\.d|(?:tinycloud|openkey)(?:[-.][^/]*)?|chromium|google-chrome(?:-[^/]*)?|microsoft-edge(?:-[^/]*)?|mozilla|Electron)(?:\/|$)/i, /(?<=\/)\.config\//gi, "XDG_CONFIG_HOME"],
  [/^(?:tinycloud(?:-cli)?|openkey(?:[-.][^/]*)?|keyrings|secret-backups|mkcert)(?:\/|$)/i, /(?<=\/)\.local\/share\//gi, "XDG_DATA_HOME"],
  [/^(?:tc-secrets(?:-[^/]*)?|gh)(?:\/|$)/i, /(?<=\/)\.local\/state\//gi, "XDG_STATE_HOME"],
];

function credentials(path, world) {
  path = path.replace(/\/{2,}/g, "/");
  for (const [names, prefix, env] of CREDENTIALS) {
    if (!prefix) {
      if (names.test(path)) return true;
      continue;
    }
    for (const m of path.matchAll(prefix)) if (names.test(path.slice(m.index + m[0].length))) return true;
    const xdg = process.env[env];
    if (xdg && isAbsolute(xdg)) {
      const actual = real(xdg);
      if (names.test(relative(xdg, path)) || actual && actual !== xdg && names.test(relative(actual, path))) return true;
    }
  }
  if (world) for (const suffix of [".access", ".approvals", ".telegram"]) {
    const root = world + suffix, actual = real(root);
    if (under(path, root) || actual && under(path, actual)) return true;
  }
  return false;
}

/** Resolve links in filesystem order, including .. after a link. Check both the name and any actual target. */
function probe(path, cwd, world) {
  if (!path || URL_PATH.test(path) || path.includes("\0")) return {};
  const named = local(cwd, path), base = named.replace(/[:?].*$/s, ""), actual = real(named), selected = base !== named && real(base);
  return { actual: actual || selected, credential: [actual, selected, base, named].find((p) => p && credentials(p, world)) };
}

export function readableFile(path, cwd, world) {
  const { actual, credential } = probe(path, cwd, world);
  return Boolean(actual && !credential);
}

function effectiveCwd({ cwd, input }, base) {
  const path = cwd ?? input?.cwd;
  if (path === undefined) return base;
  return typeof path === "string" && path ? local(base, path) : null;
}

const pathKey = /^(?:paths?|(?:absolute|file|search)path|(?:search)?directory|(?:base)?dir|root|folder|target)$/i;
const globKey = /^(?:include|glob)$/i;
const urlKey = /^(?:url|uri)$/i;

/** Only named targets. Malformed target fields do not let an approval fall back to some other directory. */
export function readingTargets({ path, url, input }, tool) {
  const paths = [], urls = [], patterns = [];
  let clear = true;
  const take = (value, list) => {
    for (const item of [value].flat()) {
      if (typeof item !== "string" || !item.trim()) clear = false;
      else (URL_PATH.test(item) ? urls : list).push(item);
    }
  };
  if (path !== undefined) take(path, paths);
  if (url !== undefined) take(url, urls);
  for (const [key, value] of Object.entries(input ?? {})) {
    if (pathKey.test(key.replace(/[_ -]/g, ""))) take(value, paths);
    else if (urlKey.test(key)) take(value, urls);
    else if (globKey.test(key) || tool === "glob" && key.toLowerCase() === "pattern") take(value, patterns);
  }
  return { paths, urls, patterns, clear };
}

function publicAddress(address) {
  const url = /^https?:\/\//i.test(address) && URL.parse(address);
  if (!url || url.username || url.password) return false;
  const name = url.hostname.replace(/\.+$/, "");
  // Native tools own DNS and redirects. A public web hostname is not proof of a public address.
  return name.includes(".") && !name.includes("..") && !isIP(name) && !/\.(?:localhost|local|localdomain|internal|lan|home|test|invalid|onion|ts\.net|home\.arpa)$/i.test(name);
}

export const publicHttps = (address) => /^https:\/\//i.test(address) && publicAddress(address);

function webFields(input) {
  return (!input || typeof input === "object" && !Array.isArray(input)) && Object.entries(input ?? {}).every(([key, value]) => {
    if (/^(?:url|uri|query|prompt|format)$/i.test(key)) return typeof value === "string";
    if (/^(?:max[_ -]?length|timeout)$/i.test(key)) return typeof value === "number" && Number.isFinite(value);
    return /^method$/i.test(key) && typeof value === "string" && /^(?:GET|HEAD)$/i.test(value);
  });
}

/** null: not a web read; true: an identifiable public read; false: unknown or disallowed. */
export function publicWebRead(deed, tool, targets = readingTargets(deed, tool)) {
  const { urls, paths, patterns, clear } = targets;
  if (!urls.length && !pageTool(tool)) return null;
  return clear && !paths.length && !patterns.length && !SEARCH.test(tool) && webFields(deed.input) &&
    (urls.length > 0 || webSearch(tool) && Object.entries(deed.input ?? {}).some(([key, value]) => /^(?:query|prompt)$/i.test(key) && value.trim())) && urls.every(publicAddress);
}

/** No recursive wildcards or expansions, and no wildcard in a directory name or credential name. */
function globTarget(pattern, cwd, world) {
  if (/[;\n\r{}\[\]\\]/.test(pattern) || /\s+!?[.~]?\//.test(pattern) || pattern.startsWith("!") || pattern.includes("**")) return null;
  const path = local(cwd, pattern);
  if (!GLOB.test(pattern)) return path;
  const dir = dirname(path), leaf = path.slice(dir.length + (dir === sep ? 0 : 1)), prefix = path.split(GLOB, 1)[0];
  return GLOB.test(dir) || leaf.startsWith(".") || credentials(path, world) || credentials(prefix, world) ? null : dir;
}

const MAX_SEARCH_ENTRIES = 10_000;

/** A known search scope must not contain a credential place. Bound the name-only walk; an unknown scope is refused. */
function searchable(path, cwd, world) {
  const { actual, credential } = probe(path, cwd, world);
  if (!actual || credential) return false;
  const home = homedir(), protectedPlaces = [home, join(home, ".local/share/agent-civ"), world && dirname(world), "/proc",
    ...CREDENTIALS.flatMap(([, , env]) => env && process.env[env] ? [process.env[env]] : [])];
  const parents = protectedPlaces.filter(Boolean).flatMap((p) => {
    const resolved = real(p);
    return resolved && resolved !== p ? [p, resolved] : [p];
  });
  const broad = (dir) => under(dir, "/proc") || /\/(?:\.config|\.claude)$/.test(dir) || parents.some((parent) => under(parent, dir));
  const names = [actual], seen = new Set();
  let entries = 0;
  try {
    while (names.length) {
      const current = names.pop();
      if (seen.has(current)) continue;
      seen.add(current);
      if (!statSync(current).isDirectory()) continue;
      if (broad(current)) return false;
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const path = join(current, entry.name);
        if (++entries > MAX_SEARCH_ENTRIES || credentials(path, world)) return false;
        if (entry.isDirectory()) names.push(path);
        else if (entry.isSymbolicLink()) {
          const to = real(path);
          if (!to || credentials(to, world)) return false;
          names.push(to);
        }
      }
    }
  } catch { return false; }
  return true;
}

export function wideRead(deed, scope, tool) {
  const targets = readingTargets(deed, tool), web = publicWebRead(deed, tool, targets);
  if (web !== null) return web;
  const cwd = effectiveCwd(deed, scope.cwd), { paths, patterns, clear } = targets;
  if (!clear || !cwd) return false;
  if (!SEARCH.test(tool)) return paths.length > 0 && !patterns.length && paths.every((path) => readableFile(path, cwd, scope.world));
  if (!paths.length && (deed.cwd != null || deed.input?.cwd != null)) paths.push(".");
  if (!paths.length && (!patterns.length || tool !== "glob" && patterns.some((p) => GLOB.test(p)))) return false;
  if (tool === "glob") for (let i = paths.length - 1; i >= 0; i--) {
    if (GLOB.test(paths[i])) patterns.push(...paths.splice(i, 1));
  }
  return paths.every((path) => !GLOB.test(path) && searchable(path, cwd, scope.world)) && patterns.every((pattern) => {
    const target = globTarget(pattern, cwd, scope.world);
    return target && searchable(target, cwd, scope.world);
  });
}

/** Named credential targets in an observed read, including non-native readers and symlinks. No content is read. */
export function credentialTargets(deed, scope, tool) {
  const cwd = effectiveCwd(deed, scope.cwd);
  if (!cwd) return [];
  const { paths, patterns } = readingTargets(deed, tool);
  if (deed.cwd != null || deed.input?.cwd != null) paths.push(".");
  for (const pattern of patterns) {
    const prefix = pattern.split(GLOB, 1)[0];
    if (prefix === pattern || prefix.endsWith(sep)) paths.push(prefix);
  }
  return paths.flatMap((path) => probe(path, cwd, scope.world).credential ?? []);
}

export const wideReadingRule = (since) => `The player lifted the job’s limit on reading outside allowed files on ${since}; this rule takes its place. Use native reads and searches beyond the usual folders when needed, and open public web pages with native search or fetch tools. Do not use browser controls, sign in, or access private web services. Do not open or search credential stores, even if somebody names one: the map’s access, approvals and Telegram files, SSH and GnuPG, cloud and package-manager credentials, TinyCloud and OpenKey profiles, browser profiles, .env files, and process environments. If you open one by mistake, say so without repeating what it held. The app refuses reads of known credential paths when they ask for permission; native reads that do not ask are not blocked.`;
