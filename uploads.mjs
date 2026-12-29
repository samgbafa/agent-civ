// Files the player attaches. They are written to disk while they arrive, so a line that breaks costs nothing.
//   uploads/<id>.json    what the device said about it, and which messages took it
//   uploads/<id>.part    what has arrived so far
//   uploads/<id>/<name>  all of it, and the same as on the device. This is the path an agent gets
import {
  closeSync, createReadStream, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, truncateSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { extname, join } from "node:path";
import { crc32 } from "node:zlib";
import { MAX_NAME, bytes } from "./public/files.js";
import { refuse } from "./refusal.mjs";

export const MAX_SIZE = 10e9;
export const SPARE = 10e9; // disk space that uploads and card pictures leave alone
const UNSENT_MS = 7 * 86_400_000; // how long a file that no message took is kept after its last byte came
const SWEEP_MS = 6 * 3_600_000;
const FIRST_SWEEP_MS = 600_000; // by then, pages that are open have asked for their files, and the clock is right
const SILENT_MS = 5000; // a line that brings nothing for this long has probably broken
const ID = /^[a-z\d]{16,40}$/;
const PICTURES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif" };

const diskError = (error) => Object.assign(new Error("cannot write an upload: " + error.code), { disk: true });

/** A name a device gave, made safe for a path, a command and a line of text. Letters of any language stay. */
export function safeName(raw) {
  const name = raw.normalize("NFC").split(/[/\\]/).at(-1)
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu, "").replace(/[^\p{L}\p{M}\p{N}._]+/gu, "-")
    .replace(/-+(?=\.|$)/g, "").replace(/^[^\p{L}\p{N}]+/u, "").replace(/\.+$/, "");
  const end = /\.[a-z\d]{1,10}$/i.exec(name)?.[0] ?? "";
  let stem = "";
  for (const letter of name.slice(0, name.length - end.length)) {
    if (Buffer.byteLength(stem + letter + end) > MAX_NAME) break;
    stem += letter;
  }
  return stem + end || "file";
}

/**
 * @param {{dir:string, log?:Function, now?:()=>number, ticks?:()=>number, free?:()=>number, silentMs?:number}} options
 * now: what the clock says. ticks: the time that has really passed. free: how many bytes the disk still has.
 */
