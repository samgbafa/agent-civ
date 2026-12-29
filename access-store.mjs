// The access ledger and machine key belong beside the world, not in a backup of it.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, ftruncateSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const secret = () => randomBytes(32).toString("base64url");
export const isSecret = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s);
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export const addressOf = (s) => typeof s === "string" && /^0x[0-9a-f]{40}$/i.test(s) ? s.toLowerCase() : null;
export const accessDir = (world) => join(dirname(world), basename(world) + ".access");
const keyPath = (world) => join(accessDir(world), "machine-key");
const ledgerPath = (world) => join(accessDir(world), "ledger.sqlite");
const recoveryPath = (world) => join(accessDir(world), "recovery");
const clockSlack = 3 * 60_000;

function privatePath(path, directory, info = lstatSync(path)) {
  if (!(directory ? info.isDirectory() : info.isFile()) || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw Error(`${path} must be ${directory ? "a private directory" : "a private file"} owned by this user`);
  }
  return info;
}

function privateDir(world) {
  const dir = accessDir(world);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  privatePath(dir, true);
}

function missing(fn, otherwise) {
  try { return fn(); } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return otherwise;
  }
}

// A preallocated switch: truncating it to zero needs no new data blocks and does not touch SQLite.
export function prepareRecovery(world) {
  privateDir(world);
  const file = recoveryPath(world);
  if (missing(() => privatePath(file, false), null)) return;
  // Never publish an empty marker during initialization, even if the write is cut short.
  const temp = file + "." + secret();
  try {
    writeFileSync(temp, "1", { flag: "wx", mode: 0o600, flush: true });
    try { linkSync(temp, file); } catch (error) { if (error.code !== "EEXIST") throw error; }
  } finally { missing(() => unlinkSync(temp)); }
  privatePath(file, false);
}

export function recoveryLifted(world) {
  return missing(() => {
    privatePath(accessDir(world), true);
    return privatePath(recoveryPath(world), false).size === 0;
  }, false);
}

export function switchRecovery(world, lifted) {
  prepareRecovery(world);
  const file = recoveryPath(world);
  const fd = openSync(file, constants.O_WRONLY | constants.O_NOFOLLOW);
  try {
    privatePath(file, false, fstatSync(fd));
    if (lifted) ftruncateSync(fd, 0);
    else writeSync(fd, "1", 0);
    fsyncSync(fd);
  } finally { closeSync(fd); }
}

export function readOwner(world) {
  return missing(() => {
    privatePath(accessDir(world), true);
    const file = ledgerPath(world);
    privatePath(file, false);
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(file, { readOnly: true });
    try { return db.prepare("SELECT owner FROM gate WHERE id = 1").get().owner; }
    finally { db.close(); }
  }, null);
}

/** Old versions have no key file. Never pass the key as a CLI argument or out to the tailnet. */
export function machineHeaders(world) {
  try {
    privatePath(accessDir(world), true);
    privatePath(keyPath(world), false);
    const key = readFileSync(keyPath(world), "utf8").trim();
    if (!isSecret(key)) throw Error("The Agent Civ machine key is invalid");
    return { Authorization: `Bearer ${key}` };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}

export function openAccess(world) {
  privateDir(world);
  const file = ledgerPath(world);
  closeSync(openSync(file, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_RDONLY, 0o600));
  privatePath(file, false);
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const db = new DatabaseSync(file);
  try { db.exec(`PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS gate (id INTEGER PRIMARY KEY CHECK(id = 1), owner TEXT, generation INTEGER NOT NULL);
    INSERT OR IGNORE INTO gate VALUES (1, NULL, 0);
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, origin TEXT NOT NULL, device TEXT NOT NULL, seen INTEGER NOT NULL
    );`); } catch (error) {
    db.close();
    throw error;
  }
  const current = db.prepare("SELECT owner, generation FROM gate WHERE id = 1");
  const enroll = db.prepare("UPDATE gate SET owner = ? WHERE id = 1 AND owner IS NULL AND generation = ?");
  const replace = db.prepare("UPDATE gate SET owner = ?, generation = generation + 1 WHERE id = 1");
  const insert = db.prepare(`INSERT INTO sessions
    SELECT ?, ?, ?, ?, ? FROM gate WHERE id = 1 AND owner = ? AND generation = ?`);
  const touch = db.prepare(`UPDATE sessions SET seen = max(seen, ?) WHERE hash = ? AND origin = ? AND seen BETWEEN ? AND ? RETURNING id`);
  const active = db.prepare(`SELECT 1 FROM sessions WHERE id = ? AND origin = ? AND seen BETWEEN ? AND ?
    AND EXISTS (SELECT 1 FROM gate WHERE owner IS NOT NULL)`);
  const prune = db.prepare("DELETE FROM sessions WHERE seen < ? OR seen > ?");
  const list = db.prepare("SELECT id, origin, device, seen FROM sessions ORDER BY seen DESC");
  const drop = db.prepare("DELETE FROM sessions WHERE id = ?");
  const clear = db.prepare("DELETE FROM sessions");
  function transaction(fn) {
    // Don't lose a new owner or a revocation on power loss. Ordinary last-use updates need no extra fsync.
    db.exec("PRAGMA synchronous = FULL");
    try {
      db.exec("BEGIN IMMEDIATE");
      try {
        const answer = fn();
        db.exec("COMMIT");
        return answer;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    } finally {
      db.exec("PRAGMA synchronous = NORMAL");
    }
  }
  return {
    current: () => current.get(),
    // The local recovery command and the running server take the same write lock.
    reset: (owner) => transaction(() => {
      replace.run(owner === undefined ? current.get().owner : owner);
      clear.run();
      return current.get().owner;
    }),
    issue({ hash, id, origin, device, now, owner, generation }, protect) {
      return transaction(() => {
        if (protect && !enroll.run(owner, generation).changes) return false;
        return Boolean(insert.run(hash, id, origin, device, now, owner, generation).changes);
      });
    },
    touch: (hash, origin, now, earliest) => touch.get(now, hash, origin, earliest, now + clockSlack)?.id ?? null,
    active: (id, origin, now, earliest) => !!active.get(id, origin, earliest, now + clockSlack),
    prune: (earliest, now) => prune.run(earliest, now + clockSlack),
    list: () => list.all(),
    drop: (id) => transaction(() => drop.run(id)),
    close: () => db.close(),
  };
}

export function ensureMachineKey(world) {
  try {
    writeFileSync(keyPath(world), secret() + "\n", { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  return digest(machineHeaders(world).Authorization.slice("Bearer ".length));
}
