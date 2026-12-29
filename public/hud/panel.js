// The panel for whatever is selected. Each kind builds itself once and then
// refreshes only the parts whose data changed, so typing is never interrupted.
import { KINDS, buildable, key, site } from "/world.js";
import { turnsLeft } from "/rules.js";
import { tradeRoutes } from "/motion.js";
import {
  ago,
  h,
  linked,
  live,
  plural,
  sentence,
} from "./dom.js";
import { building, crest, icon, titleOf, unit as unitArt } from "./icons.js";
import { face } from "./faces.js";
import { goesOn, standingAt, standingOf, stars, waitsFor } from "./labels.js";
import {
  agentOf,
  attentionFor,
  cities,
  claims,
  consider,
  findAround,
  game,
  journey,
  landName,
  onRender,
  ownerAt,
  sitesFor,
  taken,
  tileAt,
  townAt,
  townOf,
  unitName,
  unitOf,
} from "./game.js";
import { cmd, fault, head, run } from "./ui.js";
import { post } from "./link.js";
import {
  aimAt,
  away,
  chooseSpot,
  dismiss,
  select,
} from "./orders.js";
import { askToAbandon, askToFound } from "./dialogs.js";
import { flyTo } from "./stage.js";
import { drafts } from "./drafts.js";
import { tapesPanel } from "./tapelist.js";
import { messagesPanel, trail } from "./messages.js";
import { nowLine, talkPanel } from "./talk.js";
import { findPanel, findRows, isResearching, researchDesk } from "./research.js";
import { orderDesk } from "./desk.js";
import {
  doing,
  row,
  state,
  townFacts,
  troubleOf,
} from "./town.js";
import { asked } from "./decisions.js";
import { cardIn, cardLine, stopLine, writingLine } from "./card-line.js";
import { lastAt, lastly, stopOf } from "./said.js";
import { eyes, wasShown } from "./reading.js";
import { visitsPanel } from "./visits.js";
import { cityPanel, cityRows } from "./city.js";
import { chiefTroubles } from "./chancellor.js";
import { hunch, hunches, saying } from "./hunch.js";

const panel = document.getElementById("panel");
const closer = () => cmd("close", null, () => select(null), { symbol: "close", cls: "square plain", title: "Close (Esc)" });

const CUT = 3900; // a longer report may have been cut to fit into the state

