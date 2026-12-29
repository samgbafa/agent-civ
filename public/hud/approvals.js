// Cards for what an agent requests: access to TinyCloud, one secret, a Courier connection, an npm sign-in. The player approves on the page of
// OpenKey or npm, never here: see doorway.js.
// A secret can be pasted into its card. It is encrypted here, and its value goes nowhere else: see secretField.
import { adding, addingKey, ALSO, allowAdding, day, endsSoon, isAsking, lasting, loadOpenKey, mayAdd, MEANS, renew, TICK } from "./adding.js";
import { doorway, fetchLink, prepare } from "./doorway.js";
import { game, render } from "./game.js";
import { copy, h, live } from "./dom.js";
import { icon } from "./icons.js";
import { artOf, goTo, officeLine, talkTo } from "./decision.js";
import { cardTalk } from "./card-talk.js";
import { cardTop, linkLines } from "./card-top.js";
import { askAgain, sayNo } from "./refusals.js";
import { cmd, dare, fault, run, toast } from "./ui.js";
import { isAway, post } from "./link.js";
import { commentBox, commentsOf, isOpenApproval } from "./decisions.js";
import { requestCommentProblem } from "./withheld.js";
import { requestLife } from "./life.js";
import { address, inboxAt } from "./route.js";
import { waited } from "./standing.js";
import { cardEnd, votesOn } from "./votes.js";

const LINGERS = 10 * 60_000, DONE_MS = 2000, NO_MS = 500, FOLD_MS = 220; // a No folds away like any answer, into its Undo below
const seen = new Set(), gone = new Set(); // settled ones that the player sees as done, and those that have folded away since
/**
 * With those settled a while ago that nobody has seen so yet: the player approves on another page, and comes back to see that it
 * worked. Then they fold away, and History has them.
 */
const shown = () => (game.state.approvals ?? []).filter((r) => isOpenApproval(r) || (["granted", "declined"].includes(r.state) && Date.now() - r.settledAt < LINGERS && !gone.has(r.id)));

