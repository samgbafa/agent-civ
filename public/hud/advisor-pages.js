// The pages of advisors: one advisor with its visits, lessons and job, the report of a visit, and bringing one in or letting
// one go. governors.js loads this when one of them is opened. Each page is { title, update } and fills the body it is given.
import { FACES } from "/people.js";
import { advisorOf, demo, game, townOf } from "./game.js";
import { h, linked, live, markdown, plural } from "./dom.js";
import { crest, icon } from "./icons.js";
import { clearFault, cmd, dare, fault, head, isBusy, run, toast } from "./ui.js";
import { advisorTool, post } from "./link.js";
import { drafts } from "./drafts.js";
import { isSpeaking, speakable } from "./voice.js";
import { waiting } from "./decisions.js";
import { dayOf, when } from "./said.js";
import { fold } from "./town.js";
import { advisors, framed, modelOf, nameOfModel, portrait, specialtyOf, stateOf as mood, suggest, troubleSign, troubles } from "./advisors.js";
import { begin, mark, recordsAgain, recordsOf, reportOf, spotOf, stateOf, visitList } from "./visits.js";
import { awayLine, switchList } from "./model-line.js";
import { ruleCheck } from "./rule-check.js";
import { isApart, isRunning, isSecurity, jobOf, lessonChanges, profileOf, reportOnly, strayed } from "./advice.js";

const LONGEST_JOB = 11_000; // letters. The server takes 12,000 with the lines above it
/** What is wrong with what an advisor checks, or nothing. While the player speaks, the words are still to come. */
const wrongWith = (draft) => (!(draft.text.trim() || isSpeaking(draft)) ? "Say what it checks."
  : draft.text.trim().length > LONGEST_JOB ? `What it checks is too long by ${draft.text.trim().length - LONGEST_JOB} letters.` : "");
const ghosts = () => [1, 2, 3].map(() => h("div", { class: "ghost" }));
/** What stands where the job, a report or the history will be, as long as they are not here. */
const instead = (a, it) => (it.trouble ? [h("p", { class: "problem", role: "alert" }, it.trouble), cmd("again", "Try again", () => recordsAgain(a.id))] : ghosts());
const field = (label, input, hint) => h("div", { class: "field" }, h("label", { for: input.id || input.querySelector("[id]").id }, label), input, hint && h("p", { class: "muted" }, hint));

/** Faces to choose from. Those of others are left out, as long as some remain. */
function facePicker(chosen, person, choose) {
  const taken = [...game.state.towns.map((t) => t.governor), ...(game.state.chancellor ? [game.state.chancellor.governor] : []), ...advisors()].filter((o) => o.id !== person).map((o) => o.face), free = FACES.filter((f) => f === chosen || !taken.includes(f));
  return h("div", { class: "faces", role: "radiogroup", "aria-label": "Face" }, (free.length ? free : FACES).map((f, n) => h("label", null,
    h("input", { type: "radio", name: "face", "aria-label": "Face " + (n + 1), checked: f === chosen, onchange: () => choose(f) }), framed(f, 48))));
}

/** The form for another name and face of an advisor: { form, input, update }. */
function renaming({ id, name: now, face }, done) {
  const key = "rename:" + id, foot = h("div"), draft = { name: now, face };
  const input = h("input", { id: "new-name", name: "name", maxlength: 24, autocomplete: "off", spellcheck: "false", value: now, oninput: (e) => { draft.name = e.target.value; update(); } });
  const form = h("form", {
    class: "renaming",
    async onsubmit(e) {
      e.preventDefault();
      if (draft.name.trim() && await run(key, () => post("advisor/rename", { advisorId: id, name: draft.name.trim(), face: draft.face }))) done();
    },
  }, field("Name", input), facePicker(face, id, (f) => { draft.face = f; }), h("p", { class: "muted" }, `${now} hears of a new name with your next message.`), foot);
  function update() {
    live(foot, [game.rev, !!draft.name.trim()], () => [fault(key), h("div", { class: "actions" }, cmd("keep", "Cancel", done, { cls: "plain" }), cmd(key, "Save", null, { submit: true, cls: "main", disabled: !draft.name.trim() }))]);
  }
  clearFault(key);
  update();
  return { form, input, update };
}