/** A town on the map: what its governor said last and what it needs, then a box to write in. The rest opens when it is wanted. */
function townPanel({ id }) {
  const sent = trail(), desk = orderDesk(id, () => sent.show()), facts = townFacts(id);
  const top = h("div"), wants = h("section"), letter = h("section"), now = h("div", { class: "now" });
  let unfolded = false, whole = false;
  const body = h("div", { class: "scroll" }, h("div", { class: "body" }, wants, letter, sent.box), facts.box);
  panel.append(top, body, now, desk.form);
  let entire = false, told = null; // whether all of the report is here, and what the server knows about it
  const { id: gid } = townOf(id).governor;
  /** The report is read once its end was in sight here, but only when nothing unread came before it. */
  function tell() {
    const { reportKey, unread, more } = townOf(id).governor;
    if (unread !== 1 || more || told === reportKey || !wasShown(gid, reportKey)) return;
    told = reportKey;
    post("read", { agentId: gid, key: reportKey }).catch((e) => { if (!e.status || e.status === 401) told = null; });
  }
  const look = eyes(gid, body, () => (entire ? [[townOf(id).governor.reportKey, letter.querySelector(".prose, .card-lines")]] : []), tell);
  body.addEventListener("scroll", () => look.look());
  function update() {
    const t = townOf(id), g = t.governor;
    live(top, [t.name, t.charter, t.color, whole], () => head({
      art: crest(t, 44), title: titleOf(t, 17), color: t.color, tools: closer(),
      sub: h("button", { type: "button", class: "charter", "data-k": "charter", "aria-expanded": String(whole), title: whole ? "Show less" : t.charter, onclick: () => { whole = !whole; update(); } }, t.charter),
    }));
    const asks = asked((it) => it.townId === id || Boolean(g.id) && it.agentId === g.id);
    const guesses = hunches(g.id);
    const stops = stopLine(asks);
    live(wants, [stops?.textContent, stops?.href, guesses, g.name, g.status, game.rev], () => [stops && h("div", { class: "chat-call" }, stops), t.capital && g.status === "gone" ? chiefTroubles(t) : !guesses.some((a) => a.stopped) && troubleOf(g), guesses.map((a) => hunch(a, { show: a.type === "maybe" && (() => away.visit(a, () => {})) }))]);
    const busy = !!doing({ agent: g, town: t }), { text, cards = [], writing } = g.letter ?? { text: g.report }, lines = cards.map((c) => cardIn(c, g.reportKey));
    live(letter, [text, lines, writing, lastly(g, lastAt(g, t.founded)), g.name, g.face, g.status, g.unread, g.more, busy, t.color, unfolded], () => {
      const talk = cmd("talk", g.more > 0 ? plural(g.more, "more message") : "Talk to " + g.name, () => away.talk(id), { symbol: "speech", title: `Everything you and ${g.name} said` });
      const from = h("div", { class: "from" }, face(t, 42, busy), h("div", null, h("h3", null, g.name), h("small", null, t.capital ? "Chancellor" : "Governor")), h("small", null, lastly(g, lastAt(g, t.founded))));
      if (!g.report) return h("div", { class: "letter" }, from, h("p", null, g.more > 0 ? "Has not reported yet." : "Has not said anything yet."), h("div", { class: "actions" }, talk));
      const long = !stopOf(text) && (text.length > 460 || text.split("\n").length > 9);
      return h("div", { class: "letter" }, from, text && h("div", { class: "prose" + (long && !unfolded ? " fold" : "") }, saying(text)),
        (lines.length > 0 || writing) && h("div", { class: "card-lines" }, lines.map(cardLine), writing && writingLine()),
        h("div", { class: "actions" }, long && cmd("fold", unfolded ? "Show less" : "Read all", () => { unfolded = !unfolded; update(); }), talk));
    });
    entire = Boolean(g.report) && !letter.querySelector(".fold") && text.length < CUT;
    look.look();
    tell(); // again, when the line was down
    sent.update(g.id);
    if (g.id) nowLine(now, g.id, () => (t.capital ? away.talk(id) : facts.showWorkers())); // a chancellor has no agent until Paseo starts one
    facts.update();
    desk.update();
  }
  return { update, alive: () => townOf(id), stop: look.stop };
}

function tilePanel(hex) {
  const box = h("div"), body = h("div", { class: "body" });
  panel.append(box, body);
  const k = key(hex.q, hex.r);
  return {
    alive: () => true,
    update() {
      const tile = tileAt(hex), known = game.explored.has(k), built = game.built.get(k), owner = ownerAt(hex);
      const near = !built && !townAt(hex) && known && game.state.towns.find((t) => buildable(game.world, game.towns, t, cities()).some((b) => b.key === k));
      const s = known && !built ? site(game.world, taken(), hex) : null;
      const find = findAround(hex);
      live(box, [built?.improvement, owner?.color, owner?.name, known], () => built
        ? head({ art: h("span", { class: "stamp " + built.improvement.status }, building(built.improvement.kind, 54, built.town.color)), written: true, title: built.improvement.title, sub: KINDS[built.improvement.kind].name + " in " + built.town.name, color: built.town.color, tools: closer() })
        : head({ title: known ? landName(tile) : "Unexplored", sub: known ? (owner ? "Land of " + owner.name : "Nobody's land") : "Nobody has been here. A scout can find out what it holds.", color: owner?.color, tools: closer() }));
      live(body, [built?.improvement, near?.id, near?.name, s, known && game.seen.has(k), owner?.name, find], () => {
        const i = built?.improvement, worker = i?.workerId && built.town.workers.find((w) => w.id === i.workerId);
        return [
          i && h("section", null,
            h("p", null, state("building", standingAt(i)), i.status === "done" ? `, level ${i.level}, ${ago(i.at)}` : ""),
            h("p", { class: "muted" }, "On " + landName(tile).toLowerCase() + "."),
            worker ? row1(worker) : i.status === "done" && h("p", { class: "muted" }, "Its worker has gone home."),
            h("div", { class: "actions" }, cmd("town", "Open " + built.town.name, () => select({ type: "town", id: built.town.id }), { symbol: "town" }))),
          find && h("section", null, h("h3", null, find.prepared ? "Site of a prepared town" : "Part of a scout's find"), h("ul", { class: "list" }, findRows([find], (f) => select({ type: "find", id: f.id })))),
          s && s.stars > 0 && h("section", null, h("div", { class: "row" }, stars(s.stars), h("strong", null, "Good place for a town")), h("p", { class: "muted" }, sentence(s.reasons) + ".")),
          near && h("section", null, h("p", null, "Free land in reach of " + near.name + "."),
            h("div", { class: "actions" }, cmd("here", "Build here", () => {
              drafts.get("order:" + near.id).tile = { q: hex.q, r: hex.r };
              select({ type: "town", id: near.id });
              queueMicrotask(() => panel.querySelector("textarea")?.focus());
            }, { symbol: "hammer", cls: "main grow" }))),
          known && !game.seen.has(k) && h("p", { class: "muted" }, "Out of sight. This is how it looked when someone last passed."),
        ];
      });
    },
  };
  function row1(worker) {
    return h("ul", { class: "list" }, row(worker.id, icon("hammer", 24), "Its worker", h("small", null, state("worker", standingOf(worker)), ", " + worker.provider, waitsFor(worker) && ". " + waitsFor(worker)), () => select({ type: "agent", id: worker.id })));
  }
}

