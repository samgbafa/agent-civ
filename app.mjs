// reads: what the test says
// HTTP for the game: who may ask, the API and the files in public/.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzip as gzipCallback } from "node:zlib";
import { pack } from "./public/world.js";
import { Refusal } from "./refusal.mjs";
import { MAX_PART } from "./recordings.mjs";
import { MAX_AUDIO } from "./voice.mjs";
import { wavHeader } from "./public/wav.js";
import { createCompute } from "./compute.mjs";
import { ADVISOR_READING, isOwnersOnly } from "./access.mjs";
import { createHandover } from "./handover.mjs";
import { openNews } from "./news.mjs";
import { createTerminals } from "./terminals.mjs";
import { assetPath, namedAsset, openingAssets } from "./opening-assets.mjs";
import { keepAssets, keptAsset } from "./asset-archive.mjs";

const charts = new WeakMap();
function packedChart(explored) {
  let chart = charts.get(explored);
  if (chart?.length !== explored.length) {
    chart = { length: explored.length, text: pack(explored) };
    charts.set(explored, chart);
  }
  return chart.text;
}

const gzip = promisify(gzipCallback);
const MAX_BODY = 200_000; // the longest message, when each letter takes three bytes
const MAX_PROBE = 8 * 1024 * 1024;
const MIN_GZIP = 1024;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
const PACKED = new Set([".html", ".js", ".css", ".json", ".svg", ".txt"]);
const PAGES = { "/": "/index.html", "/looks": "/looks/index.html", "/looks/": "/looks/index.html" };

/** The Tailscale login behind a tailnet address. */
async function whois(address) {
  const { stdout } = await promisify(execFile)("tailscale", ["whois", "--json", address], { timeout: 3000 });
  return JSON.parse(stdout).UserProfile.LoginName;
}

/** Whether `tailscale serve` answers for a host. */
async function served(host) {
  const { stdout } = await promisify(execFile)("tailscale", ["serve", "status", "--json"], { timeout: 3000 });
  return Boolean(JSON.parse(stdout).Web?.[host]);
}

