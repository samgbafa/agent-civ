// Local commands are JSON over a filesystem socket, never HTTP.
import { once } from "node:events";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Refusal } from "./refusal.mjs";

const MAX_REQUEST = 64_000;

export const civHome = () => resolve(process.env.CIV_HOME || join(homedir(), ".local/share/agent-civ/world"));

// Pin the private directory rather than following it through a writable parent again. The fd path also avoids Linux's
// 108-byte sockaddr_un limit for long CIV_HOME paths. Keep the descriptor open through libuv's unlink on close.
function door(home, make = false) {
  const dir = realpathSync(home) + ".hands";
  if (make) {
    try { mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (info.uid !== process.getuid() || (info.mode & 0o7777) !== 0o700) throw Error(`${dir} must belong to this user and have mode 0700`);
    return { path: `/proc/self/fd/${fd}/civ.sock`, close: () => closeSync(fd) };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

function socketAt(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && (!info.isSocket() || info.uid !== process.getuid() || (info.mode & 0o7777) !== 0o600))
    throw Error("Refusing a local command socket that is not this user's 0600 socket");
  return info;
}

async function clearStale(path) {
  const old = socketAt(path);
  if (!old) return;
  const check = net.createConnection(path);
  check.setTimeout(1000, () => check.destroy(Error("The local command socket did not answer")));
  try {
    await once(check, "connect");
    throw Error("Another server is listening on the local command socket");
  } catch (error) {
    if (error.code !== "ECONNREFUSED") throw error;
    const current = socketAt(path);
    if (current?.ino !== old.ino || current.dev !== old.dev) throw Error("The local command socket changed during startup");
    unlinkSync(path);
  } finally {
    check.destroy();
  }
}

/** Start only after claim(home); there is one startup and one writer per canonical world. */
export async function listenHands(home, dispatch, log = console.error) {
  const { path, close } = door(home, true);
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    const parts = [];
    let size = 0;
    socket.on("data", (part) => {
      if ((size += part.length) > MAX_REQUEST) {
        socket.removeAllListeners("data");
        socket.removeAllListeners("end");
        socket.end(JSON.stringify({ error: "The local command is too long" }));
      } else parts.push(part);
    });
    socket.on("end", async () => {
      if (!size) return socket.end(); // startup probe, not a command
      socket.setTimeout(0);
      let reply;
      try {
        let request;
        try { request = JSON.parse(Buffer.concat(parts, size)); } catch { throw new Refusal(400, "Send a JSON command"); }
        reply = await dispatch(request);
      } catch (error) {
        if (!(error instanceof Refusal)) log("local command", error.message);
        reply = { error: error instanceof Refusal ? error.message : error.disk
          ? "The app cannot write to its disk. Check state before trying again."
          : "The map could not complete the command. Check state before trying again." };
      }
      socket.end(JSON.stringify(reply));
    });
  });
  try {
    await clearStale(path);
    // Bind as 0600, even if killed before the listening callback. Nothing else can interleave with the synchronous bind.
    const mask = process.umask(0o177);
    try { server.listen(path); } finally { process.umask(mask); }
    await once(server, "listening");
    server.once("close", close);
    return server.unref();
  } catch (error) {
    close();
    throw error;
  }
}

export async function askHands(home, request) {
  const { path, close } = door(home);
  let socket;
  try {
    if (!socketAt(path)) throw Object.assign(Error("No local command socket"), { code: "ENOENT" });
    socket = net.createConnection({ path, allowHalfOpen: true });
    // Courier alone can take a minute
    socket.setTimeout(120_000, () => socket.destroy(Error("The map did not answer. Check state before trying again.")));
    await once(socket, "connect");
    socket.end(JSON.stringify(request));
    const parts = [];
    for await (const part of socket) parts.push(part);
    if (!parts.length) throw Error("The map closed the command without answering. Check state before trying again.");
    return JSON.parse(Buffer.concat(parts));
  } finally {
    socket?.destroy();
    close();
  }
}
