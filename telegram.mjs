// One owner, one bot, one chancellor. No webhook, no public listener, and nothing in a world backup.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Refusal, refuse } from "./refusal.mjs";
import { openStore } from "./store.mjs";
import { isPressing, isSettled, noticeText, standing } from "./telegram-notices.mjs";
import { hint, relayText, telegramChunks, telegramReplies } from "./telegram-text.mjs";

const TOKEN = "bot-token", LINE = "line.json", USED = "used-updates.json";
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, PAIR_MS = 5 * MINUTE;
const NOTICES = 10, URGENT = 3; // messages in an hour: about cards, and those that the chancellor calls urgent
const KEPT = 40 * DAY; // how long a card counts as told that is not there any more. Longer than the map keeps cards
const URGENT_KEPT = 20;
const TOKEN_FORM = /^\d{5,20}:[A-Za-z0-9_-]{30,80}$/;
const CODE = /^\/start ([A-Za-z0-9_-]{43})$/;
const newId = () => randomBytes(16).toString("hex");
const hash = (text) => createHash("sha256").update(text).digest("hex");
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const WHY = {
  conflict: "Another program is reading this bot. Stop that program or use a different bot, then check again.",
  webhook: "This bot has a webhook. Stop the other program yourself or use a different bot. The map has not changed the webhook.",
  token: "Telegram rejected the token. Switch off, replace the token in TinyCloud Secrets, and approve a fresh read.",
  network: "Telegram could not be reached. The map will try again.",
  slow: "Telegram asked the map to wait. It will try again when that wait ends.",
  message: "Telegram refused a reply. It is still on the map.",
  disk: "The map could not save the Telegram line. Check its disk.",
  crowded: "At least 100 updates are waiting. Telegram cannot show the rest without removing updates. No waiting code was accepted; use a new pairing link.",
  ambiguous: "Two Telegram accounts sent the waiting code. Neither was paired; use a new pairing link.",
  owner: "The map owner changed or protection was lifted. The Telegram line ended.",
  office: "The chancellor changed or left office. The Telegram line ended.",
};
class TelegramError extends Error {
  constructor(kind, delay = 0) { super(WHY[kind]); this.kind = kind; this.delay = delay; }
}

/** Only these explicit calls ever carry a token. Do not retain response errors, URLs, or fetch exceptions. */
async function call(fetch, token, method, body, signal, ms = 10_000) {
  let response, envelope;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]),
    });
    envelope = await response.json();
  } catch { /* use only the HTTP status when Telegram did not send JSON */ }
  if (response?.ok && envelope?.ok === true) return envelope.result;
  const status = envelope?.error_code ?? response?.status;
  if (status === 401 || status === 404) throw new TelegramError("token");
  if (status === 409) throw new TelegramError("conflict");
  if (status === 429) throw new TelegramError("slow", positive(envelope?.parameters?.retry_after) ? envelope.parameters.retry_after * 1000 : MINUTE);
  if (method === "sendMessage" && (status === 400 || status === 403)) throw new TelegramError("message");
  throw new TelegramError("network");
}

const foldCode = (text) => text.replace(/[\s-]+/g, "").toUpperCase();

function ownMessage(update) {
  const m = update.message;
  if (!m || m.chat?.type !== "private" || !positive(m.from?.id) || m.chat.id !== m.from.id || m.from.is_bot !== false ||
    m.forward_origin || m.forward_from || m.forward_from_chat || m.forward_sender_name || m.forward_date || m.is_automatic_forward || m.sender_chat || m.via_bot || m.business_connection_id ||
    !positive(m.message_id) || !positive(m.date) || typeof m.text !== "string" || !m.text.trim() || m.text.includes("\0") || m.text.length > 8192) return null;
  return m;
}

const candidateOf = (m, update, offset) => ({
  update, lastMessage: m.message_id, offset, expires: m.date * 1000 + DAY,
  person: { id: m.from.id, name: [m.from.first_name, m.from.last_name].filter((s) => typeof s === "string").join(" ").replace(/[\p{C}\u2028\u2029]/gu, "").slice(0, 130),
    username: /^[a-z\d_]{1,32}$/i.test(m.from.username ?? "") ? m.from.username : null, at: m.date * 1000 },
});

