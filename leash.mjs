// reads: nothing
// Runs a program of somebody else for a short while. Whatever happens, nothing that it started outlives it.
import { spawn } from "node:child_process";

/**
 * Starts a program without a shell, in a process group of its own. patience: ms. most: bytes that it may say.
 * { done, stop }. done never fails: { how, code, out, err }. how: "ended" by itself, "slow", "much", "missing", "failed" or "stopped".
 * @returns {{done:Promise<{how:string, code:number|null, out:string, err:string}>, stop:()=>void}}
 */
export function leashed(program, args, { cwd, env, patience, most }) {
  let stop;
  const done = new Promise((resolve) => {
    const child = spawn(program, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }), out = [], err = [];
    let size = 0, over = false, swept = false;
    function sweep() { // once: later, its number can be somebody else's
      if (swept) return;
      swept = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch { /* they have all ended */ }
    }
    function settle(how, code = null) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      sweep();
      child.stdout.destroy();
      child.stderr.destroy();
      resolve({ how, code, out: Buffer.concat(out).toString(), err: Buffer.concat(err).toString() });
    }
    const timer = setTimeout(() => settle("slow"), patience);
    for (const [line, kept] of [[child.stdout, out], [child.stderr, err]]) line.on("data", (part) => {
      kept.push(part);
      size += part.length;
      if (size > most) settle("much");
    });
    child.once("error", (error) => settle(error.code === "ENOENT" ? "missing" : "failed"));
    child.once("exit", sweep); // what it left running would keep the line open
    child.once("close", (code) => settle("ended", code));
    stop = () => settle("stopped");
  });
  return { done, stop };
}
