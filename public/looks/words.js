// What the player chose and marked, as they would say it. The same text goes to their governor.
import { ACCENT_NAMES, LOOKS, MAPS, ROOM, ROUND, TYPES, lookOf, settingsOf } from "./palettes.js";

export const ASPECTS = { all: "all of it", start: "the start page", talk: "the conversation", card: "the card", map: "the map", colors: "the colours", shapes: "the shapes", type: "the lettering" };
const CORNER_WORDS = ["straight corners", "slightly round corners", "round corners", "rounder corners", "the roundest corners"];

const listed = (parts) => (parts.length < 2 ? parts.join("") : parts.slice(0, -1).join(", ") + " and " + parts.at(-1));

/** What is different from the look as it comes, in words. Whether it is light or dark is not among them. */
function changesIn(id, changes) {
  const look = lookOf(id), was = settingsOf(look), now = settingsOf(look, changes), differs = (k) => was[k] !== now[k];
  return [
    differs("colors") && `the colours of ${lookOf(now.colors).name}`, differs("accent") && `${ACCENT_NAMES[now.accent]} for buttons`,
    differs("round") && CORNER_WORDS[now.round], differs("room") && `${ROOM[now.room].toLowerCase()} spacing`,
    differs("type") && `the ${TYPES[now.type].name} lettering`, differs("map") && `the map drawn as ${MAPS[now.map]}`,
  ].filter(Boolean);
}
/** A look with its changes: "Pebble in dark, with straight corners and airy spacing". */
export function titleOfMix(id, changes) {
  const look = lookOf(id), { mode } = settingsOf(look, changes), all = changesIn(id, changes);
  return look.name + (mode === look.start.mode ? "" : " in " + mode) + (all.length ? ", with " + listed(all) : "");
}

/** What the player said about a look in the first round, in one sentence, or "". */
export function saidBefore(first, id) {
  const m = first?.marks?.[id], said = (side) => listed(Object.keys(ASPECTS).filter((a) => m?.[side]?.includes(a)).map((a) => ASPECTS[a]));
  const [yes, no] = [said("yes"), said("no")], parts = [yes && "you liked " + yes, no && "you did not like " + no].filter(Boolean);
  return parts.length ? `In the first round ${parts.join(", and ")}.` : "";
}

/** Whether the player has marked or chosen anything yet. */
export const isEmpty = ({ marks, chosen }) => !chosen && !LOOKS.some(({ id }) => has(marks[id]));
const has = (m) => Boolean(m && (m.yes.length || m.no.length || m.words.trim()));

/** The message. more: what the player adds at the end. */
export function summary({ marks, chosen }, more = "") {
  const said = LOOKS.map((look) => ({ look, m: marks[look.id] })).filter(({ m }) => has(m)), out = ["The new look for Agent Civ, round two, from the page where I tried them."];
  const part = (title, side) => {
    const lines = said.filter(({ m }) => m[side].length).map(({ look, m }) => `- ${look.name}: ${listed(Object.keys(ASPECTS).filter((a) => m[side].includes(a)).map((a) => ASPECTS[a]))}`);
    if (lines.length) out.push([title, ...lines].join("\n"));
  };
  if (chosen) out.push(`I choose ${titleOfMix(chosen.id, chosen.changes)}.`);
  part("What I like:", "yes");
  part("What I don't like:", "no");
  const words = said.filter(({ m }) => m.words.trim()).map(({ look, m }) => `- ${look.name}: ${m.words.trim()}`);
  if (words.length) out.push(["In my words:", ...words].join("\n"));
  if (more.trim()) out.push(more.trim());
  if (chosen) {
    const s = settingsOf(lookOf(chosen.id), chosen.changes);
    out.push(`For building it: look ${chosen.id}, colours ${s.colors}, ${s.mode}, accent ${s.accent}, corners ${ROUND[s.round].toLowerCase()}, spacing ${ROOM[s.room].toLowerCase()}, lettering ${s.type}, map ${s.map}. These are the names in public/looks/palettes.js.`);
  }
  return out.join("\n\n");
}
