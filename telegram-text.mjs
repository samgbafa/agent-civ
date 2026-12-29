// Only the chancellor's final answer crosses this boundary, never a tool result, letter, or progress note.
import { readDecisions } from "./decisions.mjs";
import { readReports } from "./reports.mjs";
import { linkAt } from "./public/hud/card-links.js";
import { MODEL_NOTE } from "./bridge.mjs";
import { stopOf } from "./public/hud/said.js";
import { cleanText, isDoor } from "./public/hud/withheld.js";

const PRIVATE = /^[ \t]*(?:(?:#{1,6}|[-*+•>]|\d+[.)])[ \t]+)*(?:\*{1,3}|_{1,3}|\[)?Private(?:\*{1,3}|_{1,3}|\])?[ \t]*[:：]/im;
// Explicitly attributed excerpts, not discussion of feedback or of a city state.
const OUTSIDE = /^\s*(?:>\s*)?(?:\*\*|__)?(?:Held-back (?:text|feedback)(?: \S+)?|(?:Quote|Message|Text) from (?:a stranger|(?:the )?city state [^:\n]+)|A stranger [^:\n]{1,60}\b(?:said|wrote|saying|writing))\s*:/im;
const BOT_TOKEN = /\b\d{5,20}:[A-Za-z0-9_-]{30,80}(?![\w-])/;
const ROOM_QUOTE = /\bin room ch_[a-z\d]+\s+(?:said|wrote|asked|reported)\b/i;
const CODE_VALUE = String.raw`(?:\d{3}[ -]\d{3,4}|\d{4,}|[A-Z\d]{3,8}-[A-Z\d]{3,8}|(?=[A-Z\d]{0,11}\d)[A-Z\d]{6,12})\b`;
const GIVEN_CODE = new RegExp(String.raw`(?:\b(?:code|otp|sign[ -]?in)[^:\n.!?]{0,20}(?:[ \t]+is\b[ \t]*:?|:)|\b(?:use|enter|type|paste|send)\s+(?:the\s+)?(?:(?:one[ -]time|verification|sign[ -]?in|backup|recovery|2fa|mfa|device)\s+)?(?:code|otp)\b)[ \t]*(?:\r?\n[ \t]*)?[\x60"'*]*${CODE_VALUE}|\b(?:send|type|enter|paste)\s+[ \x60"'*]*[A-Z\d]{3,8}-[A-Z\d]{3,8}[ \x60"'*]*\s+to (?:the|your) bot\b|\b(?:use|enter|type)\s+[ \x60"'*]*\d{3}[ -]\d{3,4}\s+(?:when prompted|to sign in)\b`, "i");
const GIVEN_VALUE = /(?:^|\n)[ \t]*Words:[ \t]+[a-z]{3,12}(?:[ \t]+[a-z]{3,12}){11,23}[ \t]*$|\bcard number\s*(?:[:=]|is)\s*["'`]*\d(?:[ -]?\d){12,18}\b/im;
const SHARE = { offline: false };
/** What goes out instead of a text that does not pass. */
export const hint = (link) => `Something private is waiting on the map\n${link}`;
/** Whether whoever wrote this marked it for the map alone, or it quotes somebody outside. */
const isPrivate = (text) => PRIVATE.test(text) || OUTSIDE.test(text) || ROOM_QUOTE.test(text);
/** The same, or something in it opens a door: a secret, a code, a link to sign in with. */
export const marked = (text) => isPrivate(text) || BOT_TOKEN.test(text) || GIVEN_CODE.test(text) ||
  GIVEN_VALUE.test(text) || cleanText(text, false, SHARE) !== text;

const LOCAL_PATH = /(^|[\s([{<>"'`:=])(?:~\/|\.\.?\/|\/(?!\/))[\w.~%@+/-]+[\w~%@+/-]|(^|[\s([{<>"'`:=])[\w.-]+(?:\/[\w.~%@+-]+)+\.[a-z\d]{1,12}\b(?::\d+(?::\d+)?)?/gim;
const unstyle = (text) => text.replace(LOCAL_PATH, (_, absolute, relative) => (absolute ?? relative) + "(a file on the server)")
  .replace(/(\*\*|__)(?=\S)([^\n]+?\S|\S)\1/g, "$2")
  .replace(/(^|[\s([{])([*_])(?=\S)([^*\n_]+?)(?<=\S)\2(?=$|[\s.,!?;:)\]}])/gm, "$1$3")
  .replace(/`([^`\n]+)`/g, "$1");

function plainLinks(text) {
  let end = 0, plain = "";
  for (const { index } of text.matchAll(/!?\[|<?\bhttps?:\/\/|(?<![\w./@:-])(?:[\w-]+\.)+(?:com|org|net|io|so|xyz|dev|app|me|co|ai|sh|test)\//gi)) {
    if (index < end) continue;
    const tail = text.slice(index + Number(text[index] === "!")), bare = !/^(?:\[|<?https?:\/\/)/i.test(tail);
    const link = linkAt(bare ? "https://" + tail : tail);
    if (!link) continue;
    if (isDoor(link.address)) return null;
    plain += unstyle(text.slice(end, index)) + (link.words ? unstyle(link.words) + ": " : "") + (bare ? link.address.slice(8) : link.address);
    end = text.length - link.rest.length;
  }
  return plain + unstyle(text.slice(end));
}

export function relayText(text, link) {
  try {
    // Scan the full answer before formatting or splitting it. No partial leak alongside a password, door, or card.
    if (marked(text)) return hint(link);
    const { questions, closings } = readDecisions(text);
    if (questions.length || closings.length || readReports(text).reports.length) return hint(link);
    const plain = plainLinks(text
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
      .replace(/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n?/gm, "")
      .replace(/^ {0,3}#{1,6}\s+(?=\S)/gm, "")
      .replace(/^([ \t]*)[-*+][ \t]+(?=\S)/gm, "$1• ")
      .replace(/^ *\|?(?: *:?-{2,}:? *\|)+ *:?-*:?[ \t]*\n/gm, ""))?.trim();
    return plain === undefined || plain !== text && marked(plain) ? hint(link) : plain;
  } catch { return hint(link); }
}

/** Only the originating turn, even when the prompt is no longer in the tail. Persist a known place with its pending message. */
export function telegramReplies(pending, timeline, resting, link) {
  const done = new Map(), progress = new Map(), prompts = new Map(pending.map((p) => [p.mark, p]));
  const visible = new Set(timeline.filter((m) => m.telegram).map((m) => m.mark));
  const anchors = new Map(pending.filter((p) => p.anchor && !visible.has(p.mark)).map((p) => [p.anchor, p]));
  let active, turn, last, anchor, paused, first;
  function finish(atRest = false) {
    if (!active) return;
    const answer = last && (atRest || last.ended || !last.after) ? last : null;
    // A tail can contain just the end of the anchored message. The start may say Private:.
    if (!answer || answer !== first) done.set(active.mark, answer ? relayText(answer.text, link) : "");
    active = null;
  }
  for (const m of timeline) {
    const found = m.telegram ? prompts.get(m.mark) : anchors.get(m.resumes ? m.mark : m.anchored ? m.key : undefined);
    if (found && found !== active) {
      finish();
      active = found;
      turn = m.turn;
      anchor = found.anchor;
      paused = m.role === "assistant" && Boolean(stopOf(m.text));
      last = m.role === "assistant" && !paused ? m : null;
      first = last;
      continue;
    }
    if (!active) continue;
    if (m.resumes && paused) {
      turn = m.turn;
      anchor = m.mark;
      paused = false;
      continue;
    }
    if (m.role === "user") {
      // A letter received while the turn is in flight does not start a later reply. A daemon wake does.
      if (m.from && !paused && (!last || last.after) && !last?.ended && m.turn === turn + 1) { turn = m.turn; continue; }
      if (paused && m.byMap && m.text.startsWith(MODEL_NOTE)) continue; // a model note may precede the real continuation
      finish();
      continue;
    }
    if (m.turn !== turn) {
      if (!paused) finish();
      continue;
    }
    if (m.anchored) anchor = m.key;
    if (m !== first && first?.anchored && m.key === first.key) continue; // still the partial message used to locate this turn
    paused = Boolean(stopOf(m.text));
    last = paused ? null : m;
  }
  if (active && resting && last) finish(true);
  else if (active) progress.set(active.mark, anchor);
  return { done, progress };
}

export function telegramChunks(text) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + 4000, text.length); // both characters and UTF-16 units fit Telegram's limit
    if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
    const part = text.slice(at, end);
    if (part.trim()) out.push(part);
    at = end;
  }
  return out;
}
