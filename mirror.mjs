// The same decisions in the player's feed at tinycloud.one, through the tinycloud CLI. The inbox works without any of this.
import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Refusal } from "./refusal.mjs";
import { linkIn } from "./public/hud/card-links.js";
import { looksLikeKey, withoutCopies } from "./public/hud/code-block.js";
import { laterUntil } from "./public/hud/life.js";
import { withoutFallback } from "./public/hud/standing.js";
import { shorten } from "./text.mjs";

const EVERY_MS = 60_000;
const REST_MS = 10 * 60_000; // when nobody has given the permission, or it has ended
const CLI_MS = 45_000;
const UNTIL_MS = 3_600_000; // how often to look how long the permission lasts
const PAGE = 100;
const KEEP_MS = 40 * 86_400_000; // longer than decisions are kept, so that no card is posted twice
const MAX_STRAY = 20;
const MAX_TEXT = 100_000; // the node takes 2 MB at a time, and lists all cards at once
const PRIORITY = { plan: 2, question: 3 };
const ENDED = ["AUTH_REQUIRED", "PERMISSION_DENIED", "GRANT_REVOKED", "GRANT_EXPIRED", "SESSION_EXPIRED"];
const PLACE = "Agent Civ"; // where the player answered, as the feed calls it
const INVALID = ["INVALID_CARD", "INVALID_INPUT", "SQL_REQUEST_TOO_LARGE"];

/**
 * What the map keeps to itself: a permission, a job proposal, several questions on one card, what a town asks that reads the words of
 * strangers (apart), and whatever looks as if it had a password or a key in it. All of it is answered on the map.
 */
export const isMapOnly = (d, apart) => d.kind === "permission" || Boolean(d.job || d.questions) || apart(d) ||
  [d.question, d.context, d.after, d.fallback, d.deadline?.consequence, ...d.options.map((o) => o.label)].some((text) => text && looksLikeKey(text));

/** What the CLI says when it fails: { error: { code } }, below whatever else it had to tell. */
function codeOf(stderr) {
  const at = stderr.lastIndexOf('{\n  "error"');
  try {
    return JSON.parse(stderr.slice(at < 0 ? 0 : at)).error.code;
  } catch {
    return undefined;
  }
}

/**
 * What switches the mirror on: feed.json next to the folder of a world, { profile, agent, world, cli? }. It is for that one
 * world. It is never in the world itself, because that is copied for trials and backups, and a copy must not speak in the
 * player's feed.
 */
export function feedSettings(home, log = console.error) {
  const dir = dirname(resolve(home)), file = join(dir, "feed.json");
  if (!existsSync(file)) return null;
  try {
    const { profile, agent, world, cli } = JSON.parse(readFileSync(file, "utf8"));
    if ([profile, agent].every((name) => typeof name === "string" && /^\w[\w-]{0,63}$/.test(name)) && typeof world === "string" && (cli === undefined || typeof cli === "string")) {
      if (existsSync(world) && realpathSync(world) === realpathSync(home)) return { profile, agent, cli, dir };
      log("mirror", file + " is for another world, so decisions stay here");
      return null;
    }
  } catch {
    // Said below.
  }
  log("mirror", file + " is damaged, so decisions stay here");
  return null;
}

