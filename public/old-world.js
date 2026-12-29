// The world as it was at 64 x 38 tiles, before the map grew around it. A chart and not a formula, because this must never
// change: the player's towns stand on it, and versions from before still compute exactly this.
//
// It was a ring. The new world cuts it open in the empty sea at column 47, puts new land between the two ends and more to
// the north. East of the seam every tile keeps its name. West of it the names go on below zero: the tile that was 51,25 is
// -13,25 now. No tile of the new world has a name that only the old one used, so placed() can tell them apart anywhere.
import { DIRS, SEED, center, fbm, searchPath } from "./world.js";

const COLS = 64, ROWS = 38, CUT = 47;
const column = (q, r) => q + Math.floor(r / 2);

/** Where a tile named by any version of the map is now. */
export const placed = (q, r) =>
  r >= 0 && r < ROWS && column(q, r) >= CUT && column(q, r) < COLS ? { q: q - COLS, r } : { q, r };
/** What the old world calls a tile, or null when it had no such place. */
export const oldName = (q, r) => {
  const c = column(q, r);
  return r < 0 || r >= ROWS || c < CUT - COLS || c >= CUT ? null : { q: c < 0 ? q + COLS : q, r };
};

const LEGEND = [
  "ocean", "ocean dry", "grass", "coast", "ice dry", "coast dry", "plains dry", "ice", "desert dry", "grass forest",
  "plains forest dry", "grass hills", "grass hills forest", "plains mountain dry", "grass mountain", "tundra forest",
  "plains forest river dry", "plains hills dry", "plains river dry", "tundra", "desert river dry", "desert mountain dry",
  "plains hills forest dry", "tundra dry", "tundra hills forest", "tundra hills dry", "tundra mountain dry", "desert hills dry",
  "snow hills", "plains hills forest river dry", "plains hills river dry", "grass forest river", "tundra mountain",
  "desert oasis dry", "grass jungle", "grass marsh", "grass hills forest river", "snow hills river dry", "snow mountain",
  "snow hills dry", "tundra forest dry", "snow", "tundra hills", "snow river dry", "tundra hills forest dry", "snow dry",
  "desert hills river dry", "lake", "desert oasis river dry", "tundra hills forest river dry", "tundra forest river dry",
  "tundra forest river", "snow hills river", "tundra hills forest river", "tundra hills river", "grass hills jungle",
  "grass hills river", "grass river", "tundra river dry", "snow mountain dry",
];
// One letter for each tile, by the legend. After it, as bits, which tiles every new world begins with: what had been explored
// when the map grew, and the rest of the two lands it belongs to.
const CHART = [
  "EEEHHHHHHEEEEEEEHHHHHHEEEEEEEEEEEEEEEEEHHHHHHHHHEHHEHHEEEEEEEEEE 0000000000000000",
  "EEHHAAHHHBEEEEBHHHHHHHBBEEEEBEEEBEEEEEDcccDHHHAHEAAHHEEEEEBEBEEB 0000000000000000",
  "BFEDAAHAABEBBBBAAAAHAAHFFFFBBBBBBBBBBFpmm0DAAAHAAAHAAAHEBBBBFFFF 0000000000000000",
  "FYPDDAAAAABBBBBAAAAAADPTZZFBBBBBBBBBFcmT1PDAAAAAAAAAAAABBBBFtsnF 0000000000000000",
  "DDgqTDAAAABBABAAAAAAAADCTZZFFABBBBBBFqgP2gPDAAAAAAAADDDDABBFaPPY 0000000000000000",
  "PPTJPDAABAAAAAAAAAAAADJJCTYYDABAAABFZqPLLMMDAAAAAAADZZYDAAADPPPY 0000000000000000",
  "PJJJCDAABBAAAAAAAAAAADLCCCJPMDAAAAABDLCjJCJJDAAAAAAFWRoYDAAADMJP 0000000000000000",
  "JJKJJDAABAAAAAAAAAAAADCCCCCJCDAAADFADDCCJCJCDAAAAAFKKKPYDADDJCJJ 0000000000000000",
  "JJJGCJDABBAAAAAAAAAAAADCCCCJJJDAADLDADDCCCCCJDAAAADKKKKJDADLCCJJ fe0000000000003f",
  "CJJJKKFFBBBBAAAAAAAAADCGCCCJJDFDDWDDDCCCCCCCJDAAAAFKKKMODDDCCCJJ ff0000000000003f",
  "CJJCGGKGFFFBBBAAAAAAABFGGCCCJDDMDMFjDCCCCCCCCDAAAADJKFFCJJDCCjCC ffe000000000007f",
  "GGGGGGKGGGFBBDDAAAAAAFIIICCCDDMDDDCLCCCCCCCCDAAAAADFFBDDDDCCCCCG ffe600000000007f",
  "IIIIIIIIKCCDDDCDDABBAFVIIIGCDADDJKKGCCCCCCCCCDAAAABABBAAAADCCGGI ffff80000000003f",
  "IIbIIhIICCCCCCGGFBBBFUuUbIIDAADLvKGGCCCjCjCCDAAAAABBBBAAAADCGIII ffff80000000003f",
  "hIIIIIIIGCCCCCCGCFBBDGbVbVIFAAADJRRKJCCCLLDDDAAAAAABBBBAAADLJGII ffffc0000000003f",
  "IIGGIIIIGGLGGGKDFBADCIbUVVGDAADCKFFJJCLCLDAAAAAAAAABBBBAADOOMKGb ffff80000000007f",
  "bIGGIIIIIIRIGGDDABBFiGIVuQDDAAAFFFBFJJCCCDAAAAABAAAABBBAAFKii3II ffff00000000007f",
  "VSGIIIIIIwSUSDAABBFKCCbIKiDBBBBBBBBFiCLRFBAAABBBAAAAAAAABFKKidUI fffc00000000007f",
  "UUGGIIIIIUGKKGDABBFhGLjIhiCFBBBBBBBFIGRFFBBBBBBBBBAAAAAABBFSSeNU fffe00000000003f",
  "hIGGIIKSUKKGGKFBBBFFDDGhCCCFBBBBBBBFFFFBBBBBBBBBBBAAAAAABDCGGeVI fffe00000000007f",
  "IIGGIGKUNKIIIIKFBBBBBADGCCLFBBBBBBBBBBBBBBBBBBBBBBBBAAAAAADCCNVI ffff00600000003f",
  "IhGIIGKKNKKIIIIFBBBBBDCLCDDBBBBBBBBBBBBBBBBBBBBBBBBAAAAAAADONGIb ffffffffffffffff",
  "KKIGGGdNONQQQQwFBBBBBADDDDABBBBBBBBBBBBBBBBBBBBBBBAAAAAAAABFGNGI ffffffffffffffff",
  "kfSGGSGCMfOfKGIFBBBBBAAAAAABBBBBBBBBBAABBBBBBBBBBBAAAAAAABBFVSef ffffffffffffffff",
  "OOO4LReRCJMkJKGUFFBBBAAAAAAAABBDDAAAAAAAAAAAAABABBBBBBAAABBBFdJO ffffffffffffffff",
  "JMLLNReRJJQJfSUUGFFBAAAAAAAAAFDJDAAAAAAAAAAAAAAABBBBBBBBBBBFVkkk ffffffffffffffff",
  "MMMLeeSSGGKNNKNSGGGFFFDADFDFFDCJCDAAAAAAAAAAAAAAABBBBBBBBBBBFKOJ ffffffffffffffff",
  "JLLGNWQQGKKQMKfGGGFGGGDFRRGGMCJCDAAAAAAAAAAABAAABBBBBBBAAAAFKOMJ ffffffffffffffff",
  "CJLMKKKKQGKKQddWRGGFGGGCKRWGOOJJMDAAAAAAAAAAAAAAABBBBBBBBBAFWOJM ffffffffffffffff",
  "CJJJWKKKQKKQNKNdSGFFFGCCGWNJOMDDDAAAAAAAAAAAAAAAABBBBBBBABFekfJJ ffffffffffffffff",
  "TJCJKKOvJfKQWKCdN5DBBFGCLLCDOMDAAABBAAAABBAAAAAAAABAAAAAABBFOLLJ ffffffffffffffff",
  "TToKKQMJCSQNaaaNNDBBBFFXGDDDYDAABBBBBABBBBAAAAAAAAAAAAAAABFRCCTT ffffffffffffffff",
  "TqXoWJdxKCFFaXXgZFBBBBBFZFAADDAAABBBBBBBBBBAAAAAAAAAAAAAAABDKKTT ffffc1ffffffffff",
  "c6yszagyXXFFFagFFBBBBBFXXDAAAAAAABBBBBBBBBBAAAAAAAAAAAAAAAAFoXXp ffff83ffffffffff",
  "rlsaazrgxoFBBFFFBBBBBBBFFFAAAAAAABBBBBBBBBBBAAAAAAAAAAAAAAAAFFtr ffe701ffffffffff",
  "mnnll7lnFFEBBBBBBBEBBBBBBBAAAAAHABBBBEBEBBBAAAAAABAAHAAAAABABElp ffc0000000000007",
  "mccnErlFEEEEEBEBEHHHBEBEEBEHHHHHHHEBEEEBEBEHHHAHHEEHHAHAHEEBBEFc ff00000000000003",
  "HpHEHEEEEEEEEEEEHHHHEEEEEEEHHHHHHEEEEHEEEEEHHHHHEEEHHHHEEEEEHHHH f000000000000003",
];
/** Each river from its spring to the sea or into another one: where it begins, then the way it takes, as places in DIRS. */
const RIVERS = [
  "-14,35 0100", "0,25 0055", "38,4 550", "-10,23 333323", "-1,28 05555", "-2,25 555000", "-9,26 001011111", "47,29 332",
  "52,19 4333", "16,15 100", "-2,27 12221", "17,13 333", "-3,20 50550000", "51,25 334", "-9,32 111", "54,18 432", "-12,33 1011",
  "-14,33 323322", "-10,31 10", "-2,23 500", "-5,22 21111", "-9,24 43", "-7,17 233", "0,30 5011",
];

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const ground = LEGEND.map((words) => {
  const [terrain, ...rest] = words.split(" "), any = (...of) => of.find((word) => rest.includes(word));
  return {
    terrain, relief: any("hills", "mountain") ?? "flat", feature: any("forest", "jungle", "marsh", "oasis") ?? null,
    river: rest.includes("river"), dry: rest.includes("dry"),
  };
});

