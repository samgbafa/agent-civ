// What was said with an agent, and what the player has read of it. The map's panel and the view with the governors share it.
import {
  advisorOf,
  demo,
  agentOf,
  attentionFor,
  game,
  townOf,
} from "./game.js";
import { apart } from "/files.js";
import {
  h,
  live,
  markdown,
} from "./dom.js";
import { crest, icon } from "./icons.js";
import { face } from "./faces.js";
import { activity, activityHere, earlier, isAway, isThin, post } from "./link.js";
import { cmd } from "./ui.js";
import {
  card,
  delivered,
  failedLine,
  hasFailed,
  messages,
  signature,
} from "./messages.js";
import { createPast } from "./past.js";
import { eyes, wasShown } from "./reading.js";
import { fileList } from "./attach.js";
import {
  answerIn,
  arrange,
  choiceName,
  dayOf,
  firstNew,
  near,
  oneLine,
  readUpTo,
  speaks,
  stopOf,
} from "./said.js";
import { troubleOf } from "./town.js";
import {
  asked,
  decisions,
  inTalkWith,
  needsCard,
  saidOn,
} from "./decisions.js";
import { cardIn, cardLine, stopLine, writingLine } from "./card-line.js";
import { goTo } from "./decision.js";
import { hunch, hunches, saying } from "./hunch.js";
import { dismiss } from "./orders.js";
import { historyAt, inboxAt, visitAt } from "./route.js";
import { letterOf, withoutCaveat } from "./advice.js";
import { portrait, troubleSign, troubles, wordsOf } from "./advisors.js";
import { chiefArt, chiefSign, chiefTroubles } from "./chancellor.js";

let goal = null; // the call whose words are to be shown: { agentId, key, detail }
/** Where the conversation with an agent begins, when it is opened or drawn next: at the words a call is about. */
export const leadTo = (call) => { goal = call; };
const kept = new Map(); // agent ID -> what was said and the first visible line
const EDGE = 60; // pixels from the end that still count as being there
const PATIENCE = 500; // ms. When the server takes longer for a conversation, what this device has of it stands there first
const REST_MS = 120; // without a move for so long, the player holds still. What is put in above a page that moves would throw it about on an iPhone

/**
 * What the player said with an answer or a comment, and not the words that the agent reads: { on: [{ to, title, option?, text, about? }] }.
 * An answer is only the choice. What it was given to stands on its card, one tap away.
 */
function settledBy({ mark, text: written }) {
  const place = (d) => (needsCard(d) ? inboxAt : historyAt)(d.id);
  for (const d of decisions()) for (const t of d.talk ?? []) if (t.id === mark) return { on: [{ to: place(d), title: d.question, about: true, text: apart(t.text).words }] };
  const on = decisions().filter((d) => d.answer?.messageId === mark).map((d) => {
    const { option, text } = saidOn(d), { group } = d.answer;
    return { to: place(d), title: d.question, option: choiceName(option?.label) ?? (group && group.map((a) => a.selected.map(choiceName).join(", ") || a.text).filter(Boolean).join(" · ")), text: group ? "" : text };
  });
  const gone = !on.length && answerIn(written ?? "");
  return on.length > 0 ? { on } : gone && { on: [{ to: null, ...gone }] };
}
/** Governors, the chancellor, scouts and advisors. Only what they say is news to the player. */
const isLead = ({ governs, unit, advisor, chancellor }) => governs || Boolean(unit || advisor || chancellor);

