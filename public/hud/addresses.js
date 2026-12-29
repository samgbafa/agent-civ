// Finds the addresses in what agents and the player write. Nothing in here touches the page.

/** Where an address may begin. A letter or a number has to follow. */
export const BEGINS = "\\b(?:https?:\\/\\/|mailto:)(?=[^\\s\\p{P}\\p{S}])";
const CLOSES = { "(": ")", "[": "]", "{": "}" };
const NEVER = /[\s<>"`|“”„«»…。，、！？；：]/; // no address goes on after one of these
const AFTER = /[.,;:!?'’*([{]+$/; // at the end, these belong to the sentence
const ESCAPED = /\\(?=[\p{P}\p{S}])/gu;

/**
 * The address that begins at a place in a text: { address, end }, or null when nobody can open it. A bracket that was opened
 * before the address closes behind it. One that somebody shortened with "…" leads nowhere.
 */
export function addressAt(text, at) {
  const open = [];
  let end = at;
  for (; end < text.length; end++) {
    const c = text[end], two = c + text[end + 1];
    if (NEVER.test(c) || two === "**" || two === "~~" || (c === "\\" && !/[\p{P}\p{S}]/u.test(text[end + 1] ?? ""))) break;
    if (CLOSES[c]) open.push(CLOSES[c]);
    else if (")]}".includes(c) && open.pop() !== c) break;
  }
  if (text[end] === "…") return null;
  let raw = text.slice(at, end).replace(AFTER, "");
  // An address can end with "_". When the same mark stands open before it, it closes that.
  const [mark] = /_+$/.exec(raw) ?? [];
  if (mark && new RegExp(`(?:^|[^\\p{L}\\p{N}_])${mark}(?:$|[^\\s_])`, "u").test(text.slice(0, at))) raw = raw.slice(0, -mark.length);
  const address = raw.replace(ESCAPED, "");
  return opens(address) ? { address, end: at + raw.length } : null;
}

/** Whether a tap may open it: web pages and mail, and never anything that runs, like javascript: */
export function opens(address) {
  try {
    return ["https:", "http:", "mailto:"].includes(new URL(address).protocol);
  } catch {
    return false; // a path or a file over there
  }
}

/** How much of a long address is enough to know it: always the whole site, and how it goes on. */
export function beginningOf(address) {
  const [start] = /^[a-z]+:(?:\/\/)?[^/?#]*[^]{0,24}/iu.exec(address);
  return address.length - start.length > 6 ? start : address;
}
