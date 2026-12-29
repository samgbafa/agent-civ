// Files on their way from this device to the server. Only the server knows how far each one has come, so every file goes
// on where it stopped: after a broken line, a restart of the app or a reload of this page.
import { note } from "./usage.js";

const PART = 8 * 1024 * 1024; // checksum block and the size eligible for the small-file lane
const MIN_PART = 16 * 1024, FIRST_PART = 768 * 1024, MAX_PART = 12 * 1024 * 1024, TAIL = 1024 * 1024;
const KEEP = 100e6; // files up to this size are copied into the browser's storage, so that a reload does not lose them
const AT_ONCE = 2; // parts under way at the same time. A file that fits into one part may go next to them
const SPOTS = 16, SPOT = 65536;
const PART_MS = 8000, SAMPLE_MS = 1900, STILL_MS = PART_MS + 1000;

const TABLE = new Int32Array(8 * 256);
for (let byte = 0; byte < 256; byte++) {
  let n = byte;
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  TABLE[byte] = n;
}
for (let i = 256; i < TABLE.length; i++) {
  const n = TABLE[i - 256];
  TABLE[i] = TABLE[n & 255] ^ (n >>> 8);
}
/** Reads a piece of a file. A browser can come back with less than was asked for when the file has shrunk. */
async function read(blob, at, length) {
  const bytes = new Uint8Array(await blob.slice(at, at + length).arrayBuffer());
  if (bytes.length !== Math.min(length, blob.size - at)) throw Error("The file is shorter than it was");
  return bytes;
}
/** The CRC-32 of bytes that follow others with the checksum `before`. Browsers offer their own checksums only on secure pages. */
export function crc32(bytes, before = 0) {
  const words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = ~before, i = 0;
  // Slicing by eight: the same polynomial and tail as one byte at a time.
  for (; i + 8 <= bytes.length; i += 8) {
    const a = sum ^ words.getUint32(i, true), b = words.getUint32(i + 4, true);
    sum = TABLE[1792 + (a & 255)] ^ TABLE[1536 + ((a >>> 8) & 255)] ^ TABLE[1280 + ((a >>> 16) & 255)] ^ TABLE[1024 + (a >>> 24)]
      ^ TABLE[768 + (b & 255)] ^ TABLE[512 + ((b >>> 8) & 255)] ^ TABLE[256 + ((b >>> 16) & 255)] ^ TABLE[b >>> 24];
  }
  for (; i < bytes.length; i++) sum = TABLE[(sum ^ bytes[i]) & 255] ^ (sum >>> 8);
  return ~sum >>> 0;
}
/** The CRC-32 of a file, read a piece at a time. */
export async function checksum(blob) {
  let sum = 0;
  for (let at = 0; at < blob.size; at += PART) sum = crc32(await read(blob, at, PART), sum);
  return sum;
}
/** A quick look at a file in many places, to tell later whether it is still the one the player picked. */
async function glance(blob) {
  const spots = Array.from({ length: SPOTS }, (_, n) => Math.floor((Math.max(0, blob.size - SPOT) * n) / (SPOTS - 1)));
  return checksum(new Blob(await Promise.all(spots.map((at) => read(blob, at, SPOT)))));
}

/**
 * A file is { id, name, size, type } in a draft or a message. What is known about it here has a `phase`:
 *   new        nobody has asked the server about it yet
 *   going      it is being sent, or goes on as soon as the server answers
 *   elsewhere  another page is sending it
 *   checking   it is compared with the file on this device: at the end, and when the player has picked it again
 *   there      the server has all of it, at `path`
 *   lost       the rest of it is not on this page any more
 *   gone       the browser cannot read it any more
 *   changed    it changed on this device while it was sent
 *   refused    the server will not take it, for `trouble`
 * With one that is lost, gone or changed, nothing goes on until the player picks it again.
 *
 * @param {{api:{start:Function, part:Function, sum:Function, finish:Function, drop:Function},
 *   vault:{get:Function, put:Function, remove:Function, ids:Function}, wanted:()=>object[],
 *   swap:(file:object, other:object)=>void, changed:()=>void, moved?:(file:object)=>void, newId:()=>string, ticks?:()=>number}} options
 * api throws an error with a status when the server answered, without one when nobody did. wanted lists the files in all
 * drafts and messages, by names this device on its files, swap puts another one in the place of a file there. moved hears of progress, changed of everything else.
 */
