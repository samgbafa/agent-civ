// When this page asks for the state. The server says on an open line that something has changed, and the page asks once, for
// what is new. Without that line it asks every few seconds, and so it does while something of the player's is on its way.
// Nobody looks at a hidden page, so it has no line and asks for nothing.
const SLOW = 3000, FAST = 1000;
export const SILENCE = 30_000; // the server says something every 20 seconds. After this, the line is dead, even if nobody has noticed
const PATIENCE = 60_000; // how long to wait at most before another line is tried, or the server is asked again
const EAGER = 5; // so often it is asked again quickly. A restart is over by then
const THIN = 30_000, THIN_SILENCE = 75_000; // on a thin line: how often to ask at most, and how long it can be silent
const NUDGE = 5000;

/** Whether the server's state `a` is newer than `b`. After a restart it counts from the beginning, and everything is new. */
export function isNewer(a, b) {
  const [run, n] = a.split("."), [other, m] = (b ?? "").split(".");
  return run !== other || Number(n) > Number(m);
}
/** The whole state, from what the server sent and what this page had. */
export const catchUp = (had, got) => (got.since ? { ...had, ...got } : got);

/**
 * @param {{ask:(signal:AbortSignal)=>Promise<string|null|undefined>, listen:(hear:(at:string)=>void, signal:AbortSignal)=>Promise<void>,
 *   visible:()=>boolean, busy:()=>boolean, allowed:()=>boolean, quick?:()=>boolean, thin?:()=>boolean, now?:()=>number, later?:Function, cancel?:Function}} options
 * ask gets the state, shows it, and tells which one it is: null when the server does not say, undefined when nobody answered.
 * listen opens the line and ends when that does. busy: something of the player's is on its way. allowed: somebody is signed in.
 */
export function createNews({ ask, listen, visible, busy, allowed, quick = () => false, thin = () => false, now = Date.now, later = (fn, ms) => setTimeout(fn, ms), cancel = (timer) => clearTimeout(timer) }) {
  let has = null, fine = false; // the state this page shows, and whether the server answered the last time
  let asking = null, line = null, told = null; // told: a newer one that the line spoke of since the page last asked
  let timer = null, due = 0, silence, wait = FAST, notBefore = 0;
  let failed = 0, asked = -Infinity; // how often in a row nobody answered, and when the page asked last

  function rest() {
    cancel(timer);
    timer = null;
  }
  /** Asks after this time, or when it was going to anyway. */
  function within(ms) {
    const at = now() + ms;
    if (timer !== null && due <= at) return;
    rest();
    due = at;
    timer = later(poll, ms);
  }
  /** What comes next. */
  function plan() {
    if (asking) return;
    if (!allowed()) drop();
    if (!allowed() || (!visible() && !busy())) return rest();
    if (told) return thin() && !quick() && now() - asked < THIN ? within(THIN - (now() - asked)) : void poll();
    if (fine && line?.heard && !busy()) return rest();
    // Nobody answers: soon again at first, and then less and less often. Whatever says that it may be worth it asks at once: wake, renew, nudge.
    within(quick() ? FAST : !fine && failed > EAGER ? Math.min(PATIENCE, SLOW * 2 ** (failed - EAGER)) : fine && thin() ? THIN / 3 : SLOW);
  }

  function drop() {
    cancel(silence);
    line?.stop.abort();
    line = null;
  }
  function lose(mine) {
    if (line !== mine) return;
    drop();
    notBefore = now() + wait;
    wait = Math.min(wait * 2, PATIENCE);
    if (allowed() && visible()) within(FAST);
  }
  function connect() {
    if (line || !has || !visible() || !allowed() || now() < notBefore) return;
    const mine = line = { heard: false, at: now(), stop: new AbortController() };
    const watch = () => {
      cancel(silence);
      silence = later(() => lose(mine), thin() ? THIN_SILENCE : SILENCE);
    };
    watch();
    listen((at) => {
      if (line !== mine) return;
      Object.assign(mine, { heard: true, at: now() });
      wait = FAST;
      watch();
      if (isNewer(at, has)) told = at; // or else it comes late, and the page has it already
      plan();
    }, mine.stop.signal).catch(() => {}).then(() => lose(mine));
  }

  /** Asks now. Resolves when the answer is shown. */
  function poll() {
    rest();
    if (asking) return asking.done;
    const mine = asking = new AbortController();
    told = null;
    asked = now();
    return mine.done = (async () => {
      let at;
      try {
        at = await ask(mine.signal);
      } finally {
        if (asking === mine) {
          asking = null;
          fine = at !== undefined;
          failed = fine ? 0 : failed + 1;
          if (fine) has = at;
          if (!fine || !has || (told && !isNewer(told, has))) told = null; // what was heard meanwhile can be in this answer already
          if (fine) connect();
          plan();
        }
      }
    })();
  }

  return {
    poll, plan,
    /** The page can be seen again. Several events say so, one after the other. */
    wake() {
      if (!visible()) return plan();
      if (line && now() - line.at >= (thin() ? THIN_SILENCE : SILENCE)) drop(); // the device slept
      notBefore = 0;
      if (line && fine) return;
      connect();
      poll();
    },
    /** The player touches the page while nobody answers: they want to know now, and not in a minute. */
    nudge() {
      if (!fine && !asking && timer !== null && due - now() > SLOW && now() - asked > NUDGE) void poll();
    },
    /** The network has changed. What was under way on the one before may never end. */
    renew() {
      drop();
      failed = 0;
      asking?.abort();
      asking = null;
      this.wake();
    },
    /** Nobody looks any more. What is on its way goes on. */
    sleep() {
      drop();
      if (busy()) return plan();
      asking?.abort();
      asking = null;
      rest();
    },
  };
}
