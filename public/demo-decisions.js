// What the governors of the demo ask, one example of each kind, and how they wrote it into their reports.
const MINUTE = 60_000, HOUR = 60 * MINUTE;
export const CHIEF = "chancellor-agent-1"; // the chancellor of the demo

const QUESTIONS = {
  "sentence": {
    "question": "Can we put the return slot on the street sign?",
    "context": "The door is hard to spot from the pavement after closing.",
    "options": [
      "Label the slot",
      "Keep the sign as it is"
    ],
    "suggested": 0
  },
  "quotes": {
    "question": "May we quote the reading club?",
    "context": "Two members offered a line for the poster. We can leave their names out.",
    "options": [
      "Yes, without names",
      "No"
    ],
    "suggested": 0
  },
  "signedIn": {
    "question": "When should we replace the temporary shelf labels?",
    "context": "The carts have paper tags for now. I suggest a week so we can count how many peel off before we order permanent ones.\n\n  **Details**\n\n  | Review after | One day | One week | One month |\n  |---|---|---|---|\n  | Volunteers needed | 3 | 2 | 2 |\n  | Carts included | 1 | 4 | 12 |",
    "options": [
      "One day",
      "One week",
      "One month",
      "Until the next delivery",
      "Let each desk choose when to swap its own labels"
    ],
    "suggested": 1
  },
  "launch": {
    "question": "Should the catalogue notice wait for the large-print signs?",
    "context": "The small signs are up. The tall shelves can wait until Friday.",
    "options": [
      "Put the notice up Thursday",
      "Wait for the large-print signs"
    ],
    "suggested": 0
  },
  "recordings": {
    "question": "May I clear the trial recordings after the transcription is saved?",
    "context": "The interviews are already on a separate drive.",
    "options": [
      "Yes, the trials only",
      "Keep the trials for a week"
    ],
    "suggested": 0
  },
  "name": {
    "question": "What should we call the cart for damaged books?",
    "context": "Volunteers need a short label they can spot from the door.",
    "options": [
      "For repair – plain and short",
      "Needs attention – includes other problems"
    ],
    "suggested": 0
  }
};
/** A question the way governors write it. */
export const asks = (...names) => "**Your decisions**\n" + names.map((name) => {
  const { question, context, options, suggested } = QUESTIONS[name];
  return `- **${question}** ${context}`.trim() + options.map((o, n) => `\n  - ${o}${n === suggested ? " (suggested)" : ""}`).join("");
}).join("\n");

/** What the server does with a message that has cards in it, see elsewhere.mjs. For these texts alone. */
export function demoParted(message) {
  const [text, asked] = message.split("**Your decisions**\n");
  if (!asked) return { text: message };
  if (asked.includes(PLAN_NAME)) return { text: "", cards: [{ kind: "plan", title: PLAN_NAME, id: "ask-plan" }] };
  const ids = Object.entries(QUESTIONS).filter(([, q]) => asked.includes(`**${q.question}**`));
  return { text: text.trim(), cards: ids.map(([id, { question: title }]) => ({ kind: "question", title, id: "ask-" + id })) };
}
export const PLAN_NAME = "Plan for approval: label the returns carts";
export const PLAN = `## Label the returns carts

Volunteers lose time putting books back on the cart. Try lettered tags on the shelves and carts before ordering permanent ones.

1. Make a set of tags for the ground-floor shelves.
2. Ask the evening volunteers to use them on the next three carts.
3. Count misplaced books at closing, and record which tags need larger letters.

**What we will leave alone:** the tall shelves until Lantern prints the large signs.

**Your decisions**
- **${PLAN_NAME}** I suggest trying the first cart on Friday.`;

