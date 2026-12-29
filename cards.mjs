// reads: nothing
// What agents are told about good cards, and the one note that the map writes itself when a card lacks what the player needs.
// It judges by structure: whether there are options, and how much text. What the words say is for the player, with one exception:
// a card that plainly hands the player a job has to say what its agent tried.
import { dirname, join } from "node:path";
import { isPicture } from "./public/hud/pyramid.js";
import { bare } from "./public/hud/said.js";

const SKILL = join(import.meta.dirname, "skills/cards/SKILL.md");
/** Any agent that can read files can read it there, also one whose program knows no skills. */
export const SKILL_DIR = dirname(SKILL);
export const SKILLED = `Before your first card, read the skill "cards", also at ${SKILL}: it shows what a good one has. `;
const OURS = "tools and accounts that are signed in on this machine, keys in TinyCloud Secrets, the browser here, our own servers, another town or agent";
/** What comes before a card that gives the player something to do. */
export const TRYING = `Never give the player a job, like doing, looking up, fetching, checking or paying for something, before you have tried it yourself, as far as you may, with what we have: ${OURS}. Often the card is not needed then, or only a decision is left. If they still have to, say in the short sentence why only they can, and put a line "**Tried:** <what you tried, and which of our means you checked>" in the details. Agreeing to access or a cost is no such job. `;
/** How far one yes goes. */
export const ONE_YES = "One job, one yes: if something on a job has to wait for the player, the first card covers the whole way until it is live. The option names the steps, such as repairs, checks and going online, with the cost. After a yes, go all that way without asking again, and report at the end. Come back only if cost, risk or result change, and begin the short sentence with what is new. A yes covers what its card said, no more. Never ask for permission you have already, by an order, a law or an earlier yes. ";
/** The line on a card that says why it has no options. decisions.mjs reads it. */
export const IN_WORDS = /^Answer:[ \t]+in words\.?$/i;

const LITTLE = 150; // bytes, because a letter says more in some scripts

/** The line on a decision that names the report with its background. */
export const BACKGROUND = /^Background:[ \t]+(\S.{0,199})$/i;

// The question or the suggested option of a card that hands over a job. Meant to miss rather than to hold up a good card: words that
// can also be a yes to access or a cost, or a matter of taste, are left out.
const ASKED_TO_DO = /^(?:will|can|could) you (?:please )?(?:ask|bring|call|change|check|copy|delete|download|fetch|find|forward|get|install|look|move|paste|pause|remove|restart|run|send|set|start|stop|switch|tell|test|try|turn|update|upload|write)\b/i;
const HAS_DONE = /^(?:yes\W+)?I(?:['’]ve| have) (?!(?:allowed|approved|changed my|connected|decided|given|got|granted|had|logged|looked|no|nothing|paid|read|seen|signed)\b)/i;
const TASTE = /\b(?:colou?r|design|draft|logo|mock-?up|name|photo|picture|plan|preview|screens?|sound|text|title|wording|words)\b/i;
const TRIED = /\b(?:tried|attempted)\b/i;
const NO_TRY = "a job for the player, and not a word on what you tried";
export const isJob = ({ question, options }) => !TASTE.test(question) && (ASKED_TO_DO.test(question) || options.some((o) => o.suggested && HAS_DONE.test(o.label)));

/** What a card lacks, in words for its agent. All that it says counts, its details too. In doubt it lacks nothing. */
export function lacks({ question, options, context, after, free, background, questions }) {
  if (free) return [];
  const text = bare([question, context, ...options.map((o) => o.label), after].filter(Boolean).join("\n")).replace(/\s+/g, " ").trim();
  return [!questions && !options.length && "no options that the map can show", !background && !context.split("\n").some(isPicture) && Buffer.byteLength(text) < LITTLE && "hardly any background",
    isJob({ question, options }) && !TRIED.test(text) && NO_TRY].filter(Boolean);
}

/** How an agent says to the map that a card holds as it is. Nobody else has to read that. */
const STILL = /^\s*(?:[-*+]\s+)?[*_]*still needed[*_]*\s*:/i;
export const isStillNeeded = (text) => text.split("\n").every((line) => !line.trim() || STILL.test(line)) && STILL.test(text);

const NOTE = "[Map] This note is from the map, not from the player.";
/** Whether a message is that note. Then nobody has said anything to the agent, and what it answers is for the map. */
export const isCardNote = (text) => text.startsWith(NOTE);
export const MANY = 4; // open cards of one agent. With more, it is asked to combine some
/**
 * lacking: cards to complete. repeated: { d, before, said } for those on a topic where the player has answered before.
 * old: those that have waited for hours. open: all questions of the agent that wait.
 */
export const cardNote = ({ lacking = [], repeated = [], old = [], open = [] }) => [NOTE, lacking.length && lackingNote(lacking), repeated.length && repeatedNote(repeated),
  old.length && oldNote(old), old.length && open.length > MANY && manyNote(open),
  "This is no answer and approves nothing. Reply with cards and the lines named here alone. The map asks once."].filter(Boolean).join("\n\n");

const repeatedNote = (cards) => `The player sees these cards of yours, and has answered on the same topic in the last days. They may ask for something you have:
${cards.map(({ d, before, said }) => `- "${d.question}": to "${before}" the player already said "${said}". Is this new?`).join("\n")}

If that answer plainly covers it, close the card with a line "Withdrawn: <question> <why>" and go on with that work. If cost, risk or result have changed, write the card again, and begin its short sentence with what is new. If it is new and already says so, or in doubt, leave the card and answer with a line "Still needed: <question>".`;
const oldNote = (cards) => `These cards of yours have waited for six hours or more. Look at each before the player does: is it still true, and does it still need them?
${cards.map((d) => `- "${d.question}": asked at ${new Date(d.askedAt).toISOString().slice(0, 16)}Z`).join("\n")}

If it holds as it is, answer with a line "Still needed: <question>". If something has changed, write the card again, whole. If it is settled, or by now you may decide or do it yourself, close it with a line "Withdrawn: <question> <why>". Look up what you can quickly, and start no other work.`;
const manyNote = (open) => `You have ${open.length} cards open, and ${MANY} are as many as the player should find from one agent. Put what belongs together on one card and withdraw the others, and withdraw what you can decide yourself or ask later. Open now:
${open.map((question) => `- ${question}`).join("\n")}`;
const lackingNote = (cards) => `The player sees these cards of yours already, but they lack something:
${cards.map((d) => `- "${d.question}": ${lacks(d).join(", ")}`).join("\n")}
${cards.some((d) => lacks(d).includes(NO_TRY)) ? `
Where it is a job for the player, try it yourself first, as far as you may, with what we have: ${OURS}. If that does it, close the card with a line "Withdrawn: <question> <what you did>". If only a decision is left, make it that. Otherwise put "**Tried:** <what you tried, and which of these you checked>" in its details. If you did all this before, just write it down.
` : ""}
Write each again now, whole, as the skill "cards" says (${SKILL}):

**Your decisions**
- **<the same question, 4 to 10 words>** <One short sentence on why it matters to the player>
  Without an answer: <what happens or stays the same>
  - <an option, and what follows from it, such as a cost, a loss or that it can't be undone> (suggested)
  - <another option, and what follows from it>

  **Details**

  <What you found and how sure you are, what speaks against your suggestion, numbers, links>

The list of options holds 2 to 6 options of at most 200 characters, and nothing else. A clearer question is welcome, with the line "  Was: <the old one, word for word>" right below it. If only the player's own words will do, put "  Answer: in words" there instead of options. Use what you know, make nothing up, start no other work, and leave out what the player has answered meanwhile.`;
