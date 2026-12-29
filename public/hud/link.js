// The line to the server: what the page asks for and what it sends. When it asks for the state, news.js decides.
import {
  addressee,
  agentOf,
  demo,
  game,
  receive,
  render,
} from "./game.js";
import { keep } from "./keep.js";
import { draftFiles, returned, swapInDrafts } from "./drafts.js";
import { catchUp, createNews } from "./news.js";
import {
  createOutbox,
  isAnswer,
  isComment,
  isHeld,
  isStored,
  newId,
} from "./outbox.js";
import { createThin } from "./thin.js";
import { createUploads } from "./uploads.js";
import { HERE } from "./device.js";
import { noVault, vault } from "./vault.js";
import { lineIs, note, refused } from "./usage.js";
import { cleanAgain, forgetState, keepChat, keepNow, keepPage, keepState, keptChat, keptPage, keptState } from "./offline.js";
import { always, saveSoon, signOf, signOfPaper } from "./saving.js";
import { withFiles } from "/files.js";
import { isOurs, seen, ticket, whose } from "/copy.js";
import { attachSignIn, confirmSession, requireSignIn, signInNeeded } from "/signin.js";
import { unpack } from "/world.js";
import { toast } from "./ui.js";
import { sendPart } from "../upload-part.js";

const PATIENCE = 15_000, THIN_PATIENCE = 40_000; // without a word from the server. What is under way has the time that it needs
const GIVES = { "Content-Type": "application/json", "X-Civ-Map": "huge" };
let local = null;
let epoch = 0, fastUntil = 0, skew = null, tell, mapChanged = false;
let last = null; // the state as the server sent it last, with the times of this device. At the beginning it can be the one that the device kept
let less = []; // names of its parts from which something was left out on this device, so that they are asked for whole
let partly = null; // after the cards came first on a thin line: { at, names }, up to where and which parts
let first = false, starting = null; // sending before the state, and reading the copy before the first ask
let hadTicket = false, closingCopy = false;
const NAME = "thin-line"; // opening-assets.mjs reads it, too
const thin = createThin({ memory: { get: () => keep.get(NAME), set: (at) => (at === null ? keep.remove(NAME) : keep.set(NAME, at)) }, changed(is) {
  render();
  if (!is) document.dispatchEvent(new Event("civ:connected")), saveSoon();
} });
/** Whether the line is so slow that pictures wait for a tap. */
export const isThin = () => demo === null && thin.is();
const BACK_MS = 60_000; // a restart that takes longer than this is no restart any more
let left = null; // the app said that it restarts: { at, run }, run as in the mark of a state

const signInError = () => Object.assign(Error("Sign in to Agent Civ. Your unsent work will stay here."), { status: 401 });
/** Throws while nobody is signed in, so that nothing is asked in vain. */
export function mustBeSignedIn() {
  if (signInNeeded()) throw signInError();
}
export async function read(response) {
  if (!isOurs(response)) throw new TypeError("Something else than the app has answered"); // that is no connection
  if (response.status >= 400) refused(response.url, response.status);
  if (response.status === 401) {
    requireSignIn();
    throw signInError();
  }
  const type = response.headers.get("content-type") || "";
  const data = type.includes("json") ? await response.json() : null;
  if (!response.ok) throw Object.assign(Error(typeof data === "string" ? data : "The server could not do that (" + response.status + ")"), { status: response.status });
  return data;
}
/**
 * Gets something to its end, for `read`. It is given up when nothing has come for a while, and not when all of it takes long. The answer also
 * says after how long it began (wait).
 */