const openedPlaces = (paths) => paths?.map((path) => h("p", { class: "muted" }, "Opened a place where keys are kept: ", h("code", null, path)));
const refusals = (list) => list?.length > 0 && [h("p", { class: "muted" }, `The app refused ${plural(list.length, "request")}:`),
  h("ul", null, list.map((r) => h("li", null, h("code", null, r))))];

// ---- One advisor

export function aboutPage(id, body) {
  const top = h("div", { class: "arms" }), edit = h("div"), wrong = h("section", { class: "wrong" }), visits = fold("Visits", true), lessons = fold("Lessons"), tools = toolsPart(id), job = fold("Job"), mind = fold("Model and skills");
  const list = visitList(false, () => `None yet. Name a town and what to look at, and ${advisorOf(id).name} sends one.`), learned = lessonsPart(id), work = jobPart(id), rules = ruleCheck({ advisorId: id }), end = h("div", { class: "actions parting" });
  const readingKey = "reading:" + id, readingHelp = h("p", { class: "muted", id: "advisor-reading-help" }), readingFault = h("div"), readingRecord = h("div");
  const readingToggle = h("input", { type: "checkbox", role: "switch", "aria-describedby": readingHelp.id, async onchange(e) {
    const on = e.target.checked;
    if (!isBusy(readingKey)) await run(readingKey, () => post("advisor/reading", { advisorId: id, on }));
    update();
  } });
  const reading = h("div", null, h("label", { class: "tick" }, readingToggle, "Allow wider reading"), readingHelp, readingFault);
  visits.inside.append(list.box);
  lessons.inside.append(learned.box);
  job.inside.append(reading, readingRecord, work.box);
  if (drafts.get("job:" + id).open) job.el.open = true;
  body.append(top, edit, wrong, rules.el, h("div", { class: "folds" }, [visits, lessons, tools, job, mind].map((p) => p.el)), end);
  let form = null;
  function rename() {
    form = renaming(advisorOf(id), () => {
      form = null;
      edit.replaceChildren();
      update();
      top.querySelector("button")?.focus();
    });
    edit.replaceChildren(form.form);
    form.input.select();
    update();
  }
  function update() {
    const a = advisorOf(id), { agent } = a, held = a.visits.filter((v) => v.held).length, running = a.visits.filter(isRunning).length - held, queue = a.visits.filter((v) => v.state === "waiting").length;
    form?.update();
    live(top, [a.name, a.face, a.specialty, a.summary, agent.status, agent.unread > 0, modelOf(a), awayLine(a), a.neverOnClaude, a.accessWarning, running > 0, !!form], () => [
      portrait(a, 116), h("h1", { tabindex: -1 }, a.name), specialtyOf(a), h("p", { class: "muted" }, `${mood(a)}${a.away ? "" : ", runs on " + modelOf(a)}${a.neverOnClaude ? ", never on Claude" : ""}`), awayLine(a) && h("p", { class: "away-line" }, awayLine(a)), a.accessWarning && h("p", { class: "muted caveat" }, a.accessWarning),
      a.summary && h("p", null, linked(a.summary)), !form && h("div", { class: "actions" }, cmd("rename", "Name and face", rename))]);
    live(wrong, troubleSign(a), () => troubles(a));
    rules.update(a.check);
    visits.note([running && running + " looking", held && held + " paused", queue && queue + " waiting"].filter(Boolean).join(", ") || (a.visits.length ? String(a.visits.length) : "None yet"));
    list.update(a.visits.map((visit) => ({ advisor: a, visit })));
    lessons.note(a.trouble ? "The last ones were not used" : a.lessons.length ? String(a.lessons.length) : "None yet");
    learned.update(a);
    tools.update(a.tools);
    const proposed = waiting((d) => d.advisorId === id && d.options.some((o) => o.id === "change"));
    job.note(proposed.length ? "A change waits for you" : "Only you change it");
    reading.hidden = typeof a.wideReading !== "boolean";
    readingToggle.checked = a.wideReading === true;
    readingToggle.disabled = game.isKept;
    readingToggle.setAttribute("aria-disabled", String(isBusy(readingKey) || readingToggle.disabled));
    live(readingHelp, a.name, () => `${a.name} and new visits can read beyond their folders and open public web pages without warnings. Credential files stay off limits when a tool asks; reads that don't ask are not stopped.`);
    live(readingFault, game.rev, () => fault(readingKey));
    live(readingRecord, [a.openedCredentials, a.refused], () => [openedPlaces(a.openedCredentials), refusals(a.refused)]);
    work.update(a);
    mind.note(modelOf(a));
    const it = mind.el.open ? recordsOf(a) : null;
    live(mind.inside, [modelOf(a), a.neverOnClaude, a.backup, a.switches, a.founded, it && [it.rev, it.trouble]], () => [h("dl", null,
      h("dt", null, "Runs on"), h("dd", null, modelOf(a), h("small", null, a.neverOnClaude ? "Never on Claude. No other model takes its place." : a.backup ? `Its visits run on the same. When it has no room, ${nameOfModel(a.backup)} goes on.` : "Its visits run on the same. No other model takes its place.")),
      h("dt", null, "Skills"), it?.data ? (it.data.skills.length ? it.data.skills.map((s) => h("dd", null, s.name)) : h("dd", null, "None. It has its job and its lessons.")) : h("dd", null, it?.trouble ?? "Reading"),
      h("dt", null, "With you since"), h("dd", null, dayOf(a.founded))), switchList(a.switches)]);
    live(end, [a.name], () => cmd("retire", `Let ${a.name} go`, () => askToRetire(id), { cls: "danger" }));
  }
  mind.el.addEventListener("toggle", update);
  return { title: "About " + advisorOf(id).name, update };
}

