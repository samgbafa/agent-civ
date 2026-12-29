// Switches the offline copy off or on for every device, as the user running Agent Civ. It counts at once, without a restart.
//   node offline-copy.mjs [show | off | on]
// off: each device deletes its copy and its worker the next time it opens the map with a connection.
import { rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { offlineOff, openOffline } from "./offline.mjs";

const [command = "show", ...rest] = process.argv.slice(2);
if (rest.length || !["show", "off", "on"].includes(command)) {
  console.error("Usage: node offline-copy.mjs [show | off | on]");
  process.exit(1);
}
const world = resolve(process.env.CIV_HOME || join(homedir(), ".local/share/agent-civ/world"));
if (command === "off") writeFileSync(offlineOff(world), "", { mode: 0o600 });
if (command === "on") rmSync(offlineOff(world), { force: true });
console.log(openOffline(world).on() ? "Devices keep a copy for times without a connection." : "Off. Each device deletes its copy the next time it opens the map with a connection.");
