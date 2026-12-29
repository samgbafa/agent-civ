// What the server keeps: JSON files, one writer, replaced atomically.
import {
  chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import net from "node:net";
import { join } from "node:path";

export function openStore(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const saved = new Map();
  const flush = (path) => {
    const fd = openSync(path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  };
  /** @param sure whether it has to survive a power cut that comes right after. again: write it even when nothing changed */
  const write = (name, text, { sure = false, again = false, mode = 0o600 } = {}) => {
    if (saved.get(name) === text && !again) return;
    const file = join(home, name);
    try {
      writeFileSync(file + ".tmp", text, { mode: 0o600 });
      chmodSync(file + ".tmp", mode);
      if (sure) flush(file + ".tmp");
      renameSync(file + ".tmp", file);
      if (sure) flush(home);
    } catch (error) {
      throw Object.assign(new Error("cannot write " + name + ": " + error.code), { disk: true });
    }
    saved.set(name, text);
  };
  return {
    load(name = "world.json") {
      const file = join(home, name);
      return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
    },
    /** Moves a file that cannot be read out of the way. Returns the name it is kept under. */
    setAside(name) {
      const kept = name.replace(/(\.json)$/, "-damaged-" + Date.now() + "$1");
      try {
        renameSync(join(home, name), join(home, kept));
        return kept;
      } catch {
        return name; // what stops a rename stops a write too, so it is not lost
      }
    },
    /** An empty folder for files that only matter while they are in use. */
    scratch(name) {
      rmSync(join(home, name), { recursive: true, force: true });
      return join(home, name);
    },
    save: (state, options) => write("world.json", JSON.stringify(state) + "\n", options),
    /**
     * Whether a version from before messages was the last to write the world. It does so whenever it starts, and it
     * leaves out the line end. An update that is taken back runs one, and another update ends that.
     */
    olderWrote() {
      const file = join(home, "world.json");
      return existsSync(file) && !readFileSync(file, "utf8").endsWith("\n");
    },
    write,
  };
}

/**
 * Refuses to run two servers on one world. The kernel drops an abstract socket
 * with its process, so a crash never leaves a stale lock.
 */
export function claim(home) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  return new Promise((resolve, reject) => {
    const lock = net.createServer((socket) => socket.destroy());
    lock.once("error", () => reject(new Error("Another Agent Civ server already uses " + home)));
    lock.listen("\0agent-civ:" + realpathSync(home), () => resolve(lock.unref()));
  });
}
