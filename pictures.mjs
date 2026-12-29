// The pictures that agents show on their cards. An agent only names a file. The app copies it when the card is made, so the
// player sees what was meant then, and nothing but the copy ever goes to a browser.
//   pictures/<town>/        where the agents of a town put what they want to show
//   pictures/kept/<id>.png  the copies. The ID is made of the content
//   pictures/small/<id>.webp  the same for the feed, made when it is first asked for
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, mkdirSync, openSync, readSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, statfsSync, utimesSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { isAbsolute, join, sep } from "node:path";
import { bytes } from "./public/files.js";
import { picturesIn } from "./public/hud/pyramid.js";
import { refuse } from "./refusal.mjs";
import { SPARE } from "./uploads.mjs";

export const MAX_PICTURES = 20; // on one card: ten to look through, and those of its options
const MAX_BYTES = 8e6;
const MAX_PIXELS = 40e6; // a small file can unpack into more than a phone can hold
const KEEP_MS = 30 * 86_400_000; // a world that is put back can still name them while there's room
const HELD_UNTIL = Date.parse("2100-01-01");
const TOTAL_BYTES = 500e6, TOTAL_FILES = 4000;
const O_PATH = 0o10000000; // Linux: pin the inode without opening a device, pipe or regular file for I/O
const TYPES = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif" };
const ID = /^[a-f\d]{40}$/;
const LIGHT = 80_000; // bytes. What is no bigger goes as it is
const SMALL = "960x1600>"; // as sharp as a phone shows it in the feed

/** Makes a small copy with ImageMagick, where this machine has it. kind: what the file was found to be, so that nothing guesses. */
const shrink = (from, kind, to) => new Promise((done, fail) => execFile("convert",
  ["-limit", "memory", "256MiB", "-limit", "map", "512MiB", "-limit", "time", "15", "-limit", "thread", "2", `${kind}:${from}[0]`, "-auto-orient", "-resize", SMALL, "-strip", "-quality", "78", "webp:" + to],
  { timeout: 20_000 }, (error) => (error ? fail(error) : done())));

const size = (ext, width, height) => width > 0 && height > 0 ? { ext, width, height } : null;

/** PNG chunks must be complete, and their checksums must match. Animation is not a still image. */
function png(b) {
  if (b.readUInt32BE(8) !== 13 || b.toString("latin1", 12, 16) !== "IHDR") return null;
  let data = false;
  for (let at = 8; at + 12 <= b.length;) {
    const end = at + 8 + b.readUInt32BE(at), kind = b.toString("latin1", at + 4, at + 8);
    if (end + 4 > b.length || crc32(b.subarray(at + 4, end)) !== b.readUInt32BE(end) || ["acTL", "fcTL", "fdAT"].includes(kind)) return null;
    if (kind === "IDAT" && end > at + 8) data = true;
    if (kind === "IEND") return data && end === at + 8 && end + 4 === b.length ? size("png", b.readUInt32BE(16), b.readUInt32BE(20)) : null;
    at = end + 4;
  }
  return null;
}

function jpeg(b) {
  let dimensions = null, scanning = false, sawScan = false;
  for (let at = 2; at < b.length;) {
    if (scanning) {
      at = b.indexOf(0xff, at);
      if (at === -1) return null;
    } else if (b[at] !== 0xff) return null;
    while (b[at] === 0xff) at++;
    const mark = b[at++];
    if (scanning && (mark === 0 || mark >= 0xd0 && mark <= 0xd7)) continue;
    if (mark === 0xd9) return sawScan && at === b.length ? dimensions : null;
    if (at + 2 > b.length) return null;
    const length = b.readUInt16BE(at);
    if (length < 2 || at + length > b.length) return null;
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      if (dimensions || length < 8) return null;
      dimensions = size("jpg", b.readUInt16BE(at + 5), b.readUInt16BE(at + 3));
    }
    scanning = mark === 0xda;
    sawScan ||= scanning;
    at += length;
  }
  return null;
}

