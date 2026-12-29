// The terminals of Paseo 0.21, over its local daemon protocol.
import { isAbsolute } from "node:path";
import { connect, discover } from "./paseo-line.mjs";
import { terminalSize } from "./public/terminal-size.js";

const maxFrame = 1024 * 1024;
export const terminalId = (id) => typeof id === "string" && /^[a-z\d][a-z\d_-]{0,127}$/i.test(id);

export async function connectTerminalDaemon(signal) {
  let receive;
  const { close, send, request, signal: gone } = await connect(signal, {
    listen: await discover(signal), client: "terminal", capabilities: { terminal_chunked_replay: true },
    permissions: ["workspace.read", "workspace.write"], longest: 4 * maxFrame,
    hear(what) {
      if (!(what instanceof Uint8Array)) return void (what.type === "terminal_stream_exit" && receive?.(what.payload));
      if (what.length > maxFrame) throw Error("A frame is too long");
      receive?.(what);
    },
  });
  const input = (id, message) => send({ type: "terminal_input", terminalId: id, message });
  return {
    close,
    signal: gone,
    async list(cwd) {
      const result = await request("list_terminals", cwd ? { cwd } : {});
      if (!Array.isArray(result.terminals)) throw Error("No terminal list from Paseo");
      return result.terminals.filter((row) => terminalId(row?.id) && typeof row.name === "string" && typeof row.cwd === "string" && isAbsolute(row.cwd))
        .map(({ id, name, cwd }) => ({ id, name, cwd })); // don't expose process titles or command lines
    },
    async create(cwd, workspaceId, name) {
      const result = await request("create_terminal", { cwd, workspaceId, ...(name && { name }) });
      const row = result.terminal;
      if (result.error !== null || !terminalId(row?.id) || typeof row.name !== "string" || typeof row.cwd !== "string")
        throw Error("Paseo could not create the terminal");
      return { id: row.id, name: row.name, cwd: row.cwd };
    },
    async kill(id) {
      const result = await request("kill_terminal", { terminalId: id });
      if (result.terminalId !== id || result.success !== true) throw Error("Paseo could not close the terminal");
    },
    async attach(id, size, emit) {
      const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
      let slot, replaying = false;
      receive = (frame) => {
        if (!(frame instanceof Uint8Array)) {
          if (frame.terminalId === id) emit(frame.error ? "lost" : "exited");
          return;
        }
        if (slot === undefined || frame.length < 2 || frame[1] !== slot) return;
        const bytes = frame.subarray(2);
        switch (frame[0]) {
          case 6: { // ReplayBegin
            const { rows, cols } = JSON.parse(new TextDecoder().decode(bytes));
            if (!terminalSize({ rows, cols })) return close();
            decoder.decode();
            replaying = true;
            emit("reset", { rows, cols });
            break;
          }
          case 7: // ReplayData
          case 1: { // Output
            if (frame[0] === 7 && !replaying) return close();
            const text = decoder.decode(bytes, { stream: true });
            if (text) emit("out", text);
            break;
          }
          case 8: // ReplayEnd
            if (!replaying) return close();
            replaying = false;
            if (decoder.decode()) return close(); // a replay is a complete UTF-8 snapshot
            emit("ready");
            break;
          default: close(); // incompatible old snapshot or changed protocol
        }
      };
      const subscribed = await request("subscribe_terminal", { terminalId: id, restore: { mode: "full-snapshot", scrollbackLines: 10_000, size } }, (result) => {
        if (result.terminalId !== id || result.error !== null || !Number.isInteger(result.slot) || result.slot < 0 || result.slot > 255) return false;
        // Replay frames may be delivered in the same socket turn as this response.
        slot = result.slot;
        return true;
      });
      if (!subscribed) throw Error("Paseo could not open this terminal");
    },
    input,
  };
}
