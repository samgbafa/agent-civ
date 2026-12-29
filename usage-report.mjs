// What the usage notes say, in plain words, for whoever improves the app: node usage-report.mjs [--days 7]
// It reads usage/ beside the world, the one of CIV_HOME or the usual one, and the cards in that world, and changes nothing.
// reads: nothing
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { cardFigures, voteFigures } from "./card-figures.mjs";
import { SCREENS, fits } from "./public/usage-list.js";
import { FILE } from "./usage.mjs";

const DAY = 86_400_000;
const BY = { start: "with the app", self: "by itself", browser: "the browser's Back", key: "a key", turn: "the big button", dock: "the bar at the bottom", entry: "the menu", waits: "the button with what waits", pinned: "a pinned face", hit: "the search", new: "the plus", menu: "the menu button", pin: "the pin button", governor: "a governor in the list",
  advisor: "an advisor in the list", go: "a link", switch: "the switch Map/Governors", chip: "a line above the big button", tab: "the tabs", who: "a name", map: "the map", chart: "the small map", label: "a label on the map",
  town: "the towns at the top", back: "the back button", other: "something else", option: "a choice", own: "“In your own words”", unfold: "a line that opens", send: "Send", picture: "a picture", onward: "the button after the last card" };
const BOX = { order: "an order to a governor", say: "a message to a worker or advisor", ask: "a question for a scout", answer: "an answer to a card", comment: "a comment", job: "the job of an advisor", advisor: "a new advisor", found: "a new town", rename: "a new name" };
const CHOSE = { choice: "a choice", words: "own words", both: "a choice with own words", questions: "several questions", aside: "put aside", allow: "went to allow it", no: "No", done: "Done" };
const LINE = { down: "no connection", back: "the app restarted", away: "Paseo did not answer", full: "the disk was full", chart: "the page was too old" };
const KIND = { question: "Questions", plan: "Plans", permission: "Permissions", request: "Questions asked with a tool", report: "Reports", access: "Requests for access" };

const median = (all) => { const s = all.toSorted((a, b) => a - b), at = s.length >> 1; return s.length % 2 ? s[at] : (s[at - 1] + s[at]) / 2; };
const times = (n) => (n === 1 ? "once" : n + " times");
function time(ms) {
  if (ms < 9950) return (ms / 1000).toFixed(1) + " s";
  if (ms < 90_000) return Math.round(ms / 1000) + " s";
  return ms < 90 * 60_000 ? Math.round(ms / 60_000) + " min" : (ms / 3_600_000).toFixed(1) + " h";
}
/** "2 s (typical of 5, longest 9 s)". Without a case: "unknown (0)" */
const usual = (all) => (!all.length ? "unknown (0)" : all.length === 1 ? `${time(all[0])} (1 case)` : `${time(median(all))} (typical of ${all.length}, longest ${time(Math.max(...all))})`);
const groups = (notes, key) => [...Map.groupBy(notes, (it) => (typeof key === "function" ? key(it) : it[key]))].sort((a, b) => b[1].length - a[1].length);
const count = (notes, key, names = {}) => groups(notes, key).map(([name, some]) => `${names[name] ?? name ?? "unknown"} ${some.length}`).join(", ");
const msOf = (notes) => notes.map((it) => it.ms).filter(Number.isFinite);