function gif(b) {
  const width = b.readUInt16LE(6), height = b.readUInt16LE(8), colors = (flags) => flags & 128 ? 3 * (2 << (flags & 7)) : 0;
  let at = 13 + colors(b[10]), frame = false;
  while (at < b.length) {
    const block = b[at++];
    if (block === 0x3b) return frame && at === b.length ? size("gif", width, height) : null;
    if (block === 0x21) at++; // extension label
    else if (block === 0x2c) {
      if (frame || at + 9 > b.length) return null;
      const w = b.readUInt16LE(at + 4), h = b.readUInt16LE(at + 6);
      if (!w || !h || b.readUInt16LE(at) + w > width || b.readUInt16LE(at + 2) + h > height) return null;
      at += 9 + colors(b[at + 8]);
      if (b[at] < 2 || b[at] > 8 || !b[at + 1]) return null; // LZW parameters, then at least one sub-block
      at++;
      frame = true;
    } else return null;
    while (at < b.length && b[at]) at += 1 + b[at];
    if (at++ >= b.length) return null;
  }
  return null;
}

function webp(b) {
  if (b.readUInt32LE(4) + 8 !== b.length) return null;
  let canvas = null, image = null, at = 12;
  for (; at + 8 <= b.length;) {
    const kind = b.toString("latin1", at, at + 4), length = b.readUInt32LE(at + 4), start = at + 8;
    at = start + length + (length & 1);
    if (at > b.length || kind === "ANIM" || kind === "ANMF") return null;
    if (kind === "VP8X") {
      if (start !== 20 || length !== 10 || b[start] & 2) return null;
      canvas = size("webp", b.readUIntLE(start + 4, 3) + 1, b.readUIntLE(start + 7, 3) + 1);
    } else if (kind === "VP8 " || kind === "VP8L") {
      if (image) return null;
      if (kind === "VP8 " && length > 10 && !(b[start] & 1) && b.readUIntBE(start + 3, 3) === 0x9d012a) {
        if ((b.readUIntLE(start, 3) >>> 5) > length - 10) return null;
        image = size("webp", b.readUInt16LE(start + 6) & 0x3fff, b.readUInt16LE(start + 8) & 0x3fff);
      } else if (kind === "VP8L" && length > 5 && b[start] === 0x2f) {
        const bits = b.readUInt32LE(start + 1);
        if (bits >>> 29) return null;
        image = size("webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      }
      if (!image) return null;
    }
  }
  return at === b.length && image && (!canvas || canvas.width === image.width && canvas.height === image.height) ? image : null;
}

/** Walk real box boundaries, not byte strings that could occur inside compressed data. */
function avif(b) {
  let brand = false, dimensions = null, data = false;
  function boxes(at, end, parents) {
    for (; at < end;) {
      if (at + 8 > end) return false;
      const length = b.readUInt32BE(at), kind = b.toString("latin1", at + 4, at + 8), start = at + (length === 1 ? 16 : 8);
      if (start > end) return false;
      const next = length === 0 ? end : at + (length === 1 ? Number(b.readBigUInt64BE(at + 8)) : length);
      if (next < start || next > end || kind === "moov") return false;
      if (!parents && kind === "ftyp") {
        if (start + 8 > next) return false;
        for (let n = start; n + 4 <= next; n += n === start ? 8 : 4) {
          const type = b.toString("latin1", n, n + 4);
          if (type === "avis") return false; // sequence
          brand ||= type === "avif";
        }
      }
      if (!parents && kind === "mdat" || parents === "meta" && kind === "idat") data ||= next > start;
      if (parents === "meta/iprp/ipco" && kind === "ispe") {
        if (start + 12 !== next) return false;
        const found = size("avif", b.readUInt32BE(start + 4), b.readUInt32BE(start + 8));
        if (!found) return false;
        if (!dimensions || found.width * found.height > dimensions.width * dimensions.height) dimensions = found;
        if (found.width * found.height > MAX_PIXELS) return false;
      }
      if (!parents && kind === "meta" || parents === "meta" && kind === "iprp" || parents === "meta/iprp" && kind === "ipco") {
        const child = start + (kind === "meta" ? 4 : 0);
        if (child > next || !boxes(child, next, parents ? parents + "/" + kind : kind)) return false;
      }
      at = next;
    }
    return at === end;
  }
  return boxes(0, b.length, "") && brand && data ? dimensions : null;
}

/** Accept a complete still-image container rather than just a recognizable header. */
export function pictureOf(b) {
  if (b.length < 24) return null;
  if (b.toString("latin1", 0, 8) === "\x89PNG\r\n\x1a\n") return png(b);
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
  if (/^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return gif(b);
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return webp(b);
  return b.toString("latin1", 4, 8) === "ftyp" ? avif(b) : null;
}

/** @param {{dir:string, log?:Function, now?:()=>number, free?:()=>number, cap?:number, small?:typeof shrink}} options */
export function openPictures({ dir, log = console.error, now = Date.now, cap = TOTAL_BYTES, small: make = shrink,
  free = () => { const disk = statfsSync(dir); return disk.bavail * disk.bsize; },
}) {
  const kept = join(dir, "kept"), smalls = join(dir, "small"), files = new Map(), making = new Map();
  for (const folder of [kept, smalls]) mkdirSync(folder, { recursive: true, mode: 0o700 });
  let total = 0, queue = Promise.resolve();
  for (const entry of readdirSync(kept, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const [id, ext] = entry.name.split(".");
    const path = join(kept, entry.name);
    if (entry.name !== id + "." + ext || !ID.test(id) || !Object.hasOwn(TYPES, ext)) {
      if (/^[a-f\d]{40}\.\w+\.tmp$/.test(entry.name)) rmSync(path); // a stopped copy
      continue;
    }
    const { size, mtimeMs } = statSync(path);
    files.set(id, { path, ext, size, at: mtimeMs });
    total += size;
  }
  const smallOf = (id) => join(smalls, id + ".webp");
  for (const name of readdirSync(smalls)) if (!files.has(name.split(".")[0]) || !name.endsWith(".webp")) rmSync(join(smalls, name), { force: true, recursive: true });
  function forget(id, item) {
    rmSync(item.path, { force: true });
    rmSync(smallOf(id), { force: true });
    files.delete(id);
    total -= item.size;
  }

  function dateTo(item, at) {
    const date = new Date(at);
    utimesSync(item.path, date, date);
    item.at = at;
  }

  /** What stands at a path, if one of these folders holds it. It looks at the file that it has open, so nothing can be put in its place meanwhile. */
  function read(path, places) {
    const inside = (place) => places.some((folder) => {
      try { return place.startsWith(realpathSync(folder) + sep); } catch { return false; }
    });
    let inode;
    try {
      path = realpathSync(path);
      if (!inside(path)) refuse("it is in a folder that this town may not show");
      inode = openSync(path, O_PATH);
    } catch (error) {
      if (error.status) throw error;
      refuse("it is not there");
    }
    try {
      const pinned = "/proc/self/fd/" + inode, info = fstatSync(inode);
      if (!inside(readlinkSync(pinned))) refuse("it is in a folder that this town may not show");
      if (!info.isFile()) refuse("it is no file");
      if (info.nlink !== 1) refuse("it has more than one link or was removed");
      if (info.size > MAX_BYTES) refuse(`it is too big. A picture can have ${bytes(MAX_BYTES)}`);
      const file = openSync(pinned, "r");
      try {
        const content = Buffer.alloc(info.size);
        let at = 0;
        for (let n; at < content.length && (n = readSync(file, content, at, content.length - at, at)); ) at += n;
        const after = fstatSync(inode);
        if (at !== info.size || after.nlink !== 1 || after.size !== info.size || after.ctimeMs !== info.ctimeMs || after.mtimeMs !== info.mtimeMs)
          refuse("the file was changed while it was read");
        return content;
      } finally {
        closeSync(file);
      }
    } finally {
      closeSync(inode);
    }
  }
  function keep(content, { ext }, pinned, used) {
    const id = createHash("sha256").update(content).digest("hex").slice(0, 40), there = files.get(id), at = now();
    if (there) {
      dateTo(there, Math.max(there.at, at));
    } else {
      const size = content.length, fills = () => total + size > cap || files.size >= TOTAL_FILES;
      if (fills() || free() - size < SPARE) {
        const protectedIds = used();
        const unused = [...files].filter(([key]) => !pinned.has(key) && !protectedIds.has(key)).sort(([, a], [, b]) => a.at - b.at);
        for (const [key, item] of unused) {
          if (!fills() && free() - size >= SPARE) break;
          forget(key, item);
        }
      }
      if (fills()) refuse("there is no room in the card picture store");
      if (free() - size < SPARE) refuse(`the disk is getting full. The app leaves the last ${bytes(SPARE)} alone`);
      const path = join(kept, id + "." + ext);
      try {
        writeFileSync(path + ".tmp", content, { mode: 0o600 });
        renameSync(path + ".tmp", path);
      } finally {
        rmSync(path + ".tmp", { force: true });
      }
      files.set(id, { path, ext, size, at });
      total += size;
    }
    pinned.add(id);
    store.small(id).catch(() => {}); // so that it is there when the player looks
    return id;
  }
  function one({ src, alt }, places, pinned, used, base) {
    try {
      let path = src;
      if (/^file:/i.test(path)) path = decodeURIComponent(path.replace(/^file:(?:\/\/(?:localhost)?)?/i, ""));
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) refuse("only files of this machine are shown, nothing from the internet");
      if (path.includes("\0")) refuse("it is not there");
      const content = read(isAbsolute(path) ? path : join(base, path), places), found = pictureOf(content);
      if (!found) refuse("it is not a complete still PNG, JPEG, GIF, WebP or AVIF");
      if (found.width * found.height > MAX_PIXELS) refuse("it has too many pixels");
      return { src, alt, id: keep(content, found, pinned, used), width: found.width, height: found.height };
    } catch (error) {
      if (error.status) return { src, alt, id: null, why: error.message };
      log("pictures", error.message);
      return { src, alt, id: null, why: error instanceof URIError ? "it is not there" : "the app could not copy it" };
    }
  }

  const store = {
    dir,
    /** The folder of a town, for what its agents want to show. */
    folder(town) {
      const path = join(dir, town);
      mkdirSync(path, { recursive: true, mode: 0o700 });
      return path;
    },
    /**
     * Copies the pictures that a text names: [{ src, alt, id, width, height }], or with id null and why it is not shown.
     * places: the folders that this agent may show something from, or null. base: where a name without a folder is looked for.
     */
    take(text, places, used = () => new Set(), base = places?.[0]) {
      const pinned = new Set();
      return picturesIn(text).slice(0, 50).map((picture, n) => !places ? { ...picture, id: null, why: "only the agents of a town can show pictures" }
        : n >= MAX_PICTURES ? { ...picture, id: null, why: `a card can have ${MAX_PICTURES} pictures` } : one(picture, places, pinned, used, base));
    },
    /** A copy to show on the page: { path, size, type }. */
    picture(id) {
      const item = files.get(id);
      if (!item || !statSync(item.path, { throwIfNoEntry: false })) refuse("There is no such picture", 404);
      return { path: item.path, size: item.size, type: TYPES[item.ext] };
    },
    /** The same in few bytes, for the feed. Where that cannot be made, or is no smaller, it is the copy itself. */
    async small(id) {
      const whole = store.picture(id), { ext } = files.get(id), path = smallOf(id);
      if (whole.size <= LIGHT) return whole;
      const there = () => statSync(path, { throwIfNoEntry: false });
      if (!there() && !making.has(id)) making.set(id, queue = queue.then(() => make(whole.path, ext === "jpg" ? "jpeg" : ext, path + ".tmp"))
        .then(() => files.has(id) && renameSync(path + ".tmp", path)).catch((error) => {
          rmSync(path + ".tmp", { force: true });
          log("pictures", "no small copy of " + id + ": " + (error.code === "ENOENT" ? "ImageMagick is not here" : error.message.split("\n")[0]));
        }));
      await making.get(id);
      const info = there();
      return info && info.size < whole.size ? { path, size: info.size, type: TYPES.webp } : whole;
    },
    /** Dates these far ahead, and no others: a version of the app that does not know who shows them goes by the date alone, and would delete them. */
    hold(ids) {
      try {
        for (const [id, item] of files) if (ids.has(id) !== item.at >= HELD_UNTIL) dateTo(item, ids.has(id) ? HELD_UNTIL : now());
      } catch (error) {
        log("pictures", error.message);
      }
    },
    /** Deletes the copies that no card has any more. used: the IDs of the others. */
    sweep(used) {
      try {
        for (const [id, item] of files) if (!used.has(id) && now() - item.at > KEEP_MS) forget(id, item);
      } catch (error) {
        log("pictures", error.message);
      }
    },
  };
  return store;
}
