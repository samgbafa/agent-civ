// The page on which the player goes through held-back feedback, one text at a time. A text is in this page's memory only as long
// as it is on the screen: in no draft, state, address, title, storage or message.
import { choiceGestures, game, mayAskAgain, noAnswer, render } from "./game.js";
import { h, live, plural } from "./dom.js";
import { reveal } from "./held-text.js";
import { icon } from "./icons.js";
import { drafts, putBack } from "./drafts.js";
import { inboxAt } from "./route.js";
import { goTo } from "./decision.js";
import { CHOICES, TEXT_CHANGED, boxOf, originalOf, whyOf } from "./held-rules.js";
import { choose, correct, failed, holdOf, isBroken, isKnown, leftover, listener, look, noteOn, odd, open, slow, takeBack, tryAgain } from "./held.js";
import { askHeld } from "./link.js";
import { select } from "./orders.js";
import { dayOf } from "./said.js";
import { strangerText } from "./stranger.js";
import { cmd, toast } from "./ui.js";
import { holdsBack, isComing, isListening, speakable } from "./voice.js";
import { signInNeeded } from "/signin.js";

const SETTLE_MS = 500; // so long a new text stands there before it takes a choice: a second tap was meant for the one before
const AGAIN_MS = 3000; // when the check was busy
const MOST_WORDS = 8000; // the server has the same limit
const KIND = { report: "Feedback report", issue: "GitHub issue" };
/** What it is. The ID of an issue names its place, and has been checked. */
const kindOf = (it) => `${KIND[it.kind] ?? "Feedback"} ${/^\w+\/(.+)@/.exec(it.id)?.[1] ?? ""}`.trim();
const when = (at) => (at ? dayOf(at) : "a time that the check does not say");
/** A line that others may have written, with codes for what is not ordinary in it. */
const plain = (text) => reveal(text).pages.flat().map((part) => part.text).join("");
const skipped = new Set(); // holds that the player went past. One that nobody can open would stand in the way each time

