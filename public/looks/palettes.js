// The looks and what the player can change about them. No page here, only values, so that a test can go through every mix.

/**
 * A palette. bg: the page. surface: what lies on it. raised: what floats. sunk: what is let into it. me, them: the bubbles.
 * fog to way: the map. towns: Keystone, Lantern, Harbor Gate, Fernhollow, the capital, always in this order.
 */
const palette = (bg, surface, raised, sunk, line, ink, soft, accent, alert, more) => ({ bg, surface, raised, sunk, line, ink, soft, accent, alert, ...more });
const land = (fog, sea, shore, land, dry, cold, wood, rock, grid, way, glow, towns) => ({ fog, sea, shore, land, dry, cold, wood, rock, grid, way, glow, towns });

/** round: 2 for what is new now, 0 for what it is compared with, 1 for the rest of the first round. family: looks that share the shapes of
 * Pebble. ink: the faces keep the lines of the drawings on the map. */
export const LOOKS = [
  { id: "painted", round: 2, family: "pebble", ink: true, name: "Painted", says: "Today’s painted land and buildings as they are, with Pebble’s borders, labels and white buttons.",
    start: { mode: "light", round: 3, room: 1, map: "painted", type: "phone" },
    light: palette("#fbfaf7", "#ffffff", "#ffffff", "#f1efea", "#e3e0d9", "#171614", "#66625c", "#171614", "#d1291c", { them: "#f1efea",
      ...land("#f1ede2", "#cfe3e8", "#bcdbe0", "#e9f0d8", "#f7eccb", "#f7faf9", "#a9c79c", "#bdb6a8", "#dfe3d0", "#8d8779", "#ffffff", ["#d33826", "#1f6cd0", "#f0a01c", "#7b4cd2", "#b52a64"]) }),
    dark: palette("#0b0c0e", "#1a1b1e", "#26282c", "#1f2124", "#35383d", "#f3f1ec", "#aaa7a1", "#f3f1ec", "#ff6d5c", { them: "#1f2124",
      ...land("#101114", "#122029", "#183039", "#28301f", "#39331f", "#363b3f", "#3c5136", "#55524b", "#22261d", "#97917f", "#ffffff", ["#ff6b52", "#569bff", "#ffb63d", "#a884ff", "#ef5f9a"]) }) },
  { id: "mist", round: 2, family: "pebble", name: "Mist", says: "The same drawings, but away from your towns the land fades into the page. No boxes and no edges.",
    start: { mode: "light", round: 4, room: 1, map: "mist", type: "crisp" },
    light: palette("#f8f9f7", "#ffffff", "#ffffff", "#eaeeea", "#dde3dd", "#1b211e", "#5c6661", "#1b211e", "#c62d20", { me: "#dfe7e0", them: "#f8f9f7",
      ...land("#f8f9f7", "#dfeaec", "#d0e2e5", "#eef3ea", "#f6f1e0", "#ffffff", "#c5d6c2", "#c5c8c2", "#e6ebe4", "#909a93", "#ffffff", ["#cf3b2a", "#276fcc", "#e79d1f", "#7a50cb", "#b0316a"]) }),
    dark: palette("#0f1413", "#19201e", "#242d2a", "#1c2422", "#2f3a36", "#ecf1ee", "#a2aea8", "#ecf1ee", "#ff7766", { me: "#2d3a35", them: "#0f1413",
      ...land("#0f1413", "#101d22", "#16282e", "#1d2822", "#2a2a20", "#2c3434", "#2a3e30", "#4a504c", "#1a231f", "#7f8f87", "#ffffff", ["#ff7059", "#5f9ffb", "#f9b645", "#aa88fa", "#ec659c"]) }) },
  { id: "outline", round: 2, family: "pebble", ink: true, name: "Outline", says: "One strong line runs around everything: towns, buildings, faces, words and buttons.",
    start: { mode: "light", round: 3, room: 1, map: "outline", type: "lively" },
    light: palette("#ffffff", "#ffffff", "#ffffff", "#f1f1ee", "#d9d9d4", "#111110", "#5f5e5a", "#111110", "#d3271a", { them: "#ffffff",
      ...land("#ffffff", "#d5e9f2", "#bfdfeb", "#eaf3da", "#fbeec6", "#ffffff", "#a8cf9c", "#c2beb4", "#111110", "#111110", "#ffffff", ["#d93722", "#2069d8", "#f9ab1e", "#8351e0", "#c42d6c"]) }),
    dark: palette("#0c0c0c", "#161616", "#1e1e1e", "#242424", "#3c3c3a", "#f6f5f0", "#aeaca6", "#f6f5f0", "#ff6d5b", { them: "#161616",
      ...land("#0c0c0c", "#101d25", "#173038", "#253021", "#3a3420", "#363a3c", "#36512f", "#55534d", "#f6f5f0", "#f6f5f0", "#ffffff", ["#ff6a50", "#589dff", "#ffb83c", "#a985ff", "#f0609c"]) }) },
  { id: "stones", round: 2, family: "pebble", name: "Stones", says: "Large smooth shapes in the colour of the town, for who speaks, what they say and what you tap.",
    start: { mode: "light", round: 4, room: 1, map: "stones", type: "round" },
    light: palette("#e8e6e1", "#ffffff", "#ffffff", "#f1efeb", "#d6d2ca", "#1c1a18", "#57534d", "#1c1a18", "#cb2a1e", { them: "#ffffff",
      ...land("#e8e6e1", "#c9dde3", "#b6d3da", "#e6ecd6", "#f3e8c9", "#f8f9f8", "#b2cba5", "#bab4a8", "#d9ddcd", "#8b857a", "#ffffff", ["#d63b28", "#2a70d6", "#f2a521", "#7f50d6", "#b93069"]) }),
    dark: palette("#141210", "#26231f", "#312d29", "#1d1a18", "#413c36", "#f5f1ea", "#b3aca2", "#f5f1ea", "#ff7362", { them: "#26231f",
      ...land("#141210", "#14202a", "#1b2f37", "#2b3022", "#3b3322", "#393b3c", "#3c5033", "#57524a", "#262820", "#9a9284", "#ffffff", ["#ff6f57", "#5d9fff", "#ffb940", "#ab88ff", "#f0659e"]) }) },
  { id: "tiles", round: 2, family: "pebble", ink: true, name: "Tiles", says: "Everything is a rounded tile with a little room around it: the land, the faces, the words and the buttons.",
    start: { mode: "light", round: 2, room: 1, map: "tiles", type: "crisp" },
    light: palette("#dfe7ec", "#ffffff", "#ffffff", "#edf2f5", "#d3dde3", "#14191d", "#4f5a62", "#14191d", "#c3271b", { them: "#ffffff",
      ...land("#dfe7ec", "#b9d6e2", "#a4cad9", "#e8f0dc", "#f5ebcb", "#fbfdfe", "#a9ca9d", "#b6b9ba", "#cfdadf", "#76838b", "#ffffff", ["#d43725", "#1c67cf", "#ee9f1a", "#7a4cd0", "#b32c66"]) }),
    dark: palette("#0a0f13", "#1a2228", "#273138", "#1f282e", "#36424a", "#eff4f6", "#a4b0b7", "#eff4f6", "#ff7261", { them: "#1a2228",
      ...land("#0a0f13", "#12232d", "#18303b", "#26301f", "#393320", "#354048", "#355031", "#4f565a", "#1c262c", "#87959d", "#ffffff", ["#ff6d54", "#5a9dff", "#ffb73f", "#a986ff", "#ee629c"]) }) },
  { id: "afloat", round: 2, family: "pebble", ink: true, name: "Afloat", says: "The map fills the screen, wherever you are. Faces, words and buttons float on it.",
    start: { mode: "light", round: 4, room: 1, map: "afloat", type: "phone" },
    light: palette("#e9eddd", "#ffffff", "#ffffff", "#f0f2ea", "#dadfce", "#171a12", "#545a4b", "#171a12", "#c62a1d", { them: "#ffffff",
      ...land("#e9eddd", "#bfdde4", "#a9d0da", "#dfeac6", "#f3e6b9", "#f9fbf8", "#98c488", "#b7b2a2", "#d3dcbf", "#7e8570", "#ffffff", ["#d63826", "#1e69d4", "#f1a31c", "#7c4dd4", "#b62c66"]) }),
    dark: palette("#10150f", "#1e241d", "#2a3129", "#222921", "#3a4338", "#f1f4ec", "#abb3a4", "#f1f4ec", "#ff7463", { them: "#1e241d",
      ...land("#10150f", "#12242b", "#193139", "#28341f", "#3a3520", "#363d38", "#38552f", "#53524a", "#1f281c", "#8b937f", "#ffffff", ["#ff6e55", "#5c9eff", "#ffb83f", "#aa87ff", "#ef639c"]) }) },
  { id: "today", round: 0, ink: true, name: "Today", says: "What you have now, to compare with.",
    start: { mode: "dark", round: 0, room: 1, map: "engraved", type: "engraved" },
    dark: palette("#0c1d2e", "#18334b", "#1a3751", "#081624", "#2b4760", "#f7eedb", "#a9b8c3", "#d8ab54", "#c14b36", { me: "#1f4260", them: "#0c1d2e",
      ...land("#e8d9b5", "#1f5f7a", "#3fa3a8", "#7fa648", "#c9b45c", "#eef2ef", "#2f6a3a", "#8d8478", "#6f8f45", "#f3e3b8", "#f0cf87", ["#c8402f", "#2f7fc1", "#e0a526", "#7b4bb0", "#7d1f43"]) }),
    light: palette("#f1e8d0", "#fbf5e4", "#fffaf0", "#e4d8b9", "#cdbb8f", "#2b2a33", "#5b4c39", "#8a5a12", "#a8362a", { me: "#e0cf9f", them: "#f1e8d0",
      ...land("#e8d9b5", "#1f5f7a", "#3fa3a8", "#7fa648", "#c9b45c", "#eef2ef", "#2f6a3a", "#8d8478", "#6f8f45", "#f3e3b8", "#f0cf87", ["#c8402f", "#2f7fc1", "#e0a526", "#7b4bb0", "#7d1f43"]) }) },
  { id: "pebble", round: 0, family: "pebble", name: "First Pebble", says: "The Pebble of the first round, to compare with.",
    start: { mode: "light", round: 3, room: 1, map: "plan", type: "phone" },
    light: palette("#fcfcfb", "#ffffff", "#ffffff", "#f0f0ee", "#e3e3e0", "#131312", "#686663", "#131312", "#d5281c", { them: "#f0f0ee",
      ...land("#f1f1ef", "#e4e9ec", "#d6dfe4", "#ffffff", "#fbf8f1", "#f7fafc", "#c3cec4", "#c9c8c5", "#ececea", "#a9a8a4", "#ffffff", ["#d93b28", "#1f6cdf", "#f5a418", "#7c4ce2", "#c02a67"]) }),
    dark: palette("#050505", "#191919", "#262626", "#1f1f1f", "#333332", "#f1f1ef", "#a5a29f", "#f1f1ef", "#ff6a5a", { them: "#1f1f1f",
      ...land("#0b0b0b", "#101518", "#182025", "#2a2a2a", "#312e29", "#34383c", "#435044", "#545350", "#202020", "#8b8985", "#ffffff", ["#ff6a54", "#5096ff", "#ffb638", "#a37dff", "#ec5a97"]) }) },
  { id: "nightlight", round: 1, name: "Nightlight", says: "Warm and dark, for reading in the evening. The map is the land seen at night, with its towns lit.",
    start: { mode: "dark", round: 2, room: 2, map: "lights", type: "crisp" },
    dark: palette("#14110f", "#221d1a", "#312a25", "#1b1714", "#40382f", "#f7efe5", "#b8aa9b", "#ffc566", "#ff8468", { them: "#14110f",
      ...land("#0c0a09", "#0b1017", "#121b25", "#1e1a17", "#27211a", "#26262a", "#1a221a", "#3a332c", "#2a241f", "#e3b061", "#ffd68c", ["#ff8066", "#74b6ff", "#ffd05e", "#bb9fff", "#ff8db3"]) }),
    light: palette("#f2eef0", "#ffffff", "#ffffff", "#e6dfe3", "#d5cad0", "#2a2128", "#675a63", "#96480a", "#b7301e", { them: "#f2eef0",
      ...land("#e6dfe3", "#bfcbdf", "#cfd9e8", "#f7f1ec", "#f3e6d3", "#ffffff", "#cfdcc6", "#c9bfb8", "#e8dfda", "#c98d3c", "#ffb84a", ["#c93c27", "#2769ba", "#e09c1c", "#7650c8", "#b52d62"]) }) },
  { id: "lagoon", round: 1, name: "Lagoon", says: "The map is always there, behind glass. For somebody who thinks in places.",
    start: { mode: "light", round: 3, room: 1, map: "shallows", type: "phone" },
    light: palette("#e6f3f5", "#ffffff", "#ffffff", "#dcebee", "#c3dce1", "#082a33", "#45636c", "#00707c", "#cc3327", { them: "#ffffff",
      ...land("#d5e6ea", "#6cc9dd", "#a5e3ec", "#e4eed0", "#f5e9c4", "#f4f8f9", "#9ccb83", "#bcc2b6", "#ffffff", "#ffffff", "#ffffff", ["#d03724", "#1d6ad8", "#f2a51e", "#7b50d8", "#bd2c65"]) }),
    dark: palette("#06212a", "#0e333d", "#174552", "#0a2a33", "#265866", "#e8f7f9", "#a0c4cc", "#56d6de", "#ff8574", { them: "#0e333d",
      ...land("#082630", "#0b4654", "#12606f", "#2f5142", "#53513a", "#5b7078", "#3f7450", "#6d7b78", "#3c6050", "#b7d6d3", "#ffffff", ["#ff7a66", "#6aaaff", "#ffc04d", "#b494ff", "#f56a9e"]) }) },
  { id: "mosaic", round: 1, name: "Mosaic", says: "Black ground and blocks of colour. Every town is its colour, wherever you meet it.",
    start: { mode: "dark", round: 4, room: 0, map: "mosaic", type: "lively" },
    dark: palette("#09090a", "#1c1c20", "#2a2a30", "#151518", "#393941", "#ffffff", "#b0b0bb", "#d8f080", "#ff7f73", { me: "#ffffff", them: "#1c1c20",
      ...land("#09090a", "#121319", "#2b3142", "#34403a", "#423e33", "#40454d", "#2b5240", "#54515e", "#09090a", "#ffffff", "#ffffff", ["#ff9c86", "#93c5ff", "#ffdc74", "#c8b1ff", "#ffa4cb"]) }),
    light: palette("#f3f1f6", "#ffffff", "#ffffff", "#e6e3ec", "#d2cdda", "#17151c", "#5f5b69", "#4a5c00", "#c22a20", { me: "#17151c", them: "#ffffff",
      ...land("#f3f1f6", "#e9ebf3", "#c4cbdc", "#cde4cf", "#f0e2ba", "#ffffff", "#9acaa4", "#bdb8c9", "#f3f1f6", "#17151c", "#ffffff", ["#ff9c86", "#93c5ff", "#ffd35c", "#c8b1ff", "#ffa4cb"]) }) },
  { id: "contour", round: 1, name: "Contour", says: "Few boxes, big letters, a map like the ones for walking. Made for long answers.",
    start: { mode: "light", round: 2, room: 2, map: "contours", type: "book" },
    light: palette("#eff5ee", "#fbfdfa", "#ffffff", "#e1eae0", "#c6d5c7", "#122c25", "#4b6258", "#a83c0c", "#b3261e", { me: "#d3e5d4", them: "#eff5ee",
      ...land("#eff5ee", "#c3dde2", "#aacdd4", "#fafbf4", "#f8f1dc", "#ffffff", "#cbe2be", "#a97f50", "#dfe8dc", "#7d8f84", "#ffffff", ["#c43a29", "#276cb2", "#c08500", "#6f46a8", "#8e2a56"]) }),
    dark: palette("#0d1d18", "#173029", "#214139", "#0a1713", "#315249", "#e6f2e8", "#a2bdb0", "#ffa36c", "#ff8c78", { me: "#24483d", them: "#0d1d18",
      ...land("#0d1d18", "#0f3039", "#174350", "#1b332b", "#2f3425", "#33463f", "#28503a", "#9a7c55", "#24423a", "#8fae9f", "#ffffff", ["#f0705c", "#69a9ea", "#e8b341", "#ac86e0", "#d9709c"]) }) },
];
export const lookOf = (id) => LOOKS.find((l) => l.id === id) ?? LOOKS[0];

