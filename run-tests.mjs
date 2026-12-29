// Runs the tests that are needed, side by side, for two minutes at most.
//   node run-tests.mjs [--all] [--limit=seconds] [--list] [file.test.mjs ...]
// --all: also what has passed before. --limit=0: no limit, for the background. --list: says what would run, and runs nothing.
// What fails beside the others runs once more alone, and counts as failed only if it fails again. The end names what needed that.
// It ends with 1 when a test failed, and with 75 when none did but the time was up before all had run.
//
// A pass counts for the content it was made with: the test file, all it imports, what these files say they read, and what
// `common` names below. It is kept outside the worktrees, so all of them and the trial of an update share it.
// Tests start in an empty folder, with an empty home and the stand-ins. So a file of this repository can only be found
// with import.meta or an import of a computed name. A file that does that has to say what it reads, or tests that load it
// always run:
//   // reads: public/, docs/CONTRACT.md     relative to that file. Modules among them are followed like imports
//   // reads: nothing
//   // reads: what the test says            for a module; each test that loads it then has a line of its own
// When more than ten test files would always run, a central file has lost its line. Then it says so and runs nothing.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { builtinModules } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = import.meta.dirname;
const STORE = process.env.CIV_TEST_PASSES || join(homedir(), ".local/share/agent-civ/test-passes");
const LIMIT_S = 110, AGAIN_S = 60; // the trial of an update stops everything at three minutes
const SLOW_MS = 10_000; // a test that takes longer is to be split, made faster or moved to the daily run
const AT_ONCE = Math.min(32, availableParallelism());
const KEEP_MS = 30 * 24 * 3600_000;
const UNFINISHED = 75;
const ALWAYS_AT_MOST = 10; // test files
/** Counts for every test. */
const common = ["run-tests.mjs", "test-part.mjs", "testing.mjs", "patience.mjs", "package.json", "deploy/stand-in/"];

const options = process.argv.slice(2).filter((a) => a.startsWith("--")), named = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const unknown = options.find((o) => !/^--(all|list|limit=\d+)$/.test(o));
if (unknown) throw new Error("Unknown option " + unknown);
const on = (option) => options.includes(option);
const limit = Number(options.find((o) => o.startsWith("--limit="))?.slice(8) ?? LIMIT_S) * 1000;

// ---- What a test depends on

