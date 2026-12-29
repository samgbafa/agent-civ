// Speech to text on this machine: tstt runs Cohere Transcribe 2 Nano on the CPU. No audio leaves the server.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { availableParallelism, constants, homedir, loadavg, setPriority } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { BYTES, RATE, wavHeader } from "./public/wav.js";
import { tsttDir, tsttModel } from "./installation.mjs";
import { withoutFillers } from "./public/fillers.js";
import { Refusal } from "./refusal.mjs";

const THREADS = 8; // bound per-process CPU parallelism
const GLANCE_THREADS = 4; // while somebody speaks, for seconds at a time
const LEAST = 2;
/** The threads wait for each other all the time. Size the worker pool to the available cores. */
export const threads = (most, cores = availableParallelism(), busy = loadavg()[0]) => Math.max(LEAST, Math.min(most, Math.floor(cores - busy)));
export const MAX_AUDIO = RATE * BYTES * 310; // in one piece. Recordings are longer and come here in slices, see recordings.mjs

/** The WAV file tstt reads, from bare little-endian samples. */
function wav(pcm) {
  const size = pcm.length & ~1, file = Buffer.alloc(44 + size);
  file.set(wavHeader(size));
  pcm.copy(file, 44, 0, size);
  // The model invents a sentence for perfect silence, as from a muted microphone, but not for the faintest noise.
  const samples = new Int16Array(file.buffer, file.byteOffset + 44, size / 2);
  for (let i = 0; i < samples.length; i++) if (!samples[i]) samples[i] = Math.floor(Math.random() * 3) - 1;
  return file;
}

/**
 * @param {{work:string, dir?:string, binary?:string, model?:string, brief?:boolean, log?:Function}} options work: the folder of the recordings. What a server
 * leaves there when it dies, the next one clears. brief: for the few seconds that are just being said.
 */
export function createVoice({ work, dir = join(homedir(), tsttDir), binary = process.env.CIV_TSTT || join(dir, "bin/tstt"), model = process.env.CIV_TSTT_MODEL || join(dir, tsttModel), brief = false, log = console.error }) {
  async function run(pcm, name, signal) {
    const file = join(work, name + ".wav");
    try {
      signal?.throwIfAborted();
      await writeFile(file, wav(pcm), { mode: 0o600 });
      const reading = promisify(execFile)(
        binary,
        ["-m", model, "-t", String(threads(brief ? GLANCE_THREADS : THREADS)), ...(brief ? [] : ["--chunk"]), file],
        { timeout: brief ? 15_000 : 90_000, maxBuffer: 4_000_000, killSignal: "SIGKILL", signal },
      );
      if (brief) try {
        setPriority(reading.child.pid, constants.priority.PRIORITY_BELOW_NORMAL); // everything else on this machine comes first
      } catch {
        // It never started, which the next line says, or it is done already.
      }
      return withoutFillers((await reading).stdout.trim());
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error.code === "ENOENT" && error.path !== file) throw new Refusal(503, "Speech to text is not installed on the server");
      log("voice", error.message);
      throw new Refusal(502, "The recording could not be turned into text");
    } finally {
      await rm(file, { force: true });
    }
  }
  let last = Promise.resolve();
  /** Text for samples: 16 kHz mono, 16 bits. Empty when there are no words to write. One at a time. */
  return async function transcribe(pcm, name = "loose-" + randomBytes(10).toString("hex"), signal) {
    if (pcm.length < 2) throw new Refusal(400, "The recording is empty");
    const mine = last.then(() => run(pcm, name, signal));
    last = mine.catch(() => {});
    return mine;
  };
}