async function pull(address, { headers, signal } = {}) {
  const stop = new AbortController(), began = performance.now(), parts = [], give = () => stop.abort(signal.reason);
  let timer;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { thin.silent(); stop.abort(new DOMException("Nothing came", "TimeoutError")); }, isThin() ? THIN_PATIENCE : PATIENCE);
  };
  signal?.addEventListener("abort", give);
  try {
    if (signal?.aborted) give();
    heard();
    const response = await fetch(address, { headers, signal: stop.signal }), from = performance.now();
    const { status, ok, url, headers: said } = response, reader = response.body?.getReader();
    for (let it; reader && !(it = await reader.read()).done;) heard(), parts.push(it.value);
    if (ok && isOurs(response)) thin.ended(Number(said.get("content-length")), performance.now() - from, from - began);
    return { status, ok, url, headers: said, wait: from - began, json: async () => JSON.parse(await new Blob(parts).text()) };
  } catch (e) {
    throw stop.signal.aborted ? stop.signal.reason : e; // not every browser says why itself
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", give);
  }
}
const isUnanswered = (e) => e instanceof TypeError || e.name === "TimeoutError";
export function lost(e) {
  if (!isUnanswered(e)) return e;
  note("error", { code: 0 });
  return Error(game.restarts ? "The app is restarting. Try again in a moment." : isAway() ? "This needs a connection, and there is none right now." : "No answer from the server. Check the connection and try again.");
}
/** Whether there is no connection to the server, as far as this page knows. While it restarts, there will be one in a moment. */
export const isAway = () => local === null && game.line === "down" && !game.restarts;
/** For what would only fail, and slowly, on a line that is dead but does not say so. */
function mustBeThere() {
  if (isAway()) throw Error("This needs a connection, and there is none right now.");
}
const notHere = () => Error("This is not on this device. It needs a connection.");
const runOf = (state) => state?.at?.split(".")[0];
/** Whether the app is restarting. Until the next run answers, the line counts as down, so that nothing is sent in vain. */
function restarts(state) {
  if (left && (Date.now() - left.at > BACK_MS || (state && runOf(state) !== left.run))) left = null;
  return (game.restarts = Boolean(left));
}

/** Moves the times in a state, or in some parts of one. */
function shift(state, by) {
  if (state.turnAt) state.turnAt += by;
  const left = ({ waits }) => { for (const [it, when] of waits ? [[waits, "at"], ...waits.things.map((t) => [t, "since"])] : []) if (it[when]) it[when] += by; };
  const said = (agent) => {
    for (const when of ["reportAt", "lastAt", "saidAt"]) if (agent?.[when]) agent[when] += by;
    if (agent) left(agent);
  };
  const models = ({ away, stoppedBy, switches }) => {
    for (const [it, when] of [[stoppedBy, "since"], [away, "since"], [away, "until"], ...(switches ?? []).flatMap((one) => [[one, "at"], [one, "back"]])]) if (it?.[when]) it[when] += by;
  };
  for (const u of state.units ?? []) {
    u.movedAt += by;
    said(u.agent);
  }
  for (const f of state.finds ?? []) f.at += by;
  for (const t of state.trades ?? []) t.at += by;
  for (const c of state.cities ?? []) for (const [it, when] of [[c.link, "at"], [c.link, "tried"], [c.waiting, "since"], ...c.trips.map((t) => [t, "at"])]) if (it?.[when]) it[when] += by;
  for (const a of state.attention ?? []) for (const when of ["at", "goesOn"]) if (a[when]) a[when] += by;
  for (const m of state.messages ?? []) m.at += by;
  for (const d of state.decisions ?? []) {
    if (d.deadline) d.deadline.localAt = (d.deadline.localAt ?? d.deadline.at) + by;
    for (const [it, when] of [[d, "askedAt"], [d, "wroteAt"], [d, "reportedAt"], [d, "closedAt"], [d, "changedAt"], [d, "laterUntil"], ...[d.answer, d.earlier, ...d.late, ...(d.talk ?? []), ...(d.versions ?? [])].map((it) => [it, "at"])]) if (it?.[when]) it[when] += by;
  }
  for (const r of state.reports ?? []) for (const field of ["until", "doneAt", "rewordedAt"]) if (r[field] != null) r[field] += by;
  for (const r of state.research ?? []) for (const it of [r, ...r.talk]) it.at += by;
  for (const s of state.feed?.stray ?? []) s.at += by;
  for (const a of state.advisors ?? []) {
    said(a.agent);
    models(a);
    for (const [it, when] of [[a, "founded"], [a.failure, "at"], ...a.visits.flatMap((v) => ["askedAt", "startedAt", "endedAt", "toldAt"].map((w) => [v, w]))]) if (it?.[when]) it[when] += by;
  }
  if (state.chancellor) {
    said(state.chancellor.governor);
    models(state.chancellor);
    state.chancellor.founded += by;
    if (state.chancellor.failure) state.chancellor.failure.at += by;
    state.chancellor.handoverAsks?.about.forEach(left);
  }
  for (const town of state.towns ?? []) {
    town.founded += by;
    said(town.governor);
    models(town);
    for (const w of town.workers) {
      w.startedAt += by;
      said(w);
    }
    for (const i of town.improvements) i.at += by;
    town.handoverAsks?.about.forEach(left);
  }
}
/** The whole state, on this device's clock, which is what moving pieces are drawn by. The server sends only what is new to this page. */
function whole(got) {
  const sample = Date.now() - got.now, before = skew;
  if (skew === null || sample < skew - 250 || Math.abs(sample - skew) > 2000) skew = sample;
  shift(got, skew);
  const { partial, ...parts } = got, had = last && (got.since || partial || partly) && { ...last };
  if (!had) {
    [partly, less] = [null, []];
    return got;
  }
  shift(had, skew - before);
  if (partial) { // only the cards. The rest is still as it was
    const names = Object.keys(parts).filter((name) => !["at", "now", "since"].includes(name));
    partly = { at: got.at, names };
    less = less.filter((name) => !names.includes(name));
    return { ...had, ...parts, at: had.at };
  }
  // Another run of the server sends all of it, but the cards of a moment ago only when they have changed since.
  const state = got.since ? catchUp(had, got) : { ...Object.fromEntries(partly.names.map((name) => [name, had[name]])), ...got };
  partly = null;
  less = [];
  return state;
}

