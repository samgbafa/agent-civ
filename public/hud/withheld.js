// reads: nothing
// What never gets into the offline copy: secrets and keys, sign-in links with the codes beside them, and what belongs to strangers. It
// goes by how something looks, so it takes out too much rather than too little: with a connection, all of it is there again. Touches no page.
import { apart } from "../files.js";
import { linkIn } from "./card-links.js";
import { KNOWN_KEY } from "./code-block.js";

const KEY = "(Not kept on this device: it looks like a password or a key.)", LINK = "(a link that is not kept on this device)", CODE = "(a code)";
/** In the place of a link that a card offers, when it may sign somebody in. The card says so where the link would be, see decision.js. */
export const CARD_LINK = "Link: (not kept on this device)";
/** The import map names each file by its content, so changing this filter re-cleans an existing copy. */
export const REDACTION = new URL(import.meta.url).search;

// ---- Keys. Two rules find nearly all of them, whoever gave them out: a word such as "password" with a value behind it, and what looks random
const BLOCK = /-----BEGIN [A-Z0-9 ]+-----[^]*?(?:-----END [A-Z0-9 ]+-----|$)/g;
/** Such a word, also as the end of a name: DB_PASSWORD, clientSecret, --authkey, "API key 2". Tokens that somebody counts are none. */
const NAME = String.raw`(?<![\w-])(?:[\w-]{0,40}(?:password|passwd|passphrase|passcode|secret|token|credentials?|mnemonic|(?:seed|recovery|backup)[ _-]?phrase|(?:access|private|secret|auth|encryption|signing|master|recovery|deploy|service|license|account|ssh|api)[ _-]?(?:access[ _-]?)?key|_key|[_-]pass)|pwd|pin|otp|2fa|mfa)(?:[ _-]?(?:\d{1,3}|value|base64|b64|hex|prod|production|dev|test|live|staging|new|old))?(?![a-z])`;
const MARKS = "[\"'`*]{0,4}";
const GIVEN = new RegExp(`${NAME}${MARKS}(?:(?:\\s+(?:for|of|to|on|in)\\s[^:|=\\n]{1,30})?\\s*(=>|=|:|->|→)${MARKS}\\s*|[^|\\n]{0,30}(\\|)\\s*)(${MARKS})([^\\s"'\`|]+)(.*)`, "gi"); // PASSWORD=…, "password": "…", | Password | … |
const TOLD = new RegExp(`${NAME}${MARKS}\\s+(?:(?:is|was|are|be|to|as)\\s+(?:now\\s+|still\\s+|set to\\s+)?)?(${MARKS})([^\\s"'\`|]+)`, "gi"); // the password is …, the token …, --token …
// An explicit assignment can describe which account the credential belongs to, but cannot cross a sentence.
const ASSIGN_VALUE = /("[^"\r\n]+"|'[^'\r\n]+'|`[^`\r\n]+`|“[^”\r\n]+”|„[^“\r\n]+“|‘[^’\r\n]+’|«[^»\r\n]+»)|([^\s"'`“„‘«|]+)/;
const ROTATED = new RegExp(String.raw`\b(?:rotated|changed|updated)[ \t]+(?:the[ \t]+)?${NAME}[ \t]+from[ \t]+(?:${ASSIGN_VALUE.source})[ \t]+to[ \t]+(?:${ASSIGN_VALUE.source})`, "gi");
const ASSIGNED = new RegExp(`(${NAME}|\\b(?:key|passwort|kennwort|schlüssel|zugangscode|wiederherstellungsphrase)\\b)${MARKS}(?:[ \\t]+(?:for|of|to|on|in|für|vom|von|des|der|im)\\b[^.!?;:=|\\r\\n]*?)?[ \\t]*(?:[:=]|\\b(?:is|was|equals?|lautet|ist|heißt)\\b)[ \\t]*\\*{0,3}(?:${ASSIGN_VALUE.source})`, "gi");
const BEFORE = new RegExp(`(?<!\\S)${MARKS}([^\\s"'\`*]{4,80})${MARKS}\\s+(?:is|as)\\s+(?:the|my|your|our|an?)\\s+(?:new\\s+|current\\s+)?${NAME}`, "gi"); // … is the password
const TITLE = new RegExp(`${NAME}[^|:\\n]{0,24}:?${MARKS}:?\\s*$`, "i"), COLUMN = new RegExp(NAME, "i");
const PHRASE = new RegExp(`(?:phrase|mnemonic|password)${MARKS}\\s*(?:=|:|is\\b|was\\b)\\s*${MARKS}([a-z]+(?:[ -][a-z]+){3,})`, "i");
const EVIDENT = [/:\/\/[^\s/:@]*:[^\s/@]+@/, /\b(?:basic|bearer)\s+["'`]?(?=[^\s"'`]*[\d=])[\w.~+/=-]{8,}/i,
  /\bauthorization["'`]?\s*[:=]\s*(?:basic|bearer)\s+["'`]?[a-z]{8,}\b/i,
  /^\s*bearer\s+(?!authentication\b|authorization\b|credentials\b|placeholder\b)[a-z]{8,}[."'`]?\s*$/i,
  /\b(?:cookie|authorization)["'`]?\s*[:=]\s*(?=.*[\d=])\S{4,}/i, /\s(?:-u|--user|--proxy-user)[\s=]+["']?(?!\d+:\d+\b)\w[^\s:"']*:\S+/,
  /\bsshpass[ \t]+-p[ \t=]*["'`]?(?!\$\{?|<|\[)[A-Za-z0-9][^\s"'`]{3,}/, /\bdid:key:z\w{40,}#/];
/** Data and no words, and too long to look at. It stays out. */
const ENDLESS = /^.{4000,}$/gm;
/** What stands there when nobody gives anything away: a placeholder, or an ordinary word. */
const HARMLESS = /^(?:[$<{[(…%]|\*{2}|\/|https?:|process\.|import\.|os\.|env\b)|^(?:true|false|null|none|nil|undefined|yes|no|ok|done|missing|unset|set|required|optional|empty|string|number|boolean|text|secret|password|token|invalid|expired|wrong|unknown|changed|added|gone|safe|the|an?|not|only|never|it|we|you|this|that|there|is|what|when|if)$/i;
const STOPS = new Set("the and for are was not but from with has had which were been our its who did your may him her his any out into more than also both each only then she these those because without can whether some many would could should here".split(" ")); // no wallet has these words, and hardly a sentence is without them
const bareOf = (value) => value.replace(/[.,;:!?)\]}]+$/, "");
const hasSign = (value) => /[\d_#!$%&@^~]/.test(value);

/** Whether letters and digits belong together the way they do in names: parseLine2, README, 2026. */
const isWordy = (it) => /^(?:\d{1,8}|[a-z]+\d{0,4}|[A-Z]+\d{0,4}|[A-Za-z]?[a-z]*(?:[A-Z][a-z]+|[A-Z]{2,5}(?![A-Za-z])|\d{1,3}(?!\d))*|\d{8}T\d{4,6}Z?|v?\d[\da-z]{0,6})$/.test(it);
const both = (it) => /\d/.test(it) && /[a-z]/i.test(it);
const changes = (it) => (it.match(/\d(?=[a-z])|[a-z](?=\d)/gi) ?? []).length;
/** Less than half of it looks like words. */
const isOdd = (word) => word.split(/[^A-Za-z0-9]+/).reduce((n, it) => n + (isWordy(it) ? -it.length : it.length), 0) > 0;
/** Whether something without a space in it looks random. A commit, a short hash and the ID of an agent do too, but they open nothing. */
function isRandom(word) {
  const rest = word.replace(/(?<![\da-f])[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?![\da-f])/gi, "");
  if (/(?:^|[^A-Za-z0-9])[a-z]{2,10}(?:_[a-z]{2,8})?_(?=[A-Za-z]*\d)(?=\d*[A-Za-z])(?:[\da-f]{24}|(?![\da-f]+(?![A-Za-z0-9]))[A-Za-z0-9]{16})/.test(rest)) return true; // sk_live_…, whsec_…
  if (rest.split(/[^A-Za-z0-9]+/).some((it) => {
    if (/^(?:0x)?[\da-f]+$/i.test(it)) return it.length >= 32 && it.length !== 40;
    if (both(it)) return !isWordy(it) && (it.length >= 20 || (it.length >= 16 && changes(it) > 2));
    return it.length >= 24 && /[a-z]/.test(it) && /[A-Z]/.test(it) && !isWordy(it);
  })) return true;
  return (rest.match(/[A-Za-z0-9+/_-]{32,}/g) ?? []).some((it) => /[a-z]/.test(it) && /[A-Z]/.test(it) && /\d/.test(it) && isOdd(it));
}
/** Whether the word behind such a name is the value. alone: nothing else is in its place, so it is no sentence. */
const isValue = (value, alone) => value.length >= 4 && !HARMLESS.test(value) && (alone || hasSign(value));
function givesAway(line, offline) {
  if (KNOWN_KEY.test(line) || EVIDENT.some((it) => it.test(line)) || (line.match(/[A-Za-z0-9+/=_.~-]{16,}/g) ?? []).some((it) =>
    (offline || !/^(?:\d+(?:\.\d+)?|0x[\da-f]{40})$/i.test(it.replace(/[.]+$/, ""))) && isRandom(it))) return true;
  for (const [, name, quoted, word] of line.matchAll(ASSIGNED)) {
    const value = quoted ? quoted.slice(1, -1) : bareOf(word.replace(/\*+$/, ""));
    const wordPassword = /(?:password|passwd|passwort|kennwort|pwd)$/i.test(name) && /^[a-z]{4,}$/i.test(value) &&
      !/^(?:ready|stored|saved|valid|available|rotated|unchanged|correct|encrypted|hidden|secret|private|bereits|bereit|gespeichert|gültig)$/i.test(value);
    if (value && !HARMLESS.test(value) && (quoted || value.length >= 12 || both(value) || wordPassword ||
      /(?:pin|otp|passcode|2fa|mfa)$/i.test(name) && /^\d{4,}$/.test(value))) return true;
  }
  for (const [, oldQuoted, oldWord, newQuoted, newWord] of line.matchAll(ROTATED)) {
    if (isValue(oldQuoted?.slice(1, -1) ?? bareOf(oldWord), true) ||
        isValue(newQuoted?.slice(1, -1) ?? bareOf(newWord), true)) return true;
  }
  const phrase = PHRASE.exec(line)?.[1].toLowerCase().split(/[ -]/);
  if (phrase && !phrase.some((it) => it.length < 3 || STOPS.has(it) || HARMLESS.test(it))) return true;
  for (const [, sign, , , value, rest] of line.matchAll(GIVEN)) if (isValue(bareOf(value), sign === "=" || /^["'`*.,;)}\]\s]*(?:$|[|,}])/.test(rest))) return true;
  for (const [all, mark, value] of line.matchAll(TOLD)) {
    const it = bareOf(value), isFlag = /^--/.test(all) && !it.startsWith("-");
    if (!/^[A-Z][A-Z0-9]*_[A-Z0-9_]*$/.test(it) && isValue(it, isFlag || (mark !== "" && /\s(?:is|was|to|as)\s/i.test(all)))) return true;
  }
  for (const [, value] of line.matchAll(BEFORE)) if (isValue(bareOf(value), false)) return true;
  return false;
}
const isRule = (line) => /^\s*\|?[\s:|-]*--[\s:|-]*$/.test(line ?? ""), cellsOf = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((it) => it.trim().replace(/^["'`*]+|["'`*]+$/g, ""));
/** The numbers of the lines in which something is given away. */
function secretLines(lines, offline) {
  const found = new Set();
  let title = false, columns = [];
  lines.forEach((line, n) => {
    if (isRule(lines[n + 1])) columns = cellsOf(line).flatMap((it, at) => (COLUMN.test(it) ? [at] : []));
    else if (!line.includes("|")) columns = [];
    const cells = columns.length && !isRule(line) && !isRule(lines[n + 1]) ? cellsOf(line) : [];
    const bare = line.trim().replace(/^(?:[-*+•>]\s+)*["'`*]*|["'`*.]+$/g, "");
    if (title && bare && !/\s/.test(bare) && isValue(bare, true) || columns.some((at) => cells[at] && isValue(cells[at], true)) || !isRule(lines[n + 1]) && givesAway(line, offline)) found.add(n);
    if (line.trim() && !/^\s*(?:```|~~~)/.test(line)) title = /:["'`*\s]*$/.test(line) && TITLE.test(line); // its value can stand below it
  });
  // The words of a wallet: a dozen and more, also with numbers between them or on several lines.
  let run = [], end = 0;
  const text = lines.join("\n"), done = () => {
    if (run.length >= 12 && new Set(run.map(([, word]) => word)).size > run.length * 0.7) for (let at = text.slice(0, run[0][0]).split("\n").length - 1, last = text.slice(0, end).split("\n").length; at < last; at++) found.add(at);
    run = [];
  };
  for (const { 0: word, index } of text.matchAll(/\p{L}+/gu)) {
    if (!/^[A-Za-z][a-z]{2,7}$/.test(word) || STOPS.has(word.toLowerCase())) { done(); continue; }
    if (run.length && !/^(?:\s+|\s*,\s*|\s*\n[ \t]*[-*•][ \t]+|[\s|`*(#-]*\d{1,2}[\s|`*.):-]*)$/.test(text.slice(end, index))) done();
    run.push([index, word.toLowerCase()]);
    end = index + word.length;
  }
  done();
  return found;
}

// ---- Links to sign in, and what gives access by itself
const ADDRESS = /\bhttps?:\/\/[^\s<>"'`|)\]}]+/gi, NAMED = /\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*<?(https?:\/\/[^\s)>]+)>?[^)\n]*\)/gi;
const BARE = /(?<![\w/.@:-])(?:[\w-]+\.)+[a-z]{2,}\/[^\s<>"'`|)\]}]+/gi; // github.com/login/device
const SITES = /(?:^|\.)(?:openkey\.so|(?:login|sign-?in|auth|accounts?|id|sso)\.[\w.-]+)$/i;
const PATHS = /(?:^|[/._-])(?:sign-?(?:in|up|on)|log-?(?:in|on)|oauth\d?|openid|auth(?:n|z|ori[sz]e|enticate)?|devices?|activate|activation|verify|verification|confirm|magic|invites?|invitation|join|delegate|delegations?|approve|consent|connect|pair|session|sso|reset|recover|otp|2fa|mfa|unlock|redeem|claim)(?:$|[/._-])/i;
const ANYWHERE = /oauth|sign-?in|log-?in|device-?(?:code|auth)/i; // also within a longer word
const ASKS = /(?:^|[?&#;])[\w-]*(?:code|token|key|secret|state|sig|signature|nonce|otp|ticket|grant|password|pwd|auth|session|jwt|cred|invite)[\w-]*=/i;
/** Whether an address may sign somebody in, or opens something for whoever has it. */
export function isDoor(address) {
  let url;
  try { url = new URL(address.replace(/[.,;:!?]+$/, "")); } catch { return true; }
  const more = url.search + url.hash;
  if (SITES.test(url.hostname) || ANYWHERE.test(url.pathname) || PATHS.test(url.pathname + (/^#\//.test(url.hash) ? url.hash : "")) || ASKS.test(more) || url.username || url.password ||
    /^(?:t|telegram)\.me$/i.test(url.hostname) && /(?:^|[?&])start(?:group|app)?=/i.test(url.search)) return true;
  // What is long and no name opens something by itself. A commit does not.
  return (decodeURI(url.pathname + more).match(/[\w-]{16,}/g) ?? []).some((word) => !/^[0-9a-f]{40}$/.test(word) && both(word) && (isOdd(word) || word.split(/[_-]/).some((it) => it.length >= 16 && both(it) && !isWordy(it))));
}
const SPEAKS = /\b(?:enter|type|paste)\b[^.\n]{0,30}\b[A-Z0-9]{3,5}-[A-Z0-9]{3,5}\b|\b(?:otp|one[- ]time password|(?:recovery|backup) codes?)\b|\b(?:one[- ]time|verification|device|user|sign[- ]?in|log[- ]?in|security|confirmation|authentication|pairing|access|setup|2fa|mfa|two[- ]factor)[- ]?code\b|\b(?:enter|type|paste|use|give)\b[^.\n]{0,24}\bcode\b|\bcode\b["'`*]*\s*(?:is\b|=|:)/i;
/** Whether a text has a way in, with which a code can stand. */
export function hasDoor(all, offline = true) {
  const text = offline ? all.replace(ENDLESS, "") : all;
  return (offline && (text.includes(LINK) || text.includes(CARD_LINK))) ||
    SPEAKS.test(text) || (text.match(ADDRESS) ?? []).some(isDoor) || (text.match(BARE) ?? []).some((it) => isDoor("https://" + it));
}
const CODES = /\b[A-Z0-9]{2,8}(?:-[A-Z0-9]{2,8}){1,7}\b|\b(?=[A-Z]*\d)[A-Z0-9]{4,16}\b|\b[A-Z]{6,16}\b|\b\d{3}[ -]\d{3,4}\b/g;
const SAID = /(\bcode\b[^.\n]{0,40}?(?:`|\*\*|["“:]\s*))([\w-]{4,})/gi, TYPED = /(\b(?:enter|type|paste|use|is)\s+["'`*“]*)([a-z0-9]+(?:-[a-z0-9]+)+)\b/gi; // wolf-lamp

/** near: a way in beside the text. Offline copies also omit very long lines. */
export function cleanText(text, near, { offline = true } = {}) {
  if (text.length < 4) return text;
  near ??= hasDoor(text, offline);
  const blocks = text.replace(BLOCK, KEY), lines = (offline ? blocks.replace(ENDLESS, KEY) : blocks).split("\n");
  const hidden = secretLines(lines.map((line) => (line === KEY ? "" : line.replace(ADDRESS, (it) => (EVIDENT[0].test(it) ? it : "")).replace(BARE, ""))), offline); // links have a rule of their own
  let title = false;
  return lines.map((line, n) => {
    const isBelow = title && /^[\s>"'`*-]*[\w-]{4,}["'`*.]*\s*$/.test(line);
    if (line.trim() && !/^\s*(?:```|~~~)/.test(line)) title = near && /\b(?:code|otp)\b[^:\n]{0,24}:["'`*\s]*$/i.test(line);
    const link = linkIn(line);
    if (link && isDoor(link.address)) return /^\s*/.exec(line)[0] + CARD_LINK;
    if (hidden.has(n)) return /^\s*/.exec(line)[0] + KEY;
    if (isBelow) return CODE;
    const plain = line.replace(NAMED, (all, words, address) => (isDoor(address) ? `${words} ${LINK}` : all)).replace(ADDRESS, (it) => (isDoor(it) ? LINK : it)).replace(BARE, (it) => (isDoor("https://" + it) ? LINK : it));
    return near ? plain.replace(SAID, `$1${CODE}`).replace(TYPED, `$1${CODE}`).replace(CODES, (it) => (/^(?:19|20)\d\d(?:-\d\d){0,2}$/.test(it) ? it : CODE)) : plain; // a year or a day is none
  }).join("\n");
}

const REQUEST_PROBLEM = "This looks like a secret, so it was not saved or sent. If it isn't one, add a few words or describe it instead.";
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;
const FILE_NAME = /^[\p{L}\d_./-]+\.(?:pdf|png|jpe?g|webp|gif|avif|svg|mp4|mov|mp3|wav|m4a|zip|gz|tgz|tar|7z|txt|md|csv|tsv|json|ya?ml|toml|xml|html?|css|[mc]?js|tsx?|py|sh|log|sql|sqlite3?|docx?|xlsx?|pptx?)$/iu;
const withoutUuid = (address) => address.replace(UUID, "uuid");

/** Request comments and their drafts take extra care with a value pasted into the wrong box. Attachment lines are not the comment. */
export function requestCommentProblem(text) {
  const { words } = apart(text);
  // A UUID in an ordinary link is fine. Still check the rest of the address for ways in, such as a token parameter.
  let checked = words;
  if (words.search(UUID) >= 0) {
    checked = words.replace(ADDRESS, withoutUuid).replace(BARE, withoutUuid);
    if (checked.search(UUID) >= 0) return REQUEST_PROBLEM;
  }
  const standalone = words.split(/\r\n?|\n/).some((raw) => {
    const line = raw.trim();
    return /^\S{8,}$/u.test(line) && /\p{L}/u.test(line) && /\p{Nd}/u.test(line) && !FILE_NAME.test(line) && !/^[A-Z][A-Z0-9]*_[A-Z0-9_]*$/.test(line)
      && Boolean(line.replace(NAMED, "").replace(ADDRESS, "").replace(BARE, "").replace(/^<|>$/g, ""));
  });
  return standalone || cleanText(checked, undefined, { offline: false }) !== checked ? REQUEST_PROBLEM : null;
}
export const requestCommentBox = (id) => "comment:approval:" + id;
export const isRequestCommentBox = (name) => name.startsWith(requestCommentBox(""));

/** Names that tell things apart. An answer needs them letter for letter, and nobody reads them. */
const NAMES = /^(?:explored|land|drafts|now|id|.+Ids?|key|.+Key|terms|shown|mark|src|at|since|read|color|face|model|provider|commit|dir|box|kind|type|state|status|phase|sign|pins|voices|regions|buildsOn|backupModels|avoided|via|workerId|toward)$/;
const textsIn = function* (value) {
  if (typeof value === "string") yield value;
  else if (value && typeof value === "object") for (const it of Object.values(value)) yield* textsIn(it);
};
/** A cached text can already have been redacted before it is joined to a fresh one. */
export function hasWithheld(value) {
  for (const text of textsIn(value)) if (text.includes(KEY) || text.includes(LINK) || text.includes(CODE) || text.includes(CARD_LINK)) return true;
  return false;
}
/** The same thing with every text in it cleaned. The thing itself when there was nothing to take out. */
function clean(value, near) {
  if (typeof value === "string") return cleanText(value, near);
  if (!value || typeof value !== "object") return value;
  let other = null;
  for (const [name, it] of Object.entries(value)) {
    if (!Array.isArray(value) && NAMES.test(name) && (typeof it !== "object" || it === null || Array.isArray(it) && it.every((one) => typeof one === "string"))) continue;
    const now = clean(it, near);
    if (now !== it) (other ??= Array.isArray(value) ? [...value] : { ...value })[name] = now;
  }
  return other ?? value;
}
/** A card, a message or a town: what is beside each other in it belongs together, such as a link and its code. */
export const cleanThing = (thing) => clean(thing, [...textsIn(thing)].some((text) => hasDoor(text)));

const known = new WeakMap(); // a part of the state -> the same, cleaned. Most of them stay the same from one state to the next
/**
 * The state as it may stay on the device: { state, less }. less: the names of its parts in which something is missing, so that the page asks for
 * them again. Nothing about held-back feedback or the permission to paste secrets is in it, no way to add one, and not which secrets there are.
 */
export function cleanState({ held, pasting, usage, ...rest }) {
  const state = {}, less = Object.entries({ held, pasting, usage }).flatMap(([name, value]) => (value === undefined ? [] : [name]));
  for (const [name, part] of Object.entries(rest)) {
    const isBig = part !== null && typeof part === "object";
    if (typeof part === "string" && NAMES.test(name)) state[name] = part;
    else if (isBig && known.has(part)) state[name] = known.get(part);
    else if (name === "approvals") state[name] = part?.map(({ addUrl, keyUrl, found, how, ...it }) => cleanThing(it));
    else state[name] = Array.isArray(part) ? cleanList(part) : cleanThing(part);
    if (isBig) known.set(part, state[name]);
    if (state[name] !== part) less.push(name);
  }
  return { state, less };
}
/** The end of a conversation. The code for a link can be in the message after it. */
export const cleanTalk = (said) => cleanList(said, true);
export function cleanList(list, isTalk = false) {
  const doors = isTalk ? list.map((it) => [...textsIn(it)].some((text) => hasDoor(text))) : [];
  const now = list.map((it, n) => (typeof it === "string" ? it : isTalk ? clean(it, doors[n] || Boolean(doors[n - 1])) : cleanThing(it)));
  return now.some((it, n) => it !== list[n]) ? now : list;
}
