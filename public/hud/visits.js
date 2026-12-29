// The visits of advisors, wherever they show: on the map, in a town, and as lines that lead to a whole report.
import { advisorOf, game, landName, mayAskAgain, noAnswer, render, tileAt, townOf } from "./game.js";
import { key } from "/world.js";
import { ago, h, linked, live, plural } from "./dom.js";
import { crest, icon } from "./icons.js";
import { cmd, head } from "./ui.js";
import { records } from "./link.js";
import { away, select } from "./orders.js";
import { goTo } from "./decision.js";
import { visitAt } from "./route.js";
import { goesOn } from "./labels.js";
import { when } from "./said.js";
import { isRunning, posts, strayed, visitsTo } from "./advice.js";
import { advisors, portrait } from "./advisors.js";

const FEW = 5; // lines before the rest is asked for

// ---- What is too long for the state

const kept = new Map(); // advisor ID -> { data, trouble, sign, asking, rev, lost }
/** The job, whole reports and earlier lessons of an advisor. They are asked for when somebody looks, and again when they have changed. */
export function recordsOf(a) {
  if (!kept.has(a.id)) kept.set(a.id, { data: null, trouble: null, sign: null, asking: false, rev: 0 });
  const it = kept.get(a.id), jobs = game.state.decisions.filter((d) => d.advisorId === a.id).map((d) => d.state);
  const sign = JSON.stringify([a.visits.map((v) => [v.id, v.state]), a.lessons, a.trouble, a.specialty, a.when, a.wideReading, jobs]);
  if ((it.sign !== sign || mayAskAgain(it.lost)) && !it.asking) {
    Object.assign(it, { sign, asking: true });
    records(a.id).then((data) => Object.assign(it, { data, trouble: null, lost: null }), (e) => { Object.assign(it, { trouble: e.message, lost: noAnswer(e) }); }).finally(() => {
      it.asking = false;
      it.rev++;
      render();
    });
  }
  return it;
}
/** Asks for them again with the next look. */
export function recordsAgain(id) {
  const it = kept.get(id);
  if (it) it.sign = null;
  render();
}
/** What a visit wrote: its text, null when there is none, or undefined as long as it is not here. */
export const reportOf = (a, visit) => recordsOf(a).data?.reports.find((r) => r.id === visit.id)?.text;

// ---- One line for a visit

/** How a visit is doing, or how it ended. */
export const stateOf = (v) => (v.held ? (v.safetyStop ? "Stopped by a safety check. " : "Paused at the usage limit. ") + goesOn(v) : null) ?? ({ waiting: v.why ?? "Waits for its turn", reported: "Reported", failed: "Did not happen" })[v.state] ?? "Looking since " + when(v.startedAt).replace("Yesterday", "yesterday");
/** Titles and reasons come as parts of a sentence. */
export const begin = (text) => text.replace(/^./u, (c) => c.toUpperCase());
export const mark = (v) => strayed(v) && h("span", { class: "strayed" }, icon("seal", 16), begin(strayed(v)));
const whyNot = (v) => begin(v.why).replace(/\.?$/, ". ") + "Nothing was checked.";
/** Where it looks, inside the town: a building, or the land. */
export function spotOf(v) {
  if (v.q == null) return "";
  const built = game.built.get(key(v.q, v.r))?.improvement.title;
  return built ? `, at "${built}"` : ", on " + landName(tileAt(v)).toLowerCase();
}

/** @param inTown whether it stands in the list of a town, where the advisor is what tells them apart */
function row({ advisor: a, visit: v }, inTown) {
  const town = townOf(v.townId);
  return h("li", null, goTo(visitAt(a.id, v.id), { "data-k": v.id }, h("span", { class: "art" }, inTown ? portrait(a, 38) : town ? crest(town, 32) : icon("town", 26)),
    h("span", { class: "grow" },
      h("strong", null, begin(v.title)), h("small", null, `${inTown ? a.name : v.town}. ${stateOf(v)}`, v.endedAt && h("time", null, " " + when(v.endedAt).replace("Yesterday", "yesterday"))),
      (v.summary || v.state === "failed") && h("span", { class: "gist" }, v.state === "failed" ? whyNot(v) : v.summary),
      v.notChecked && h("span", { class: "gist left" }, h("b", null, "Not checked: "), v.notChecked), mark(v))));
}
/** Visits as lines, newest first, a few until more are wanted: { box, update(list) }. list: [{ advisor, visit }]. none: what to say instead */
export function visitList(inTown = false, none = () => null) {
  const box = h("div", { class: "visits-of" });
  let all = false, list = [];
  function update(now = list) {
    list = now;
    const from = [...new Set(list.map((x) => x.advisor))].map((a) => [a.id, a.name, a.face, a.agent.status]);
    live(box, [list.map(({ visit: v }) => [v.id, v.state, v.state === "waiting" && v.why, v.held && stateOf(v), v.outside.length, townOf(v.townId)?.color, v.endedAt && when(v.endedAt)]), from, all], () => list.length ? [
      h("ul", { class: "visit-rows" }, list.slice(0, all ? undefined : FEW).map((x) => row(x, inTown))),
      list.length > FEW && cmd("all-visits", all ? "Show fewer" : `Show all ${list.length}`, () => { all = !all; update(); }, { cls: "plain" }),
    ] : h("p", { class: "muted" }, none()));
  }
  return { box, update };
}

