// Brings what this device keeps for times without a connection up to date: the app, the chats, the reports, and the pictures, one after the
// other. By itself it does that slowly, when nothing else is asked for, and never on a thin line. "Save everything now" in Devices does it at once. Where it is kept:
// offline.js. What never gets there: withheld.js
import { ticket, whose } from "/copy.js";
import { agentOf, game } from "./game.js";
import { askChat, earlier, fetched, isAway, isThin } from "./link.js";
import { chatIds, chatIs, keepApp, keepChat, keepOlder, keepOnly, keepPicture, keepWhole, keptChat, pageIs, pageNames, pictureList, written } from "./offline.js";
import { cleanThing, hasWithheld } from "./withheld.js";
import { signInNeeded } from "/signin.js";

const CALM_MS = 3000, AGAIN_MS = 10_000, APART_MS = 400; // it waits until nothing else is asked for, and goes slowly
const RESTING_MS = 30_000, WORKING_MS = 300_000; // how old a chat can be on this device before it is asked for again, when its agent has said something
const PAPERS_MS = 3_600_000; // and what an advisor or the chancellor has on file
const MOST_OLDER = 8; // times that older messages of a chat are asked for
export const ROOM = 60e6; // bytes of pictures in all
const LARGEST = 4e6, LIGHT = 120_000, SHARP = 1600; // bytes of one that is kept as large as it is, bytes that need no smaller copy, and px of that

/** What an agent has done until now, to know whether there is something new in its conversation. */
export function signOf(id) {
  const { agent } = agentOf(id) ?? {};
  return agent ? [agent.reportKey, agent.unread, agent.saidAt && Math.round(agent.saidAt / 5000)].join() : null;
}
/** Whose chats always stay on this device: every governor's, the chancellor's, every advisor's, and those that are pinned. Those of workers stay when the player has opened them. */
export function always() {
  const { towns, advisors = [], units, chancellor, pins = [] } = game.state;
  const agents = new Map(units.map((u) => [u.id, u.agent?.id]));
  return [...new Set([chancellor?.governor.id, ...towns.map((t) => t.governor?.id), ...advisors.map((a) => a.agent?.id), ...pins.map((id) => (agents.has(id) ? agents.get(id) : id)).filter((id) => agentOf(id))])].filter(Boolean);
}
/** Reports and papers to keep: name -> its sign. A name is the path and ID to ask for. */
function papers() {
  const { research = [], advisors = [], chancellor, towns } = game.state, all = new Map();
  for (const r of research) if (["researched", "used"].includes(r.state) || r.gist) all.set("research/" + r.id, r.news);
  for (const t of towns) if (t.notes) all.set("notes/" + t.notes, "");
  for (const a of advisors) all.set("advisor/" + a.id, [a.agent?.reportKey, a.visits?.length].join());
  if (chancellor) for (const name of ["chancellor/", "directions/"]) all.set(name, String(chancellor.governor.reportKey));
  return all;
}
export const signOfPaper = (name) => papers().get(name) ?? null;
const plain = new WeakMap(); // a card -> whether nothing on it is withheld. What stands beside a key can show it
const isPlain = (card) => plain.get(card) ?? (plain.set(card, cleanThing(card) === card && !hasWithheld(card)), plain.get(card));
/** The pictures to keep, the most important first: [{ name, address, isLarge }]. */
async function shown() {
  const { decisions = [], reports = [] } = game.state, all = new Map(), cards = [...decisions, ...reports].filter(isPlain), isOpen = (card) => ["open", "new"].includes(card.state);
  const add = (kind, address) => (id) => { if (id && !all.has(kind + "/" + id)) all.set(kind + "/" + id, { name: kind + "/" + id, address: address + encodeURIComponent(id), kind }); };
  const small = add("small", "/api/shown?small&id="), large = add("whole", "/api/shown?id="), sent = add("file", "/api/picture?id=");
  const of = (list, put) => { for (const card of list) for (const p of card.pictures ?? []) put(p.id); };
  of(cards.filter(isOpen), small);
  of(cards.filter(isOpen), large);
  of(cards, small);
  for (const name of papers().keys()) (await pageIs(name))?.pictures.forEach(small);
  const files = (await Promise.all((await chatIds()).map(async (id) => (await chatIs(id))?.files ?? []))).flat();
  for (const { id } of files.sort((a, b) => b.at - a.at)) sent(id);
  return [...all.values()];
}
/** A picture as it is kept: { bytes, type }. The server has no small copy of one that was sent, so this makes it. Null when it is no picture, or too large. */
async function fetchPicture({ address, kind }) {
  const response = await fetch(address, { signal: AbortSignal.timeout(60_000) });
  if (response.status === 404 || response.status === 415) return null;
  if (!response.ok || !/^image\//.test(response.headers.get("content-type") ?? "")) throw Error("No picture came");
  let picture = await response.blob();
  if (kind === "file" && picture.size > LIGHT && picture.type !== "image/gif") picture = await smaller(picture).catch(() => picture);
  return picture.size > LARGEST ? null : { bytes: await picture.arrayBuffer(), type: picture.type };
}
async function smaller(picture) {
  const image = await createImageBitmap(picture), scale = Math.min(1, SHARP / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) }), draw = canvas.getContext("2d");
  draw.fillStyle = "#fff"; // a JPEG has nothing to see through
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const made = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
  return made && made.size < picture.size ? made : picture;
}

