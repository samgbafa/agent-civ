// Loaded before a test file by run-tests.mjs. CIV_TEST_PART=2/5 leaves of its tests the second, the seventh and so on.
import { createRequire, syncBuiltinESMExports } from "node:module";
import { readFileSync, writeSync } from "node:fs";

const runner = createRequire(import.meta.url)("node:test");
const [part, parts] = process.env.CIV_TEST_PART.split("/").map(Number);
delete process.env.CIV_TEST_PART;

// No test ever reaches a real Paseo, whatever it forgets to replace. Its command line is a stand-in already, see run-tests.mjs.
globalThis.WebSocket = class NoRealPaseo {
  constructor() { throw Error("A test wanted to open a real WebSocket"); }
};

if (parts > 1) {
  const { test } = runner;
  let n = 0;
  runner.test = Object.assign((...all) => (n++ % parts === part - 1 ? test(...all) : Promise.resolve()), test);
  syncBuiltinESMExports();
}

// The app's modules take the way to start a program when they load. A test that loads one of them before testing.mjs would keep the
// real limits of a second or two, and fail on a busy machine. So the longer ones are there first, whatever the order in the file.
// Not before the tests are dealt out above: patience.mjs loads node:test, and afterwards nobody can change what `test` is.
if (/from ['"]\.\/testing\.mjs['"]/.test(readFileSync(process.argv[1], "utf8"))) await import("./patience.mjs");

let current = "the start of the file";
runner.beforeEach((t) => { current = t.name; });
process.on("SIGTERM", () => {
  writeSync(2, `\nCut off in: ${current}\n`);
  process.exit(143);
});