/** Talks to the feed as one agent. dir: a folder for what other users of this machine must not read on a command line. */
export function openFeed({ cli = "tinycloud", profile, agent, dir }) {
  const run = (args) => new Promise((resolve, reject) => {
    execFile(cli, ["--profile", profile, "--json", "--no-diagnostic-logs", "--no-replication", ...args], { timeout: CLI_MS, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        const code = error.code === "ENOENT" ? "NO_CLI" : codeOf(stderr);
        // Its own message can hold the player's words, so it stays here.
        return reject(Object.assign(new Error(`tinycloud ${args[0]} ${args[1] ?? ""} failed: ${code ?? "no reason given"}`), { code }));
      }
      try {
        resolve(stdout && JSON.parse(stdout));
      } catch {
        reject(new Error(`tinycloud ${args[0]} ${args[1] ?? ""} gave no JSON`));
      }
    }).stdin.end();
  });
  async function withFile(command, content) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, randomUUID() + ".tmp"); // backups leave .tmp files out
    try {
      await writeFile(file, JSON.stringify(content), { mode: 0o600, flag: "wx" });
      return await run(["feed", command, "--agent", agent, "--file", file]);
    } finally {
      await rm(file, { force: true });
    }
  }
  return {
    publish: (card) => withFile("publish", card),
    record: (handling) => withFile("handling", handling),
    /** Takes back a question that nobody answered. The feed shows it as expired. */
    withdraw: (cardId) => run(["feed", "withdraw", "--agent", agent, "--card", cardId]),
    /** Closes a card that the player answered here: { choice, text, at }, one of the first two. When he has answered in the feed too, that stays there. */
    answered: (cardId, { choice, text, at }) => run(["feed", "answered", "--agent", agent, "--card", cardId, ...(choice ? ["--choice", choice] : ["--text", text]), "--where", PLACE, "--at", at]),
    cards: () => run(["feed", "list", "--agent", agent]),
    responses: (after) => run(["feed", "responses", "--agent", agent, "--after", String(after), "--limit", String(PAGE)]),
    /** Until when the permission lasts, by what this machine knows of it, in ms. Null: there is none. */
    until: async () => Date.parse((await run(["auth", "status"])).session?.expiresAt) || null,
    /** Whether this CLI can close a card as answered: 1.31.0 is the first. An older one prints another help, and exits with 0 as well. */
    canAnswer: () => new Promise((resolve, reject) => execFile(cli, ["feed", "answered", "--help"], { timeout: CLI_MS }, (error, stdout) =>
      error ? reject(Object.assign(new Error("tinycloud does not run"), { code: "NO_CLI" })) : resolve(/^Usage: tinycloud feed answered\b/m.test(stdout)))),
  };
}

const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
const whole = (text) => text.length > MAX_TEXT ? shorten(text, MAX_TEXT) + "\n\nThis is not all of it. The whole text is in Agent Civ." : text;
// A link to sign in with is made for the player alone, and others can read the feed. So it stays on the map, and so does any
// address that might be one.
const SIGN_IN = /[?#]|log-?in|sign-?(?:in|on|up)|auth|sso|device|delegat|activat|verif|confirm|invit|token|session|code|openkey/i;
const LINK = /\[([^[\]\n]{0,300})\]\(\s*<?([^\s<>()]{1,2000})[^\n)]{0,300}\)/g;
const ADDRESS = /(?:\bhttps?:\/\/|\b(?:[a-z\d-]{1,63}\.){1,5}[a-z]{2,20}(?::\d+)?\/)[^\s<>()\]"'`]{0,2000}/gi;
const CODE = /(?<![\w-])(?=[\d-]*[A-Z])[A-Z\d]{3,8}(?:-[A-Z\d]{3,8}){1,2}(?![\w-])|(?<=`)(?=\d*[A-Z])[A-Z\d]{6,12}(?=`)/g;
// The path of a picture on this machine says nothing there, and the feed could not show it.
const SHOWN = /!\[([^\]\n]{0,300})\]\((?:<[^<>\n]{1,1000}>|[^()\n]{1,1000})\)/g;
const onMap = (text) => text && withoutCopies(text, (name) => `(To copy, on the map: ${name})`).replace(SHOWN, (_, says) => `(a picture is on the map${says && ": " + says})`);
// The text after a named link is where the cards guide puts sign-in codes. Don't guess their format.
const isSignIn = ({ words, address, note }) => note !== null || SIGN_IN.test(address) || SIGN_IN.test(words) || /\b(?:approv|allow|(?:sign|log)[ -]?(?:in|on))/i.test(words);
/** A decision as others may read it: without pictures and texts to copy, without links to sign in with, and then without their codes. */
function forFeed(d) {
  let found = false;
  d = { ...d, context: onMap(d.context), after: onMap(d.after) };
  const leave = (words) => (found = true, words + "(the link is on the map)");
  const named = (text) => text?.split("\n").map((line) => {
    const link = linkIn(line);
    return link && isSignIn(link) ? /^\s*/.exec(line)[0] + "Link: " + leave("") : line;
  }).join("\n");
  const links = (text) => named(text)?.replace(LINK, (all, words, url) => (!url.startsWith("/") && SIGN_IN.test(url) ? leave(words && words + " ") : all)).replace(ADDRESS, (url) => (SIGN_IN.test(url) ? leave("") : url));
  const change = (d, how) => ({ ...d, question: how(d.question), context: how(d.context), fallback: how(d.fallback), after: how(d.after), deadline: d.deadline && { ...d.deadline, consequence: how(d.deadline.consequence) }, options: d.options.map((o) => ({ ...o, label: how(o.label) })) });
  const safe = change(d, links);
  return found ? change(safe, (text) => text?.replace(CODE, "(the code is on the map)")) : safe;
}
const quotedAfter = (after) => after ? whole(after).replace(/^/gm, "> ") : "";
/** Names what a decision came to say since it was asked: words after it, or a whole new version. */
const afterKey = (d) => d.after || d.changedAt ? createHash("sha256").update((d.after ?? "") + (d.changedAt ? "\0" + d.changedAt : "")).digest("hex") : null;