/** The visits to a town as a line that opens, for the facts about it. It is not there as long as no advisor came. */
export function townVisits(id, part) {
  const list = visitList(true);
  part.inside.append(list.box);
  part.el.hidden = true;
  const paint = () => part.el.open && list.update(visitsTo(id, advisors()));
  part.el.addEventListener("toggle", paint);
  return () => {
    if (!advisors().length) return void (part.el.hidden = true);
    const all = visitsTo(id, advisors()), now = [...new Set(all.filter((x) => isRunning(x.visit)).map((x) => x.advisor.name))];
    part.el.hidden = !all.length;
    part.note(now.length > 1 ? `${now.length} are looking` : now.length ? now[0] + " is looking" : String(all.length));
    paint();
  };
}

// ---- On the map

/** What stands on the map for visits that run: [{ id, q, r, onTile, sign, build, label }]. */
export const tokens = () => !advisors().length ? [] : posts(advisors(), game.state.towns).map((post) => {
  const who = [...new Set(post.all.map((x) => x.advisor))], [first] = post.all, name = townOf(post.townId).name;
  return {
    ...post, onTile: post.id !== post.townId, sign: [post.all.length, who.map((a) => [a.id, a.face, a.agent.status, a.agent.unread])],
    label: post.all.length > 1 ? `${post.all.length} visits in ${name}, by ${who.map((a) => a.name).join(", ")}` : `${first.advisor.name} is looking at ${first.visit.title}, in ${name}`,
    build: () => [who.slice(0, 3).map((a) => portrait(a, 36)), h("i", { class: "badge" }, post.all.length > who.length || who.length > 3 ? post.all.length : icon("search", 12))],
  };
});
const postOf = (id) => posts(advisors(), game.state.towns).find((p) => p.id === id);
/** Where the visits of a selection stand, or undefined when they are over. */
export const placeOfVisits = (id) => advisors().length ? postOf(id) : undefined;
/** What to show on the map for an advisor or one of its visits, or null. */
export function onMap(advisor, visitId) {
  const visit = advisor.visits.find((v) => v.id === visitId), post = posts([advisor], game.state.towns).find((p) => !visit || p.all.some((x) => x.visit === visit));
  if (post) return { type: "visits", id: post.id };
  if (!visit || !townOf(visit.townId)) return null;
  return visit.q == null ? { type: "town", id: visit.townId } : { type: "tile", q: visit.q, r: visit.r };
}

/** Who looks at what in one place. It stays open when a visit is over, and then says what came of it. */
export function visitsPanel({ id }, panel, closer) {
  const top = h("div"), body = h("div", { class: "body visits-here" });
  const shown = new Map(); // visit ID -> advisor ID, for all that were seen here
  panel.append(top, body);
  const all = () => [...shown].map(([vid, aid]) => ({ advisor: advisorOf(aid), visit: advisorOf(aid)?.visits.find((v) => v.id === vid) })).filter((x) => x.visit);
  const look = () => postOf(id)?.all.forEach(({ advisor, visit }) => shown.set(visit.id, advisor.id));
  return {
    alive() { look(); return all().length > 0; },
    update() {
      const list = all(), who = [...new Set(list.map((x) => x.advisor))], town = townOf(list[0].visit.townId), going = list.filter((x) => isRunning(x.visit)).length;
      live(top, [who.map((a) => [a.id, a.name, a.face, a.agent.status]), town?.name, list.length, going], () => head({
        art: h("span", { class: "looker" }, who.slice(0, 3).map((a) => portrait(a, 44))), title: list.length > 1 ? plural(list.length, "visit") : who[0].name,
        sub: (going ? "Looking at work in " : "Was in ") + list[0].visit.town, tools: closer(),
      }));
      const now = [list.map(({ visit: v }) => spotOf(v)), Math.floor(Date.now() / 60_000)], open = town && cmd("town", "Open " + town.name, () => select({ type: "town", id: town.id }), { symbol: "town", cls: "plain" });
      live(body, [list.map(({ advisor, visit: v }) => [advisor.name, v.id, v.state, v.held, v.outside.length, v.summary]), town?.name, now], () => list.map(({ advisor: a, visit: v }) =>
        h("section", null, h("h3", { class: "plain" }, begin(v.title)),
          h("p", { class: "muted" }, begin((list.length > 1 ? a.name + ", " : "") + (v.held ? stateOf(v) : (isRunning(v) ? `since ${when(v.startedAt)}, ${ago(v.startedAt)}` : stateOf(v).toLowerCase()) + spotOf(v)))),
          v.summary && h("p", null, linked(v.summary)), v.state === "failed" && h("p", null, whyNot(v)), mark(v),
          h("div", { class: "actions" }, !isRunning(v) && goTo(visitAt(a.id, v.id), { class: "btn" }, icon("scroll", 18), "Read the report"),
            cmd("talk:" + v.id, "Talk to " + a.name, () => away.talk(a.id), { symbol: "speech" }), list.length === 1 && open))).concat(list.length > 1 && open ? h("div", { class: "actions" }, open) : []));
    },
  };
}
