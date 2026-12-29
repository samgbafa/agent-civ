// All that a usage note can say. The server takes nothing else, so a mistake in the page cannot write down a word of the
// player's: every field is a number or one of these names. What is noted when: docs/CONTRACT.md, "Usage notes".

export const DEVICES = ["phone", "tablet", "computer"], APPS = ["home", "browser"];
/** Every place of the page, with what a report calls it. */
export const SCREENS = {
  map: "The map", "map-town": "A town on the map", "map-unit": "A unit on the map", "map-agent": "A worker on the map", "map-trader": "A trader", "map-find": "A find",
  "map-visits": "Visits on the map", "map-city": "A city state", "map-tile": "A tile", "map-trades": "Trade", "map-messages": "Messages on the map", "map-recordings": "Recordings on the map",
  list: "The list of governors", talk: "A conversation", about: "About a town, scout or advisor", worker: "A worker's conversation", former: "A former governor", visit: "An advisor's visit", directions: "What the chancellor directed",
  advisors: "Bringing in an advisor", decisions: "Waiting for you", decision: "One card on its page", reports: "Reports", report: "One report on its page", held: "Held back",
  research: "Research", finding: "One research report", history: "History", past: "One card in History", messages: "Messages", recordings: "Recordings", prepared: "Prepared towns", compute: "Account usage",
  found: "Founding a town", abandon: "Abandoning a town", model: "Choosing a model", devices: "Devices", later: "When to bring a card back", why: "Why a card was marked", picture: "A picture, large", terminal: "Terminals",
};
/** What can be tapped. The page has more than these: the rest is "other". */
export const CONTROLS = [
  "switch", "entry", "governor", "advisor", "pinned", "pin", "menu", "waits", "new", "hit", "back", "turn", "chip", "dock", "end-turn", "toast", "label", "map", "chart", "town", "devices", "history", "tab", "who", "go", "terminals",
  "option", "own", "aside", "aside-group", "details", "more", "full", "before", "background", "questions", "send", "speak", "undo", "later", "now", "later-card", "vote", "done", "undone", "change", "keep",
  "doorway", "approval", "paste", "code", "onward", "microphone", "clip", "copy", "picture", "link", "jump", "field", "unfold", "version", "reload", "dialog", "found", "talk", "charter",
  "close", "closer", "wider", "fit", "after", "move", "explore", "cancel", "rename", "rename-town", "replace", "fold", "node", "part", "find-out", "model", "other",
];
/** How somebody got to a screen: by one of those, or with the page, the browser's Back, a key, or without doing anything. */
export const WAYS = [...CONTROLS, "start", "browser", "key", "self"];
export const KINDS = ["question", "plan", "permission", "request", "report", "access"];
export const BOXES = ["order", "say", "ask", "answer", "comment", "job", "advisor", "found", "rename", "research"];
/** The first part of an address below /api/ and /auth/. No other request is noted. */
export const ASKS = ["state", "news", "activity", "notes", "advisor", "chancellor", "directions", "compute", "decision", "report", "order", "send", "read", "research", "ack", "message", "unit", "found", "turn", "town", "governor", "approvals", "drafts",
  "upload", "voice", "transcribe", "terminals", "cities", "model", "challenge", "verify", "status", "rewind"];

const within = (most) => (x) => Number.isSafeInteger(x) && x >= 0 && x <= most;
const among = (list) => (x) => typeof x === "string" && list.includes(x);
const ms = within(86_400_000), n = within(100_000), screen = among(Object.keys(SCREENS)), kind = among(KINDS), box = among(BOXES), at = among(ASKS);
const card = (x) => typeof x === "string" && /^[0-9a-f]{20}$/.test(x); // a digest. Requests for access have another kind of ID, which could be a word

export const NOTES = {
  open: { device: among(DEVICES), app: among(APPS), how: among(["new", "back"]), screen, ms }, // until the page showed something, or something new
  first: { screen, on: among(CONTROLS), ms }, // the first tap on something, since the opening
  screen: { screen, way: among(WAYS) },
  stay: { screen, ms },
  card: { kind, card, ms }, // was in view for so long
  details: { kind, card },
  chose: { kind, card, how: among(["choice", "words", "both", "questions", "aside", "allow", "no", "done"]), details: within(1), ms }, // since it was first in view
  undo: { kind, card },
  later: { kind, card },
  tap: { screen, on: among(CONTROLS), how: among(["nothing", "off", "lost", "moved"]) }, // that did nothing
  again: { screen, on: among(CONTROLS), n }, // the same button, quickly
  error: { at, code: within(599) }, // 0: no answer
  warning: { screen }, // a red message
  fault: { screen }, // a mistake in the page
  wrote: { box, screen, how: among(["sent", "left"]), ms },
  asked: { n }, // how many answers of the server were timed
  slow: { at, ms },
  line: { how: among(["down", "back", "away", "full", "chart"]), ms },
  speech: { box, how: among(["begun", "off", "blocked", "whole", "short", "lost", "written", "nothing", "late"]), ms },
  upload: { how: among(["begun", "done", "failed", "removed"]), kb: within(10_000_000), ms },
  held: { how: among(["pass", "drop"]) },
};

/** Whether a note is on the list, with nothing beside it. */
export const fits = (name, fields) => typeof name === "string" && Object.hasOwn(NOTES, name) && Boolean(fields) && typeof fields === "object" && !Array.isArray(fields)
  && Object.entries(fields).every(([key, value]) => Object.hasOwn(NOTES[name], key) && NOTES[name][key](value));
