// reads: nothing
// Research: questions that agents look into, and the reports they bring back. An agent adds its own with civ.mjs. That is a
// report and no change to the map, so it needs no order and wakes nobody. What scouts find comes in by itself.
//   world.research       what each one is, see `openResearch`. An older version keeps the list and does not look at it
//   research/<id>.md     the report, in the world's folder. A scout's stays in scouts/<find id>.md
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { talkOf } from "./decisions.mjs";
import { SIGNS, STATES, nameFor, partsOf, slug, stateIn } from "./public/research.js";
import { refuse } from "./refusal.mjs";
import { saysMore } from "./rewording.mjs";
import { bare } from "./public/hud/said.js";
import { NAMELESS } from "./scouting.mjs";
import { shorten } from "./text.mjs";

const MAX_BYTES = 400_000, MOST = 500; // of one report, and how many there can be
const MAX_LINKS = 12, MAX_GIST = 240;
const SCOUTED = "Asked of scouts";

/** What agents can do with it. Not among the actions of the map: see hands.mjs. */
export const RESEARCH = {
  "research/add": { fields: "from? id? title? question? area? state? sign? buildsOn? leadsTo? usedIn?", example: { from: "/absolute/path/report.md" } },
  "research/state": { fields: "id state usedIn?", example: { id: "offline-note-search", state: "in use", usedIn: "The field notebook index" } },
  "research/remove": { fields: "id", example: { id: "offline-note-search" } },
};
/** What the governor hears who gets a question from the research view. id: of the message that brings it. */
export const askedText = (id) => `[Map] The player asked this in the research view, where it stands as the idea "${ideaOf(id)}". When somebody begins, run \`node civ.mjs research/state '{"id":"${ideaOf(id)}","state":"researching"}'\` in ${import.meta.dirname}. When the report is there, add it with that id: \`node civ.mjs research/add '{"from":"/path/report.md","id":"${ideaOf(id)}"}'\`. The form of the file: \`node civ.mjs help\`. It ends with that report: ask for no permission to build what it suggests.`;
const ideaOf = (messageId) => "asked-" + messageId.slice(-12);
export const isResearch = (action) => Object.hasOwn(RESEARCH, action);
export const RESEARCH_HELP = `The report is Markdown. It begins with a head, of which only title is required, and then one paragraph with the main point:
---
title: Offline note search
question: Can the field notebook find a note without a network?
area: Field notebooks
state: researched
builds-on: <titles or ids of other research, separated by commas>
leads-to: <questions that follow from it. One that nobody has begun is shown as an open idea>
date: 2027-02-26
---
The main point.
## What we found
Headings with ## part it. The player sees the main point and the first words of each part, and opens what they want to read. Give sources as links.
Pictures: ![what it shows](picture.png), beside the report, if it lies in your town's directory or its picture folder.
state is idea, researching, researched or in use. in use needs used-in: what was built from it, and where. area puts research on one subject together: use
one that is there if it fits. sign is one of ${Object.keys(SIGNS).join(", ")}. The same title or id again updates your report.
Without a report, give the fields themselves: '{"title":"…","question":"…","area":"…","state":"researching"}'. Change only what your own town researched.`;

