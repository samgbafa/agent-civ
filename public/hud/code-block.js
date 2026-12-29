// Blocks of code in what agents write: the exact text of each, and the one that a card offers to copy. Touches no page.
import { opens } from "./addresses.js";

export const FENCE = /^(\s*)(`{3,}(?=[^`]*$)|~{3,})\s*(.*)$/;
const OPENING = /^\s*(?:(?:[-*+]|\d+[.)])\s+|>\s?)*(`{3,}(?=[^`]*$)|~{3,})/; // also as the first thing of an item or a quote
const closes = (line, mark) => RegExp("^\\s*" + mark[0] + "{" + mark.length + ",}\\s*$").test(line);
const tidy = (line) => line.replace(/\t/g, "    ").replace(/\r$/, "");
/** The lines of a text. A tab is four spaces, and how a line ends does not count, except in a fence: there every letter stays. */
export function linesOf(text) {
  let mark = null;
  return text.split("\n").map((raw) => {
    const line = tidy(raw), inside = mark && !closes(line.replace(/^[\s>]+/, ""), mark);
    if (!mark) mark = OPENING.exec(line)?.[1] ?? null;
    else if (!inside) mark = null;
    return inside ? raw : line;
  });
}
/** Where a line begins, or -1 when nothing stands on it. */
export const indent = (line) => (line.trim() ? tidy(/^\s*/.exec(line)[0]).length : -1);
/** Takes up to so many columns off the front of a line. What is left of a tab stays as spaces. */
export function outdent(line, most) {
  let at = 0, left = most;
  while (left > 0 && (line[at] === " " || line[at] === "\t")) left -= line[at++] === "\t" ? 4 : 1;
  return (left < 0 ? " ".repeat(-left) : "") + line.slice(at);
}
/** Takes the fence with which these lines begin off their front: its text, without the margin of the fence, and whether anything closed it. */
export function takeFence(lines) {
  const [, { length: deep }, mark, word] = FENCE.exec(lines.shift());
  const code = /^[\w+#.-]*$/.test(word) ? [] : [word]; // more than the name of a language is something to read
  while (lines.length && !closes(lines[0], mark)) code.push(outdent(lines.shift(), deep));
  const closed = lines.length > 0;
  lines.shift();
  return { text: code.join("\n").replace(/\r$/, ""), closed };
}

const COPY = /^copy:\s+(\S.{0,199})$/i, GO = /^(.*\S)\s*\[([^[\]]+)\]\(([^\s()]+)\)\.?$/;
/** The line "Copy: <what it is>" at the front of these lines, right above a fence: { name, go?: { words, address }, size }, or null. size: the lines down to the fence. */
export function nameAbove(lines) {
  const [, said] = COPY.exec(lines[0].trim().replace(/^(\*\*|__)(.*?)\1/, "$2")) ?? [];
  if (!said) return null;
  const size = 1 + lines.slice(1).findIndex((line) => line.trim());
  if (!size || !FENCE.test(lines[size])) return null;
  const [, name, words, address] = GO.exec(said) ?? [], go = address && opens(address) && { words, address };
  return { name: (go ? name : said).replace(/\s*[,—–-]$|[.:]$/, "").replace(/^(?:The|An?|Your|My)\b/, (word) => word.toLowerCase()), ...(go && { go }), size };
}
/** What a card offers to copy without opening its details: { name, text, go? }, the first block that has a name and an end, or null. */
export function toCopy(text) {
  const lines = linesOf(text);
  while (lines.length) {
    const named = nameAbove(lines);
    if (named) lines.splice(0, named.size);
    if (!FENCE.test(lines[0])) lines.shift();
    else {
      const { text, closed } = takeFence(lines);
      if (named && closed && text.trim()) return { name: named.name, text, ...(named.go && { go: named.go }) };
    }
  }
  return null;
}
/** A text without its named blocks to copy: say(name) stands in their place. Any other block stays. */
export function withoutCopies(text, say) {
  const lines = linesOf(text), left = [];
  let found = false;
  while (lines.length) {
    const named = nameAbove(lines);
    if (named) {
      found = true;
      left.push(/^\s*/.exec(lines[0])[0] + say(named.name));
      lines.splice(0, named.size);
      takeFence(lines);
    } else if (!FENCE.test(lines[0])) left.push(lines.shift());
    else {
      const all = [...lines];
      takeFence(lines);
      left.push(...all.slice(0, all.length - lines.length));
    }
  }
  return found ? left.join("\n") : text;
}

/** Keys that say by their first letters what they are. */
export const KNOWN_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:sk|pk|rk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bgithub_pat_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAKIA[A-Z\d]{16}\b|\beyJ[\w-]{10,}\.[\w-]{10,}/i, NAMED_KEY = /\b(?:password|passwd|secret|token|api[ _-]?key)\s*[:=]\s*\S{8,}/i;
export const looksLikeKey = (text) => KNOWN_KEY.test(text) || NAMED_KEY.test(text);
