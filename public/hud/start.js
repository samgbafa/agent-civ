// Where the governors begin: whom the player has pinned, everybody else below, and at the bottom, for the thumb, the menu, the
// search and what waits. On a wide screen the same stands beside a conversation.
import { demo, game, render, unitOf } from "./game.js";
import { h, live, plural } from "./dom.js";
import { building, crest, icon, unit as unitArt } from "./icons.js";
import { accountButton } from "/signin.js";
import { MAX_PINS, repin } from "/pins.js";
import { face } from "./faces.js";
import { keep } from "./keep.js";
import { isAway, post } from "./link.js";
import { STATUS, officeState, standingOf } from "./labels.js";
import { select } from "./orders.js";
import { cmd, dare, toast } from "./ui.js";
import { doing, leadOf, leads, needs } from "./town.js";
import { ADVISORS, advisorLeads, doingOf, portrait, stateOf } from "./advisors.js";
import { OFFICE, chiefArt, findCapital } from "./chancellor.js";
import { byLast, lastAt, lastly, preview, when } from "./said.js";
import { decisions, needsCard, newReports, outgoing, reports, research, waitingCount } from "./decisions.js";
import { goTo } from "./decision.js";
import { heldSign } from "./held.js";
import { putAway, takeUp } from "./spot.js";
import { tally } from "./tally.js";
import { undelivered } from "./messages.js";
import { taped } from "./tapes.js";
import { computeSign } from "./compute.js";
import { lookBox } from "./look-box.js";
import { backdrop } from "./backdrop.js";
import { newsLine, versionLine } from "./version.js";
import { onHold } from "./hold.js";
import { LIST, historyAt, inboxAt, reportsAt, researchAt, talkAt, terminalUrl, workerAt } from "./route.js";

// ---- Who is pinned

// The chancellor always comes first and takes no place of the others. So he is not in their list: chief says whether he is up there.
let mine = null, sending = Promise.resolve(), sent = 0; // mine: { pins, chief } as this page wants them, until the server has it all
const wanted = () => mine ?? { pins: game.state.pins ?? [], chief: game.state.chancellor?.pinned !== false };
const pins = () => wanted().pins;
const canPin = (id) => (id === OFFICE ? game.state.chancellor?.pinned !== undefined : Array.isArray(game.state.pins)); // an older server keeps none, or not his
const isPinned = (id) => (id === OFFICE ? wanted().chief : pins().includes(id));
/** Pins somebody, moves them or takes them down. It shows at once. */
function pin(change) {
  const now = wanted(), next = change.id === OFFICE ? { ...now, chief: change.on } : { ...now, pins: repin(now.pins, change) }, last = ++sent;
  if (next.pins.length > MAX_PINS) return toast(`${MAX_PINS} are pinned already. Unpin one of them first.`, { bad: true });
  mine = next;
  touched = -Infinity; // the player asked for it, so it does not wait
  render();
  sending = sending.then(() => dare("pin", () => post("pin", change))).finally(() => {
    if (last === sent) mine = null;
    render();
  });
}
const pinButton = (id, { words = true, cls = "", then } = {}) => {
  const on = isPinned(id), label = on ? "Unpin" : "Pin to the top";
  return h("button", { type: "button", class: "btn plain pinning " + cls, "data-k": "pin", title: label, "aria-label": words ? null : label, "aria-pressed": words ? null : String(on), onclick: () => { pin({ id, on: !on }); then?.(); } },
    icon("pin", 20), words && h("span", null, label));
};
/** The same for the bar above a page, for whoever does not know that one can hold a row. words: whether there is room for them. */
export function pinTool(id, words) {
  const el = h("span", { class: "pin-tool" });
  return { el, update: () => live(el, [canPin(id), isPinned(id)], () => canPin(id) && pinButton(id, { words })) };
}

// ---- Who there is, as this page shows them

