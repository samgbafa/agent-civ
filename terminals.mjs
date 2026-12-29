import { randomUUID } from "node:crypto";
import { isAbsolute, relative, sep } from "node:path";
import { connectTerminalDaemon, terminalId } from "./paseo-terminal.mjs";
import { terminalSize } from "./public/terminal-size.js";
import { Refusal } from "./refusal.mjs";

const prefix = "/api/terminals";
const limit = 16, buffered = 2 * 1024 * 1024;
const ended = () => new Refusal(401, "Your terminal session ended.");
const absent = () => new Refusal(404, "That terminal is no longer available.");
const within = (root, cwd) => {
  const path = relative(root, cwd);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
};

// A connection is a short-lived capability to act on one *opened* terminal, never any other ID.
export function createTerminals({ town, connect = connectTerminalDaemon, onlyDir } = {}) {
  const open = new Map();
  function folder(id) {
    if (id == null) return null;
    const dir = typeof id === "string" && town?.(id);
    if (!dir?.cwd || (onlyDir && !within(onlyDir, dir.cwd))) throw new Refusal(404, "This town has no terminal folder.");
    return dir;
  }
  function list(daemon, cwd) {
    return daemon.list(cwd ?? onlyDir).then((rows) => onlyDir ? rows.filter((r) => within(onlyDir, r.cwd)) : rows);
  }
  async function attach({ body, auth, res }) {
    if (!terminalId(body.id) || !terminalSize(body)) throw new Refusal(400, "Choose a terminal and a screen size.");
    if (open.size >= limit) throw new Refusal(429, "Too many terminal views are open.");
    const token = randomUUID(), abort = new AbortController();
    const view = { owner: auth.id, id: body.id, seq: 0, ready: false };
    open.set(token, view);
    let beat, off, daemon, last = Date.now();
    function write(type, value) {
      if (abort.signal.aborted || res.destroyed || res.writableLength > buffered) return finish();
      res.write(JSON.stringify(value === undefined ? [type] : [type, value]) + "\n");
      last = Date.now();
    }
    function finish(type) {
      if (abort.signal.aborted) return;
      open.delete(token);
      abort.abort();
      clearInterval(beat);
      off();
      res.off("close", onClose);
      if (typeof type === "string" && !res.destroyed && res.writableLength <= buffered) {
        res.end(JSON.stringify([type]) + "\n");
      } else res.destroy();
    }
    const check = () => {
      if (auth.alive()) return !abort.signal.aborted;
      finish("signed-out");
      return false;
    };
    // Leave the normal JSON response available until the daemon confirms the terminal exists.
    function revoke() {
      if (res.headersSent) finish("signed-out");
      else abort.abort();
    }
    off = auth.watch(revoke);
    const onClose = () => { if (!res.headersSent) abort.abort(); else finish(); };
    res.once("close", onClose);
    try {
      daemon = await connect(abort.signal);
      const row = (await list(daemon)).find((row) => row.id === body.id);
      if (!row) throw absent();
      if (!auth.alive()) throw ended();
      abort.signal.throwIfAborted();
      res.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", "X-Accel-Buffering": "no", "Cache-Control": "no-store, no-transform" });
      res.flushHeaders();
      view.daemon = daemon;
      daemon.signal.addEventListener("abort", () => finish("lost"), { once: true });
      write("opened", row);
      beat = setInterval(() => {
        if (check() && Date.now() - last >= 3000) write("ping");
      }, 500).unref();
      await daemon.attach(body.id, { rows: body.rows, cols: body.cols }, (type, value) => {
        if (!check()) return;
        if (type === "lost" || type === "exited") return finish(type);
        if (type === "ready") view.ready = true;
        write(type, type === "ready" ? token : value);
      });
    } catch (error) {
      if (res.headersSent) finish("lost");
      else {
        open.delete(token);
        abort.abort();
        off();
        res.off("close", onClose);
        if (!auth.alive()) throw ended();
        throw error;
      }
    }
  }
  return async function handle({ path, body, auth, res, json }) {
    switch (path) {
      case `${prefix}/open`: return attach({ body, auth, res });
      case prefix: {
        const dir = folder(body.town);
        const signal = AbortSignal.timeout(12_000), daemon = await connect(signal);
        try {
          const rows = await list(daemon, dir?.cwd);
          if (!auth.alive()) throw ended();
          return await json(200, { rows, cwd: dir?.cwd ?? null, canCreate: !!dir?.workspaceId });
        } finally { daemon.close(); }
      }
      case `${prefix}/create`: {
        const dir = folder(body.town);
        if (!dir?.workspaceId) throw new Refusal(400, "Choose a town with a Paseo workspace first.");
        const { name } = body;
        if (name !== undefined && (typeof name !== "string" || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)))
          throw new Refusal(400, "Use a one-line terminal name, up to 80 characters.");
        const daemon = await connect(AbortSignal.timeout(12_000));
        try {
          if (!auth.alive()) throw ended();
          const row = await daemon.create(dir.cwd, dir.workspaceId, name?.trim());
          if (!auth.alive()) throw ended();
          return await json(200, row);
        } finally { daemon.close(); }
      }
      case `${prefix}/close`:
      case `${prefix}/input`: {
        const view = typeof body.token === "string" && open.get(body.token);
        if (!view?.ready || view.owner !== auth.id) throw new Refusal(409, "Open the terminal and wait for its connection.");
        if (path.endsWith("/close")) {
          if (body.confirmed !== true) throw new Refusal(400, "Confirm before closing the terminal.");
          // Paseo closes the output stream before acknowledging a kill.
          const daemon = await connect(AbortSignal.timeout(12_000));
          try {
            if (!auth.alive()) throw ended();
            if (open.get(body.token) !== view) throw new Refusal(409, "Reopen the terminal before closing it.");
            await daemon.kill(view.id);
            if (!auth.alive()) throw ended();
            return await json(200, { ok: true });
          } finally { daemon.close(); }
        }
        const { seq, input, size } = body;
        if (!Number.isSafeInteger(seq) || seq < 1 || (input !== undefined && (typeof input !== "string" || input.length > 32_000)) ||
            (size !== undefined && (!size || !terminalSize(size) || !["claim", "update"].includes(size.intent))) ||
            (input === undefined && size === undefined)) throw new Refusal(400, "Invalid terminal input.");
        if (seq <= view.seq) return json(200, { ok: true });
        if (seq !== view.seq + 1) throw new Refusal(409, "Terminal input arrived out of order.");
        view.seq = seq; // consume before forwarding; an uncertain write is never replayed
        if (size) view.daemon.input(view.id, { type: "resize", rows: size.rows, cols: size.cols, intent: size.intent });
        if (input) view.daemon.input(view.id, { type: "input", data: input });
        return json(200, { ok: true });
      }
      default: throw new Refusal(404, "Unknown terminal request.");
    }
  };
}