export const ROUND = ["Straight", "A little", "Round", "Rounder", "Roundest"], CORNERS = [6, 12, 18, 24, 32];
export const ROOM = ["Tight", "Normal", "Airy"];
export const MAPS = { painted: "Painted", mist: "Mist", outline: "Outline", stones: "Stones", tiles: "Tiles", afloat: "Afloat", engraved: "Engraved", plan: "Plan", lights: "City lights", shallows: "Shallows", mosaic: "Mosaic", contours: "Contours" };
export const TYPES = {
  phone: { name: "Phone", text: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hanken Looks", sans-serif' },
  crisp: { name: "Crisp", text: '"Hanken Looks", system-ui, sans-serif' },
  round: { name: "Round", text: '"Nunito Looks", ui-rounded, system-ui, sans-serif' },
  lively: { name: "Lively", text: '"Bricolage Looks", system-ui, sans-serif' },
  book: { name: "Book", text: '"Literata Looks", Georgia, serif' },
  engraved: { name: "Engraved", text: "Cabin, system-ui, sans-serif", title: 'Cinzel, "Times New Roman", serif' },
};
/** Accents. The first is the look's own. */
export const ACCENTS = { own: "Its own", blue: "#1f6feb", teal: "#0c8c80", green: "#2f8f46", amber: "#f2a516", coral: "#f0573b", pink: "#e23f8b", violet: "#7a4df0" };
export const ACCENT_NAMES = { own: "its own accent", blue: "blue", teal: "teal", green: "green", amber: "amber", coral: "coral", pink: "pink", violet: "violet" };

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => { const p = rgb(a), q = rgb(b); return hexOf(p.map((v, i) => v + (q[i] - v) * t)); };
export const alpha = (hex, a) => `rgba(${rgb(hex).join(",")},${a})`;
function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
const READABLE = 4.5;
/** What can be written on a colour: white where that reads well, or else nearly black. One of them always does. */
export const on = (color) => (contrast(color, "#ffffff") >= READABLE ? "#ffffff" : "#050506");
/** A colour as lettering: moved towards the ink until it reads on every ground. */
function lettering(color, grounds, ink) {
  for (let t = 0; t < 1; t += 0.05) {
    const c = mix(color, ink, t);
    if (grounds.every((g) => contrast(c, g) >= READABLE)) return c;
  }
  return ink;
}

export const settingsOf = (look, changes) => ({ colors: look.id, accent: "own", ...look.start, ...changes });
/** What somebody changed, without what is no longer there: a look, a map or a lettering of an earlier version. */
export const changesThatHold = (changes) => Object.fromEntries(Object.entries(changes ?? {}).filter(([k, v]) =>
  ({ colors: LOOKS.some((l) => l.id === v), map: Object.hasOwn(MAPS, v), type: Object.hasOwn(TYPES, v), accent: Object.hasOwn(ACCENTS, v), mode: v === "light" || v === "dark", round: v in ROUND, room: v in ROOM })[k]));
/** Every colour of a mix. settings: as settingsOf gives them. */
export function colorsOf({ colors, mode, accent }) {
  const p = lookOf(colors)[mode], a = accent === "own" ? p.accent : ACCENTS[accent];
  const me = p.me ?? a, grounds = [p.bg, p.surface, p.sunk, p.raised];
  /** The ground of what a town says, where a look has one: a breath of its colour, as much as the lettering on it allows. */
  const tintOf = (town) => { for (let t = 0.2; t > 0; t -= 0.02) { const c = mix(p.surface, town, t); if (contrast(p.ink, c) >= 7 && contrast(p.soft, c) >= READABLE) return c; } return p.surface; };
  return { ...p, tints: p.towns.map(tintOf), accent: a, onAccent: on(a), accentInk: lettering(a, grounds, p.ink), alertInk: lettering(p.alert, grounds, p.ink), onAlert: on(p.alert), me, onMe: on(me), onThem: p.ink };
}
