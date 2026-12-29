// The cards that the player marked up or down, newest first, as examples for the skill "cards": node card-votes.mjs [--days 30] [--text]
// --text: also what stood on the card. It reads the world of CIV_HOME or the usual one and changes nothing. Titles and words of the
// player's are in here, so its output stays on this machine.
// reads: nothing
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { kindOfVote } from "./card-figures.mjs";
import { reasonsFor } from "./public/hud/vote-reasons.js";

const args = process.argv.slice(2), text = args.includes("--text"), at = args.indexOf("--days"), days = at < 0 ? Infinity : Number(args[at + 1]);
if (!(days > 0) || args.length !== text + (at < 0 ? 0 : 2)) {
  console.error("Usage: node card-votes.mjs [--days 30] [--text]");
  process.exit(1);
}
const file = join(resolve(process.env.CIV_HOME || join(homedir(), ".local/share/agent-civ/world")), "world.json");
const { votes = [], towns = [] } = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const names = new Map(towns.map((t) => [t.id, t.name])), list = votes.filter((v) => v.at >= Date.now() - days * 86_400_000).sort((a, b) => b.at - a.at);
for (const [title, mark] of [["Down", -1], ["Up", 1]]) {
  const some = list.filter((v) => v.mark === mark);
  console.log(`${title}: ${some.length}\n`);
  for (const v of some) {
    const about = [names.get(v.townId) ?? v.from, kindOfVote(v), v.letters + " letters", v.details && "with Details"].filter(Boolean).join(", ");
    console.log(`  ${v.title}\n    ${new Date(v.at).toISOString().slice(0, 16)}Z, ${about}${v.why ? `. ${reasonsFor(mark)[v.why]}` : ""}${v.words ? `. "${v.words}"` : ""}`);
    if (text) console.log([v.text ?? "(its text is not kept any more)", ...v.options.map((o) => `- ${o.label}${o.suggested ? " (suggested)" : ""}`)].join("\n").replace(/^/gm, "    "));
    console.log("");
  }
}
