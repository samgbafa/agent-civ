// The line about the check of somebody's rules on the page of a governor or an advisor, with what it found behind a tap.
import { ago, h, linked, live, markdown, plural } from "./dom.js";
import { icon } from "./icons.js";
import { cmd, fault, run, toast } from "./ui.js";
import { findings, post } from "./link.js";
import { date } from "./said.js";
import { game, render } from "./game.js";

/** How a check stands, in one line. */
export function lineOf({ state, at, verdict, count, why }) {
  if (state === "running") return `Rules are being checked, begun ${ago(at)}`;
  if (state === "failed") return `Rules not checked ${date(at)}: ${why}`;
  return `Rules checked ${date(at)}: ${!count ? "good" : verdict === "not yet" ? "not good enough yet, " + plural(count, "finding") : "good after " + plural(count, "change")}`;
}

/** @param of { advisorId } or { townId } */
export function ruleCheck(of) {
  const el = h("section", { class: "rules-check" }), top = h("div"), inside = h("div", { class: "inside" }), key = "rules:" + (of.advisorId ?? of.townId);
  const more = h("details", { hidden: true }, h("summary", null, h("span"), icon("down", 18)), inside), foot = h("div", { class: "actions" });
  let check = null, kept = { id: null };
  el.append(top, more, foot);
  more.addEventListener("toggle", () => {
    if (kept.trouble) kept = { id: null }; // opened again, it is asked for again
    update();
  });
  function load() {
    if (!more.open || kept.id === check.id) return;
    const it = kept = { id: check.id };
    findings(check.id).then((data) => { it.data = data; }, (e) => { it.trouble = e.message; }).finally(render);
  }
  function update(now = check) {
    check = now;
    el.hidden = check === undefined; // an older server
    if (el.hidden) return;
    const line = check && lineOf(check), opens = check?.state === "done" && check.count > 0;
    more.hidden = !opens;
    live(more.querySelector("span"), [opens && line], () => opens && line);
    live(top, [line, opens], () => line && !opens && h("p", { class: "muted", role: "status" }, line));
    if (opens) load();
    live(inside, [opens && more.open, kept.data, kept.trouble], () => !opens || !more.open ? null : kept.trouble ? h("p", { class: "problem", role: "alert" }, kept.trouble) : !kept.data ? h("div", { class: "ghost" })
      : h("ol", null, kept.data.findings.map((f) => h("li", null, h("h4", null, f.title), h("small", null, f.weight === "must" ? "Must change" : "Should change"),
        h("div", { class: "prose" }, markdown(f.evidence)), h("h5", null, "Replacement"), h("div", { class: "words" }, linked(f.replacement)),
        f.player && h("p", { class: "muted" }, "For you to settle: ", linked(f.player))))));
    live(foot, [check?.state === "running", !!check, game.rev], () => [check?.state !== "running" &&
      cmd(key, check ? "Check again" : "Check the rules", async () => { if (await run(key, () => post("rules/check", of))) toast("Another agent reads the rules", { symbol: "search" }); }, { cls: "plain" }), fault(key)]);
  }
  return { el, update };
}
