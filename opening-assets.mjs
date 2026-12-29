// reads: what the test says
// An import map sends the main page to immutable copies without changing how its modules import one another.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, posix } from "node:path";
import { SHELVES } from "./public/hud/outbox.js";
import { LASTS } from "./public/hud/thin.js";

const EXT = /\.(?:js|css|woff2)$/;
const TAG = /^[0-9a-f]{24}$/;
const ENTRY = /<script type="module" src="(\/[^"\n]+\.js)"><\/script>/;
const STATIC = /^(?:import(?:\s+[\w$*,\s{}]+\s+from\s+|\s*)|export\s+[\w$*,\s{}]+\s+from\s+)["']([^"'\n]+)["']/gm;
const marked = (name, tag) => name.replace(EXT, (ext) => `.${tag}${ext}`);
export const namedAsset = (path) => /\.[0-9a-f]{24}\.(?:js|css|woff2)$/.test(path);
// An older server that predates the archive still understands the original path on a rollback.
export function assetPath(url) {
  const tag = url.searchParams.get("civ");
  return tag && TAG.test(tag) && EXT.test(url.pathname) ? marked(url.pathname, tag) : url.pathname;
}
const hash = (bytes, encoding) => createHash("sha256").update(bytes).digest(encoding);
const resolve = (from, to) => posix.resolve(posix.dirname(from), to);

// Safari doesn't always reuse fetch preloads. Hand the first ask the in-flight response instead.
const FIRST = `(() => {
  const at = Date.now();
  // With a copy and something to send, or a known slow line, the page itself starts with the small requests.
  try {
    if (localStorage.getItem("offline") && (at - Number(localStorage.getItem("thin-line") ?? -Infinity) < ${LASTS} ||
      Object.keys(localStorage).some((key) => ${JSON.stringify(SHELVES)}.some((name) => key.startsWith(name)) &&
        JSON.parse(localStorage.getItem(key))?.state === "waiting"))) return;
  } catch {}
  const by = new AbortController();
  // Follow the initial route without waiting for the router. If it differs, the first map ask fills in the trades.
  let omitTrades = false;
  try {
    if (location.hash) omitTrades = location.hash.slice(1).split("/").map(decodeURIComponent)[0] === "governors";
    else if (!history.state) omitTrades = ["governors", "decisions", "reports"].includes(JSON.parse(localStorage.getItem("place")));
  } catch {}
  const answer = fetch("/api/state?packed" + (omitTrades ? "&trades=omit" : ""), { signal: by.signal }).then((res) => res.ok ? res.json() : null).catch(() => null);
  const first = { at, answer, omitTrades, stop() {
    clearTimeout(timer);
    by.abort();
    removeEventListener("pagehide", first.stop);
    if (globalThis.civOpening === first) delete globalThis.civOpening;
  } };
  const timer = setTimeout(first.stop, 15000);
  globalThis.civOpening = first;
  addEventListener("pagehide", first.stop, { once: true });
})();`;
const scriptSource = (script) => `'sha256-${hash(script, "base64")}'`;

/** Snapshot only public code, styles and fonts. The URL of a module keeps its directory, so relative imports still work. */
export async function openingAssets(root, version) {
  const paths = [], urls = new Map(), files = new Map(), sources = new Map(), imports = Object.create(null);
  function add(name, bytes) {
    const ext = posix.extname(name), tag = hash(bytes, "hex").slice(0, 24), url = `${name}?civ=${tag}`;
    urls.set(name, url);
    files.set(marked(name, tag), { bytes, ext, url });
    if (ext === ".js") imports[name] = url;
  }
  async function walk(dir) {
    await Promise.all((await readdir(join(root, dir), { withFileTypes: true })).map(async (item) => {
      if (item.name.startsWith(".") || dir + item.name === "/looks") return; // a page of its own, and nothing of it is to load with the app
      const name = dir + item.name;
      if (item.isDirectory()) return walk(name + "/");
      if (item.isFile()) paths.push(name);
    }));
  }
  await walk("/").catch((e) => { if (e.code !== "ENOENT") throw e; });
  if (!paths.includes("/index.html") || !paths.includes("/app.js")) return null;
  paths.sort();
  const code = paths.filter((name) => !name.endsWith(".css") && EXT.test(name));
  const bytes = await Promise.all(code.map((name) => name === "/version.js" && version
    ? Buffer.from(`export default ${JSON.stringify(version)};\n`) : readFile(join(root, name))));
  for (const [i, name] of code.entries()) {
    add(name, bytes[i]);
    if (name.endsWith(".js")) sources.set(name, bytes[i]);
  }
  await Promise.all(paths.filter((name) => name.endsWith(".css")).map(async (name) => {
    const css = await readFile(join(root, name), "utf8");
    add(name, Buffer.from(css.replace(/url\(["']?([^"'()]+\.woff2)["']?\)/g, (original, path) => {
      const font = urls.get(resolve(name, path));
      return font ? `url("${font}")` : original;
    })));
  }));
  // Classic scripts and styles loaded by the terminal are resolved explicitly by its emulator.
  for (const [name, url] of urls) if (name.startsWith("/vendor/")) imports[name] = url;
  const map = JSON.stringify({ imports }).replaceAll("<", "\\u003c");
  const scriptSources = `${scriptSource(map)} ${scriptSource(FIRST)}`;
  const pages = new Map();
  for (const name of ["/index.html", "/terminal.html"]) {
    if (!paths.includes(name)) continue;
    const page = await readFile(join(root, name), "utf8"), entry = ENTRY.exec(page)?.[1];
    if (!sources.has(entry)) continue;
    // Preload only static imports. The rest are pinned but don't cost requests at startup.
    const tree = new Set([entry]);
    for (const from of tree) for (const [, path] of sources.get(from).toString().matchAll(STATIC)) {
      const to = resolve(from, path);
      if (sources.has(to)) tree.add(to);
    }
    const shell = page.replace(/href="(\/[^"\n]+\.(?:css|woff2))"/g, (original, path) => {
      const address = urls.get(path);
      return address ? `href="${address}"` : original;
    }).replace(/<script src="(\/[^"\n]+\.js)">/g, (original, path) => (urls.has(path) ? `<script src="${urls.get(path)}">` : original)).replace(ENTRY, [
      `<script type="importmap">${map}</script>`,
      ...[...tree].map((path) => `<link rel="modulepreload" href="${imports[path]}" />`),
      `<script type="module" src="${imports[entry]}"></script>`,
    ].join("\n    "));
    const plain = { text: shell };
    const live = name === "/index.html" ? { text: shell.replace("</title>", `</title>\n    <script>${FIRST}</script>`) } : plain;
    pages.set(name, { demo: plain, live });
  }
  return { files, scriptSources, pages };
}
