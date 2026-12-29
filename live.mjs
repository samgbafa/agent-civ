// Words while the player speaks. What was said since the last pause is read again and again, and once more when the next
// pause comes. The sound comes from the recording on the disk, so a slow engine only makes the words late. The final text is
// made from longer slices, see recordings.mjs, and takes the place of these words from the beginning on.
import { BYTES, RATE } from "./public/wav.js";
import { quietest } from "./quiet.mjs";

const FRAME = RATE / 10; // samples
const STEP = 0.4 * RATE; // samples that have to be new before it is worth another look
const PAUSE = 6; // frames without speech that end a stretch
const LEAST = 1.5 * RATE, MOST = 20 * RATE; // samples in a stretch
const SILENT = 0.12; // of how loud the speaker is. A frame below that is silence, however loud the room is
const FADES = 0.995; // how fast that is forgotten, for each frame

/**
 * Where the first stretch of these samples ends: { cut, level }. cut: samples, or 0 while it goes on. level: how loud the
 * speaker is there, for the next one.
 */
export function stretch(samples, level = 0) {
  let still = 0;
  for (let at = 0; at + FRAME <= Math.min(samples.length, MOST); at += FRAME) {
    let sum = 0;
    for (let i = at; i < at + FRAME; i++) sum += samples[i] * samples[i];
    const loud = Math.sqrt(sum / FRAME);
    level = Math.max(loud, level * FADES);
    still = loud < SILENT * level ? still + 1 : 0;
    if (still >= PAUSE && at + FRAME >= LEAST) return { cut: at + FRAME, level };
  }
  return { cut: samples.length < MOST ? 0 : quietest(samples.subarray(0, MOST), MOST - 6 * RATE), level };
}

/**
 * @param {{read:(id:string, from:number, to:number)=>Promise<Buffer>, look:(pcm:Buffer, name:string, signal:AbortSignal)=>Promise<string>}} options
 * read gives bytes of a recording. look turns them into text, until the signal says that something else is more urgent.
 */
export function createLive({ read, look }) {
  // from: where the stretch under way begins. seen: how far it was looked at. ends: { from, to, text } of those before it, each
  // where the one before ends. last: its text. busy: what stops the look under way, or null
  const all = new Map(); // id -> { from, seen, size, ends, last, level, busy }, places in bytes

  async function follow(id, s) {
    const { signal } = s.busy = new AbortController();
    try {
      while (!signal.aborted && s.size - s.seen >= STEP * BYTES) {
        const { from } = s, pcm = await read(id, from, Math.min(s.size, from + MOST * BYTES));
        if (signal.aborted) break;
        const { cut, level } = stretch(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / BYTES), s.level);
        const text = await look(cut ? pcm.subarray(0, cut * BYTES) : pcm, id + "-live", signal);
        if (signal.aborted) break;
        if (s.from !== from) continue; // the final text has come past it meanwhile
        s.seen = from + (cut * BYTES || pcm.length);
        if (cut) {
          s.ends.push({ from, to: s.seen, text });
          Object.assign(s, { from: s.seen, level, last: "" });
        } else s.last = text;
      }
    } catch {
      // The engine has said why. The next samples try again, and what was understood stays.
    } finally {
      s.busy = null;
    }
  }
  const stop = (s) => s?.busy?.abort();
  return {
    /** A recording has `size` bytes now, and the final text of the first `upto`. */
    heard(id, size, upto) {
      if (!all.has(id)) all.set(id, { from: upto, seen: upto, size, ends: [], last: "", level: 0, busy: null });
      const s = all.get(id);
      s.size = size;
      if (!s.busy) follow(id, s);
    },
    /** What was understood behind the final text. The end of it can still change. */
    words(id) {
      const s = all.get(id);
      return s ? [...s.ends.map((e) => e.text), s.last].filter(Boolean).join(" ") : "";
    },
    /** How far those words reach. */
    seen: (id) => all.get(id)?.seen,
    /** Where the last stretch between two places ended, or undefined. */
    endBetween: (id, from, to) => all.get(id)?.ends.findLast((e) => e.to >= from && e.to <= to)?.to,
    /** There is a final text for everything up to here. A stretch that lies across this place is looked at again from there on. */
    settled(id, upto) {
      const s = all.get(id);
      if (!s) return;
      s.ends = s.ends.filter((e) => e.to > upto);
      if (s.ends[0]?.from < upto || s.from < upto) Object.assign(s, { from: upto, seen: upto, last: "", ends: [] });
    },
    /** Stops all looks. The next samples of each recording begin another one. */
    pause: () => all.forEach(stop),
    /** Nobody speaks there any more. */
    end(id) {
      stop(all.get(id));
      all.delete(id);
    },
  };
}
