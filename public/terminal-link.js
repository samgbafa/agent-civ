import { fitTerminalSize } from "./terminal-size.js";

const base = "/api/terminals";
const inputLimit = 256_000;
export async function call(path, body, signal) {
  const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal, cache: "no-store" });
  if (!res.ok) {
    const message = await res.json().catch(() => null);
    throw Object.assign(new Error(typeof message === "string" ? message : "The terminal connection failed."), { status: res.status });
  }
  return res;
}

export function terminalLink(id, { size, opened, reset, output, restored, state }) {
  let line, token, seq, pending = "", resize, sending = false, writing = false, ready = false;
  let stopped = false, retry, watchdog, delay = 300, uncertain = false, notice = false;
  function tell(label, down) { state(label, down, uncertain); }
  function drop() {
    if (writing || pending) uncertain = true;
    line?.abort();
    line = token = resize = null;
    pending = "";
    ready = sending = writing = notice = false;
    clearTimeout(watchdog);
  }
  function close() {
    stopped = true;
    clearTimeout(retry);
    retry = null;
    drop();
  }
  function reconnect(message) {
    drop();
    tell(message ?? "Connection lost · reconnecting", true);
    if (document.hidden || stopped || retry) return;
    retry = setTimeout(() => { retry = null; connect(message); }, delay);
    delay = Math.min(delay * 2, 4000);
  }
  function suspend() {
    clearTimeout(retry);
    retry = null;
    drop();
    if (!stopped) tell("Connection paused", true);
  }
  function denied() {
    close();
    tell("Sign in with OpenKey to use this terminal.", true);
  }
  function warn(text) {
    notice = true;
    tell(text, false);
  }
  const dimensions = () => fitTerminalSize(size());
  async function connect(message = "Connecting…") {
    if (line || stopped || document.hidden) return;
    const current = line = new AbortController();
    seq = 0;
    tell(message, true);
    const arm = (ms) => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => line === current && reconnect(), ms);
    };
    arm(17_000);
    try {
      const res = await call("/open", { id, ...dimensions() }, current.signal);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        let partial = "";
        let attaching = Date.now();
        while (!current.signal.aborted) {
          const { value, done } = await reader.read();
          if (done || current.signal.aborted) break;
          if (attaching && Date.now() - attaching > 17_000) break;
          arm(8000);
          partial += value;
          let start = 0, end;
          while ((end = partial.indexOf("\n", start)) !== -1 && !current.signal.aborted) {
            const [type, data] = JSON.parse(partial.slice(start, end));
            start = end + 1;
            if (type === "out") await output(data);
            else if (type === "opened") opened(data);
            else if (type === "reset") {
              attaching = Date.now();
              ready = false;
              state("Restoring screen…", true, uncertain);
              reset(data);
            } else if (type === "ready") {
              if (token !== data) seq = 0;
              token = data;
              ready = true;
              attaching = 0;
              delay = 300;
              fit(true);
              await restored();
              if (line === current) tell("Connected", false);
            } else if (type === "signed-out") denied();
            else if (type === "exited") {
              close();
              tell("Terminal ended", true);
            } else if (type === "lost") return reconnect();
          }
          partial = partial.slice(start);
        }
      } finally { reader.cancel().catch(() => {}); }
    } catch (error) {
      if (line !== current) return;
      if (error.status === 401 || error.status === 403) return denied();
      if (error.status === 400) {
        close();
        return tell(`${error.message} Reopen the terminal to try again.`, true);
      }
      if (error.status === 404) {
        close();
        return tell("This terminal has closed in Paseo.", true);
      }
      if (error.status === 429) return reconnect(error.message);
    }
    if (line === current) reconnect();
  }
  async function flush() {
    if (!ready || sending || (!pending && !resize)) return;
    const current = line;
    sending = true;
    let n = Math.min(16_000, pending.length);
    if (n < pending.length && /[\ud800-\udbff]/.test(pending[n - 1])) n--;
    const input = pending.slice(0, n);
    writing = !!input;
    pending = pending.slice(n);
    const next = resize;
    resize = null;
    try {
      await call("/input", { token, seq: ++seq, ...(input && { input }), ...(next && { size: next }) },
        AbortSignal.any([current.signal, AbortSignal.timeout(6000)]));
    } catch (error) {
      if (line !== current) return;
      if (error.status === 401 || error.status === 403) return denied();
      if (error.status !== 400) return reconnect();
      // Validation rejected this request before consuming its sequence or sending any bytes.
      seq--;
      pending = "";
      resize = null;
      sending = writing = false;
      warn(`${error.message} That input and any queued keys were not sent.`);
      return;
    }
    if (line !== current) return;
    sending = writing = false;
    flush();
  }
  function acceptPaste(data, limit = inputLimit) {
    if (!ready) return false;
    if (data.length > limit ||
        (data.length * 3 > limit && new TextEncoder().encode(data).length > limit)) {
      warn("Paste is too large (256 KB max). Nothing was sent.");
      return false;
    }
    return true;
  }
  function input(data) {
    // Clipboard text is checked before xterm wraps it. The two markers are transport bytes, not text.
    const limit = data.startsWith("\x1b[200~") && data.endsWith("\x1b[201~") ? inputLimit + 12 : inputLimit;
    if (!acceptPaste(data, limit)) return;
    if (pending.length + data.length > limit)
      return warn("Terminal input is busy. The latest input was not sent.");
    if (uncertain || notice) {
      uncertain = notice = false;
      tell("Connected", false);
    }
    pending += data;
    flush();
  }
  function fit(claim = false) {
    if (!ready) return;
    resize = { ...dimensions(), intent: claim || resize?.intent === "claim" ? "claim" : "update" };
    flush();
  }
  async function end() {
    if (!ready) throw Error("Wait for the connection before closing this terminal.");
    return call("/close", { token, confirmed: true }, AbortSignal.timeout(10_000));
  }
  return { connect, close, suspend, fit, input, acceptPaste, end };
}
