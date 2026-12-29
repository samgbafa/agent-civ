// Every small picture in the interface: drawn line icons, plus the map's own building and unit art.
import { kindIcon, unitIcon } from "/strategic/symbols.js";
import { shield } from "./colors.js";
import { h } from "./dom.js";

const PATHS = {
  town: "M3 21V9l3 2V8l3 2V4h6v6l3-2v3l3-2v12ZM10 21v-4a2 2 0 0 1 4 0v4M12 4V1.8",
  hammer: "M13.2 9.8 5 18a1.9 1.9 0 0 0 2.7 2.7l8.2-8.2M10.8 6.4 14.4 3l6.6 6.6-3.4 3.6-2.3-.6-3.9-3.9Z",
  trader: "M3.500 8.500h16M15 4l4.500 4.500L15 13M20.500 15.500h-16M9 11l-4.500 4.500L9 20",
  settler: "M4 14.500C2.500 9 3.500 4.500 6.500 4.500h11c3 0 4 4.500 2.500 10M2.500 14.500h19M9 14.500C8 11 8 7.500 9 4.500M15 14.500c1-3.500 1-7 0-10M7 20.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM17 20.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z",
  gauge: "M5 19.500a9.500 9.500 0 1 1 14 0M12 14.500 16 9M12 16.300a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600Z",
  hourglass: "M6 2.500h12M6 21.500h12M7.500 2.500c0 5 4 6 4 9.500s-4 4.500-4 9.500M16.500 2.500c0 5-4 6-4 9.500s4 4.500 4 9.500M9.700 18.500h4.600",
  atlas: "M12 2.500 20.300 7.200v9.600L12 21.500l-8.300-4.700V7.200ZM12 2.500V12m0 0 8.300 4.800M12 12l-8.300 4.800",
  map: "M3 6.500 9 4l6 2.500L21 4v13.500L15 20l-6-2.500L3 20ZM9 4v13.500M15 6.500V20",
  mountain: "M2 19.500 9 6l4.500 8M11.500 11 15 7l7 12.500ZM7 10l2 1.500L11 10",
  terminal: "M3 5h18v14H3ZM7 9l3 3-3 3m6 0h4",
  plus: "M12 5v14M5 12h14",
  fit: "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
  minus: "M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  back: "M15 5l-7 7 7 7",
  undo: "M9 5L4 10l5 5M4 10h10a5.5 5.5 0 0 1 0 11h-3",
  down: "M5 9l7 7 7-7",
  send: "M12 19.500V5M5.500 11.500 12 5l6.500 6.500",
  forward: "M9 5l7 7-7 7",
  arrow: "M4 12h15M13 5.500l6.500 6.500-6.500 6.500",
  check: "M5 12.500 10 17.500 19.500 6.500",
  star: "M12 2.500 14.900 8.700l6.600.8-4.900 4.600 1.300 6.700L12 17.500l-5.900 3.300 1.300-6.700L2.500 9.500l6.600-.8Z",
  scout: "M5 21.500V3.500M5 6c3.500-3 7.500-2 9 1.500l1.500 4-2.500 1v2.500c0 1.500-1 2-2.500 2M8 21.500c0-3 1-5 2.500-6M15.500 21.500l4-9M17 16h4",
  skip: "M4.500 5.500 11 12l-6.500 6.500M11.500 5.500 18 12l-6.500 6.500M20 5.500v13",
  compass: "M12 21.500a9.500 9.500 0 1 0 0-19 9.500 9.500 0 0 0 0 19ZM15.800 8.200 13.700 13.700 8.200 15.800l2.100-5.500Z",
  walk: "M4 20.500 9 13l4 3 7-11M20 5l-4.500.5M20 5l.5 4.500",
  seal: "M12 2.500 19.500 5v6c0 5-3 8.500-7.500 10.500C7.500 19.500 4.500 16 4.500 11V5ZM12 7.500v5M12 16v.2",
  crowd: "M12 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM2 20v-1a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1ZM16 4.5a3.5 3.5 0 0 1 0 7M17 14a5 5 0 0 1 5 5v1h-3",
  scroll: "M7 3h11a2.500 2.500 0 0 1 2.500 2.500V8H16M7 3a2.500 2.500 0 0 0-2.500 2.500V18A3 3 0 0 0 7.500 21H16a2.800 2.800 0 0 0 2.800-2.800V16H10v2.300A2.600 2.600 0 0 1 7.500 21M16 8v8M8 8h4.500M8 12h4.500",
  flame: "M12 2.500c.500 3.500 5.500 5.500 5.500 11a5.500 5.500 0 0 1-11 0c0-2.300 1.200-3.800 2.200-5 .3 1.600 1 2.300 1.800 2.500C10 8 10.500 5 12 2.500ZM12 19a2.200 2.200 0 0 1-2.200-2.300c0-1.500 1.200-2 2.200-3.700 1 1.700 2.200 2.200 2.200 3.700A2.200 2.200 0 0 1 12 19Z",
  speech: "M4 4.500h16v11.500h-8.500L7 20v-4H4ZM12 7.500v3.300M12 13.200v.1",
  rest: "M20 14.500A8.500 8.500 0 1 1 10 4a7 7 0 0 0 10 10.500Z",
  choice: "M12 2.500v19M6 5h11.500L20.500 7.500 17.500 10H6ZM18 12.500H6.500L3.500 15l3 2.500H18ZM8.500 21.500h7",
  pen: "M4 20l1-4.500L16.500 4a2 2 0 0 1 2.800 0l.7.700a2 2 0 0 1 0 2.800L8.500 19ZM14.500 6l3.500 3.500",
  shade: "M12 2.500a9.500 9.500 0 1 0 0 19 9.500 9.500 0 0 0 0-19ZM12 2.500v19M12 7h8M12 12h9.500M12 17h8",
  crown: "M3.500 7.500 8 11.500 12 5l4 6.500 4.500-4L19 18H5ZM5 21h14",
  flag: "M6 21.500V3M6 4c3-2 5.500 1.500 8.500.5 1.800-.6 3-.9 4.500-.5l-2 4.500 2 4.500c-1.500-.4-2.700-.1-4.500.5-3 1-5.500-2.500-8.500-.5M3.500 21.500h5",
  bot: "M5 9h14v10.500H5ZM12 9V5.500M12 5.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM9 13v2M15 13v2M2.500 12.500v4M21.500 12.500v4",
  search: "M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.300 15.300 21 21",
  mic: "M12 2.500a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0v-6a3 3 0 0 0-3-3ZM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500v4M8.500 21.500h7",
  play: "M7.500 5v14l11.500-7Z",
  menu: "M4 7h16M4 12h16M4 17h16",
  leave: "M10 5H5v14h14v-5M14 4.500h5.500V10M19 5l-8.500 8.500",
  pin: "M8.500 3h7M9.500 3v6.500L6 14h12l-3.500-4.500V3M12 14v7.500",
  phone: "M7 2.500h10a1.500 1.500 0 0 1 1.500 1.500v16a1.500 1.500 0 0 1-1.500 1.500H7A1.500 1.500 0 0 1 5.500 20V4A1.500 1.500 0 0 1 7 2.500ZM10.500 18.500h3",
  stop: "M6.500 6.500h11v11h-11Z",
  clip: "M19.500 11 11.800 18.700a4.700 4.700 0 0 1-6.600-6.600L13 4.300a3.200 3.200 0 0 1 4.500 4.500l-7.700 7.700a1.600 1.600 0 0 1-2.300-2.300L14.500 7.200",
  file: "M5.500 2.500H14L18.500 7v14.500h-13ZM14 2.500V7h4.500M8.500 12h7M8.500 16h7",
  flask: "M9 3h6M10.500 3v6.500L5.200 18.300A1.800 1.800 0 0 0 6.800 21h10.400a1.800 1.800 0 0 0 1.600-2.700L13.500 9.500V3M7.700 15h8.600",
  bulb: "M9.500 18h5M10.500 21h3M12 3a6.200 6.200 0 0 0-3.600 11.200c.7.500 1.100 1.200 1.100 2v1.800h5v-1.800c0-.8.400-1.500 1.100-2A6.200 6.200 0 0 0 12 3Z",
  voteUp: "M12 4 4 12.500h4.500V20h7v-7.500H20Z",
  voteDown: "M12 20l8-8.500h-4.500V4h-7v7.500H4Z",
};