/**
 * owner and office are read again before handling an update, (re)sending to Paseo, or sending to Telegram.
 * cards: the open cards and requests, [{ id, known, deadline, before, words }]. known: the player has dealt with it. before: the IDs of those
 * that it took the place of. words: what may be said of it, see telegram-notices.mjs. here: whether the player looks at the map, see `standing` there.
 */
export function openTelegram({ home, owner, office, take, readToken, delivered = () => true, cards = () => [], here = () => ({ open: false, shown: () => false, opened: -Infinity }), log = () => {},
  now = Date.now, fetch = globalThis.fetch, everyMs = 1000, pollingSeconds = 20 }) {
  const dir = home + ".telegram";
  let store, line, credential, failed, timer, stopped = false, verified = false, used = [];
  let unsaved = false; // what happened stands in `line` alone, because the disk did not take it
  let read, send, setup, preview, abort = new AbortController();
  const dirReady = () => {
    store ??= openStore(dir);
    const info = lstatSync(dir);
    if (!info.isDirectory() || (info.mode & 0o077)) throw new TelegramError("disk");
    return store;
  };
  function replace(next) {
    if (unsaved) { // if this write succeeds, the disk works again, and nothing is left of its trouble
      const well = (it) => (it?.disk ? null : it);
      next = { ...next, last: next.last?.kind === "disk" ? null : next.last, reading: well(next.reading), sending: well(next.sending) };
    }
    // again: the text can be what is on disk already, and only a write tells whether the disk works
    try { dirReady().write(LINE, JSON.stringify(next), { sure: true, again: unsaved }); } catch { throw new TelegramError("disk"); }
    line = next;
    if (unsaved && failed?.kind === "disk") failed = null;
    unsaved = false;
  }
  /** For what has happened already, such as a message that Telegram has taken: it counts for this run of the app also when the disk is full. */
  function keep(next) {
    try { replace(next); } catch {
      line = next;
      unsaved = true;
    }
    return !unsaved;
  }
  function clear(kind) {
    abort.abort();
    abort = new AbortController();
    verified = false;
    const spent = line?.spent;
    preview = credential = line = null; // stop immediately, even if unlink fails
    unsaved = false;
    failed = kind ? { kind, at: now() } : null;
    if (!existsSync(dir)) return;
    try {
      const disk = dirReady();
      if (spent?.until > now()) {
        used = [...used.filter((it) => it.until > now() && it.bot !== spent.bot), spent];
        disk.write(USED, JSON.stringify(used), { sure: true });
      }
      for (const name of [TOKEN, TOKEN + ".tmp", LINE, LINE + ".tmp"]) rmSync(join(dir, name), { force: true });
      const fd = openSync(dir, "r");
      try { fsyncSync(fd); } finally { closeSync(fd); }
    } catch { failed = { kind: "disk", at: now() }; throw new TelegramError("disk"); }
  }
  try {
    if (existsSync(dir)) {
      const files = dirReady();
      used = (files.load(USED) ?? []).filter((it) => it.until > now());
      const path = join(dir, TOKEN);
      if (existsSync(path)) {
        const info = lstatSync(path);
        if (!info.isFile() || (info.mode & 0o077) || info.nlink !== 1) throw new TelegramError("disk");
        credential = files.load(TOKEN);
      }
      line = files.load(LINE);
      if (!credential || !line?.id || credential.id !== line.id || !TOKEN_FORM.test(credential.token) || !line.bot || !Array.isArray(line.pending) || !Array.isArray(line.out)) clear();
      else if (line.pending.some((p) => typeof p === "string") || line.review && !positive(line.review.update)) {
        replace({ ...line, pending: line.pending.map((p) => typeof p === "string" ? { mark: p } : p),
          review: positive(line.review?.update) ? line.review : null });
      }
    }
  } catch {
    try { clear("disk"); } catch { /* remains off */ }
  }

  function current() {
    if (!line || stopped) return false;
    let address;
    try { address = owner(); } catch { return false; } // cannot prove who it is right now
    const role = office();
    const ended = address !== line.owner ? "owner" : role?.id !== line.agent ? "office" : null;
    if (ended) {
      try { clear(ended); } catch { /* remains off */ }
      return false;
    }
    return true;
  }
  const works = (id) => current() && line.id === id;
  function problem(error, side) {
    const kind = error instanceof TelegramError ? error.kind : "disk";
    failed = { kind, at: now(), side };
    if (!line) return;
    const blocked = ["conflict", "webhook", "token"].includes(kind), disk = kind === "disk", before = line[side];
    if (disk && error instanceof TelegramError) unsaved = true; // it was the line that could not be saved. Any other error comes from what the map does with a message
    const attempts = before && Boolean(before.disk) === disk ? before.tries + 1 : 1;
    const delay = Math.max(error.delay ?? 0, Math.min(5 * MINUTE, 2000 * 2 ** Math.min(attempts - 1, 8)));
    if (!keep({ ...line, last: failed, ...(blocked && { blocked: kind, pair: null }), [side]: { tries: attempts, at: now() + delay, ...(disk && { disk }) } })) failed = { kind: "disk", at: now(), side };
    if (blocked) {
      verified = false;
      abort.abort();
      abort = new AbortController();
    }
  }
  function recovered(side) {
    const onThisSide = (it) => ["network", "slow", "disk"].includes(it?.kind) && (it.side ?? side) === side;
    if (onThisSide(failed)) failed = null;
    return onThisSide(line.last) ? null : line.last;
  }
  async function check(token, signal) {
    const bot = await call(fetch, token, "getMe", {}, signal);
    if (bot?.is_bot !== true || !positive(bot.id) || !/^[a-z\d_]{5,32}$/i.test(bot.username ?? "") || typeof bot.first_name !== "string") throw new TelegramError("token");
    const webhook = await call(fetch, token, "getWebhookInfo", {}, signal);
    if (typeof webhook?.url !== "string") throw new TelegramError("network");
    return { bot: { id: bot.id, username: bot.username, name: bot.first_name.slice(0, 100) }, webhook: Boolean(webhook.url) };
  }
  async function waiting(token, signal, code, bot, known) {
    // No offset: neither checking the code nor displaying an account acknowledges an update.
    const list = await call(fetch, token, "getUpdates", { timeout: 0, limit: 100 }, signal);
    if (!Array.isArray(list)) throw new TelegramError("network");
    if (list.length >= 100) return { kind: "crowded" };
    const since = now() - DAY, usedThrough = used.find((it) => it.bot === bot && it.until > now())?.through ?? 0;
    const valid = list.flatMap((u) => {
      const m = ownMessage(u);
      return m && positive(u.update_id) && u.update_id > usedThrough && m.date * 1000 > since ? [{ m, update: u.update_id }] : [];
    });
    if (known) {
      // The unacknowledged original is the only copy of the code used for this second check.
      const original = valid.find(({ m, update }) => update === known.update && m.from.id === known.person.id && m.message_id === known.lastMessage);
      if (!original) return {};
      code = foldCode(original.m.text);
    }
    if (!code) return {};
    let selected;
    for (const item of valid) {
      if (foldCode(item.m.text) !== code) continue;
      if (selected && item.m.from.id !== selected.m.from.id) return { kind: "ambiguous" };
      selected = item;
    }
    if (!selected) return {};
    return candidateOf(selected.m, selected.update, Math.max(...list.map((u) => positive(u.update_id) ? u.update_id : 0)) + 1);
  }
  function view() {
    current();
    const last = failed ?? line?.last;
    return { state: line?.blocked ? "blocked" : line?.chat ? "on" : line?.review?.expires > now() ? "review" : line?.pair?.until > now() ? "pairing" : line ? "ready" : "off",
      bot: line?.bot ?? last?.bot ?? null, since: line?.since ?? null,
      ...(last && { problem: WHY[last.kind], problemAt: last.at }), canSetUp: Boolean(office()?.id),
      hasToken: Boolean(line) || last?.kind === "disk" && existsSync(join(dir, TOKEN)),
      ...(line?.chat && { notices: line.notices?.on !== false }),
    };
  }
  async function configure(action, { alive, origin, consent, code, botId, review, on }) {
    if (stopped) refuse("The map is restarting", 503);
    if (action === "status") return { ...view(), ...(line?.review?.expires > now() && { candidate: line.review.person, review: line.review.id }) };
    if (action === "off") {
      try { clear(); } catch { refuse(WHY.disk, 507); }
      return view();
    }
    if (action === "notices") {
      if (!current() || !line.chat) refuse("Telegram is not connected", 409);
      // Whoever switches this stands before the cards that are open now, so they are no news. What still waits to go out goes now.
      const known = on && Object.fromEntries(cards().map((it) => [it.id, now()]));
      if (on !== (line.notices?.on !== false)) try {
        replace({ ...line, notices: { on, sent: line.notices?.sent, ...(known && { said: known }) }, out: line.out.filter((entry) => !entry.cards) });
      } catch { refuse(WHY.disk, 507); }
      return view();
    }
    if (setup) refuse("The map is already checking the bot", 409);
    current();
    const address = owner(), role = office();
    if (!address || !role?.id || role.handover) refuse("Wait until the chancellor is in office and the map is protected", 409);
    const inspecting = action === "preview" || action === "connect";
    if (!consent && action !== "preview") refuse("Read how the map keeps the token before continuing", 400);
    if (inspecting && line) refuse("Switch off this bot before using a different token", 409);
    if (!inspecting && (!line || line.chat && action !== "retry")) refuse("This bot cannot be paired now", 409);
    if (["yes", "no"].includes(action) && (typeof review !== "string" || review !== line?.review?.id || line.review.expires <= now()))
      refuse("That waiting code is no longer available. Use a new pairing link", 409);
    if (action === "pair" && line?.review?.expires > now()) refuse("Confirm or decline the waiting account first", 409);
    if (action === "no") {
      replace({ ...line, review: null });
      return view();
    }
    if (code !== undefined && (action !== "connect" || typeof code !== "string" || code.length > 160 || code.includes("\0"))) refuse("Type the code you sent, or leave it blank");
    let waitingCode = action === "connect" && foldCode(code ?? "");
    // Do not retain the code in any state, including the account review shown after this request.
    code = undefined;
    const signal = abort.signal;
    if (preview && (preview.address !== address || preview.agent !== role.id || preview.origin !== origin || preview.until <= now() || !preview.approved.alive())) preview = null;
    setup = (async () => {
      const active = () => !stopped && !signal.aborted && alive() && owner() === address && office()?.id === role.id && !office().handover;
      let bot;
      try {
        if (action === "preview" && preview) return { bot: preview.bot };
        const approved = inspecting ? preview?.approved ?? await readToken() : null;
        if (inspecting && !approved) {
          if (action === "preview") return { needsApproval: true };
          refuse("Approve the bot token in Your decisions first", 409);
        }
        const token = approved ? approved.value : credential.token;
        if (!active()) refuse("The map or your session changed. Try again", 409);
        if (!TOKEN_FORM.test(token)) throw new TelegramError("token");
        const checked = await check(token, signal);
        bot = checked.bot;
        if (!active()) refuse("The map or your session changed. Try again", 409);
        if (checked.webhook) throw new TelegramError("webhook");
        if (action === "preview") {
          preview = { address, agent: role.id, origin, approved, bot, until: now() + PAIR_MS };
          failed = null;
          return { bot };
        }
        if (action === "connect") {
          const expected = botId ?? preview?.bot.id;
          preview = null;
          if (expected !== undefined && bot.id !== expected) refuse("The bot changed. Check its name and try again", 409);
          const found = waitingCode && await waiting(token, signal, waitingCode, bot.id);
          waitingCode = null;
          if (!active() || !approved.alive()) refuse("The session or token approval ended. Try again", 409);
          const saved = { id: newId(), token };
          dirReady().write(TOKEN, JSON.stringify(saved), { sure: true });
          try { replace({ id: saved.id, owner: address, agent: role.id, origin, bot, pending: [], out: [],
            ...(found?.person && { review: { ...found, id: newId() } }),
            ...(found?.kind && { last: { kind: found.kind, at: now() } }),
          }); }
          catch (error) { clear("disk"); throw error; }
          credential = saved;
          failed = null;
          verified = false;
          await approved.end();
          return view();
        }
        if (bot.id !== line.bot.id) throw new TelegramError("token");
        if (action === "yes") {
          const found = await waiting(token, signal, "", bot.id, line.review);
          if (!active()) refuse("The map or your session changed. Try again", 409);
          if (found.person?.id !== line.review.person.id || found.expires <= now()) {
            replace({ ...line, review: null, ...(found.kind && { last: { kind: found.kind, at: now() } }) });
            return view();
          }
          replace({ ...line, review: null, pair: null, chat: found.person.id, since: now(), pairedDate: Math.floor(now() / 1000),
            offset: found.offset, waterAt: now(), lastMessage: found.lastMessage, out: [{ parts: ["Telegram is connected. You can write to your chancellor here."], at: 0 }],
            spent: { bot: bot.id, through: found.offset - 1, until: now() + DAY },
          });
          failed = null;
          // The owner has confirmed and disk knows the pairing. Acknowledge the old queue now, not a few polls later.
          const id = line.id;
          try {
            await call(fetch, token, "getUpdates", { offset: found.offset, timeout: 0, limit: 1, allowed_updates: ["message"] }, signal);
            if (works(id) && !signal.aborted) verified = true;
          } catch (error) {
            if (works(id) && !signal.aborted) problem(error, "reading");
          }
          return view();
        }
        if (action === "retry") {
          replace({ ...line, bot, blocked: null, last: null, reading: null, sending: null });
          verified = false;
          failed = null;
          return view();
        }
        if (line.chat) refuse("This bot is already paired", 409);
        const code = randomBytes(32).toString("base64url"), until = now() + PAIR_MS;
        replace({ ...line, bot, origin, review: null, blocked: null, last: null, reading: null, pair: { hash: hash(code), until } });
        failed = null;
        verified = false;
        return { ...view(), link: `https://t.me/${bot.username}?start=${code}`, until };
      } catch (error) {
        if (error instanceof Refusal) throw error;
        if (!active()) refuse("The map or your session changed. Try again", 409);
        problem(error, "reading");
        if (!line && bot) failed.bot = bot;
        refuse(WHY[failed.kind], failed.kind === "disk" ? 507 : 409);
      }
    })();
    try { return await setup; } finally { setup = null; }
  }

  async function updates(id, token, signal) {
    if (!verified) {
      const { bot, webhook } = await check(token, signal);
      if (!works(id) || signal.aborted) return;
      if (webhook) throw new TelegramError("webhook");
      if (bot.id !== line.bot.id) throw new TelegramError("token");
    }
    // Telegram can pick another update-ID sequence after a week without updates. The per-chat message number still guards repeats.
    const offset = line.waterAt && now() - line.waterAt < 6 * DAY ? line.offset : undefined;
    const timeout = verified ? pollingSeconds : 0;
    const list = await call(fetch, token, "getUpdates", { offset: verified ? offset : undefined, timeout, allowed_updates: ["message"] }, signal, (timeout + 10) * 1000);
    if (!Array.isArray(list)) throw new TelegramError("network");
    if (!works(id) || signal.aborted || line.blocked) return;
    verified = true;
    const last = recovered("reading");
    let ignored;
    for (const update of list.sort((a, b) => a.update_id - b.update_id)) {
      if (!positive(update?.update_id) || offset && update.update_id < offset) continue;
      if (!works(id) || signal.aborted || line.blocked) return;
      const m = ownMessage(update), cursor = { offset: update.update_id + 1, waterAt: now(), reading: null, last };
      if (!line.chat) {
        const start = m && CODE.exec(m.text)?.[1], pair = line.pair;
        if (!pair || pair.until <= now()) return; // do not claim an update after the code expired
        if (start && hash(start) === pair.hash) {
          const review = { ...candidateOf(m, update.update_id, cursor.offset), id: newId() };
          replace({ ...line, reading: null, last, pair: null, review });
          return; // nothing is passed on until the signed-in owner confirms this account
        }
      } else if (m?.chat.id === line.chat && m.date >= line.pairedDate && m.message_id > line.lastMessage && !/^\/start(?:\s|$)/i.test(m.text)) {
        const mark = "telegram" + hash(`${id}:${m.message_id}`).slice(0, 32);
        // Record correlation before the durable map outbox can deliver. Move the Telegram offset only after it accepts.
        if (!line.pending.some((p) => p.mark === mark)) replace({ ...line, pending: [...line.pending, { mark }] });
        take({ session: id, agent: line.agent, mark, text: m.text });
        replace({ ...line, ...cursor, lastMessage: m.message_id });
        ignored = null;
        continue;
      }
      ignored = cursor;
    }
    if ((ignored || line.reading || last !== line.last) && works(id)) replace({ ...line, ...ignored, reading: null, last });
  }

  // ---- What the map says first. line.notices: { on, said, greet, sent }. said: card ID -> when it was told, or needed no telling. greet: the
  // cards that were open when this began, until the player has heard their number. sent: when messages about cards went out in the last hour.
  // line.urgent: what the chancellor sent, [{ call, at, text, sentAt?, failed? }]. An entry in line.out that is one of these has `cards` or
  // `urgent` as well. An older version keeps all of these fields, and sends such an entry like an answer, once.
  let quietUntil = 0;
  const since = new Map(); // card ID -> since when this run of the app knows that it waits
  const begun = (id) => since.get(id) ?? (since.set(id, now()), now());
  const lately = (times = []) => times.filter((at) => now() - at < HOUR);
  function said(ids, items) {
    const kept = Object.entries(line.notices.said).filter(([id, at]) => now() - at < KEPT || items.some((it) => it.id === id));
    return Object.fromEntries([...kept, ...ids.map((id) => [id, now()])]);
  }
  const mayGo = (ids, begun, at, deadline) => standing({ begun, deadline, shown: ids.every(at.shown) }, at, now()) === "go";
  /** Puts a message about what is new into the outbox, once it may go. What it names counts as told from then on, also after a restart. */
  function announce() {
    const items = cards(), { notices } = line;
    if (notices?.on === false) return;
    if (!notices?.said) return replace({ ...line, notices: { ...notices, on: true, said: Object.fromEntries(items.map((it) => [it.id, now()])), greet: items.map((it) => it.id) } });
    for (const id of since.keys()) if (!items.some((it) => it.id === id)) since.delete(id);
    const at = here(), done = [], go = []; // done: they need no telling
    for (const it of items.filter((it) => !notices.said[it.id])) {
      if (it.known || it.before().some((id) => notices.said[id])) done.push(it);
      else if (mayGo([it.id], begun(it.id), at, it.deadline)) go.push(it);
    }
    const left = (notices.greet ?? []).filter((id) => items.some((it) => it.id === id && !it.known)), began = notices.said[left[0]];
    const older = left.length && mayGo(left, began, at) ? left : [], times = go.length ? go.map((it) => begun(it.id)) : older.length ? [began] : [];
    const goes = times.length > 0 && (isSettled(times, now()) || go.some((it) => isPressing(it.deadline, now()))) && lately(notices.sent).length < NOTICES, told = [...done, ...(goes ? go : [])].map((it) => it.id);
    const greet = !left.length || goes && older.length ? undefined : notices.greet;
    if (!goes && !told.length && greet === notices.greet) return;
    replace({ ...line, notices: { ...notices, said: said(told, items), greet },
      ...(goes && { out: [...line.out, { parts: [noticeText(go, older.length, line.origin, now())], at: 0, cards: go.map((it) => it.id), greet: older }] }) });
  }
  /** An entry of the outbox as it is to leave now, or null when it is not to: then it is gone from there. */
  function ready(entry) {
    if (entry.urgent) {
      if (now() - (urgent(entry.urgent)?.at ?? 0) < HOUR) return entry;
      drop(entry, "late");
      return null;
    }
    if (!entry.cards) return entry;
    const items = cards(), at = here(), open = (id) => items.find((it) => it.id === id && !it.known);
    const go = [], back = []; // back: night has come, or somebody seems to be looking
    for (const it of entry.cards.flatMap((id) => open(id) ?? [])) mayGo([it.id], begun(it.id), at, it.deadline) ? go.push(it) : back.push(it.id);
    const left = entry.greet.filter(open), older = left.length && mayGo(left, line.notices.said[left[0]], at) ? left : [], waits = left.length > older.length;
    const again = back.length > 0 || waits, text = go.length || older.length ? noticeText(go, older.length, line.origin, now()) : null;
    if (!again && text === entry.parts[0]) return entry;
    const next = text === null ? null : { ...entry, parts: [text], cards: go.map((it) => it.id), greet: older };
    replace({ ...line, out: [...(next ? [next] : []), ...line.out.slice(1)], ...(again && { notices: { ...line.notices,
      said: Object.fromEntries(Object.entries(line.notices.said).filter(([id]) => !back.includes(id))), ...(waits && { greet: left }) } }) });
    return next;
  }
  const urgent = (call) => line?.urgent?.find((it) => it.call === call);
  /** What became of an urgent message. One that an older version took from the outbox: nobody knows. */
  const fate = (it) => it.sentAt ? "sent" : it.failed ?? (line.out.some((entry) => entry.urgent === it.call) ? "waiting" : "unsure");
  /** Takes an entry from the outbox that will not go out. */
  function drop(entry, failed) {
    keep({ ...line, sending: null, out: line.out.filter((it) => it !== entry), ...(entry.urgent && { urgent: line.urgent?.map((it) => it.call === entry.urgent ? { ...it, failed } : it) }) });
  }

  async function deliver(id, token, signal, entry) {
    await call(fetch, token, "sendMessage", { chat_id: line.chat, text: entry.parts[entry.at], link_preview_options: { is_disabled: true } }, signal);
    if (!works(id) || signal.aborted) return;
    // Bot API has no idempotency key. A lost response or a crash before this write can duplicate this chunk, not the preceding ones.
    // The entry can be gone by now, when the player has just switched it off.
    const at = entry.at + 1, out = line.out.flatMap((it) => it !== entry ? [it] : at === entry.parts.length ? [] : [{ ...entry, at }]);
    const saved = keep({ ...line, sending: null, last: recovered("sending"), out,
      ...(entry.cards && { notices: { ...line.notices, sent: [...lately(line.notices?.sent), now()] } }),
      ...(entry.urgent && { urgent: line.urgent?.map((it) => it.call === entry.urgent ? { ...it, sentAt: now() } : it) }) });
    if (!saved) throw new TelegramError("disk"); // nothing else leaves until it is on disk, see tick
  }
  function tick() {
    if (preview && preview.until <= now()) preview = null;
    if (!current() || setup) return;
    if (line.review && line.review.expires <= now()) {
      try { replace({ ...line, review: null }); } catch { problem(new TelegramError("disk"), "reading"); }
    }
    if (unsaved) { // first of all what has happened, slower and slower
      if (Math.max(line.sending?.at ?? 0, line.reading?.at ?? 0) > now()) return;
      if (!keep(line)) return problem(new TelegramError("disk"), "sending");
    }
    if (line.blocked) return;
    const { id } = line, { token } = credential, signal = abort.signal;
    const report = (side, error, entry) => {
      if (!signal.aborted && works(id)) {
        problem(error, side);
        if (side === "sending" && error.kind === "message") drop(entry, "refused");
      }
    };
    if (!read && (line.chat || line.pair?.until > now()) && !(line.reading?.at > now()))
      read = updates(id, token, signal).catch((error) => report("reading", error)).finally(() => { read = null; });
    if (!send && line.chat && verified && !office()?.handover && !(line.sending?.at > now()) && !(line.reading?.at > now() && line.last?.kind === "slow")) {
      try {
        if (!line.out.length && now() >= quietUntil) announce(); // so an answer never waits behind more than one of these
        while (line.out.length && !ready(line.out[0]));
      } catch (error) {
        if (error instanceof TelegramError) return problem(new TelegramError("disk"), "sending");
        // Something about the cards. The player finds them on the map, and what Merrick answers goes out all the same.
        log("telegram", error.message);
        quietUntil = now() + 10 * MINUTE;
        if (line.out[0]?.cards) drop(line.out[0]);
      }
      const [entry] = line.out;
      if (entry && !unsaved) send = deliver(id, token, signal, entry).catch((error) => report("sending", error, entry)).finally(() => { send = null; });
    }
  }
  return {
    view, configure,
    accepts: (session, agent) => works(session) && line.agent === agent && Boolean(line.chat),
    pending: (agent) => current() && line.chat && line.agent === agent && line.pending.length > 0,
    inSight(agent, timeline, resting) {
      if (!this.pending(agent)) return true;
      return line.pending.every(({ mark, anchor }) => (!anchor && !delivered(mark, agent, resting)) ||
        timeline.some((m) => m.telegram && m.mark === mark || !resting && anchor && (m.anchored && m.key === anchor || m.resumes && m.mark === anchor)));
    },
    hear(agent, timeline, resting) {
      if (!this.pending(agent)) return;
      const visible = resting && new Set(timeline.filter((m) => m.telegram).map((m) => m.mark));
      const pendingHere = visible ? line.pending.filter((p) => visible.has(p.mark)) : line.pending;
      const { done, progress } = telegramReplies(pendingHere, timeline, resting, line.origin + "/#governors/chancellor");
      if (!done.size && !line.pending.some((p) => progress.has(p.mark) && p.anchor !== progress.get(p.mark))) return;
      const out = [...line.out];
      for (const reply of done.values()) {
        const parts = telegramChunks(reply);
        if (parts.length) out.push({ parts, at: 0 });
      }
      const pending = line.pending.flatMap((p) => done.has(p.mark) ? [] : [progress.has(p.mark) ? { ...p, anchor: progress.get(p.mark) } : p]);
      replace({ ...line, pending, out });
    },
    /** Whether the line is paired and runs. */
    isOn: () => current() && Boolean(line.chat) && !line.blocked,
    /** Whether a command of the chancellor has done its work already, see proof.mjs. */
    isSpent: (call) => Boolean(urgent(call)),
    /** What the chancellor sent without being asked, and what became of each: [{ at, text, state }], oldest first. */
    calls: () => (current() ? line.urgent ?? [] : []).map((it) => ({ at: it.at, text: it.text, state: fate(it) })),
    /** Sends something urgent of the chancellor, at any hour. Returns or refuses with what became of it, in words for him. */
    async urgent({ agent, call, text }) {
      if (!current() || !line.chat || line.agent !== agent) refuse("Telegram is not connected, so nothing was sent. Say it in your conversation on the map", 409);
      if (line.blocked) refuse(`The Telegram line has stopped, so nothing was sent. ${WHY[line.blocked]}`, 409);
      const { id } = line, link = line.origin + "/#governors/chancellor", all = line.urgent ?? [], words = relayText(text, link);
      if (!urgent(call)) {
        if (!words || words === hint(link)) refuse("The filter keeps that on the map, so nothing was sent. It looks like a secret, a code, a link to sign in or approve with, a card, or the words of somebody outside. Leave that out, or say only that something waits on the map", 409);
        if (all.some((it) => it.text === words && now() - it.at < HOUR && ["sent", "waiting"].includes(fate(it)))) return "You have sent these words within the hour already. They are not sent twice.";
        if (all.filter((it) => fate(it) === "waiting" || now() - (it.sentAt ?? it.at) < HOUR && !it.failed).length >= URGENT) refuse(`You have sent ${URGENT} urgent messages within an hour, so this one was not sent. Wait, or say it in your conversation on the map`, 429);
        try {
          replace({ ...line, urgent: [...all, { call, at: now(), text: words }].slice(-URGENT_KEPT), out: [...line.out, { parts: telegramChunks(words), at: 0, urgent: call }] });
        } catch { refuse(WHY.disk + " Nothing was sent", 507); }
        tick();
      }
      const state = () => (line?.id === id && urgent(call) ? fate(urgent(call)) : "gone");
      for (let n = 0; n < 100 && !stopped && state() === "waiting"; n++) await sleep(80);
      const became = state();
      if (became === "sent") return "The player has it on Telegram.";
      if (became === "waiting") return "It has not reached Telegram yet. The map goes on trying for an hour, and node civ.mjs state realm shows what became of it. Do not send it again.";
      return refuse({ refused: "Telegram refused it, so the player did not get it", gone: "The Telegram line ended before it left, so the player did not get it",
        late: "Telegram could not be reached for an hour, so the player did not get it" }[became] ?? "Nobody knows whether it arrived", 502);
    },
    start() { timer = setInterval(tick, everyMs).unref(); },
    close() { stopped = true; preview = null; clearInterval(timer); abort.abort(); },
  };
}
