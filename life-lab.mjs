// reads: public/
// A place to play through the life of a card, for life.test.mjs. Real: what the page keeps and says of cards, answers, comments and
// messages (public/hud), and the server's cards, messages and answers. Made up: the browser, the line between the two, the clock,
// and a Paseo with one governor. Whatever can go wrong between them is an event here.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";

class Shelf {
  getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; }
  setItem(key, text) { this[key] = text; }
  removeItem(key) { delete this[key]; }
}
const element = () => ({ append() {}, setAttribute() {}, replaceChildren() {}, classList: { toggle() {} }, style: { setProperty() {} }, children: [], querySelector: () => null });
globalThis.localStorage = new Shelf();
globalThis.sessionStorage = new Shelf();
globalThis.location = { search: "" };
globalThis.addEventListener = () => {};
globalThis.document = { createElement: element, getElementById: element, querySelector: () => null, addEventListener() {}, body: element() };

const START = 1_800_000_000_000, SECOND = 1000, HOUR = 3600 * SECOND, DAY = 24 * HOUR;
const lab = globalThis.lab = { clock: START, game: null, outbox: null, post: null, away: false }; // away: there is no connection, and the page says so
Date.now = () => lab.clock;

const STAND_INS = {
  "game.js": `const none = () => undefined;
    export const demo = null, game = lab.game = { state: null, line: "up", rev: 0, sel: null, away: true };
    export const render = none, onRender = none, unitOf = none, advisorOf = none, chancellorOf = none, deskOf = () => null, attentionFor = () => [];
    export const townOf = (id) => game.state.towns.find((t) => t.id === id);
    export const agentOf = (id) => { const town = game.state.towns.find((t) => t.governor.id === id); return town ? { agent: town.governor, place: town, town, governs: true } : null; };
    export const addressee = (m) => m.name;`,
  "link.js": `import { createOutbox } from "./outbox.js";
    import { returned } from "./drafts.js";
    import { keep } from "./keep.js";
    export const post = (path, body) => lab.post(path, body);
    export const tooLate = () => {};
    export const outbox = lab.outbox = createOutbox({ isAway: () => lab.away, keep, post, changed() {}, late: tooLate, returned, fill: () => null, now: Date.now });
    export const isAway = () => lab.away, isThin = () => false, lost = (e) => e, mustBeSignedIn = () => {}, read = async () => null;
    export const uploads = { pump() {}, stuck: () => [], placed: () => [], signature: () => 0, remove() {}, recheck() {} };`,
  "ui.js": `export const run = async (key, fn) => { try { return await fn(); } catch { /* the button says it */ } };
    export const cmd = () => null, fault = cmd, head = cmd, toast = cmd, isBusy = cmd;`,
  "voice.js": "export const isComing = () => false, withVoices = (body) => body;",
  "shelf.js": "export const shelf = { notes: async () => [], remove: async () => {} }, noShelf = shelf;",
  "demo-voice.js": "export const demoVoice = () => null;",
  "icons.js": "export const icon = () => null;",
  "attach.js": "export const fileList = () => null, needs = () => null, warning = () => null;",
  "reading.js": "export const wasShown = () => false;",
  "orders.js": "export const away = {}, dismiss = () => {}, select = () => {};",
};
const here = (path) => new URL(path, import.meta.url).href;
registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.startsWith("stand-in:")) return next(here("./public/hud/" + name.slice(2)), { ...context, parentURL: import.meta.url });
    if (!context.parentURL?.includes("/public/")) return next(name, context);
    if (name.startsWith("./") && name.slice(2) in STAND_INS) return { url: "stand-in:" + name.slice(2), shortCircuit: true, format: "module" };
    return next(name.startsWith("/") ? here("./public" + name) : name, context);
  },
  load: (url, context, next) => url.startsWith("stand-in:") ? { source: STAND_INS[url.slice(9)], shortCircuit: true, format: "module" } : next(url, context),
});

