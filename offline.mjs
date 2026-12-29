// Whether devices may keep a copy of the map for times without a connection. It is on, until offline-copy.mjs says otherwise. What
// that means for them: docs/CONTRACT.md, "Without a connection".
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Beside the world and in no backup of it. While this file is there, it is off. */
export const offlineOff = (world) => join(dirname(world), basename(world) + ".offline-off");
/** Looked at for each page, so that it counts at once. */
export const openOffline = (world) => ({ on: () => !existsSync(offlineOff(world)) });
