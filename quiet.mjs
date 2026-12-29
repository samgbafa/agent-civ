import { RATE } from "./public/wav.js";

const FRAME = RATE / 10;

/** Where to cut samples that go on: in the middle of the quietest fifth of a second after `from`. Returns a number of samples. */
export function quietest(samples, from) {
  const loud = (at) => {
    let sum = 0;
    for (let i = at; i < at + FRAME; i++) sum += Math.abs(samples[i]);
    return sum;
  };
  let best = samples.length, least = Infinity;
  for (let at = from, before = loud(at); at + 2 * FRAME <= samples.length; at += FRAME) {
    const after = loud(at + FRAME);
    if (before + after < least) [least, best] = [before + after, at + FRAME];
    before = after;
  }
  return best;
}