const DAY = 86_400_000;
const onDay = (date) => { const at = Date.parse(date + "T12:00:00"); return Date.now() - at < DAY / 2 ? "Today" : when(at); };

function lessonsPart(id) {
  const box = h("div", { class: "learned" }), about = h("div"), list = h("ul", { class: "lessons" }), changed = h("div"), past = h("details", { class: "past" }, h("summary", null, h("h4", null, "What changed"), icon("down", 18)), changed);
  let asking = null; // the lesson that the player may remove
  box.append(about, list, past);
  past.addEventListener("toggle", () => update());
  function ask(lesson) {
    const before = asking;
    asking = lesson;
    update();
    list.querySelector(`[data-k="${lesson ? "keep" : "forget:" + before}"]`)?.focus();
  }
  function update(a = advisorOf(id)) {
    if (!a) return;
    live(about, [a.name, a.trouble, a.lessons.length], () => [
      a.trouble && h("p", { class: "fate asks" }, icon("flame", 15), `The last ones ${a.name} wrote could not be used: ${a.trouble}. Visits still get these.`),
      h("p", { class: "muted" }, a.lessons.length ? `What ${a.name} has learned on earlier visits and from you. Every later visit gets all of it.` : `None yet. ${a.name} writes one when a visit, a governor or you taught it something that helps with the next.`)]);
    live(list, [a.lessons, a.name, asking, game.rev], () => a.lessons.map((l) => {
      const k = "forget:" + l.id;
      return h("li", null, h("p", null, linked(l.text)), h("small", null, linked([l.date && onDay(l.date), l.case].filter(Boolean).join(". "))), asking !== l.id
        ? h("button", { type: "button", class: "btn plain square", "data-k": k, title: "Remove this lesson", "aria-label": "Remove this lesson: " + l.text, onclick: () => ask(l.id) }, icon("close", 16))
        : h("div", { class: "sure", role: "group", "aria-label": "Remove this lesson?" }, h("p", null, `Remove it? No later visit gets it, and ${a.name} is told to leave it out.`), fault(k), h("div", { class: "actions" },
          cmd(k, "Remove", async () => { if (await run(k, () => post("advisor/forget", { advisorId: id, lesson: l.id }))) asking = null; }, { cls: "danger" }), cmd("keep", "Keep it", () => ask(null), { cls: "plain" }))));
    }));
    if (!past.open) return;
    const it = recordsOf(a);
    live(changed, [it.rev, it.trouble], () => {
      if (!it.data) return instead(a, it);
      const all = lessonChanges(it.data.history);
      return all.length ? h("ol", null, all.map((c) => h("li", null, h("time", null, dayOf(c.at)),
        !c.used ? h("p", { class: "muted" }, "Written, but not used") : c.first ? h("p", null, `Began with ${plural(c.total, "lesson")}`) : [c.added.map((t) => h("p", { class: "came-in" }, h("b", null, "New"), " ", t)), c.gone.map((t) => h("p", { class: "went" }, h("b", null, "Gone"), " ", t))]))) : h("p", { class: "muted" }, "Nothing has changed since the beginning.");
    });
  }
  return { box, update };
}

