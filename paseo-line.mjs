// A line to Paseo's own daemon (the local protocol of 0.21, not a public HTTP API), for what its command line cannot do.
// It closes with `signal`. No reconnects or queues here.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

const exec = promisify(execFile);
const endpoint = /^(?:127\.0\.0\.1|\[::1\]):\d{1,5}$/;
const REPLY_MS = 8000, MAX_WAITING = 1024 * 1024;
const AGAIN_MS = 60_000; // how soon to look for the daemon again
const LOOK_MS = 20_000;

/** Where the daemon listens on this machine, by its command line. */
export async function discover(signal) {
  const env = { ...process.env };
  delete env.PASEO_AGENT_ID;
  delete env.PASEO_AGENT_CWD;
  delete env.PASEO_WORKSPACE_ID;
  const { stdout } = await exec("paseo", ["daemon", "status", "--json"], { signal, timeout: 4000, env });
  const { listen } = JSON.parse(stdout);
  if (typeof listen !== "string" || !endpoint.test(listen)) throw Error("No local Paseo listener");
  return listen;
}

let known = null; // where the daemon listens
let looked = -Infinity;
/** Finds that out in good time: the command line takes a second or two. */
export function prepare(now = performance.now()) {
  if (known || now - looked < AGAIN_MS) return;
  looked = now;
  discover(AbortSignal.timeout(LOOK_MS)).then((listen) => { known = listen; }, () => {});
}
/** A line to the daemon, wherever it listens now. options: as for connect. */
export async function reach(signal, options) {
  if (known) try { return await connect(signal, { ...options, listen: known }); } catch { known = null; }
  return connect(signal, { ...options, listen: (known = await discover(signal)) });
}

/**
 * @param {AbortSignal} signal
 * @param {{listen:string, client:string, permissions:string[], capabilities?:object, longest:number, hear?:(what:Uint8Array|{type:string,payload:object})=>void}} options
 * permissions: all that this line may do. longest: the longest text it takes. hear gets what is no answer to a request; what it throws closes the line.
 */
export async function connect(signal, { listen, client, permissions, capabilities = {}, longest, hear = () => {} }) {
  signal.throwIfAborted();
  const socket = new WebSocket(`ws://${listen}/ws`);
  socket.binaryType = "arraybuffer";
  const gone = new AbortController(), requests = new Map(), lost = () => Error("Paseo connection lost");
  function close() {
    signal.removeEventListener("abort", close);
    gone.abort();
    socket.close();
  }
  signal.addEventListener("abort", close, { once: true });
  socket.addEventListener("close", close, { once: true });
  socket.addEventListener("error", close, { once: true });
  function send(message) {
    if (gone.signal.aborted || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > MAX_WAITING) throw lost();
    socket.send(JSON.stringify({ type: "session", message }));
  }
  function until(subscribe, patience = REPLY_MS) {
    return new Promise((resolve, reject) => {
      gone.signal.throwIfAborted();
      const stop = () => finish(reject, lost());
      const timer = setTimeout(stop, patience).unref();
      function finish(settle, value) {
        clearTimeout(timer);
        gone.signal.removeEventListener("abort", stop);
        settle(value);
      }
      gone.signal.addEventListener("abort", stop, { once: true });
      try { subscribe((value) => finish(resolve, value)); }
      catch (error) { finish(reject, error); }
    });
  }
  let features;
  try {
    features = await until((ready) => {
      socket.onopen = () => socket.send(JSON.stringify({
        type: "hello", protocolVersion: 1, clientType: "cli", clientId: `agent-civ-${client}-${randomUUID()}`,
        capabilities, sessionPermissions: permissions,
      }));
      socket.onmessage = ({ data }) => {
        try {
          if (typeof data !== "string") return hear(new Uint8Array(data));
          if (data.length > longest) return close();
          const { type, payload } = JSON.parse(data).message ?? {};
          if (type === "status" && payload?.status === "server_info") return ready(payload.features ?? {});
          const reply = requests.get(payload?.requestId);
          if (reply?.responseType !== type) return hear({ type, payload });
          requests.delete(payload.requestId);
          reply.resolve(reply.accept(payload));
        } catch { close(); }
      };
    });
  } catch (error) {
    close();
    throw error;
  }
  return {
    close, send,
    signal: gone.signal,
    features, // what this daemon can do, by its own word
    /** accept looks at the answer before anything else arrives, and makes what is returned. */
    request(action, fields, accept = (payload) => payload, patience) {
      const requestId = randomUUID(), dot = action.includes(".") ? "." : "_"; // the newer names have dots
      return until((resolve) => {
        requests.set(requestId, { responseType: `${action}${dot}response`, accept, resolve });
        send({ type: `${action}${dot}request`, requestId, ...fields });
      }, patience).finally(() => requests.delete(requestId));
    },
  };
}