let chart = null, tiles;
/** The explored tiles, spelled out. The same list as before when it holds the same ones, so that nobody has to look at it again. */
function spell(explored) {
  if (typeof explored !== "string") return explored;
  if (explored !== chart) tiles = unpack((chart = explored));
  return tiles;
}

/** What the player wrote goes first when there is a line again: before the cards, and long before the rest. */
async function sendFirst(signal) {
  const answer = await pull("/api/state?brief", { signal }), it = await read(answer);
  if (!it?.brief || it.land !== last.land) return; // an older server, or another map. The whole state tells
  thin.began(answer.wait);
  if (adopting) await adopting;
  if (signal.aborted || signInNeeded()) return;
  hear("rest");
  first = true;
  try { await outbox.trust(it); } finally { first = false; }
}
/** Gets the state and shows it. Tells which one it is, null when the server does not say, or undefined when it did not answer. */
async function ask(given) {
  if (starting) await starting;
  if (given.aborted) return;
  const early = globalThis.civOpening;
  if (early) delete globalThis.civOpening;
  if (mapChanged || (!local && signInNeeded())) return early?.stop();
  let at = epoch;
  const stop = new AbortController();
  const giveUp = () => { stop.abort(); early?.stop(); };
  given.addEventListener("abort", giveUp);
  let state, omitTrades, asked = Date.now();
  const isBack = !local && last && game.line === "down" && !game.restarts; // as far as the page knows, there was no line
  try {
    if (local) state = local.state();
    else if (early && !last?.at && (state = await early.answer)) {
      asked = early.at;
      omitTrades = early.omitTrades;
    } else if (!stop.signal.aborted) {
      if (isBack && outbox.waiting()) {
        await sendFirst(stop.signal);
        at = epoch;
      }
      asked = Date.now();
      omitTrades = game.away && last?.trades === undefined;
      const trades = omitTrades ? "&trades=omit" : last && last.trades === undefined ? "&trades=all" : "";
      const cards = isBack && thin.is() && !partly ? "&only=cards" : partly ? "&cards=" + partly.at : "";
      const answer = await pull("/api/state?packed" + (last?.at ? "&since=" + last.at : "") + (less.length ? "&whole=" + less : "") + trades + cards, { signal: stop.signal });
      state = await read(answer);
      if (state.since || state.partial) thin.began(answer.wait); // else the server has looked at all of Paseo first
    }
    if (adopting && state) await adopting;
  } catch (e) {
    if (local) throw e;
    if (e.status !== 401 && !given.aborted) {
      game.failed = true;
      restarts();
      hear("down");
    }
    return;
  } finally {
    given.removeEventListener("abort", giveUp);
    early?.stop();
  }
  if (stop.signal.aborted || (!local && signInNeeded())) return;
  if (at !== epoch) return ask(given); // an order overtook this answer
  // Do not decode a chart from the wrong map, or send an order from a page that still shows the old ground.
  const { land } = state;
  if (!local && (land === undefined ? !state.since && !state.partial : game.world && land !== game.world.land)) {
    mapChanged = true;
    if (game.isKept) void forgetState(); // or the next page would begin with the old ground again
    outbox.hold();
    return hear("chart");
  }
  const isNews = !state.since || Object.keys(state).length > 3, isPart = Boolean(state.partial); // more than at, now and since
  if (!local) last = state = whole(state);
  state.explored = spell(state.explored);
  outbox.meet(state, asked);
  Object.assign(game, { asOf: asked, isKept: false, failed: false });
  if (!local) {
    seen();
    if (isNews && !isPart) keepState({ ...state, explored: chart ?? state.explored }, skew, () => game.asOf);
    confirmSession();
    saveSoon();
  }
  if (isNews) receive(state);
  if (isPart) {
    hear("rest");
    return ask(given);
  }
  hear(restarts(state) ? "down" : state.unsaved ? "full" : state.online ? "up" : "away");
  uploads.pump();
  if (outbox.waiting()) outbox.pump();
  if (omitTrades && !game.away && state.trades === undefined) return ask(given); // Map opened while an answer for Governors was in flight
  return state.at ?? null;
}
/** Opens the line on which the server says that there is something new. Ends when it does. */
async function listen(told, signal) {
  const response = await fetch("/api/news", { signal });
  if (!response.ok || !isOurs(response)) return void await read(response);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    const said = (rest + value).split("\n");
    rest = said.pop();
    for (const [what, at] of said.map((line) => JSON.parse(line))) {
      if (what === "at") told(at), game.asOf = Date.now();
      if (what !== "leaving") continue;
      left = { at: Date.now(), run: runOf(last) };
      restarts();
      hear("down");
    }
  }
}
const news = createNews({
  ask, listen, visible: () => !document.hidden, busy: () => outbox.waiting() || uploads.busy(),
  allowed: () => !mapChanged && (local !== null || !signInNeeded()), quick: () => local !== null || Date.now() < fastUntil && !thin.is(), thin: isThin,
});
const { poll } = news;
export function loadTrades() {
  if (last && last.trades === undefined) void poll();
}
function hear(line) {
  const news = game.line !== line;
  game.line = line;
  if (news && line === "down") game.restarts ? outbox.hold() : outbox.strand(); // nothing is tried in vain, so it can be taken back for certain
  if (line === "down" && closeExpiredCopy()) return;
  lineIs(line === "down" && game.restarts ? "back" : line === "rest" ? "up" : line);
  tell(line);
  if (news) render();
  if (news && !["down", "chart", "rest"].includes(line)) document.dispatchEvent(new Event("civ:connected"));
  if (news && line === "chart" && game.state) toast(game.said, { bad: true, connection: true }); // the bar may have no room for words
  if (news && isAway() && game.state && !game.away) toast(game.said, { connection: true });
}
/** Something the player wrote or picked has moved on. */
function moved() {
  render();
  news.plan();
}