const page = (inside) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="460" viewBox="0 0 720 460" font-family="sans-serif"><rect width="720" height="460" fill="#f3efe6"/><rect width="720" height="52" fill="#214a63"/><text x="28" y="34" font-size="20" fill="#fff">Console</text>${inside}</svg>`);
const text = (x, y, size, words, fill = "#2b2a33") => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}">${words}</text>`;
/** What the demo shows in place of screenshots: path -> address. */
const SHOTS = {
  "/demo/upload-today.png": page(text(40, 120, 26, "film.mp4") + text(40, 160, 20, "Uploading…", "#6b6457") + `<rect x="40" y="190" width="640" height="150" rx="10" fill="#e4ddcd"/>`),
  "/demo/upload-after.png": page(text(40, 120, 26, "film.mp4") + text(40, 160, 20, "1.3 GB of 2 GB, about 4 minutes left", "#6b6457") + `<rect x="40" y="190" width="640" height="16" rx="8" fill="#d8cfba"/><rect x="40" y="190" width="416" height="16" rx="8" fill="#3b7d5b"/><rect x="40" y="236" width="640" height="104" rx="10" fill="#e4ddcd"/>`),
  "/demo/sign-in-today.png": page(text(230, 180, 30, "Sign in again") + text(230, 220, 20, "You were away for a day", "#6b6457") + `<rect x="230" y="250" width="260" height="52" rx="8" fill="#214a63"/>` + text(318, 283, 20, "Continue", "#fff")),
  "/demo/sign-in-week.png": page(text(40, 120, 30, "Good morning, Ada") + text(40, 160, 20, "Your spaces are as you left them", "#6b6457") + [0, 1, 2].map((n) => `<rect x="${40 + n * 220}" y="200" width="200" height="130" rx="10" fill="#e4ddcd"/>`).join("")),
};
const picturesOf = (context) => [...context.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map(([, alt, src]) => ({ src, alt, id: src.replace(/\W/g, ""), url: SHOTS[src], width: 720, height: 460 }));

/** @returns {object[]} as /api/state has them */
export function demoDecisions(now) {
  const agent = (n) => ({ agentId: "gov-" + n, townId: "town-" + n, unitId: null });
  const base = { context: "", after: null, options: [], words: true, state: "open", wroteAt: null, reportedAt: null, closedAt: null, reason: null, replacedBy: null, answer: null, late: [], card: "posted",
    note: null, pictures: [], talk: [], changedAt: null, edition: 0, versions: [], earlier: null };
  const open = (id, n, minutes, more) => {
    const { question, context, options, suggested } = QUESTIONS[id];
    return { ...base, id: "ask-" + id, kind: "question", ...agent(n), question, context, pictures: picturesOf(context), askedAt: now - minutes * MINUTE,
      options: options.map((label, i) => ({ id: String(i + 1), label, ...(i === suggested && { suggested: true }) })), ...more };
  };
  const old = (id, n, hours, question, labels, more) => ({ ...base, id: "ask-" + id, kind: "question", ...agent(n), question, askedAt: now - (hours + 3) * HOUR, closedAt: now - hours * HOUR,
    options: labels.map((label, i) => ({ id: String(i + 1), label, ...(!i && { suggested: true }) })), card: "withdrawn", ...more });
  const answered = (option, hours, more) => ({ option, text: null, via: "map", at: now - hours * HOUR, changed: false, messageId: null, delivery: "delivered", ...more });
  return [
    { ...base, id: "ask-push", kind: "permission", ...agent(2), question: "Allow Bash?", context: "git push origin device-login", words: false, card: null, askedAt: now - 2 * MINUTE,
      options: [{ id: "allow", label: "Allow" }, { id: "deny", label: "Deny" }] },
    { ...base, id: "ask-plan", kind: "plan", ...agent(0), question: PLAN_NAME, context: PLAN, pictures: picturesOf(PLAN), askedAt: now - 12 * MINUTE,
      after: "One thing I only saw now: step 3 waits for the new console page, which Lantern is still designing. I would leave it out for the moment.", options: [{ id: "approve", label: "Approve" }] },
    open("launch", null, 93, { agentId: CHIEF, townId: null, from: "Merrick, your chancellor" }),
    open("recordings", 3, 4300, { wroteAt: now - 26 * HOUR }),
    open("name", 0, 1500, {
      changedAt: now - 8 * MINUTE, edition: 1,
      versions: [{ edition: 0, at: now - 1500 * MINUTE, question: QUESTIONS.name.question, context: "People see it in the console, and “Batching” means nothing to most of them. I have no favourite. The console has room for 20 letters.", options: [], after: null, pictures: [] }],
      talk: [{ id: "talk-1", mine: true, text: "How much room is there for a name?", at: now - 20 * MINUTE, state: "delivered" },
        { id: "talk-2", mine: false, text: "14 letters on a phone. I had measured it on a desktop. Both names on the card fit now.", at: now - 8 * MINUTE }],
    }),
    open("signedIn", 2, 2), open("sentence", 1, 1), open("quotes", 1, 1),
    old("price", 1, 1, "Should the pricing page name what other companies charge?", ["No", "Yes, three of them"], {
      state: "answered", closedAt: now - HOUR, reason: "The agent does not need it any more", moot: true, answer: answered("2", 1, { messageId: "demo-message-price-1", delivery: "refused" }) }),
    old("wire", 0, 20, "May the wire format change for batched reads?", ["No, keep it", "Yes"], { state: "answered", answer: answered("1", 20) }),
    old("codes", 2, 28, "Six letters or eight for the code on the TV?", ["Six", "Eight"], {
      state: "answered", answer: answered("1", 28, { via: "feed" }), card: "answered", late: [{ at: now - 27 * HOUR, text: "Eight, please" }] }),
    old("banner", 0, 2, "Shall I show a banner while the node moves?", ["Yes", "No"], { state: "withdrawn", reason: "The agent does not need it any more", note: "the move took four seconds and is over" }),
    old("logo", 1, 50, "Should I try a second logo for the launch post?", ["Yes", "No"], { state: "withdrawn", reason: "You put it aside" }),
  ];
}
/** The message that brought the answer which came too late. */
export const demoRefused = (now) => ({
  id: "demo-message-price-1", path: "send", to: "gov-1", name: "", town: "town-1", at: now - HOUR, state: "refused", body: { agentId: "gov-1", prompt: "Yes, three of them" }, answers: null,
  reason: "The agent does not need it any more. Look at your decisions again",
});
export const demoFeed = (now) => ({
  state: "ok", since: now - 30 * HOUR, until: now + 20 * 24 * HOUR,
  stray: [{ id: "stray-1", at: now - 5 * HOUR, text: "Yes, but not before Monday", why: "It answers a card this app does not know any more" }],
});