/** @param notes as in the files, oldest first. Returns the lines of the report */
export function report(notes) {
  const of = (what, test = () => true) => notes.filter((it) => it.what === what && test(it)), out = [], say = (...lines) => out.push(...lines.filter(Boolean));

  // Which device an opening of the page was on, and for each stay on a screen how long it was in all. A stay is cut whenever the page is put away.
  const devices = new Map(), stays = [], now = new Map();
  for (const it of notes) {
    if (it.what === "open") devices.set(it.v, `${it.device}, ${it.app === "home" ? "from the home screen" : "in the browser"}`);
    if (it.what === "screen") stays.push(now.set(it.v, { screen: it.screen, way: it.way, ms: 0 }).get(it.v));
    if (it.what === "stay" && now.get(it.v)?.screen === it.screen) now.get(it.v).ms += it.ms;
  }
  const deviceOf = (it) => devices.get(it.v) ?? "unknown device";

  say("1. Opening");
  const opened = groups(of("open"), deviceOf);
  for (const [device, some] of opened) {
    const fresh = some.filter((it) => it.how === "new"), again = some.filter((it) => it.how === "back"), first = of("first", (it) => deviceOf(it) === device);
    say(`   On a ${device}:`, fresh.length > 0 && `     loaded anew: something usable after ${usual(msOf(fresh))}`, again.length > 0 && `     back after a minute or more: up to date after ${usual(msOf(again))}`,
      `     first tap on something after ${usual(msOf(first))}${first.length ? `, on: ${count(first, "on", BY)}` : ""}`);
  }
  if (!opened.length) say("   No opening was noted.");

  say("", "2. Screens (opened, how long, in all, and how he got there)");
  for (const [name, some] of groups(stays, "screen")) say(`   ${SCREENS[name]}: ${times(some.length)}` + (name === "held" ? "" : `, ${usual(msOf(some).filter(Boolean))}, in all ${time(some.reduce((sum, it) => sum + it.ms, 0))}. Way there: ${count(some, "way", BY)}`));
  say(`   Never opened: ${Object.entries(SCREENS).filter(([name]) => !stays.some((it) => it.screen === name)).map(([, title]) => title).join(", ") || "none"}`);

  say("", "3. Cards");
  const cards = notes.filter((it) => it.kind && ["card", "details", "chose", "undo", "later"].includes(it.what));
  for (const [kind, some] of groups(cards, "kind")) {
    const seen = new Set(some.filter((it) => it.what === "card").map((it) => it.card)), views = some.filter((it) => it.what === "card"), chosen = some.filter((it) => it.what === "chose"), n = (what) => some.filter((it) => it.what === what).length;
    const decided = new Set(chosen.map((it) => it.card));
    say(`   ${KIND[kind]}: ${kind === "access" ? "" : `${seen.size} really in view, `}in view for ${usual(msOf(views))} at a time`,
      chosen.length > 0 && `     decided ${times(chosen.length)}: ${count(chosen, "how", CHOSE)}`,
      chosen.length > 0 && `     from first in view until decided: ${usual(msOf(chosen))}`,
      chosen.length > 0 && `     Details opened before: ${chosen.filter((it) => it.details).length} of ${chosen.length}`,
      kind !== "access" && [...seen].some((id) => !decided.has(id)) && `     seen and not decided in this time: ${[...seen].filter((id) => !decided.has(id)).length} of ${seen.size}`,
      `     Undo ${n("undo")}, Later ${n("later")}`);
  }
  if (!cards.length) say("   No card was in view.");
  const held = of("held");
  if (held.length) say(`   Held back: ${count(held, "how", { pass: "let a worker read it", drop: "dropped" })}`);

  say("", "4. Where it stuck");
  const HOW = { nothing: "Taps where nothing is", off: "Taps on a button that was off", lost: "Taps on a button that did not react", moved: "Taps on a choice that did not count, because the page moved" };
  for (const [how, title] of Object.entries(HOW)) {
    const some = of("tap", (it) => it.how === how);
    say(`   ${title}: ${some.length}${some.length ? `. On: ${count(some, "screen", SCREENS)}${how === "nothing" || how === "moved" ? "" : `. Buttons: ${count(some, "on", BY)}`}` : ""}`);
  }
  const again = of("again"), errors = of("error"), warnings = of("warning"), faults = of("fault"), slow = of("slow"), asked = of("asked").reduce((sum, it) => sum + it.n, 0), wrote = of("wrote"), left = wrote.filter((it) => it.how === "left"), down = of("line");
  say(`   The same button three times or more in a row: ${times(again.length)}${again.length ? `. ${count(again, (it) => `${BY[it.on] ?? it.on} (${SCREENS[it.screen]})`)}` : ""}`,
    `   The server said no or nothing: ${errors.length}${errors.length ? `. ${count(errors, (it) => (it.code ? `${it.at} ${it.code}:` : "no answer:"))}` : ""}`,
    `   Red messages: ${warnings.length}${warnings.length ? `. On: ${count(warnings, "screen", SCREENS)}` : ""}`,
    `   Mistakes in the page: ${faults.length}${faults.length ? `. On: ${count(faults, "screen", SCREENS)}` : ""}`,
    `   Boxes left with something in them: ${left.length} of ${wrote.length} that he began to write in${left.length ? `. ${count(left, "box", BOX)}` : ""}`,
    `   Answers of the server that took more than a second: ${slow.length} of ${asked}${slow.length ? `, ${usual(msOf(slow))}. ${count(slow, "at")}` : ""}`,
    ...(down.length ? groups(down, "how").map(([how, some]) => `   Line lost (${LINE[how]}): ${times(some.length)}, for ${usual(msOf(some))}`) : ["   Line lost: 0 times"]));

  say("", "5. Dictation and uploads");
  const spoken = of("speech"), said = (...how) => spoken.filter((it) => how.includes(it.how)), files = of("upload"), sent = (how) => files.filter((it) => it.how === how);
  const begun = said("begun").length, ended = said("off", "blocked", "whole", "short", "lost").length;
  say(`   Dictation: begun ${times(begun)}${begun ? ` in ${count(said("begun"), "box", BOX)}` : ""}`,
    begun > 0 && `     spoken to the end ${said("whole").length}, for ${usual(msOf(said("whole")))}`,
    begun > 0 && `     broken off: called off ${said("off").length}, microphone blocked or missing ${said("blocked").length}, too short ${said("short").length}, microphone went away ${said("lost").length}, page closed ${Math.max(0, begun - ended)}`,
    begun > 0 && `     words in the box after ${usual(msOf(said("written")))}. Nothing heard ${said("nothing").length}, text too late ${said("late").length}`);
  const done = sent("done"), rates = done.filter((it) => it.ms > 0 && it.kb > 100).map((it) => it.kb / it.ms);
  say(`   Uploads: begun ${times(sent("begun").length)}`,
    files.length > 0 && `     finished ${done.length}, in ${usual(msOf(done))}${rates.length ? `, at ${median(rates).toFixed(1)} MB/s (typical of ${rates.length})` : ""}. Failed ${sent("failed").length}, taken off ${sent("removed").length}, not over when the page was closed ${Math.max(0, sent("begun").length - done.length - sent("failed").length - sent("removed").length)}`);
  return out;
}