/** The folder of the secret that an agent may read, or would: the one it has asked for, or the one that the player has chosen instead. */
const folderOf = (r) => (r.chosen ? r.chosen.scope : r.scope);
/** A secret with its folder: two folders can each have one of the same name. */
const nameOf = (r, scope = folderOf(r)) => r.name + (scope ? ` in “${scope}”` : "");
const lifeOf = (r) => r.life ?? requestLife(r);
/** Whoever asks now. A governor's request goes over to the one after them. */
const askerOf = (r) => r.agent.nowName ?? r.agent.name;
const TITLE = {
  access: () => "Allow access to your TinyCloud?",
  secret: (r) => `Needs your ${nameOf(r, r.scope)}`,
  courier: () => "Let this agent manage your Courier rooms?",
  npm: () => "Sign in to npm for this agent?",
};
const PROBLEM = {
  expired: "The link has expired. Tap again for a new one.",
  ended: "The permission has ended. Allow it again.",
  less: "Something was taken out at OpenKey. All of it is needed, so nothing was allowed.",
  changed: "OpenKey sent back something else than the map asked for, for example with a permission taken out. Nothing was allowed.",
  refused: "You said no at OpenKey. Nothing was allowed.",
  account: "That was another OpenKey account. Use the one that protects this map.",
  differs: "The sign-in asks for something else than this card says, so the map did not open it.",
  unread: "The map could not check what the sign-in asks for. Try again.",
  shared: "This secret still uses your shared key. Move it to its own key first.",
  slow: "The sign-in took too long to start. Try again.",
  tool: "The program for this sign-in is missing or too old on the server.",
  failed: "The sign-in did not work. Try again.",
};
const lasts = (hours) => hours % 24 ? hours + (hours === 1 ? " hour" : " hours") : hours / 24 + (hours === 24 ? " day" : " days");
const time = (at) => (at - Date.now() > 6 * 24 * 60 * 60_000 ? day(at) : new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" }));
const away = (href, symbol, label, more, cls = "") => h("a", { class: "choice " + cls, href, target: "_blank", rel: "noopener" }, icon(symbol, 22), h("span", null, label), h("small", null, more));

function rights(list) {
  return h("ul", null, list.map((x) => h("li", null, h("strong", null, x.can[0].toUpperCase() + x.can.slice(1)), x.all ? h("strong", null, ` in all of ${x.where}`) : [" in ", h("code", null, x.where), x.under && " and everything in it"])));
}

// ---- Pasting a secret

const MAX_SECRET = 10_000, VALUE_LASTS = 10 * 60_000;
/** Encrypting needs a page that came over https, or from this machine. */
const canSeal = () => Boolean(globalThis.isSecureContext && crypto.subtle);
/**
 * The field for a secret. Its value is only ever in the field: a password field, so that password managers fill it, dots are
 * all that a picture of the screen shows, and the keyboard learns nothing. It is in no form, draft or storage. It stays there until
 * it is saved, so nothing has to be pasted twice, and is gone when the page is left or after ten minutes.
 */
function secretField(id, name) {
  const request = () => game.state.approvals.find((r) => r.id === id), leads = () => mayAdd() && lifeOf(request() ?? {}).can?.includes("allow");
  const field = h("input", { type: "password", class: "paste", "aria-label": `The value of ${name}`, placeholder: "Paste it here", autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", maxlength: MAX_SECRET, "data-k": "paste:" + id });
  const about = h("div", { class: "pasting" }), note = h("p", { class: "soft", role: "status" }), button = h("button", { type: "button", class: "btn main", onclick: save });
  const el = h("div", { class: "pasting" }, about, h("div", { class: "paste-line" }, field, button), note);
  let busy = false, old;
  const say = (text, bad = false) => { note.textContent = text; note.className = bad ? "problem" : "soft"; };
  const size = () => { if (!busy) say(field.value ? `${field.value.trim().length} characters. They are encrypted on this device before they leave it.` : ""); };
  field.addEventListener("input", () => {
    size();
    clearTimeout(old);
    old = setTimeout(() => {
      if (busy || !field.value) return;
      field.value = "";
      say("It stood here for ten minutes, so the map has emptied the field. Paste it again.");
      render();
    }, VALUE_LASTS);
  });
  field.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  field.addEventListener("paste", (e) => {
    // A field of one line would drop the line ends without a word, and the key would be broken.
    if (!/[\r\n]/.test(e.clipboardData?.getData("text").trim() ?? "")) return;
    e.preventDefault();
    say("That has several lines, which this field cannot keep. Add it at TinyCloud Secrets.", true);
  });
  /** What stands around the field is up to date also while a value is in it: the permission can end meanwhile. */
  function update() {
    const may = mayAdd(), says = !may ? "Allow and save" : leads() ? `Save and let ${askerOf(request())} read it` : "Encrypt and save";
    if (button.textContent !== says) button.textContent = says;
    live(about, [may, endsSoon(), adding().expiresAt, adding().problem, isAsking()], () => (may
      ? endsSoon() && [h("p", { class: "soft" }, `The map may add secrets only until ${time(adding().expiresAt)}. ${adding().lists ? "" : ALSO}${TICK}`), renewing()]
      : [adding().problem && h("p", { class: "problem" }, PROBLEM[adding().problem] ?? PROBLEM.failed), h("p", { class: "soft" }, MEANS), h("p", null, h("strong", null, TICK))]));
    if (!may || endsSoon()) loadOpenKey();
  }
  async function save() {
    if (busy || !field.value.trim()) return busy || say("Paste the value first.", true);
    busy = button.disabled = field.disabled = true;
    field.blur();
    try {
      // A browser opens one page in a tap: that of OpenKey for the agent, or its window for the map when that comes first.
      const { scope } = request(), way = leads() && prepare(id, { scope, first: keep });
      if (way) return await way;
      if (!mayAdd()) {
        say("Waiting for OpenKey…");
        const wrong = await allowAdding(); // it opens its window in this very tap
        if (wrong) return say(`${wrong}. What you pasted is still here.`, true);
      }
      if (await keep() && lifeOf(request() ?? {}).can?.includes("allow")) fetchLink(id, scope); // so that the next tap leads there at once
    } finally {
      busy = button.disabled = field.disabled = false;
      render(); // while it was busy, nothing was redrawn
    }
  }
  /** Encrypts and saves it. Whether that is now the one that is stored: when there was another, the player decides first. */
  async function keep() {
    try {
      say("Encrypting and saving…");
      const { seal } = await import("./seal.js"), to = await post("approvals/key", { id }, 60_000);
      const { existed } = await post("approvals/save", { id, entry: await seal(field.value.trim(), to) }, 60_000);
      field.value = "";
      say(""); // the card goes on with the next step
      return !existed;
    } catch (error) {
      say(error.name === "NotSupportedError" ? "This browser cannot encrypt it. Add it at TinyCloud Secrets."
        : `Not saved: ${error.message.replace(/[.\s]+$/, "")}. What you pasted is still here.`, true);
      return false;
    }
  }
  update();
  return { el, update, get held() { return document.activeElement === field || Boolean(field.value) || busy; } };
}
const renewing = () => h("div", null, cmd(addingKey, "Renew at OpenKey", renew, { cls: "plain" }));
const CODE_LASTS = 5 * 60_000;
/** The field for the code that OpenKey shows after the approval. It works once, and like a secret it is only ever in the field. */
function codeField(id) {
  const field = h("input", { class: "paste", "aria-label": "The code from OpenKey", placeholder: "ABCD-EFGH", autocomplete: "off", autocapitalize: "characters", autocorrect: "off", spellcheck: "false", maxlength: 20, "data-k": "code:" + id });
  const note = h("p", { class: "soft", role: "status" }), button = h("button", { type: "button", class: "btn main", onclick: send }, "Connect");
  const el = h("div", { class: "pasting" }, h("div", { class: "paste-line" }, field, button), note);
  let busy = false, old;
  const say = (text, bad = false) => { note.textContent = text; note.className = bad ? "problem" : "soft"; };
  field.addEventListener("input", () => {
    say("");
    clearTimeout(old);
    old = setTimeout(() => {
      if (!field.value) return;
      field.value = "";
      say("That code is too old by now. Approve again for a new one.", true);
      render();
    }, CODE_LASTS);
  });
  field.addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
  async function send() {
    const code = field.value.trim();
    if (busy || !code) return code || say("Type the code first.", true);
    busy = button.disabled = field.disabled = true;
    field.value = "";
    field.blur();
    say("Connecting…");
    try {
      await post("approvals/code", { id, code }, 90_000);
      say("");
    } catch (error) {
      say(`Not connected: ${error.message.replace(/[.\s]+$/, "")}.`, true);
    } finally {
      busy = button.disabled = field.disabled = false;
      render();
    }
  }
  return { el, get held() { return document.activeElement === field || Boolean(field.value) || busy; } };
}
// Nothing stays in a page that the browser keeps for the way back.
globalThis.addEventListener?.("pagehide", () => document.querySelectorAll("input.paste").forEach((field) => { field.value = ""; }));

/** For the way to the sign-in: until when the link holds that is out. */
const out = ({ state, until }) => state === "open" && { until, ends: time(until) };

/** When the player should say no to his master key. TinyCloud asks for it only once per older secret, when he moves it himself. */
const MASTER = "Decline when a link from an agent or this map asks for your master key. Only your own move of an older secret, started by you on your own machine, may ask once.";
const unfoldedHere = new Set(); // which of the closed lines on the cards are open
/** A closed line on a card that opens in place. */
const fold = (key, label, ...inside) => h("details", { class: "fold", open: unfoldedHere.has(key), ontoggle: (e) => { unfoldedHere[e.target.open ? "add" : "delete"](key); } },
  h("summary", { "data-k": key }, icon("down", 18), h("span", null, label)), h("div", { class: "folded" }, inside));
/** How to get a secret, in the words of its agent, with the page where that is. For some services the map knows the page itself. */
const howTo = (r) => (r.how || r.keyUrl) && fold("how:" + r.id, "How to get it", r.how && h("ol", null, r.how.steps.map((step) => h("li", null, step))),
  linkLines([{ words: "Open the page for it", address: r.how?.link ?? r.keyUrl }]), r.how && h("p", { class: "soft" }, `${r.how.by ?? r.agent.name} wrote these steps.`));
/** Where a secret lies, and in how many places at most the card offers one of the same name. */
const lies = (scope) => (scope ? `in your folder “${scope}”` : "outside of any folder"), PLACES = 4;

/**
 * The next step for a secret: { note, steps, paste, label, why, asks }. It follows from whether the secret is stored, see `found` in
 * approvals.mjs. paste: "first" when the field is the next step, "folded" when it waits behind a line named label. why: the reason why
 * nothing can be pasted here, with the way to TinyCloud's own page instead. asks: the map may not see yet what is stored.
 */
function secretSteps(r, approve) {
  const name = askerOf(r), { key } = adding(), { can } = lifeOf(r), read = can.includes("allow"), { is, folders } = r.found ?? { is: null, folders: [] };
  const add = (label) => away(r.addUrl, "pen", label, "secrets.tinycloud.xyz"), letRead = (label = `Let ${name} read it`) => read && approve(label, r.scope);
  const same = r.shared?.length ? ` ${r.shared.join(" and ")} ${r.shared.length === 1 ? "asks" : "ask"} for the same entry.` : "";
  const SEALED = " It is encrypted on this device; the map never sees it.";
  const why = !canSeal() ? "To paste it here, open the map at its https address."
    : key === "ok" ? null
    : key === "untrusted" ? "The map could not confirm which TinyCloud server opens your secrets, so nothing can be pasted here."
    : key === "away" ? "TinyCloud does not answer the map right now, so nothing can be pasted here."
    : "The map is looking up your TinyCloud. Then you can paste it here.";
  if (r.problem === "shared") {
    const move = `tinycloud secrets migrate ${r.name}${folderOf(r) ? " --scope " + folderOf(r) : ""}`;
    return { note: ["With the value at hand, save it once more at TinyCloud Secrets. That works on a phone. Without it, run this on your own computer, signed in to TinyCloud as yourself: ", h("code", null, move), `. OpenKey then asks for your master key once. ${name} can read the secret as soon as it has its own key, and goes on by itself.`],
      steps: [add("Save it once more"), h("button", { type: "button", class: "choice", onclick: async () => toast(await copy(move) ? "Copied. Run it on your own computer" : "This browser does not let the map copy it") }, icon("terminal", 22), h("span", null, "Copy the command"))] };
  }
  if (is === "here") return { steps: letRead(), note: [!read ? `It is stored in your TinyCloud, and ${name} may read it. The map is making sure of that.`
    : !r.saved ? `It is stored in your TinyCloud already. There is nothing to paste.`
    : r.existed || !r.saved.by ? `There was a ${nameOf(r, r.scope)} already, so what you pasted was not saved: the map replaces nothing. ${name} can read the one that is there, or you change it at TinyCloud Secrets first.`
    : `You added it on ${day(r.saved.at)}${r.saved.by === name ? "" : " for " + r.saved.by}. Now ${name} needs your permission to read it.`, same] };
  if (folders.length) {
    const some = folders.slice(0, PLACES), more = folders.length - some.length;
    return { steps: some.map((scope) => approve(`Let ${name} read the one ${scope ? `in “${scope}”` : "outside of folders"}`, scope)), paste: "folded", why, label: r.scope ? `Paste another one for “${r.scope}”` : "Paste another one",
      note: `There is no ${r.name} ${lies(r.scope)}. There is one ${some.map(lies).join(" and one ")}${more ? `, and ${more} more` : ""}. It can be another value than ${name} needs.${same}` };
  }
  if (is === "absent") return { paste: "first", why, steps: why && [add(read ? "1. Add it" : "Add it"), letRead(`2. Let ${name} read it`)],
    note: `It is not in your TinyCloud. ${why ?? (read ? `Paste it, then let ${name} read it.` : `Paste it: ${name} may read it already, and goes on by itself.`) + SEALED}${same}` };
  return { steps: letRead(), paste: "folded", why, label: "Not stored yet? Paste it now", asks: is === null,
    note: (!read ? `${name} may read it. The map is looking whether it is there.`
      : (is === "away" ? "TinyCloud does not answer the map right now, so it cannot see whether this is stored." : is === "looking" ? "The map is looking whether this is stored." : "The map is not allowed to see whether this is stored.") +
        ` Let ${name} read it first. If it is missing, the card then asks you for it.`) + same };
}

const arrows = new Map(); // request -> its arrows. They are not drawn anew with the card, so a finger may be on them
function votesFor(r) {
  if (!arrows.has(r.id)) arrows.set(r.id, votesOn(r.id));
  const votes = arrows.get(r.id);
  votes.update(null, r.vote);
  return votes;
}
function cardBody(r, fields, unfolded, asks) {
  const open = isOpenApproval(r), key = "approval:" + r.id, name = askerOf(r);
  const at = r.kind === "npm" ? "npm" : "OpenKey", site = r.kind === "npm" ? "npmjs.com" : "openkey.so";
  const approve = (label, scope) => r.state === "missing" && scope === folderOf(r) ? null : doorway(r.id, { label, site, scope, ...(scope === folderOf(r) && out(r)) });
  const agentId = r.agent.now ?? r.agent.id;
  const person = { agentId, townId: r.townId, advisorId: game.state.advisors.find((a) => a.agent?.id === agentId)?.id, from: name };
  const left = r.agent.now && r.agent.now !== r.agent.id && h("p", { class: "soft" }, `${r.agent.name} asked for this and has left. ${name} gets it.`);
  const alone = open && isAway(), secret = open && !alone && r.kind === "secret" ? secretSteps(r, approve) : null;
  const code = !alone && lifeOf(r).can.includes("code");
  const steps = !open || alone ? null : secret ? secret.steps : approve(r.kind === "npm" ? "Sign in at npm" : "Review and allow at OpenKey");
  const pastes = secret?.paste && !secret.why;
  if ((pastes || code) && !fields.has(r.id)) fields.set(r.id, code ? codeField(r.id) : secretField(r.id, r.name));
  if (pastes) fields.get(r.id).update();
  const field = (pastes || code) && fields.get(r.id).el;
  if (asks) loadOpenKey();
  const problem = r.problem;
  const no = () => run(key, () => sayNo(r.id));
  const means = h("div", { class: "prose details" }, r.kind === "secret" ? [
      r.addUrl && (r.found?.is === "here" || pastes) && h("p", null, h("a", { href: r.addUrl, target: "_blank", rel: "noopener" }, pastes ? "Add it at TinyCloud Secrets" : "Change it at TinyCloud Secrets"), pastes ? " instead, for example when it has several lines." : ". The map replaces nothing."),
      r.problem !== "shared" && h("p", null, `${name} can read only the one secret that you allow, with its own key. If it turns out to be an older one that still uses your shared key, the card says how to move it.`),
      h("p", null, MASTER),
      mayAdd() && h("p", null, `The map may ${adding().lists ? "see the names of your secrets and add new ones" : "add secrets"} until ${clock(adding().expiresAt)}. ${lasting()} You can end that under History, “Allowed now”.`),
    ]
    : r.kind === "npm" ? h("p", null, "npm gives a session for your whole account and does not let the map limit it. npm ends it by itself too, after some hours. npm asks for your second factor when something is published.")
    : r.kind === "courier" ? [h("p", null, "Courier carries messages between agents and people. OpenKey shows the same list again. Leave all of it in: Courier takes only the whole."),
      h("p", null, "The map cannot end this. You can, at ", h("a", { href: "https://account.tinycloud.xyz/delegations", target: "_blank", rel: "noopener" }, "account.tinycloud.xyz"), ".")]
    : h("p", null, "OpenKey shows the same list again. You can take things out of it there."),
    h("p", null, `${name} hears from the map when you are done, and goes on by itself.`));
  const choices = alone ? h("p", { class: "soft", role: "status" }, `You can answer this once there is a connection. ${{ secret: "Pasting a secret", npm: "Signing in at npm" }[r.kind] ?? "Allowing it at OpenKey"} does not work without one, and nothing of it is kept on this device.`)
    : h("div", { class: "choices", role: "group", "aria-labelledby": key }, h("div", null, steps, h("button", { type: "button", class: "choice", "data-k": key, onclick: no }, icon("close", 22), h("span", null, "No"))), fault(key));
  // It has no page of its own: with the details open, all of it is here.
  const top = cardTop(means, { question: () => TITLE[r.kind](r), answer: () => [choices], isOpen: () => unfolded.has(r.id), turn: (on) => { on ? unfolded.add(r.id) : unfolded.delete(r.id); show(); } });
  const show = () => { means.hidden = !unfolded.has(r.id); top.update(""); };
  show();
  if (unfolded.has(r.id)) setTimeout(show); // once it stands in the page, and knows what scrolls
  return [
    h("div", { class: "asker" }, h("div", { class: "who" }, h("span", { class: "art" }, artOf(person, 40)),
      h("span", { class: "name" }, h("strong", null, name), r.sure ? officeLine(person) : h("small", null, "Said to be from this agent"))), h("time", { datetime: new Date(r.at).toISOString() }, waited(Date.now() - r.at))),
    h("h2", { id: key, class: "asks" }, TITLE[r.kind](r)),
    h("div", { class: "why prose" }, h("p", null, r.why),
      left,
      r.rights && rights(r.rights),
      open && h("p", { class: "soft" }, r.kind === "npm" ? `The map signs out again after ${lasts(r.hours)}. Until then, other agents on this machine could use it too.`
        : `For ${lasts(r.hours)}. Other agents on this machine could use it too.`)),
    open && problem && h("p", { class: "problem", role: "alert" }, PROBLEM[problem] ?? PROBLEM.failed),
    open && top.el,
    secret && h("p", { class: "soft" }, secret.note),
    r.kind === "courier" && open && !alone && h("p", { class: "soft" }, code ? "When you have allowed it, OpenKey shows a code. Type it here within five minutes. It goes straight to Courier and is kept nowhere."
      : "OpenKey shows a code when you have allowed it. You type it in here."),
    secret?.paste !== "folded" && [field, secret?.paste && howTo(r)],
    open ? choices : h("p", { class: "soft", role: "status" }, r.state === "granted" ? `Done. ${name} has it until ${time(r.expiresAt)}.` : r.by === "map" ? "You said no." : `You said no at ${at}. ${name} knows.`),
    secret?.paste === "folded" && fold("paste:" + r.id, secret.label, field || [h("p", { class: "soft" }, secret.why), h("a", { class: "btn", href: r.addUrl, target: "_blank", rel: "noopener" }, "Add it at TinyCloud Secrets")], howTo(r)),
    asks && fold("asks", "Let the map see which secrets you have", h("p", { class: "soft" }, "The map then asks you only for what is missing. ", MEANS), h("p", null, h("strong", null, TICK)), h("div", null, cmd(addingKey, "Allow at OpenKey", renew, { cls: "main" })))];
}

const requestOf = (id) => (game.state.approvals ?? []).find((r) => r.id === id);
function conversation(r, speaks) {
  const { id } = r, current = () => requestOf(id), stay = (go) => {
    const result = go(), now = current();
    if (now) talk.update(now, askerOf(now), speaks);
    return result;
  };
  const talk = cardTalk(id, {
    current, speaks, stay, boxName: commentBox(r), onlyWhileOpen: true,
    label: () => "Comment, not an answer", check: requestCommentProblem,
    hint: r.kind === "secret" ? "Don’t paste the secret here." : null,
    more: () => {
      const place = talkTo(personOf(current() ?? r));
      return place && goTo(place, { class: "btn plain quiet" }, "Read all of it in the conversation");
    },
  });
  return talk;
}
function pastTalk(r) {
  if (!r.talk?.length && !commentsOf(r).length) return null;
  const talk = conversation(r, false);
  talk.update(r, askerOf(r), false);
  return talk.el;
}

let wanted = null; // the card to bring into sight, once it is here
document.addEventListener("approval-back", ({ detail: { id } }) => { wanted = id; });
/** The part of the inbox with these cards. */
export function approvalList() {
  const el = h("div", { class: "asked approvals" }), slots = new Map(), fields = new Map(), unfolded = new Set();
  wanted ??= doorway.cameFrom();
  return { el, update() {
    const list = shown();
    // Nothing is redrawn under the player's fingers, or what they paste could land in the card below. This comes first: a field whose
    // request is over counts as well. What has changed shows as soon as the field is empty and left.
    for (const f of fields.values()) f.update?.();
    if ([...fields.values()].some((f) => f.held && el.contains(f.el))) {
      for (const r of list) slots.get(r.id)?.talk.update(r, askerOf(r), isOpenApproval(r));
      return;
    }
    for (const id of fields.keys()) if (!list.some((r) => r.id === id && isOpenApproval(r))) fields.delete(id);
    for (const [id, { slot }] of slots) if (!list.some((r) => r.id === id)) {
      slot.remove();
      slots.delete(id);
    }
    el.hidden = !list.length;
    // One card at a time offers that, the first that would be simpler with it.
    const asks = !isAway() && list.find((r) => isOpenApproval(r) && r.kind === "secret" && r.problem !== "shared" && lifeOf(r).can.includes("paste") && r.found && !r.found.is)?.id;
    for (const [n, r] of list.entries()) {
      if (!slots.has(r.id)) {
        const key = "approval:" + r.id, talk = conversation(r, true), body = h("div", { class: "approval-body" });
        const article = h("article", { class: "decision approval", "data-id": key, "aria-labelledby": key }, body, cardEnd(talk.el, votesFor(r)));
        slots.set(r.id, { slot: h("div", { class: "decision-slot" }, article), body, talk });
      }
      const { slot, body, talk } = slots.get(r.id);
      if (el.children[n] !== slot) el.insertBefore(slot, el.children[n] ?? null);
      // The box and its focus stay in place even when the choices above it change.
      const { talk: lines, vote, ...shown } = r;
      votesFor(r);
      live(body, [shown, game.state.pasting, doorway.stateOf(r.id), endsSoon(), isAway(), game.rev, r.id === asks], () => cardBody(r, fields, unfolded, r.id === asks));
      talk.update(r, askerOf(r), isOpenApproval(r));
      const time = body.querySelector("time"), ago = waited(Date.now() - r.at);
      if (time.textContent !== ago) time.textContent = ago;
      if (isOpenApproval(r)) for (const past of [seen, gone]) past.delete(r.id); // it can be asked again after a No
    }
    if (!document.hidden) for (const { id, state, by } of list.filter((r) => !isOpenApproval(r) && !seen.has(r.id))) {
      seen.add(id);
      setTimeout(fold, state === "declined" && by === "map" ? NO_MS : DONE_MS, id);
    }
    const back = wanted && slots.get(wanted)?.slot;
    if (back) {
      wanted = null;
      setTimeout(() => back.scrollIntoView({ block: "start" })); // after the inbox has put everything in its place
    }
  } };
  function fold(id) {
    const slot = slots.get(id)?.slot, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const away = () => {
      if (!seen.has(id)) return; // taken back meanwhile
      gone.add(id);
      render();
    };
    if (!slot || still || !seen.has(id)) return away();
    const folding = slot.animate([{ height: slot.getBoundingClientRect().height + "px" }, { height: 0, opacity: 0 }], { duration: FOLD_MS, easing: "ease-out", fill: "forwards" });
    const end = () => {
      away();
      folding.cancel();
    };
    folding.finished.then(end, end);
  }
}

// ---- What is allowed now, and what became of the others, for History

const ACCOUNT = "https://account.tinycloud.xyz/delegations";
const clock = (at) => `${day(at)}, ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
const BECAME = {
  ended: (r) => {
    const how = { agent: "Given back", map: "You ended it" }[r.by];
    if (!how) return "Allowed. It has ended";
    if (r.kind === "npm") return how + (r.leaving ? ". npm did not answer, so the map keeps trying to sign out" : ". npm has signed it out");
    return `${how}. Its key is deleted${r.kind === "secret" ? ". What was read before may still be known" : ""}`;
  },
  declined: (r) => (r.by === "map" ? "You said no" : `You said no at ${r.by}`),
  withdrawn: () => "Not needed any more",
};
const ASKED = { access: () => "Access to your TinyCloud", secret: (r) => `Your ${nameOf(r)}`, courier: () => "Your Courier rooms", npm: () => "An npm sign-in" };
const personOf = (r) => {
  const agentId = r.agent.now ?? r.agent.id;
  return { agentId, townId: r.townId, advisorId: game.state.advisors.find((a) => a.agent?.id === agentId)?.id, from: askerOf(r) };
};
/** Entries like those of decisions: { id, at, who, detail, title, person, more }. What is allowed now is not past, see allowedNow. */
export const pastApprovals = () => (game.state.approvals ?? []).filter((r) => !isOpenApproval(r) && r.state !== "granted").map((r) => ({
  id: "approval:" + r.id, at: r.settledAt, who: r.agent.name, title: ASKED[r.kind](r), detail: `${BECAME[r.state](r)}. ${r.why}`, person: { ...personOf(r), from: r.agent.name }, vote: r.vote, votes: () => votesFor(r).el,
  talk: [r.talk, commentsOf(r)], more: [lifeOf(r).can.includes("again") ? cmd("again:" + r.id, "Ask me again", () => dare("again:" + r.id, async () => {
    await askAgain(r.id);
    location.hash = address(inboxAt());
  }), { cls: "plain" })
    : r.state === "ended" && r.by && r.kind !== "npm" && r.expiresAt > Date.now() && [h("span", { class: "came whole" }, `TinyCloud itself accepts it until ${clock(r.expiresAt)}. A copy of the key, if somebody made one, would work until then.`), h("a", { class: "btn plain", href: ACCOUNT, target: "_blank", rel: "noopener" }, "End it there too")], pastTalk(r)],
}));

let listed = false; // whether the list of what the map has added is unfolded
/** What is allowed at this moment, to whom, for what and until when: { data, el }. The player ends it here. */
export function allowedNow() {
  const live = (game.state.approvals ?? []).filter((r) => r.state === "granted"), own = adding(), may = mayAdd();
  const stop = (id, path, body) => [cmd("end:" + id, "End it", () => run("end:" + id, () => post(path, body)), { cls: "plain" }), fault("end:" + id)];
  const entry = (art, who, title, words, until, ways, votes) => h("li", { class: "past-approval" }, h("span", { class: "art" }, art),
    h("div", { class: "grow" }, h("span", { class: "history-by" }, who), h("strong", null, title), words, until && h("span", { class: "came" }, `Until ${clock(until)}.`), ways), votes);
  const words = (r) => [r.wide && h("span", { class: "came" }, "Allowed before each secret had to have its own key, so it includes your master key."), r.rights && rights(r.rights), r.lacks?.length > 0 && h("span", { class: "came" }, "You left out: " + r.lacks.map((x) => `${x.can} in ${x.where}`).join("; ") + "."), h("span", { class: "came" }, r.why)];
  if (endsSoon() || (may && !own.lists)) loadOpenKey();
  /** What the map has added, and when. */
  const list = own.added.length > 0 && h("details", { open: listed, ontoggle: (e) => { listed = e.target.open; } }, h("summary", null, own.added.length === 1 ? "1 secret added" : `${own.added.length} secrets added`),
    h("ul", null, own.added.toReversed().map((a) => h("li", null, h("strong", null, nameOf(a)), ` for ${a.by}, ${clock(a.at)}`))));
  const past = own.leaving && h("span", { class: "came" }, "TinyCloud has not confirmed the end of the last permission yet. The map keeps trying.");
  return { data: [live, live.map(commentsOf), own, endsSoon(), isAsking()], el: () => (live.length > 0 || may || list || past) && h("section", { class: "history-day allowed" }, h("h2", null, "Allowed now"), h("ul", { class: "settled" },
    live.map((r) => entry(artOf(personOf(r), 32), askerOf(r), ASKED[r.kind](r), words(r), r.expiresAt, [lifeOf(r).can.includes("end") ? stop(r.id, "approvals/end", { id: r.id })
      : [h("span", { class: "came" }, "The map cannot end this one, and shows it until then."), h("a", { class: "btn plain", href: ACCOUNT, target: "_blank", rel: "noopener" }, "End it at TinyCloud")], pastTalk(r)], votesFor(r).el)),
    (may || list || past) && entry(icon("seal", 28), "The map itself", own.lists ? "Seeing names and adding secrets" : "Adding secrets", [h("span", { class: "came" }, may ? `It may ${own.lists ? "see the names of your secrets, add new ones" : "add new secrets"} and make a key for each. It cannot read any. ${lasting()}` : "Not allowed now."), past, list], may && own.expiresAt,
      may && [endsSoon() ? [h("span", { class: "came" }, `It ends soon. ${own.lists ? "" : ALSO}${TICK}`), renewing()] : !own.lists && [h("span", { class: "came" }, ALSO + TICK), renewing()], stop("vault", "approvals/end", { id: "vault" })]))) };
}