function unitPanel({ id }) {
  const top = h("div"), body = h("div", { class: "body" });
  const parts = Array.from({ length: 4 }, () => body.appendChild(h("section")));
  const [doing, wants, choice, end] = parts;
  const desk = unitOf(id).type === "scout" ? researchDesk(id) : null;
  panel.append(top, h("div", { class: "scroll" }, desk?.form || "", desk?.sent.box || "", body));
  return {
    alive: () => unitOf(id),
    update() {
      const u = unitOf(id), from = townOf(u.fromTown), turns = turnsLeft(u), f = u.founding, settler = u.type === "settler";
      const call = attentionFor((a) => a.unitId === id)[0];
      const { study, agent } = u, busy = isResearching(u);
      const does = study ? (study.done ? "It has its answer and is looking for land to match." : { starting: "Packing for the road.", working: "Researching while it explores.", waiting: "Needs your answer to go on.", idle: "Has stopped without finding an answer yet.", held: "Has reached the usage limit. " + goesOn(agent) + ".", paused: "You paused it at its usage limit. Write to it to go on.", error: "Ran into an error.", gone: "Its agent was archived in Paseo." }[agent.status])
        : f ? (turns ? `Founding ${f.name}. Arrives in ${plural(turns, "turn")}.` : `Raising the first roofs of ${f.name}.`)
        : u.stuck ? "There is nothing left to explore from here."
        : u.exploring ? "Exploring on its own."
        : turns ? `Travelling. Arrives in ${plural(turns, "turn")}.`
        : settler ? "Choose where the next town should stand." : "Waiting for orders.";
      live(top, [u.type, u.color, from?.name, f?.name], () => head({ art: h("span", { class: "stamp" }, unitArt(u.type, 54, u.color)), title: f ? "Settlers of " + f.name : unitName(u), sub: from ? "Trained in " + from.name : settler ? "Your first people" : "Knows the way", color: u.color, tools: closer() }));
      const move = !f && cmd("move", "Move", () => aimAt({ type: "move", id }), { symbol: "walk", cls: "grow", title: "Move (M)" });
      const skip = turns > 0 && cmd("skip", "Skip journey", () => run("skip", () => post("unit/skip", { id })), { symbol: "skip", cls: "grow", title: "Arrive now" });
      const here = settler && !f && !turns ? consider({ type: "found", id }, u) : null;
      desk?.update(u);
      const stops = agent?.id && stopLine(asked((it) => it.agentId === agent.id));
      live(wants, [stops?.textContent, stops?.href], () => stops && h("div", { class: "chat-call" }, stops));
      live(doing, [does, turns, study, agent?.id, agent?.status === "gone", f, game.rev, !!call, u.exploring, here?.reason, !!game.spot], () => [
        study && h("div", { class: "letter" }, h("p", null, linked(study.question))),
        h("p", null, does),
        f && h("p", { class: "muted" }, f.charter + ". " + ({ starting: "is starting as its governor.", working: "is its governor and already prepares.", idle: "is its governor, and ready.", waiting: "is its governor and needs your answer.", held: "is its governor, paused at the usage limit. It goes on by itself.", paused: "is its governor. You paused it at its usage limit.", error: "is its governor and in trouble." }[f.status] ?? "").replace(/^(?=.)/, f.governor + " ")),
        here && h("div", { class: "actions" }, cmd("here", "Found town here", () => askToFound(id, u), { symbol: "town", cls: "grow" + (game.spot ? "" : " main"), disabled: !here.ok, title: "Found a town where the settlers stand" })),
        here && !here.ok && h("p", { class: "muted" }, here.reason + "."),
        h("div", { class: "actions" },
          agent?.id && agent.status !== "gone" && cmd("talk", "Talk", () => select({ type: "agent", id: agent.id }), { symbol: "speech", cls: "grow" + (study && !busy ? " main" : "") }),
          move,
          !settler && cmd("explore", u.exploring ? "Stop exploring" : "Explore", () => run("explore", () => post("unit/explore", { id, on: !u.exploring })), { symbol: "compass", cls: "grow", title: "Uncover the map on its own (E)" }),
          skip, call && !turns && cmd("sleep", "Stand by", () => { dismiss(call); select(null); }, { symbol: "rest", cls: "grow", title: "Stop asking until there are new orders" })),
        fault("move"), fault("explore"), fault("skip"),
      ]);
      const spot = game.spot;
      const finds = settler ? game.state.finds.filter((x) => !x.prepared && journey(u, x)) : game.state.finds.filter((x) => x.unitId === id);
      live(choice, [finds, settler && !f && [game.spot, u.q, u.r, turns, game.explored.size, claims().map((c) => c.name)]], () => {
        if (f) return null;
        if (!settler) return finds.length > 0 && [h("h3", null, "What it has found"), h("ul", { class: "list" }, findRows(finds, (x) => select({ type: "find", id: x.id }, { fly: true })))];
        const sites = sitesFor(u);
        const plan = spot && consider({ type: "found", id }, spot);
        return [
          plan && h("div", { class: "letter" },
            h("div", { class: "row" }, h("strong", { class: "grow" }, landName(tileAt(spot))), plan.site?.stars > 0 && stars(plan.site.stars)),
            h("p", null, (plan.site ? sentence(plan.site.reasons) : plan.reason) + ". " + (plan.turns ? "Arrives in " + plural(plan.turns, "turn") + "." : "")),
            cmd("found", "Found a town here", () => askToFound(id, spot), { symbol: "town", cls: "main", disabled: !plan.ok })),
          finds.length > 0 && [h("h3", null, "Found by your scouts"), h("ul", { class: "list" }, findRows(finds, (x) => { chooseSpot(x); flyTo(x); }))],
          h("h3", null, "Good places for a town"),
          sites.length ? h("ul", { class: "list" }, sites.map((s) =>
            row("site:" + key(s.q, s.r), stars(s.stars), landName(tileAt(s)), h("small", null, (s.turns ? plural(s.turns, "turn") : "Right here") + ". " + sentence(s.reasons)), () => { chooseSpot(s); flyTo(s); })))
            : h("p", { class: "muted" }, "None in sight yet. Move on, or send a scout ahead."),
        ];
      });
      live(end, [!!f, busy, game.rev], () => [h("div", { class: "actions" }, f
        ? cmd("off", "Call it off", () => askToAbandon({ id: f.id, name: f.name, wagon: true }), { cls: "danger" })
        : cmd("disband", busy ? "Disband and drop the research" : "Disband", async () => { if (await run("disband", () => post("unit/disband", { id }))) select(null); }, { cls: "danger" })), fault("disband")]);
    },
  };
}