const workerIn = (home, worker) => ({ id: worker.id, name: worker.title, agent: worker, worker, home, at: lastAt(worker) });
/** Whoever a pin means, or null. */
function personOf(id) {
  const lead = leadOf(id);
  if (lead) return lead;
  for (const town of game.state.towns) for (const w of town.workers) if (w.id === id) return workerIn(town, w);
  return null;
}
const workers = () => game.state.towns.flatMap((t) => t.workers.map((w) => workerIn(t, w))).sort(byLast);
const doesNow = (p) => (p.advisor ? doingOf(p.advisor) : p.worker ? (["starting", "working"].includes(p.agent.status) ? "Working" : null) : doing(p));
export const artOfPerson = (p, size) => (p.chancellor ? chiefArt(p.chancellor, size) : p.advisor ? portrait(p.advisor, size) : p.town ? face(p.town, size, !!doing(p))
  : p.worker ? h("span", { class: "plate" }, building(p.worker.kind, size, p.home.color)) : unitArt("scout", size, p.unit.color));

/** What a row and a pin say of somebody. */
function look(p) {
  const { agent, town, advisor, worker, chancellor } = p, need = needs(p), does = doesNow(p), unread = agent.unread > 0, said = preview(agent);
  const status = advisor ? stateOf(advisor) : town || chancellor ? officeState(agent) : STATUS[worker ? "worker" : "scout"][worker ? standingOf(worker) : agent.status];
  return {
    need, does, unread, name: p.name, status: agent.status, own: waitingCount((it) => it.agentId === agent.id), face: agent.face, kind: worker?.kind, color: (town ?? p.home ?? p.unit)?.color,
    of: town?.name ?? advisor?.specialty ?? (chancellor ? "Chancellor" : null),
    line: need?.text ?? (worker && `${status} in ${p.home.name}`) ?? ((!agent.line && (advisor || agent.answered) && !unread && does) || said || does || status),
  };
}
const badge = ({ need, does }, { advisor }) => need ? h("i", { class: "badge calls" }, need.count ?? icon(need.symbol, 13), need.count && h("span", { class: "sr" }, need.count === 1 ? " waits for you" : " wait for you"))
  : does && h("i", { class: "badge", role: "img", "aria-label": "Working" }, icon(advisor ? "search" : "hammer", 13));
const newDot = () => h("i", { class: "dot", role: "img", "aria-label": "Unread" });

function fillRow(a, p) {
  const it = look(p), time = lastly(p.agent, p.at), now = time === "working now";
  live(a, [it, time], () => [
    h("span", { class: "art" }, artOfPerson(p, 52), badge(it, p)),
    h("span", { class: "over" }, h("strong", null, it.name), it.of && h("span", { class: "of" }, p.town && crest(p.town, 15), h("span", null, it.of)), h("time", null, now && h("span", { class: "sr" }, "working "), now ? "now" : time)),
    h("span", { class: "under" }, h("span", { class: "line" + (it.need?.text ? " calls" : "") }, it.line), it.unread && newDot()),
  ]);
}
function fillPin(a, p) {
  const it = look(p);
  live(a, [it], () => [
    h("span", { class: "art" }, artOfPerson(p, 104), badge(it, p)),
    h("span", { class: "name" }, it.unread && newDot(), h("span", null, it.name)),
    h("span", { class: "sr" }, [it.of, it.line].filter(Boolean).join(". ")),
  ]);
}

// ---- A list in which nothing moves under a finger

const STILL_MS = 700; // so long nobody has touched the list before anything in it changes its place
let touched = -Infinity, down = false, later = null;
const scroll = h("div", { class: "scroll" });
scroll.addEventListener("pointerdown", () => { down = true; });
for (const end of ["pointerup", "pointercancel"]) addEventListener(end, () => { if (down) [down, touched] = [false, performance.now()]; }, true);
const TOP_PX = 90; // so far down, the names in the list come to the buttons above it
scroll.addEventListener("scroll", () => {
  touched = performance.now();
  scroll.parentNode.classList.toggle("scrolled", scroll.scrollTop > TOP_PX);
});
const isCalm = () => !scroll.clientHeight || (!down && performance.now() - touched >= STILL_MS);
const land = backdrop(isCalm);

