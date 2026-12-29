// What scouts are for: a question goes out with one, and an area with notes comes back.
import { FIND_COLOR, distance } from "/world.js";
import { MAX_LENGTH } from "/files.js";
import { ago, h, linked, live, markdown } from "./dom.js";
import { icon } from "./icons.js";
import { consider, findOf, game, journey, mayAskAgain, noAnswer, townOf, unitOf } from "./game.js";
import { cmd, fault, head, run, sendsOnEnter, toast } from "./ui.js";
import { notes, post } from "./link.js";
import { send, trail } from "./messages.js";
import { away, select } from "./orders.js";
import { askToAbandon, askToFound } from "./dialogs.js";
import { drafts } from "./drafts.js";
import { composer } from "./attach.js";
import { isComing } from "./voice.js";

export const isResearching = (u) => !!u.study && (u.study.done || ["starting", "working", "waiting", "held"].includes(u.agent.status));

/** The question for a scout: { form, sent, update(unit) }. Hidden while the scout is busy with one, unless there is a draft in it. */
export function researchDesk(id) {
  const draft = drafts.get("ask:" + id), sent = trail();
  const text = h("textarea", {
    id: "question-text", "data-draft": "ask:" + id, name: "question", rows: 2, maxlength: 4000, value: draft.text, onkeydown: sendsOnEnter,
    placeholder: "For example: what would passkey sign-in take?", oninput: (e) => { draft.text = e.target.value; update(unitOf(id)); },
  });
  const about = h("p", { class: "muted" }), foot = h("div", { class: "row" }), desk = composer(text, draft, () => unitOf(id) && update(unitOf(id)), MAX_LENGTH.question);
  const form = h("form", {
    class: "order",
    onsubmit: (e) => {
      e.preventDefault();
      const scout = unitOf(id), ready = desk.ready();
      if (!ready || !scout || isResearching(scout)) {
        if (!form.isConnected) toast("Not sent. " + (!ready ? desk.why() : !scout ? "The scout is no longer here." : "The scout is still on its last question."), { bad: true });
        else text.focus();
        return;
      }
      send("unit/research", { id, question: draft.text.trim(), ...(draft.model && { model: draft.model }) }, draft.files);
      draft.text = text.value = "";
      draft.files = [];
      update(unitOf(id));
      sent.show();
    },
  }, h("label", { for: "question-text" }, "What should it find out?"), desk.box,
  about, foot);
  function update(u) {
    const busy = isResearching(u);
    form.hidden = busy && !draft.text.trim() && !draft.files.length && !isComing(draft) && document.activeElement !== text;
    about.textContent = busy ? "It is still on its last question. This one is kept here until you can send it. Talk to the scout to change course now."
      : "It researches while it walks. What it finds becomes a new area to build in.";
    const { models } = game.state;
    desk.update();
    live(foot, [!u.agent, busy, desk.ready(), game.rev, draft.model], () => [
      h("div", { class: "grow" }, !u.agent && models.length > 1 && h("select", { "aria-label": "Model", "data-k": "model", onchange: (e) => { draft.model = e.target.value; } },
        models.map((m, i) => h("option", { value: m.id, selected: draft.model ? m.id === draft.model : !i }, m.name)))),
      cmd("research", "Research", null, { submit: true, symbol: "search", cls: "main", disabled: busy || !desk.ready() }),
    ]);
    sent.update(u.id, u.agent?.id);
  }
  return { form, sent, update };
}

/** The notes for a find, fetched when they are first shown and again when `version` changes. */
export function notesLetter(id) {
  const box = h("div", { class: "letter" });
  let said = null, trouble = null, lost = null, unfolded = false, loaded;
  const paint = () => live(box, [said, trouble, unfolded], () => {
    if (trouble) return [h("p", null, trouble), cmd("again", "Try again", load)];
    if (said === null) return [h("div", { class: "ghost" }), h("div", { class: "ghost" })];
    const long = said.length > 460 || said.split("\n").length > 9;
    return [h("div", { class: "prose" + (long && !unfolded ? " fold" : "") }, markdown(said)),
      long && cmd("fold", unfolded ? "Show less" : "Read all", () => { unfolded = !unfolded; paint(); })];
  });
  async function load() {
    trouble = lost = null;
    try {
      said = (await notes(id)).text;
    } catch (e) {
      [trouble, lost] = [e.message, noAnswer(e)];
    }
    paint();
  }
  return {
    box,
    show(version = "") {
      if (loaded === version && !mayAskAgain(lost)) return;
      loaded = version;
      paint();
      load();
    },
  };
}

/** Rows for finds, for a list. */
export const findRows = (finds, go) => finds.map((f) =>
  h("li", null, h("button", { type: "button", "data-k": f.id, onclick: () => go(f) }, icon("flag", 24),
    h("span", { class: "grow" }, h("strong", null, f.name), h("small", null, f.purpose || f.summary)))));

export const PREPARED_ORDER = [["found now", "Found now"], ["soon", "Soon"], ["can wait", "Can wait"]];

export function preparedStatus({ prepared, founding }) {
  if (prepared.blocked) {
    if (founding?.error) return `${founding.error} There is no free explored site. You can wait for a site or call it off.`;
    return founding?.ready ? "The governor is ready, but the town needs a free site." : "Waiting for a free explored site.";
  }
  if (founding?.error) return founding.error;
  return founding ? `${founding.governor} is taking office.` : "";
}

