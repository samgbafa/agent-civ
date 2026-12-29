// Local recovery as the user running Agent Civ. Never takes passkeys or machine keys on the command line.
import { requireProtectedInstall } from './installation.mjs';
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { addressOf, openAccess, prepareRecovery, readOwner, recoveryLifted, switchRecovery } from "./access-store.mjs";
import { getAddress } from "./vendor/ethereum-message.mjs";

function show(world) {
  const lifted = recoveryLifted(world);
  try {
    const owner = readOwner(world);
    console.log(owner ? `OpenKey owner: ${owner}` : requireProtectedInstall ? "No OpenKey owner. The map stays closed until you set one." : "No OpenKey owner. The old network checks alone let people in.");
  } catch (error) {
    console.log(`OpenKey owner unavailable: cannot read the access ledger (${error.message}).`);
    if (!lifted) console.log(requireProtectedInstall ? "The gate is still closed. Set an owner to reopen it." : "The gate is still closed. Run lift to return to the old network checks.");
  }
  if (lifted) console.log(requireProtectedInstall ? "Emergency lift is on. The map stays closed until you set an owner." : "Emergency lift is on. The old network checks alone let people in.");
}

const [command = "show", value, ...rest] = process.argv.slice(2);
try {
  const owner = addressOf(value);
  if (rest.length || (command === "set" ? !owner : value || !["show", "lift", "signout-all"].includes(command))) {
    throw Error("Usage: node access-owner.mjs [show | lift | set 0xADDRESS | signout-all]");
  }
  const world = resolve(process.env.CIV_HOME || join(homedir(), ".local/share/agent-civ/world"));
  if (command === "set") {
    try { getAddress(value); } catch { throw Error("That Ethereum address has an invalid checksum. Copy the address again from OpenKey."); }
    prepareRecovery(world);
  }
  if (command !== "show") {
    try {
      const access = openAccess(world);
      try { access.reset(command === "signout-all" ? undefined : owner); }
      finally { access.close(); }
    } catch (error) {
      if (command !== "lift") throw error;
      switchRecovery(world, true);
    }
    if (command === "set" && recoveryLifted(world)) switchRecovery(world, false);
    console.log("All browser sessions ended.");
  }
  show(world);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