function toolFailure(trouble, earlierCopy) {
  const outcome = earlierCopy ? "Renewal failed. The previous tool stays active." : "No tool was added.";
  const reason = trouble === "the collector could not read the source" ? "The source couldn’t be read."
    : trouble ? begin(trouble).replace(/\.?$/, ".") : "The collection did not finish.";
  return `${outcome} ${reason} In the advisor’s conversation, try another link or attach a file.`;
}

function toolsPart(id) {
  const part = fold("Tools"), opened = new Set(), copies = new Map(), list = h("div");
  part.inside.append(h("p", { class: "muted" }, "New visits get these tools as reading material. Removing one leaves earlier visits and lessons as they are."), list);
  function showText(area, tool) {
    const { id: version, name } = tool;
    if (copies.has(version)) return area.replaceChildren(h("pre", { class: "tool-text" }, copies.get(version)));
    area.replaceChildren(h("p", { class: "muted", role: "status" }, "Reading…"));
    void advisorTool(id, name, version).then(({ text }) => {
      copies.set(version, text);
      area.replaceChildren(h("pre", { class: "tool-text" }, text));
    }, (error) => area.replaceChildren(h("p", { class: "problem", role: "alert" }, error.message), cmd("read:" + version, "Try again", () => showText(area, tool))));
  }
  function update(tools) {
    part.el.hidden = !tools; // a page can outlive a rollback
    if (!tools) return;
    const ready = tools.filter((t) => t.state === "ready"), gathering = tools.filter((t) => t.state === "collecting"), waiting = new Set(gathering.map((t) => t.name));
    part.note([ready.length && plural(ready.length, "tool"), gathering.length && `${gathering.length} collecting`, tools.some((t) => t.state === "failed") && "Could not collect"].filter(Boolean).join(" · ") || "None yet");
    for (const id of copies.keys()) if (!tools.some((t) => t.id === id && t.state === "ready")) copies.delete(id);
    live(list, [tools, game.isKept, tools.map((t) => isBusy(`tool:${t.id}`))], () => tools.length ? tools.map((tool) => {
      const { id: version, name, source, why, at, state, trouble } = tool, key = `tool:${version}`, removed = state === "removed";
      const title = h("strong", null, name), area = h("div"), reading = state === "ready" && h("details", { class: "aside", open: opened.has(version), ontoggle: (e) => {
        if (!e.currentTarget.open) return void opened.delete(version);
        opened.add(version);
        if (!area.childElementCount) showText(area, tool);
      } }, h("summary", null, icon("down", 16), title), area);
      const change = async () => {
        await dare(key, () => post("advisor/tool", { advisorId: id, name, version, undo: removed }));
        list.querySelector(`[data-k="${key}"]`)?.focus();
      };
      return h("div", { class: "tool-row" }, reading || title, h("p", null, why),
        h("p", { class: "muted" }, `From ${source}`, h("br"), h("time", { datetime: new Date(at).toISOString() }, dayOf(at))),
        state === "collecting" ? h("p", { class: "muted", role: "status" }, "Collecting…")
          : state === "failed" ? h("p", { class: "problem" }, toolFailure(trouble, ready.some((copy) => copy.name === name)))
          : [removed && h("p", { class: "muted", role: "status" }, "Removed. New visits no longer get it."),
            h("div", { class: "actions" }, cmd(key, removed ? "Undo" : "Remove", change, { cls: "plain", disabled: game.isKept || waiting.has(name), title: `${removed ? "Restore" : "Remove"} ${name}` }))]);
    }) : h("p", { class: "muted" }, "No tools yet. Give the advisor a link or upload a file in its conversation."));
  }
  return { ...part, update };
}