/** Gives an order and resolves once the map shows its result. Messages to agents go through the outbox instead. */
export async function post(path, body = {}, patience, fromOutbox = false) {
  if (!local && signInNeeded()) throw signInError();
  if (mapChanged) throw Object.assign(Error("The map has changed. Reload the page before giving orders."), { status: 412 });
  mustBeThere();
  epoch++;
  const decision = /^(decision|held)\//.test(path);
  try {
    const result = local ? await local.post(path, body) : await send();
    epoch++;
    fastUntil = Date.now() + 20000;
    // The outbox holds the receipt until state catches up; a broken state request must not hold up the receipt.
    if (fromOutbox) {
      if (!first) void poll(); // never hold up a receipt waiting for a poll that itself waits for the outbox
    } else if (decision && !local && path !== "decision/later" && path !== "decision/now") void poll();
    else await poll();
    return result;
  } catch (e) {
    if (e.status === 409 && !first) { // things are not as this page thinks. Look first, so that what it says next is true
      epoch++;
      if (fromOutbox) void poll();
      else await poll();
    }
    throw lost(e);
  }
  async function send() {
    const json = JSON.stringify(body);
    // Browsers cap in-flight keepalive bodies at 64 KiB. Large answers still go through as ordinary requests.
    const keepalive = decision ? json.length <= 20_000 || (json.length <= 60_000 && new Blob([json]).size <= 60_000) : document.hidden;
    return read(await fetch("/api/" + path, { method: "POST", headers: GIVES,
      body: json, keepalive, signal: patience && AbortSignal.timeout(thin.is() ? Math.max(patience, 60_000) : patience) }));
  }
}
export const tooLate = (m) => toast(isHeld(m) ? "Your choice had already gone out" : isComment(m) ? `${addressee(m)} had your comment already` : isAnswer(m) ? `${addressee(m)} had your answer already. You can change it` : `What you wrote to ${addressee(m)} had already gone out`, { bad: true });
const HELD_MS = 80_000; // the server gives the check of feedback 70 s
export const outbox = createOutbox({
  isAway, keep, post: (path, body) => post(path, body, path === "held/decide" ? HELD_MS : 20000, true), changed: moved, late: tooLate,
  returned(m) {
    returned(m);
    uploads.pump();
  },
  answered: (m, answer) => document.dispatchEvent(new CustomEvent("held-answered", { detail: { m, answer } })),
  lane(m) {
    if (isHeld(m)) return m.path; // no message holds up a choice, and no choice a message
    const town = m.town && game.state?.towns.find((t) => t.id === m.town);
    return town && (m.path === "order" || town.governor.id === m.to || town.formerGovernors?.some((g) => g.id === m.to)) ? town.id : m.to;
  },
  fill(m) {
    const { body, files } = m;
    const placed = game.state && uploads.placed(files), field = "prompt" in body ? "prompt" : "question";
    if (!placed) return null;
    if (isComment(m)) return { ...body, text: withFiles(body.text, placed), ...(body.said && { said: { ...body.said, text: withFiles(body.said.text, placed) } }) };
    if (body.decisions) return { ...body, decisions: body.decisions.map((d) => ({ ...d, text: withFiles(d.text ?? "", placed) })) };
    return { ...body, [field]: withFiles(body[field], placed) };
  },
});