/** Fills a list with people. An element stays with its person, so a tap finds it whatever is new in it meanwhile. */
function people(ul, fill) {
  const known = new Map(); // ID -> element
  return (all, here) => {
    const list = all.map((p) => {
      if (!known.has(p.id)) known.set(p.id, h("li", null, goTo(p.worker ? workerAt(p.home.id, p.id) : talkAt(p.id), { "data-k": p.id, draggable: "false" })));
      const li = known.get(p.id), a = li.firstChild, current = p.id === (here.agent ?? here.id);
      a.classList.toggle("unread", p.agent.unread > 0);
      current ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
      fill(a, p);
      return li;
    });
    return { ul, list, forget() { for (const id of known.keys()) if (!all.some((p) => p.id === id)) known.delete(id); } };
  };
}
/** Puts everybody in their place, once nobody touches the list. What the player looks at further down stays where it is. */
function settle(plans, also = () => {}) {
  const changed = plans.filter(({ ul, list }) => list.length !== ul.children.length || list.some((li, i) => ul.children[i] !== li));
  if (changed.length && !isCalm()) return void (later ??= setTimeout(() => { later = null; render(); }, STILL_MS));
  const rows = () => (scroll.scrollTop > 0 ? new Map([...scroll.querySelectorAll(".rows a[data-k]")].map((a) => [a.dataset.k, a.getBoundingClientRect().top])) : null);
  const focused = document.activeElement, { top, bottom } = scroll.getBoundingClientRect(), before = rows();
  for (const { ul, list, forget } of changed) {
    list.forEach((li, i) => { if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] ?? null); });
    while (ul.children.length > list.length) ul.lastChild.remove();
    forget();
  }
  also();
  if (!before) return;
  const after = rows() ?? new Map(), moves = [...before].filter(([id, y]) => y > top - 40 && y < bottom && after.has(id)).map(([id, y]) => after.get(id) - y);
  const move = moves.sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  if (move) scroll.scrollTop += move;
  if (scroll.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
}

// ---- Sheets: they come up from the bottom, where the thumb is

const open = new Set();
/** @param fill (body) puts into it what is new. foot: beside the button that closes it, which is where the menu's is. always: what stands in it from the start */
export function sheet(name, title, fill, foot, ...always) {
  const body = h("div", { class: "sheet-body" }, always), close = h("button", { type: "button", class: "round", "aria-label": "Close", onclick: () => dialog.close() }, icon("close", 22));
  const dialog = h("dialog", { class: "bottom-sheet " + name, "aria-label": title, tabindex: -1, autofocus: true, onclose: () => open.delete(it) }, body, h("div", { class: "sheet-foot" }, close, foot));
  // The finger that opened it with a long press is still down. Where that is lifted, nothing was meant.
  let pressed = false;
  dialog.addEventListener("pointerdown", () => { pressed = true; });
  dialog.addEventListener("click", (e) => { if (!pressed && e.detail) e.preventDefault(), e.stopImmediatePropagation(); }, true);
  // Whatever leads somewhere else closes it.
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("a, .access-account")) dialog.close(); });
  const it = { dialog, update: () => fill(body), show() {
    open.add(it);
    pressed = false;
    it.update();
    if (!dialog.open) dialog.showModal(), dialog.focus(); // not its first line, which would look chosen
  }, close: () => dialog.close() };
  return it;
}
const item = (symbol, title, { place, go, note, sign, key = title }) => {
  const inside = [icon(symbol, 24), h("span", { class: "grow" }, title, note && h("small", null, note)), sign];
  return h("li", null, place ? goTo(place, { "data-k": key }, inside) : h("button", { type: "button", "data-k": key, onclick: go }, inside));
};

