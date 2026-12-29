// What Telegram says without being asked: that a new card or request waits, and what the chancellor calls urgent. Here is what it says
// and when. telegram.mjs keeps what was said, and sends it.
import { isDueTonight, isQuiet } from "./decisions.mjs";
import { refuse } from "./refusal.mjs";
import { bare } from "./public/hud/said.js";
import { previewOf } from "./public/hud/pyramid.js";
import { address, inboxAt } from "./public/hud/route.js";
import { cleanText, hasDoor } from "./public/hud/withheld.js";
import { marked, relayText } from "./telegram-text.mjs";
import { shorten } from "./text.mjs";

const SETTLES = 20_000, LONGEST = 60_000; // how long nothing new has come before a message goes out, and how long that can put it off
const SHOWN = 600_000; // how long a card that a page has got is left to whoever may sit there
const PROVES = 90_000; // a page asks for what is new within this time. If it does not, its line is dead, and nobody has noticed
const LISTED = 5;
const MAX_PLACE = 40, MAX_TITLE = 160, MAX_WHY = 200;

/** Something in it that Telegram would make a link, a mention or a command of. An ending such as .js is no address. */
const LINKISH = /:\/\/|[\p{L}\p{N}_-][.．。｡](?!(?:js|mjs|ts|json|css|html|txt|ya?ml|toml)(?![\p{L}\p{N}]))\p{L}{2,}|@[\p{L}\p{N}_]|(?:^|[^\p{L}\p{N}])\/[a-z]/iu;
const NAME = /\b[A-Z][A-Z\d]*(?:_[A-Z\d]+)+\b/; // BILLING_DEMO_KEY. The name of a secret stays on the map
const REPLY = /\by(?:es)?\s*\/\s*no?\b|\breply\s+(?:with|here|yes|no|["“'`])/i; // on Telegram nothing answers a card

// Numbers and names that are surely no code: a day, a year, a count, a version, a ticket
const DATE = /(?<![\p{L}\p{N}\p{Pd}])20[23]\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\p{L}\p{N}\p{Pd}])/gu;
const YEAR = /(?<![\p{L}\p{N}.,/]|[\p{Lu}\p{N}]{2,}[\p{Pd} ])20[23]\d(?![\p{L}\p{N}/]|[.,]\p{N}|[\p{Pd} ][\p{Lu}\p{N}]{2})/gu;
const COUNT = new RegExp(String.raw`(?<![\p{L}\p{N}.,/\p{Pd}]|[\p{Lu}\p{N}] )(?:\d{1,3}(?:,\d{3})+|\d{1,9}) (?:photos|pictures|images|files|copies|pages|words|letters|characters|lines|rows|records|entries|items|users|people|players|customers|accounts|cards|messages|emails|requests|tests|commits|tiles|towns|seconds|minutes|hours|days|weeks|months|years|euros|dollars|KB|MB|GB|ms|km)(?![\p{L}\p{N}])`, "gu");
const VERSION = /(?<![\p{L}\p{N}.])v?\d{1,2}\.\d{1,2}(?:\.\d{1,3})?(?![\p{L}\p{N}]|\.\p{N})/gu;
const TICKET = /(?<![\p{L}\p{N}\p{Pd}])(?:TC-\d{1,5}|[A-Z]{2}-(?:\d|\d{3})|[A-Z]{3}-\d{1,2})(?![\p{L}\p{N}\p{Pd}])/gu; // others with two groups of the same length, or a longer number, can be a code
// WDJB-MJHT and ABC 123, WDJBMJHT
const GROUPS = /(?<![\p{L}\p{N}])(?:[\p{Lu}\p{N}]{2,}(?: ?[\p{Pd}/] ?[\p{Lu}\p{N}]{2,})+|[\p{Lu}\p{N}]{3,}(?: [\p{Lu}\p{N}]{3,})+|\p{Lu}{6,})(?![\p{L}\p{N}])/u;
const DIGITS = /\p{N}+(?:[ .,'’/\p{Pd}]{1,3}\p{N}+)*/gu, TOKENS = /[\p{L}\p{N}]+(?:\p{Pd}[\p{L}\p{N}]+)*/gu;
/** Whether something in a line has the shape of a code. In doubt it has: a title that stays on the map costs a tap. */
function hasCode(line) {
  const rest = [DATE, COUNT, VERSION, TICKET, YEAR].reduce((text, known) => text.replace(known, "·"), line.normalize("NFKC"));
  return GROUPS.test(rest) || (rest.match(DIGITS) ?? []).some((it) => it.replace(/\P{N}/gu, "").length >= 4) || (rest.match(TOKENS) ?? []).some((it) =>
    it.replace(/\p{Pd}/gu, "").length >= 6 && /\p{L}/u.test(it) && /\p{N}/u.test(it) && !(/\p{Pd}/u.test(it) && it.split(/\p{Pd}/u).every((part) => /^(?:\p{L}\p{Ll}+|\p{N}{1,2})$/u.test(part)))); // 24-hour
}
const WORD_CODE = /[\p{L}\p{N}]\p{Pd}[\p{L}\p{N}]/u; // wolf-lamp. Only beside words that ask for a code

const tidy = (text) => text.replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim();
/** What an agent wrote, as one plain line, or null when it does not pass. The filter must not change a letter. */
function plainLine(text, max) {
  const line = tidy(text);
  return line && ![LINKISH, NAME, REPLY].some((it) => it.test(line)) && relayText(line, "") === line ? shorten(line, max) : null;
}
/** The first sentence of the short view of a card. */
function whyOf(d) {
  const { lead, details } = previewOf(d), text = bare(lead).replace(/\s+/g, " ").trim();
  return /^.+?[.!?。！？](?=\s|$)/u.exec(text)?.[0] ?? (details ? null : text);
}
/** What a card may say outside the map: { place, title, why, until }. stays: its words are for the map alone. */
export function cardWords(d, place, stays) {
  const whole = [d.question, d.context, d.after, d.fallback, d.deadline?.consequence, ...d.options.map((o) => o.label)].filter(Boolean).join("\n");
  const hidden = { place, title: null, why: null, until: d.deadline?.at ?? null };
  // The whole card is looked at: beside a link to sign in with or a password, a few letters in the title can be the code or the value.
  if (stays || marked(whole)) return hidden;
  const why = whyOf(d), asks = hasDoor(whole, false); // asks: it speaks of a code to enter
  const leaks = (line) => hasCode(line) || asks && (WORD_CODE.test(line) || cleanText(line, true, { offline: false }) !== line);
  return [d.question, why ?? ""].map(tidy).some(leaks) ? hidden : { ...hidden, title: d.question, why };
}

const clock = (at) => new Date(at).toISOString().slice(11, 16) + " UTC";
const day = (at) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
/** One card or request: a line or two. */
function lineOf({ asks, place, title, why, until }, now) {
  const who = plainLine(place ?? "", MAX_PLACE), what = title && plainLine(title, MAX_TITLE), because = what && why && plainLine(why, MAX_WHY);
  if (asks) return `${who ?? "Somebody on the map"} asks for access.`;
  if (!what) return who ? `A card from ${who} waits for you.` : "A card waits for you.";
  const ends = until > now && `Until ${day(until) === day(now) ? "" : day(until) + ", "}${clock(until)}.`;
  const rest = [because && because.replace(/(?<![.!?…。！？])$/u, "."), ends].filter(Boolean).join(" ");
  return `${who ?? "The map"} has a card for you: “${what}”${rest && "\n" + rest}`;
}
/** Where a link of the map leads. Only its own https address counts, and nothing is added to it. */
const linkTo = (origin, id) => (/^https:\/\/[^\s/?#@]+$/.test(origin ?? "") ? `\n${origin}/${address(inboxAt(id))}` : "");
/** The message about these: [{ id, words }]. more: how many others are open that nobody was told of one by one. */
export function noticeText(items, more, origin, now) {
  const shown = items.slice(0, LISTED), left = items.length - shown.length + more;
  if (!shown.length) return `${left === 1 ? "1 card waits" : left + " cards wait"} for you on the map.${linkTo(origin)}`;
  return [...shown.map(({ id, words }) => lineOf(words(), now) + linkTo(origin, id)), ...(left ? [`and ${left} more${linkTo(origin)}`] : [])].join("\n\n");
}

/**
 * Whether the player hears of something that waits: "go", or "wait". begun: since when this app knows of it. deadline: its own. shown: whether a
 * page has got it. That only puts it off, because a page can be open where nobody sits. here: { open, opened }: whether a page is open, and when one was last opened.
 */
export function standing({ begun, deadline = null, shown }, here, now) {
  if (isPressing(deadline, now)) return "go";
  if (now - begun < (shown ? SHOWN : here.open ? PROVES : 0)) return "wait";
  return isQuiet(now, begun, here.opened) && !isDueTonight(now, deadline) ? "wait" : "go";
}
/** Whether something is due so soon this night that nothing may put it off. */
export const isPressing = (deadline, now) => isDueTonight(now, deadline) && deadline - now < SHOWN;
/** Whether what came at these times goes out together now. */
export const isSettled = (times, now) => now - Math.max(...times) >= SETTLES || now - Math.min(...times) >= LONGEST;

// ---- What the chancellor sends

export const TELL = { tell: { fields: "text", example: { text: "Harbor is down since 14:05 and the backup did not start. Keystone is on it." } } };
const MAX_TELL = 600;
/**
 * One command of the chancellor, proven like a direction: see proof.mjs. So nothing that he quotes or gets can send anything, and he hears at
 * once when something did not go out. office: his office, or null. relay: telegram.mjs.
 */
export async function tellPlayer({ body: json, agent, by }, { office, prove, relay }) {
  const id = office()?.governor.id, isHis = () => { const c = office(); return c?.governor.id === id && !c.leaving && !c.handover; };
  if (!id || [agent, by].some((it) => it && it !== id)) refuse("Only the chancellor writes to the player on Telegram", 403);
  if (!isHis()) refuse("The office is changing hands. Nothing was sent", 409);
  let body;
  try { body = JSON.parse(json); } catch { /* refused below */ }
  const text = body && typeof body === "object" && Object.keys(body).join() === "text" && typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.includes("\0")) refuse('Give a JSON object with "text" alone: what the player should hear now');
  if (text.length > MAX_TELL) refuse(`Keep it under ${MAX_TELL} characters. Nothing was sent`);
  const call = await prove(id, "tell", json, { whose: "the chancellor's", example: JSON.stringify(TELL.tell.example), spent: relay.isSpent });
  if (!isHis()) refuse("The office is changing hands. Nothing was sent", 409);
  return { summary: await relay.urgent({ agent: id, call, text }) };
}
