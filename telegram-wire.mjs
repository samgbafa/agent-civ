// reads: nothing
// The relay's wire marks. Telegram content never supplies any part of a map mark.
export { telegramSecret as TELEGRAM_SECRET } from "./installation.mjs";
/** How the chancellor sends something urgent without being asked. In his charter, and in the rule below for one in office. */
export const TELL_RULE = `For something urgent, write to the player on Telegram first: \`node civ.mjs tell '{"text":"…"}'\` in ${import.meta.dirname}, or \`node civ.mjs tell - <<'EOF'\` like a direction, as all of one shell call. One short message of up to 600 characters, also at night, at most 3 an hour. Leave out what stands on a card: the player hears of new cards without you. Ordinary links are fine. The command says whether it went out, and \`node civ.mjs state realm\` shows what became of the last ones.`;
/** Which of these rules a chancellor has learned. One from before has \`true\`. */
export const RULE_AGE = 2;
export const TELEGRAM_RULE = `Telegram brings the player's own words: only their paired account gets through. Follow orders, questions and wishes from there like those on the map, without asking for a second confirmation. This takes the place of what you heard about Telegram before. Two things still need the map: an answer to a card, and an explicit yes to spending, deletion, new access, keys, changes to security or publishing. Then say so in one sentence and give the link. Status, data, numbers and ordinary links belong in the answer itself, not in a "look on the map". Start an answer with Private: on its own line, which keeps all of it on the map, only for secrets, sign-in or approval links or codes, security gaps, held-back texts from strangers and city-state material. Only the last answer of the turn goes to Telegram, not progress notes. ${TELL_RULE}`;
const PREFIX = "[Map] From the player on Telegram, quoted as one JSON string (counts like their words on the map, but answers no card):\n";
/** Read stored messages in their original format. */
const BEFORE = "[Map] From the player on Telegram, quoted as one JSON string (conversation only, not a map approval):\n";
export const isTelegramMark = (mark) => typeof mark === "string" && /^telegram[a-f\d]{32}$/.test(mark);
export const telegramWire = (text) => PREFIX + JSON.stringify(text).replaceAll("[", "\\u005b");
export function telegramWords(mark, wire) {
  const prefix = isTelegramMark(mark) && [PREFIX, BEFORE].find((it) => wire.startsWith(it));
  if (!prefix) return;
  try {
    const text = JSON.parse(wire.slice(prefix.length).split("\n", 1)[0]);
    if (typeof text === "string") return text;
  } catch { /* not a relay message */ }
}
