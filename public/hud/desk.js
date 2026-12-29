// The box to write to an agent in, on the map and with the governors.
import { MAX_LENGTH } from "/files.js";
import { h } from "./dom.js";
import { agentOf, chancellorOf, seatOf } from "./game.js";
import { cmd, sendsOnEnter, toast } from "./ui.js";
import { drafts } from "./drafts.js";
import { send } from "./messages.js";
import { composer } from "./attach.js";

/**
 * @param name of the draft that it writes
 * @param go sends it
 * @param above and below: elements around the box
 * @param open whether it can be sent now, or null when nobody is there any more
 * @param most how long it can be, with the lines that name its files
 * @param asks what it answers, see `speakable`
 * @param more whether there is something to send besides what stands in the box
 */
export function writingDesk(name, { label, above, below, go, open = () => true, most = MAX_LENGTH.prompt, asks, more, check }) {
  const draft = drafts.get(name), problem = check && h("p", { class: "problem", role: "alert", hidden: true });
  const text = h("textarea", {
    "data-draft": name, name: "message", rows: 1, maxlength: MAX_LENGTH.prompt, value: draft.text, autocomplete: "off", spellcheck: check ? "false" : null, onkeydown: sendsOnEnter,
    oninput: (e) => { draft.text = check?.(e.target.value) ? "" : e.target.value; update(); },
  });
  const box = composer(text, draft, () => open() !== null && update(), most, asks, more);
  const button = cmd("send:" + name, null, null, { submit: true, symbol: "send", cls: "main square send", title: "Send" });
  const form = h("form", {
    class: "desk",
    onsubmit(e) {
      e.preventDefault();
      const ready = !check?.(text.value) && box.ready();
      if (!ready || !open()) {
        if (!form.isConnected) toast("Not sent. " + (!ready ? box.why() : "This conversation cannot take a message now."), { bad: true });
        else text.focus(); // the button can be a moment behind
        return;
      }
      if (go() === false) return;
      draft.text = text.value = "";
      draft.files = [];
      update();
    },
  }, above, h("div", { class: "field-of" }, box.box, button), problem, below);
  function update() {
    const blocked = check?.(text.value);
    if (problem) {
      if (problem.textContent !== (blocked ?? "")) problem.textContent = blocked ?? "";
      problem.hidden = !blocked;
      if (blocked && !text.hasAttribute("aria-invalid")) text.setAttribute("aria-invalid", "true");
      else if (!blocked && text.hasAttribute("aria-invalid")) text.removeAttribute("aria-invalid");
    }
    if (!blocked && text.value !== draft.text) {
      if (document.activeElement !== text) text.value = draft.text;
      else if (draft.text.endsWith(text.value)) {
        // Words brought back from an earlier card go before what the player is writing. Keep the caret with their text.
        const { selectionStart, selectionEnd, selectionDirection } = text, added = draft.text.length - text.value.length;
        text.setRangeText(draft.text.slice(0, added), 0, 0);
        text.setSelectionRange(selectionStart + added, selectionEnd + added, selectionDirection);
      }
    }
    const said = label();
    if (text.getAttribute("aria-label") !== said) {
      text.setAttribute("aria-label", said);
      text.placeholder = said.length > 27 ? "Write a message" : said; // it has to fit into one line
    }
    box.update();
    button.disabled = Boolean(blocked) || !box.ready() || !open();
  }
  return { form, text, update };
}

/** To a worker or a scout. */
export function sayDesk(id, sent) {
  const draft = drafts.get("say:" + id);
  return writingDesk("say:" + id, {
    label: () => "Write a message",
    open: () => { const found = agentOf(id); return found && found.agent.status !== "gone"; },
    go() {
      send("send", { agentId: id, prompt: draft.text.trim() }, draft.files);
      sent();
    },
  });
}

/** To a governor or the chancellor. It goes out as the player wrote it. What stands in it belongs to the office, and survives a change. */
export function orderDesk(id, sent) {
  const name = (chancellorOf(id) ? "say:" : "order:") + id, there = () => seatOf(id), draft = drafts.get(name), old = drafts.get("say:" + there().governor.id);
  if (old.text || old.files.length) { // from when a governor had two boxes
    Object.assign(draft, { text: [draft.text, old.text].filter(Boolean).join("\n"), files: [...draft.files, ...old.files] });
    Object.assign(old, { text: "", files: [] });
  }
  return writingDesk(name, {
    label: () => "Write to " + there().governor.name,
    open: () => { const t = there(); return t ? Boolean(t.governor.id) && (t.governor.status !== "gone" || !!t.handover) : null; },
    go() {
      send("send", { agentId: there().governor.id, prompt: draft.text.trim() }, draft.files);
      sent();
    },
  });
}