/** All that leaves this machine about a decision. docs/CONTRACT.md tells the player so: keep them the same. */
export function cardOf(d, cardId) {
  d = forFeed(d.fallback ? { ...d, context: withoutFallback(d) } : d);
  const suggested = d.options.find((o) => o.suggested), short = d.context.length <= 600;
  const due = d.deadline && `Answer by ${iso(d.deadline.at).slice(0, 16).replace("T", " ")} UTC: ${d.deadline.consequence}`;
  const choices = d.options.length ? d.options.map((o) => `- ${o.label}${o.suggested ? " (suggested)" : ""}`).join("\n") : "Answer in your own words.";
  return {
    cardId, revision: 1, issuanceId: cardId + "-r1", kind: "decision", needsResponse: true,
    title: shorten(d.question, 200), body: [(short ? d.context : shorten(d.context, 600)) || d.question, d.fallback && `Without an answer: ${d.fallback}`, due].filter(Boolean).join("\n\n"),
    ...(d.options.length && { choices: d.options.map(({ id, label }) => ({ id, label })) }),
    urgency: 5 - PRIORITY[d.kind], createdAt: iso(d.askedAt),
    payload: {
      render: "post", priority: PRIORITY[d.kind], project: d.town ?? d.from, agent: { kind: "agent-civ", job: shorten(d.from, 80) },
      summary: `${d.from} ${{ plan: "has a plan and waits for your approval.", question: "needs an answer from you." }[d.kind]}`,
      brief: {
        title: shorten(d.question, 200),
        markdown: [
          suggested && `## Recommendation\n${suggested.label}`,
          `## The options\n${choices}`,
          `## If you don't answer\n${[d.fallback ?? `It stays open, here and in Agent Civ, and ${d.from} waits.`, due].filter(Boolean).join("\n\n")}`,
          d.after && `## What ${d.from} wrote after that\n${quotedAfter(d.after)}`, // a quote, so that nothing in it hides the rest
          d.context && `## Background & details\n${whole(d.context)}`,
        ].filter(Boolean).join("\n\n"),
      },
    },
  };
}

/**
 * Keeps cards in the feed in step with the decisions here.
 *
 * @param {{feed:object, agent:string, store:object, now:()=>number, log:Function, everyMs?:number, inbox:{
 *   look:()=>Promise<void>, list:()=>object[], find:(id:string)=>object|undefined, fate:(messageId:string)=>{state:string, reason:string|null}|undefined,
 *   from:(decision:object)=>string, town:(decision:object)=>string|null, apart:(decision:object)=>boolean, took:(id:string, response:string)=>boolean,
 *   answer:(id:string, given:{option:string|null, text:string|null, change:boolean}, response:string)=>Promise<string>,
 *   late:(id:string, given:object, response:string)=>void, dismiss:(id:string)=>void,
 *   comment:(id:string, text:string, response:string)=>void, keep:()=>void}}} options
 * inbox is the game's side. apart: whether a decision stays here for who asks it. answer gives the message that carries it, and throws a Refusal when it cannot be taken. took:
 * whether an answer or a comment was dealt with before. keep writes what changed to the disk, or throws. All of them can be
 * asked the same twice.
 *
 * store is the folder of feed.json. The file there, one for each agent of the feed, holds how far the answers were read and
 * what became of each card. It is not in the world: a world that is put back must not send again what the player answered
 * before, and forgets which cards are its own. Everything is written down before it is done, and doing it again changes
 * nothing: a card and a record of what was done keep their ID and content, and the inbox knows which answers it has seen. So
 * a crash at any point only repeats a step.
 */
