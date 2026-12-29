#!/usr/bin/env node
// reads: nothing
import { readFileSync } from "node:fs";
import { isRequest, REQUESTS } from "./approvals.mjs";
import { askHands, civHome } from "./civ-socket.mjs";
import { DIRECT, isDirecting } from "./directions.mjs";
import { TELL } from "./telegram-notices.mjs";
import { HAND_ACTIONS } from "./hands.mjs";
import { RESEARCH, RESEARCH_HELP, isResearch } from "./research.mjs";

const isProven = (action) => ["direct", "tell"].includes(action); // see proof.mjs
const examples = (actions, more = "") => Object.entries(actions).map(([action, { fields, example }]) =>
  `${action}  ${fields}\n  node civ.mjs ${action} '${JSON.stringify(example)}'${more}`).join("\n");

function help() {
  console.log(`Usage: node civ.mjs <action> '<json>' --by <your-agent-id> --order "<the player's words>"
       node civ.mjs state
       node civ.mjs state realm | "<town, governor or advisor>"

Use state for town, governor and advisor IDs, and models. With "realm" it tells in words how everybody stands, with a name all of that one. It wakes
nobody. Set CIV_HOME if the server uses another world.
Only act on the player's order. Use your own agent ID, not the town's ID.
? marks an optional field. Add --by and --order as above to each example.
For governor/replace, agentId is the town's current governor. name is required unless temporary is true. The map refuses when the governor cannot
write a report for its successor, or when something still runs in the town, and says what would be lost. Tell the player. Only when they
want it all the same, add "withoutReport": true or "despiteRunning": true, with their words in --order.
For advisor/create, from is an absolute folder with specialist.md or profile.md.
There is at most one chancellor, above all towns. For chancellor/create and chancellor/profile, from is such a folder too. chancellor/replace gives the
office to another agent, with a handover, on the same terms as governor/replace. What you leave out stays as it is. The player ends the office on its page.
city/add puts somebody outside on the map whom your town talks to in a Courier room. The map checks that the room is there and that somebody else is in
it, which can take a minute. home is the name of your COURIER_HOME in the home folder. The same room again changes the entry; state shows the entries.
The map only reads the room. Begin your messages there with "Town: <name of the town it is about>" and, when you want an answer, a second line
"Reply wanted: yes". It counts as replied to once they use courier reply. marks says the same of messages from before: {"ms_…": {"towns": ["…"], "waits": true}}.

${examples(HAND_ACTIONS)}

When you need access that only the player can give (their TinyCloud, one secret, a Courier connection, an npm sign-in), request it yourself, without an order:
${examples(REQUESTS)}
Every ask/access, ask/secret, ask/courier and ask/npm needs --why "<what for, in one or two short sentences>". The player reads it. Send no link: the
map makes the sign-in. Do not wait for the answer. The map writes to you, with the command to use. Ask for no more than the task needs.
ask/secret lets you read that one secret, with its own key. Unless the player has it already, say how to get it: "steps", 1 to 6 short sentences for
somebody who has never used that service, each one thing to do, with the words on the buttons, and "link", the https address of the very page. The
card shows both when the secret is missing. Never put a value in them: the player pastes it into the card. ask/exists tells you, without asking the
player, whether they have a secret of that name: yes, no or unknown. With scope it looks in that folder, otherwise outside of all folders.
If it is only in another folder, the player can let you read that one instead. Then the answer says so: it can be another value. An older one can still use the key that all of them shared: then the map tells the
player how to move it, and writes to you when you can read it. Never run "tinycloud secrets migrate" for them, and never send them a link
that asks for tinycloud.encryption/decrypt on the whole network, which OpenKey calls their master key.
Your agent ID comes from PASEO_AGENT_ID; give --by only when that is not set.

Only the chancellor gives directions, without an order. "to" takes names or IDs of towns, governors or advisors, or "governors", "advisors" or "all":
${examples(DIRECT)}
The map looks for this very command in the chancellor's conversation. So it has to be all of one shell call, in the form above or in this one, which
also takes long texts and apostrophes. Only "cd ${import.meta.dirname} && " may stand before it:
  node civ.mjs direct - <<'EOF'
  {"to": "Keystone", "text": "…"}
  EOF
In the same two forms, and only the chancellor: something urgent for the player on Telegram, at any hour, at most 3 an hour. It says whether it went out.
${examples(TELL)}
Anybody can look whether a direction is real, and what came back:
  node civ.mjs direction 17

Research stands in the player's research view, like the technologies in Civilization. Add a question that you or your workers looked into, without an order. It wakes nobody:
${examples(RESEARCH)}
${RESEARCH_HELP}`);
}

try {
  const [action = "help", json, ...flags] = process.argv.slice(2);
  if (action === "help" || action === "--help") help();
  else {
    const request = { action };
    if (action === "state") {
      if (flags.length) throw Error("Use 'node civ.mjs state', or with one name or \"realm\" behind it");
      if (json !== undefined) request.body = { about: json };
    } else if (action === "direction") {
      if (!/^\d+$/.test(json ?? "") || flags.length) throw Error("Give the number of the direction, as in 'node civ.mjs direction 17'");
      request.body = { number: Number(json) };
    } else {
      const text = json === "-" ? readFileSync(0, "utf8").replace(/\n$/, "") : json ?? (isRequest(action) ? "{}" : undefined);
      try { request.body = JSON.parse(text); } catch { throw Error("Give the action a JSON object; see 'node civ.mjs help'"); }
      for (let i = 0; i < flags.length; i += 2) {
        const [flag, value] = [flags[i], flags[i + 1]];
        if (isDirecting(action) || isProven(action) || flag !== "--by" && (isResearch(action) || flag !== (isRequest(action) ? "--why" : "--order"))) throw Error(`Unknown option ${flag}; see 'node civ.mjs help'`);
        const key = flag.slice(2);
        if (Object.hasOwn(request, key)) throw Error(`Give ${flag} once`);
        if (!value || ["--by", "--order", "--why"].includes(value)) throw Error(`Give a value for ${flag}`);
        request[key] = value;
      }
      if (isProven(action)) request.body = text; // the map compares it letter for letter
    }
    if ((isRequest(action) || isResearch(action) || isProven(action)) && process.env.PASEO_AGENT_ID) request.agent = process.env.PASEO_AGENT_ID;
    const reply = await askHands(civHome(), request);
    if (reply.error) throw Error(reply.error);
    if (reply.text) process.stdout.write(reply.text);
    else if (reply.state ?? reply.requests) console.log(JSON.stringify(reply.state ?? reply.requests, null, 2));
    else {
      console.log(reply.summary);
      if (reply.advisorId) console.log(`Advisor ID: ${reply.advisorId}`);
      if (reply.notice) console.log(reply.notice);
    }
  }
} catch (error) {
  console.error(error.code === "ENOENT" || error.code === "ECONNREFUSED"
    ? "No local command server for this world. Check that the map is running and CIV_HOME matches."
    : error.message);
  process.exitCode = 1;
}