/** A request body, or null when it is longer than max bytes. */
async function read(req, max) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    if ((size += part.length) > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * @param {{game:object, port:number, transcribe?:(pcm:Buffer)=>Promise<string>, voice?:object,
 *   tailnet?:{address:string,port:number,owner:string,secure:string}, access?:object, drafts?:object, usage?:object, offline?:{on:()=>boolean}, version?:object, terminals?:Function, log?:Function, root?:string, assetDir?:string}} options
 * The network checks precede the OpenKey wall. The tailnet owner either connects to `address` or
 * to `secure`, for which `tailscale serve` connects from loopback and names them.
 * offline: whether devices may keep a copy for times without a connection. Without it, or without an owner, none does.
 */
export function createHandler({
  game, port, transcribe, voice, tailnet, access, drafts, usage, offline, version = null, terminals, log = console.error, assetDir, looksTown, readingBootstrap, openKeyAssets, demoOnly = false,
  root = fileURLToPath(new URL("./public", import.meta.url)),
}) {
  const remote = tailnet && "http://" + tailnet.address + ":" + tailnet.port;
  const secure = tailnet && "https://" + tailnet.secure;
  const origins = new Set(["http://127.0.0.1:" + port, "http://localhost:" + port, ...(tailnet ? [remote, secure] : [])]);
  const packed = new Map(); // file -> { etag, bytes }
  const compute = createCompute(), handover = createHandover();
  /** Which state the drafts of the map's owner are in. Null while it has none: nobody else gets to them, and nobody knows whose they would be. */
  function draftMark() {
    try {
      const owner = access?.owner();
      return owner ? drafts.mark(owner) : null;
    } catch (error) {
      log("drafts", error.message);
      return null;
    }
  }
  /** Whether a page may ask about held-back feedback: only the map's owner gets an answer. How much there is stands in no state, because others read that too. */
  function hasOwner() {
    try {
      return Boolean(access?.owner());
    } catch {
      return false;
    }
  }
  const keepsCopies = () => Boolean(offline?.on()) && hasOwner();
  /** Which page a device keeps to open the app without a connection, or null. It is made of all that the page names. */
  async function offlinePage() {
    const page = keepsCopies() && (await assets())?.pages.get("/index.html")?.live;
    return page ? (page.tag ??= createHash("sha256").update(page.text).digest("hex").slice(0, 24)) : null;
  }
  const stateNow = async (options) => ({
    ...(await game.state(options)), recordings: voice?.list(), ...(drafts && { drafts: draftMark() }), ...(version && { version }), ...(game.heldBack && { held: hasOwner() }),
    ...(looksTown && { looksTown }),
    ...(usage && { usage: usage.on() && hasOwner() }), // whether a page is to send usage notes
    ...(game.telegram && { telegram: { ...game.telegram.view(), protected: hasOwner() } }),
  });
  /** The list of explored tiles is most of a large world's state. */
  async function packedState(options) {
    const state = await stateNow(options);
    return { ...state, explored: packedChart(state.explored) };
  }
  const news = openNews({ state: () => packedState({ wait: false }), log });
  const answers = new Set(); // to orders that are being carried out
  function owed(res) {
    answers.add(res);
    res.once("close", () => answers.delete(res));
  }

  const accepts = (req) => /\bgzip\b/.test(req.headers["accept-encoding"] ?? "");
  let opening;
  const assets = () => (opening ??= openingAssets(root, version).then(async (catalog) => {
    if (assetDir && catalog?.pages.size) await keepAssets(assetDir, catalog.files).catch((e) => log("Static asset archive:", e.message));
    return catalog;
  }));
  if (assetDir) assets().catch((e) => log("Static assets:", e.message));

  async function sendFile(req, res, path, status = 200) {
    const notFound = () => {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end('"Not found"');
    };
    let name;
    try {
      name = decodeURIComponent(PAGES[path] ?? path);
    } catch {
      return notFound();
    }
    if (name === "/worker.js" && !keepsCopies()) name = "/worker-off.js"; // takes over from the one that a device may have, and ends it
    const sdk = openKeyAssets?.get(name);
    if (sdk) {
      res.writeHead(200, { "Content-Type": TYPES[".js"], "Content-Length": sdk.length });
      return res.end(sdk);
    }
    const type = TYPES[extname(name)];
    if (!type || /[\0\\]|\/\./.test(name)) return notFound();
    if (status === 200 && (name === "/index.html" || name === "/terminal.html" || namedAsset(name))) {
      const current = await assets(), pageVersions = current?.pages.get(name);
      if (pageVersions) {
        const csp = res.getHeader("Content-Security-Policy");
        res.setHeader("Content-Security-Policy", `${csp}; script-src 'self' ${current.scriptSources}`);
        const demo = new URLSearchParams(req.url.split("?")[1]).has("demo");
        const page = demo ? pageVersions.demo : pageVersions.live;
        const kept = demo || name !== "/index.html" ? null : await offlinePage();
        if (kept) res.setHeader("X-Civ-Offline", kept); // worker.js ends itself when this is missing
        const zip = accepts(req), bytes = zip ? await (page.zipped ??= gzip(page.text)) : page.text;
        if (zip) res.setHeader("Content-Encoding", "gzip");
        res.setHeader("Vary", "Accept-Encoding");
        res.writeHead(200, { "Content-Type": type, "Content-Length": Buffer.byteLength(bytes) });
        return res.end(bytes);
      }
      if (namedAsset(name)) {
        let file = current?.files.get(name);
        if (!file && assetDir) {
          const bytes = await keptAsset(assetDir, name);
          if (bytes) file = { bytes, ext: extname(name) };
        }
        if (!file) return notFound(); // a different build must never answer at this address
        res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
        res.setHeader("Vary", "Accept-Encoding, Cookie");
        const zip = PACKED.has(file.ext) && file.bytes.length >= MIN_GZIP && accepts(req);
        const bytes = zip ? await (file.zipped ??= gzip(file.bytes)) : file.bytes;
        if (zip) res.setHeader("Content-Encoding", "gzip");
        res.writeHead(200, { "Content-Type": type, "Content-Length": bytes.length });
        return res.end(bytes);
      }
    }
    let file, info;
    try {
      file = await realpath(join(root, name));
      if (!file.startsWith((await realpath(root)) + sep)) return notFound();
      info = await stat(file);
    } catch {
      return notFound();
    }
    if (!info.isFile()) return notFound();
    const pack = PACKED.has(extname(name)) && info.size >= MIN_GZIP && accepts(req);
    const etag = `W/"${info.size.toString(36)}-${Math.round(info.mtimeMs).toString(36)}"`;
    if (!access || extname(name) !== ".html") {
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("ETag", etag);
      res.setHeader("Vary", "Accept-Encoding");
      if (req.headers["if-none-match"] === etag) return res.writeHead(304).end();
    }
    let bytes;
    if (pack) {
      if (packed.get(file)?.etag !== etag) packed.set(file, { etag, bytes: await gzip(await readFile(file)) });
      bytes = packed.get(file).bytes;
      res.setHeader("Content-Encoding", "gzip");
    } else bytes = await readFile(file);
    res.writeHead(status, { "Content-Type": type, "Content-Length": bytes.length });
    res.end(bytes);
  }

  /** The version of the page, as one of its files: a browser that shows older files from its store has the older one of this too. */
  function sendVersion(req, res) {
    const etag = `W/"${version.commit}-${version.at.toString(36)}"`, body = Buffer.from(`export default ${JSON.stringify(version)};\n`);
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag) return res.writeHead(304).end();
    res.writeHead(200, { "Content-Type": TYPES[".js"], "Content-Length": body.length });
    res.end(body);
  }

  /** An uploaded picture. Opened by itself, it can only be looked at. */
  async function sendPicture(res, { path, size, type }, cache = "no-store") {
    res.writeHead(200, {
      "Content-Type": type, "Content-Length": size, "Cache-Control": cache,
      "Content-Security-Policy": "default-src 'none'; sandbox", "Cross-Origin-Resource-Policy": "same-origin",
    });
    await pipeline(createReadStream(path), res).catch(() => {}); // whoever asked has gone
  }

  async function sendSound(res, { path, size }) {
    res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": 44 + size, "Cross-Origin-Resource-Policy": "same-origin" });
    res.write(wavHeader(size));
    if (!size) return res.end();
    await pipeline(createReadStream(path, { end: size - 1 }), res).catch(() => {}); // whoever asked has gone
  }

  /** The app is about to restart. The pages hear of it now, and `answered` resolves once every order has its answer. */
  handle.leave = () => news.leave();
  handle.answered = () => Promise.all([...answers].map((res) => once(res, "close")));
  return handle;

  async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader( // worker.js and copy.js know the app by the first three rules in it. So they stay as they are
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    const json = (code, data) => send(code, JSON.stringify(data));
    async function send(code, text) {
      let body = Buffer.from(text);
      if (body.length >= MIN_GZIP && accepts(req)) {
        body = await gzip(body);
        res.setHeader("Content-Encoding", "gzip");
      }
      res.writeHead(code, { "Content-Type": "application/json", "Content-Length": body.length });
      res.end(body);
    }
    try {
      const host = "http://" + req.headers.host;
      const proxied = Boolean(tailnet) && req.socket.localAddress === tailnet.address;
      if (proxied) {
        if (host !== remote) return await json(403, "Invalid host");
        try {
          if ((await whois(req.socket.remoteAddress)) !== tailnet.owner) return await json(403, "Access denied");
        } catch {
          return await json(403, "Identity unavailable");
        }
      } else if (host === remote) return await json(403, "Invalid host");
      const viaServe = Boolean(tailnet) && !proxied && req.headers.host === tailnet.secure;
      // Serve sets this header itself and drops any the client sent.
      if (viaServe && req.headers["tailscale-user-login"] !== tailnet.owner) return await json(403, "Access denied");
      const origin = proxied ? remote : viaServe ? secure : host;
      // A link from the address without a microphone to the secure one, which browsers take for two sites. The page itself
      // holds nothing of the player's, and what it asks for afterwards comes from the same site.
      const arrives = req.method === "GET" && /^\/(\?|$)/.test(req.url) && req.headers["sec-fetch-mode"] === "navigate" && req.headers["sec-fetch-dest"] === "document";
      if (
        !origins.has(origin) ||
        (req.headers.origin && req.headers.origin !== origin) ||
        (req.headers["sec-fetch-site"] === "cross-site" && !arrives)
      )
        return await json(403, "Access denied");

      const url = new URL(req.url, origin);
      const path = req.method === "GET" ? assetPath(url) : url.pathname;
      if (demoOnly && (req.method !== "GET" || /^\/(?:api|auth|up)(?:\/|$)/.test(path) || (path === "/" || path === "/index.html") && !url.searchParams.has("demo")))
        return await json(404, "Use /?demo to open the demonstration.");
      const auth = access && await access.gate({
        req, res, origin, path, json, sendFile: (name, status) => sendFile(req, res, name, status), read: (max) => read(req, max), offline: offlinePage,
      });
      if (access && !auth) return;
      if (isOwnersOnly(path)) {
        const terminal = path.startsWith("/api/terminals"), draft = path === "/api/drafts", held = path.startsWith("/api/held"), noted = path.startsWith("/api/usage"), telegram = path.startsWith("/api/telegram"), reading = path === ADVISOR_READING;
        if (!auth) return await json(403, `Protect this map with OpenKey to ${terminal ? "use terminals" : draft ? "share drafts" : held ? "go through held-back feedback" : noted ? "keep usage notes" : telegram ? "manage Telegram" : reading ? "change the reading rule" : path.startsWith("/api/cities") ? "read what city states say" : "answer requests"}.`);
        if (req.method !== "POST" || req.headers.origin !== origin || req.headers["content-type"] !== "application/json")
          return await json(403, "Access denied");
        // Neither request bodies nor downstream errors (which may contain them) enter the app log.
        try {
          const raw = await read(req, (telegram || reading ? 2 : draft ? 1024 : 256) * 1024);
          if (!raw) return await json(413, "That is too large.");
          let body;
          try { body = JSON.parse(raw); } catch { /* refused below */ }
          if (!body || typeof body !== "object" || Array.isArray(body)) return await json(400, "Send a JSON object.");
          if (!auth.machine && !auth.alive()) return await json(401, "Your session ended.");
          if (reading) {
            const { advisorId, on } = body;
            if (auth.machine && (!readingBootstrap || advisorId !== readingBootstrap.advisorId || on !== true))
              return await json(403, "This installation does not allow that reading-rule bootstrap.");
            owed(res);
            const answer = await game.act("advisor/reading", { advisorId, on, bootstrap: auth.machine ? readingBootstrap.since : null });
            news.stir();
            return await json(200, answer);
          }
          if (telegram) {
            const action = /^\/api\/telegram\/(status|request|preview|connect|pair|yes|no|retry|notices|off)$/.exec(path)?.[1];
            if (!action || !game.telegram) return await json(404, "Not found");
            const { consent, code, botId, review, on } = body;
            const answer = await game.telegram.configure(action, { consent: consent === true, code, botId, review, on: on === true, alive: auth.alive, origin: secure ?? origin });
            if (action !== "status" && action !== "preview") news.stir();
            return await json(200, answer);
          }
          if (draft) {
            const owner = drafts && access.owner();
            if (!owner) return await json(404, "Not found");
            const agreed = drafts.sync(owner, body);
            news.stir(); // the other devices hear of it now
            return await json(200, agreed);
          }
          if (noted) { // not `owed`: nobody waits for it when the app is told to stop
            if (!usage || !["/api/usage", "/api/usage/settings"].includes(path)) return await json(404, "Not found");
            if (path === "/api/usage") {
              usage.take(body);
              return await json(200, {});
            }
            const set = usage.settings(body);
            news.stir(); // open pages stop, or begin
            return await json(200, set);
          }
          if (held) {
            const what = /^\/api\/held\/(list|show|decide)$/.exec(path)?.[1];
            if (!what || !game.heldBack) return await json(404, "Not found");
            if (what === "decide") owed(res);
            const answer = await game.heldBack[what](body, auth);
            if (what === "decide") news.stir();
            else if (!auth.alive()) return await json(401, "Your session ended."); // while the check was at it
            return await json(200, { ok: true, ...answer });
          }
          if (path === "/api/cities/read" || path === "/api/cities/seen") { // the only way for what somebody outside wrote
            const answer = game.cities[path.slice("/api/cities/".length)](body);
            if (path.endsWith("/seen")) news.stir();
            return await json(200, answer);
          }
          if (!terminal) {
            const answer = /^\/api\/approvals\/(open|deny|again|end|key|save|code|permit|permitted)$/.exec(path)?.[1];
            if (!answer) return await json(404, "Not found");
            owed(res);
            const about = answer.startsWith("permit") ? [{ ...body, origin }] : [body.id, answer === "code" ? body.code : answer === "open" ? body.scope : body.entry]; // origin: OpenKey signs only for the address that asks
            return await json(200, await game.answer(answer, ...about));
          }
          return await (terminals ??= createTerminals({ town: game.terminalTown }))({ path, body, auth, res, json });
        } catch (error) {
          if (res.destroyed) return;
          if (res.headersSent) return res.destroy();
          return await (error instanceof Refusal
            ? json(error.status, error.message)
            : json(502, terminal ? "Paseo did not answer the terminal request." : "The map could not do that. Try again."));
        }
      }
      const site = req.headers["sec-fetch-site"];
      const page = site === "same-origin" || (!site && req.headers["user-agent"]?.startsWith("Mozilla/"));
      if (req.method === "GET") {
        if (path === "/api/voice") return await sendSound(res, voice.sound(url.searchParams.get("id")));
        if (path === "/api/news") {
          const gone = game.opened(Boolean(auth?.id)); // only the machine and a map without an owner have no ID
          res.once("close", gone);
          return await news.open(res, auth);
        }
        if (path === "/api/state") {
          if (url.searchParams.has("brief")) { // just enough for a page on a thin line to send what the player wrote
            const { now, online, land, comments, requestComments, grouped, held } = await stateNow({ wait: false });
            return await json(200, { brief: true, now, online, land, comments, requestComments, grouped, held });
          }
          if (url.searchParams.has("packed")) {
            const since = url.searchParams.get("since"), only = url.searchParams.get("only");
            // Who knows most of it already hears of what Paseo has to say on the line, and does not wait for it here.
            const state = await packedState({ wait: !news.knows(since) && !only });
            await send(200, news.answer(state, since, url.searchParams.get("trades"),
              { only, cards: url.searchParams.get("cards"), whole: (url.searchParams.get("whole") ?? "").split(",") }));
            if (auth?.id && !req.socket.destroyed) game.shown(state);
            return;
          }
          const state = await stateNow();
          if (page) {
            // The 64-column page asks without ?packed. Use the reload signal it already understands.
            // With no governor to signal through, the outbox's old-server warning still asks for a reload.
            const towns = state.towns.map((t) => ({ ...t, governor: { ...t.governor, name: null } }));
            return await json(200, { ...state, towns, messages: towns.length ? state.messages : undefined });
          }
          return await json(200, state);
        }
        if (path === "/api/compute") return await json(200, compute());
        if (path === "/api/activity") {
          const before = url.searchParams.get("before");
          if (before) return await json(200, await game.conversation(url.searchParams.get("id"), before));
          const { messages, older } = await game.conversation(url.searchParams.get("id"));
          res.setHeader("X-Civ-Older", older ? "1" : "0"); // whether there is more before these. The list itself is what it always was
          const text = JSON.stringify(messages), tag = `"${createHash("sha256").update(text).digest("base64url").slice(0, 22)}"`;
          res.setHeader("ETag", tag); // a long conversation, asked for again and again while its agent works
          return req.headers["if-none-match"] === tag ? res.writeHead(304).end() : await send(200, text);
        }
        if (path === "/api/notes") return await json(200, await game.notes(url.searchParams.get("id")));
        if (path === "/api/research") return await json(200, await game.research(url.searchParams.get("id")));
        if (path === "/api/advisor") return await json(200, game.advisor(url.searchParams.get("id")));
        if (path === "/api/advisor/tool") return await json(200, game.advisorTool(url.searchParams.get("id"), url.searchParams.get("name"), url.searchParams.get("version")));
        if (path === "/api/chancellor") return await json(200, game.chancellor());
        if (path === "/api/directions") return await json(200, game.directions());
        if (path === "/api/check") return await json(200, game.check(url.searchParams.get("id")));
        if (path === "/api/shown") {
          const id = url.searchParams.get("id"); // made of the content, so what the browser has stays right
          return await sendPicture(res, await (url.searchParams.has("small") ? game.pictures.small(id) : game.pictures.picture(id)), "private, max-age=604800, immutable");
        }
        if (path === "/api/picture") return await sendPicture(res, game.uploads.picture(url.searchParams.get("id")));
        if (path === "/api/carry") return await json(200, handover.take(url.searchParams.get("id")));
        if (path === "/api/secure") return await json(200, { url: tailnet && (await served(tailnet.secure)) ? secure + "/" : null });
        if (path.startsWith("/api/")) return await json(404, "Not found");
        if (path === "/version.js" && version) return sendVersion(req, res);
        return await sendFile(req, res, path);
      }
      const spoken = path === "/api/transcribe", file = path === "/api/upload", probe = path === "/api/upload/probe", sound = path === "/api/voice";
      if (
        req.method !== "POST" ||
        !path.startsWith("/api/") ||
        req.headers.origin !== origin ||
        req.headers["content-type"] !== (spoken || file || probe || sound ? "application/octet-stream" : "application/json")
      )
        return await json(403, "Access denied");
      // A decision answer names exactly the terms shown and does not depend on map geometry.
      if (page && path !== "/api/decision/answer" && !spoken && !path.startsWith("/api/upload/") && !file && !path.startsWith("/api/voice") && req.headers["x-civ-map"] !== "huge")
        return await json(412, "The map has changed. Reload the page before giving orders.");
      if (file) return await json(200, await game.uploads.take(url.searchParams.get("id"), Number(url.searchParams.get("at")), req));
      if (probe) {
        const tooBig = () => json(413, "The test part is too large");
        if (Number(req.headers["content-length"]) > MAX_PROBE) return await tooBig();
        let received = 0;
        try {
          for await (const part of req.iterator({ destroyOnReturn: false })) {
            if ((received += part.length) > MAX_PROBE) return await tooBig();
          }
        } catch (error) {
          if (req.aborted) return; // the test stops the in-flight part when its time runs out
          throw error;
        }
        return await json(200, { received });
      }
      const raw = await read(req, spoken ? MAX_AUDIO : sound ? MAX_PART : MAX_BODY);
      if (!raw) return await json(413, spoken || sound ? "Recording too long" : "Message too long");
      if (spoken) return await json(200, { text: await transcribe(raw) });
      if (sound) return await json(200, voice.take(url.searchParams.get("id"), Number(url.searchParams.get("at")), raw));
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        // Refused below, with everything else that is not an object.
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return await json(400, "Send a JSON object");
      if (path === "/api/carry") return await json(200, handover.put(body));
      const [, about] = /^\/api\/voice\/(start|finish|write|drop)$/.exec(path) ?? [];
      owed(res);
      try {
        await json(200, about ? { ok: true, ...(await voice[about](body)) } : await game.act(path.slice("/api/".length), body));
      } finally {
        news.stir();
      }
    } catch (error) {
      if (error instanceof Refusal) return await json(error.status, error.message);
      log(req.method, error.name, error.message);
      if (res.headersSent) return res.destroy();
      if (error.disk) return await json(507, "The app cannot write to its disk.");
      await json(502, "Paseo did not answer. Try again.");
    }
  }
}