// ---- One pass over all of it
/** How it stands. now: the player wants it now. failed: the last time, something did not come. */
export const saving = { running: false, now: false, done: 0, total: 0, failed: false };
const goesOn = () => !signInNeeded() && Boolean(ticket()) && (saving.now ? !isAway() : !document.hidden && game.line === "up" && !isThin()); // a thin line is for what the player does
const missing = new Set(); // pictures that the server does not have, or that are too large
async function pass() {
  const owner = whose(), rest = () => (saving.now ? null : new Promise((go) => setTimeout(go, APART_MS)));
  Object.assign(saving, { done: 0, total: 0 });
  let failed = !(await keepApp()), left = 0;
  /** Does all of these, unless something is in the way. One that fails does not stop the others. */
  async function each(jobs, work) {
    saving.total += jobs.length;
    for (const job of jobs) {
      if (!goesOn() || whose() !== owner) return failed = true;
      try { await work(job); } catch { failed = true; }
      saving.done++;
      await rest();
    }
  }
  const pinned = new Set([game.state.chancellor?.governor.id, ...(game.state.pins ?? [])]), chats = [];
  for (const id of new Set([...always(), ...await chatIds()])) {
    const { agent } = agentOf(id) ?? {}, had = await chatIs(id), age = Date.now() - (had?.at ?? 0), isBusy = ["starting", "working"].includes(agent?.status);
    if (agent && (!had || had.sign !== signOf(id) && (saving.now || id !== game.talk && age >= (!isBusy ? RESTING_MS : pinned.has(id) ? WORKING_MS : 3 * WORKING_MS)))) chats.push(id);
  }
  await each(chats, async (id) => {
    const sign = signOf(id), had = await chatIs(id), got = await askChat(id, had?.mark);
    if (!(await keepChat(id, { ...(got ?? { mark: had.mark }), sign, owner }, always))) throw Error("This device did not keep it");
  });
  const names = papers(), wanted = [];
  for (const [name, sign] of names) {
    const had = await pageIs(name);
    if (!had || had.sign !== sign || !/^(?:research|notes)/.test(name) && Date.now() - had.at > (saving.now ? RESTING_MS : PAPERS_MS)) wanted.push(name);
  }
  await each(wanted, async (name) => {
    await fetched(...name.split("/")); // that keeps it
  });
  await written();
  for (const name of wanted) failed ||= !(await pageIs(name));
  // The start of long conversations, as far as there is room for it.
  const long = [];
  for (const id of await chatIds()) if (!(await chatIs(id)).whole) long.push(id);
  await each(long, async (id) => {
    const { said, more } = await keptChat(id) ?? { said: [] };
    let from = more ? said[0]?.key : null;
    if (!from) return void await keepOlder(id, [], Boolean(more), { owner, isLast: true });
    for (let n = 1; from && goesOn(); n++) {
      const got = await earlier(id, from).catch((e) => { if (e.status === 409) return { messages: [], before: null }; throw e; }); // that place is gone
      from = await keepOlder(id, got.messages, Boolean(got.before), { owner, isLast: n === MOST_OLDER }) && got.before;
      await rest();
    }
  });

  const all = await pictureList(), stay = new Set(), get = [];
  let room = ROOM;
  for (const it of (await shown()).filter(({ name }) => !missing.has(name))) {
    if (all[it.name]) (room -= all[it.name].size) >= 0 ? stay.add(it.name) : left++;
    else get.push(it);
  }
  await each(get, async (it) => {
    if (room <= 0) return void left++;
    const got = await fetchPicture(it);
    if (!got) return void missing.add(it.name);
    if (got.bytes.byteLength > room) return void left++;
    const size = await keepPicture(it.name, got.bytes, got.type, owner);
    if (!size) throw Error("This device has no room for it");
    room -= size;
    stay.add(it.name);
  });
  if (failed) return true;
  const opened = (await pageNames()).filter((name) => !/^(?:research|advisor)\//.test(name)); // rules that were checked, and the like: as long as the copy lasts
  await keepOnly(new Set([...names.keys(), ...opened]), stay, owner);
  await keepWhole(left, owner);
}
let calm = null, again = false;
/** By itself, when nothing else is asked for. */
export function saveSoon(after = CALM_MS) {
  if (saving.running || calm !== null || !ticket()) return;
  calm = setTimeout(run, after);
}
async function run() {
  clearTimeout(calm);
  calm = null;
  if (saving.running || !goesOn()) return;
  saving.running = true;
  do {
    again = false;
    saving.failed = Boolean(await pass().catch(() => true));
  } while (again && goesOn());
  Object.assign(saving, { running: false, now: false });
  if (saving.failed) saveSoon(AGAIN_MS);
}
/** The player wants all of it now. What is under way goes on faster, and then it looks once more. */
export function saveNow() {
  again = saving.running;
  saving.now = true;
  void run();
}
