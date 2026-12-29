// What the player says, kept from the first second. Only the player deletes a recording, except one whose words have
// arrived in a message: that is deleted as soon as the server can prove it.
//   recordings/<id>.pcm   the sound as it arrives: 16 kHz, 16 bits, one channel. Its length is how much is here
//   recordings/<id>.json  when, for whom, and what was understood. For a deleted one, only that it is
//   recordings/<id>.wav   a piece of it, while the engine reads that
import {
  appendFileSync, chmodSync, closeSync, createReadStream, fsyncSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync,
  statfsSync, truncateSync, writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32 } from "node:zlib";
import { bytes } from "./public/files.js";
import { BYTES, RATE } from "./public/wav.js";
import { certain, holds, touches } from "./public/words.js";
import { withoutFillers } from "./public/fillers.js";
import { createLive } from "./live.mjs";
import { quietest } from "./quiet.mjs";
import { refuse } from "./refusal.mjs";

const DAY = 86_400_000;
const SPARE = 2e9; // disk space that recordings leave alone. Uploads stop earlier, so that speech still fits
const MAX_SIZE = 1e9; // the page begins another one before that, see LONGEST in wav.js
export const MAX_PART = 1e6; // bytes in one request
const SENT_MS = 7 * DAY; // a delivered recording with weaker or older proof stays playable
const DROPPED_MS = 30 * DAY; // how long a deleted one is remembered, so that a device that was away does not bring it back
const SWEEP_MS = 3_600_000; // counts the time the app has seen pass. A clock that jumps deletes nothing
const ARRIVING_MS = 5000; // a device that is recording is never silent for this long
const QUIET_MS = 60_000; // after this, what is here of a recording is turned into text, although the rest is missing
const LOOK_MS = 15_000; // how often to look for such ones
const PATIENCE_MS = 20_000; // how long a request waits for the text
// A long recording is cut between these, where it is quiet. The engine takes 1.2 s for 30 s of sound, but 5 s for 45.
const [SOON, MOST] = [15, 30].map((seconds) => seconds * RATE * BYTES);
const TRIES = 2; // for each slice
const ID = /^[a-z\d]{16,40}$/;
const NOTED = ["id", "at", "box", "name", "whole", "text", "upto", "next", "trouble", "partly", "sent", "dropped", "seen", "cut", "compared"];

const label = (x) => (typeof x === "string" ? x.slice(0, 300).toWellFormed() : "");
const diskError = (error) => Object.assign(new Error("cannot write a recording: " + error.code), { disk: true });

/**
 * @param {{dir:string, transcribe:(pcm:Buffer, name:string)=>Promise<string>, glance?:(pcm:Buffer, name:string, signal:AbortSignal)=>Promise<string>,
 *   log?:Function, now?:()=>number, ticks?:()=>number, free?:()=>number, quietMs?:number, patienceMs?:number}} options
 * transcribe may put a file <name>.wav into dir. glance does the same for the few seconds that are being said. now: what the
 * clock says. ticks: the time that has really passed. free: bytes left on the disk.
 */
