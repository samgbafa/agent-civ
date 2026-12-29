// reads: civ.mjs, vault-session.mjs
// What agents request from the player: access to his TinyCloud, one secret, a Courier connection, or an npm sign-in. An agent sends what it needs
// and never a link. The map makes the sign-in itself, checks what the link really asks for, and hands it to a signed-in page
// only. Nothing here can approve anything: that happens at OpenKey or npm, with the player's passkey.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { hasOwnKey, HIDDEN, HOW_TO, howTo, inWords, isCourierLink, isNpmLink, isScope, KINDS, keyPage, only, permissionsFor, readApprovalLink, sameRights, secretEntry, secretName, secretPage, sharedRights } from "./approval-links.mjs";
import { ANSWERED } from "./bridge.mjs";
import { talkOf } from "./decisions.mjs";
import { Refusal, refuse } from "./refusal.mjs";
import { openStore } from "./store.mjs";
import { become, requestLife } from "./public/hud/life.js";
import { shortJson } from "./vault-keys.mjs";
import { FILE as ADDING, openVault, programOf } from "./vault-permit.mjs";
import { getAddress } from "./vendor/ethereum-message.mjs";

import { sidecarTinyCloud } from "./installation.mjs";
import { TELEGRAM_SECRET } from "./telegram-wire.mjs";

const forTelegram = (r) => r.kind === "secret" && (r.asked ?? r.need).name === TELEGRAM_SECRET && !(r.asked ?? r.need).scope;
const TELEGRAM_USE = "Agent Civ checks which bot this is on the chancellor’s page. When you tap Connect, it keeps a copy of the token on this machine until you switch Telegram off.";

const FILE = "requests.json", BEFORE = "vault.json"; // BEFORE: the permission to add secrets of a version that could do so in one folder only
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const EACH = 3, ALL = 12, A_DAY = 8; // open requests of one agent, of everyone, and new ones of one agent in a day
const PEEKS = 20; // names of secrets that one agent can ask about in an hour, so that nobody guesses their way to a list
const KEPT = 30 * DAY;
const COLLECT = 11 * MINUTE; // OpenKey keeps an approval for ten minutes after it was given
const NPM_WAIT = 15 * MINUTE;
const NPM_LASTS = 2 * HOUR; // then the map signs out. npm ends such a session by itself too, 12 hours after the sign-in at the latest word
const NPM_ENDS = 12 * HOUR;
const COURIER_WAIT = 15 * MINUTE; // to approve. The code that OpenKey shows then is good for five minutes
const CODES = "https://api.openkey.so/api/delegation-codes/", CODE_MAX = 200_000; // OpenKey takes approvals of up to 128 KiB
const WRONG = 5, WRONG_FOR = 10 * MINUTE; // so many wrong codes in this time, then none is tried for a while
const LINK_WAIT = 45_000;
const RUNS = MINUTE, DIES = 5000; // how long a command may take that waits for nobody, and how long one may take to end
const READS = 29; // Minimum CLI minor version for per-secret keys
const RESTS = 7000; // the player can undo a No for 6 seconds. The agent hears of it only after that
const OPEN = ["waiting", "open", "missing"]; // the player has yet to do something. missing: approved, but there is no such secret yet
const WHAT = { access: "TinyCloud access", secret: "a secret", courier: "a Courier connection", npm: "an npm sign-in" };

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const clock = (at) => new Date(at).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const placed = (scope) => (scope ? ` in the folder “${scope}”` : " outside of any folder");
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const codeOf = (text) => /"code":\s*"([A-Z_]+)"/.exec(text)?.[1] ?? null;

/** The commands of an agent, as `node civ.mjs help` shows them. */
export const REQUESTS = {
  ...Object.fromEntries(Object.entries(KINDS).map(([kind, { fields, example }]) => ["ask/" + kind, { fields, example }])),
  "ask/exists": { fields: "name scope?", example: { name: "VOX_DEMO_KEY" } },
  "ask/list": { fields: "", example: {} },
  "ask/withdraw": { fields: "id", example: { id: "k3v9x2m7qa" } },
};
export const isRequest = (action) => typeof action === "string" && action.startsWith("ask/");

/**
 * @param {{home:string, now?:()=>number, log:Function, owner:()=>string|null, who:(id:string)=>object|null, stands:(townId:string)=>object|null,
 *   tell:(to:string, id:string, text:string)=>void, runs?:boolean, fetch?:Function, tickMs?:number, tool?:(step:object)=>Promise<object>}} options
 * owner: the map owner's address. who: { id, name, townId } of an agent that is there, or of the successor of a governor.
 * stands: { id } of the governor of a town that stands, with null when there is none right now. tell: writes to an agent, once per message ID. runs: false for a copy of the world.
 * tool: stands in for vault-session.mjs in tests.
 */
