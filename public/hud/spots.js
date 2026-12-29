// What the player says about a spot on a picture. Each spot is a draft of its own, spot:<card>:<id>, with the picture and the place in
// it. So it outlives a reload, is there on another device, and takes speech like any other box. It goes out with the answers of a
// post, or with a comment on any other card.
import { drafts, shared } from "./drafts.js";
import { isComing } from "./voice.js";

const PREFIX = "spot:";
let index = null; // card -> its spots. For one drawing, because reading the storage takes time
function all() {
  if (!index) {
    index = Map.groupBy(shared.ids().filter((name) => name.startsWith(PREFIX)).sort(), (name) => name.split(":")[1]);
    queueMicrotask(() => { index = null; });
  }
  return index;
}
/** The spots on a card, in the order they were set: [{ name, id, draft }]. Also those that say nothing yet. */
export const spotsOn = (card) => (all().get(card) ?? []).map((name) => ({ name, id: name.split(":")[2], draft: drafts.get(name) })).filter(({ draft }) => draft.src);
/** Those that say something, or are about to. */
export const saidSpots = (card) => spotsOn(card).filter(({ draft }) => draft.text.trim() || isComing(draft));
/** The same as an answer carries them. */
export const spotsToSend = (card) => saidSpots(card).map(({ id, draft: { src, x, y, text, voices } }) => ({ id, src, x, y, text: text.trim(), ...(voices?.length && { voices }) })).filter(({ text }) => text);
/** What went out is no draft any more. sent: as spotsToSend had them. */
export const clearSpots = (card, sent) => removeSpots(spotsOn(card).filter(({ id }) => sent.some((s) => s.id === id)));

export function addSpot(card, src, x, y) {
  const id = Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36).padStart(2, "0"), name = PREFIX + card + ":" + id; // so that they sort by time
  drafts.patch(drafts.get(name), { src, x, y });
  index = null;
  return { name, id, draft: drafts.get(name) };
}
export const moveSpot = ({ draft }, x, y) => drafts.patch(draft, { x, y });
export function removeSpots(spots) {
  for (const { draft } of spots) drafts.patch(draft, { text: "", files: [] }, ["src", "x", "y", "voices"]);
  index = null;
}

/** Galleries on whose pictures the player can mark spots: element -> { card, can, asks, changed }. The viewer looks here. */
export const markable = new WeakMap();