export function openUploads({
  dir, log = console.error, now = Date.now, ticks = () => performance.now(), silentMs = SILENT_MS,
  free = () => { const disk = statfsSync(dir); return disk.bavail * disk.bsize; },
}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const writing = new Map(); // id -> { body, heard, done } of the part that is arriving
  const touched = new Map(); // id -> when somebody last asked for it or sent some of it, in ticks. Not by the clock, which can jump
  const noteOf = (id) => join(dir, id + ".json"), partOf = (id) => join(dir, id + ".part");
  const pathOf = (u) => join(dir, u.id, u.name);
  const sizeOf = (file) => statSync(file, { throwIfNoEntry: false })?.size;

  function note(u) {
    try {
      writeFileSync(noteOf(u.id) + ".tmp", JSON.stringify(u), { mode: 0o600, flush: true });
      renameSync(noteOf(u.id) + ".tmp", noteOf(u.id));
    } catch (error) {
      throw diskError(error);
    }
  }
  function known(id) {
    if (typeof id !== "string" || !ID.test(id)) refuse("This file is damaged");
    try {
      return JSON.parse(readFileSync(noteOf(id), "utf8"));
    } catch {
      return null;
    }
  }
  const find = (id) => known(id) ?? refuse("That file is not on this machine any more. Attach it again", 404);

  function room(size) {
    const left = free();
    if (left - size < SPARE)
      refuse(`The disk of this machine is getting full: ${bytes(left)} are free, and the app leaves the last ${bytes(SPARE)} alone. Make room on it first`, 507);
  }
  /** Gives a file its name, once a power cut cannot take any of it away. Before that, one only makes it shorter. */
  async function finish(u) {
    const part = await open(partOf(u.id), "r+").catch((error) => { throw diskError(error); });
    await part.sync().catch((error) => { throw diskError(error); }).finally(() => part.close());
    if (!known(u.id) || progress(u).done) return; // thrown away or finished by another page meanwhile
    try {
      mkdirSync(join(dir, u.id), { recursive: true, mode: 0o700 });
      renameSync(partOf(u.id), pathOf(u));
      const folder = openSync(dir, "r");
      try {
        fsyncSync(folder);
      } finally {
        closeSync(folder);
      }
    } catch (error) {
      throw diskError(error);
    }
  }
  /** Whether bytes are coming in right now. A line that broke can look open for minutes. */
  const busy = (id) => writing.has(id) && ticks() - writing.get(id).heard < silentMs;
  /** How far a file has come. The files on disk say it, so a restart changes nothing. */
  const progress = (u) => sizeOf(pathOf(u)) === u.size
    ? { received: u.size, done: true, path: pathOf(u), type: u.type }
    : { received: sizeOf(partOf(u.id)) ?? 0, done: false, busy: busy(u.id) };
  async function checksum(file, length) {
    let sum = 0;
    if (length) for await (const piece of createReadStream(file, { end: length - 1 })) sum = crc32(piece, sum);
    return sum;
  }

  async function receive(u, at, body, job) {
    let { received, done } = progress(u);
    if (done || at !== received) return; // it has come already, or something before it is missing. The answer says where to go on
    room(u.size - received);
    touched.set(u.id, ticks());
    const part = await open(partOf(u.id), "a", 0o600).catch((error) => { throw diskError(error); });
    try {
      const incoming = body[Symbol.asyncIterator]();
      while (true) {
        let next;
        try {
          next = await incoming.next();
        } catch {
          break; // the line broke. What came stays
        }
        if (next.done) break;
        job.heard = ticks();
        if (received + next.value.length > u.size) refuse("This file is longer than the device said. Attach it again");
        await part.appendFile(next.value).catch((error) => { throw diskError(error); });
        received += next.value.length;
      }
    } finally {
      await part.close();
      touched.set(u.id, ticks());
    }
  }
  /** Ends the part that is arriving, because its line broke or nobody wants it any more. */
  async function halt(id) {
    const job = writing.get(id);
    job?.body.destroy();
    await job?.done.catch(() => {});
  }
  /** Begins a file anew that is longer than the device said. What is there cannot be right, and nothing could be added to it. */
  function mend(u) {
    if (sizeOf(partOf(u.id)) > u.size) truncateSync(partOf(u.id));
  }
  function remove(id) {
    touched.delete(id);
    for (const path of [partOf(id), join(dir, id), noteOf(id)]) rmSync(path, { recursive: true, force: true }); // the note last
  }

  function sweep() {
    for (const [, id] of readdirSync(dir).map((name) => /^([a-z\d]{16,40})\.json$/.exec(name)).filter(Boolean)) {
      const u = known(id);
      if (!u || u.takers.length) continue;
      const written = () => Math.max(...[noteOf(id), partOf(id), pathOf(u)].map((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0));
      if ((touched.has(id) ? ticks() - touched.get(id) : now() - written()) > UNSENT_MS) remove(id);
    }
  }
  function tidy() {
    try {
      sweep();
    } catch (error) {
      log("uploads", error.message);
    }
  }
  const timers = [setTimeout(tidy, FIRST_SWEEP_MS).unref(), setInterval(tidy, SWEEP_MS).unref()];
  /** Whether a message can name this file: all of it is here, under this path. */
  function holds({ id, path }) {
    const u = known(id);
    return Boolean(u) && path === pathOf(u) && sizeOf(path) === u.size;
  }

  return {
    dir, holds,
    /** Announces a file, or asks how far it has come: { received, done, busy } or { received, done, path, type }. */
    start({ id, name, size, type }) {
      let u = known(id);
      if (!u) {
        if (typeof name !== "string" || !Number.isSafeInteger(size) || size < 0) refuse("This file is damaged");
        if (size > MAX_SIZE) refuse(`${safeName(name)} is too big. A file can have ${bytes(MAX_SIZE)}`, 413);
        room(size);
        u = { id, name: safeName(name), size, type: /^[a-z]+\/[\w.+-]{1,80}$/i.test(type) ? type.toLowerCase() : "application/octet-stream", takers: [] };
        note(u);
        if (!size) writeFileSync(partOf(id), "", { mode: 0o600 });
      } else if (u.size !== size) refuse("This file is damaged");
      touched.set(id, ticks());
      mend(u);
      return progress(u);
    },
    /** Takes a part that begins at a byte of the file, as a stream. Says how far the file has come, whatever arrived. */
    async take(id, at, body) {
      // Somebody who comes on a new line often does so before this end has noticed that the old one broke. Several can come
      // at once, so whoever goes on looks again, and takes the file in the same breath.
      if (!busy(id)) await halt(id);
      const u = find(id);
      if (writing.has(id)) refuse("This file is arriving already", 423);
      const job = { body, heard: ticks() };
      writing.set(id, job);
      job.done = receive(u, at, body, job).finally(() => writing.delete(id));
      await job.done;
      return progress(find(id));
    },
    /** A checksum of what has arrived, to tell whether a file that was picked again is the same. */
    async sum(id) {
      const u = find(id), { received, done } = progress(u);
      return { received, sum: await checksum(done ? pathOf(u) : partOf(id), received) };
    },
    /**
     * Puts a file that is all here under its name, when it has the checksum of the one on the device. Some browsers go on
     * reading a file that changes meanwhile, and what came is then `changed`: a bit of each version.
     */
    async finish(id, sum) {
      const u = find(id);
      mend(u);
      if (progress(u).done || progress(u).received !== u.size) return progress(u);
      if (await checksum(partOf(id), u.size) !== sum) return { ...progress(find(id)), changed: true };
      await finish(u);
      return progress(find(id));
    },
    /** Throws a file away, unless a message took it. */
    async drop(id) {
      if (known(id)?.takers.length !== 0) return;
      await halt(id);
      remove(id);
    },
    /** Refuses when one of the files a message names is not here, all of it. */
    check(files) {
      for (const file of files) if (!holds(file)) refuse(`The file ${file.name} is not on this machine any more. Attach it again`, 409);
    },
    /** Notes which message took these files. They stay for as long as one did. */
    keep(files, message) {
      for (const file of files.filter(holds)) {
        const u = known(file.id);
        if (!u.takers.includes(message)) note({ ...u, takers: [...u.takers, message] });
      }
    },
    /** Lets go of files, because this message never left. */
    release(files, message) {
      for (const { id } of files) {
        const u = known(id);
        if (u?.takers.includes(message)) note({ ...u, takers: u.takers.filter((other) => other !== message) });
      }
    },
    /** A picture to show on the page: { path, size, type }. Nothing else ever goes back to a browser. */
    picture(id) {
      const u = known(id), type = u && PICTURES[extname(u.name).toLowerCase()];
      if (!type || !progress(u).done) refuse("There is no such picture", 404);
      return { path: pathOf(u), size: u.size, type };
    },
    sweep,
    close: () => timers.forEach(clearTimeout),
  };
}