const entries = h("ul", { class: "items" }), devices = h("div", { class: "devices" }, icon("phone", 24), accountButton());
/** What is not a conversation: what waits, what is to be read, and the machine. dot: whether something there is new, see tally.js */
function menuItems() {
  const mail = undelivered(), held = heldSign(), said = taped(), sign = computeSign(), { attention, finds } = game.state;
  const notices = attention.filter((a) => a.notice).length, changes = game.state.hands?.length ?? 0, asks = mail.asks + notices;
  const out = isAway() ? outgoing().length : 0; // without a connection, answers wait there as well
  const prepared = finds.filter((f) => f.prepared).length, added = attention.some((a) => a.prepared), fresh = newReports().length > 0, found = research().some((r) => r.isNew);
  return {
    news: Boolean(asks || said.unsent || added || fresh || found), bad: Boolean(asks || said.bad),
    signs: [location.hash, waitingCount(), held?.says, reports().length > 0, fresh, Boolean(game.state.research), found, prepared, added, mail, out, notices, changes, said, sign],
    items: () => [
      item("choice", "Waiting for you", { place: inboxAt(), sign: tally(waitingCount(), held && "Feedback was held back") }),
      reports().length > 0 && item("scroll", "Reports", { place: reportsAt(), sign: tally(0, fresh && "New") }),
      game.state.research && item("flask", "Research", { place: researchAt(), sign: tally(0, found && "New") }),
      prepared > 0 && item("flag", "Prepared towns", { place: { ...LIST, page: "prepared" }, sign: tally(0, added && "New") }),
      mail.count + out + notices + changes > 0 && item("pen", asks ? "Messages that did not arrive" : out ? "Waiting for a connection" : mail.count ? "Messages on their way" : "Map changes by agents", { place: { ...LIST, page: "messages" }, sign: tally(0, asks > 0 && "Look at them", true) }),
      said.all > 0 && item("mic", said.unsent ? "Recordings not sent" : "Recordings", { place: { ...LIST, page: "recordings" }, sign: tally(0, said.unsent && "Look at them", said.bad) }),
      demo === null && h("li", null, h("a", { href: terminalUrl(), "data-k": "terminals" }, icon("terminal", 24), h("span", { class: "grow" }, "Terminals"))),
      item("gauge", "Account usage", { place: { ...LIST, page: "compute" }, sign: sign && h("small", { title: sign.text }, sign.short) }),
      h("li", null, h("a", { href: "/looks/" + (demo === null ? "" : "?demo"), "data-k": "looks" }, icon("pen", 24), h("span", { class: "grow" }, "Try other looks"))),
    ],
  };
}
const menu = sheet("menu", "Menu", () => {
  const { signs, items } = menuItems();
  live(entries, signs, items);
}, versionLine(), entries, lookBox(), devices);
document.body.append(menu.dialog); // it opens over the map too. And signin.js looks for its button in the page, so that is there before the menu is open

/** A button that opens the menu, and says when something in it is new. */
function menuButton(cls) {
  const el = h("button", { type: "button", class: "round " + cls, "data-k": "menu", "aria-haspopup": "dialog", onclick: menu.show });
  return { el, update() {
    const { news, bad } = menuItems();
    live(el, [news, bad], () => [icon("menu", 24), tally(0, news && "Something new", bad)]);
    el.setAttribute("aria-label", "Menu" + (news ? ". Something new" : ""));
  } };
}
const onMapBar = menuButton("map-menu");
/** The one in the bar above the map. */
export const mapMenu = { el: onMapBar.el, update() {
  onMapBar.update();
  if (open.has(menu)) menu.update();
} };

/** A settler that waits, or else a new one, and the map with the places it could go to. */
async function newTown() {
  const { units, towns } = game.state, waiting = units.find((u) => u.type === "settler" && !u.founding);
  const id = waiting?.id ?? (await dare("train:settler", () => post("train", { townId: towns[0].id, type: "settler" })))?.id;
  if (id && unitOf(id)) select({ type: "unit", id }, { fly: true });
}
const fresh = sheet("fresh", "New", (body) => {
  const prepared = game.state.finds.filter((f) => f.prepared).length;
  live(body, [prepared], () => h("ul", { class: "items" },
    item("town", "New town", { go: () => { fresh.close(); newTown(); }, note: "Choose its place on the map" }),
    prepared > 0 && item("flag", "Prepared town", { place: { ...LIST, page: "prepared" }, note: plural(prepared, "town") + " ready to found" }),
    item("seal", "New advisor", { place: ADVISORS, note: "Looks after one thing in all towns" })));
});