const letters = (trades) => trades.map((t) => {
  const from = townOf(t.from), to = townOf(t.to);
  return from && to && row(t.id, crest(from, 34), from.name + " to " + to.name, [h("small", { class: "say" }, t.text), h("small", null, ago(t.at))], () => select({ type: "town", id: to.id }, { fly: true }));
});
function traderPanel({ id }) {
  const top = h("div"), body = h("div", { class: "body" });
  panel.append(top, body);
  const find = () => tradeRoutes(game.state, game.world).find((r) => "trade:" + r.id === id);
  return {
    alive: find,
    update() {
      const { a, b, latest } = find(), from = latest.from === a.id ? a : b;
      const said = game.state.trades.filter((t) => (t.from === a.id && t.to === b.id) || (t.from === b.id && t.to === a.id)).reverse();
      live(top, [a.name, b.name, from.color], () => head({ art: h("span", { class: "stamp" }, unitArt("trader", 54, from.color)), title: a.name + " and " + b.name, sub: plural(said.length, "message") + " on this road", color: from.color, tools: closer() }));
      live(body, [said, a.name, b.name, Math.floor(Date.now() / 60000)], () => h("ul", { class: "list" }, letters(said)));
    },
  };
}
function tradesPanel() {
  const top = h("div"), body = h("div", { class: "body" });
  panel.append(top, body);
  live(top, [], () => head({ art: icon("trader", 34), title: "Trade", sub: "What the towns tell each other", tools: closer() }));
  return {
    alive: () => true,
    update() {
      const trades = game.state.trades;
      const waiting = game.line === "down" ? "Can't load town messages. Trying again…" : "Loading town messages…";
      live(body, [trades, game.state.cities, trades ? [game.state.towns.map((t) => t.name), Math.floor(Date.now() / 60000)] : waiting], () => [cityRows(), !trades
        ? h("p", { class: "muted" }, waiting)
        : trades.length ? h("ul", { class: "list" }, letters([...trades].reverse())) : h("p", { class: "muted" }, "No messages yet. When one governor writes to another, a trader carries it down the road between them.")]);
    },
  };
}