export function createUploads({ api, vault, wanted, swap, changed, moved = () => {}, newId, by, ticks = () => performance.now() }) {
  // received is the last server-confirmed offset, and partSize is how much to send next.
  // look: a promise of what the file looked like when it was picked. copied: a promise of whether the browser has a good
  // copy. kept: the same, null while that is not certain. asked: the copy has been fetched. again: it has been sent once more
  // from the beginning. picked: the player is picking it again.
  const known = new Map();
  let tidied = false;

  function entry(file) {
    if (!known.has(file.id)) known.set(file.id, {
      file, phase: "new", trouble: null, blob: null, look: null, copied: true, kept: false, asked: false,
      received: -1, partSize: FIRST_PART, pace: null, path: null, type: null, busy: false, picked: false, began: null,
    });
    return known.get(file.id);
  }
  /** Notes how an upload ended that began on this page. */
  function ended(u, how) {
    if (u.began === null) return;
    note("upload", { how, kb: Math.round(u.file.size / 1000), ms: Math.round(ticks() - u.began) });
    u.began = null;
  }
  function put(u, phase, trouble = null) {
    if (u.phase === phase && u.trouble === trouble) return;
    if (phase === "there") ended(u, "done");
    else if (["lost", "gone", "changed", "refused"].includes(phase)) ended(u, "failed");
    Object.assign(u, { phase, trouble });
    changed();
  }

  const still = (pace, now) => now - pace.heard >= STILL_MS;
  function expire(u, now) {
    if (!u.pace || !still(u.pace, now)) return;
    u.pace = null;
    moved(u.file);
  }
  /** Amortize connection setup while aiming for a reply every few seconds on a slow line. */
  function acknowledged(u, bytes, at) {
    const now = ticks(), ms = Math.max(1, now - at);
    u.partSize = Math.max(MIN_PART, Math.min(MAX_PART, Math.round(bytes * PART_MS / ms)));
    const pace = u.pace ??= { ms: 0, bytes: 0, heard: now, rate: 0 };
    pace.heard = now;
    pace.ms += ms;
    pace.bytes += bytes;
    if (pace.ms >= SAMPLE_MS) {
      pace.rate = pace.bytes * 1000 / pace.ms;
      pace.ms = pace.bytes = 0;
    }
  }

  // ---- Whose turn it is. After every part the file with the least to go comes first, so small ones pass big ones.

  const queue = [];
  let sending = 0;
  const left = ({ file, received }) => file.size - Math.max(0, received);
  function serve() {
    queue.sort((a, b) => left(a.u) - left(b.u));
    while (queue.length && sending < AT_ONCE + (left(queue[0].u) <= PART ? 1 : 0)) {
      sending++;
      queue.shift().go();
    }
  }
  const turn = (u) => new Promise((go) => {
    queue.push({ u, go });
    serve();
  });
  function pass() {
    sending--;
    serve();
  }

  // ---- One file

  /** Copies a small file into the browser, and makes sure that the copy is the file. It may change this very moment. */
  async function copy(u) {
    const { id } = u.file;
    try {
      const good = (await vault.put(id, u.blob)) && (await checksum(await vault.get(id))) === (await checksum(u.blob));
      if (good && known.get(id) === u && u.phase !== "there") return true;
    } catch {
      // It cannot be read any more.
    }
    vault.remove(id);
    return false;
  }
  /** Turns to the copy in the browser. False when there is none, or it was asked for before. */
  async function fetchCopy(u) {
    if (u.asked) return false;
    u.asked = true;
    u.blob = (await u.copied) ? await vault.get(u.file.id) : null;
    u.kept = Boolean(u.blob);
    if (u.blob) u.look = glance(u.blob).catch(() => null);
    return u.kept;
  }
  const mine = (u) => known.get(u.file.id) === u && !u.picked;

  /** Sends the next part. Returns how far the file is then. */
  async function sendPart(u) {
    await turn(u);
    let stale;
    try {
      if (!mine(u)) return null;
      const offset = u.received, remaining = left(u);
      // On a fast line, fold a short tail into this part rather than open another request for it.
      const length = u.partSize >= PART / 2 && remaining <= u.partSize + TAIL ? Math.min(MAX_PART, remaining) : u.partSize;
      const bytes = await read(u.blob, offset, length).catch(() => { throw Object.assign(Error(), { unreadable: true }); });
      if (!mine(u)) return null;
      const body = new Blob([bytes]), at = ticks();
      if (u.pace) stale = setTimeout(() => expire(u, ticks()), Math.max(0, Math.ceil(STILL_MS - (at - u.pace.heard))));
      const reply = await api.part(u.file.id, offset, body);
      if (mine(u) && reply.received === offset + body.size) acknowledged(u, body.size, at);
      return reply;
    } finally {
      clearTimeout(stale);
      pass();
    }
  }
  /** Compares what the server has with the file on this device. */
  async function compare(u) {
    u.pace = null;
    put(u, "checking");
    let sum, same;
    try {
      same = (await u.look) === (await glance(u.blob));
      sum = same && await checksum(u.blob);
    } catch {
      throw Object.assign(Error(), { unreadable: true });
    }
    const there = same ? await api.finish(u.file.id, sum) : { changed: true };
    if (!there.changed) return there;
    await api.drop(u.file.id);
    u.received = 0;
    u.partSize = FIRST_PART;
    // With a copy it goes from the beginning, as it was when it was picked. Also when the copy was in use already: then a
    // page before this one had sent parts of a newer version.
    const again = u.again;
    u.again = true;
    if ((await fetchCopy(u)) || (u.kept && !again)) return api.start(u.file);
    u.blob = null;
    put(u, "changed");
    return null;
  }

  async function carry(u) {
    const { file } = u, { id } = file;
    try {
      if (!u.blob) await fetchCopy(u);
      let there = await api.start(file);
      while (there && mine(u)) {
        const before = u.received;
        u.received = there.received;
        if (u.received < before) {
          u.pace = null;
          u.partSize = FIRST_PART;
        }
        moved(file);
        if (there.done) {
          Object.assign(u, { path: there.path, type: there.type, blob: null });
          vault.remove(id);
          return put(u, "there");
        }
        if (!u.blob) return put(u, before < 0 ? "new" : there.busy || there.received > before ? "elsewhere" : "lost");
        if (there.received < file.size) put(u, "going");
        there = await (there.received < file.size ? sendPart(u) : compare(u));
      }
    } catch (e) {
      if (!mine(u)) return;
      u.pace = null;
      u.partSize = FIRST_PART;
      moved(file);
      if (e.unreadable) {
        // Changed, moved or deleted since it was picked, or this page is just closing. A copy in the browser has to stay:
        // the page that comes after this one may need it.
        if (await fetchCopy(u)) return;
        u.blob = null;
        return put(u, "gone");
      }
      if (e.status === 400 || e.status === 413) {
        u.blob = null;
        return put(u, "refused", e.message);
      }
      if (e.status === 404 || e.status === 423) return; // cleaned up over there, or an old line is still open. The next try settles it
      put(u, u.phase, e.status ? e.message : null);
    }
  }
  async function start(u) {
    if (u.busy) return;
    u.busy = true;
    await carry(u);
    u.busy = false;
  }
  /** Throws away copies that nothing asks for any more, once for each page. */
  async function tidy() {
    const ids = await vault.ids(), used = new Set(wanted().map((f) => f.id));
    for (const id of ids) if (!used.has(id)) vault.remove(id);
  }

  /** Takes a file the player picked. The caller puts what this returns into a draft and pumps. */
  function add(blob) {
    const file = { id: newId(), name: blob.name || "file", size: blob.size, type: blob.type || "application/octet-stream", ...(by && { by }) };
    const u = entry(file), small = blob.size <= KEEP;
    Object.assign(u, { blob, look: glance(blob).catch(() => null), kept: small ? null : false, asked: !small, phase: "going", received: 0, began: ticks() });
    note("upload", { how: "begun", kb: Math.round(blob.size / 1000) });
    u.copied = small && copy(u).then((kept) => {
      u.kept = kept;
      changed();
      return kept;
    });
    return file;
  }
  /** Sends what is still missing of every file somebody wants. Called whenever the server has answered. */
  function pump() {
    if (!tidied) tidy().catch(() => {});
    tidied = true;
    const files = new Map(wanted().map((f) => [f.id, f]));
    for (const id of known.keys()) if (!files.has(id)) known.delete(id);
    for (const file of files.values()) {
      const u = entry(file);
      expire(u, ticks());
      if (!u.picked && !["there", "refused", "gone", "changed"].includes(u.phase)) start(u);
    }
  }
  /** Takes files off the server that will not be sent. It keeps those a message has taken. */
  async function remove(files) {
    for (const { id } of files) {
      if (known.has(id)) ended(known.get(id), "removed");
      known.delete(id);
      vault.remove(id);
      await api.drop(id).catch(() => {}); // unsent files do not stay there for long
    }
  }

  return {
    add, pump, remove,
    /** Goes on with a file that was picked again. Resolves to false when it is another version, which begins anew. */
    async resume(file, blob) {
      if (blob.size !== file.size && blob.name !== file.name) throw Error(`That is another file. Pick ${file.name}, or take it off and attach the other one`);
      const u = entry(file), { phase } = u;
      let same = blob.size === file.size && phase !== "changed", received = 0;
      u.picked = true;
      put(u, "checking");
      try {
        if (same) {
          const prefix = await api.sum(file.id).catch((e) => {
            if (e.status === 404) return { received: 0 };
            throw e;
          });
          received = prefix.received;
          same = !received || (await checksum(blob.slice(0, received)).catch(() => { throw Error("This device could not read the file. Pick it again"); })) === prefix.sum;
        }
      } catch (e) {
        put(u, phase);
        throw e;
      } finally {
        u.picked = false;
      }
      if (same) {
        Object.assign(u, { blob, look: glance(blob).catch(() => null), kept: false, asked: true, received, partSize: FIRST_PART, pace: null });
        put(u, "going");
      } else {
        swap(file, add(blob));
        remove([file]);
      }
      pump();
      return same;
    },
    /** Asks the server about files again that it may have lost since. */
    recheck(files) {
      for (const file of files) known.delete(file.id);
    },
    look: (file) => known.get(file.id) ?? null,
    /** How much of a file is there, from 0 to 1. */
    share({ id, size }) {
      const u = known.get(id);
      return u?.phase === "there" ? 1 : size && u ? Math.min(0.999, Math.max(0, u.received) / size) : 0;
    },
    /** Estimated bytes per second on this page, or zero until enough bytes have moved. */
    rate(file) {
      const u = known.get(file.id), pace = u?.pace;
      return u?.phase === "going" && pace && !still(pace, ticks()) ? pace.rate : 0;
    },
    /** Files as the server keeps them, or null while one of them is not there. */
    placed: (files) => files.every((f) => known.get(f.id)?.path)
      ? files.map((f) => ({ ...f, path: known.get(f.id).path, type: known.get(f.id).type })) : null,
    /** Files that go nowhere without the player. */
    stuck: (files) => files.filter((f) => ["lost", "gone", "changed", "refused"].includes(known.get(f.id)?.phase)),
    /** Files that this page alone has. */
    fragile: (files) => files.filter((f) => known.get(f.id)?.blob && known.get(f.id).kept === false),
    anyFragile: () => [...known.values()].some((u) => u.blob && !u.kept),
    /** Whether something is still being sent from here. */
    busy: () => [...known.values()].some((u) => u.blob),
    /** What rows are drawn from, to know when to draw them again. */
    signature: (files) => files.map((f) => {
      const u = known.get(f.id);
      return u && [f.id, u.phase, u.trouble, u.kept];
    }),
  };
}