const MODULE = /\.m?js$/, IMPORT = /\b(?:from|import)\s*\(?\s*(["'`])([^"'`\n$]+)\1/g;
const PACKAGE = /^[ \t]*(?:import\s|export\s|\})(?:[^\n]*\bfrom)?\s*["'](@?\w[^"'\n]*)["']/gm;
const HIDDEN = /\bimport\.meta\b|\bcreateRequire\b|\bprocess\.cwd\b|\bimport\((?!\s*(["'`])[^"'`\n$]+\1\s*\))/;
const builtin = new Set(builtinModules);

function look(path) {
  try {
    const info = statSync(path);
    return info.isDirectory() ? { folder: true } : { mode: info.mode & 0o111, bytes: readFileSync(path) };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

/** All that a test depends on, as { digest, always }. always: why its passes cannot count, or undefined. */
function inputs(test) {
  const files = new Map(), queue = [[join(ROOT, test), true], ...common.map((name) => [join(ROOT, name), false])];
  let always, asked, says = false;
  for (const [path, follow] of queue) {
    const name = relative(ROOT, path);
    if (files.has(name) && (!follow || files.get(name).followed)) continue;
    const file = look(path);
    if (file?.folder) {
      for (const entry of readdirSync(path).sort()) queue.push([join(path, entry), false]);
      continue;
    }
    // A file that is not there counts too: the test may do something else once it is.
    files.set(name, { followed: follow, digest: file ? createHash("sha256").update(file.bytes).digest("hex") + file.mode : "none" });
    if (!file || !follow || !MODULE.test(name)) continue;
    const text = file.bytes.toString();
    for (const [, , to] of text.matchAll(IMPORT)) {
      if (/^\.\.?\//.test(to)) queue.push([resolve(dirname(path), to.split("?")[0]), true]);
      else if (to.startsWith("/")) queue.push([join(ROOT, "public", to.split("?")[0]), true]); // as the page asks for it
    }
    for (const [, to] of text.matchAll(PACKAGE)) if (!to.startsWith("node:") && !builtin.has(to)) always ??= `${name} loads the package ${to}`;
    const reads = /^\s*\/\/ reads: (.+)$/m.exec(text)?.[1].trim();
    if (reads === "what the test says") asked ??= name;
    else if (reads) {
      if (name === test) says = true;
      if (reads !== "nothing") for (const item of reads.split(/,\s*/)) {
        const at = resolve(dirname(path), item);
        if (!look(at)) always ??= `${name} says it reads ${item}, which is not there`;
        queue.push([at, MODULE.test(item)]);
      }
    } else if (HIDDEN.test(text)) always ??= `${name} does not say what it reads: see run-tests.mjs`;
  }
  if (asked && !says) always ??= `${asked} leaves it to the test to say what it reads`;
  const sum = createHash("sha256").update([process.version, process.arch, test].join("\n"));
  for (const name of [...files.keys()].sort()) sum.update(`\n${name} ${files.get(name).digest}`);
  return { digest: sum.digest("hex"), always };
}

// ---- What has passed

const passFile = (digest, part) => join(STORE, `${digest}-${part.replace("/", "of")}`);
/** Whether a part has passed with this content. A pass that is used is kept longer. */
function passed(digest, part) {
  const file = passFile(digest, part);
  try {
    if (JSON.parse(readFileSync(file, "utf8")).passed !== true) return false;
    utimesSync(file, new Date(), new Date());
    return true;
  } catch {
    return false; // not there, or cut short: then it runs
  }
}
function put(file, what) {
  const own = `${file}.${process.pid}`;
  writeFileSync(own, JSON.stringify(what) + "\n");
  renameSync(own, file);
}
const timesFile = join(STORE, "times.json");
function times() {
  try {
    return Object(JSON.parse(readFileSync(timesFile, "utf8")));
  } catch {
    return {};
  }
}

// ---- Running

const listed = (dir) => readdirSync(join(ROOT, dir)).filter((n) => n.endsWith(".test.mjs")).map((n) => join(dir, n));
const extraTests = existsSync(join(ROOT, "ops")) ? readdirSync(join(ROOT, "ops")).flatMap((n) => listed(join("ops", n))) : [];
const tests = [...listed("."), ...extraTests].sort();
const wanted = named.length ? named.map((n) => relative(ROOT, resolve(n))) : tests;
for (const name of wanted) if (!tests.includes(name)) throw new Error("There is no test file " + name);

const began = performance.now(), took = times(), todo = [], everyTime = new Set();
let unchanged = 0;
for (const test of wanted) {
  const { digest, always } = inputs(test), text = readFileSync(join(ROOT, test), "utf8");
  if (always) {
    everyTime.add(test);
    console.log(`# Always runs: ${test}, because ${always}`);
  }
  // The tests of one file wait for each other, so few of them go together.
  const count = text.match(/^\s*test\(/gm)?.length ?? 0, splits = /import \{[^}]*\btest\b[^}]*\} from ['"]node:test['"]/.test(text);
  const parts = splits ? Math.max(1, Math.round(count / 6)) : 1;
  for (let i = 1; i <= parts; i++) {
    const part = `${i}/${parts}`, name = parts > 1 ? `${test} ${part}` : test;
    if (!always && !on("--all") && passed(digest, part)) unchanged++;
    else todo.push({ test, part, name, digest, always, known: took[name] ?? Infinity });
  }
}
// One central file without its line makes most tests run each time, and nobody looks at a list that long. So it ends here.
if (everyTime.size > ALWAYS_AT_MOST) {
  console.log(`# ${everyTime.size} test files would always run, and ${ALWAYS_AT_MOST} may. A file named above needs a line "// reads: …": see the top of run-tests.mjs. Nothing has run.`);
  process.exit(1);
}
todo.sort((a, b) => b.known - a.known);
if (on("--list")) {
  for (const { name } of todo) console.log(name);
  console.log(`# ${todo.length} parts would run, ${unchanged} are unchanged since they passed.`);
  process.exit(0);
}

mkdirSync(STORE, { recursive: true, mode: 0o700 });
// In memory: the app waits for the disk after every save, and on a busy disk that was nine tenths of the time.
const MEMORY = "/dev/shm", place = existsSync(MEMORY) ? MEMORY : tmpdir();
for (const name of readdirSync(place)) {
  const pid = /^civ-tests-(\d+)-/.exec(name)?.[1]; // left by a run that was killed
  if (pid && !existsSync("/proc/" + pid)) try { rmSync(join(place, name), { recursive: true, force: true }); } catch { /* another user's */ }
}
const box = mkdtempSync(join(place, `civ-tests-${process.pid}-`));
process.on("exit", () => rmSync(box, { recursive: true, force: true, maxRetries: 5 }));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));
for (const name of ["bin", "home", "tmp"]) mkdirSync(join(box, name));
symlinkSync(process.execPath, join(box, "bin/node"));
const env = {
  PATH: [join(ROOT, "deploy/stand-in"), join(box, "bin"), "/usr/bin", "/bin"].join(":"),
  HOME: join(box, "home"), TMPDIR: join(box, "tmp"), LANG: "C.UTF-8",
};

/** What a part printed about the tests that failed, and whatever stands outside a test. Tests that passed are left out. */
function notable(output) {
  const kept = [];
  let block = [];
  for (const line of output.split("\n")) {
    if (/^(TAP version|1\.\.\d|# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) )/.test(line)) continue;
    if (/^ +location: .*test-part\.mjs/.test(line)) continue; // not where the test is
    if (line.startsWith("# Subtest: ")) kept.push(...block.splice(0));
    block.push(line);
    if (line !== "  ...") continue;
    const start = block.findLastIndex((l) => /^(not )?ok \d+ - /.test(l));
    if (start < 0 || block[start].startsWith("not ")) kept.push(...block);
    block = [];
  }
  return [...kept, ...block].join("\n").trim();
}

const running = new Set(), slow = [], failed = [], cut = [], suspects = [], shaky = [];
const count = { ran: 0, pass: 0, fail: 0 };
let over = false;
const tell = (group, signal) => {
  try {
    process.kill(-group, signal);
  } catch {
    // It has ended.
  }
};

/** Whether the unit passed. alone: the second time, when nothing else runs any more. */
async function run(unit, alone = false) {
  const started = performance.now();
  // It leads a group, so that all it starts can be ended with it. And it ends when this process does.
  const child = spawn("/usr/bin/setpriv", ["--pdeathsig", "KILL", process.execPath, "--import", join(ROOT, "test-part.mjs"), "--test-reporter=tap", join(ROOT, unit.test)],
    { cwd: join(box, "home"), detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...env, CIV_TEST_PART: unit.part } });
  const output = [];
  child.stdout.on("data", (data) => output.push(data));
  child.stderr.on("data", (data) => output.push(data));
  running.add(child.pid);
  // "exit" and not "close": something it left behind may keep the output open.
  const code = await new Promise((done) => {
    child.on("error", (error) => { output.push(Buffer.from(String(error))); done("error"); });
    child.on("exit", (code, signal) => setTimeout(done, 20, code ?? signal));
  });
  running.delete(child.pid);
  tell(child.pid, "SIGKILL");
  const text = Buffer.concat(output).toString(), ms = performance.now() - started;
  const results = [...text.matchAll(/^(not )?ok \d+ - (.*)\n  ---\n  duration_ms: ([\d.]+)/gm)];
  const bad = results.filter(([, not]) => not).length;
  const good = code === 0 && !bad && /^# tests \d+$/m.test(text) && /^# fail 0$/m.test(text) && /^# cancelled 0$/m.test(text);
  if (!alone && !good && (bad || !over)) return void suspects.push({ unit, text, code, results, bad });
  for (const [, , title, time] of results) if (time > SLOW_MS) slow.push(`${(time / 1000).toFixed(1)} s  ${title} (${unit.test})`);
  if (over && !alone && !good) return void cut.push(`${unit.name}, cut off after ${(ms / 1000).toFixed(0)} s in: ${/^Cut off in: (.*)$/m.exec(text)?.[1] ?? "unknown"}`);
  if (good) {
    count.ran++;
    count.pass += results.length;
    took[unit.name] = Math.round(ms);
    // Somebody may have edited a file meanwhile. Then nobody knows which content has passed.
    if (!unit.always && inputs(unit.test).digest === unit.digest) put(passFile(unit.digest, unit.part), { passed: true, unit: unit.name, tests: results.length, ms: Math.round(ms), at: new Date().toISOString() });
    return true;
  }
  return false;
}
/** Says what failed, for good. */
function fails({ unit, text, code, results, bad }) {
  count.ran++;
  count.pass += results.length - bad;
  count.fail += bad;
  failed.push(unit.name);
  console.log(`# In ${unit.name}:`);
  if (bad) return console.log(notable(text));
  count.fail++;
  console.log(notable(text).split("\n").map((l) => "# " + l).join("\n"));
  console.log(`# Subtest: ${unit.name}\nnot ok 1 - ${unit.name}\n  ---\n  exitCode: ${code}\n  error: 'the file broke outside its tests'\n  ...`);
}

const left = [...todo];
const all = Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (left.length && !over) await run(left.shift());
}));
if (!limit) await all;
else {
  const late = await Promise.race([all.then(() => false), sleep(Math.max(0, limit - (performance.now() - began)), true, { ref: false })]);
  if (late) {
    over = true;
    for (const group of running) tell(group, "SIGTERM"); // time to say which test it is in
    await Promise.race([all, sleep(1500)]);
    for (const group of running) tell(group, "SIGKILL");
    await all;
  }
}

// On a busy machine a test can fail for want of time. A fault in the code is still there when the test runs by itself.
const patience = performance.now() + (limit ? AGAIN_S * 1000 : Infinity);
for (const it of suspects) {
  const left = patience - performance.now();
  if (failed.length || left <= 0) {
    fails(it); // one that has failed twice settles it
    continue;
  }
  console.log(`# Failed beside the others, runs once more alone: ${it.unit.name}`);
  const timer = limit && setTimeout(() => { for (const group of running) tell(group, "SIGKILL"); }, left);
  if (await run(it.unit, true)) {
    shaky.push(it.unit.name);
    console.log(`# Passed alone: ${it.unit.name}. The first time it said:`);
    console.log(notable(it.text).split("\n").map((l) => "#   " + l).join("\n"));
  } else fails(it);
  clearTimeout(timer);
}

if (count.ran) {
  put(timesFile, { ...times(), ...Object.fromEntries(todo.filter((u) => took[u.name]).map((u) => [u.name, took[u.name]])) });
  const old = Date.now() - KEEP_MS;
  for (const name of readdirSync(STORE)) try {
    if (statSync(join(STORE, name)).mtimeMs < old) rmSync(join(STORE, name));
  } catch {
    // Another run was faster.
  }
}
for (const name of shaky) console.log(`# Needed a second try: ${name} failed beside the others and passed alone.`);
for (const line of slow) console.log("# Too slow: " + line);
for (const line of cut) console.log("# Not finished: " + line);
for (const { name } of left) console.log("# Not begun: " + name);
console.log(`# pass ${count.pass}\n# fail ${count.fail}`);
console.log(`# Ran ${count.ran} of ${todo.length + unchanged} parts in ${((performance.now() - began) / 1000).toFixed(1)} s. ${unchanged} are unchanged since they passed.`);
if (cut.length + left.length) console.log("# The time was up. Those that passed do not run again, so the same command goes on with the rest.");
process.exit(failed.length ? 1 : cut.length + left.length ? UNFINISHED : 0);
