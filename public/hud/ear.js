// Turns what a microphone brings into the samples that are kept. It runs on the browser's audio thread, where a busy page
// cannot disturb it, and on the page itself in a browser that will not load it there.
const RATE = 16000, BLOCK = 1600; // a tenth of a second goes to the page at a time
const WIDTH = 16; // how many zero crossings of the filter count on each side
const MOST = 8192; // samples taken in at once

/** Changes the rate of samples and gives them on in blocks of 16 bits. What the new rate cannot hold is filtered out first. */
export class Ear {
  /** @param emit gets each Int16Array. It belongs to whoever gets it */
  constructor(rate, emit) {
    const divide = (a, b) => (b ? divide(b, a % b) : a), common = divide(Math.round(rate), RATE);
    this.step = Math.round(rate) / common; // so many samples come in while `phases` go out
    this.phases = RATE / common;
    const cut = Math.min(1, RATE / rate) * 0.94;
    this.half = Math.ceil(WIDTH / cut);
    this.kernel = Array.from({ length: this.phases }, (_, phase) => {
      const taps = Float32Array.from({ length: 2 * this.half }, (_, k) => {
        const x = k - this.half + 1 - phase / this.phases, t = Math.PI * x * cut, edge = x / (this.half + 1);
        return (t ? Math.sin(t) / t : 1) * (0.42 + 0.5 * Math.cos(Math.PI * edge) + 0.08 * Math.cos(2 * Math.PI * edge));
      });
      const sum = taps.reduce((a, b) => a + b, 0);
      return taps.map((x) => x / sum);
    });
    this.held = new Float32Array(2 * this.half + MOST);
    this.count = this.half - 1; // silence before the first sample
    this.phase = 0;
    this.block = new Int16Array(BLOCK);
    this.filled = 0;
    this.emit = emit;
  }
  hear(samples) {
    for (let at = 0; at < samples.length; at += MOST) this.take(samples.subarray(at, at + MOST));
  }
  take(samples) {
    const { held, half, kernel } = this, reach = 2 * half;
    held.set(samples, this.count);
    this.count += samples.length;
    let at = 0; // the first held sample that the next one is made from
    while (at + reach <= this.count) {
      const taps = kernel[this.phase];
      let sum = 0;
      for (let k = 0; k < reach; k++) sum += held[at + k] * taps[k];
      this.block[this.filled++] = Math.max(-1, Math.min(1, sum)) * 32767;
      if (this.filled === BLOCK) this.give();
      this.phase += this.step;
      at += Math.floor(this.phase / this.phases);
      this.phase %= this.phases;
    }
    held.copyWithin(0, at, this.count);
    this.count -= at;
  }
  give() {
    const { block, filled } = this;
    this.block = new Int16Array(BLOCK);
    this.filled = 0;
    if (filled) this.emit(filled === BLOCK ? block : block.slice(0, filled));
  }
  /** Gives on what is left when no more will come. */
  end() {
    this.take(new Float32Array(this.half));
    this.give();
  }
}

if (globalThis.registerProcessor) registerProcessor("ear", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ear = new Ear(sampleRate, (block) => this.port.postMessage(block, [block.buffer]));
    this.port.onmessage = () => { // the page wants to stop
      this.ear?.end();
      this.ear = null;
      this.port.postMessage(null);
    };
  }
  process([input]) {
    if (!this.ear) return false;
    if (input.length === 1) this.ear.hear(input[0]);
    else if (input.length) this.ear.hear(input[0].map((x, i) => input.reduce((sum, channel) => sum + channel[i], 0) / input.length));
    return true;
  }
});
