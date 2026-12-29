// History: what the player decided, and what nobody needs any more, newest first by day.
import { game } from "./game.js";
import { h, live } from "./dom.js";
import { address, historyAt, reportsAt } from "./route.js";
import { artOf } from "./decision.js";
import { allowedNow, pastApprovals } from "./approvals.js";
import {
  decisions,
  lifeOf,
  lifeOfReport,
  mineOf,
  nameOf,
  needsCard,
  reports,
  saidOn,
} from "./decisions.js";
import { historyDays, historyTime } from "./history.js";
import { forLater } from "./life.js";
import { bare } from "./said.js";

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });

function historyEntry(d) {
  const { phase, reason } = lifeOf(d), m = mineOf(d), who = nameOf(d), said = saidOn(d);
  const words = said && [said.option?.label, d.questions ? bare(said.text) : said.text, said.files.map((f) => f.name).join(", ")].filter(Boolean).join(". ");
  const onItsWay = `On its way to ${who}`;
  const detail = phase === "leaving" ? [m?.receipt ? "Saved by the map" : m?.path === "decision/dismiss" ? "Putting it aside" : onItsWay, words].filter(Boolean).join(": ")
    : phase === "late" && words ? "Came too late: " + words
    : d.state !== "answered" ? [d.reason === "It was asked anew" ? "Asked anew" : d.reason || "Not needed any more", d.note].filter(Boolean).join(": ")
    : phase === "waiting" ? [reason ? `Waiting: ${reason}` : d.answer.delivery === "checking" ? "Checking whether it arrived" : onItsWay, words].filter(Boolean).join(": ")
    : words || "Settled in the conversation";
  return { d, id: d.id, at: historyTime(d, phase === "leaving" ? m.at : null), who, detail };
}
function historyRow({ d, at, who, detail, title, person, more, votes }) {
  if (!d) return h("li", { class: "past-approval" }, h("span", { class: "art" }, artOf(person, 32)),
    h("div", { class: "grow" }, h("span", { class: "history-by" }, who), h("strong", null, title), h("span", { class: "came" }, detail), more),
    h("time", { datetime: new Date(at).toISOString(), title: new Date(at).toLocaleString() }, clock.format(at)), votes());
  const dest = address(d.kind === "report" ? reportsAt(d.id) : historyAt(d.id));
  return h("li", null, h("a", { href: dest, "data-go": dest, "data-k": d.id },
    h("span", { class: "art" }, artOf(d, 32)), h("span", { class: "grow" }, h("span", { class: "history-by" }, who), h("strong", null, d.question ?? d.title), h("span", { class: "came" }, detail)),
    h("time", { datetime: new Date(at).toISOString(), title: new Date(at).toLocaleString() }, clock.format(at))));
}

export function historyList() {
  const body = h("div", { class: "body decision-history", tabindex: 0, role: "region", "aria-label": "Decision history" });
  return { body, update() {
    const archived = reports().flatMap((r) => {
      const { phase, archivedAt } = lifeOfReport(r);
      return archivedAt == null ? [] : [{ d: r, id: r.id, at: archivedAt, who: nameOf(r), detail: (phase === "expired" ? "Report, expired" : "Report, done") + (r.rewordedAt > archivedAt ? ". Written again since, with nothing new" : "") }];
    });
    const days = historyDays(decisions().filter((d) => !forLater(lifeOf(d)) && !needsCard(d)).map(historyEntry).concat(archived, pastApprovals())), now = new Date();
    const today = now.setHours(0, 0, 0, 0), allowed = allowedNow(), yesterday = now.setDate(now.getDate() - 1);
    live(body, [today, [...days.values()].flatMap((past) => past.map(({ id, at, who, detail, d, vote, talk }) => [id, at, who, detail, d?.question ?? d?.title, vote, talk])), allowed.data, game.rev], () => [allowed.el(), days.size
      ? [...days].map(([day, past]) => h("section", { class: "history-day" }, h("h2", null, day === today ? "Today" : day === yesterday ? "Yesterday" : date.format(day)), h("ul", { class: "settled" }, past.map(historyRow))))
      : h("p", { class: "soft" }, "Nothing in History yet.")]);
  } };
}