export function openMirror({ feed, agent, store, now, log, inbox, everyMs = EVERY_MS }) {
  const FILE = `feed-${agent}.json`;
  let kept = load(), state = "starting", since = now(), until = null, askedUntil = -Infinity;
  let timer = null, running = null, closed = false, again = false, checked = false;

  /** lost: nothing is known of what came before. An answer that is there already may have been passed on. */
  function load() {
    try {
      const saved = store.load(FILE);
      if (saved?.version === 1 && Number.isInteger(saved.after) && saved.cards && Array.isArray(saved.records) && Array.isArray(saved.stray)) return saved;
      if (saved !== undefined) throw Error();
    } catch {
      log("mirror", "could not be read and is kept as " + store.setAside(FILE)); // what the feed has tells the rest
    }
    return { version: 1, after: 0, lost: true, cards: {}, records: [], stray: [] };
  }
  function save() {
    for (const [id, card] of Object.entries(kept.cards))
      if (["withdrawn", "done"].includes(card.state) && now() - card.at > KEEP_MS) delete kept.cards[id];
    store.write(FILE, JSON.stringify(kept), { sure: true });
  }
  function mark(id, next, more = {}) {
    const { n = 1, obsolete = 0 } = kept.cards[id] ?? {};
    kept.cards[id] = { n, obsolete, state: next, at: now(), ...more };
    save();
  }
  const cardId = (id) => id + (kept.cards[id]?.n > 1 ? "-" + kept.cards[id].n : "");
  const decisionOf = (card) => card.replace(/-\d+$/, ""), numberOf = (card) => Number(/-(\d+)$/.exec(card)?.[1] ?? 1);

  // ---- Answers from the feed

  /** Notes what the feed should say about an answer. waits: a message whose fate decides what it says. */
  function record(r, phase, message = null, waits = null) {
    const { responseId, cardId, revision, issuanceId } = r;
    kept.records.push({
      waits, handling: { handlingId: `${responseId}-${phase}`, responseId, cardId, revision, issuanceId, phase, createdAt: iso(now()), ...(message && { detail: { message } }) },
    });
  }
  function stray(r, why) {
    kept.stray = [...kept.stray.filter((s) => s.id !== r.responseId), { id: r.responseId, at: Date.parse(r.createdAt) || now(), text: shorten(r.text ?? r.choiceId ?? "", 2000), why }].slice(-MAX_STRAY);
  }

  const mapOnly = (d) => Boolean(d) && isMapOnly(d, inbox.apart);
  async function take(r) {
    const known = inbox.find(decisionOf(r.cardId)), d = !mapOnly(known) && known, given = { option: r.choiceId ?? null, text: r.text?.trim() || null };
    if (!d) return stray(r, "It answers a card this app does not know any more");
    const tapped = r.kind === "message" ? r.payloadType : null, card = kept.cards[d.id], n = numberOf(r.cardId);
    if ((!r.payloadType && r.kind !== "message" || tapped === "feed.drop") && card &&
        (n <= card.obsolete || n === card.n && card.afterKey !== undefined && card.afterKey !== afterKey(d)) &&
        !inbox.took(d.id, r.responseId)) {
      record(r, "acknowledged");
      return record(r, "failed", "The governor added more after asking. Read the updated card and answer there.");
    }
    /** Nothing asks on this card now. When the decision is still open, it gets another one. If it has that already, that one goes on. */
    const finished = () => {
      if (n >= (card?.n ?? 1)) kept.cards[d.id] = { n, obsolete: card?.obsolete ?? 0, state: "done", at: now() };
    };
    if (tapped === "feed.drop" && d.state === "open") {
      inbox.dismiss(d.id);
      finished();
    }
    if (["feed.drop", "feed.snooze", "feed.acknowledge"].includes(tapped)) return record(r, "acknowledged");
    if (r.payloadType) return stray(r, tapped ? "It was not written about a decision" : "It was not given by you, but by a rule or something newer than this app");
    if (kept.lost && d.state === "open" && !inbox.took(d.id, r.responseId)) {
      if (r.kind === "message") return stray(r, "Agent Civ had lost track of the feed, and this may have been passed on before");
      record(r, "acknowledged");
      record(r, "failed", "Agent Civ had lost track of the feed, so it did not pass this on. Please answer again on the new card.");
      return finished();
    }
    if (r.kind === "message") {
      try {
        inbox.comment(d.id, r.text, r.responseId);
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        stray(r, error.message);
      }
      return record(r, "acknowledged");
    }
    const same = d.state === "answered" && d.answer.via !== "feed" && d.answer.option === given.option && d.answer.text === given.text;
    if (same) {
      record(r, "acknowledged");
      return record(r, "succeeded", "You had given the same answer in Agent Civ already.");
    }
    let messageId;
    try {
      messageId = await inbox.answer(d.id, { ...given, change: d.answer?.via === "feed" }, r.responseId);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error; // later
      record(r, "acknowledged");
      if (d.state === "open") {
        record(r, "failed", error.message + ".");
        return finished();
      }
      inbox.late(d.id, { ...given, at: Date.parse(r.createdAt) || now() }, r.responseId);
      // What was answered in Agent Civ stays there.
      return record(r, "failed", `This came too late and was not passed on. ${d.state !== "answered" ? error.message : d.answer.via === "feed" ? "It was answered already" : `Your answer in ${PLACE} counts`}.`);
    }
    record(r, "acknowledged");
    record(r, "succeeded", `Passed on to ${inbox.from(d)}.`, messageId);
    finished();
  }

  async function pull() {
    for (;;) {
      const page = await feed.responses(kept.after);
      for (const r of page.sort((a, b) => a.sequence - b.sequence)) {
        if (closed) return;
        const before = kept.records.length;
        try {
          await take(r);
          inbox.keep(); // before the feed is told that it was read
        } catch (error) {
          kept.records.length = before;
          throw error;
        }
        kept.after = r.sequence;
        save();
      }
      if (page.length < PAGE) break;
    }
    if (!kept.lost) return;
    delete kept.lost;
    save();
  }

  // ---- What the feed should show

  async function report() {
    for (const entry of [...kept.records]) {
      if (closed) return;
      if (entry.waits) {
        const fate = inbox.fate(entry.waits), failed = {
          dropped: "You took it back in Agent Civ before it had left.",
          refused: `It was not passed on. ${fate?.reason}.`,
          gone: "Agent Civ was set back before it had left, so nobody knows whether it was passed on.",
        }[fate?.state ?? "gone"];
        if (!failed && fate.state !== "delivered") continue;
        Object.assign(entry, { waits: null });
        entry.handling.createdAt = iso(now());
        if (failed) Object.assign(entry.handling, { phase: "failed", handlingId: entry.handling.responseId + "-failed", detail: { message: failed } });
        save();
      }
      await feed.record(entry.handling).catch((error) => {
        if (!INVALID.includes(error.code)) throw error;
        log("mirror", error.message); // the feed has another record of it, and that one stays
      });
      kept.records = kept.records.filter((e) => e !== entry);
      save();
    }
  }

  async function post(id) {
    if (closed) return;
    try {
      await feed.publish(kept.cards[id].card);
    } catch (error) {
      if (!INVALID.includes(error.code)) throw error;
      log("mirror", error.message);
      return mark(id, "refused");
    }
    mark(id, "posted", { afterKey: kept.cards[id].afterKey });
  }
  /** Closes a card. If its terms changed, responses to it are no longer answers to the current card. */
  async function closeCard(id, changed = false) {
    if (closed) return;
    const said = !changed && reported(id);
    try {
      if (said && await tell(id, said)) return mark(id, "done");
      await feed.withdraw(cardId(id));
    } catch (error) {
      if (error.code !== "NOT_FOUND") throw error; // it never got there
    }
    mark(id, "withdrawn", changed ? { obsolete: kept.cards[id].n } : {});
  }
  /**
   * What the feed hears of an answer given here, or null: then nobody has answered this very card. The player's own words stay here.
   * They can hold anything, whoever reads the feed would see them, and the CLI takes them on a command line only.
   */
  function reported(id) {
    const d = inbox.find(id), { option, text, via, at } = d?.state === "answered" && !mapOnly(d) ? d.answer : {};
    if (!via || via === "feed" || kept.cards[id].afterKey !== afterKey(d)) return null; // the choices on the card could be others
    return { ...(option ? { choice: option } : { text: via === "conversation" && !text ? "Settled in our conversation" : "In my own words, on the map" }), at: iso(at) };
  }
  /** Whether the card says now that it was answered. The feed refuses it for a card that the player has dropped there, for example. */
  async function tell(id, said) {
    try {
      await feed.answered(cardId(id), said);
      return true;
    } catch (error) {
      if (!INVALID.includes(error.code)) throw error;
      log("mirror", error.message);
      return (await feed.cards()).find((c) => c.cardId === cardId(id))?.needsResponse === false; // closed before, and it stays as it is
    }
  }

  async function push() {
    for (const d of inbox.list()) {
      let card = kept.cards[d.id];
      if (mapOnly(d) || laterUntil(d, now())) { // what the player has put off here does not ask there either. It gets another card then
        if (card && ["posting", "posted"].includes(card.state)) await closeCard(d.id);
        continue;
      }
      if (d.state === "open") {
        const key = afterKey(d);
        if (card && ["posting", "posted"].includes(card.state) && card.afterKey !== key) {
          await closeCard(d.id, true);
          card = kept.cards[d.id];
        }
        // A card that was withdrawn or answered cannot ask again. Another one can.
        if (!card || ["withdrawn", "done"].includes(card.state)) {
          const n = (card?.n ?? 0) + 1;
          mark(d.id, "posting", { n, afterKey: key, card: cardOf({ ...d, from: inbox.from(d), town: inbox.town(d) }, d.id + (n > 1 ? "-" + n : "")) });
        }
        if (kept.cards[d.id].state === "posting") await post(d.id);
      } else if (card && ["posting", "posted"].includes(card.state)) await closeCard(d.id);
    }
    for (const [id, card] of Object.entries(kept.cards)) if (["posting", "posted"].includes(card.state) && !inbox.find(id)) await closeCard(id);
  }

  /** Once after every start: what the feed has, for decisions of this world. Any other card there is not ours to touch. */
  async function tidy() {
    for (const { cardId, needsResponse, payload } of await feed.cards()) {
      const id = decisionOf(cardId), n = numberOf(cardId), card = kept.cards[id], d = inbox.find(id);
      // Cards posted before the after-text fingerprint was stored can still be compared with their rendered quote.
      const legacyKey = () => {
        const quote = payload?.brief?.markdown?.split("\n\n").find((part) => /^## What [^\n]+ wrote after that\n> /.test(part));
        return !d?.changedAt && (quote?.slice(quote.indexOf("\n") + 1) ?? "") === quotedAfter(d && forFeed(d).after) ? afterKey(d ?? {}) : "";
      };
      if (card ? n > card.n : d) mark(id, needsResponse ? "posted" : "withdrawn", { n, afterKey: legacyKey() });
      else if (card?.n === n && card.state === "posted") {
        if (!needsResponse) mark(id, "withdrawn");
        else if (card.afterKey === undefined) mark(id, "posted", { afterKey: legacyKey() });
      }
    }
  }

  async function round() {
    if (!checked) {
      if (!await feed.canAnswer()) throw Object.assign(new Error("tinycloud is too old"), { code: "OLD_CLI" });
    }
    if (state !== "ok" || now() - askedUntil > UNTIL_MS) [until, askedUntil] = [await feed.until() ?? until, now()];
    await inbox.look();
    if (!checked) await tidy();
    await pull(); // before anything is posted, so that the first answer to a new card is not taken for one from before
    checked = true;
    await push();
    await report();
  }

  function become(next, reason = null) {
    if (state === next) return;
    if (reason) log("mirror", reason);
    [state, since] = [next, now()];
  }
  function later(ms = ["ended", "old", "missing"].includes(state) ? Math.max(everyMs, Math.min(REST_MS, everyMs * 10)) : everyMs) {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(go, ms).unref();
  }
  /** One round from now on. */
  function go() {
    if (running) return running.then(go);
    if (closed) return Promise.resolve();
    clearTimeout(timer);
    running = round().then(() => become("ok"), (error) => {
      if (closed) return;
      const { code } = error;
      become(ENDED.includes(code) ? "ended" : code === "OLD_CLI" ? "old" : code === "NO_CLI" ? "missing" : "away", error.message);
    }).finally(() => {
      running = null;
      later(again && state === "ok" ? 0 : undefined);
      again = false;
    });
    return running;
  }

  return {
    start: () => later(0),
    /** Something changed here. The feed hears of it soon. */
    nudge() {
      if (state === "ok" || state === "starting") running ? (again = true) : later(Math.min(1000, everyMs));
    },
    go,
    card: (id) => ({ posting: "waiting", posted: "posted", refused: "refused", withdrawn: "withdrawn", done: "answered" })[kept.cards[id]?.state] ?? "waiting",
    view: () => ({ state, since, until, stray: kept.stray.map(({ id, at, text, why }) => ({ id, at, text, why })) }),
    unstray(id) {
      kept.stray = kept.stray.filter((s) => s.id !== id);
      save();
    },
    settled: async () => { await running; },
    close() {
      closed = true;
      clearTimeout(timer);
    },
  };
}
