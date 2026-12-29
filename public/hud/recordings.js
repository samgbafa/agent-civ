// Recordings on their way to safety, by two ways that do not wait for each other: into the storage of this device and to
// the server. Each piece stays in memory until both have it. The device forgets a recording once the server has compared
// the whole. So a page, a line, a storage or a server that dies costs the last moment at most.
import { crc32 } from "./uploads.js";
import { BYTES, LONGEST, RATE } from "../wav.js";

const PIECE = RATE / 4; // samples that go on their way together
const PART = 128 * 1024; // samples that go to the server at once. A slow line has to manage one before it is given up
const HELD = 32 * 1024 * 1024; // samples that stay in memory for the server when the device has them already
const LATE_MS = 1500; // when a piece has not arrived after this, the player hears of it
const LOOSE = 0.8; // of that time, when it is neither here nor there. That is worse, and has to be said within two seconds
const DROP = "voice:"; // under these names the browser remembers what was deleted and the server has not heard of

/** Joins pieces { from, samples } into the samples from one place to another. */
export function cutOut(pieces, from, to) {
  const out = new Int16Array(to - from);
  for (const { from: at, samples } of pieces) {
    const begin = Math.max(from, at), end = Math.min(to, at + samples.length);
    if (begin < end) out.set(samples.subarray(begin - at, end - at), begin - from);
  }
  return out;
}
const endOf = (piece) => piece.from + piece.samples.length;
const bytesOf = ({ buffer, byteOffset, byteLength }) => new Uint8Array(buffer, byteOffset, byteLength);
/** A separate recording for sound the delivered copy did not cover. The same device can resume it after a crash. */
async function recoveryId(id, size, sum) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`voice-recovery:${id}:${size}:${sum}`));
  return Array.from(new Uint8Array(digest, 0, 20), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A recording's note is { id, at, box, name, ended }: when it began, the box it was made for and the name of who is behind
 * that. What is known about one that this page or this device still has:
 *   length    samples in all. sum: their CRC-32, or null when they come from the device
 *   pieces    those in memory: { from, samples, at }. stored: samples that the device has. received: that the server has
 *   held      this page looks after it. Otherwise another one does, and this one takes over when that is gone
 *   trouble   why the server does not take it. away: it does not even answer
 *   words     what the server has understood while it is spoken. upto: how many bytes were heard for it. After a restart
 *             the server begins further back, and those words are not wanted
 *   done      the server has all of it. cut: its page went away before anybody stopped it, so its end may be missing
 *
 * @param {{shelf:object, keep:object, api:{start:Function, part:Function, finish:Function, write:Function, drop:Function, sound:Function},
 *   alone:(name:string, work:()=>Promise<void>)=>Promise<void>, changed:()=>void, newId:()=>string, now?:()=>number, ticks?:()=>number,
 *   paceMs?:number, retryMs?:number, lateMs?:number, longest?:number}} options
 * api throws an error with a status when the server answered, without one when nobody did. alone does work once no other page
 * does any under that name. longest: bytes after which a recording goes on as another one.
 */
export function createRecordings({
  shelf, keep, api, alone, changed, newId, now = Date.now, ticks = () => performance.now(), paceMs = 500, retryMs = 2000, lateMs = LATE_MS, longest = LONGEST,
}) {
  const mine = new Map(); // id -> what is known about one that is on this device
  const writing = new Set(); // a poll can prove that a recording disappeared while its text was on the way
  let there = new Map(); // id -> what the server says
  let listed = []; // the last state list, not transcripts returned separately by write()
  let able = false; // whether the server is one that keeps recordings
  const dropped = (id) => Boolean(keep.get(DROP + id));

  function track(note, live) {
    let settle, leave;
    const t = {
      note, live, length: 0, sum: live ? 0 : null, pending: [], waiting: 0, pieces: [], stored: 0, noted: null, storing: false, held: live, received: 0,
      trouble: null, away: false, over: false, done: false, cut: false, words: "", upto: 0, looked: 0, says: "",
      stir() {}, shake() {}, whole: new Promise((resolve) => { settle = resolve; }), settle, left: new Promise((resolve) => { leave = resolve; }), leave,
    };
    mine.set(note.id, t);
    return t;
  }
  /** Waits until something happens, or for a while. `how` is what wakes it: stir for the way to the server, shake for that to the device. */
  const nap = (t, ms, how = "stir") => new Promise((go) => {
    const timer = ms && setTimeout(go, ms);
    t[how] = () => {
      clearTimeout(timer);
      go();
    };
  });

  /** Whether pieces after the first `count` samples have been under way for too long. */
  function late(t, count, ms = lateMs) {
    const first = t.pieces.find((p) => endOf(p) > count);
    return Boolean(first) && ticks() - first.at > ms;
  }
  const reached = (t) => Math.floor(t.received / BYTES);
  const onDevice = (t) => !late(t, t.stored), onServer = (t) => !late(t, reached(t));
  /** Safe is what at least one of the two has confirmed. */
  const isSafe = (t) => !late(t, Math.max(t.stored, reached(t)), lateMs * LOOSE);
  /** Lets go of what both have, and of much that the server can still get from the device. */
  function trim(t) {
    const both = Math.min(t.stored, reached(t));
    while (t.pieces.length && (endOf(t.pieces[0]) <= both || (endOf(t.pieces[0]) <= t.stored && t.length - t.pieces[0].from > HELD))) t.pieces.shift();
  }
  let watching = null;
  /** Looks again and again whether something is late, for as long as something is under way. */
  function watch() {
    watching ??= setInterval(() => {
      const waits = [...mine.values()].filter((t) => t.held && !t.over);
      if (!waits.length) watching = clearInterval(watching) ?? null;
      let news = false;
      for (const t of waits) {
        const says = [onDevice(t), onServer(t), isSafe(t)].join();
        news ||= says !== t.says;
        t.says = says;
      }
      if (news) changed();
    }, Math.min(250, lateMs));
    watching?.unref?.();
  }

  /** Makes a piece of what was heard since the last one, and sends it both ways. */
  function gather(t) {
    if (t.waiting) {
      const samples = cutOut(t.pending, 0, t.waiting);
      t.pieces.push({ from: t.length, samples, at: ticks() });
      t.sum = crc32(bytesOf(samples), t.sum);
      t.length += samples.length;
      Object.assign(t, { pending: [], waiting: 0 });
      watch();
    }
    t.stir();
    store(t);
  }

  // ---- Onto the device

  async function store(t) {
    if (t.storing) return;
    t.storing = true;
    while (!t.over) {
      const pieces = t.pieces.filter((p) => p.from >= t.stored), { ended } = t.note;
      if (!pieces.length && t.noted === ended) break;
      if (await shelf.add({ ...t.note }, pieces)) {
        t.noted = ended;
        if (pieces.length) t.stored = endOf(pieces.at(-1));
        trim(t);
      } else if (!t.over) await nap(t, retryMs, "shake");
    }
    t.storing = false;
  }

  // ---- To the server

  /** Samples of a recording, from memory when they are there. */
  async function read(t, from, to) {
    if (t.pieces.length && t.pieces[0].from <= from) return cutOut(t.pieces, from, to);
    try {
      return cutOut([...(await shelf.read(t.note.id, from, to)), ...t.pieces], from, to);
    } catch {
      throw Object.assign(Error("This browser does not give back what it has stored"), { status: 0 });
    }
  }
  async function total(t) {
    if (t.sum !== null) return t.sum;
    let sum = 0;
    for (let at = 0; at < t.length; at += PART) sum = crc32(bytesOf(await read(t, at, Math.min(t.length, at + PART))), sum);
    return t.sum = sum; // only asked once the recording has ended
  }
  async function carry(t) {
    let id = t.note.id, answer = null;
    while (!t.over) {
      try {
        answer ??= await api.start({ id, age: Math.max(0, now() - t.note.at), box: t.note.box, name: t.note.name, compares: true });
        if (t.over) break;
        // Looked at after the answer has come: more can have been said while it was on its way.
        const size = t.length * BYTES, ended = t.note.ended && !t.waiting;
        if (answer.dropped) {
          const { deletion } = answer;
          if (deletion === "manual") break;
          if (!deletion) throw Object.assign(Error("This version of the app cannot say why the recording was deleted. The device keeps its copy"), { status: 409 });
          if (!ended) {
            await nap(t);
            continue;
          }
          if (size < deletion.size) break; // this device has not kept as far as the compared copy
          const sum = await total(t);
          if (size === deletion.size && sum === deletion.sum) break;
          t.remote = id = await recoveryId(id, size, sum);
          Object.assign(t, { received: 0, words: "", upto: 0 });
          answer = null;
          continue;
        }
        if (t.trouble || t.away) {
          Object.assign(t, { trouble: null, away: false });
          changed();
        }
        t.received = answer.received;
        trim(t);
        if (answer.words !== undefined && answer.words !== t.words && answer.upto >= t.upto) {
          Object.assign(t, { words: answer.words, upto: answer.upto });
          changed();
        }
        if (ended && !size && !answer.received) { // it stopped before the first sound
          await api.drop({ id });
          break;
        }
        if (answer.received < size) {
          const at = reached(t), to = Math.min(t.length, at + PART);
          answer = await api.part(id, answer.received, await read(t, at, to));
          if (!ended && t.length - to < PART) await nap(t, paceMs);
        } else if (!ended) await nap(t);
        else if (answer.whole || answer.prefix) {
          t.done = id === t.note.id; // recovered sound is offered separately, not inserted in the old box by itself
          break;
        } else answer = await api.finish({ id, size, sum: await total(t), cut: t.cut });
      } catch (e) {
        answer = null;
        if (t.over) break;
        Object.assign(t, { trouble: e.status === undefined ? null : e.message.replace(/\.$/, ""), away: e.status === undefined });
        changed();
        await nap(t, retryMs);
      }
    }
  }
  /** Looks after a recording until the server has it. One of another page waits until that page is gone. */
  async function tend(t) {
    const { id } = t.note;
    /** The server has it, or nobody wants it. The storage may take its time to forget it, and nothing waits for that. */
    const bring = async () => {
      await carry(t);
      t.over = true;
      t.shake();
      if (!t.done && mine.get(id) === t) mine.delete(id); // otherwise it stays until the server's list has it
      t.settle(t.done);
      changed();
      shelf.remove(id).then(t.leave);
    };
    if (t.live) {
      alone(DROP + id, () => t.left); // tells other pages that somebody looks after it
      return bring();
    }
    await alone(DROP + id, async () => {
      while (!t.held && !t.over) {
        const note = (await shelf.notes()).find((n) => n.id === id);
        if (!note) return void (mine.get(id) === t && mine.delete(id)); // the other page has brought it home
        try {
          const length = await shelf.length(id);
          Object.assign(t, { length, stored: length, noted: true, cut: !note.ended, note: { ...note, ended: true }, held: true });
        } catch {
          await nap(t, retryMs);
        }
      }
      changed();
      await bring();
      await t.left;
    });
    changed();
  }

  // ---- What the server has to hear about them

  let telling = false;
  async function tell() {
    if (telling || !able) return;
    telling = true;
    try {
      for (const key of keep.keys(DROP)) {
        const id = key.slice(DROP.length);
        try {
          await api.drop({ id });
        } catch (e) {
          if (e.status) continue; // later
          return;
        }
        there.delete(id);
        keep.remove(key);
        changed();
      }
    } finally {
      telling = false;
    }
  }
  function view(id) {
    const t = mine.get(id), s = there.get(id), known = t?.held ? t.note : s ?? t.note;
    const ours = Boolean(t?.held) && !t.done, live = ours && !t.note.ended;
    return {
      id, at: known.at, box: known.box, name: known.name, live, here: ours, elsewhere: !ours && !t?.done && (s ? s.arriving : true),
      seconds: Math.max(t?.length ?? 0, (s?.size ?? 0) / BYTES) / RATE,
      device: !ours || onDevice(t), server: !ours || (onServer(t) && !t.away && !t.trouble), safe: !ours || isSafe(t), away: ours && t.away,
      share: ours && t.length ? Math.min(1, reached(t) / t.length) : 1, whole: Boolean(t?.done || s?.whole),
      words: t?.upto ? t.words : undefined, text: s?.text ?? "", done: Boolean(s?.done), writing: Boolean(s?.writing), progress: s?.share ?? 0, trouble: (ours && t.trouble) || s?.trouble || null,
      cut: Boolean(t?.cut || s?.cut), partly: s?.partly ?? null, sent: s?.sent ?? null,
    };
  }
  /** Asks for the text until it is there or cannot be had. Null when the recording is gone. */
  async function write(id, again) {
    const wait = { id, gone: dropped(id) };
    writing.add(wait);
    try {
      while (!wait.gone) {
        try {
          const answer = await api.write({ id, again });
          if (wait.gone) break;
          there.set(id, answer);
          changed();
          if (answer.done || answer.trouble) return answer;
          again = false;
        } catch (e) {
          if (wait.gone) break;
          if (able && (e.status === 404 || e.status === 400)) {
            for (const other of writing) if (other.id === id) other.gone = true;
            if (there.delete(id)) changed();
            break; // it was deleted meanwhile
          }
          await new Promise((go) => setTimeout(go, retryMs));
        }
      }
      return null;
    } finally {
      writing.delete(wait);
    }
  }
  function open({ box, name }) {
    const t = track({ id: newId(), at: now(), box, name, ended: false }, true);
    tend(t);
    return t;
  }
  function close(t) {
    t.note.ended = true;
    gather(t);
    t.shake();
  }

  let looking = false;
  return {
    /**
     * Begins a recording for a box: { ids, add(samples), flush(), end() }. It is on its way from the first piece. One that
     * gets too long ends, and the next sample begins another one: `ids` lists them.
     */
    begin(of) {
      let t = open(of);
      const ids = [t.note.id];
      changed();
      return {
        ids,
        add(samples) {
          if ((t.length + t.waiting + samples.length) * BYTES > longest && t.length + t.waiting) {
            close(t);
            t = open(of);
            ids.push(t.note.id);
          }
          t.pending.push({ from: t.waiting, samples });
          t.waiting += samples.length;
          if (t.waiting >= PIECE) gather(t);
        },
        /** Sends what was heard on its way now, because the page may not go on. */
        flush: () => gather(t),
        end() {
          close(t);
          changed();
        },
      };
    },
    /** Goes on with everything that waits. Called whenever the server has answered, with its list. */
    async hear(list) {
      able = Boolean(list);
      const old = there;
      there = new Map((list ?? []).map((r) => [r.id, r]));
      if (able) {
        for (const wait of writing) if (!there.has(wait.id) && listed.some((r) => r.id === wait.id)) wait.gone = true;
        listed = list;
      }
      for (const [id, t] of mine) {
        if (t.done && (there.get(id)?.whole || (able && old.has(id)) || t.looked++)) mine.delete(id);
        else if (t.trouble || t.away) t.stir();
      }
      tell();
      if (looking) return; // a storage that hangs is asked once
      looking = true;
      const notes = await shelf.notes();
      looking = false;
      for (const note of notes) {
        if (mine.has(note.id)) continue;
        if (dropped(note.id)) shelf.remove(note.id);
        else tend(track(note, false));
      }
    },
    /** All of them, oldest first. */
    all: () => [...new Set([...there.keys(), ...mine.keys()])].filter((id) => !dropped(id)).map(view).sort((a, b) => a.at - b.at),
    has: (id) => !dropped(id) && (mine.has(id) || there.has(id)),
    /** The text of one that was just made, once the server has all of it: what the server says about it, or null when it was deleted. */
    async words(id) {
      const t = mine.get(id);
      return !t || (await t.whole) ? write(id, false) : null;
    },
    write,
    /** Deletes it here and on the server, for good. */
    async drop(id) {
      const t = mine.get(id);
      keep.set(DROP + id, true);
      for (const wait of writing) if (wait.id === id) wait.gone = true;
      if (t) {
        if (t.remote) keep.set(DROP + t.remote, true);
        t.over = true;
        t.stir();
        t.shake();
        t.settle(false);
        mine.delete(id);
      }
      changed();
      shelf.remove(id);
      await tell();
    },
    /** The samples, to listen to: an array of parts. */
    async sound(id) {
      const t = mine.get(id);
      if (!t?.held || t.done) return api.sound(id);
      const parts = [];
      for (let at = 0; at < t.length; at += PART) parts.push(await read(t, at, Math.min(t.length, at + PART)));
      return parts;
    },
    /** Whether closing the page would lose some. */
    fragile: () => [...mine.values()].some((t) => t.held && !t.done && Math.max(t.stored, reached(t)) < t.length),
  };
}
