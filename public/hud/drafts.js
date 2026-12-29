// What the player has typed but not sent. It outlives a reload.
import { apart } from "/files.js";
import { keep, tab } from "./keep.js";
import { render } from "./game.js";
import { plain, unite } from "./unite.js";
import { choiceField, textField } from "./grouped.js";
import { HERE } from "./device.js";
import { isRequestCommentBox, requestCommentProblem } from "./withheld.js";

const PREFIX = "draft:";
const blank = () => ({ text: "", files: [] });
/** A draft as it was kept. Earlier versions also kept how an order was to be built, and one test version what was heard. */
const stored = (value) => {
  const { care, level, kind, tile, heard, ...draft } = value ?? {};
  return { ...blank(), ...draft };
};
const BLANK = JSON.stringify(blank());
const privateWords = (id, text) => isRequestCommentBox(id) && typeof text === "string" && requestCommentProblem(text);
const kept = new Map(); // id -> { draft, inner, now }. now: what it is to be, by what is kept
let written = () => {};
/** Calls back whenever the player has changed a draft that is kept on this device. */
export const onWritten = (fn) => { written = fn; };
/** What another device can go on with: the drafts of this one, without those that belong to one tab. See devices.js. */
export const shared = {
  ids: () => keep.keys(PREFIX).map((key) => key.slice(PREFIX.length)).filter((id) => !id.endsWith(":prepared")),
  read: (id) => plain(stored(keep.get(PREFIX + id))),
  /** Puts what came from another device in the place of a draft. value: null when it was sent or cleared there. */
  write(id, value) {
    const left = new Set((value?.files ?? []).map((f) => f.id));
    owed.add((shared.read(id)?.files ?? []).filter((f) => f.by === HERE && !left.has(f.id)));
    if (value && !privateWords(id, value.text)) keep.set(PREFIX + id, stored(value));
    else keep.remove(PREFIX + id);
    const mine = kept.get(id);
    if (!mine) return;
    for (const name of Object.keys(mine.inner)) delete mine.inner[name];
    Object.assign(mine.inner, mine.now());
  },
};
/**
 * Files of drafts that were sent or changed on another device. They may have been attached here, and then that message waits for
 * them: this device goes on until the server has them.
 */
