// reads: nothing
// Only files from the app's public tree go here, never a document or a response from the game.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DAY = 86_400_000;
const keyOf = (name) => createHash("sha256").update(name).digest("hex");
const key = /^[a-f0-9]{64}$/;
const missing = (e) => { if (e.code !== "ENOENT") throw e; return null; };

async function replace(dir, name, bytes) {
  const temp = join(dir, `${randomUUID()}.tmp`);
  try {
    await writeFile(temp, bytes, { mode: 0o600, flag: "wx" });
    await rename(temp, join(dir, name));
  } finally { await rm(temp, { force: true }); }
}

/** Retire the last build now, even if it had been serving pages for weeks. Identical files share one blob. */
export async function keepAssets(dir, files) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const now = new Date(), latest = join(dir, "latest"), before = await readFile(latest, "utf8").catch(missing);
  const current = new Map([...files].map(([name, { bytes }]) => [keyOf(name), bytes]));
  const touch = (name) => utimes(join(dir, name), now, now).then(() => true).catch(missing);
  await Promise.all([...current].map(async ([name, bytes]) => { if (!await touch(name)) await replace(dir, name, bytes); }));
  await Promise.all((before ?? "").split("\n").filter((name) => key.test(name) && !current.has(name)).map(touch));
  await replace(dir, "latest", [...current.keys()].join("\n"));
  await Promise.all((await readdir(dir, { withFileTypes: true })).map(async (item) => {
    if (!item.isFile() || current.has(item.name) || !(key.test(item.name) || item.name.endsWith(".tmp"))) return;
    const path = join(dir, item.name), info = await stat(path).catch(missing);
    if (info && now - info.mtimeMs > DAY) await rm(path, { force: true });
  }));
}

export const keptAsset = (dir, name) => readFile(join(dir, keyOf(name))).catch(missing);
