// reads: nothing
import { execFileSync } from "node:child_process";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createAccess } from "./access.mjs";
import { createHandler } from "./app.mjs";
import { openDrafts } from "./drafts.mjs";
import { listenHands } from "./civ-socket.mjs";
import { createGame } from "./game.mjs";
import { courierDefault, feedback, looksTown, projectCheckout, readingBootstrap, syncGoalsDefault } from "./installation.mjs";
import { readOpenKey } from "./openkey-assets.mjs";
import { feedSettings } from "./mirror.mjs";
import { openOffline } from "./offline.mjs";
import { openRecordings } from "./recordings.mjs";
import { claim } from "./store.mjs";
import { saveGoal } from "./tiny.mjs";
import { openUsage } from "./usage.mjs";
import { versionOf } from "./version.mjs";
import { createVoice } from "./voice.mjs";

export async function startServer({ requireOwner = false } = {}) {
  const data = join(homedir(), ".local/share/agent-civ");
  const own = join(data, "world"), home = resolve(process.env.CIV_HOME || own);
  const port = Number(process.env.PORT || 4816);

  const sdk = requireOwner ? await readOpenKey(join(import.meta.dirname, '.openkey')) : null;
  const access = createAccess(home, { requireOwner });
  if (requireOwner && !access.owner()) {
    access.close();
    throw Error('Set the owner with node access-owner.mjs set before starting Agent Civ.');
  }

  let tailnet;
  if (process.env.TAILNET_PORT) {
    const net = JSON.parse(execFileSync("tailscale", ["status", "--json"]));
    const owner = net.User[net.Self.UserID].LoginName;
    const address = net.Self.TailscaleIPs.find((ip) => ip.startsWith("100."));
    if (!address || !owner || net.BackendState !== "Running") throw Error("Missing Tailscale identity");
    const outside = Number(process.env.TAILNET_PORT);
    // The next port is for https through `tailscale serve`, once somebody has set that up (see README).
    tailnet = { address, owner, port: outside, secure: net.Self.DNSName.replace(/\.$/, "") + ":" + (outside + 1) };
  }

  const QUIT_MS = 10_000; // how long what is under way may take when the app is told to stop. the service manager may allow more time

  await claim(home);
  const recordings = join(dirname(home), "recordings"); // the world folder is copied every day
  const transcribe = createVoice({ work: recordings });
  const voice = openRecordings({ dir: recordings, transcribe, glance: createVoice({ work: recordings, brief: true }) });
  const game = createGame({
    home,
    projects: join(data, "projects"),
    checkout: join(data, "projects", projectCheckout),
    saveGoal: (process.env.CIV_TINYCLOUD_GOALS ?? (syncGoalsDefault ? "1" : "0")) === "1" ? saveGoal : undefined,
    spoken: voice.used,
    feed: feedSettings(home),
    continues: home === own, // a copy of the world reaches the same agents
    telegram: home === own ? {} : null, // no relay in test worlds, backups or update trials
    courier: home === own ? process.env.CIV_COURIER || (courierDefault && join(homedir(), courierDefault)) : null,
    held: home === own && feedback ? { file: join(homedir(), feedback.path), town: feedback.town } : null,
  });
  const handle = createHandler({
    game, port, tailnet, access, readingBootstrap, openKeyAssets: sdk, drafts: openDrafts({ dir: join(dirname(home), "drafts") }), usage: openUsage({ dir: join(dirname(home), "usage") }), offline: openOffline(home),
    transcribe, voice, version: versionOf(import.meta.dirname), assetDir: home + ".assets",
    looksTown: process.env.CIV_LOOKS_TOWN ?? looksTown,
  });
  // Told to stop: finish what is under way. A second time ends it at once. Only when nobody ends the commands it has started at
  // the same time, which the service file says. Otherwise it ends at once, and the next start finds out what came of them.
  if (process.env.CIV_FINISHES) process.once("SIGTERM", async () => {
    setTimeout(() => {
      console.error("Stopped before everything was finished");
      process.exit(0);
    }, QUIT_MS);
    handle.leave();
    await game.quit().catch((error) => console.error("quit", error.message));
    await handle.answered();
    process.exit(0);
  });
  await listenHands(home, game.hands).catch((error) => console.error("Local map commands unavailable:", error.message));
  http.createServer(handle).listen(port, "127.0.0.1");
  if (tailnet) http.createServer(handle).listen(tailnet.port, tailnet.address);
  console.log("Agent Civ on http://127.0.0.1:" + port + (tailnet ? " and http://" + tailnet.address + ":" + tailnet.port : ""));
}

/** Browser-only simulation: no game, access store, child processes, or private routes. */
export function startDemo() {
  const port = Number(process.env.PORT || 4816);
  const handle = createHandler({ game: {}, port, demoOnly: true });
  http.createServer(handle).listen(port, '127.0.0.1');
  console.log('Agent Civ demo on http://127.0.0.1:' + port + '/?demo');
}