const OWED = "owed-files", OWED_MS = 86_400_000;
export const owed = {
  all: () => (keep.get(OWED) ?? []).filter((f) => Date.now() - f.at < OWED_MS),
  add(files) { if (files.length) keep.set(OWED, [...owed.all(), ...files.map((f) => ({ ...f, at: Date.now() }))]); },
  /** Forgets those that have arrived. */
  settle(isThere) {
    const all = keep.get(OWED), left = owed.all().filter((f) => !isThere(f));
    if (all && left.length < all.length) left.length ? keep.set(OWED, left) : keep.remove(OWED);
  },
};
/** The files in every draft, also those of panels that are closed. */
export const draftFiles = () => [...keep.keys(PREFIX).flatMap((key) => keep.get(key)?.files ?? []), ...owed.all()];
/** Puts another file in the place of one, in every draft that has it. */
export function swapInDrafts(file, other) {
  for (const key of keep.keys(PREFIX)) {
    const draft = drafts.get(key.slice(PREFIX.length));
    if (draft.files.some((f) => f.id === file.id)) draft.files = draft.files.map((f) => (f.id === file.id ? other : f));
  }
}
export const drafts = {
  /** What a draft is called, or nothing for an object that is none. */
  nameOf: (draft) => [...kept].find(([, k]) => k.draft === draft)?.[0],
  /** A draft saves itself whenever something in it changes. first: what it proposes until the player has changed something. */
  get(id, first = {}, where = keep) {
    if (!kept.has(id)) {
      const key = PREFIX + id;
      const now = () => {
        const value = where.get(key);
        return { ...(value ? {} : first), ...stored(value) };
      };
      const inner = now();
      function store() {
        if (JSON.stringify(inner) === BLANK) where.remove(key);
        else where.set(key, inner);
        if (where === keep) written();
      }
      const draft = new Proxy(inner, { set(_, name, value) {
        inner[name] = name === "text" && privateWords(id, value) ? "" : value;
        store();
        return true;
      } });
      kept.set(id, { draft, inner, now, where, store });
    }
    return kept.get(id).draft;
  },
  /** Changes several fields of one draft together. */
  patch(draft, values, remove = []) {
    const { inner, store } = kept.get(drafts.nameOf(draft));
    for (const key of remove) delete inner[key];
    Object.assign(inner, values);
    if (privateWords(drafts.nameOf(draft), inner.text)) inner.text = "";
    store();
  },
  /** What is written for a town that a settler could found at a place. */
  forTown: (unitId, { q, r }, first) => drafts.get(`found:${unitId}:${q},${r}`, first),
  /** A prepared editor can be open in two tabs, each with a different version to submit. */
  forPrepared: (id, first) => {
    const key = `found:${id}:prepared`, legacy = keep.get(PREFIX + key);
    if (legacy && !tab.get(PREFIX + key)) tab.set(PREFIX + key, legacy);
    return drafts.get(key, first, tab);
  },
  preparedFounded(id) {
    const key = `found:${id}:prepared`;
    kept.delete(key);
    tab.remove(PREFIX + key);
    keep.remove(PREFIX + key);
  },
  /** The settler founds one now, and the server has what was written for it. Nothing is left of what was written for other places. */
  founded(unitId) {
    const about = `found:${unitId}:`;
    for (const id of kept.keys()) if (id.startsWith(about)) kept.delete(id);
    for (const key of keep.keys(PREFIX + about)) keep.remove(key);
    written();
  },
  /** Whether a draft outlives a reload. When the browser had no room for it, this tries again. */
  lasts(draft) {
    const id = drafts.nameOf(draft), key = PREFIX + id, where = kept.get(id)?.where ?? keep;
    if (!where.safe(key)) where.set(key, where.get(key));
    return where.safe(key);
  },
};
/** Spots on the pictures of a card that had left with a message are drafts again, see spots.js. */
function returnSpots(card, spots) {
  for (const { id, src, x, y, text, voices } of spots) {
    const spot = drafts.get(`spot:${card}:${id}`);
    drafts.patch(spot, { src, x, y, text: unite(null, { text: spot.text }, { text }).value.text, ...(voices && { voices }) });
  }
}
/** Words that had left a box come back into it, before what was written there meanwhile. Files can be named in the text. voices: the recordings they came from. */
export function putBack(draft, { text, files = [], voices, group, spots = [] }) {
  if (group) {
    const returned = {};
    for (const { title, selected, text, spot } of group) {
      if (spot) returnSpots(drafts.nameOf(draft).split(":")[1], [{ ...spot, text, voices: spots.find((s) => s.id === spot.id)?.voices }]);
      else if (!title) returned.text = text; // the note on all of it
      if (!title) continue;
      if (text) returned[textField(title)] = text;
      if (selected.length) returned[choiceField(title)] = selected;
    }
    if (voices?.length) returned.voices = voices;
    drafts.patch(draft, unite(null, draft, returned).value);
    return;
  }
  const it = apart(text ?? ""), all = [...(voices ?? []), ...(draft.voices ?? [])];
  const those = [...it.files, ...files].map(({ path, ...file }) => file).concat(draft.files);
  Object.assign(draft, { text: [it.words, draft.text].filter(Boolean).join("\n"), files: [...new Map(those.map((f) => [f.id, f])).values()], ...(all.length && { voices: all }) });
}
/** What was in a message of the outbox comes back into a box, once nobody else has it. */
export function returned({ back: box, body, files }) {
  const { spots = [], text: words } = body.said ?? {}, theirs = spots.flatMap((s) => s.voices ?? []); // each spot takes its own recordings back
  body = { ...body, voices: body.voices?.filter((id) => !theirs.includes(id)) };
  if (words !== undefined) { // a comment. In its text, the spots are only words
    returnSpots(box.split(":")[1], spots);
  }
  const given = body.decisions?.[0], text = given?.text ?? words ?? body.comment?.text ?? body.text ?? body.prompt ?? body.question, group = given?.group;
  if (!group && !text && !files?.length) return;
  const draft = drafts.get(box);
  putBack(draft, { text, files, voices: body.voices, group, spots });
  if (body.part) draft.part = body.part; // of a report
}
// Sent from another tab, it is not a draft here either.
addEventListener("storage", (e) => {
  const mine = e.key?.startsWith(PREFIX) && kept.get(e.key.slice(PREFIX.length));
  if (!mine || mine.where !== keep) return;
  for (const name of Object.keys(mine.inner)) delete mine.inner[name];
  Object.assign(mine.inner, mine.now());
  render();
});