let about = null; // whom the sheet for one of them is about
const card = sheet("person", "About somebody", (body) => {
  const p = personOf(about), up = isPinned(about), all = pins().filter(personOf), at = all.indexOf(about);
  if (!p) return card.close();
  const it = look(p), city = p.chancellor?.capital, move = (label, symbol, before) => item(symbol, label, { go: () => pin({ id: about, before }) });
  live(body, [about, it, up, all, city?.name], () => [
    h("div", { class: "whose" }, artOfPerson(p, 56), h("div", null, h("h2", null, p.name), h("p", null, p.town ? "Governor of " + it.of : it.of ?? it.line))),
    h("ul", { class: "items" },
      canPin(about) && item("pin", up ? "Unpin" : "Pin to the top", { key: "pin", go: () => { card.close(); pin({ id: about, on: !up }); } }),
      at > 0 && move("Move forward", "back", all[at - 1]),
      at >= 0 && at < all.length - 1 && move("Move back", "forward", all[at + 2] ?? null),
      city && item("map", "Show on the map", { go: () => { card.close(); findCapital(); }, note: city.name }),
      !p.worker && item("scroll", "About " + p.name, { place: { ...talkAt(p.id), page: "about" } })),
  ]);
});
const tell = (a) => { about = a.dataset.k; card.show(); };

// ---- Search

const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** A test whether each word that was typed stands somewhere in some texts, or null when nothing was typed. */
function finder(query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return words.length ? (...texts) => { const all = plain(texts.filter(Boolean).join(" ")); return words.every((w) => all.includes(w)); } : null;
}
const MOST = 20; // of each kind

/**
 * The page: { el, update(here), leave(), back(from) }.
 * @param line what is wrong with the connection
 */
