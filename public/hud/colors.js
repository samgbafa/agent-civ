// Town colours as backgrounds that keep their lettering readable.
const IVORY = "#fbf3de", INK = "#1c1a22";
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (c) => {
  const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const cache = new Map();
/** @returns {{fill:string, ink:string}} */
export function shield(color) {
  if (!cache.has(color)) {
    const base = rgb(color);
    let found = null;
    for (const shade of [1, 0.92, 0.84]) {
      const c = base.map((v) => Math.round(v * shade));
      if (contrast(c, rgb(IVORY)) >= 4.6) {
        found = { fill: `rgb(${c})`, ink: IVORY };
        break;
      }
    }
    cache.set(color, found || { fill: color, ink: INK });
  }
  return cache.get(color);
}
