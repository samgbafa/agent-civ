// What the chancellor directed, for the player: to whom, when, what, and what came back. It is too long for the state, which only has a sign of
// it. So it is asked for when somebody looks, and again when the sign is another one.
import { h, live, markdown, plural } from "./dom.js";
import { advisorOf, chancellorOf, game, mayAskAgain, noAnswer, render, townOf } from "./game.js";
import { face } from "./faces.js";
import { icon } from "./icons.js";
import { cmd } from "./ui.js";
import { directions } from "./link.js";
import { oneLine, when } from "./said.js";
import { portrait } from "./advisors.js";
import { DIRECTIONS, OFFICE } from "./chancellor.js";
import { goTo } from "./decision.js";
import { talkAt } from "./route.js";

const MOST = 20, LONG = 460;
const it = { list: null, trouble: null, sign: null, asking: false, lost: null };
function look(sign) {
  if (it.asking || (it.sign === sign && !mayAskAgain(it.lost))) return;
  Object.assign(it, { sign, asking: true });
  directions().then((list) => Object.assign(it, { list, trouble: null, lost: null }), (e) => Object.assign(it, { trouble: e.message, lost: noAnswer(e) }))
    .finally(() => { it.asking = false; render(); });
}

const at = (time) => when(time).replace("Yesterday", "yesterday");
const PLAIN = {
  delivered: (t) => (t.answer ? `Answered, ${at(t.answeredAt)}` : `Has it since ${at(t.at)}, no answer yet`),
  refused: () => "Did not get it", unsure: () => "Nobody knows whether it arrived", dropped: () => "You discarded it",
};
/** One receiver, and what came back. Long answers open. */
function receiver(t) {
  const town = townOf(t.id), advisor = advisorOf(t.id), bad = ["refused", "unsure"].includes(t.state);
  const says = PLAIN[t.state]?.(t) ?? "Not delivered yet", why = t.why && t.state !== "delivered" ? `: ${t.why.replace(/\.$/, "")}` : "";
  const who = [town ? face(town, 34) : advisor ? portrait(advisor, 34) : icon("scroll", 22), h("span", { class: "grow" }, h("strong", null, t.name, t.town && h("small", null, " " + t.town)),
    h("small", { class: bad ? "problem" : null }, says + why), t.answer && h("span", { class: "gist" }, oneLine(t.answer)))];
  return h("li", { "data-k": t.id }, t.answer ? h("details", { class: "came-back" }, h("summary", null, who, icon("down", 18)), h("div", { class: "prose" }, markdown(t.answer)), (town || advisor) && goTo(talkAt(t.id), { class: "btn plain" }, icon("speech", 18), "Open the conversation"))
    : h("div", { class: "came-back" }, who));
}

/** As a list, newest first: { box, update }. few: only so many, with a way to all of them. */
export function directionList(few = 0) {
  const box = h("div", { class: "directions" }), rows = new Map(); // number -> its element, so that what is open stays open
  let all = false;
  function row(d) {
    if (!rows.has(d.n)) rows.set(d.n, { el: h("article", { class: "direction" }), whole: false });
    const { el } = rows.get(d.n), long = d.text.length > LONG || d.text.split("\n").length > 9;
    const paint = () => {
      const { whole } = rows.get(d.n);
      live(el, [d, whole, d.to.map((t) => [townOf(t.id)?.governor.face, townOf(t.id)?.color, advisorOf(t.id)?.agent.status]), at(d.at)], () => [
        h("header", null, h("b", null, `To ${d.to.length > 3 ? plural(d.to.length, "receiver") : d.to.map((t) => t.town ?? t.name).join(", ")}`), h("time", null, when(d.at))),
        h("div", { class: "prose" + (long && !whole ? " fold" : "") }, markdown(d.text)),
        long && cmd("whole:" + d.n, whole ? "Show less" : "Read all", () => { rows.get(d.n).whole = !whole; paint(); }, { cls: "plain" }),
        h("ul", null, d.to.map(receiver))]);
    };
    paint();
    return el;
  }
  function update() {
    const { directed, governor } = chancellorOf(OFFICE);
    if (!directed?.count) return void live(box, [governor.name], () => h("p", { class: "muted" }, `${governor.name} has not directed anybody yet.`));
    look(directed.sign);
    const { list, trouble } = it;
    if (!list) return void live(box, [trouble], () => (trouble ? h("p", { class: "problem", role: "alert" }, trouble) : h("div", { class: "ghost" })));
    const shown = list.slice(0, few || (all ? undefined : MOST)), els = shown.map(row);
    live(box, [shown.map((d) => d.n), list.length, all], () => [els,
      few ? goTo(DIRECTIONS, { class: "btn plain" }, list.length > few ? `All ${list.length} directions` : "Open the list", icon("forward", 18))
        : list.length > MOST && cmd("all", all ? "Show fewer" : `Show all ${list.length}`, () => { all = !all; update(); }, { cls: "plain" })]);
  }
  return { box, update };
}