/** Asks about held-back feedback: "list" or "show". What comes back can be a stranger's text, so it is kept nowhere. */
export async function askHeld(what, body = {}) {
  if (local) return local.held[what](body);
  mustBeSignedIn();
  mustBeThere();
  try {
    return await read(await fetch("/api/held/" + what, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(HELD_MS) }));
  } catch (e) {
    throw lost(e);
  }
}

/** The conversation with a city state ("read"), or that the player has seen it ("seen"). What comes back can be a stranger's text, so it is kept nowhere. */
export async function askCity(what, body) {
  if (local) return local.cities[what](body);
  mustBeSignedIn();
  mustBeThere();
  try {
    return await read(await fetch("/api/cities/" + what, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(20000) }));
  } catch (e) {
    throw lost(e);
  }
}

/** Brings the drafts here and those on the server together, see draft-sync.js. last: the page goes away, and this has to get there all the same. */
export async function shareDrafts(body, last) {
  mustBeSignedIn();
  mustBeThere();
  if (game.line === "rest") throw Error("The map is still catching up.");
  const json = JSON.stringify(body);
  return read(await fetch("/api/drafts", { method: "POST", headers: { "Content-Type": "application/json" }, body: json,
    keepalive: last && new Blob([json]).size <= 60_000, signal: AbortSignal.timeout(20000) }));
}

