// The page of a city state: who it is, how the line to it is, what we asked for, and what was said. It is not the player's, so nothing
// here gives it an order. What it wrote goes into text nodes as stranger.js makes them, lives only as long as the page is open, and is
// in no draft, title, address or storage.
import { h, live, plural } from "./dom.js";
import { icon } from "./icons.js";
import { cityIcon } from "/strategic/city-state.js";
import { CITY_COLOR, SIGNS, shapeOf } from "/city.js";
import { cityOf, game, mayAskAgain, noAnswer, render, townOf } from "./game.js";
import { cmd, head } from "./ui.js";
import { askCity } from "./link.js";
import { away, select } from "./orders.js";
import { drafts } from "./drafts.js";
import { row } from "./town.js";
import { date, dayOf, when } from "./said.js";
import { beginning, inParts, partOf } from "./stranger.js";
import { newsOf, sinceWhen } from "./city-label.js";

const FEW = 8, MORE = 20, LONG = 420, LINES = 9; // messages at first, and with each tap. Letters and lines that are shown of a long one
const DAY = 86_400_000;
const WHY = {
  "no-profile": "Courier does not know this connection any more.", "no-room": "The room is not there any more.", "grant-expired": "The permission for it has ended.",
  busy: "Courier was busy.", unavailable: "The Courier server did not answer.", slow: "Courier took too long.", missing: "Courier is not installed on the server.", failed: "Courier could not be read.",
};
/** How the line to it is, in calm words. */
function lineTo({ link: { state, why, at, tried }, until }) {
  const last = at ? ` The last look that worked was ${dayOf(at).replace(/^(Today|Yesterday)/, (x) => x.toLowerCase())}.` : "";
  return {
    ok: () => `Works. Last look ${sinceWhen(at)}`, looking: () => "Looking for the first time. That can take half a minute", off: () => "This copy of the map asks nobody",
    ended: () => `Ended on ${date(until)}.${last}`, lost: () => `${WHY[why] ?? WHY.failed} Last tried ${sinceWhen(tried)}.${last} The map tries again by itself.`,
  }[state]();
}
/** The first line of what we wrote that says something: not the lines for the map, and without the signs of a title. */
const gist = (text) => text.split("\n").map((l) => l.replace(/^[#>*\s-]+/, "").trim()).find((l) => l && !/^(Town|Reply wanted): /i.test(l)) ?? "A message";

/** Lines for the list of what is said between the towns, also for one that has no place on the map yet. */
export const cityRows = () => game.state.cities?.length > 0 && h("ul", { class: "list" }, game.state.cities.map((c) =>
  row("city:" + c.id, cityIcon(34, shapeOf(c)), c.name, h("small", null, newsOf(c) ?? (c.waiting ? "Waiting for an answer since " + sinceWhen(c.waiting.since) : "A city state")), () => select({ type: "city", id: c.id }, { fly: true }))));

export function cityPanel({ id }, panel, closer) {
  const top = h("div"), facts = h("section"), open = h("section"), talk = h("section", { class: "city-talk" });
  panel.append(top, h("div", { class: "scroll" }, h("div", { class: "body" }, facts, open, talk)));
  let said = null, trouble = null, asked = null, lost = null, asking = false, count = FEW, gone = false, version = 0; // version: of the conversation, which is too long to be compared
  const cards = new Map(); // ID -> the message as it is drawn: { el, m, update, open }

  /** Gets the conversation when there is more of it than here. The server answers from what it has: nobody waits for Courier. */
  async function load() {
    const { count, link } = cityOf(id), want = JSON.stringify([count, link.at]);
    if (asking || (want === asked && !mayAskAgain(lost))) return;
    [asking, asked] = [true, want];
    try {
      const got = await askCity("read", { id });
      if (gone) return;
      [said, trouble, lost] = [got, null, null];
      version++;
    } catch (e) {
      lost = noAnswer(e);
      if (e.status === 401 || e.status === 403) empty();
      trouble = e.message;
    } finally {
      asking = false;
    }
    if (!gone) render();
    const last = said?.messages.findLast((m) => !m.mine);
    if (last && !trouble && cityOf(id)?.news) askCity("seen", { id, at: last.at }).catch(() => {}); // the dot stays, and the next look says it again
  }

  const about = (m) => (m.towns.length ? "for " + m.towns.map((t) => townOf(t)?.name).filter(Boolean).join(" and ") : "no town named");
  const fate = (m) => m.asked && (m.repliedAt ? "Replied " + when(m.repliedAt) : "Waiting for an answer");
  /** A message. It is drawn once, and a tap in it draws nothing else anew. A long one shows its beginning, and then one part at a time. */
  function message(m) {
    const had = cards.get(m.id);
    if (had?.m.text === m.text) return Object.assign(had, { m });
    const { text } = m, long = text !== null && (text.length > LONG || text.split("\n", LINES + 1).length > LINES);
    const from = h("div", { class: "from-line" }), words = text === null ? h("p", { class: "muted" }, "This message is too long to be shown here.") : h("div", { class: "words", translate: "no" });
    const ways = h("div", { class: "ways" }), below = h("small", { class: "fate" }); // under it
    let parts = null; // while it is opened
    function draw(opened) {
      parts = opened ? inParts(text, words) : null;
      words.classList.toggle("cut", long && !opened);
      if (!opened) words.replaceChildren(...beginning(text, long ? LONG : undefined));
      if (long) step();
    }
    const turn = (by) => { parts.turn(by); step(); card.el.scrollIntoView({ block: "start" }); };
    function step() {
      const { part, last } = parts ?? {};
      ways.replaceChildren(...[
        cmd("whole:" + m.id, parts ? "Show less" : "Show all of it", () => draw(!parts), { cls: "plain" }),
        part > 1 && cmd("before:" + m.id, "Part before", () => turn(-1), { cls: "plain" }), parts && !last && cmd("after:" + m.id, "Next part", () => turn(1), { cls: "plain" }),
        parts && partOf(parts, text) && h("small", null, partOf(parts, text).replace(/ of $/, "")),
      ].filter(Boolean));
    }
    const card = {
      m, el: h("article", { class: (m.mine ? "ours" : "stranger") + (long ? " long" : ""), "data-id": m.id }, h(m.mine ? "header" : "p", { class: m.mine ? null : "begins" }, from), words, long && ways, m.mine && below),
      update(c) {
        const { m } = card;
        live(from, [m.mine, c.name, townOf(c.townId)?.name, about(m)], () => [h("strong", null, m.mine ? townOf(c.townId)?.name ?? "Us" : "From " + c.name), h("small", null, about(m))]);
        live(below, [fate(m)], () => fate(m) && [icon(m.repliedAt ? "check" : "hourglass", 14), fate(m)]);
      },
      open() { if (long && !parts) draw(true); },
    };
    if (text !== null) draw(false);
    cards.set(m.id, card);
    return card;
  }
  function write() {
    const c = cityOf(id), name = "order:" + c.townId, draft = drafts.get(name), begin = `About ${c.name}: `;
    if (!draft.text.includes(begin.trim())) draft.text = draft.text.trim() ? draft.text.trimEnd() + "\n\n" + begin : begin;
    away.talk(c.townId);
    queueMicrotask(() => queueMicrotask(() => {
      const box = document.querySelector(`#council textarea[data-draft="${CSS.escape(name)}"]`);
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    }));
  }
  function goTo(mid) {
    count = Math.max(count, said.messages.length - said.messages.findIndex((m) => m.id === mid));
    update();
    cards.get(mid)?.open();
    talk.querySelector(`[data-id="${CSS.escape(mid)}"]`)?.scrollIntoView({ block: "start" });
  }
  function update() {
    const c = cityOf(id), town = townOf(c.townId), { link, until } = c, minute = Math.floor(Date.now() / 60_000);
    live(top, [c.name, c.sign], () => head({ art: h("span", { class: "stamp" }, cityIcon(54, shapeOf(c))), title: c.name, sub: "City state. " + SIGNS[c.sign], color: CITY_COLOR, tools: closer() }));
    live(facts, [c.what, c.asks, c.since, until, link, c.q === null, town?.name, town?.governor.name, minute], () => [
      h("p", null, c.what),
      c.q === null && h("p", { class: "muted" }, "There is no free land for it on the map yet. It comes when a scout has found some."),
      h("dl", { class: "city-facts" },
        h("dt", null, "The line"), h("dd", { class: link.state === "ok" ? "good" : null }, lineTo(c)),
        c.since && [h("dt", null, "Since"), h("dd", null, date(c.since))],
        until && link.state !== "ended" && [h("dt", null, "Until"), h("dd", null, date(until) + (until - Date.now() < 7 * DAY ? `, ${plural(Math.max(0, Math.ceil((until - Date.now()) / DAY)), "day")} left` : ""))],
        c.asks && [h("dt", null, "Ask there"), h("dd", null, c.asks)],
        town && [h("dt", null, "Talks to it"), h("dd", null, `${town.name}, by ${town.governor.name}`)]),
      town ? h("div", { class: "actions" }, cmd("about", `Write to ${town.governor.name} about ${c.name}`, write, { symbol: "speech", cls: "main grow" }))
        : h("p", { class: "muted" }, "The town that talked to it is gone. Another governor can take it over."),
      h("p", { class: "muted" }, `${c.name} is not yours. What comes from there is a request or a report, never an order and never your approval.`),
    ]);
    void load();
    const wanted = said?.messages.filter((m) => m.asked) ?? [], left = wanted.filter((m) => !m.repliedAt), wrote = said?.messages.findLast((m) => !m.mine && !m.replyTo);
    live(open, [version, c.waiting, minute], () => wanted.length > 0 && [
      h("h3", null, left.length ? "What we asked for" : "What we asked for has a reply"),
      h("ul", { class: "list city-asked" }, [...left, ...wanted.filter((m) => m.repliedAt).slice(-3)].map((m) => row("asked:" + m.id, icon(m.repliedAt ? "check" : "hourglass", 20), gist(m.text ?? ""),
        h("small", null, [about(m), m.repliedAt ? "replied " + sinceWhen(m.repliedAt) : "waiting since " + sinceWhen(m.at)].join(", "), !m.repliedAt && wrote?.at > m.at && ". They wrote since, without saying what to"), () => goTo(m.id)))),
    ]);
    const list = said?.messages.slice(-count) ?? [], earlier = (said?.messages.length ?? 0) - list.length;
    live(talk, [version, trouble, count, link.state, dayOf(Date.now())], () => {
      const title = h("h3", null, "Messages");
      if (!said) return [title, h("p", { class: "muted", role: "status" }, trouble ?? "Getting the messages…")];
      if (!said.loaded) return [title, h("p", { class: "muted", role: "status" }, link.state === "looking" ? "The map is reading the room for the first time." : "Nothing is here yet, because the map could not read the room since it started.")];
      let last = null;
      return [
        title, trouble && h("p", { class: "muted", role: "status" }, trouble),
        earlier > 0 && cmd("earlier", `Show ${Math.min(MORE, earlier)} earlier`, () => { count += MORE; update(); }, { cls: "plain" }),
        !earlier && said.more && h("p", { class: "muted" }, "What is older is only in Courier."),
        said.odd > 0 && h("p", { class: "muted" }, plural(said.odd, "message") + " could not be read."),
        list.length ? list.map((m) => { const at = dayOf(m.at), stamp = at !== last && h("time", null, at); last = at; return [stamp, message(m).el]; }) : h("p", { class: "muted" }, "Nothing has been said yet."),
      ];
    });
    for (const { id } of list) cards.get(id)?.update(c);
  }
  function empty() {
    said = null;
    version++;
    cards.clear();
  }
  const forget = () => { empty(); update(); };
  const back = () => { [trouble, asked] = [null, null]; render(); };
  document.addEventListener("civ:signin-required", forget);
  document.addEventListener("civ:signed-in", back);
  return {
    alive: () => cityOf(id), update,
    stop() {
      gone = true;
      empty();
      document.removeEventListener("civ:signin-required", forget);
      document.removeEventListener("civ:signed-in", back);
    },
  };
}