export function openApprovals({ home, now = Date.now, log, owner, who, stands, tell, runs = true, fetch = globalThis.fetch, tickMs = MINUTE / 2, tool }) {
  // Beside the world, because it holds the keys of these sign-ins: world backups and trials must not copy them.
  const dir = join(dirname(home), basename(home) + ".approvals"), tools = join(dir, "home");
  // A CLI of the map's own goes first, so that its version does not depend on the one that all agents share.
  const own = sidecarTinyCloud && join(dirname(home), sidecarTinyCloud);
  const cli = () => process.env.CIV_TINYCLOUD_CLI || (own && existsSync(own) ? own : "tinycloud");
  let store, all = [], timer = null, closed = false, unsaved = false, talkChanged = false;
  const jobs = new Map(); // request ID -> the sign-in that runs for it: { link: Promise<{ url, until }>, until, stop }
  const peeks = new Map(); // agent ID -> when it asked whether there is a secret
  const checks = new Set(), leaving = new Map(); // leaving: request ID -> its sign-in is being deleted
  const running = new Set(); // every command that runs here

  if (existsSync(dir)) chmodSync(dir, 0o700); // whoever made it
  if (existsSync(dir)) store = openStore(dir);
  if (store) try {
    all = store.load(FILE) ?? [];
    if (!Array.isArray(all)) throw Error("not a list");
  } catch (error) {
    all = [];
    log("requests", error.message);
    store.setAside(FILE);
  }
  rmSync(join(dir, BEFORE), { force: true }); // the tick deletes its key, see clearUp

  function save() {
    store ??= openStore(dir);
    all = all.filter((r) => OPEN.includes(r.state) || r.tell || r.signout || (r.expiresAt ?? 0) > now() || now() - r.settledAt < KEPT);
    store.write(FILE, JSON.stringify(all) + "\n", { sure: true, again: unsaved });
    unsaved = talkChanged = false;
  }
  /** For what has happened already: the disk may be full, and the next tick tries again. */
  function trySave() {
    try { save(); } catch (error) {
      if (!unsaved) log("requests", error.message);
      unsaved = true;
    }
  }

  let him; // read once for all that happens in the same moment
  const did = () => {
    if (him !== undefined) return him;
    const address = owner();
    queueMicrotask(() => { him = undefined; });
    return (him = address ? "did:pkh:eip155:1:" + getAddress(address) : null);
  };
  const profile = (r) => "civ-" + r.id;
  const npmDir = (r) => join(dir, "npm-" + r.id);
  const quoted = (path) => `'${path.replaceAll("'", `'\\''`)}'`;
  const isLive = (r) => r.state === "granted" && r.expiresAt > now();

  /** How an agent uses what it got. */
  function usage(r) {
    if (forTelegram(r)) return null;
    if (r.kind === "npm") return `npm --userconfig ${quoted(join(npmDir(r), ".npmrc"))} <command>`;
    if (r.kind === "courier") return `COURIER_HOME=${quoted(join(homedir(), r.need.home))} courier <command> --profile ${r.need.profile}`;
    const program = cli();
    const command = `TC_HOME=${quoted(tools)} ${program === "tinycloud" ? program : quoted(program)} --profile ${profile(r)}`;
    return r.kind === "access" ? command + " <command>"
      : `${command} secrets get ${r.need.name}${r.need.scope ? " --scope " + r.need.scope : ""} --raw`;
  }
  const what = (r) => r.kind === "secret" ? `the secret ${r.need.name}` : WHAT[r.kind];
  function granted(r) {
    if (forTelegram(r)) return TELEGRAM_USE;
    const lacks = r.lacks?.length ? ` The player left out: ${inWords(r.lacks).map(({ can, where }) => `${can} in ${where}`).join("; ")}.` : "";
    const care = r.kind === "secret" ? " It prints the value, so pipe it straight to where it is needed and never show, log or commit it."
      : r.kind === "courier" ? " It manages the player's rooms: invite, admit and remove people only on their order."
      : r.kind === "npm" ? " It acts as the player on npm. Publishing still asks for their second factor: request that only on their order." : "";
    const done = r.kind === "courier" ? "" : ` When you are done, give it back: node ${join(import.meta.dirname, "civ.mjs")} ask/withdraw '{"id":"${r.id}"}'`;
    // The player chose that on the card. The agent has to know, because nobody has compared the two.
    const other = r.asked ? ` There is none${placed(r.asked.scope)}, so the player lets you read the one${placed(r.need.scope)}: it can be another value than you expect.` : "";
    return `you have it until ${clock(r.expiresAt)}.${lacks}${other} Use: ${usage(r)}${care}${done}`;
  }

  const go = (r, state) => become("request", r.state, state);
  function settle(r, state, more = {}) {
    Object.assign(r, { state: go(r, state), settledAt: now(), problem: null, until: null }, more);
    const text = { granted: () => granted(r), declined: () => "the player said no. Do without it, and do not request it again unless they bring it up.",
      ended: r.by === "map" && (() => "was allowed, and the player has ended that now. Its key is deleted. Do without it, and do not request it again unless they bring it up."),
      withdrawn: r.by === "owner" && (() => "it was called off, because this map has another owner now. Request it again if you still need it.") }[state];
    if (text) r.tell = text();
    trySave();
    pass(r);
  }
  /** Whether it was requested of somebody who does not own the map any more. Whatever he approves counts for nothing. */
  const isForeign = (r) => !did() || r.owner !== did();
  function callOff(r) {
    settle(r, "withdrawn", { by: "owner" });
    return forget(r);
  }
  /** The player has to begin again, with one tap. */
  function back(r, problem) {
    Object.assign(r, { state: go(r, "waiting"), problem, until: null });
    trySave();
  }
  /** Where the agent has asked for its secret, whichever one the player lets it read. */
  const firstOf = (r) => r.asked ?? r.need;
  /** Makes a request one for the secret of that name in another folder, or for its own again. Whatever was let in before is over. */
  function turn(r, scope) {
    if (r.need.scope === scope) return;
    const first = firstOf(r);
    jobs.get(r.id)?.off();
    forget(r);
    delete r.expiresAt;
    if (scope === first.scope) delete r.asked;
    else r.asked = first;
    Object.assign(r, { need: { ...first, scope }, saved: null, existed: false });
    back(r, null);
  }
  /**
   * Where the secret of a request is, as far as anybody has seen it (sightings.mjs): { is, folders }. is: "here", "elsewhere" (there is one of
   * that name in these folders only, null for none), "absent", or when it is not known "looking", "away" or null, see `why` in vault-permit.mjs.
   */
  function found(r) {
    const { is, folders } = vault.seen.of(firstOf(r), r.id), named = folders.filter((it) => it === null || isScope(it));
    if (forTelegram(r)) return { is: is === "elsewhere" ? "absent" : is ?? vault.why(), folders: [] };
    return { is: is === null ? vault.why() : is === "elsewhere" && !named.length ? "absent" : is, folders: named };
  }
  /** The player said no on the page of OpenKey or npm. */
  const refusedThere = (r) => settle(r, "declined", { by: r.kind === "npm" ? "npm" : "OpenKey" });

  /** Wakes whoever asked with the answer, or its governor when it is gone. */
  function pass(r) {
    if (!r.tell || closed || now() < (r.quiet ?? 0)) return;
    if (forTelegram(r)) {
      delete r.tell;
      return trySave();
    }
    const to = who(r.agent.id) ?? stands(r.townId);
    if (to && !to.id) return; // the town has no governor right now
    if (to) {
      const whose = to.id === r.agent.id ? "Your" : `${r.agent.name}'s`;
      // The same message goes out once. What comes of it when the player takes it up again is another one.
      const id = "approvalnote" + r.id + (r.told ? "n" + r.told : "");
      try { tell(to.id, id, `${ANSWERED}${whose} request for ${what(r)} (${r.id}) ${["waiting", "missing", "ended"].includes(r.state) ? "" : "is answered: "}${r.tell}`); } catch (error) {
        if (!(error instanceof Refusal)) return; // the next tick tries again
        log("requests", error.message);
      }
    }
    delete r.tell;
    r.told = (r.told ?? 0) + 1;
    trySave();
  }
  /** Whether two requests are for the same: of one agent or town, by what was asked and by where it is now. */
  const plain = (r, { hours, ...need }) => JSON.stringify([r.kind, need]);
  const alike = (r, other) => [other.need, other.asked ?? other.need].some((n) => plain(other, n) === plain(r, r.need));
  const isThere = (r) => OPEN.includes(r.state) || (r.kind !== "courier" && isLive(r));
  /** The player wants to be asked again after a No. An agent cannot do this: it can only request something new. */
  function again(id) {
    if (!runs) refuse("This is a copy of the world. Nothing can be approved here", 409);
    const r = find(id);
    if (r.state !== "declined" || isForeign(r)) refuse("That request is settled already", 409);
    if (!who(r.agent.id) && !stands(r.townId)) refuse("Nobody is left who needs this", 409);
    if (all.some((o) => o !== r && !isForeign(o) && isThere(o) && alike(r, o) && (o.agent.id === r.agent.id || (r.townId && o.townId === r.townId))))
      refuse("This was asked again already", 409);
    const heard = !r.tell; // of the No
    if (heard) r.told ??= 1; // one from before this was counted
    delete r.tell;
    Object.assign(r, { settledAt: null, by: null, quiet: null });
    back(r, null);
    if (heard) r.tell = "is before the player again, because they took their No back. Do not wait for it: the map writes to you when it is answered.";
    trySave();
    pass(r);
    vault.look(wantedNames());
    return { ok: true };
  }

  /**
   * Ends what was allowed before its time. by: "map" for the player, "agent" when it is given back. The local key is deleted.
   * End the server-side grant separately if a copy of the local key exists.
   */
  async function end(r, by) {
    if (!runs) refuse("This is a copy of the world. Nothing can be ended here", 409);
    if (!isLive(r)) refuse("That is not allowed any more", 409);
    if (r.kind === "courier") refuse("The map cannot end a Courier connection. The player can, at https://account.tinycloud.xyz/delegations", 409);
    delete r.tell; // that it was allowed, if nobody has heard it yet
    settle(r, "ended", { by });
    await forget(r);
  }

  // ---- The sign-ins

  /** Runs a command. Nothing it prints goes to the log, as it can hold a link. seen: called with all it has written so far. */
  function run(command, args, { cwd = tools, seen, input, extra, limit = RUNS } = {}) {
    const env = { PATH: process.env.PATH, HOME: cwd, TC_HOME: tools, TC_AUTH_NO_POPUP: "1", LANG: "C.UTF-8", ...extra };
    const child = spawn(command, args, { cwd, env, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    child.stdin?.on("error", () => {}); // it ended early, which its exit says better
    child.stdin?.end(input);
    let out = "", err = "";
    const done = new Promise((resolve) => {
      child.on("error", (error) => resolve({ code: null, out, err, failed: error.code }));
      child.on("close", (code) => resolve({ code, out, err }));
      child.stdout.setEncoding("utf8").on("data", (text) => { if (out.length < 1e6) out += text; seen?.(out + "\n" + err); });
      child.stderr.setEncoding("utf8").on("data", (text) => { if (err.length < 1e6) err += text; seen?.(out + "\n" + err); });
    });
    let hard = null;
    const it = { done, stop() {
      if (!running.has(it)) return;
      child.kill();
      hard ??= setTimeout(() => child.kill("SIGKILL"), DIES);
    } };
    const late = limit && setTimeout(it.stop, limit);
    running.add(it);
    done.then(() => {
      clearTimeout(late);
      clearTimeout(hard);
      running.delete(it);
    });
    if (closed) it.stop();
    return it;
  }
  const tinycloud = (r, args, options) => run(cli(), ["--profile", profile(r), "--no-diagnostic-logs", ...args], options);

  /** Tells npm to end the session in a file, so that a copy of it is worth nothing either. Whether there is none any more. */
  async function signOut(r) {
    const file = join(npmDir(r), ".npmrc");
    if (!existsSync(file) || !readFileSync(file, "utf8").includes("_authToken")) return true;
    const { code, err } = await npm(r, ["logout"]).done;
    return code === 0 || /ENEEDAUTH|E401/.test(err);
  }
  /** Ends the sign-in and deletes its key. An approval that comes afterwards is worth nothing. stopping: its job is ending already. */
  function forget(r, stopping = jobs.get(r.id)?.stop()) {
    jobs.delete(r.id);
    const gone = Promise.all([leaving.get(r.id), stopping]).then(async () => {
      if (r.kind === "npm" && !(await signOut(r))) {
        // npm is out of reach. Without the file nobody could end the session any more, so it stays until that has worked.
        if (!r.signout) log("requests", "npm could not be signed out. Trying again");
        r.signout ??= now();
        if (now() < r.signout + NPM_ENDS) return trySave();
      }
      for (const path of [join(tools, ".tinycloud/profiles", profile(r)), join(tools, r.id + ".json"), npmDir(r)])
        rmSync(path, { recursive: true, force: true });
      if (r.signout) {
        delete r.signout;
        trySave();
      }
    }).catch((error) => log("requests", error.message)).finally(() => { if (leaving.get(r.id) === gone) leaving.delete(r.id); });
    leaving.set(r.id, gone);
    return gone;
  }

  /** Ends sign-ins whose request is over. The app can stop between the two, and then their keys would still let somebody in. */
  function clearUp() {
    const ids = (path, shape) => (existsSync(path) ? readdirSync(path) : []).flatMap((name) => shape.exec(name)?.[1] ?? []);
    const npm = ids(dir, /^npm-([a-z\d]{10})$/), left = new Set([...npm,
      ...ids(join(tools, ".tinycloud/profiles"), /^civ-(vault|[a-z\d]{10})$/), ...ids(tools, /^(vault|[a-z\d]{10})\.json$/)]);
    for (const id of left) {
      const r = all.find((r) => r.id === id) ?? { id, kind: npm.includes(id) ? "npm" : null };
      if (!["open", "missing"].includes(r.state) && !isLive(r) && !r.signout) forget(r);
    }
  }

  /** Starts the sign-in of a request. Its link resolves once the map has read what it asks for. */
  function begin(r) {
    if (r.kind === "secret") r.own = true; // from here on it is for the secret's own key only
    let current = null, stopped = false;
    const job = { until: Infinity, async stop() {
      stopped = true;
      current?.stop();
      await ended;
    } };
    const step = (next) => {
      current = next;
      if (stopped) next.stop();
      return next.done;
    };
    const { promise, resolve, reject } = Promise.withResolvers();
    promise.catch(() => {}); // nobody waits for it when the map resumes a sign-in
    job.link = promise;
    job.off = () => reject(new Refusal(409, "You have chosen another one meanwhile"));
    // One that goes on after a restart may have been approved, and has until the end of its link.
    const slow = r.state === "open" ? null : setTimeout(() => job.fail("slow"), LINK_WAIT);
    job.fail = (problem) => {
      if (jobs.get(r.id) !== job) return;
      jobs.delete(r.id);
      forget(r, job.stop()); // with the request that the CLI has kept, or the next tap would meet the same one again
      back(r, problem);
      reject(new Refusal(502, "The sign-in could not be started. Look at the card."));
    };
    /** The link has been checked. From now on the player can approve. */
    const ready = (url, until) => {
      if (jobs.get(r.id) !== job) return;
      if (isForeign(r)) return void callOff(r), reject(new Refusal(409, "This map has another owner now"));
      clearTimeout(slow);
      job.until = until;
      Object.assign(r, { state: go(r, "open"), until, problem: null });
      trySave();
      resolve({ url, until });
    };
    const ended = (async () => {
      await leaving.get(r.id);
      const { code, out, err, failed } = await (r.kind === "npm" ? npmLogin(r, step, ready, job) : openKeyLogin(r, step, ready, job));
      if (jobs.get(r.id) !== job) return;
      if (code === 0) {
        await got(r, out, step, job);
        if (jobs.get(r.id) === job) jobs.delete(r.id);
        return reject(new Refusal(409, "That is approved already")); // on the link before, so there was no new one
      }
      const why = failed ?? codeOf(err);
      if (why === "APPROVAL_REQUEST_DECLINED") {
        jobs.delete(r.id);
        refusedThere(r);
        return forget(r);
      }
      log("requests", `${r.kind} sign-in ended with ${why ?? "code " + code}`);
      // OpenKey or the network was away for a moment. The CLI has kept the request, so the next tick goes on with it.
      if (r.state === "open" && r.kind !== "npm" && (code === 6 || code === 8)) {
        jobs.delete(r.id);
        return reject(new Refusal(502, "OpenKey did not answer. Try again."));
      }
      job.fail(why === "OPENKEY_OWNER_MISMATCH" ? "account" : r.state === "open" ? "expired" : why === "ENOENT" ? "tool" : "failed");
    })().catch((error) => {
      if (!stopped) log("requests", error.message);
      job.fail("failed");
    }).finally(() => clearTimeout(slow));
    jobs.set(r.id, job);
    return job;
  }

  function isNew({ out, failed }) {
    const [, major, minor] = /^(\d+)\.(\d+)\./.exec(out.trim()) ?? [];
    return !failed && (major > 1 || (major === "1" && minor >= READS));
  }
  async function openKeyLogin(r, step, ready, job) {
    const me = r.owner;
    mkdirSync(tools, { recursive: true, mode: 0o700 });
    if (r.kind !== "access" && !isNew(await step(run(cli(), ["--version"])))) return { code: null, out: "", err: "", failed: "ENOENT" };
    if (!existsSync(join(tools, ".tinycloud/profiles", profile(r), "key.json"))) {
      const made = await step(run(cli(), ["--no-diagnostic-logs", "init", "--name", profile(r), "--key-only", "--json"]));
      if (made.code !== 0) return made;
    }
    const permissions = permissionsFor(r, me), manifest = join(tools, r.id + ".json");
    writeFileSync(manifest, JSON.stringify({ manifest_version: 1, app_id: "com.agent-civ." + profile(r), name: `Agent Civ: ${r.agent.name}`,
      space: r.need.space ?? "secrets", defaults: false, includePublicSpace: false, permissions }), { mode: 0o600 });
    let link = null;
    return step(tinycloud(r, ["auth", "login", "--method", "openkey", "--no-popup", "--manifest", manifest, "--owner", me,
      "--expiry", r.need.hours + "h", "--no-renew", "--json"], { limit: 0, seen(text) {
      const url = link ? null : /^\s*(https:\/\/openkey\.so\/\S+)\s*\n/m.exec(text)?.[1];
      if (!url) return;
      link = url;
      readApprovalLink(url, fetch).then((asks) => {
        const timed = Number.isInteger(asks.seconds) && asks.seconds > 0 && asks.seconds <= r.need.hours * 3600 && asks.until > now();
        if (asks.renews || !timed || !sameRights(permissions, asks.permissions, me)) job.fail("differs");
        else ready(url, asks.until);
      }, (error) => {
        log("requests", error.message);
        job.fail("unread");
      });
    } }));
  }

  function npm(r, args, options) {
    const cwd = npmDir(r);
    return run("npm", [...args, "--registry=https://registry.npmjs.org/", "--userconfig", join(cwd, ".npmrc"), "--cache", join(cwd, "cache"), "--no-update-notifier"], { cwd, ...options });
  }
  async function npmLogin(r, step, ready, job) {
    const cwd = npmDir(r);
    rmSync(cwd, { recursive: true, force: true });
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    let link = null;
    return step(npm(r, ["login", "--auth-type=web"], { limit: NPM_WAIT, seen(text) {
      const url = link ? null : /^\s*(https:\/\/\S+)\s*\n/m.exec(text)?.[1];
      if (!url) return;
      link = url;
      if (isNpmLink(url)) ready(url, now() + NPM_WAIT);
      else job.fail("unread");
    } }));
  }

  /** The sign-in came back approved. */
  async function got(r, out, step, job) {
    // forget would wait for this very sign-in
    const drop = (how) => {
      jobs.delete(r.id);
      return void how();
    };
    if (isForeign(r)) return drop(() => callOff(r));
    if (r.kind === "npm") {
      rmSync(join(npmDir(r), "cache"), { recursive: true, force: true });
      return settle(r, "granted", { expiresAt: now() + NPM_LASTS });
    }
    // Both are what the CLI has checked against the player's signature: what he left out, and until when it lasts.
    const { declined = [], ownerDid } = JSON.parse(out);
    if (ownerDid?.toLowerCase() !== r.owner.toLowerCase()) throw Error("the sign-in is not the owner's");
    const { session } = JSON.parse((await step(tinycloud(r, ["context", "--json"]))).out);
    if (jobs.get(r.id) !== job) return; // the player said no meanwhile, or chose another secret
    if (isForeign(r)) return drop(() => callOff(r));
    const until = Math.min(Date.parse(session.expiresAt), now() + r.need.hours * HOUR);
    if (!(until > now())) throw Error("the sign-in has no valid end");
    const asked = permissionsFor(r, r.owner), lacks = sharedRights(asked, declined, r.owner);
    const count = (list) => list.flatMap((p) => p.actions).length;
    // Of a secret, the entry and its key both have to be there. Of access, anything is worth having.
    if (r.kind === "secret" ? lacks.length : count(lacks) === count(asked)) {
      return drop(() => {
        refusedThere(r);
        forget(r);
      });
    }
    if (r.kind === "access") return settle(r, "granted", { expiresAt: until, ...(lacks.length && { lacks }) });
    Object.assign(r, { state: go(r, "missing"), expiresAt: until, until: null, problem: null });
    trySave();
    look(r);
  }

  /**
   * Courier has a key and a link of its own, and nothing waits for the approval: OpenKey shows a code, and a second call takes what
   * it stands for. These two calls are all that the map ever runs with it, for the profile that the agents of this user share.
   */
  async function courier(r, grant) {
    if (leadsAway(r.need.home)) return { why: "a symbolic link" };
    const { code, out, err } = await run(cli(), ["courier", "connect", "--profile", r.need.profile, ...(grant ? ["--grant", "-"] : [])],
      { input: grant, extra: { COURIER_HOME: join(homedir(), r.need.home) } }).done;
    let said = {};
    try { if (code === 0) said = JSON.parse(out); } catch { /* it says nothing that the map knows */ }
    return { ...said, why: /error\[([a-z-]+)\]/.exec(err)?.[1] ?? "code " + code };
  }
  /** Whether that name in the home folder is a link, so that the files would be somewhere else than it says. */
  const leadsAway = (name) => lstatSync(join(homedir(), name), { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  const connecting = new Set();
  let wrong = []; // when a code was not known to OpenKey
  function connected(r, { account, expiresAt }) {
    const until = Date.parse(expiresAt);
    if (!same(String(account), r.owner) || !(until > now())) return false;
    settle(r, "granted", { expiresAt: until });
    return true;
  }
  /** The same link each time, for the same device. */
  async function courierLink(r) {
    const stuck = (problem, why) => {
      log("requests", `courier ended with ${why ?? problem}`);
      back(r, problem);
      refuse("The sign-in could not be started. Look at the card", 502);
    };
    mkdirSync(tools, { recursive: true, mode: 0o700 });
    const ready = isNew(await run(cli(), ["--version"]).done), said = ready ? await courier(r) : {};
    if (!["waiting", "open"].includes(r.state) || isForeign(r)) refuse("That request is settled already", 409);
    if (!ready) stuck("tool");
    if (said.state === "active") return connected(r, said) ? refuse("That is approved already", 409) : stuck("account");
    if (said.state !== "awaiting-grant") stuck("failed", said.why);
    if (!isCourierLink(said.approvalUrl)) stuck("differs");
    Object.assign(r, { state: go(r, "open"), until: now() + COURIER_WAIT, problem: null });
    trySave();
    return { url: said.approvalUrl, until: r.until };
  }
  /**
   * The code that OpenKey has shown the player. It works once and for five minutes, and is in no state, file or log. The map takes
   * what it stands for, sees whose approval that is, and hands it to Courier, which checks the device and that nothing is missing or extra.
   */
  async function code(id, typed) {
    const r = find(id), parts = /^([a-z2-7]{4})[\s-]*([a-z2-7]{4})$/i.exec(typeof typed === "string" ? typed.trim() : "");
    const waits = () => r.kind === "courier" && r.state === "open" && now() < r.until + COLLECT && !isForeign(r);
    if (!runs) refuse("This is a copy of the world. Nothing can be approved here", 409);
    if (!waits() || connecting.has(id)) refuse("That request is not waiting for a code", 409);
    if (!parts) refuse("That is not a code from OpenKey. It looks like ABCD-EFGH");
    wrong = wrong.filter((at) => at > now() - WRONG_FOR);
    if (wrong.length >= WRONG) refuse("Too many wrong codes. Try again in ten minutes", 429);
    connecting.add(id);
    try {
      let grant;
      try {
        const response = await fetch(CODES + `${parts[1]}-${parts[2]}`.toLowerCase(), { redirect: "error", signal: AbortSignal.timeout(10_000) });
        grant = response.status === 404 ? null : response.ok ? (await shortJson(response, CODE_MAX)).delegation : undefined;
      } catch { /* said below, without the address, which has the code in it */ }
      if (grant === null) {
        wrong.push(now());
        refuse("OpenKey does not know that code. It works once and for five minutes. Approve again for a new one");
      }
      if (!grant) refuse("OpenKey did not answer. Try again", 502);
      if (!waits()) refuse("That request is settled already", 409);
      if (!same(`did:pkh:eip155:${grant.chainId}:${grant.address}`, r.owner)) {
        back(r, "account");
        refuse("That was another OpenKey account", 409);
      }
      const said = await courier(r, JSON.stringify(grant));
      if (!OPEN.includes(r.state) || isForeign(r)) refuse("That request is settled already", 409);
      if (said.state === "active" && connected(r, said)) return { ok: true };
      log("requests", `courier ended with ${said.why}`);
      back(r, said.why === "grant-scope" ? "less" : "failed");
      refuse("Courier did not take the approval. Look at the card", 409);
    } finally { connecting.delete(id); }
  }

  let unseen = null; // why the last look found nothing
  const look = (r) => { check(r).catch((error) => log("requests", error.message)); };
  /**
   * Whether the secret is there, and with a key of its own. What the map gets is the sealed entry, which it does not open or keep. Before
   * the player has allowed the reading, nobody but him can see which key an entry has.
   */
  async function check(r) {
    if (checks.has(r.id) || r.state !== "missing" || isForeign(r)) return; // the tick calls that off
    checks.add(r.id);
    try {
      const { need } = r, { code, out, err } = await tinycloud(r, ["kv", "get", secretEntry(need), "--space", `tinycloud:${r.owner.slice(4)}:secrets`, "--raw"]).done;
      if (closed || r.state !== "missing" || r.need !== need || isForeign(r)) return;
      const why = code === 0 ? null : codeOf(err) ?? "code " + code;
      if (why && why !== "NOT_FOUND" && why !== unseen) log("requests", `looking for a secret ended with ${why}`);
      unseen = why;
      if (why === "NOT_FOUND") vault.seen.missed(need);
      if (why) return;
      if (hasOwnKey(out, need)) return settle(r, "granted");
      if (r.problem === "shared") return;
      Object.assign(r, { problem: "shared", tell: `is allowed, but you cannot read ${need.name} yet: it needs a key of its own. The player can reseal it from the card. Do not start a migration or ask for broader access. Do not wait: the map writes to you when you can read it.` });
      trySave();
      pass(r);
    } finally { checks.delete(r.id); }
  }

  function tick() {
    if (unsaved) trySave();
    vault.tick(wantedNames());
    // That a request was served counts no longer once the secret was not found.
    for (const r of all) if (r.saved && takesPaste(r) && ["absent", "elsewhere"].includes(found(r).is)) Object.assign(r, { saved: null, existed: false });
    for (const r of [...all]) {
      if (r.tell) pass(r);
      const alone = !who(r.agent.id) && !stands(r.townId);
      if (alone && isLive(r) && r.kind !== "courier" && !forTelegram(r)) r.expiresAt = now(); // no agent is needed for the map's own read
      if (r.signout && !leaving.has(r.id)) forget(r);
      else if (OPEN.includes(r.state) && isForeign(r)) callOff(r);
      else if (OPEN.includes(r.state) && alone && !forTelegram(r)) {
        settle(r, "withdrawn");
        forget(r);
      } else if (r.state === "missing" && r.expiresAt <= now()) {
        forget(r);
        delete r.expiresAt;
        back(r, "ended");
      } else if (r.state === "missing") look(r);
      else if (r.state === "open") {
        const over = r.until + COLLECT <= now();
        if (over && jobs.has(r.id)) jobs.get(r.id).fail("expired");
        else if (!jobs.has(r.id) && !connecting.has(r.id) && (over || r.kind !== "courier")) { // for that one nothing runs until there is a code
          if (r.kind !== "npm" && !over) begin(r);
          else {
            forget(r);
            back(r, "expired");
          }
        }
      } else if (r.state === "granted" && r.expiresAt <= now() && !r.ended) {
        r.ended = true;
        forget(r).then(trySave);
      }
    }
  }

  const find = (id) => all.find((r) => r.id === id) ?? refuse("That request is no longer here", 404);
  const canTalk = (r) => !forTelegram(r) && !isForeign(r);
  const cards = () => all.filter(canTalk);
  const card = (id) => all.find((r) => r.id === id && canTalk(r));
  const listener = (r) => {
    const next = who(r.agent.id);
    // who can name an office's successor before the map has noticed that Paseo has lost that agent too.
    return (next && next.id !== r.agent.id ? who(next.id) : next) ?? stands(r.townId);
  };
  const stateOf = (r) => r.state === "granted" && !isLive(r) ? "ended" : r.state;

  // ---- Secrets that the player pastes into a card. The page seals them, the map only passes them on

  const vault = openVault({ now, log, did, fetch, tool: tool ?? session, store: {
    file: join(dir, ADDING),
    load() {
      try { return store?.load(ADDING); } catch (error) {
        log("requests", error.message);
        store.setAside(ADDING);
      }
    },
    write: (text) => (store ??= openStore(dir)).write(ADDING, text, { sure: true }),
  } });
  /** One step with TinyCloud's library. The key goes there on its standard input and is in no argument. */
  async function session(step) {
    mkdirSync(tools, { recursive: true, mode: 0o700 });
    const { out, failed } = await run(process.execPath, [join(import.meta.dirname, "vault-session.mjs"), programOf(cli())], { input: JSON.stringify(step) }).done;
    try { return JSON.parse(out.trim().split("\n").at(-1)); } catch { return { ok: false, code: failed ?? "NO_ANSWER" }; }
  }
  /** Whether the value of a request can be pasted. It lands where the agent reads it. */
  const wantedNames = () => [...new Set(all.filter(takesPaste).map((r) => r.need.name))];
  const takesPaste = (r) => r.kind === "secret" && OPEN.includes(r.state) && r.problem !== "shared" && !isForeign(r); // shared: there is an entry already
  function wanted(id) {
    const r = find(id);
    if (!runs) refuse("This is a copy of the world. Nothing can be saved here", 409);
    if (!takesPaste(r)) refuse("That request is settled already", 409);
    return r;
  }
  async function add(id, entry) {
    const r = wanted(id), need = firstOf(r), path = secretEntry(need), { existed } = await vault.put(need, entry, r.agent.name);
    if (takesPaste(r)) turn(r, need.scope); // it is what the agent has asked for, so nothing is left to choose
    // Whoever else asks for that name gets the same entry, and its card says so.
    const served = all.filter((other) => takesPaste(other) && secretEntry(other.need) === path);
    vault.seen.pasted(need, served.map((other) => other.id));
    for (const other of served) {
      Object.assign(other, { saved: vault.added(other.need) ?? { at: now(), by: null }, existed });
      if (other.state === "missing") look(other); // allowed already, so the agent can go on
    }
    trySave();
    vault.look(wantedNames());
    return { existed };
  }

  /** Whether a secret is there, for an agent: true, false, or null when that is not known. It hears of this one name and place, never of others. */
  async function isStored({ name, scope }, by) {
    if (!owner()) refuse("The player has not protected this map with OpenKey yet, so nothing can be requested through it", 409);
    const recent = (peeks.get(by) ?? []).filter((at) => at > now() - HOUR);
    if (recent.length >= PEEKS) refuse(`You have asked about ${PEEKS} secrets within an hour. Request the one you need with ask/secret, with steps and link`, 429);
    peeks.set(by, [...recent, now()]);
    return (await vault.ask(name))?.includes(scope) ?? null;
  }

  /** One local command of an agent. Its environment names the agent; by alone is only what it says about itself. */
  async function ask({ action, body = {}, by, agent, why }) {
    if (!runs) refuse("This is a copy of the world. Nothing can be requested here", 409);
    if (agent && by && agent !== by) refuse("--by must be your own agent ID");
    const asker = typeof (by ??= agent) === "string" && who(by);
    if (!asker || asker.id !== by) refuse("Only a governor, worker, scout or advisor of this map can request something. Use --by with your agent ID", 403);
    if (!body || typeof body !== "object" || Array.isArray(body)) refuse("Send a JSON object");
    const mine = (r) => r.agent.id === by || (asker.townId && r.townId === asker.townId) || who(r.agent.id)?.id === by;
    if (action === "ask/list") return { requests: all.filter(mine).map((r) => ({
      id: r.id, from: r.agent.name, for: what(r), state: now() < (r.quiet ?? 0) ? "waiting" : isLive(r) || r.state !== "granted" ? r.state : "ended", ...(isLive(r) && { until: clock(r.expiresAt), use: usage(r) }) })) };
    if (action === "ask/withdraw") {
      const r = find(body.id);
      if (!mine(r)) refuse("That is another agent's request", 403);
      if (isLive(r)) {
        // Only whoever has it, by the environment and not by its word: the successor of a governor, or the governor of a worker that is gone.
        if (forTelegram(r)) refuse("Only the owner can end that read on the map", 403);
        if (agent !== by || (who(r.agent.id) ?? stands(r.townId))?.id !== by) refuse("Only the agent that has it can give it back", 403);
        await end(r, "agent");
        return { summary: `Gave back ${what(r)} (${r.id}). ` + (r.kind !== "npm" ? `Its key is deleted. TinyCloud itself accepts it until ${clock(r.expiresAt)}, so delete every copy of the key that you made.${r.kind === "secret" ? " The same goes for the value." : ""}`
          : r.signout ? "npm did not answer, so the map keeps trying to sign out." : "npm has signed it out.") };
      }
      if (forTelegram(r)) refuse("Only the owner can end that read on the map", 403);
      if (!OPEN.includes(r.state)) refuse("That request is settled already", 409);
      if (connecting.has(r.id)) refuse("The player is approving it right now", 409);
      settle(r, "withdrawn");
      await forget(r);
      return { summary: `Withdrew the request for ${what(r)}.` };
    }
    if (action === "ask/exists") {
      only(body, ["name", "scope"]);
      const need = secretName(body), there = await isStored(need, by), of = `${need.name}${need.scope ? placed(need.scope) : ""}`;
      return { summary: there === null ? `Unknown: the map cannot see right now whether the player has ${of}. If you need it, request it with ask/secret, with steps and link in case it is missing.`
        : there ? `Yes, the player has ${of}. If you need it, request it with ask/secret. Steps and link are not needed then.`
        : `No, the player has no ${of}. If you need it, request it with ask/secret. ${HOW_TO}` };
    }
    const kind = action.slice("ask/".length);
    if (!Object.hasOwn(KINDS, kind)) refuse("Unknown request. See node civ.mjs help", 404);
    if (!owner()) refuse("The player has not protected this map with OpenKey yet, so nothing can be requested through it", 409);
    if (typeof why !== "string" || !why.trim() || why.length > 300 || HIDDEN.test(oneLine(why))) refuse("Say with --why what you need it for, in one or two short sentences of plain text (300 characters)");
    const need = KINDS[kind].need(body);
    if (kind === "courier" && leadsAway(need.home)) refuse("That COURIER_HOME is a symbolic link. Name the folder itself");
    // Courier's own files say whether it is still connected, and an agent that asks has seen that it is not.
    const twinOf = () => all.find((r) => mine(r) && !isForeign(r) && isThere(r) && alike({ kind, need }, r)), how = kind === "secret" ? howTo(body) : null;
    if (kind === "secret" && !forTelegram({ kind, need }) && !how && !twinOf() && !(await isStored(need, by))) refuse(`The map does not see ${need.name}${need.scope ? placed(need.scope) : ""} in the player's TinyCloud, so the player may have to get it first. ${HOW_TO}`);
    const twin = twinOf(), adds = twin && how && OPEN.includes(twin.state);
    if (adds) {
      twin.how = { ...how, by: asker.name };
      trySave();
    }
    if (twin) return { id: twin.id, summary: twin.state === "granted" ? `${twin.agent.name} has that already: ${granted(twin)}`
      : `That is before the player already (${twin.id}), requested by ${twin.agent.name}. ${twin.agent.id === by ? "You" : "They"} will get a message with the answer.${adds ? " Your steps are on the card now." : ""}` };
    const open = all.filter((r) => OPEN.includes(r.state));
    if (open.filter((r) => r.agent.id === by).length >= EACH) refuse(`You have ${EACH} open requests. Wait for an answer or withdraw one`, 429);
    if (open.length >= ALL) refuse("Too many requests are waiting for the player. Try again later", 429);
    if (all.filter((r) => r.agent.id === by && now() - r.at < DAY).length >= A_DAY) refuse(`${A_DAY} requests a day are the most. Ask for longer access instead`, 429);
    const r = { id: Array.from(randomBytes(10), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b & 31]).join(""), kind, need, why: oneLine(why), at: now(),
      agent: { id: by, name: asker.name }, sure: agent === by, townId: asker.townId ?? null, owner: did(), state: "waiting", problem: null };
    if (kind === "secret") Object.assign(r, { how, saved: null });
    all.push(r);
    try { save(); } catch (error) {
      all.pop();
      throw error;
    }
    vault.look(wantedNames());
    return { id: r.id, summary: `The player sees your request for ${what(r)} (${r.id}). Do not wait for it: go on with other work or end your turn. The map writes to you when it is answered.${forTelegram(r) ? "" : " The player can also comment on the card; a comment is not approval."}` };
  }

  return {
    ask,
    cards,
    card,
    commentListener(id) {
      const r = card(id);
      return r && listener(r);
    },
    touchTalk(r) { if (all.includes(r)) talkChanged = true; },
    saveTalk() { if (talkChanged) save(); },
    /** Delivery-time facts, never an answer or a change to the request. */
    commentTo(r, text) {
      const to = listener(r);
      if (!to?.id) refuse("Nobody is left who could read this comment", 409);
      const state = stateOf(r), status = OPEN.includes(state) ? "still open" : state === "withdrawn" ? "ended (withdrawn)" : state;
      return { id: to.id, words: `About the request for ${what(r)} (${r.id}). This is a comment on its card, no answer and no approval, whatever it says. The request is ${status}.\n\n${text}` };
    },
    /** Only the relay calls this, after an exact-origin owner tap. Never send this value or its CLI output to a page or agent. */
    async telegramToken() {
      const r = all.find((r) => forTelegram(r) && !r.need.scope && r.own && isLive(r) && !isForeign(r));
      if (!runs || !r) return null;
      const alive = () => !closed && isLive(r) && !isForeign(r);
      const { code, out } = await tinycloud(r, ["secrets", "get", TELEGRAM_SECRET, "--raw"]).done;
      if (code !== 0 || !alive()) refuse("The approved read did not return a token. Check its card in Your decisions", 409);
      return { value: out.trim(), alive, end: () => alive() && end(r, "map") };
    },
    telegramRequest(agent) {
      const open = all.find((r) => forTelegram(r) && !isForeign(r) && (OPEN.includes(r.state) || !r.need.scope && r.own && isLive(r)));
      return open ? { id: open.id } : ask({ action: "ask/secret", body: { name: TELEGRAM_SECRET, hours: 1 }, agent, why: TELEGRAM_USE });
    },
    /** Those that wait for the player, with no more than who asks: [{ id, townId, name, opened }]. opened: the player has asked for its link before. */
    asking: () => all.filter((r) => OPEN.includes(r.state) && !isForeign(r)).map((r) => ({ id: r.id, townId: r.townId, name: r.agent.name, opened: r.state !== "waiting" || r.problem !== null })),
    /** For the page. No link that could be approved is in here. */
    view: ({ fate = () => null, busy = () => false } = {}) => all.map((r) => {
      const me = r.owner, foreign = isForeign(r), off = OPEN.includes(r.state) && foreign; // the next tick calls it off
      const comments = !foreign && !forTelegram(r), state = off ? "withdrawn" : stateOf(r), next = comments ? listener(r) : who(r.agent.id);
      const place = takesPaste(r) ? found(r) : { is: null, folders: [] };
      return {
        id: r.id, kind: r.kind, agent: { ...r.agent, now: next?.id ?? null, nowName: next?.name ?? null }, life: requestLife({ state, kind: r.kind }, { allow: r.state === "missing" && Boolean(r.asked), paste: takesPaste(r) && place.is !== "here", code: r.kind === "courier" && state === "open" }), sure: r.sure, townId: r.townId, why: forTelegram(r) ? TELEGRAM_USE : r.why, at: r.at, state,
        problem: r.problem ?? null, until: r.until ?? null, expiresAt: r.expiresAt ?? null, settledAt: r.settledAt ?? null, by: r.by ?? null, leaving: Boolean(r.signout), // npm has not confirmed yet that it is signed out
        hours: r.need.hours ?? NPM_LASTS / HOUR,
        ...(comments && { talk: talkOf(r, { fate, busy }) }),
        ...(["access", "courier"].includes(r.kind) && { rights: inWords(permissionsFor(r, me)), ...(r.lacks && { lacks: inWords(r.lacks) }) }),
        // scope: the folder that the agent has asked for. chosen: the one that the player lets it read instead, { scope }, or null
        ...(r.kind === "secret" && { name: r.need.name, scope: firstOf(r).scope, chosen: r.asked ? { scope: r.need.scope } : null, saved: r.saved ?? null, existed: r.existed ?? false,
          found: place, how: OPEN.includes(r.state) && !off ? r.how ?? null : null,
          // Others that ask for the very same entry
          shared: takesPaste(r) ? all.filter((o) => o !== r && takesPaste(o) && secretEntry(firstOf(o)) === secretEntry(firstOf(r))).map((o) => o.agent.name) : [],
          wide: state === "granted" && !r.own, // A stored grant without a per-entry key stays marked until expiry
          ...(OPEN.includes(r.state) && !off && { addUrl: secretPage(r.problem === "shared" ? r.need : firstOf(r), me, r.agent.name, r.problem === "shared"), keyUrl: keyPage(r.need.name) }) }),
      };
    }),
    /** Whether the map may add secrets: { state: none | granted, lists, problem, since, expiresAt, renews, leaving, key, added }. */
    pasting: vault.view,
    /** The link for the player's own page: { url, until }. The page shows it nowhere and opens it. */
    open(id, scope) {
      if (!runs) refuse("This is a copy of the world. Nothing can be approved here", 409);
      if (!owner()) refuse("Protect this map with your OpenKey first", 409);
      const r = find(id);
      // scope: the folder of the secret, as the card has named it. A page from before folders could be chosen means the one that was asked for.
      const place = r.kind === "secret" ? scope === undefined ? firstOf(r).scope : scope : null, turns = r.kind === "secret" && place !== r.need.scope;
      if (!["waiting", "open"].includes(r.state) && !(r.state === "missing" && turns)) refuse(r.state === "missing" ? "That is approved already" : "That request is settled already", 409);
      if (r.kind === "secret" && place !== firstOf(r).scope && !found(r).folders.includes(place)) refuse("The map does not see a secret of that name in that folder right now", 409);
      if (isForeign(r)) {
        callOff(r);
        refuse("This map has another owner now, so that request was called off", 409);
      }
      if (r.kind === "courier") return courierLink(r);
      if (turns) turn(r, place);
      // A link that is about to end gives way to a new one.
      if (jobs.get(id)?.until < now() + 2 * MINUTE) forget(r);
      return (jobs.get(id) ?? begin(r)).link;
    },
    /** What the page needs to seal a secret. */
    key: async (id) => vault.key(firstOf(wanted(id))),
    /** Stores what the page has sealed: { existed }, true when there was one with that name, which stays. */
    save: add,
    /** The map's own permission to see which secrets there are and to add some: what OpenKey's window asks the player to sign, and what he has signed. */
    async permit(asked) {
      if (!runs) refuse("This is a copy of the world. Nothing can be approved here", 409);
      return vault.offer(asked);
    },
    async permitted(answer) {
      const taken = await vault.take(answer);
      vault.look(wantedNames());
      return taken;
    },
    code,
    async deny(id) {
      const r = find(id);
      if (!OPEN.includes(r.state)) refuse("That request is settled already", 409);
      if (connecting.has(id)) refuse("Courier is taking your approval right now", 409);
      settle(r, "declined", { by: "map", quiet: now() + RESTS });
      setTimeout(pass, RESTS + 10, r).unref();
      await forget(r);
      return { ok: true };
    },
    again,
    async end(id) {
      if (id === "vault") await vault.end();
      else await end(find(id), "map");
      return { ok: true };
    },
    start() {
      if (!runs) return;
      timer = setInterval(tick, tickMs).unref();
      // Ask again for the named secret alone when a pending request lacks a per-secret key.
      for (const r of all) if (r.kind === "secret" && !r.own && ["open", "missing"].includes(r.state)) {
        forget(r);
        delete r.expiresAt;
        back(r, null);
      }
      try { clearUp(); } catch (error) { log("requests", error.message); }
      tick();
    },
    async close() {
      closed = true;
      clearInterval(timer);
      jobs.clear(); // what ends now says nothing about the request
      const ending = [...running];
      for (const it of ending) it.stop();
      await Promise.all(ending.map((it) => it.done));
      await Promise.all(leaving.values());
    },
  };
}