export function conversation(id) {
  const saved = kept.get(id);
  const past = createPast((before) => earlier(id, before), saved?.past); // what was said before `said`, as far as the player went back
  let said = saved?.said ?? null, more = saved?.more, asOf = saved?.asOf ?? null, pending = null, trouble = null, asking = false, stopped = false, timer, through = ""; // asOf: it comes from this device, and is from then
  let newKey = null, readKey = null, landed = false, low = true, told = null, version = null, tall = 0;
  let height = 0, movedAt = 0, touched = false, reading = null; // height: where the player was in it. reading: how far they had read when they came
  const signs = new WeakMap(); // element -> what it was drawn from
  const talk = h("div", { class: "talk", role: "log", "aria-live": "off" }), fates = h("section", { class: "fates", "aria-live": "polite" });
  const callout = h("div", { class: "chat-call", "aria-live": "polite" }), broken = h("div", { class: "chat-trouble" });
  const start = h("div", { class: "start", "aria-live": "polite" });
  const body = h("div", { class: "body", tabindex: 0, role: "region", "aria-label": "Conversation", onscroll: scrolled }, start, talk, fates, broken);
  for (const name of ["touchstart", "touchend", "touchcancel"]) body.addEventListener(name, (e) => { touched = e.touches.length > 0; }, { passive: true });
  const jump = h("button", { type: "button", class: "jump", hidden: true, title: "To the latest", "aria-label": "To the latest", onclick: () => { toEnd(); body.focus({ preventScroll: true }); } }, icon("down", 20));

  const mine = () => messages(id, agentOf(id)?.unit?.id);
  const look = eyes(id, body, () => [...talk.children].filter((el) => el.dataset.said).map((el) => [el.dataset.said, el]), () => tell());

  // ---- Drawing. What is there already stays the same element, so that nobody loses a selection, a place or an open line.

  function draw(item) {
    const { agent, governs, unit, advisor, former, chancellor } = agentOf(id);
    const words = (who, more) => h("article", { class: "said prose" + (item.type === "note" ? " remark" : ""), "aria-label": who }, advisor && !stopOf(item.text) ? wordsOf(item.text) : saying(item.text), more);
    switch (item.type) {
      case "failed": return failedLine(item.m);
      case "new": return h("p", { class: "new" }, h("span", null, "New"));
      case "day": return h("p", { class: "day" }, item.text);
      case "you": return h("div", { class: "mine" }, h("article", { class: "said prose user", "aria-label": "You" },
        item.on ? item.on.map(({ to, title, option, text, about }) => {
          const link = (words, name) => to ? goTo(to, { class: "answered", "aria-label": name }, words) : words;
          return [about && h("p", { class: "about" }, link("On “" + title + "”")), option && h("p", null, link(option, `${option}. Your answer to “${title}”`)), text && markdown(text)];
        }) : item.text && (item.telegram ? h("p", { class: "telegram-words" }, item.text) : markdown(item.text)), fileList(item.files)),
        item.how && h("p", { class: "fate" }, item.how), item.done && delivered());
      case "notes": return h("details", { class: "aside" }, h("summary", null, icon("down", 16), `${item.notes.length} earlier updates`),
        h("div", { class: "notes" }, item.notes.map((n) => h("div", { class: "prose" }, saying(n.text)))));
      case "visited": return h("details", { class: "aside" }, h("summary", null, icon("search", 18), h("span", null, h("b", null, "Report on " + item.title), ", " + item.town)),
        h("div", { class: "prose" }, markdown(withoutCaveat(item.text, advisor?.accessWarning)), advisor?.visits.some((v) => v.id === item.visit) && h("p", null, goTo(visitAt(advisor.id, item.visit), null, "Open the visit"))));
      case "app": return h("details", { class: "aside" }, h("summary", null, icon("compass", 18), h("span", null, h("b", null, "The app"), ` told ${agent.name}: ${oneLine(item.text)}`)), h("div", { class: "prose" }, markdown(withoutCaveat(item.text, advisor?.accessWarning))));
      case "letter": {
        const adviser = advisorOf(item.from.advisor);
        if (item.from.advisor) {
          const { text, player } = letterOf(item.text);
          return h("details", { class: "aside" }, h("summary", null, adviser ? portrait(adviser, 26) : icon("scroll", 18), h("span", null, h("b", null, item.from.name), ", your advisor, wrote: " + oneLine(text))),
            h("div", { class: "prose" }, markdown(text), player && [h("p", null, "With what you had written:"), h("blockquote", null, markdown(player))]));
        }
        if (item.from.chancellor) {
          const chief = game.state.chancellor;
          return h("details", { class: "aside" }, h("summary", null, chief ? chiefArt(chief, 26) : icon("crown", 18), h("span", null, h("b", null, item.from.name), `, your chancellor, ${item.direction ? "directed" : "wrote"}: ` + oneLine(item.text))), h("div", { class: "prose" }, markdown(item.text)));
        }
        const from = townOf(item.from.town), governor = from?.governor.name === item.from.name;
        return h("details", { class: "aside" }, h("summary", null, governor ? face(from, 26) : from ? crest(from, 20) : icon("scroll", 18),
          h("span", null, h("b", null, item.from.name), (governor ? " of " + from.name : "") + " wrote: " + oneLine(item.text))),
          h("div", { class: "prose" }, markdown(item.text)));
      }
      case "brief": return h("div", { class: "mine" }, item.question && h("article", { class: "said prose user", "aria-label": "You" }, markdown(item.question)),
        h("details", { class: "aside" }, h("summary", null, icon("scroll", 18), unit ? "How it was told to research" : `What ${agent.name} was told at the start`), h("div", { class: "prose" }, markdown(item.text))));
      default: return words(unit ? "The scout" : governs || former || chancellor ? agent.name : "The worker", (item.cards || item.writing) && h("div", { class: "card-lines" }, item.cards?.map(cardLine), item.writing && writingLine()));
    }
  }
  function patch(items, anchor) {
    const last = new Set(said.map((m) => m.key)), old = new Map([...talk.children].map((el) => [el.dataset.key, el]));
    let next = talk.firstChild;
    for (const item of items) {
      const sign = JSON.stringify(item);
      let el = old.get(item.key);
      if (!el || signs.get(el) !== sign) {
        const made = draw(item);
        made.dataset.key = item.key;
        if (item.notes) made.dataset.holds = item.notes.map((n) => n.key).join(" ");
        const spoken = item.notes?.at(-1).key ?? item.key;
        if (["report", "note", "notes"].includes(item.type) && last.has(spoken)) made.dataset.said = spoken; // what is older is no news
        signs.set(made, sign);
        if (el) {
          if (el.open) made.open = true;
          el.querySelectorAll(".card-lines details").forEach((d, n) => { if (d.open) made.querySelectorAll(".card-lines details")[n]?.setAttribute("open", ""); });
          if (el === next) next = made;
          if (el === anchor) anchor = made;
          el.replaceWith(made);
        }
        el = made;
      }
      old.delete(item.key);
      if (el === next) next = next.nextSibling;
      else talk.insertBefore(el, next);
    }
    for (const el of old.values()) el.remove();
    return anchor;
  }

  function paintCall({ agent, advisor, former, chancellor }) {
    const here = former ? [] : asked(inTalkWith(id)); // a card has its line in the message that asks. These have none
    live(callout, here.map((it) => [it.id, it.kind, Boolean(it.agent)]), () => stopLine(here));
    const trouble = former || advisor ? [] : hunches(id).filter((a) => a.type === "error");
    const told = trouble.some((a) => a.id.startsWith(`error:${id}:`));
    const lost = chancellor && !former && agent.status === "gone"; // he has a way back of his own
    live(broken, [former, agent.status, trouble, game.rev, advisor && troubleSign(advisor), lost && chiefSign(chancellor)],
      () => !former && [advisor ? troubles(advisor) : lost ? chiefTroubles(chancellor) : !told && troubleOf(agent), trouble.filter((a) => !lost || !a.id.startsWith(`error:${id}:`)).map((a) => hunch(a))]);
  }

  const toEnd = () => { body.scrollTop = body.scrollHeight; };
  const atEnd = (height = body.clientHeight) => body.scrollHeight - body.scrollTop - height < EDGE;
  const top = (el) => el.getBoundingClientRect().top - body.getBoundingClientRect().top;
  /** The line above what is new and those with a date: they move from one message to another. */
  const wanders = (key) => key === "new" || key.startsWith("day:");
  const firstInSight = (stays = () => true) => [...talk.children].find((el) => stays(el.dataset.key) && top(el) + el.offsetHeight > 0);
  const all = () => (past.messages.length ? [...past.messages, ...said] : said);

  function paint(sent = false) {
    const talked = said && all(), list = mine(), done = new Set(list.filter((m) => m.state === "delivered").map((m) => m.id));
    const marks = new Set(talked?.map((m) => m.mark)), missing = list.filter((m) => !marks.has(m.id)), failed = said ? missing.filter(hasFailed) : [], written = missing.filter((m) => !failed.includes(m)); // the others are in the conversation
    // The browser can scroll a focused link into view before its scroll event arrives.
    const found = agentOf(id), { agent } = found, had = talk.lastElementChild, wasLow = atEnd();
    if (said && !landed && !stale() && (isLead(found) || found.former && agent.left)) {
      reading = found.former ? { read: agent.read, unread: agent.left } : { read: agent.read, unread: agent.unread };
      newKey = talked[firstNew(talked, reading)]?.key ?? null;
      readKey = agent.read;
    }
    const items = said && arrange(talked, { newKey, readKey }).map((item) => ({
      ...item, ...(item.type === "day" && { text: dayOf(item.at) }), ...(item.mark && settledBy(item)), ...(item.cards && { cards: item.cards.map((c) => cardIn(c, item.key)) }),
    }));
    const arrived = items?.findLast((item) => done.has(item.mark));
    if (arrived) arrived.done = true; // once is enough: what came before it arrived too
    for (const m of failed) { // where it was written, and not at the end for good
      const next = items.findIndex((item) => item.at > m.at);
      items.splice(next < 0 ? items.length : next, 0, { key: "failed:" + m.id, type: "failed", at: m.at, m, signature: signature([m]) });
    }
    // The first thing in sight stays where it is, whatever changes above it.
    const keys = new Set(items?.map((item) => item.key));
    let hold = !wasLow && firstInSight((key) => keys.has(key) && !wanders(key));
    const was = hold && top(hold);
    if (items) hold = patch(items, hold);
    paintStart();
    paintCall(found);
    const cached = Boolean(said?.length), empty = said?.length === 0 && !missing.length;
    live(fates, [!said, cached, empty, trouble, asOf, isAway(), signature(written)], () => [
      !said && !trouble && [h("p", { class: "muted" }, "Loading conversation…"), ...[1, 2, 3].map(() => h("div", { class: "ghost" }))],
      written.map((m) => card(m)),
      trouble && h("div", null, h("p", { class: "problem", role: "alert" },
        cached ? "Couldn't get the latest messages. Earlier messages are still here." : trouble), cmd("again", "Try again", load)),
      !trouble && empty && h("p", { class: "muted" }, "Nothing said yet."),
      !trouble && asOf && h("p", { class: "muted", role: "status" }, `This is from ${near(asOf)}. ${isAway() ? "There is no connection." : "Getting what is new…"}`),
    ]);
    if (!said) return;
    if (!landed && !stale()) {
      landed = true;
      land();
      setTimeout(() => talk.setAttribute("aria-live", "polite")); // the first time is not news
    } else if (goal?.agentId === id) seek();
    else if (sent) toEnd();
    else if (hold?.isConnected) body.scrollTop += top(hold) - was;
    else if (wasLow) {
      const last = talk.lastElementChild;
      toEnd();
      // Something long begins at its beginning.
      if (last !== had && last?.dataset.said && top(last) < 0) body.scrollTop += top(last) - 20;
    }
    sweep();
  }
  /** Whether a message stands among those that were folded away in a row. That happens to what the player has read by the next time. */
  const holds = (el, key) => el.dataset.holds?.split(" ").includes(key);
  /** Whether what is here is from before something new was said. */
  const stale = () => { const { agent } = agentOf(id); return asking && agent.unread && !said.some((m) => m.key === agent.reportKey); };
  /** Shows the words a call is about, and marks them. Returns whether they are here. */
  function seek() {
    const { key, detail } = goal, message = [...talk.children].find((el) => el.dataset.said === key), words = detail.replace(/…$/, "").slice(-40);
    goal = null;
    if (!message) return false;
    const lines = [...message.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6")];
    const place = lines.findLast((el) => el.textContent.includes(words)) ?? lines.findLast(({ textContent: t }) => t.length > 5 && detail.startsWith(t.slice(0, 60))) ?? message;
    for (const el of talk.querySelectorAll(".sought")) el.classList.remove("sought");
    place.classList.add("sought");
    body.scrollTop += top(place) - body.clientHeight * 0.3;
    return true;
  }
  function land() {
    if (goal?.agentId === id && seek()) return;
    const { places = [] } = saved ?? {}, rows = [...talk.children].filter((el) => el.offsetHeight);
    const same = places.find(([key]) => rows.some((el) => el.dataset.key === key)), folded = places.find(([key]) => rows.some((el) => holds(el, key)));
    if (same || folded) {
      const [key, at] = same ?? folded, row = rows.find((el) => (same ? el.dataset.key === key : holds(el, key)));
      return void (body.scrollTop += top(row) - Math.max(at, 8 - row.offsetHeight));
    }
    toEnd();
    const mark = talk.querySelector(".new");
    if (mark && top(mark) < 0) body.scrollTop += top(mark) - 12;
  }

  // ---- Further back

  function paintStart() {
    const state = !said?.length ? null : past.asking ? "asking" : past.trouble ? "failed" : past.end ?? (more || past.messages.length ? "more" : null);
    live(start, [state, past.trouble], () => ({
      asking: () => h("p", { class: "muted" }, "Loading earlier messages…"),
      failed: () => [h("p", { class: "problem" }, past.trouble), h("button", { type: "button", class: "btn plain", onclick: up }, "Try again")],
      more: () => h("button", { type: "button", class: "btn plain", onclick: up }, "Earlier messages"),
      begins: () => h("p", { class: "muted" }, "The conversation begins here."),
      cut: () => h("p", { class: "muted" }, "Nothing older was kept."),
    })[state]?.());
  }
  const atRest = async () => { while (!stopped && (touched || performance.now() - movedAt < REST_MS)) await new Promise((go) => setTimeout(go, 40)); };
  /** Gets the page before what is here. What the player looks at stays where it is. */
  async function up() {
    if (stopped || !said?.length || past.asking || past.end || !(more || past.messages.length)) return;
    let came;
    do {
      const coming = past.more(said, atRest);
      paintStart();
      came = await coming;
    } while (!came && !past.trouble && !past.end && !stopped); // a long stretch of work without a word
    if (stopped || !agentOf(id)) return;
    if (came && newKey && past.messages.some((m) => m.key === reading.read)) newKey = all()[firstNew(all(), reading)].key; // now it is known where they stopped
    talk.setAttribute("aria-live", "off"); // it is no news
    paint();
    setTimeout(() => talk.setAttribute("aria-live", "polite"));
    if (came && !low && body.scrollTop < body.clientHeight) up();
  }
  function scrolled() {
    const upwards = body.scrollTop < height;
    height = body.scrollTop;
    movedAt = performance.now();
    sweep();
    if (upwards && landed && !past.trouble && body.scrollTop < 2 * body.clientHeight) up();
  }
  /** So much was said while the player read further up that it no longer meets what is here. Now they are at the end. */
  function catchUp() {
    past.leave();
    ({ said, more } = pending);
    pending = null;
    paint();
    toEnd();
  }

  // ---- Reading

  /** Looks where the player is, and what they see. */
  function sweep() {
    const { clientHeight } = body;
    if (stopped || !clientHeight) return;
    if (low && landed && clientHeight < tall) toEnd(); // the keyboard came up, or the box below grew
    tall = clientHeight;
    low = atEnd(clientHeight);
    const found = agentOf(id);
    if (low && pending) return catchUp();
    jump.hidden = low;
    if (landed && found && isLead(found)) look.look();
  }
  /** Tells the server how far the player has read. When the line was down, the next look at the world tells it again. */
  function tell() {
    const { agent } = agentOf(id) ?? {};
    if (stopped || !said || !agent || isAway() || game.line === "rest") return; // the next drawing with a connection says it
    // The report was seen to its end. What came before it may still be unread, and stays marked.
    for (const a of attentionFor((a) => a.type === "report" && a.agentId === id && wasShown(id, a.id.slice(`report:${id}:`.length)))) dismiss(a);
    if (!agent.unread) return; // workers have no such count
    const key = readUpTo(said.filter((m) => m.role === "assistant" && speaks(m)).map((m) => m.key), agent.read, (k) => wasShown(id, k));
    if (!key || key === told) return;
    told = key;
    post("read", { agentId: id, key }).catch((e) => { if (!e.status || e.status === 401) told = null; });
  }

  // ---- Listening

  const standsAt = (agent) => [agent.updatedAt, agent.status, agent.reportKey].join();
  async function load() {
    clearTimeout(timer);
    if (asking || stopped) return;
    asking = true;
    const { agent } = agentOf(id) ?? {};
    const at = agent && standsAt(agent);
    try {
      const got = await activity(id);
      if (said && !past.meet(said, got.said)) {
        if (low) past.leave();
        else pending = got;
      } else pending = null;
      if (!pending) ({ said, more, asOf = null } = got);
      kept.set(id, { ...kept.get(id), said, more, asOf, past: past.keep() });
      trouble = null;
      version = at;
    } catch (e) {
      trouble = e.message;
    }
    asking = false;
    if (stopped || !agentOf(id)) return;
    paint();
    again();
  }
  /** Looks again soon, but only when there can be something new. */
  function again() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { agent } = agentOf(id) ?? {};
      if (!agent) return;
      const quiet = demo === null && !trouble && !asOf && ["idle", "gone", "error", "held", "paused"].includes(agent.status) && version === standsAt(agent);
      quiet || document.hidden || isAway() || game.line === "rest" ? again() : load();
    }, demo !== null ? 1200 : isThin() ? 15_000 : 4000);
  }
  const shape = new ResizeObserver(() => { // the keyboard comes, a file is attached, a line opens
    if (low && landed) toEnd();
    sweep();
  });
  shape.observe(body);
  if (said) queueMicrotask(() => !stopped && agentOf(id) && paint());
  async function showHere() {
    const here = !said && !stopped && await activityHere(id);
    if (!here || said || stopped || !agentOf(id)) return;
    ({ said, more, asOf } = here);
    trouble = null;
    paint();
  }
  if (!said && isThin()) void showHere().then(load);
  else {
    load();
    if (!said) setTimeout(showHere, PATIENCE);
  }
  let wasAway = isAway() || game.line === "rest";
  return {
    body, jump, callout,
    update() {
      paint();
      tell();
      const arrived = [...mine().filter((m) => m.state === "delivered"), ...decisions().filter((d) => d.agentId === id && d.answer?.delivery === "delivered")].map((m) => m.id).join();
      const { agent } = agentOf(id) ?? {};
      // The conversation has it by now, or the agent has done something. While nothing can be read, the next try is soon enough.
      const away = isAway() || game.line === "rest";
      if (!away && (wasAway || said && (arrived !== through || (!isThin() && !trouble && agent && version !== standsAt(agent))))) load();
      [through, wasAway] = [arrived, away];
    },
    /** What was just written comes into view. */
    follow: () => paint(true),
    stop() {
      stopped = true;
      const row = body.isConnected && !low && firstInSight(), places = row ? [...talk.children].slice([...talk.children].indexOf(row)).filter((el) => !wanders(el.dataset.key)).slice(0, 5).map((el) => [el.dataset.holds?.split(" ")[0] ?? el.dataset.key, top(el)]) : [];
      if (said && body.isConnected) kept.set(id, { said, more, asOf, past: row ? past.keep() : undefined, places });
      clearTimeout(timer);
      look.stop();
      shape.disconnect();
    },
  };
}