const KINDS_OF_PANEL = { town: townPanel, tile: tilePanel, unit: unitPanel, find: (sel) => findPanel(sel, panel, closer), agent: (sel) => talkPanel(sel, panel, closer), trader: traderPanel, trades: tradesPanel, messages: () => messagesPanel(panel, closer), recordings: () => tapesPanel(panel, closer), visits: (sel) => visitsPanel(sel, panel, closer), city: (sel) => cityPanel(sel, panel, closer) };
let shown = null, current = null;

/** Where to look when what was selected has gone: a settler becomes a town, a worker leaves a building. */
let last = null;
function successor(sel) {
  if (sel.type === "find") {
    const town = game.state.towns.find((t) => t.prepared && t.notes === sel.id);
    return town ? { type: "town", id: town.id } : null;
  }
  if (!last) return null;
  const town = townAt(last);
  if (sel.type === "unit" && town) return { type: "town", id: town.id };
  return sel.type === "agent" && game.built.has(key(last.q, last.r)) ? { type: "tile", ...last } : null;
}
onRender(function paint() {
  const sel = game.away ? null : game.sel;
  const name = sel && JSON.stringify(sel) + (sel.type === "town" ? townOf(sel.id)?.governor.id ?? "" : "");
  if (name !== shown) {
    current?.stop?.();
    current = null;
    shown = name;
    panel.replaceChildren();
    panel.classList.remove("tall");
    panel.hidden = !sel;
    document.body.classList.toggle("sheeted", !!sel);
    if (sel) {
      current = KINDS_OF_PANEL[sel.type](sel);
      panel.style.animation = "none";
      panel.offsetWidth;
      panel.style.animation = "";
    }
  }
  if (!current) return;
  if (!current.alive()) return select(successor(sel), { fly: false });
  const at = sel.type === "unit" ? unitOf(sel.id) : sel.type === "agent" ? agentOf(sel.id).place : null;
  last = at?.q != null ? { q: at.q, r: at.r } : null;
  current.update();
  if (game.byKeyboard) {
    game.byKeyboard = false;
    panel.querySelector("h2")?.focus({ preventScroll: true });
  }
});

// On a phone the panel is a sheet: drag its top up to grow it, down to shrink or close it.
panel.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".head") || e.target.closest("button") || !matchMedia("(max-width: 700px)").matches) return;
  const from = e.clientY;
  const end = (up) => {
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    const by = up.clientY - from;
    if (by < -30) panel.classList.add("tall");
    else if (by > 30 && panel.classList.contains("tall")) panel.classList.remove("tall");
    else if (by > 30) select(null);
    else if (up.type === "pointerup") panel.classList.toggle("tall");
  };
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
});