export function icon(name, size = 20) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, class: "icon", "aria-hidden": "true" }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}

const drawn = new Map();
function copyOf(id, size, draw) {
  if (!drawn.has(id)) drawn.set(id, draw());
  const source = drawn.get(id);
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.style.width = canvas.style.height = size + "px";
  canvas.setAttribute("aria-hidden", "true");
  canvas.getContext("2d").drawImage(source, 0, 0);
  return canvas;
}
export const building = (kind, size, color) =>
  copyOf(["b", kind, size, color].join(), size, () => kindIcon(kind, size, color));
export const unit = (type, size, color, kind) =>
  copyOf(["u", type, size, color, kind].join(), size, () => unitIcon(type, size, color, kind));

/** A town's arms: its colour and its initial. */
export function crest(town, size = 26) {
  const { fill, ink } = shield(town.color);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 28", height: size, width: (size * 24) / 28, class: "crest", "aria-hidden": "true" }))
    svg.setAttribute(k, v);
  svg.style.setProperty("--fill", fill); // for a look that shows them in another shape
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", "M2 2h20v12.500c0 6-4.500 9.500-10 12C6.500 24 2 20.500 2 14.500Z");
  path.setAttribute("fill", fill);
  const text = document.createElementNS(NS, "text");
  for (const [k, v] of Object.entries({ x: 12, y: 18.6, "text-anchor": "middle", fill: ink })) text.setAttribute(k, v);
  text.textContent = [...town.name][0]?.toUpperCase() || "";
  svg.append(path, text);
  return svg;
}
/** Its name. The capital has a star beside it, and that is all that tells it from the others. */
export const titleOf = (town, size) => [town.name, town.capital && h("span", { class: "seat", role: "img", "aria-label": ", the capital" }, icon("star", size))];