function jobPart(id) {
  const box = h("div", { class: "job" }), draft = drafts.get("job:" + id), told = h("div", { class: "job-told" }), k = "job:" + id;
  let form = null;
  box.append(told);
  const shut = () => {
    Object.assign(draft, { text: "", specialty: undefined, when: undefined, open: undefined, voices: undefined });
    form = null;
    box.replaceChildren(told);
    update();
    told.querySelector('[data-k="write"]')?.focus();
  };
  function write(a, instructions) {
    if (!draft.open) Object.assign(draft, { open: true, text: instructions, specialty: a.specialty, when: a.when ?? "", voices: undefined });
    clearFault(k);
    const foot = h("div"), note = (name) => (e) => { draft[name] = e.target.value; paint(); };
    const text = h("textarea", { id: "job-text", "data-draft": "job:" + id, rows: 12, maxlength: LONGEST_JOB, value: draft.text, oninput: note("text") });
    const problem = () => (!draft.specialty?.trim() ? "Say in a few words what it is for." : wrongWith(draft));
    const paint = () => live(foot, [game.rev, problem()], () => [fault(k), problem() && h("p", { class: "muted" }, problem()),
      h("div", { class: "actions" }, cmd("drop", "Leave it as it was", shut, { cls: "plain" }), cmd(k, "Change the job", null, { submit: true, cls: "main", disabled: !!problem() }))]);
    form = { paint, el: h("form", {
      class: "renaming",
      async onsubmit(e) {
        e.preventDefault();
        if (problem() || !(await run(k, () => post("advisor/job", { advisorId: id, job: jobOf({ ...draft, instructions: draft.text }) })))) return;
        recordsAgain(id);
        shut();
        toast("The job is changed", { symbol: "check" });
      },
    }, field("Specialty", h("input", { id: "job-specialty", maxlength: 100, autocomplete: "off", value: draft.specialty, oninput: note("specialty") })),
    field("When a visit is worth it", h("textarea", { id: "job-when", rows: 2, maxlength: 1000, value: draft.when, oninput: note("when") })),
    field("What it checks", speakable(text, draft)), foot) };
    paint();
    box.replaceChildren(form.el);
    box.closest("details").open = true; // it may have come from the plain address just now
  }
  function update(a = advisorOf(id)) {
    if (!a || !box.closest("details")?.open && !draft.open) return;
    if (form) return form.paint();
    const it = recordsOf(a);
    if (draft.open) return write(a);
    live(told, [a.name, a.when, a.kinds, it.rev, it.trouble], () => {
      if (!it.data) return instead(a, it);
      const { instructions } = profileOf(it.data.job);
      return [a.when && [h("h4", null, "When a visit is worth it"), h("p", null, linked(a.when))], h("h4", null, "What it checks"), h("div", { class: "prose" }, markdown(instructions)),
        h("p", { class: "muted" }, `${a.name} can propose a change, and then it is under “Waiting for you”.`), h("div", { class: "actions" }, cmd("write", "Change it", () => { write(a, instructions); box.querySelector("textarea").scrollIntoView({ block: "nearest" }); }, { symbol: "pen" }))];
    });
  }
  queueMicrotask(() => box.closest("details").addEventListener("toggle", () => update()));
  return { box, update };
}

// ---- One visit

