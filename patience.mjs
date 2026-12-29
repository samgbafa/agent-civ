// For tests that start a stand-in for Paseo, imported before the app. The app gives Paseo a second or a few, and then goes
// on without it. On a busy machine a program can need that long just to start, and the tests would measure the machine. So
// here everything has thirty times as long.
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mock } from 'node:test';
import { promisify } from 'node:util';

const TIMES = 30, PATIENCE_MS = 4000; // how long the map waits for news, see game.mjs
/** Agents that never answer. For them the app's own limit counts, so that a test still sees it. */
export const hung = new Set();
/** Optional test doubles for read-only commands; undefined means run the real stand-in. */
export const fastCommands = new Map();

const { execFile, setTimeout: later, now } = { ...child, setTimeout, now: performance.now.bind(performance) };
const run = promisify(execFile);
child.execFile = Object.assign((...all) => execFile(...all), {
  [promisify.custom]: async (file, args, { timeout, ...options }) =>
    fastCommands.get(file)?.(args) ?? run(file, args, { ...options, timeout: args.some((a) => hung.has(a)) ? timeout : timeout * TIMES }),
});
syncBuiltinESMExports();
mock.method(performance, 'now', () => now() / TIMES);
mock.method(globalThis, 'setTimeout', (fn, ms, ...more) => later(fn, ms === PATIENCE_MS ? ms * TIMES : ms, ...more));