const SILENCE = 30000; // a part that has not moved for this long is given up and tried again
const LONG = 600000; // the server reads all of a file for this
async function part(id, at, blob) {
  mustBeSignedIn();
  const line = new AbortController();
  let silence;
  function heard() {
    clearTimeout(silence);
    silence = setTimeout(() => line.abort(), SILENCE);
  }
  try {
    heard();
    // Browser activity keeps the request alive. It does not say how many bytes the server got.
    return await sendPart(`/api/upload?id=${id}&at=${at}`, blob, { signal: line.signal, activity: heard });
  } catch (error) {
    if (error.status !== 401) throw error;
    requireSignIn();
    throw signInError();
  } finally {
    clearTimeout(silence);
  }
}
/** Asks about a file, without the look at the map that follows an order. */
async function about(what, body, patience = 20000) {
  if (local) return local.upload[what](body);
  mustBeSignedIn();
  try {
    return await read(await fetch("/api/upload/" + what, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(patience) }));
  } catch (e) {
    throw lost(e);
  }
}
const progressed = new Set();
/** Calls back whenever more of a file has gone. */
export const onProgress = (fn) => progressed.add(fn);
export const uploads = createUploads({
  api: {
    start: (file) => about("start", file),
    part: (...all) => (local ? local.upload.part : part)(...all),
    sum: (id) => about("sum", { id }, LONG),
    finish: (id, sum) => about("finish", { id, sum }, LONG),
    drop: (id) => about("drop", { id }),
  },
  vault: demo === null ? vault : noVault, newId, by: HERE,
  wanted: () => [...draftFiles(), ...outbox.all().flatMap((m) => m.files ?? [])],
  swap(file, other) {
    swapInDrafts(file, other);
    outbox.swap(file, other);
  },
  changed() {
    moved();
    if (outbox.waiting()) outbox.pump();
  },
  moved: (file) => progressed.forEach((fn) => fn(file)),
});
/** Where a picture that an agent shows on a card can be seen. */
export const shownAt = ({ id, url }, small = false) => url ?? `/api/shown?${small ? "small&" : ""}id=${id}`;
/** Where a picture that was sent can be seen. */
export const pictureAt = (id) => (local ? local.upload.picture(id) : "/api/picture?id=" + id);

/** What is too long for the state. This device keeps it, and has it without a connection. */
export async function fetched(path, id) {
  if (local) return local[path](id);
  const name = path + "/" + id;
  if (!isAway()) try {
    const owner = whose(), got = await read(await pull(`/api/${path}?id=${encodeURIComponent(id)}`));
    if (owner) void keepPage(name, got, { sign: signOfPaper(name), owner });
    return got;
  } catch (e) {
    const kept = isUnanswered(e) && !game.restarts && await keptPage(name);
    if (!kept) throw lost(e);
    return kept;
  }
  const kept = await keptPage(name);
  if (!kept) throw notHere();
  return kept;
}
let latest = {}; // the conversation that was read last, and its mark. It is asked for again and again while its agent works
const here = (said) => said.map((m) => (m.at ? { ...m, at: m.at + (skew ?? 0) } : m));
/** Asks for a conversation: { mark, said, more }, or null when it is still the one with that mark. */
export async function askChat(id, known) {
  const response = await pull("/api/activity?id=" + encodeURIComponent(id), { headers: known ? { "If-None-Match": known } : {} });
  if (response.status === 304 && isOurs(response)) return null;
  const said = here(await read(response));
  return { mark: response.headers.get("etag"), said, more: response.headers.get("x-civ-older") === "1" };
}
/**
 * What was said with an agent last: { said, more, asOf? }. The same list as before when nothing was added. more: whether there is something before it.
 * asOf: there is no connection, and this is what the device has kept, from then.
 */