export function visitPage(id, visitId, body) {
  const top = h("div", { class: "visit-top" }), left = h("section", { class: "not-checked" }), text = h("div", { class: "prose" }), deeds = h("div"), end = h("div", { class: "actions" });
  body.append(top, left, text, deeds, end);
  const find = () => { const advisor = advisorOf(id); return { a: advisor, v: advisor.visits.find((v) => v.id === visitId) }; };
  return {
    title: find().v.title,
    update() {
      const { a, v } = find(), town = townOf(v.townId), over = !isRunning(v) && v.state !== "waiting", it = v.state === "reported" ? recordsOf(a) : null, raw = it?.data && reportOf(a, v), report = raw && reportOnly(raw, v.accessWarning);
      const minutes = v.endedAt && v.startedAt && Math.max(1, Math.round((v.endedAt - v.startedAt) / 60_000));
      live(top, [v, a.name, town?.name, town?.color, spotOf(v), Math.floor(Date.now() / 60_000)], () => [
        h("h2", { class: "written" }, begin(v.title)),
        h("p", { class: "where" }, town ? crest(town, 20) : icon("town", 18), h("span", null, v.town + spotOf(v))),
        h("p", { class: "muted" }, stateOf(v) + (over ? `, ${dayOf(v.endedAt).replace(/^(Today|Yesterday)/, (d) => d.toLowerCase())}${minutes ? ", after " + plural(minutes, "minute") : ""}` : "")),
        v.state === "failed" && h("div", { class: "plea" }, h("strong", null, "Nothing was checked"), h("p", null, begin(v.why).replace(/\.?$/, ".") + " Don't count on this one.")),
        strayed(v) && h("div", { class: "beyond-bounds" }, mark(v), h("p", null, `${v.wideReading ? "Only native reading and public pages are allowed." : "It was told to stay with the work and off the network."} ${a.name} knows. Read its report with that in mind.`))]);
      live(left, [v.state, v.notChecked, v.refused, v.openedCredentials], () => [
        v.state === "reported" && [h("h3", null, "Not checked"), h("p", null, linked(v.notChecked ?? "The report names nothing that it left out."))],
        openedPlaces(v.openedCredentials), refusals(v.refused)]);
      left.hidden = !left.childElementCount;
      live(text, [v.state, it && [it.rev, it.trouble]], () => !it ? !over && h("p", { class: "muted" }, "Its report will be here.")
        : !it.data ? instead(a, it) : report ? markdown(report) : h("p", { class: "muted" }, linked("The whole report is not on the disk any more. This is how it began: " + v.summary)));
      live(deeds, [v.state, v.knew, v.model, v.ran, v.outside, v.toldAt, a.name, town?.governor.name], () => over && h("details", { class: "aside" }, h("summary", null, icon("down", 16), h("span", null, "How it looked")), h("dl", null,
        h("dt", null, "Model"), h("dd", null, v.model?.split("/").at(-1) ?? "Not known"), h("dt", null, "Lessons it had"), h("dd", null, String(v.knew)),
        v.outside.length > 0 && [h("dt", null, "Outside its bounds"), v.outside.map((o) => h("dd", null, h("code", null, o)))],
        h("dt", null, "Commands"), v.ran.length ? v.ran.map((r) => h("dd", null, h("code", null, r))) : h("dd", null, "None. It only read."),
        v.state === "reported" && [h("dt", null, town?.governor.name ?? "The governor"), h("dd", null, v.toldAt ? `Was told, ${when(v.toldAt)}` : `No letter from ${a.name} names this visit yet`)])));
      live(end, [v.state, a.name, a.agent.status, !!town], () => v.state === "failed" && a.agent.status !== "gone" && town
        ? cmd("retry", "Ask for another visit", () => suggest(a, `Please look at "${v.title}" in ${v.town} again.`), { cls: "main" })
        : cmd("speak", "Talk about it", () => suggest(a, `About your visit "${v.title}" in ${v.town}: `), { symbol: "speech" }));
    },
  };
}

// ---- Bringing one in