/** The ground of the old world at a tile of the new one: what a tile says about itself, and whether every world has it. Or null. */
export function oldGround(q, r) {
  const name = oldName(q, r);
  if (!name) return null;
  const c = column(name.q, r), digit = parseInt(CHART[r][COLS + 1 + (c >> 2)], 16);
  return { ...ground[LETTERS.indexOf(CHART[r][c])], kept: Boolean(digit & (8 >> (c & 3))) };
}

/** The two continuous fields of the 64-column terrain, in its original coordinates and scale. */
export function oldClimate(q, r, tile) {
  const { x, y } = center(oldName(q, r).q, r), width = Math.sqrt(3) * COLS;
  const noise = (x, y, cells, seed, octaves = 4) => fbm((x / width) * cells, (y / width) * cells, seed, octaves, cells);
  const moisture = noise(x, y, 11, SEED + 53);
  if (tile.relief === "flat" && ["ocean", "coast", "lake", "ice"].includes(tile.terrain)) return { moisture, elevation: 0 };
  const wx = x + 8 * (noise(x, y, 12, SEED + 7) - 0.5), wy = y + 8 * (noise(x, y, 12, SEED + 17) - 0.5);
  const lat = Math.abs((2 * r) / (ROWS - 1) - 1);
  const land = 0.62 * noise(wx, wy, 5, SEED, 2) + 0.38 * noise(wx, wy, 11, SEED + 23, 3) - 0.2 * lat ** 5;
  const bump = tile.relief === "mountain" ? 0.5 : tile.relief === "hills" ? 0.2 : 0;
  return { moisture, elevation: Math.min(1, Math.max(0, (land - 0.5) * 2.2 + bump)) };
}