const { openDesk } = await import("./decisions.mjs");
const { openMessages } = await import("./messages.mjs");
const { openAnswers } = await import("./answers.mjs");
const { openNews } = await import("./news.mjs");
const { Refusal, refuse } = await import("./refusal.mjs");
const { become, requestLife } = await import("./public/hud/life.js");
const { catchUp } = await import("./public/hud/news.js");
const { openRecordings } = await import("./recordings.mjs");
const sound = await import("./public/hud/tapes.js");
const cards = await import("./public/hud/decisions.js"), mail = await import("./public/hud/messages.js");
const { game, outbox } = lab;

const QUESTION = "Which colour?";
const asked = (why) => `**Your decisions**\n- **${QUESTION}** ${why}\n  - Red (suggested)\n  - Blue`;
/** What the player said in a message, without what the map quotes around it. */
const wordsOf = (body) => body.comment?.text ?? (body.decisions ? body.decisions[0].text : body.prompt) ?? "";
const copy = (value) => JSON.parse(JSON.stringify(value));
const DIED = Symbol("the server died");
// The recordings of all lives, with a real server's part. What is heard in one is what it was told to hear.
const dir = mkdtempSync(join(existsSync("/dev/shm") ? "/dev/shm" : tmpdir(), "civ-life-")), heard = new Map(), SECOND_OF = Buffer.alloc(32_000, 1);
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const voice = openRecordings({ dir, transcribe: async (pcm, id) => heard.get(id), log() {} });
let runs = 0;

/** One player, one page, one server and one governor who has asked something. */
export class Life {
  agent = "governor-" + ++runs;
  talk = [];            // what Paseo has of the conversation
  written = new Map();  // what the player wrote -> whether they gave it up themselves
  sentAgain = new Set(); // what they sent once more although nobody could say whether it had arrived
  line = "up";          // or "down", or "deaf": the next request arrives, and its answer gets lost
  paseo = "well";       // or "down". Once: "refuses", "swallows" (it has arrived and says so to nobody), "drops"
  readable = true;      // whether a look at the conversation tells if a message has arrived
  dies = false;         // whether the server dies before it saves the cards
  other = [];           // what stands in a box on another device
  refused = [];         // what the server refused although the page had just offered it
  requests = [];        // for access. How one is made and approved is for approvals.test.mjs
  disk = {};
  world = JSON.stringify({ decisions: [], voided: [], read: 0 });

  async open() {
    for (const key of Object.keys(localStorage)) localStorage.removeItem(key);
    Object.assign(lab, { clock: START, post: (path, body) => this.request(path, body) });
    Object.assign(game, { line: "up", state: null });
    lab.away = false;
    this.boot();
    this.say(asked("The door is old."));
    await this.look();
    return this;
  }
  close() {
    this.messages.close();
    if (this.tape) voice.drop({ id: this.tape.id }); // the next life has its own
  }