export async function activity(id) {
  if (local) return { said: await local.activity(id), more: false };
  if (!isAway() && game.line !== "rest") try {
    const sign = signOf(id), owner = whose(), got = await askChat(id, latest.id === id && latest.mark);
    if (got) latest = { id, ...got, owner };
    void keepChat(id, { ...latest, sign, opened: true }, always);
    return latest;
  } catch (e) {
    const kept = isUnanswered(e) && !game.restarts && await keptChat(id);
    if (!kept) throw lost(e);
    return kept;
  }
  const kept = await keptChat(id);
  if (!kept) throw notHere();
  return kept;
}
/** The same from this device alone, while the server takes its time. Null when it is not here. */
export const activityHere = (id) => (local ? null : keptChat(id, true));

// ---- For times without a connection
/** Before the first answer of the server counts: which answers of this device were given without a connection. A page before this one may not have noted it. */
let adopting = null;
async function adopt() {
  const leave = ticket();
  if (leave) outbox.adopt(Math.max(leave.at, (await keptState())?.asOf ?? 0));
  adopting = null;
}
const SLOW_MS = 2000; // so long the server has to answer, before the page shows what this device has kept
/** Shows the last state that this device has, unless the server answers first. asked: resolves when it has, or when it did not. Without that it is shown at once. */
async function showKept(asked) {
  const key = ticket()?.key, kept = key ? keptState() : null;
  if (asked) await Promise.race([asked, new Promise((go) => setTimeout(go, SLOW_MS))]);
  const it = !last && await kept;
  if (!it || last || signInNeeded() || ticket()?.key !== key) return asked;
  try {
    const state = { ...it.state, explored: spell(it.state.explored) };
    skew = it.skew; // the times in it are of this device's clock then
    Object.assign(game, { asOf: it.asOf, isKept: true, line: "down" });
    receive(state);
    [last, less] = [state, it.less];
  } catch { // what is damaged must not stand in the way the next time
    void forgetState();
    return asked;
  }
  hear("down");
}
/** What was said before a message, or before a page that came from here: { messages, before, whole }, see paseo-history.mjs. */
export async function earlier(id, before) {
  if (isAway()) throw Error("Earlier messages are not on this device. They need a connection.");
  try {
    const got = await read(await pull(`/api/activity?id=${encodeURIComponent(id)}&before=${encodeURIComponent(before)}`));
    return { ...got, messages: here(got.messages) };
  } catch (e) {
    throw lost(e);
  }
}
/** What a scout wrote: { text }. */
export const notes = (id) => fetched("notes", id);
/** All of a research report: { text, pictures }. */
export const finding = (id) => fetched("research", id);
/** What a check of rules found: { findings, tried, notChecked, model }. */
export const findings = (id) => fetched("check", id);
/** What is too long for the state about an advisor: { job, skills, reports, letters, history }. */
export async function records(id) {
  const found = await fetched("advisor", id);
  for (const it of [...found.letters, ...found.history]) it.at += skew ?? 0;
  return found;
}

/** Reads exactly the version shown on the advisor's page. */
export async function advisorTool(id, name, version) {
  try {
    return await read(await pull(`/api/advisor/tool?${new URLSearchParams({ id, name, version })}`));
  } catch (e) {
    throw lost(e);
  }
}

/** What is too long for the state about the chancellor: { profile, memories }. */
export const chancellorPapers = () => fetched("chancellor", "");
/** What he directed, newest first: [{ n, at, by, text, to:[{ id, name, town, state, at, why, answer, answeredAt }] }]. */
export async function directions() {
  const all = await fetched("directions", "");
  for (const d of all) for (const [it, when] of [[d, "at"], ...d.to.flatMap((t) => [[t, "at"], [t, "answeredAt"]])]) if (it[when]) it[when] += skew ?? 0;
  return all;
}