export function startPage(line) {
  const pinned = h("ul", { class: "pinned", "aria-label": "Pinned" }), rows = h("ul", { class: "rows" }, [1, 2, 3].map(() => h("li", { class: "ghost" }))), council = h("ul", { class: "rows" });
  const none = h("div", { class: "empty", hidden: true }), hint = h("p", { class: "pin-hint", hidden: true }), advisors = h("section", { class: "advisors", "aria-label": "Advisors", hidden: true }, h("h2", { class: "apart" }, "Advisors"), council);
  const home = h("div", null, h("div", { class: "up-here" }, land.el, pinned), hint, none, rows, advisors);
  const hits = h("ul", { class: "rows" }), cards = h("div"), told = h("p", { class: "told", role: "status" }), found = h("div", { class: "found", hidden: true }, told, hits, cards);
  scroll.append(home, found);
  const fillPins = people(pinned, fillPin), fillRows = people(rows, fillRow), fillCouncil = people(council, fillRow), fillHits = people(hits, fillRow);

  const input = h("input", { type: "search", name: "find", "aria-label": "Search", placeholder: "Search", enterkeyhint: "go", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false",
    oninput: () => sought(), onkeydown(e) {
      if (e.key === "Escape") clear();
      if (e.key === "Enter" && input.value.trim()) found.querySelector("a")?.click();
    } });
  const cross = h("button", { type: "button", class: "clear", hidden: true, "aria-label": "Clear the search", onpointerdown: (e) => e.preventDefault(), onclick: () => { clear(); input.blur(); } }, icon("close", 18));
  const field = h("div", { class: "search", onclick: (e) => e.target.closest("button") || input.focus() }, icon("search", 20), input, cross);
  const button = menuButton("menu-button"), opener = button.el, more = h("button", { type: "button", class: "round", "data-k": "new", "aria-label": "New", "aria-haspopup": "dialog", onclick: fresh.show }, icon("plus", 22));
  const waits = goTo(inboxAt(), { class: "waits", "data-k": "waits", hidden: true });
  const tray = h("div", { class: "tray" }, opener, field, waits);
  const title = h("h1", { id: "governors-title", tabindex: -1 }, "Governors");
  const el = h("section", { class: "side", "aria-labelledby": "governors-title" },
    h("header", null, h("a", { class: "round to-map", href: "#map", "data-go": "", "aria-label": "The map" }, icon("map", 22)), title, more), newsLine(), line, scroll, tray, fresh.dialog, card.dialog);

  let place = {}, sought_ = "", top = 0; // top: how far down the list was when the search began
  let kept = takeUp("list"); // where the player was, until the list is there again
  function sought() {
    const now = input.value.trim();
    if (!sought_ && now) top = scroll.scrollTop;
    const from = sought_;
    sought_ = now;
    touched = -Infinity;
    update(place);
    if (now !== from) scroll.scrollTop = now ? 0 : top;
  }
  function clear() {
    input.value = "";
    sought();
  }

  const byId = (a) => scroll.contains(a) && a.closest("a[data-k]:is(.pinned a, .rows a)");
  onHold(scroll, byId, tell, (a) => (pinned.contains(a) ? drag(a.parentNode) : null));
  /** A pin that follows the finger. The others make room for it, but not the chancellor: he stays in front. Null when there is nowhere to go. */
  function drag(li) {
    const all = [...pinned.children].filter((el) => el.firstChild.dataset.k !== OFFICE), from = all.indexOf(li);
    if (from < 0 || all.length < 2) return null;
    const spots = all.map((el) => el.getBoundingClientRect());
    let to = from;
    const at = (n) => (n === from ? to : n > from && n <= to ? n - 1 : n < from && n >= to ? n + 1 : n);
    li.classList.add("lifted");
    pinned.classList.add("moving");
    return {
      move(dx, dy) {
        const far = (s) => Math.hypot(s.x - spots[from].x - dx, s.y - spots[from].y - dy);
        to = spots.reduce((best, s, n) => (far(s) < far(spots[best]) ? n : best), 0);
        all.forEach((el, n) => { el.style.transform = n === from ? `translate(${dx}px, ${dy}px)` : at(n) === n ? "" : `translate(${spots[at(n)].x - spots[n].x}px, ${spots[at(n)].y - spots[n].y}px)`; });
      },
      drop(done) {
        pinned.classList.remove("moving");
        li.classList.remove("lifted");
        for (const el of all) el.style.transform = "";
        const ids = all.map((el) => el.firstChild.dataset.k), [id] = ids.splice(from, 1);
        if (done && to !== from) pin({ id, before: ids[to] ?? null });
      },
    };
  }

  function paintTray() {
    const n = waitingCount(), held = heldSign();
    button.update();
    waits.hidden = !n && !held;
    live(waits, [n, held?.says], () => [icon("choice", 22), h("span", { class: "sr" }, "Waiting for you: "), tally(n, held && "Feedback was held back")]);
    ["decisions", "held", "history"].includes(place.page) ? waits.setAttribute("aria-current", "page") : waits.removeAttribute("aria-current");
    cross.hidden = !input.value;
  }
  function paintHome(all) {
    const chosen = pins().map(personOf).filter(Boolean), above = new Set(chosen.map((p) => p.id)), below = (list) => list.filter((p) => !above.has(p.id)), specialists = below(advisorLeads());
    const him = [leadOf(OFFICE)].filter(Boolean), isUp = isPinned(OFFICE), up = isUp ? [...him, ...chosen] : chosen, down = below(all); // he is the first, wherever he stands
    settle([fillPins(up, place), fillRows(isUp ? down : [...him, ...down], place), fillCouncil(specialists, place)], () => {
      pinned.hidden = !up.length;
      pinned.dataset.n = up.length;
      advisors.hidden = !specialists.length;
    });
    if (chosen.length) keep.get("pin-hint") ?? keep.set("pin-hint", true);
    hint.hidden = !canPin() || !all.length || chosen.length > 0 || Boolean(keep.get("pin-hint"));
    live(hint, [], () => [icon("pin", 16), h("span", null, matchMedia("(pointer: coarse)").matches ? "Hold somebody to pin them up here." : "Right-click somebody to pin them up here."),
      cmd("hint", null, () => { keep.set("pin-hint", true); render(); }, { symbol: "close", cls: "plain square", title: "Understood" })]);
    none.hidden = all.length > 0;
    live(none, [], () => [h("h2", null, "No governors yet"), h("p", null, "Found your first town on the map. Its governor starts at once, and what it says appears here."),
      h("a", { href: "#map", "data-go": "", class: "btn main" }, icon("town", 18), "Go to the map")]);
  }
  function paintFound(all, fits) {
    const team = workers().filter((p) => fits(p.name, p.home.name)), some = [leadOf(OFFICE), ...all, ...advisorLeads()].filter((p) => p && fits(p.name, p.town?.name, p.advisor?.specialty, p.chancellor && "Chancellor")).concat(team.slice(0, MOST));
    settle([fillHits(some, place)]);
    const open = decisions().filter((d) => fits(d.question)).sort((a, b) => needsCard(b) - needsCard(a) || b.askedAt - a.askedAt).slice(0, MOST), written = reports().filter((r) => fits(r.title)).slice(0, MOST), looked = research().filter((r) => fits(r.title, r.question)).slice(0, MOST);
    const hit = (to, title, note) => h("li", null, goTo(to, { "data-k": to.page + to.item }, h("strong", null, title), h("small", null, note)));
    live(cards, [open.map((d) => [d.id, d.question, needsCard(d)]), written.map((r) => [r.id, r.title]), looked.map((r) => [r.id, r.title])], () => [
      open.length > 0 && [h("h2", { class: "apart" }, "Cards"), h("ul", { class: "hits" }, open.map((d) => (needsCard(d) ? hit(inboxAt(d.id), d.question, "Waits for you") : hit(historyAt(d.id), d.question, "In History"))))],
      written.length > 0 && [h("h2", { class: "apart" }, "Reports"), h("ul", { class: "hits" }, written.map((r) => hit(reportsAt(r.id), r.title, when(r.news))))],
      looked.length > 0 && [h("h2", { class: "apart" }, "Research"), h("ul", { class: "hits" }, looked.map((r) => hit(researchAt(r.id), r.title, r.area)))],
    ]);
    const n = some.length + open.length + written.length + looked.length, text = n ? `${n} found` : `Nothing is called “${sought_}”.`;
    told.classList.toggle("sr", n > 0);
    if (told.textContent !== text) told.textContent = text;
  }
  function update(here) {
    if (!game.state) return;
    place = here;
    const back = kept && scroll.clientHeight > 0 && kept;
    if (back?.query) input.value = sought_ = back.query;
    const all = leads(), fits = finder(sought_);
    home.hidden = Boolean(fits);
    found.hidden = !fits;
    fits ? paintFound(all, fits) : paintHome(all);
    land.update();
    paintTray();
    for (const it of open) it.update();
    if (!back) return;
    ({ top } = back);
    scroll.scrollTop = back.at;
    kept = null;
  }
  /** The player goes somewhere else, and the browser forgets how far down a list was that it does not show. */
  function leave() {
    for (const it of open) it.close();
    if (!scroll.clientHeight) return;
    kept = { at: scroll.scrollTop, top, query: sought_ };
    putAway("list", kept);
  }
  addEventListener("pagehide", leave);
  return {
    el, update, leave,
    /** Puts the focus on what the player came from, or on the title. */
    back(from) {
      const by = from.id ? `[data-k="${CSS.escape(from.agent ?? from.id)}"], [data-k="${CSS.escape(from.id)}"]` : null;
      const to = by ? scroll.querySelector(by) : ["decisions", "held", "history"].includes(from.page) && !waits.hidden ? waits : from.page === ADVISORS.page ? more : from.page ? opener : null;
      (to ?? title).focus({ preventScroll: true });
    },
  };
}