const KEYS = { "builds-on": "buildsOn", "leads-to": "leadsTo", "used-in": "usedIn", "in-use": "usedIn" };
/** A file in the agreed form: { head, text }. Its head is like that of an e-mail: a name and a value on each line. */
export function readResearch(raw) {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), [whole, lines] = /^\s*---[ \t]*\n([^]*?)\n---[ \t]*(?:\n|$)/.exec(text) ?? refuse("The file has to begin with a head between two lines of ---. See 'node civ.mjs help'");
  const head = {};
  let last = null;
  for (const line of lines.split("\n")) {
    const [, name, value] = /^([A-Za-z][\w-]*)[ \t]*:(.*)$/.exec(line) ?? [], [, more] = /^\s+-?\s*(\S.*)$|^-\s+(\S.*)$/.exec(line)?.filter((x, n) => !n || x) ?? [];
    if (name) head[last = KEYS[name.toLowerCase()] ?? name.toLowerCase()] = bareValue(value);
    else if (more && last) head[last] = [head[last], bareValue(more)].filter(Boolean).join(["buildsOn", "leadsTo"].includes(last) ? ", " : " ");
  }
  return { head, text: text.slice(whole.length).replace(/^\s*# [^\n]*\n/, "").trim() };
}
const bareValue = (value) => value.trim().replace(/^\[(.*)\]$/, "$1").replace(/^(["'])(.*)\1$/, "$2").trim();

function readReport(path) {
  if (typeof path !== "string" || !isAbsolute(path)) refuse("Give the whole path of the report in 'from'");
  let file;
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK); // a pipe must not hold up the map
    const info = fstatSync(file);
    if (!info.isFile()) refuse("'from' is no file");
    if (info.size > MAX_BYTES) refuse(`A report can have ${MAX_BYTES / 1000} kB. Put pictures beside it and long lists elsewhere`);
    const text = readFileSync(file, "utf8");
    if (text.includes("\0")) refuse("'from' is no text");
    return readResearch(text);
  } catch (error) {
    if (error.status) throw error;
    return refuse("The app cannot read the file in 'from'");
  } finally {
    if (file !== undefined) closeSync(file);
  }
}
const line = (value, most, what) => {
  const words = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : refuse(`Give ${what} as text`);
  return words.length <= most ? words : refuse(`Keep ${what} under ${most} letters`);
};
/** The names in "builds-on" and "leads-to", as they were written. They can name something that comes later. */
const names = (value, what) => {
  const all = (Array.isArray(value) ? value : [value]).flatMap((v) => line(v, 2000, what).split(/[,;]/)).map((v) => v.trim()).filter(Boolean);
  return all.length <= MAX_LINKS ? [...new Set(all)] : refuse(`Name at most ${MAX_LINKS} in ${what}`);
};
const quoted = (text) => text.replace(/^(?=.)/gm, "> ").replace(/^$/gm, ">");
/** The message that takes a comment on a report to an agent. Nothing there waits for a yes, so it is the player's word like any other. */
export const researchComment = (r, text) => `About the research "${r.title}". This is a comment on its page in the research view. Take it like any message from the player to you: if it reads as an order, it is one, so go and do it. If it asks something, answer it.\n\n${text}\n\n` +
  `[Map] What the player saw, first of all. Its id is ${r.id}:\n${quoted(`**${r.title}**\n\n${r.gist}`)}`;

/**
 * Keeps research in `all`, a list that belongs to the saved world: { id, title, question, area, state, at, sign?, usedIn?, builds, leads,
 * owner, name, gist, news, readTo, pictures?, talk? }. at: since when the state holds. owner: the ID of the town, advisor or scout that it
 * belongs to, name: how that was called. builds, leads: names of others, looked up when it is shown. gist: the beginning of the main point.
 * message: the ID of the player's message that asked for it. news: when something came that the player should see, readTo: the last of it that they saw. talk: the comments, see decisions.mjs.
 *
 * @param {{all:object[], home:string, store:object, now:()=>number, save:()=>void, who:(id:string)=>{id:string,name:string,townId?:string,advisorId?:string,unitId?:string}|null,
 *   owners:()=>Map<string,{name:string, to:string|null}>, places:(agentId:string)=>string[]|null, pictures:object, used:()=>Set<string>,
 *   studies:()=>object[], built:()=>Map<string,{id:string,name:string}>, notes:(id:string)=>Promise<string|null>}} options
 * who: an agent of this map. owners: whom there is now, and who hears a comment. studies: questions that scouts are on. built: find ID -> the
 * town that stands on it. notes: what a scout wrote.
 */
export function openResearch({ all, home, store, now, save, who, owners, places, pictures, used, studies, built, notes }) {
  const find = (id) => all.find((r) => r.id === id);
  const file = (id) => join("research", id + ".md");
  const textOf = (r) => { try { return readFileSync(join(home, file(r.id)), "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; return null; } };
  const newsOf = (r) => Math.max(r.news ?? 0, ...(r.talk ?? []).map((t) => t.reply?.at ?? 0));
  const picturesOf = () => all.flatMap((r) => r.pictures ?? []).flatMap((p) => p.id ?? []);
  /** A version that knows no research must not take these for pictures that nobody shows any more. */
  const holdPictures = () => pictures.hold(new Set(picturesOf()));

  /** Changes one or adds it, on disk too or not at all. */
  function put(old, next) {
    const at = old ? all.indexOf(old) : all.length;
    all.splice(at, 1, next);
    try {
      save();
    } catch (error) {
      all.splice(at, 1, ...(old ? [old] : []));
      throw error;
    }
    holdPictures();
    return next;
  }
  const own = (r, owner) => (r.owner === owner ? r : refuse(`"${r.title}" belongs to ${owners().get(r.owner)?.name ?? r.name}. ${r.scout ? "What scouts find changes by itself" : "Give yours another title or id"}`, 403));

  const does = {
    "research/add"(body, { id: agentId, name, owner }) {
      const { from, ...fields } = body, given = from === undefined ? { head: {}, text: null } : readReport(from), head = { ...given.head, ...fields };
      const title = line(head.title ?? "", 120, "the title") || refuse("Give the research a title"), id = slug(line(head.id || title, 120, "the id")) || refuse("Give the research an id of letters and digits");
      const old = find(id) && own(find(id), owner), text = given.text || null, has = text ?? (old && textOf(old));
      let state = head.state ? stateIn(head.state) ?? refuse("state is idea, researching, researched or in use") : text ? "researched" : old?.state ?? "researching";
      if (old?.state === "used" && state === "researched") state = "used"; // a corrected report is still in use
      if (["researched", "used"].includes(state) && !has) refuse("What is researched has a report. Give its file in 'from', with the main point below the head");
      const usedIn = head.usedIn ? line(head.usedIn, 300, "used-in") : old?.usedIn ?? null;
      if (state === "used" && !usedIn) refuse("Say in used-in what was built from it, and where");
      if (head.sign && !Object.hasOwn(SIGNS, String(head.sign))) refuse("sign is one of " + Object.keys(SIGNS).join(", "));
      if (!old && all.length >= MOST) refuse(`There is room for ${MOST}. Remove what nobody needs any more`);
      const shown = text === null ? old?.pictures ?? [] : pictures.take(text, places(agentId), used, dirname(from));
      const had = new Set((old?.pictures ?? []).map((p) => p.id)), before = old && text !== null ? textOf(old) : null, at = now();
      const isNews = text !== null && (!before || saysMore(before, text) || shown.some((p) => p.id && !had.has(p.id)));
      const day = Date.parse(head.date ?? ""), dated = Number.isFinite(day) && day <= at && new Date(day).toDateString() !== new Date(at).toDateString() ? day : at;
      if (text !== null) {
        mkdirSync(join(home, "research"), { recursive: true, mode: 0o700 });
        store.write(file(id), text + "\n", { sure: true, again: true });
      }
      put(old, {
        ...old, id, title, owner, name, state, usedIn, at: old?.state === state ? old.at : dated,
        question: head.question ? line(head.question, 600, "the question") : old?.question ?? "", area: line(head.area ?? "", 60, "the area") || old?.area || name,
        sign: head.sign || (old?.sign ?? null), builds: head.buildsOn === undefined ? old?.builds ?? [] : names(head.buildsOn, "builds-on"), leads: head.leadsTo === undefined ? old?.leads ?? [] : names(head.leadsTo, "leads-to"),
        gist: text === null ? old?.gist ?? "" : gistOf(text), pictures: shown, news: isNews ? Math.max(at, old ? newsOf(old) + 1 : 0) : old?.news ?? 0, readTo: old?.readTo ?? 0,
      });
      const { builds, leads } = find(id), missing = builds.filter((n) => !known(n)), begun = leads.filter((n) => !known(n)), dark = shown.filter((p) => !p.id);
      return { researchId: id, summary: `${old ? "Updated" : "Added"} "${title}" in the research view. Its id is ${id}.`, notice: [
        missing.length && `Not there yet, so no line comes from it: ${missing.join(", ")}.`, begun.length && `Shown as open ideas: ${begun.join(", ")}.`, ...dark.map((p) => `Picture ${p.src} is not shown: ${p.why}.`)].filter(Boolean).join("\n") || undefined };
    },
    "research/state"({ id, state: words, usedIn }, { owner }) {
      const there = known(String(id)), idea = !there && ideas().find((r) => r.id === slug(String(id)));
      const old = own(there ?? idea ?? refuse("There is no such research. 'node civ.mjs state' lists it", 404), owner), state = stateIn(words) ?? refuse("state is idea, researching, researched or in use");
      if (["researched", "used"].includes(state) && !textOf(old)) refuse("There is no report yet. Add it with research/add");
      const where = usedIn === undefined ? old.usedIn : line(usedIn, 300, "usedIn");
      if (state === "used" && !where) refuse("Say in usedIn what was built from it, and where");
      const { after, ...rest } = old;
      put(there, { ...(idea && { usedIn: null, builds: [], leads: [], gist: "", news: 0, readTo: 0 }), ...rest, state, usedIn: where ?? null, at: state === old.state ? old.at : now() });
      return { summary: `"${old.title}": ${STATES[state].toLowerCase()}.` };
    },
    "research/remove"({ id }, { owner }) {
      const old = own(known(String(id)) ?? refuse("There is no such research", 404), owner);
      all.splice(all.indexOf(old), 1);
      try {
        save();
      } catch (error) {
        all.push(old);
        throw error;
      }
      rmSync(join(home, file(old.id)), { force: true });
      holdPictures();
      return { summary: `Removed "${old.title}" from the research view.` };
    },
  };
  /** Finds what a name in "builds-on" means: an ID or a title. */
  function finder() {
    const byName = new Map([...all.map((r) => [slug(r.title), r]), ...all.map((r) => [r.id, r])]);
    return (name) => byName.get(name) ?? byName.get(slug(name));
  }
  const known = (name) => finder()(name);
  /** What "leads-to" names and nobody has begun: { id, title, area, owner, ..., after: [IDs] }. It is there as an idea until somebody adds research with that title. */
  function ideas() {
    const known = finder(), open = new Map();
    for (const r of all) for (const title of r.leads) {
      const id = slug(title);
      if (!id || known(title)) continue;
      const it = open.get(id) ?? { id, title, question: "", area: r.area, state: "idea", at: r.at, owner: r.owner, name: r.name, after: [] };
      it.after.push(r.id);
      open.set(id, it);
    }
    return [...open.values()];
  }
  /** The first two sentences of the main point, or one when they are long, and never half a word. */
  function gistOf(text) {
    const { lead, sections } = partsOf(text), first = (lead || sections[0]?.text || text).split(/\n\s*\n/).find((block) => !/^\s*(?:#|!\[)/.test(block)) ?? "", words = bare(first).replace(/\s+/g, " ").trim();
    const [one = "", two = ""] = words.split(/(?<=[.!?…])\s+(?=\S)/), both = (one + " " + two).trim();
    return both.length <= MAX_GIST ? both : one.length <= MAX_GIST ? one : one.slice(0, MAX_GIST).toWellFormed().replace(/\s+\S*$/, "") + "…";
  }

  return {
    find, pictures: picturesOf,
    start() {
      // Another version took in what had been found for towns that stand already. The question is not known any more, so it is a place for a town and no research.
      // One that the player has written about stays, with a name that can be read.
      for (const r of all.filter((r) => r.scout && !r.owner)) r.talk?.length ? r.title = nameFor(r.question) : all.splice(all.indexOf(r), 1);
      holdPictures();
    },
    /** One local command of an agent, see civ.mjs. */
    async take({ action, body, by, agent }) {
      if (agent && by && agent !== by) refuse("--by must be your own agent ID");
      const me = typeof (by ??= agent) === "string" ? who(by) : null;
      if (!me || me.unitId) refuse(me ? "What a scout finds comes in by itself" : "Use --by with the ID of a governor, worker or advisor of this map", 403);
      if (!body || typeof body !== "object" || Array.isArray(body)) refuse("Give a JSON object");
      const fields = RESEARCH[action].fields.split(" "), odd = Object.keys(body).find((key) => !fields.some((f) => f.replace("?", "") === key)), missing = fields.find((f) => !f.endsWith("?") && !Object.hasOwn(body, f));
      if (odd !== undefined) refuse(`${action} has no field ${JSON.stringify(odd)}`);
      if (missing) refuse(`Give ${missing} for ${action}`);
      const owner = me.townId ?? me.advisorId ?? me.office;
      return does[action](body, { id: me.id, owner, name: owners().get(owner)?.name ?? me.name });
    },
    /** What a scout found, when it writes its notes and when it writes them again. seen: it was there before there was a research view. */
    found({ id, unitId, fromTown = null, question, name, summary, at }, seen = false) {
      if (!question) return; // the place of a town, and nobody knows any more what was asked
      const old = find(id), title = name && name !== NAMELESS ? name : nameFor(question);
      if (!old) all.push({ id, scout: true, title, question: shorten(question, 600), area: SCOUTED, state: "researched", at, builds: [], leads: [], owner: unitId, fromTown, name: "A scout", gist: summary, news: at, readTo: seen ? at : 0 });
      else if (old.gist !== summary) Object.assign(old, { title, gist: summary, news: now() });
      else old.title = title;
    },
    /** The player asked a town to look into something. The message with that ID is on its way there. */
    asked({ messageId, townId, question }) {
      const id = ideaOf(messageId), first = question.split("\n").find((l) => l.trim())?.trim();
      if (find(id) || !first) return;
      const idea = ideas().find((r) => r.id === slug(first)), title = idea?.title ?? nameFor(first);
      all.push({ id, title, question: question === title ? "" : shorten(question, 600), area: idea?.area ?? "Asked by you", state: "idea", at: now(), builds: [], leads: [], owner: townId, name: owners().get(townId)?.name ?? "", gist: "", news: 0, readTo: 0, message: messageId });
    },
    /** That message was taken back before it had left. */
    unasked(messageId) {
      const at = all.findIndex((r) => r.message === messageId && r.state === "idea");
      if (at >= 0) all.splice(at, 1);
    },
    /** All of a report: { text, pictures }. */
    async read(id) {
      const r = find(id), text = r && (r.scout ? await notes(id) : textOf(r));
      return text ? { text, pictures: (r.pictures ?? []).map(({ src, alt, id, width, height, why }) => ({ src, alt, id, ...(id ? { width, height } : { why }) })) } : refuse("That report is gone", 404);
    },
    /** The player has seen its news up to that time. */
    seen({ id, seen }) {
      const r = find(id) ?? refuse("That research is gone", 404);
      if (!Number.isFinite(seen)) refuse("Reload the page. It does not say what you have read");
      r.readTo = Math.max(r.readTo, Math.min(seen, newsOf(r)));
    },
    /** Who hears a comment: { agentId, name } of the governor of its town, its advisor or its scout, or null when none of them is there. */
    listener: (r) => (owners().get(r.owner) ?? owners().get(r.fromTown))?.to ?? null,
    /** For agents, which look up what to build on. */
    entries() {
      const stands = built();
      return [...all, ...ideas()].map(({ id, title, area, state, owner }) => ({ id, title, area, state: stands.has(id) ? "used" : state, owner }));
    },
    view({ fate, busy }) {
      const known = finder(), there = owners(), stands = built(), links = new Map(all.map((r) => [r.id, new Set(r.builds.flatMap((n) => known(n)?.id ?? []))]));
      for (const r of all) for (const name of r.leads) links.get(known(name)?.id)?.add(r.id);
      return [...studies().filter((u) => !find(u.id)), ...ideas(), ...all].map((r) => {
        const town = stands.get(r.id), news = r.status ? 0 : newsOf(r), to = there.get(r.owner) ?? there.get(r.fromTown);
        links.get(r.id)?.delete(r.id);
        return {
          id: r.id, kind: "research", title: r.title, question: r.question, area: r.area ?? SCOUTED, sign: r.sign ?? null, state: town ? "used" : r.state, at: r.at,
          usedIn: town?.name ?? r.usedIn ?? null, usedBy: town?.id ?? null, owner: r.owner, from: there.get(r.owner)?.name ?? r.name, agentId: to?.to ?? null, to: r.status || r.after ? null : to?.to ?? null, townId: there.get(r.owner)?.town ?? r.fromTown ?? null,
          gist: r.gist ?? "", buildsOn: r.after ?? [...(links.get(r.id) ?? [])], news, isNew: news > (r.readTo ?? 0), ...(r.status && { status: r.status }), ...(r.scout && { scout: true }), talk: talkOf(r, { fate, busy }),
        };
      });
    },
  };
}