  // ---- The server
  boot() {
    this.messages?.close();
    const s = JSON.parse(this.world), { agent } = this, by = { townId: "town" };
    this.s = s;
    this.desk = openDesk({ all: s.decisions, voided: s.voided, now: Date.now, cancel: (id) => this.messages.void(id) });
    const settle = () => {
      this.desk.read(agent, by, this.talk, { from: s.read, at: lab.clock });
      s.read = this.talk.length;
    };
    this.read = settle;
    const plan = (path, body, id) => {
      if (body.decisions && this.desk.isVoid(id)) return null;
      const moot = body.decisions && this.desk.moot(body.decisions);
      if (moot) refuse(moot + ". Look at your decisions again", 409);
      return { to: agent, agentId: agent, name: "Ada", town: "town", answers: null, body, text: body.prompt };
    };
    this.messages = openMessages({
      now: Date.now, retryMs: 1e9, log() {}, plan,
      store: { load: (name) => this.disk[name] && JSON.parse(this.disk[name]), write: (name, text) => { this.disk[name] = text; }, setAside: (name) => name },
      look: async () => { settle(); return true; },
      delivered: (m) => {
        this.replies.arrived(m);
        if (m.voices.length) voice.used({ ids: m.voices, words: wordsOf(m.body), to: "Ada" }); // as in game.mjs
        this.save();
      },
      started: async () => false, undo: async () => {}, sweep: async () => {},
      paseo: {
        list: async () => { if (this.paseo === "down") throw Object.assign(Error("away"), { away: true }); return [{ id: agent }]; },
        send: async (to, text) => {
          const how = this.paseo;
          if (how !== "down") this.paseo = "well";
          if (how === "down") throw Object.assign(Error("away"), { away: true });
          if (how === "refuses") throw Object.assign(Error("No"), { sure: true });
          if (how !== "drops") this.hear(text);
          if (how !== "well") throw Error("The line broke");
        },
        arrived: async (to, id) => {
          if (this.paseo === "down") throw Object.assign(Error("away"), { away: true });
          if (!this.readable) throw Error("It cannot be read");
          return this.talk.some((m) => m.mark === id);
        },
        unreachable: (error) => Boolean(error.away), isCommand: () => false,
      },
    });
    this.replies = openAnswers({ desk: this.desk, reports: { find: () => undefined }, research: { find: () => undefined }, messages: this.messages, decisions: s.decisions, now: Date.now, save: () => this.dies ? this.die() : this.save(), check: (body, id) => plan("send", body, id),
      written: (text) => text, permit: async () => {} });
    this.replies.reconcile();
    this.news = openNews({ state: async () => this.state() }); // after a restart, everything is new to the page
    this.save();
    this.messages.start();
  }
  die() {
    this.messages.close(); // whatever was under way ends here
    throw DIED;
  }
  save() {
    this.world = JSON.stringify(this.s);
  }
  state() {
    this.read();
    this.save();
    return copy({
      now: lab.clock, turn: 1, units: [], advisors: [], comments: true, timedLater: true, attention: this.replies.calls().map((m) => ({ id: "error:" + m.id, type: "error", title: "", detail: "", at: m.at, messageId: m.id })),
      towns: [{ id: "town", name: "Keystone", improvements: [], workers: [], governor: { id: this.agent, name: "Ada", status: "idle" } }],
      recordings: this.tape ? voice.list().filter((r) => r.id === this.tape.id) : [],
      messages: this.replies.view(), approvals: this.requests.map((r) => ({ ...r, life: requestLife(r) })),
      decisions: this.desk.view({ fate: this.messages.told, from: () => "Ada, Governor of Keystone", hears: () => true }),
    });
  }
  /** What a request does. When the server dies over it, another one starts from what is on disk, and nobody answers. */
  async act(path, body) {
    try {
      return await this.obey(path, body);
    } catch (error) {
      if (error !== DIED) throw error;
      this.dies = false;
      this.boot();
      throw Error("Nobody there any more");
    }
  }
  async obey(path, body) {
    if (path === "approvals/deny") return this.settle(this.requests.find((r) => r.id === body.id), "declined");
    if (path === "decision/answer") return { decisions: await this.replies.give(body.decisions, body) };
    if (path === "decision/comment") return this.replies.comment(body);
    if (path === "decision/dismiss") return this.desk.dismiss(body.id, body.shown), this.save();
    if (path === "decision/later") return this.desk.defer(body.id, body.shown, body.delay, () => this.dies ? this.die() : this.save());
    if (path === "decision/now") return this.desk.bringNow(body.id, () => this.dies ? this.die() : this.save());
    if (path === "message/drop") return this.replies.drop(body.id);
    if (path === "message/again") return this.messages.again(body.id);
    return this.messages.accept(path, body);
  }
  async request(path, body) {
    if (this.line === "down") throw Error("Nobody there");
    const deaf = this.line === "deaf";
    if (deaf) this.line = "up";
    try {
      const answer = copy({ ok: true, ...(await this.act(path, copy(body))) });
      if (deaf) throw Error("The answer got lost");
      if (!path.startsWith("decision/")) this.look(false); // see post in link.js
      return answer;
    } catch (error) {
      if (error instanceof Refusal) this.refused.push([path, error.status, error.message]);
      throw error;
    }
  }

