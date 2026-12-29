// Whom the player has pinned: a list of IDs in their order. The server, the page and the demo change it in the same way.
export const MAX_PINS = 8; // two rows on a phone, or three with the chancellor, who stands in front of them and is not in the list

/** The list with somebody pinned, moved or taken down. before: whom they come to stand before. Without one, they come last. */
export function repin(pins, { id, on = true, before = null }) {
  const rest = pins.filter((other) => other !== id), at = rest.indexOf(before);
  return on ? rest.toSpliced(at < 0 ? rest.length : at, 0, id) : rest;
}