const FOLDER = "/specialist.md";
export function newPage(body, { leave }) {
  const draft = drafts.get("advisor:new"), k = "bring-in", about = h("div", { class: "arms" }), foot = h("div"), form = h("form", { class: "renaming" }), room = h("div"), models = h("div", { class: "field" }), rule = h("div");
  let built = null;
  clearFault(k);
  const hand = () => draft.way === "hand", said = (name) => (draft[name] ?? "").trim();
  const apart = () => Boolean(draft.never || isSecurity(draft.specialty)), list = () => game.state.models;
  /** The model it will run on. Until the player chooses, that is the first one that may, or what the profile says. */
  const model = () => draft.model || (hand() ? list().find((m) => !apart() || isApart(m.id))?.id : "");
  const problem = () => (hand() ? !said("name") ? "Give it a name." : !said("specialty") ? "Say in a few words what it is for." : wrongWith(draft)
    : !said("path") ? "Name the folder." : !said("path").startsWith("/") ? "Give the whole path of the folder, from the first stroke on." : "") || (model() && apart() && !isApart(model()) ? "This one is never on Claude. Choose another model." : "");
  const note = (name) => (e) => { draft[name] = e.target.value; update(); };
  const line = (id, name, more) => h("input", { id, autocomplete: "off", value: draft[name] ?? "", oninput: note(name), ...more });

  async function fill(files) {
    for (const file of files) {
      const text = (await file.slice(0, 100_000).text()).replace(/^\uFEFF/, "");
      if (/memor|lesson/i.test(file.name)) draft.memories = text.trim();
      else {
        const { instructions, name, specialty, model: wanted, neverOnClaude } = profileOf(text), at = instructions ? text.lastIndexOf(instructions) : text.length;
        Object.assign(draft, { text: instructions.slice(0, LONGEST_JOB), above: text.slice(0, at), ...(name && { name }), ...(specialty && { specialty }), ...(wanted && { model: wanted }), ...(neverOnClaude && { never: true }) });
      }
    }
    build();
    form.querySelector("#new-name")?.focus();
  }
  /** Fields that hold what is typed are only made anew when the player chooses another way. */
  function build() {
    built = hand();
    const way = (value, label) => h("label", null, h("input", { type: "radio", name: "way", value, checked: hand() === (value === "hand"), onchange: () => { draft.way = value; build(); } }), label);
    const chooser = h("input", { type: "file", id: "new-file", multiple: true, accept: ".md,.txt,text/markdown,text/plain", class: "sr", onchange: (e) => fill([...e.target.files]) });
    const face = facePicker(draft.face, null, (f) => { draft.face = f; });
    const text = h("textarea", { id: "new-text", "data-draft": "advisor:new", rows: 6, maxlength: LONGEST_JOB, value: draft.text, placeholder: "For example: whether people can undo what they do", oninput: note("text") });
    room.replaceChildren(
      h("fieldset", { class: "field" }, h("legend", null, "Where does it come from?"), h("div", { class: "choice" }, way("folder", "A profile on the server"), way("hand", "I write it here"))),
      ...(hand() ? [
        h("div", { class: "field" }, chooser, h("label", { for: "new-file", class: "btn" }, icon("file", 18), "Fill in from a file"), h("p", { class: "muted" }, "A profile as text, and its lessons if you have them.")),
        field("Name", line("new-name", "name", { maxlength: 24 })), field("Specialty", line("new-specialty", "specialty", { maxlength: 100, placeholder: "In a few words" })),
        field("What it checks", speakable(text, draft)),
      ] : [field("Folder", line("new-path", "path", { maxlength: 1000, spellcheck: "false", autocapitalize: "off", placeholder: "/path/to/advisor-profile" }), "With specialist.md in it, and memories.md and skills if it has them. They are copied.")]),
      models, rule,
      h("details", { class: "drawer" }, h("summary", null, h("h3", null, hand() ? "Face and first lessons" : "Another name or face"), icon("down", 18)), h("div", { class: "inside" },
        !hand() && [field("Name", line("new-name", "name", { maxlength: 24, placeholder: "As the profile says" })), field("Specialty", line("new-specialty", "specialty", { maxlength: 100, placeholder: "As the profile says" }))], face,
        hand() && field("First lessons", h("textarea", { id: "new-memories", rows: 3, value: draft.memories ?? "", placeholder: "- One line for each", oninput: note("memories") })))));
    update();
  }
  function update() {
    if (built !== hand()) return build(); // it has come from the plain address just now
    const any = advisors().length > 0, all = list(), chosen = model(), known = all.some((m) => m.id === chosen);
    live(about, [any, game.state.towns.length > 0], () => [any ? null : h("div", { class: "trio" }, ["spectacles", "elder", "bob"].map((f) => framed(f, 64))),
      h("h1", { tabindex: -1 }, any ? "Bring in an advisor" : "Advisors"),
      h("p", null, "Advisors look at designs before a build and check the work afterwards, each for one thing, such as security. They change nothing themselves, and what they learn on one visit goes along on every later one.")]);
    live(models, [all, chosen, hand(), apart()], () => [h("label", { for: "new-model" }, "Model"), h("select", { id: "new-model", "data-k": "model", onchange: note("model") },
      !hand() && h("option", { value: "", selected: !chosen }, "As the profile says"), chosen && !known && h("option", { value: chosen, selected: true }, chosen.split("/").at(-1)),
      all.map((m) => h("option", { value: m.id, selected: m.id === chosen, disabled: apart() && !isApart(m.id) }, m.name + (apart() && !isApart(m.id) ? ", not for this one" : ""))))]);
    const must = isSecurity(draft.specialty);
    live(rule, [apart(), must, hand()], () => [h("label", { class: "tick" }, h("input", { type: "checkbox", "data-k": "never", checked: apart(), disabled: must, onchange: (e) => { draft.never = e.target.checked; update(); } }), "Never on Claude"),
      h("p", { class: "muted" }, must ? "That is always so for security." : hand() ? "For good. It cannot be taken back later." : "For good. Security never is, also without this.")]);
    live(foot, [game.rev, problem(), demo !== null], () => [
      h("p", { class: "muted" }, demo !== null ? "Demo world: no real agent starts here." : "This starts a real agent. It reads its job, tells you what it looks for, and waits."), fault(k),
      h("div", { class: "actions" }, cmd(k, "Bring it in", null, { submit: true, cls: "main", disabled: !!problem() })), problem() && !isBusy(k) && h("p", { class: "muted" }, problem())]);
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (problem()) return;
    const own = { ...(said("name") && { name: said("name") }), ...(said("specialty") && { specialty: said("specialty") }), ...(model() && { model: model() }), ...(apart() && { neverOnClaude: true }), ...(draft.face && { face: draft.face }) };
    const from = said("path").replace(/\/+$/, "").replace(FOLDER, "");
    const made = await run(k, () => post("advisor/create", hand() ? { ...own, job: (draft.above ?? "") + said("text"), ...(said("memories") && { memories: said("memories") }) } : { ...own, from }));
    if (!made) return;
    // The next profile often lies next to this one.
    Object.assign(draft, { text: "", path: hand() ? draft.path : from.slice(0, from.lastIndexOf("/") + 1), ...Object.fromEntries(["name", "specialty", "model", "never", "face", "memories", "above", "voices"].map((f) => [f, undefined])) });
    leave(made.advisorId);
  });
  form.append(room, foot);
  body.append(about, form);
  build();
  return { title: "Advisors", update };
}

