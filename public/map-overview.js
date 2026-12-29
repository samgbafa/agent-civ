// Frame what the player knows, not the empty part of the world cylinder.
import { HEIGHT, WIDTH, center, parse } from "./world.js";

const frames = new WeakMap();
const wrap = (x) => ((x % WIDTH) + WIDTH) % WIDTH;

export function knownFrame(explored, start) {
  if (!explored?.length) return { ...center(start.q, start.r), w: 0, h: 0 };
  if (frames.has(explored)) return frames.get(explored);
  let north = Infinity, south = -Infinity;
  const columns = new Set();
  for (const k of explored) {
    const { x, y } = center(...parse(k));
    columns.add(wrap(x));
    north = Math.min(north, y);
    south = Math.max(south, y);
  }
  const xs = [...columns].sort((a, b) => a - b);
  // Cut at the largest uncharted gap, so land on either side of the wrap stays together.
  let gap = xs[0] + WIDTH - xs.at(-1), west = xs[0];
  for (let i = 1; i < xs.length; i++) {
    const d = xs[i] - xs[i - 1];
    if (d > gap) { gap = d; west = xs[i]; }
  }
  const w = WIDTH - gap, frame = { x: wrap(west + w / 2), y: (north + south) / 2, w, h: south - north };
  frames.set(explored, frame);
  return frame;
}

export function overviewSpan(frame, width, height) {
  if (!frame) return Infinity;
  return Math.max(26, Math.min(WIDTH, (frame.w + 4) / 0.77), Math.min(HEIGHT + 4, frame.h + 4) * width / (height * 0.68));
}
