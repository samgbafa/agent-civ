// Several devices of one player, with everything that can go wrong on the way: replies that are lost or late, a page that is
// reloaded or closed, no line for a while, two tabs, a server that restarts. Used by drafts-sync.test.mjs.
import { openDrafts } from "./drafts.mjs";
import { createDraftSync } from "./public/hud/draft-sync.js";
import { plain, same } from "./public/hud/unite.js";

/** The same numbers in the same order for the same seed. */
export function dice(seed) {
  let a = seed * 0x9e3779b9;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
export function lab({ dir, roll = () => 99 }) {
  const events = [], owner = "0xabc", devices = [];
  let clock = 1e6, count = 0, server = openDrafts({ dir, now: () => clock });
  const at = (ms, fn) => { const e = { at: clock + ms, n: count++, fn }; events.push(e); return e; };
  const settle = () => new Promise(setImmediate);
  const world = {
    devices, both: 0, broken: false,
    get clock() { return clock; },
    restart() { server = openDrafts({ dir, now: () => clock }); },
    /** storage outlives a reload, and two tabs share one. */
    open(storage = { drafts: {}, memory: null }) {
      const page = { storage, online: true, busy: new Set(), closed: false };
      const text = () => JSON.stringify(storage.memory);
      page.sync = createDraftSync({
        ids: () => Object.keys(storage.drafts), read: (id) => plain(storage.drafts[id]),
        write(id, value, both) {
          world.both += both;
          if (value) storage.drafts[id] = structuredClone(value);
          else delete storage.drafts[id];
          page.sync.changed();
        },
        isBusy: (id) => page.busy.has(id), newId: () => "op-" + String(count++).padStart(8, "0"), now: () => clock,
        memory: { get: () => JSON.parse(text()), set: (state) => { storage.memory = structuredClone(state); } },
        later: (fn, ms) => at(ms, () => page.closed || fn()), cancel: (e) => { const i = events.indexOf(e); if (i >= 0) events.splice(i, 1); },
        ask: (body) => new Promise((done, fail) => {
          const sent = JSON.parse(JSON.stringify(body)), luck = world.broken ? roll(100) : 99, there = 20 + (world.broken ? roll(3000) : 0), back = 20 + (world.broken ? roll(3000) : 0);
          if (!page.online || luck < 15) return at(there, () => fail(Error("lost on the way there")));
          at(there, () => {
            let answer;
            try { answer = JSON.parse(JSON.stringify(server.sync(owner, sent))); } catch (error) { return at(back, () => fail(error)); }
            world.tell();
            at(back, () => (page.closed ? 0 : luck < 30 || !page.online ? fail(Error("lost on the way back")) : done(answer)));
          });
        }),
      });
      page.hear = () => page.online && !page.closed && page.sync.hear(server.mark(owner));
      page.set = (id, value) => {
        if (value) storage.drafts[id] = value;
        else delete storage.drafts[id];
        page.sync.changed();
      };
      devices.push(page);
      page.hear();
      return page;
    },
    close(page) {
      page.closed = true;
      devices.splice(devices.indexOf(page), 1);
    },
    tell() { for (const page of [...devices]) at(world.broken ? roll(2000) : 5, page.hear); },
    /** Lets time go by. */
    async pass(ms) {
      const end = clock + ms;
      await settle();
      while (true) {
        events.sort((a, b) => a.at - b.at || a.n - b.n);
        if (!events.length || events[0].at > end) break;
        const e = events.shift();
        clock = Math.max(clock, e.at);
        e.fn();
        await settle();
      }
      clock = end;
    },
    /** Everything works again, and all have time to agree. */
    async calm() {
      world.broken = false;
      for (const page of devices) { page.online = true; page.busy.clear(); page.hear(); }
      await world.pass(200_000);
      world.tell();
      await world.pass(60_000);
    },
    agree() {
      const all = (page) => plain(Object.fromEntries(Object.entries(page.storage.drafts).map(([id, draft]) => [id, plain(draft)])));
      return devices.every((page) => same(all(page), all(devices[0])));
    },
  };
  return world;
}