// ---- Letting one go

function askToRetire(id) {
  let dialog = document.getElementById("retire");
  if (!dialog) {
    document.body.append(dialog = h("dialog", { id: "retire", "aria-labelledby": "retire-title" }));
    dialog.addEventListener("cancel", (e) => isBusy("retire") && e.preventDefault());
  }
  const a = advisorOf(id), out = a.visits.filter((v) => isRunning(v) || v.state === "waiting").length, foot = h("div", { class: "foot" });
  clearFault("retire");
  const paint = () => live(foot, [game.rev], () => [fault("retire"), h("div", { class: "actions" }, cmd("stay", `Keep ${a.name}`, () => dialog.close(), { cls: "plain" }), cmd("retire", `Let ${a.name} go`, null, { submit: true, cls: "danger" }))]);
  dialog.replaceChildren(h("form", {
    method: "dialog",
    async onsubmit(e) {
      e.preventDefault();
      const done = run("retire", () => post("advisor/retire", { advisorId: id }));
      paint();
      const gone = await done;
      paint();
      if (!gone) return;
      dialog.close();
      toast(a.name + " has gone", { symbol: "check" });
    },
  }, head({ art: portrait(a, 44), title: `Let ${a.name} go?`, tools: cmd("shut", null, () => dialog.close(), { symbol: "close", cls: "square plain", title: "Close" }) }),
  h("div", { class: "fields" }, h("p", null, `This ends your conversation with ${a.name}${out ? ` and stops its ${plural(out, "visit")}` : ""}. Nobody in your towns can ask it any more, and it cannot be brought back.`),
    h("p", { class: "muted" }, `Its job, lessons and reports stay on the disk, in the folder advisors/${id} of your world.`)), foot));
  dialog.querySelector(".head h2").id = "retire-title";
  paint();
  dialog.showModal();
}