export function heldPage() {
  // The one on the screen: { it, state, text?, seen?, ready }, and what came with it. text: as strangerText has it. seen: whether its end was in sight. state: "loading", "ok", or why its text is not there: "long"
  // for more than somebody can read here, "lost" when its original does not exist any more, "failed" when the check did not give it.
  let now = null;
  let wanted = null, writing = false, stopped = false;
  const says = h("div", { class: "held-says", role: "status" }), about = h("div", { class: "held-about" }), place = h("div"), parts = h("div", { class: "held-parts" }), rest = h("div", { class: "held-rest" });
  const body = h("div", { class: "body inbox held", tabindex: 0, role: "region", "aria-label": "Held-back feedback" }, says, about, place, parts, rest);
  const words = h("div", { class: "held-words" }), hint = h("p", { class: "soft", role: "status" }), both = h("div", { class: "held-choices", role: "group", "aria-label": "What becomes of it" }), ways = h("div", { class: "held-ways" });
  // It is no form that is ever sent, but a box with a microphone wants to stand in one.
  const foot = h("form", { class: "decision held-foot", onsubmit: (e) => e.preventDefault() }, words, hint, both, ways);

  function leave() {
    eye.disconnect();
    now = null;
    writing = false;
    place.replaceChildren();
    words.replaceChildren();
  }
  async function show(it) {
    leave();
    const mine = now = { it, state: "loading", ready: Infinity };
    choiceGestures.pauseAnswers(holdOf(it), SETTLE_MS);
    foot.dataset.id = holdOf(it);
    body.scrollTop = 0;
    render();
    let got;
    try {
      got = await askHeld("show", { id: it.id });
    } catch (error) {
      got = { state: "failed", lost: noAnswer(error) };
    }
    if (now !== mine || stopped) return; // the text goes no further
    if (got.state === "busy") return void setTimeout(() => { if (now === mine && !stopped) void show(it); }, AGAIN_MS);
    const { text, ...more } = got;
    if (got.state === "gone") {
      skipped.add(holdOf(it));
      toast("That one was decided already. Here is what comes next.");
      leave();
      void look(true);
      return render();
    }
    Object.assign(mine, more);
    if (got.state === "failed") return render();
    if (got.state !== "lost" && got.hold !== it.hold) foot.dataset.id = holdOf(mine.it = correct(it, got));
    settle();
    if (got.state === "ok") {
      place.replaceChildren((mine.text = strangerText(text)).el);
      watch();
    }
    render();
  }
  // Whoever lets a text through has been at its end. It can be far below, and a phone shows no sign of that.
  const eye = new IntersectionObserver((all) => {
    const { isIntersecting, target } = all.at(-1);
    if (!isIntersecting || now?.text?.end !== target || !now.text.shown.last || now.seen) return;
    now.seen = true;
    render();
  }, { root: body });
  function watch() {
    eye.disconnect();
    // The marker is reused between parts. Only the last part can qualify.
    if (now.text.shown.last && !now.seen) eye.observe(now.text.end);
  }
  function settle() {
    now.ready = performance.now() + SETTLE_MS;
    setTimeout(render, SETTLE_MS + 20);
  }
  function turn(by) {
    now.text.turn(by);
    watch();
    settle();
    place.scrollIntoView();
    render();
  }
  /** What can be chosen: anything can be dropped. Only what the player could really read, down to its end, can be let through. */
  const may = (decision) => (decision === "pass" ? now?.state === "ok" && Boolean(now.seen) && now.why === null : ["ok", "long", "lost"].includes(now?.state));
  function give(decision) {
    if (!may(decision) || performance.now() < now.ready || holdsBack(drafts.get(boxOf(now.it.id)))) return;
    const { it, sha256 = "-" } = now; // nothing was read of one that is lost
    leave(); // the next tap is about something else, also when it comes before the page is drawn anew
    choose(it, sha256, decision);
    render();
  }
  const onBack = ({ detail: { hold } }) => { wanted = hold; skipped.delete(hold); render(); };
  document.addEventListener("held-back-again", onBack);
  const onChanged = (e) => { if (!now) e.preventDefault(); };
  document.addEventListener("held-changed", onChanged);
  // A stranger's text does not stay behind the window to sign in, and nobody is asked for the next one meanwhile.
  const onOut = () => leave(), onIn = () => { void look(true); render(); };
  document.addEventListener("civ:signin-required", onOut);
  document.addEventListener("civ:signed-in", onIn);
  void look(true);

  /** The box for the player's own words. It stays the same while the text on the screen does. */
  function wordsOf(it) {
    const draft = drafts.get(boxOf(it.id));
    const text = h("textarea", { "data-draft": boxOf(it.id), rows: 1, maxlength: MOST_WORDS, value: draft.text, autocomplete: "off", "aria-label": "Your own words to " + listener().name, placeholder: "Your words to " + listener().name,
      oninput: (e) => { draft.text = e.target.value; render(); } });
    words.replaceChildren(speakable(text, draft, "text", boxOf(it.id), () => (now?.it === it ? holdOf(it) : null)));
    return text;
  }

  function update() {
    if (choiceGestures.held()) return;
    const all = open(), ready = all.filter((it) => !skipped.has(holdOf(it)));
    if (now && !all.some((it) => holdOf(it) === holdOf(now.it))) leave(); // chosen, or decided elsewhere
    const back = wanted && all.find((it) => holdOf(it) === wanted);
    if (signInNeeded()) leave();
    else if (back) {
      wanted = null;
      void show(back);
    } else if (!now && ready.length) void show(ready[0]);
    else if (mayAskAgain(now?.lost)) void show(now.it);

    const stuck = failed(), late = slow(), left = leftover(), to = listener();
    live(says, [stuck, late.length, now?.it.id, now && noteOn(now.it.id), game.rev], () => [
      stuck.map((m) => h("div", { class: "held-note" }, h("p", null, h("strong", null, "Your choice did not go through."), ` “${CHOICES[m.body.decision]}”, for what was held back ${when(m.body.heldAt)}. It is kept here, and it is safe to try again.`),
        h("div", { class: "actions" }, cmd("again:" + m.id, "Try again", () => tryAgain(m), { cls: "main" }), cmd("anew:" + m.id, "Choose again", () => takeBack(m), { cls: "plain" })))),
      late.length > 0 && h("p", { class: "soft" }, late.length === 1 ? "One choice is still on its way. The map keeps trying." : `${late.length} choices are still on their way. The map keeps trying.`),
      now && noteOn(now.it.id) && h("p", { class: "held-note" }, h("strong", null, noteOn(now.it.id) === TEXT_CHANGED ? "This text has changed since you read it." : "Your last choice about this one did not count."),
        noteOn(now.it.id) === TEXT_CHANGED ? " Your choice was for the old one. This is the new one, so read it again." : ` ${noteOn(now.it.id)}. Choose again.`),
    ]);

    const state = now?.state, it = now?.it;
    const original = it && originalOf(now.url, it.id), there = ["ok", "long", "lost"].includes(state), shown = now?.text?.shown;
    live(about, [it, state, now?.reason, now?.why, now?.codes, now?.length, original, ready.length > 1], () => it && [
      h("h2", { class: "asks" }, kindOf(it)),
      h("dl", null, h("dt", null, "Held back"), h("dd", null, when(it.heldAt)), there && state !== "lost" && [h("dt", null, "Why"), h("dd", null, plain(whyOf(now.reason)) || "The check gives no reason")],
        there && original && !original.href && [h("dt", null, "Original"), h("dd", null, `The address leads to ${original.host}. That is not where this belongs, so the map does not open it.`)]),
      state === "ok" && now.codes > 0 && h("p", { class: "held-hidden" }, icon("search", 18), h("span", null, `${now.codes.toLocaleString("en")} ${now.codes === 1 ? "character in it is not ordinary, and stands" : "characters in it are not ordinary, and stand"} there as `, h("b", { class: "sign" }, "⟨U+…⟩"), ".")),
      state === "ok" && now.why && h("p", { class: "held-note" }, h("strong", null, "You can only drop this one. "), now.why),
      state === "loading" && h("p", { class: "soft" }, "Getting the text…"),
      ["failed", "long", "lost"].includes(state) && h("div", { class: "held-note" }, h("p", null, {
        long: `This text is too long to show here${now.length ? `: ${plural(now.length.toLocaleString("en"), "character")}` : ""}. Nothing of it is shown, so you can only drop it, or leave it held back.`,
        lost: "The original does not exist any more, so there is nothing to read. You can only drop it.",
        failed: "The check did not show this one. It stays held back, and nothing is lost.",
      }[state]),
        h("div", { class: "actions" }, state === "failed" && cmd("reload", "Try again", () => show(it), { cls: "main" }), ready.length > 1 && cmd("next", "Go on with the next one", () => { skipped.add(holdOf(it)); leave(); render(); }, { cls: "plain" }))),
    ]);

    live(parts, [holdOf(it ?? {}), shown?.part], () => shown && [shown.part > 1 && cmd("part-before", "Part before", () => turn(-1), { cls: "plain" }), !shown.last && cmd("part-next", "Next part", () => turn(1))]);

    live(rest, [!now, ready.length, all.length, stuck.length, isBroken(), isKnown(), odd(), left, to], () => [
      !now && !ready.length && (isBroken()
        ? h("div", { class: "empty" }, h("h2", null, "Nobody can tell just now"), h("p", null, "The check that holds feedback back did not answer, so the map does not know what waits. Whatever it holds back stays there."), cmd("look", "Try again", () => look(true), { cls: "main" }))
        : !isKnown() ? h("p", { class: "soft" }, "Looking what is held back. The check can be busy for a moment…")
        : all.length ? h("div", { class: "empty" }, h("h2", null, "The rest cannot be shown"), h("p", null, `${plural(all.length, "text")} could not be opened. Nothing is lost.`), cmd("reopen", "Try again", () => { skipped.clear(); void look(true); render(); }, { cls: "main" }))
        : !stuck.length && !odd() && h("div", { class: "empty" }, h("h2", null, "Nothing is held back"), h("p", null, "You have been through everything. When the check holds back something new, it appears here."), goTo(inboxAt(), { class: "btn main" }, "To your decisions"))),
      odd() > 0 && h("p", { class: "held-note" }, `${plural(odd(), "entry").replace("entrys", "entries")} of the check cannot be opened here, because the map does not know what to make of ${odd() === 1 ? "it" : "them"}. ${to ? `Ask ${to.name}.` : ""}`),
      left.map(({ box, text }) => h("div", { class: "held-note" }, h("p", null, "You wrote this about one that is decided by now. It was not sent."), h("blockquote", null, text),
        h("div", { class: "actions" }, to && cmd("bring:" + box, `Put it into your box for ${to.name}`, () => bring(box, to), { cls: "main" }), cmd("forget:" + box, "Delete it", () => { clear(box); render(); }, { cls: "plain" })))),
    ]);

    const fine = there, draft = it && drafts.get(boxOf(it.id)), speaks = Boolean(draft && isComing(draft));
    foot.hidden = !fine;
    if (!fine) return;
    const writes = Boolean(to) && (writing || Boolean(draft.text.trim()) || speaks);
    if (writes && !words.childElementCount) wordsOf(it);
    words.hidden = !writes;
    const box = words.querySelector("textarea");
    if (box && box.value !== draft.text && document.activeElement !== box) box.value = draft.text; // written on another device, or it came back
    const how = speaks ? (isListening(draft) ? "Stop first. Then your choice takes your words along." : "Writing the last words. Then your choice takes them along.") : state === "ok" && !now.why && !now.seen ? "You can let it through once you have been at the end of the text." : writes && draft.text.trim() ? `Your choice sends this to ${to.name}, without the stranger’s text.` : "";
    if (hint.textContent !== how) hint.textContent = how;
    const free = performance.now() >= now.ready && !speaks;
    live(both, [holdOf(it), now.sha256, free, may("pass")], () => Object.entries(CHOICES).map(([decision, label]) => h("button", { type: "button", class: "btn", "data-k": "option:" + decision, "data-terms": now.sha256, disabled: !may(decision), "aria-disabled": free ? null : "true", onclick: () => give(decision) }, label)));
    live(ways, [holdOf(it), writes, to?.name, original], () => [
      to && !writes && cmd("write", "Add words for " + to.name, () => { writing = true; const box = wordsOf(now.it); words.hidden = false; box.focus(); render(); }, { symbol: "pen", cls: "plain" }),
      original?.href ? h("a", { class: "btn plain", href: original.href, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer" }, h("span", null, "Open the original"), h("small", null, original.host)) : h("span", { class: "soft" }, "No link to the original"),
    ]);
  }
  const clear = (box) => Object.assign(drafts.get(box), { text: "", voices: undefined });
  function bring(box, to) {
    const { text, voices } = drafts.get(box);
    putBack(drafts.get("order:" + to.town), { text, voices });
    clear(box);
    select({ type: "town", id: to.town });
  }
  return { el: [body, foot], update, stop() {
    stopped = true;
    document.removeEventListener("held-back-again", onBack);
    document.removeEventListener("held-changed", onChanged);
    document.removeEventListener("civ:signin-required", onOut);
    document.removeEventListener("civ:signed-in", onIn);
    leave();
  } };
}