export function openRecordings({
  dir, transcribe, glance, log = console.error, now = Date.now, ticks = () => performance.now(), quietMs = QUIET_MS, patienceMs = PATIENCE_MS,
  free = () => { const disk = statfsSync(dir); return disk.bavail * disk.bsize; },
}) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const noteOf = (id) => join(dir, id + ".json"), soundOf = (id) => join(dir, id + ".pcm");
  // text: what was understood of the first `upto` bytes. next: the same of a reading that is under way. trouble: why that
  // stopped. whole: the device has compared all of it. compared: its checksum. cut: its page went away before anybody
  // stopped it. sent: delivery with weaker or older proof. partly: to whom some of its words went. seen: time the app has
  // seen pass since delivery or deletion. On a tombstone, next.delivered holds the size and checksum; old servers preserve next.
  const all = new Map(); // id -> what is noted, with size, and heard: when some of it last came, in ticks
  const waits = new Map(); // id -> who waits for its text: { promise, resolve }
  let reading = null, work = null; // the recording that the engine reads a slice of, and the promise that it has

  const blank = (id) => ({
    id, at: now(), box: "", name: "", whole: false, text: null, upto: 0, next: null, trouble: null, partly: null, sent: null, dropped: null, seen: 0, cut: false, compared: null, asked: false, told: "", size: 0, heard: ticks(),
  });
  function load() {
    const names = readdirSync(dir);
    for (const name of names) if (name.endsWith(".wav")) rmSync(join(dir, name)); // the last server died while the engine read it
    for (const [, id] of names.map((name) => /^([a-z\d]{16,40})\.json$/.exec(name)).filter(Boolean)) {
      try {
        all.set(id, { ...blank(id), ...JSON.parse(readFileSync(noteOf(id), "utf8")) });
      } catch (error) {
        log("recordings", id + " has a note that cannot be read: " + error.name);
      }
    }
    for (const [, id] of names.map((name) => /^([a-z\d]{16,40})\.pcm$/.exec(name)).filter(Boolean)) {
      const { size, mtimeMs } = statSync(soundOf(id));
      if (!all.has(id)) all.set(id, { ...blank(id), at: mtimeMs - (size / BYTES / RATE) * 1000 }); // the sound counts, not the note
      const r = all.get(id);
      if (r.dropped) {
        r.cleaning = true;
        quietly(() => clean(r))();
      } else trim(r, size);
    }
  }
  /** Takes over how much is on the disk. A write that was cut short can leave half a sample, which would spoil all that follows. */
  function trim(r, size = statSync(soundOf(r.id), { throwIfNoEntry: false })?.size ?? 0) {
    r.size = size - (size % BYTES);
    if (size !== r.size) truncateSync(soundOf(r.id), r.size);
  }
  function sync(path) {
    const fd = openSync(path, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
  function note(r, durable = false) {
    const path = noteOf(r.id), tmp = path + ".tmp";
    try {
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(NOTED.map((name) => [name, r[name]]))), { mode: 0o600 });
      if (durable) sync(tmp);
      renameSync(tmp, path);
    } catch (error) {
      throw diskError(error);
    }
  }
  const known = (id) => (typeof id === "string" && ID.test(id) ? all.get(id) : refuse("This recording is damaged"));
  const find = (id) => {
    const r = known(id);
    return r && !r.dropped ? r : refuse("That recording is not here any more", 404);
  };
  const progress = (r) => ({ received: r.size, whole: r.whole, ...(r.dropped && { dropped: true }) });
  const deliveryOf = (r) => r.dropped && r.next?.delivered;
  // An old page would throw out a longer copy on seeing an ordinary tombstone. Make it wait for a reload instead.
  const newer = () => refuse("Reload the map before bringing your recordings back", 409);
  function room() {
    const left = free();
    if (left < SPARE) refuse(`The disk of the server is nearly full: ${bytes(left)} are free, and recordings leave the last ${bytes(SPARE)} alone`, 507);
  }

  // ---- Turning it into text

  const behind = (r) => r.text === null || Boolean(r.next) || r.upto < r.size;
  async function bytesOf(id, from, to) {
    const pcm = Buffer.alloc(to - from), file = await open(soundOf(id));
    try {
      await file.read(pcm, 0, pcm.length, from);
    } finally {
      await file.close();
    }
    return pcm;
  }
  const live = glance && createLive({ read: bytesOf, look: glance });
  /**
   * What was understood of one that is still coming in: the final text as far as it goes, and what the glances say behind
   * it. upto: how many bytes were heard for all of it.
   */
  function news(r) {
    const { text, upto } = r.next ?? r, words = [text, live?.words(r.id)].filter(Boolean).join(" ");
    if (words === r.told) return {};
    r.told = words;
    return { words, upto: Math.max(upto, live?.seen(r.id) ?? 0) };
  }
  /** Whether no more is coming, or somebody wants the text of what is here. Before that, only full slices are read. */
  const over = (r) => r.whole || r.asked || ticks() - r.heard > quietMs;
  const due = (r) => (over(r) ? behind(r) : r.size - (r.next ?? r).upto > MOST);
  /** The next slice of a recording. It ends where a glance has ended, so that no word is read half by one and half by the other. */
  async function slice(r) {
    const { upto } = r.next, pcm = await bytesOf(r.id, upto, Math.min(r.size, upto + MOST));
    if (r.size - upto <= MOST) return pcm;
    const end = live?.endBetween(r.id, upto + SOON, upto + MOST);
    return pcm.subarray(0, end ? end - upto : quietest(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / BYTES), SOON / BYTES) * BYTES);
  }
  /** Reads the next slice, and settles the text when that was the last one. */
  async function read(r) {
    r.next ??= { text: r.text ?? "", upto: r.upto };
    try {
      if (r.next.upto < r.size) {
        const pcm = await slice(r);
        let said;
        for (let tries = 1; said === undefined; tries++) {
          try {
            said = await transcribe(pcm, r.id);
          } catch (error) {
            if (tries >= TRIES || r.dropped || closed) throw error;
          }
        }
        if (r.dropped || closed || !r.next) return; // without next, that sound is another recording now, see finish
        r.next = { text: [r.next.text, said].filter(Boolean).join(" "), upto: r.next.upto + pcm.length };
        live?.settled(r.id, r.next.upto);
      }
      if (r.next.upto < r.size || !over(r)) return note(r); // a restart goes on from here
      // Other words than those that were compared with the message. Nobody knows whether that has all of these too.
      if (r.sent && r.next.text !== r.text && r.next.text !== withoutFillers(r.text)) {
        Object.assign(r, { sent: null, seen: 0, partly: r.name || "an agent" });
      }
      Object.assign(r, r.next, { next: null, asked: false });
      live?.end(r.id);
    } catch (error) {
      if (r.dropped || closed || !r.next) return;
      r.asked = false;
      if (!error.status) log("recordings", error.message);
      r.trouble = error.status ? error.message : error.disk ? "The app cannot write to its disk" : "The recording could not be turned into text";
    }
    try {
      note(r);
    } catch (error) {
      log("recordings", error.message); // the text is still in memory, and the sound on the disk
    }
  }
  /**
   * Reads the next slice that nobody has read. One at a time for all recordings, so that never more than one is in memory.
   * Before each it asks anew whose turn it is. First comes what the player waits for, then full slices of what is still
   * being spoken, so that little is left when they stop. What is whole, or came from a device that has gone silent, is last.
   */
  function look() {
    if (reading || closed) return;
    const rank = (r) => (r.asked ? 0 : over(r) ? 2 : 1);
    const [r] = [...all.values()].filter((r) => !r.dropped && !r.trouble && due(r)).sort((a, b) => rank(a) - rank(b) || a.at - b.at);
    if (!r) return;
    reading = r;
    work = read(r).finally(() => {
      reading = null;
      if (r.dropped || r.trouble || !behind(r)) told(r.id);
      look();
    });
  }
  function told(id) {
    waits.get(id)?.resolve();
    waits.delete(id);
  }

  // ---- What becomes of it

  function clearSound(r) {
    for (const path of [soundOf(r.id), join(dir, r.id + ".wav"), join(dir, r.id + "-live.wav")]) rmSync(path, { force: true });
  }
  function clean(r) {
    sync(dir);
    clearSound(r);
    r.cleaning = false;
  }
  function remove(r, delivered = null) {
    const gone = { ...blank(r.id), dropped: now(), next: delivered && { delivered } };
    note(gone, true);
    Object.assign(r, gone, { cleaning: true }); // the note wins, including after a crash before unlink
    live?.end(r.id);
    told(r.id);
    clean(r);
  }
  const complete = (r) => r.whole && r.size > 0 && !behind(r) && !r.trouble && r.upto === r.size;
  /** Notes written before compared was recorded: read their checksum only when they are going away. */
  function compared(r) {
    if (r.compared !== null) return r.compared;
    const fd = openSync(soundOf(r.id), "r"), buf = Buffer.allocUnsafe(Math.min(r.size, MAX_PART));
    try {
      let sum = 0, at = 0;
      while (at < r.size) {
        const n = readSync(fd, buf, 0, Math.min(buf.length, r.size - at), at);
        if (!n) throw Error("The confirmed sound is shorter than its note");
        sum = crc32(buf.subarray(0, n), sum);
        at += n;
      }
      return sum;
    } finally {
      closeSync(fd);
    }
  }
  const forgetSent = (r) => remove(r, { size: r.size, sum: compared(r) });
  function keepSent(r, passed) {
    if (r.text && complete(r)) {
      if (r.seen + passed >= SENT_MS) return forgetSent(r);
      if (!passed) return;
      note({ ...r, seen: r.seen + passed });
      r.seen += passed;
    } else {
      note({ ...r, sent: null, seen: 0 });
      Object.assign(r, { sent: null, seen: 0 });
    }
  }
  let swept = ticks();
  function sweep() {
    const passed = ticks() - swept;
    swept += passed;
    for (const r of all.values()) if (r.sent !== null || r.dropped !== null) quietly(() => {
      if (r.sent !== null) return keepSent(r, passed);
      if (r.cleaning) clean(r);
      r.seen += passed;
      if (r.seen > DROPPED_MS) {
        rmSync(noteOf(r.id), { force: true });
        all.delete(r.id);
      } else note(r);
    })();
  }
  /** Runs something that nobody waits for. */
  const quietly = (work) => () => {
    try {
      work();
    } catch (error) {
      log("recordings", error.message);
    }
  };
  let closed = false;
  load();
  for (const r of all.values()) if (r.sent !== null && !r.dropped) quietly(() => keepSent(r, 0))();
  const timers = [setInterval(quietly(sweep), SWEEP_MS).unref(), setInterval(look, LOOK_MS).unref()];
  setImmediate(look); // what the last server had begun

  const view = (r, text) => ({
    id: r.id, at: r.at, box: r.box, name: r.name, size: r.size, whole: r.whole, arriving: !r.whole && ticks() - r.heard < ARRIVING_MS,
    writing: r === reading || (r.asked && !r.trouble), done: !behind(r), share: r.size ? (r.next ?? r).upto / r.size : 0, trouble: r.trouble,
    text: text((r.text === null ? r.next?.text : r.text) ?? ""), partly: r.partly, sent: r.sent, cut: r.cut,
  });

  return {
    dir,
    /** Announces a recording, or asks how much of it is here: { received, whole, dropped? }. age: ms since it began. */
    start({ id, age, box, name, compares = false }) {
      let r = known(id);
      if (!r) {
        room();
        // Whatever is wrong with these, the sound is taken.
        r = { ...blank(id), at: now() - (age > 0 ? age : 0), box: label(box), name: label(name) };
        note(r);
        all.set(id, r);
      }
      if (r.dropped && compares === true) return { ...progress(r), deletion: deliveryOf(r) ?? "manual" };
      if (deliveryOf(r)) return newer();
      r.heard = ticks();
      return progress(r);
    },
    /** Takes samples that begin at a byte of the recording. Says how much is here then, whatever became of them. */
    take(id, at, data) {
      const r = known(id) ?? refuse("Nobody has announced this recording", 404);
      if (!Number.isSafeInteger(at) || at < 0 || at % BYTES || data.length % BYTES) refuse("This recording is damaged");
      if (deliveryOf(r)) return newer(); // the page asks start again before deciding what to keep
      if (r.dropped) return { ...progress(r), deletion: "manual" };
      if (at > r.size || at + data.length <= r.size) return progress(r); // something before it is missing, or it is here
      const fresh = data.subarray(r.size - at);
      if (r.size + fresh.length > MAX_SIZE) refuse("This recording is too long. Begin another one", 413);
      room();
      if (r.whole || r.sent) {
        // Invalidate the comparison on disk before appending anything.
        const unconfirmed = { whole: false, sent: null, seen: 0, compared: null };
        note({ ...r, ...unconfirmed }, true);
        sync(dir);
        Object.assign(r, unconfirmed);
      }
      try {
        appendFileSync(soundOf(id), fresh, { mode: 0o600 });
        r.size += fresh.length;
      } catch (error) {
        trim(r); // some of it may have found room
        throw diskError(error);
      }
      r.heard = ticks();
      // When the engine cannot keep up, the words on the screen wait and the final text does not.
      if (!waits.size && r.size - (r.next ?? r).upto < 2 * MOST) live?.heard(id, r.size, (r.next ?? r).upto);
      if (due(r)) look();
      return { ...progress(r), ...news(r) };
    },
    /**
     * The device has `size` bytes with this CRC-32, and no more will come. When the same are here, and safe from a power
     * cut, the recording is whole and the device may forget its copy. What differs is kept as a recording of its own.
     * cut: nobody has stopped it, so what was said last may have reached neither.
     */
    async finish({ id, size, sum, cut = false }) {
      const r = find(id);
      if (!Number.isSafeInteger(size) || size < 0 || (size === 0 && sum !== 0)) refuse("This recording is damaged");
      if (r.whole || r.size < size) return progress(r);
      let there = 0;
      if (size) for await (const piece of createReadStream(soundOf(id), { end: size - 1 })) there = crc32(piece, there);
      if (r.dropped) return deliveryOf(r) ? newer() : { ...progress(r), deletion: "manual" };
      r.cut = cut === true;
      if (there !== sum) {
        const other = { ...r, id: randomBytes(10).toString("hex"), whole: true, sent: null, seen: 0 };
        note(other);
        renameSync(soundOf(id), soundOf(other.id));
        all.set(other.id, other);
        live?.end(id);
        Object.assign(r, { size: 0, text: null, upto: 0, next: null });
        note(r);
        log("recordings", id + " differed from the one on the device and is kept as " + other.id);
        return progress(r);
      }
      try {
        if (size) for (const path of [soundOf(id), dir]) sync(path);
      } catch (error) {
        throw diskError(error);
      }
      if (r.size !== size) return { ...progress(r), prefix: true }; // the server has more than this device compared
      const whole = { whole: true, compared: there };
      note({ ...r, ...whole });
      Object.assign(r, whole);
      live?.end(id); // from here on only the final text counts
      look();
      return progress(r);
    },
    /** Waits a while for the text, and says how far it is. again: from the beginning. What was understood before stays until then. */
    async write({ id, again = false }) {
      const r = find(id);
      if (again && r !== reading && !waits.has(id)) r.next = { text: "", upto: 0 };
      if (behind(r)) {
        Object.assign(r, { asked: true, trouble: null });
        if (!waits.has(id)) waits.set(id, Promise.withResolvers());
        live?.pause(); // somebody waits for this text, and nobody for the words on a screen
        look();
        await Promise.race([waits.get(id).promise, sleep(patienceMs, null, { ref: false })]);
      }
      return view(find(id), (text) => text);
    },
    /**
     * A message to somebody has arrived. Delete only with strong proof; with the old comparison, keep it for seven days.
     * Recordings that were only partly used or cannot be compared stay until the player deletes them.
     */
    used({ ids, words, to }) {
      for (const id of ids) {
        const r = all.get(id);
        if (!r || r.dropped || r.text === null) continue;
        quietly(() => {
          if (complete(r) && r.compared !== null && !r.cut && certain(words, r.text, r.size / BYTES / RATE)) forgetSent(r);
          else if (r.sent === null && complete(r) && holds(words, r.text)) {
            const sent = { sent: now(), seen: 0, partly: null };
            note({ ...r, ...sent }, true);
            Object.assign(r, sent);
          } else if (r.sent === null && touches(words, r.text)) {
            r.partly = to;
            note(r);
          }
        })();
      }
    },
    /** Deletes it for good, also what a device still has of it. */
    drop({ id }) {
      const r = known(id) ?? blank(id);
      all.set(id, r);
      if (!r.dropped) remove(r);
      else if (r.cleaning) clean(r);
    },
    /** The sound: { path, size }. */
    sound(id) {
      const { size } = find(id);
      return { path: soundOf(id), size };
    },
    /** All that were not deleted, oldest first. Long texts are cut. */
    list() {
      return [...all.values()].filter((r) => !r.dropped).sort((a, b) => a.at - b.at)
        .map((r) => view(r, (text) => (text.length > 600 ? text.slice(0, 599).toWellFormed() + "…" : text)));
    },
    sweep, look,
    /** Resolves when nothing is being read any more. */
    async settled() {
      while (reading) await work;
    },
    close() {
      closed = true;
      live?.pause();
      timers.forEach(clearTimeout);
    },
  };
}
