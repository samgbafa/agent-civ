// reads: ear.js
// The microphone: samples from the moment it opens until somebody stops it or the device takes it away.
import { Ear } from "./ear.js";

const LOAD_MS = 3000; // with a line slower than this, the page does the work of the audio thread
const SILENT_MS = 3000; // a microphone that is open brings something all the time, also when nobody speaks
const START_MS = 1000, END_MS = 700;

const inTime = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error("too slow")), ms);
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

let ready = null;
/**
 * Makes everything ready that listening needs, except the microphone itself. Called when a box with one appears, so that
 * nothing has to be loaded any more when the player taps it.
 */
export function prepare() {
  if (ready || !navigator.mediaDevices?.getUserMedia) return;
  const audio = new AudioContext(), ear = import.meta.resolve?.("./ear.js") ?? "/hud/ear.js";
  const mine = { audio, loaded: audio.audioWorklet.addModule(ear) };
  ready = mine;
  mine.loaded.catch(() => { // the line may be down. The next box tries again
    if (ready === mine) ready = null;
  });
}

function onItsThread(audio, heard) {
  const node = new AudioWorkletNode(audio, "ear", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  let over;
  const ended = new Promise((done) => { over = done; });
  node.port.onmessage = ({ data }) => (data ? heard(data) : over());
  return { node, end: () => (node.port.postMessage("end"), inTime(ended, END_MS).catch(() => {})) };
}
/** Older, and only as steady as the page. It needs nothing from the server, so it also works while the line is down. */
function onThePage(audio, heard) {
  const node = audio.createScriptProcessor(8192, 1, 1), ear = new Ear(audio.sampleRate, heard);
  let last = () => {};
  node.onaudioprocess = (e) => {
    ear.hear(e.inputBuffer.getChannelData(0));
    last();
  };
  return {
    node,
    /** What was heard last comes with the next buffer. */
    async end() {
      await inTime(new Promise((done) => { last = done; }), END_MS).catch(() => {});
      node.onaudioprocess = null;
      ear.end();
    },
  };
}

/**
 * Opens the microphone. Throws what the browser throws when it will not.
 * @param {{wanted:()=>boolean, opened:(stop:()=>Promise<void>)=>void, heard:(samples:Int16Array)=>void, lost:()=>void}} to
 * wanted: whether the player still waits for it. When not, nothing is heard, and this resolves to false.
 * opened: from now on the microphone is on, until `stop` has resolved. lost: the device has taken it away, for a call,
 * another app or a locked screen. What was heard before is complete.
 */
export async function listen({ wanted, opened, heard, lost }) {
  prepare();
  let { audio, loaded } = ready;
  let stream, ear, lock = null, watch, last = 0, quiet = false, over = false;
  ready = null;
  const running = audio.resume(); // in the same breath as the tap, or an iPhone would not allow it
  const threaded = await inTime(loaded, LOAD_MS).then(() => true, () => false);
  await inTime(running, START_MS).catch(() => {});
  if (!wanted()) return stop().then(() => false);
  const hear = (block) => {
    [last, quiet] = [performance.now(), false];
    heard(block);
  };
  async function stop() {
    if (over) return;
    over = true;
    clearInterval(watch);
    document.removeEventListener("visibilitychange", awake);
    await ear?.end();
    stream?.getTracks().forEach((t) => t.stop());
    audio.close().catch(() => {});
    lock?.release().catch(() => {});
    prepare();
  }
  async function gone() {
    if (over) return;
    await stop();
    lost();
  }
  /** A screen that goes dark would end the recording. The lock goes when the page is hidden, so it is asked for again. */
  async function awake() {
    if (document.hidden || over) return;
    if (audio.state !== "running") audio.resume().catch(() => {});
    lock = await navigator.wakeLock?.request("screen").catch(() => null);
    if (over) lock?.release().catch(() => {});
  }
  function check() {
    if (audio.state !== "running") audio.resume().catch(() => {}); // iPhones interrupt it for a moment and do not always go on
    if (performance.now() - last < SILENT_MS) return;
    if (quiet) return void gone();
    [last, quiet] = [performance.now(), true]; // after a call or a page that was held up, it gets the same time again to go on
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!wanted()) return stop().then(() => false);
    // From here to the first sample nothing may wait: what is said now has to be heard.
    let make = threaded ? onItsThread : onThePage;
    const now = new AudioContext(); // opening a microphone can change the rate of an iPhone, and the one made before keeps the old
    if (now.sampleRate !== audio.sampleRate) {
      audio.close().catch(() => {});
      [audio, make] = [now, onThePage];
      audio.resume().catch(() => {});
    } else now.close().catch(() => {});
    ear = make(audio, hear);
    audio.createMediaStreamSource(stream).connect(ear.node);
    ear.node.connect(audio.destination); // it stays silent. Some browsers only run what leads somewhere
    last = performance.now();
    watch = setInterval(check, 250);
    stream.getAudioTracks()[0].addEventListener("ended", gone);
    document.addEventListener("visibilitychange", awake);
    opened(stop);
    awake();
    return true;
  } catch (e) {
    await stop();
    throw e;
  }
}