/** The lines about the cards that the world keeps, and about the player's votes on them. None when there are none, or no world. */
function stored(home, days, now = Date.now()) {
  const file = join(home, "world.json"), { decisions = [], votes = [], towns = [] } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}, time = { from: now - days * DAY, now };
  return { cards: cardFigures(decisions, time), votes: voteFigures(votes, { ...time, towns }) };
}

/** The notes of the last so many days, oldest first. A line that was cut short is left out. */
export function notesIn(dir, days, now = Date.now()) {
  if (!existsSync(dir)) return [];
  const from = now - days * DAY, first = new Date(from).toISOString().slice(0, 10);
  return readdirSync(dir).filter((name) => FILE.test(name) && name.slice(0, 10) >= first).sort().flatMap((name) => readFileSync(join(dir, name), "utf8").split("\n").flatMap((line) => {
    try {
      const it = JSON.parse(line), { t, v, what, ...fields } = it;
      return t >= from && fits(what, fields) ? [it] : [];
    } catch {
      return [];
    }
  })).sort((a, b) => a.t - b.t);
}

if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2), days = args.length ? Number(args[1]) : 7;
  if (args.length && (args.length !== 2 || args[0] !== "--days" || !(days > 0))) {
    console.error("Usage: node usage-report.mjs [--days 7]");
    process.exit(1);
  }
  const home = resolve(process.env.CIV_HOME || join(homedir(), ".local/share/agent-civ/world")), dir = join(dirname(home), "usage"), notes = notesIn(dir, days), on = !existsSync(join(dir, "off"));
  const dates = new Set(notes.map((it) => new Date(it.t).toISOString().slice(0, 10)));
  console.log(`Usage of the last ${days} days: ${notes.length} notes on ${dates.size} days.${on ? "" : " The player has turned the notes off."}`);
  console.log("Behind each figure stands how many cases it comes from. Few cases say little.\n");
  if (notes.length) console.log(report(notes).join("\n"));
  const { cards, votes } = stored(home, days), section = (title, lines) => lines.length && console.log(["", title, ...lines.map((line) => "   " + line)].join("\n"));
  if (on) section("6. Cards, from what is stored", cards); // whoever turned the notes off wants no other count either
  section("7. Up or down, the player's votes on cards. The titles: node card-votes.mjs", votes); // a vote is given on purpose, so it counts in any case
}