  // ---- Speaking
  /** Says something for a card, and takes some of it out of the box again. all: or leaves it as it is. */
  async dictate(d, { all = false, comment = false } = {}) {
    const id = "voice" + String(++runs).padStart(15, "0"), text = this.words(comment ? "Spoken comment" : "Spoken answer");
    this.tape = { id, text };
    heard.set(id, text + (all ? "" : " And something else that he does not want to say after all, so he deletes it."));
    voice.start({ id, age: 0, box: (comment ? "comment:" : "answer:") + d.id, name: "Ada" });
    voice.take(id, 0, SECOND_OF);
    await voice.finish({ id, size: SECOND_OF.length, sum: crc32(SECOND_OF) });
    await voice.write({ id });
    const draft = comment ? cards.commentDraft(d) : cards.draftOf(d);
    Object.assign(draft, { text: [draft.text, text].filter(Boolean).join("\n"), voices: [...(draft.voices ?? []), id] });
  }

  // ---- Requests for access
  ask(agentId = this.agent) {
    this.requests.push({ id: "r" + this.requests.length, kind: "access", state: "waiting", agent: { id: agentId, name: "Ada", now: agentId }, townId: "town", why: "To read the notes", at: lab.clock });
  }
  settle(r, state) {
    if (!requestLife(r).can.includes("deny")) refuse("That request is settled already", 409);
    r.state = become("request", r.state, state);
  }

  // ---- The governor
  say(text) {
    const turn = (this.talk.at(-1)?.turn ?? 0) + (this.talk.at(-1)?.role === "assistant" ? 0 : 1);
    this.talk.push({ key: "g" + this.talk.length, role: "assistant", text, turn });
  }
  /** A message arrives. words: what the player wrote in it, without what the map quotes around that. */
  hear(text) {
    const { id, body } = JSON.parse(this.disk["messages.json"]).messages.find((m) => m.state === "sending" && m.body.prompt === text);
    this.talk.push({ key: "p" + this.talk.length, role: "user", text, turn: (this.talk.at(-1)?.turn ?? 0) + 1, mark: id, words: wordsOf(body) });
  }
  /** Another turn, so that what the governor says next belongs to no question before it. */
  pause() { this.talk.push({ key: "n" + this.talk.length, role: "user", text: "Go on", turn: (this.talk.at(-1)?.turn ?? 0) + 1, from: { town: "other" } }); }

  // ---- The page
  look(on = true) {
    if (this.line !== "up") return;
    game.state = catchUp(game.state, JSON.parse(this.news.answer(this.state(), game.state?.at))); // only what is new to this page, as in link.js
    outbox.meet(game.state);
    sound.tapes.hear(game.state.recordings);
    if (on) outbox.pump();
    for (const d of cards.decisions()) if (cards.needsCard(d)) { // each card does this when it is drawn
      cards.recall(d);
      cards.draftOf(d);
    }
  }
  get card() { return cards.decisions().findLast((d) => d.kind === "question"); }
  giveUp(text) { if (this.written.has(text)) this.written.set(text, "given up"); }
  words(kind) {
    const text = `${kind} number ${this.written.size + 1}.`;
    this.written.set(text, "kept");
    return text;
  }
  /** Waits until nobody has anything left to do. Without a clock that takes only a few rounds. */
  async rest() {
    for (let n = 0; n < 4; n++) {
      await new Promise(setImmediate);
      await this.messages.settled();
    }
  }
}
export { DAY, HOUR, QUESTION, SECOND, asked, cards, game, lab, mail, outbox, sound };
