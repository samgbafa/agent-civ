// An owner-only connection. Pairing links and waiting account details live only in this open page.
import { h, live } from "./dom.js";
import { game } from "./game.js";
import { post } from "./link.js";
import { cmd, fault, isBusy, run } from "./ui.js";
import { stamp } from "./said.js";

const LABEL = { off: "Off", ready: "Ready to pair", pairing: "Waiting for Telegram", review: "Check the account", on: "On", blocked: "Stopped" };
const KEY = "telegram-settings";

export function telegramFold(fold, showRequest) {
  let link, candidate, bot, checking = false, reviewTried = false, previewTried = false, end = false;
  const code = h("input", { id: "telegram-code", type: "text", maxlength: 160, autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  async function act(action, extra = {}) {
    const result = await run(KEY, () => post("telegram/" + action, { consent: true, ...extra }, 45000));
    if (!result) return;
    if (action === "request") {
      previewTried = false;
      return showRequest(result.id);
    }
    if (action === "off") { end = false; bot = null; previewTried = false; }
    link = result.link ? result : null;
    reviewTried = false;
    update();
  }
  async function look(action) {
    if (checking) return;
    checking = true;
    if (action === "preview") previewTried = true;
    else reviewTried = true;
    const answer = await run(KEY, () => post("telegram/" + action, {}, 25000));
    if (action === "preview") bot = answer;
    else candidate = answer;
    checking = false;
    update();
  }
  const button = (label, action, extra, cls = "") => cmd(KEY, label, () => act(action, extra?.()), { cls, disabled: game.isKept });
  function update() {
    const state = game.state?.telegram;
    fold.el.hidden = !state;
    if (!state) return;
    fold.note(LABEL[state.state]);
    if (!fold.el.open) return;
    if (state.state !== "review") { reviewTried = false; candidate = null; }
    const canPreview = state.state === "off" && state.protected && state.canSetUp && !state.hasToken;
    if (canPreview && !previewTried && !isBusy(KEY) && !game.isKept) queueMicrotask(() => {
      if (!previewTried && fold.el.open) look("preview");
    });
    if (state.state === "review" && !reviewTried && !isBusy(KEY) && !game.isKept) queueMicrotask(() => {
      if (!reviewTried && fold.el.open) look("status");
    });
    if (state.state !== "pairing" || link?.until <= Date.now()) link = null;
    const identity = state.bot ?? bot?.bot;
    live(fold.inside, [state, bot, candidate, Boolean(link), isBusy(KEY), checking, end, game.isKept], () => [
      identity && h("p", null, h("strong", null, identity.name), " · @" + identity.username),
      state.since && h("p", { class: "muted" }, (state.state === "on" ? "On since " : "Paired ") + stamp(state.since)),
      state.problem && h("p", { class: "problem" }, state.problem, " ", h("small", null, stamp(state.problemAt))),
      state.state === "off" && (canPreview ? bot?.bot ? h("form", {
        onsubmit(e) {
          e.preventDefault();
          if (isBusy(KEY) || game.isKept) return;
          const typed = code.value;
          code.value = "";
          act("connect", { code: typed, botId: bot.bot.id });
        },
      }, h("div", { class: "field" }, h("label", { for: code.id }, "Did you already send a code to the bot? Type it here"), code),
      h("p", { class: "muted" }, "The token stays on this machine until you switch off. Telegram can read these chats."),
      h("div", { class: "actions" }, cmd(KEY, "Connect", null, { cls: "main", submit: true, disabled: game.isKept })))
        : checking ? h("p", { class: "muted", role: "status" }, "Checking the bot…")
        : bot?.needsApproval ? [h("p", null, "Allow the map to read the bot token from Your decisions."), button("Open token request", "request")]
        : cmd(KEY, "Check bot again", () => look("preview"), { disabled: game.isKept })
        : !state.hasToken && h("p", { class: "muted" }, state.protected ? "Wait until the chancellor is in office." : "Protect the map with OpenKey to connect Telegram.")),
      state.state === "review" && (candidate?.candidate ? [
        h("p", null, "Tap yes only if this is your own Telegram account."),
        h("p", { class: "telegram-words" }, h("strong", null, candidate.candidate.name), "\n", candidate.candidate.username ? "@" + candidate.candidate.username : "No username", " · ID " + candidate.candidate.id,
          "\nCode sent " + stamp(candidate.candidate.at)),
        h("div", { class: "actions" }, button("Yes, that’s me", "yes", () => ({ review: candidate.review }), "main"), button("No", "no", () => ({ review: candidate.review }))),
      ] : checking ? h("p", { class: "muted", role: "status" }, "Looking up the waiting account…") : cmd(KEY, "Show waiting account", () => look("status"))),
      ["ready", "pairing"].includes(state.state) && [
        h("p", null, "Check the bot’s name above. Open its one-time link in Telegram and tap Start, then come back here to confirm your account. The link lasts five minutes."),
        h("div", { class: "actions" }, link ? h("a", { class: "btn main", href: link.link, target: "_blank", rel: "noreferrer" }, "Open Telegram")
          : button(state.state === "pairing" ? "Make new pairing link" : "Make pairing link", "pair", null, "main")),
      ],
      state.state === "on" && h("p", { class: "muted" }, "Write to your chancellor in Telegram or here. Answer cards and approve changes on the map."),
      state.state === "blocked" && h("div", { class: "actions" }, button("Check again", "retry")),
      state.notices !== undefined && !end && h("label", { class: "tick" }, h("input", { type: "checkbox", "data-k": "telegram-notices", checked: state.notices, disabled: game.isKept || isBusy(KEY),
        onchange: (e) => act("notices", { on: e.target.checked }) }), "Tell me about new cards"),
      state.hasToken && (end ? [h("p", null, "Switching off unpairs your Telegram account and deletes the token from this machine."),
        h("div", { class: "actions" }, button("Switch off and delete token", "off", null, "danger"), cmd("telegram-keep", "Keep Telegram", () => { end = false; update(); }))]
        : h("div", { class: "actions" }, cmd("telegram-end", "Switch off", () => { end = true; update(); }, { cls: "plain", disabled: game.isKept }))),
      fault(KEY),
    ]);
  }
  fold.el.addEventListener("toggle", update);
  return { ...fold, update };
}