async function foundPrepared(find) {
  const made = await run("settle", () => post("found", { findId: find.id }));
  if (!made) return;
  if (made.change) {
    const current = findOf(find.id);
    if (current) askToFound(null, current, current.prepared.missing.length ? undefined : made.reason);
    return;
  }
  if (townOf(made.townId)) select({ type: "town", id: made.townId }, { fly: true });
}

/** Picks the settlers that can be there first, or trains some in the nearest town. */
async function sendSettlers(find) {
  const free = game.state.units.filter((u) => u.type === "settler" && !u.founding && journey(u, find))
    .sort((a, b) => journey(a, find).turns - journey(b, find).turns);
  let unit = free[0];
  if (!unit) {
    const near = [...game.state.towns].sort((a, b) => distance(a, find) - distance(b, find))[0];
    const made = near && await run("settle", () => post("train", { townId: near.id, type: "settler" }));
    unit = made && unitOf(made.id);
    if (!unit) return;
  }
  const plan = consider({ type: "found", id: unit.id }, find);
  if (!plan.ok) return toast(plan.reason, { bad: true });
  askToFound(unit.id, find);
}

export function findPanel({ id }, panel, closer) {
  const top = h("div"), letter = notesLetter(id);
  const prepared = Boolean(findOf(id)?.prepared);
  const does = h("section"), said = h("section", null, h("h3", null, prepared ? "Prepared town file" : "Scout's notes"), letter.box), end = h("section");
  const actions = prepared && h("div", { class: "prepared-actions" });
  panel.append(top, h("div", { class: "scroll" }, h("div", { class: "body" }, does, said, end)));
  if (actions) panel.append(actions);
  return {
    alive: () => findOf(id),
    update() {
      const f = findOf(id), scout = unitOf(f.unitId);
      const free = game.state.units.some((u) => u.type === "settler" && !u.founding);
      const founding = f.founding, name = founding?.name ?? f.name;
      live(top, [name, f.at, Math.floor(Date.now() / 60000)], () => head({ art: icon("flag", 34), title: name,
        sub: prepared ? "Prepared town" : "Found by a scout " + ago(f.at), color: FIND_COLOR, tools: [
          prepared && cmd("prepared", null, () => away.prepared(), { symbol: "back", cls: "square plain", title: "Back to prepared towns" }),
          closer(),
        ],
      }));
      const prep = f.prepared, regions = f.regions.map((r) => game.state.regions.find((x) => x.id === r)?.name || r);
      if (actions) live(actions, [prep.blocked, prep.missing.length, founding, game.rev], () => {
        const status = preparedStatus(f), editable = !prep.blocked && (!founding || founding.retry);
        const chooseRegion = !founding && editable && prep.missing.length > 0;
        return [
          status && h("p", { role: "status" }, status),
          chooseRegion && h("p", { class: "muted" }, "Some prepared regions are missing. Choose where the town will work before founding it."),
          h("div", { class: "actions" },
            !founding && !chooseRegion && cmd("settle", "Found town", () => foundPrepared(f), { symbol: "town", cls: "main grow", disabled: prep.blocked }),
            founding?.retry && !prep.blocked && cmd("settle", "Try again", () =>
              run("settle", () => post("town/start", { townId: founding.id, attempt: founding.attempt })), { cls: "main grow" }),
            editable && cmd("change", chooseRegion ? "Choose where it works" : "Change first", () => askToFound(null, findOf(id)), { cls: chooseRegion ? "main grow" : "grow" }),
            founding && cmd("call-off", "Call it off", () => askToAbandon({ id: founding.id, name, wagon: true, prepared: true }), { cls: "danger" })),
          fault("settle"),
        ];
      });
      live(does, [f.purpose, regions, f.question, f.summary, prep, founding?.governor, free, game.state.towns.length > 0, game.rev], () => prep ? [
        h("p", { class: "muted" }, "Governor: " + (founding?.governor ?? prep.governor), regions.length > 0 && h("span", null, " · " + regions.join(", "))),
        prep.missing.length > 0 && h("p", { class: "muted" }, "Regions not found: " + prep.missing.join(", ") + "."),
        h("p", null, linked(f.summary)),
        h("p", { class: "muted" }, h("strong", null, "How urgent: "), linked(prep.urgency)),
        h("p", null, linked(f.purpose)),
      ] : [
        f.purpose && h("p", null, linked(f.purpose)),
        h("p", { class: "muted" }, regions.length ? "Works in " + regions.join(", ") + "." : "Starts a new project."),
        h("div", { class: "actions" }, cmd("settle", "Found a town here", () => sendSettlers(f), {
          symbol: "town", cls: "main grow", disabled: !free && !game.state.towns.length, title: free ? "Send your settlers" : "Trains settlers in the nearest town and sends them",
        })),
        fault("settle"),
        h("p", { class: "muted" }, "You asked: ", linked(f.question)),
      ]);
      letter.show([f.name, f.purpose, f.summary].join());
      live(end, [scout?.agent?.id, scout?.agent?.status, Boolean(founding), game.rev], () => !founding && [
        h("div", { class: "actions" },
          scout?.agent?.id && scout.agent.status !== "gone" && cmd("talk", "Talk to the scout", () => select({ type: "agent", id: scout.agent.id }), { symbol: "speech", cls: "grow" }),
          cmd("discard", prepared ? "Discard prepared town" : "Give up this area", async () => {
            if (await run("discard", () => post("find/discard", { id }))) prepared ? away.prepared() : select(null);
          }, { cls: "danger" })),
        fault("discard"),
      ]);
    },
  };
}
