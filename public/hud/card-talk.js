// What was said on a card, a decision or a report, and the box to say more. It stands below the card, so that a reply moves nothing above.
import { game } from "./game.js";
import { h, live, markdown, plural } from "./dom.js";
import { icon } from "./icons.js";
import { apart } from "/files.js";
import { fileList, needs } from "./attach.js";
import { saidSpots } from "./spots.js";
import { isComing } from "./voice.js";
import { cmd, fault } from "./ui.js";
import { outbox, uploads } from "./link.js";
import { writingDesk } from "./desk.js";
import { comment, commentDraft, commentSpots, commentsOf, isBegun, lifeOfComment, sendCommentAgain, takesComments, uncomment } from "./decisions.js";
import { isStuck } from "./life.js";
import { unsent as recorded } from "./tapes.js";
import { PARTS } from "./report-parts.js";

const MAX_COMMENT = 8000; // letters, with the lines that name the files. The server has the same limit
const TALK = 4; // so many of the last lines said on a card are in sight

/**
 * @param current the card as it is now, or undefined
 * @param speaks whether the player can say something about it at all
 * @param stay does something that takes away the button it was done with, and draws the card again
 * @param more the link to all of a reply that was cut, or null
 */
export function cardTalk(id, { current, speaks, label, stay, more, boxName = "comment:" + id, check, hint, onlyWhileOpen = false }) {
  let speaking = false;
  const lines = h("div", { class: "lines" }), say = h("div"), about = h("div", { class: "about-part" });
  const el = h("section", { class: "talk-of", "aria-label": "Said on this card" }, lines, say);
  const open = () => { const d = current(); return d && takesComments(d); };
  const speech = speaks && writingDesk(boxName, {
    label, open, most: MAX_COMMENT, more: () => { const d = current(); return Boolean(d) && commentSpots(d).length > 0 && !saidSpots(id).some((s) => isComing(s.draft)); }, asks: () => open() ? id : null, above: [about, hint && h("p", { class: "soft" }, hint)], check,
    go: () => stay(() => { if (comment(current()) === false) return false; speaking = false; }),
  });
  function remark(d, t, last, name) {
    const of = t.part ?? t.body?.part, where = of && h("p", { class: "on-part" }, PARTS[of]);
    if (!t.mine) return h("div", { class: "said theirs" }, h("strong", null, name), h("div", { class: "prose" }, markdown(t.text)), t.cut && more());
    const { words, files } = t.body ? { words: t.body.text, files: t.files } : apart(t.text), { phase } = lifeOfComment(t), rests = phase === "resting";
    const unsafe = t.body && !outbox.safe(t.id);
    const bad = isStuck(phase), act = (label, go) => cmd("comment:" + t.id, label, () => stay(go), { cls: "plain" });
    const fate = bad ? { refused: `Not delivered. ${t.reason}.`, unsure: "May not have arrived.", old: `${t.reason ?? "It has waited"}. Send it now?` }[t.state]
      : t.body?.request && !game.state.requestComments ? "Waits for a map that can take request comments."
      : !last && !rests ? null : rests ? `Sending to ${name} shortly` : t.body ? (t.receipt ? "Saved. Not delivered yet." : game.line === "down" ? game.restarts ? "Sends in a moment" : "Sends when you reconnect" : t.files && !uploads.placed(t.files) ? uploads.stuck(t.files).length ? "Not sent yet. " + needs(t.files) : "Sends when the files finish uploading" : t.trouble ? `Waiting. ${t.trouble}` : "On its way to " + name)
      : t.state === "delivered" ? (t.reading ? name + " is at work on it" : name + " has it") : t.reason ? `Waiting. ${t.reason}.` : "On its way to " + name;
    return h("div", { class: "mine" }, h("div", { class: "said user prose" }, where, words && markdown(words), fileList(files)),
      fate && h("div", { class: "row" }, h("p", { class: "fate" + (bad ? " asks" : t.state === "delivered" ? " done" : "") }, icon(bad ? "flame" : t.state === "delivered" ? "check" : "hourglass", 15), fate),
        bad && act("Send again", () => sendCommentAgain(t)), (rests || bad && (!onlyWhileOpen || takesComments(d))) && act(rests ? "Undo" : "Edit", () => { speaking = true; uncomment(d, t).then(() => stay(() => {})); })),
      unsafe && h("p", { class: "problem", role: "alert" }, "This browser cannot save your comment. Keep this page open until the map receives it."), bad && fault("comment:" + t.id));
  }
  return {
    el,
    /** Closes an empty box: the card under it has changed. */
    hush() { speaking = false; },
    /** Opens the box. part: the part of a report that it is about, or null for all of it. */
    begin(part = null) {
      if (part) commentDraft(current()).part = part;
      stay(() => { speaking = true; });
      speech.text.focus();
      speech.form.scrollIntoView({ block: "nearest" });
    },
    /** d: the card. name: who hears it. can: whether the card takes comments now. */
    update(d, name, can) {
      const here = commentsOf(d), all = [...(d.talk ?? []), ...here.map((m) => ({ ...m, mine: true }))], hears = Boolean(speech) && can && takesComments(d);
      live(lines, [all, name, game.line, game.rev, game.state.requestComments, here.map((m) => [m.until > Date.now(), m.files && uploads.signature(m.files)])], () => {
        const drawn = all.map((t, n) => remark(d, t, n === all.length - 1, name)), earlier = drawn.splice(0, Math.max(0, drawn.length - TALK));
        return [earlier.length > 1 ? h("details", { class: "aside" }, h("summary", null, icon("down", 16), `${earlier.length} earlier`), h("div", { class: "notes" }, earlier)) : earlier, drawn];
      });
      const draft = speech && commentDraft(d), spots = speech && !d.questions && !d.agent ? saidSpots(id).length : 0;
      const box = (!onlyWhileOpen || hears) && Boolean(draft && (isBegun(draft) || spots > 0 || (hears && (speaking || check && speech.text.getAttribute("aria-invalid") === "true" || recorded(boxName, draft).some((r) => !r.done || r.text)))));
      live(say, [hears, box, !box && all.length > 0], () => box ? speech.form : hears && cmd("speak", all.length ? "Reply" : "Comment or ask", () => this.begin(), { symbol: "speech", cls: "plain quiet" }));
      live(about, [draft?.part, spots], () => spots > 0 && !draft.part ? h("span", null, `${plural(spots, "spot")} on the ${spots > 1 ? "pictures go" : "picture goes"} along`) : draft?.part && [h("span", null, "About “", PARTS[draft.part], "”"),
        h("button", { type: "button", class: "btn plain", onclick: () => stay(() => { draft.part = undefined; }) }, "About all of it")]);
      if (box) speech.update();
      el.hidden = !lines.childElementCount && !say.childElementCount;
    },
  };
}