/** Text for 16 kHz mono samples (Int16Array). */
export async function transcribe(pcm) {
  const headers = { "Content-Type": "application/octet-stream" };
  while (true) {
    if (signInNeeded()) await requireSignIn();
    try {
      return (await read(await fetch("/api/transcribe", { method: "POST", headers, body: pcm, signal: AbortSignal.timeout(120000) }))).text;
    } catch (e) {
      if (e.status !== 401) throw lost(e);
    }
  }
}
/** The https address of this server, or null when it has none. */
export const secureAddress = async () => (await read(await fetch("/api/secure", { signal: AbortSignal.timeout(5000) }))).url;
/** Gives the server something for this page at its other address, which collects it there, once. */
export const handOver = async (what) => (await read(await fetch("/api/carry", { method: "POST", headers: GIVES, body: JSON.stringify(what), signal: AbortSignal.timeout(5000) }))).id;
export const collect = async (id) => read(await fetch("/api/carry?id=" + encodeURIComponent(id), { signal: AbortSignal.timeout(20000) }));

/** A tab may have gone to sleep before the line went down. Its online ticket counts, too. */
function closeExpiredCopy() {
  if (closingCopy) return true;
  if (local) return false;
  const leave = ticket();
  hadTicket ||= Boolean(leave);
  if (leave || !game.state || !(hadTicket || game.isKept) || !isAway()) return false;
  closingCopy = true;
  document.body.classList.add("access-refused");
  location.reload();
  return true;
}

/** @param onStatus called with what game.line is */
export async function connect(onStatus) {
  tell = onStatus;
  if (demo !== null) local = (await import("./demo-rules.js")).demoServer(game.world, demo === "new");
  else {
    hadTicket = Boolean(ticket());
    attachSignIn(poll);
  }
  outbox.hold(); // nothing goes out before the server has shown which map it has
  if (!local && (thin.is() || outbox.waiting())) starting = showKept();
  function leave() {
    outbox.release();
    news.sleep();
    if (!local) keepNow();
  }
  const wake = () => { if (!closeExpiredCopy()) news.wake(); };
  document.addEventListener("visibilitychange", () => (document.hidden ? leave() : wake()));
  addEventListener("pagehide", leave);
  for (const event of ["pageshow", "focus"]) addEventListener(event, wake);
  addEventListener("online", () => news.renew());
  addEventListener("pointerdown", () => { if (isAway()) news.nudge(); }, { passive: true, capture: true });
  // What the page says of time goes on while nothing is new: how long ago something was, or whether it can still be undone.
  document.addEventListener("civ:signin-required", () => { if (game.isKept) location.reload(); }); // refused, after what this device had was shown: the page comes back without it
  // The copy can be read for three days, also on a page that stays open that long.
  if (!local) setInterval(() => {
    if (!document.hidden && !closeExpiredCopy()) render();
  }, 3000);
  // Show another tab's Undo right away. On removal, ask the server what became of it.
  addEventListener("storage", (e) => { if (isStored(e.key)) e.newValue ? render() : poll(); });
  if (!local) adopting = adopt().catch(() => {});
  // The first state and the chat that is open can be here before that.
  let owner = null;
  document.addEventListener("civ:admitted", () => {
    hadTicket ||= Boolean(ticket());
    if (owner && owner !== whose()) { // another session than the one that all of this came with, so it is asked for anew
      epoch++; // what is under way is asked for again
      [last, less, partly] = [null, [], null];
      latest = {};
      void poll();
    }
    owner = whose();
    void cleanAgain();
    keepNow();
    latest.owner ??= owner;
    if (latest.id) void keepChat(latest.id, { ...latest, sign: signOf(latest.id), opened: true }, always);
    saveSoon();
  });
  if (starting) await starting;
  starting = null;
  const asked = poll();
  if (!game.isKept) await (local ? asked : showKept(asked));
}