const oldSlot = (q, r) => r < 0 || r >= ROWS ? -1 : r * COLS + (((column(q, r) % COLS) + COLS) % COLS);
let oldGrid;
/** The original shortest route, expressed in new names. It may cross the cut in the old ocean. */
export function oldPath(from, to) {
  const a = oldName(from.q, from.r), b = oldName(to.q, to.r);
  if (!a || !b) return null;
  oldGrid ??= CHART.flatMap((row, r) => Array.from({ length: COLS }, (_, c) => ({
    ...ground[LETTERS.indexOf(row[c])], q: c - Math.floor(r / 2), r,
  })));
  const apart = (a, b) => {
    const x = a.q - b.q, y = a.r - b.r;
    return Math.min(...[-COLS, 0, COLS].map((d) => (Math.abs(x + d) + Math.abs(y) + Math.abs(x + y + d)) / 2));
  };
  return searchPath(oldGrid, a, b, oldSlot, apart)?.map((h) => placed(h.q, h.r)) ?? null;
}
/** Its rivers, as they run now. */
export const oldRivers = () => RIVERS.map((line) => {
  const [name, way] = line.split(" "), [q, r] = name.split(",").map(Number);
  let at = placed(q, r);
  return [at, ...[...way].map((i) => (at = { q: at.q + DIRS[i][0], r: at.r + DIRS[i][1] }))];
});
