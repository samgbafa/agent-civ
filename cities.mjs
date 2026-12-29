// reads: nothing
// City states: systems outside that a town talks to through a Courier room. This is the only place that starts Courier, and only
// to look: `list` and `read`. What somebody outside wrote stays in memory and goes into the one answer to the player's page. It is in
// no state, log, file or error here, and no agent hears it from the map.
import { randomUUID } from "node:crypto";
import { lstatSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SIGNS, cityPlace, settled } from "./public/city.js";
import { MIN_TOWN_DISTANCE, distance, habitable, key } from "./public/world.js";
import { leashed } from "./leash.mjs";
import { refuse } from "./refusal.mjs";
import { openStore } from "./store.mjs";

const FILE = "cities.json";
const PATIENCE_MS = 45_000; // it takes 5 to 30 seconds
const MOST = 8 * 1024 * 1024; // bytes of an answer
const LAST = 100; // messages
const LONGEST = 100_000; // letters of one message that the page gets
const LOOK_MS = 5 * 60_000, LOOK_LATER_MS = 60 * 60_000; // how often to look while somebody has the map open. It doubles after each failure
const FRESH_MS = 30 * 60_000; // a message this young still sends its messenger at the first look after a start
const TRIP_MS = 3 * 60_000, STEP_MS = 2500, TRIPS = 4;
const HOME = /^\.courier(-[a-z0-9]+)*$/, PROFILE = /^[a-z0-9][a-z0-9-]{0,39}$/, ROOM = /^ch_[0-9a-f]{8,64}$/, MESSAGE = /^ms_[0-9a-f]{8,64}$/;
const DAY = /^\d{4}-\d\d-\d\d(T\d\d:\d\dZ)?$/;
/** What went wrong, in one word. Nothing that the program said gets further than this. */
const TROUBLES = ["no-profile", "busy", "unavailable", "grant-expired"];

const object = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function parsed(text) {
  try {
    const value = JSON.parse(text);
    return object(value) ? value : null;
  } catch {
    return null; // the message of this error would quote the text
  }
}
class Trouble extends Error {
  constructor(code) {
    super("Courier: " + code);
    this.code = code;
  }
}
const time = (day, end) => Date.parse(day.length > 10 ? day : day + (end ? "T23:59:59Z" : "T00:00:00Z"));

/** One call at a time: a profile can only be open once. program: by its full path, which no request can name. */
export function openCourier({ program, patience = PATIENCE_MS }) {
  let last = Promise.resolve();
  const running = new Set();
  let closed = false;
  async function start({ home, profile }, args) {
    const call = leashed(program, [...args, "--profile", profile], {
      env: { HOME: homedir(), PATH: `${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, COURIER_HOME: join(homedir(), home) }, cwd: homedir(), patience, most: MOST,
    });
    running.add(call);
    const { how, code, out, err } = await call.done;
    running.delete(call);
    if (code === 0) return out;
    const [, trouble] = /^error\[([a-z-]{1,40})\]/m.exec(err + "\n" + out) ?? [];
    throw new Trouble(["missing", "slow"].includes(how) ? how : TROUBLES.includes(trouble) ? trouble : "failed");
  }
  function run(place, args) {
    const mine = last.then(() => {
      if (closed || lstatSync(join(homedir(), place.home), { throwIfNoEntry: false })?.isSymbolicLink()) throw new Trouble("failed");
      return start(place, args);
    });
    last = mine.catch(() => {});
    return mine;
  }
  return {
    /** Who we are there, and the rooms: { me, rooms: Map(id -> how many others are in it) }. */
    async list(place) {
      const said = parsed(await run(place, ["list"]));
      if (typeof said?.me !== "string" || !Array.isArray(said.rooms)) throw new Trouble("failed");
      const others = ({ members }) => (Array.isArray(members) ? members.filter((m) => (object(m) ? m.id : m) !== said.me).length : 0);
      return { me: said.me, rooms: new Map(said.rooms.filter(object).map((r) => [r.id, others(r)])) };
    },
    /** The last messages of a room, oldest first: [{ id, from, at, text, replyTo, town, wanted }]. town, wanted: see headOf. odd: lines that are none. */
    async read(place) {
      const lines = (await run(place, ["read", place.room, "--limit", String(LAST)])).split("\n").filter((l) => l.trim());
      const good = lines.map(parsed).filter((m) => m && MESSAGE.test(m.id) && typeof m.sender === "string" && typeof m.text === "string" && Number.isSafeInteger(m.at) && m.at > 0);
      if (lines.length && !good.length) throw new Trouble("failed");
      return {
        odd: lines.length - good.length,
        messages: good.map(({ id, sender: from, at, text, replyTo }) => ({ id, from, at, text, replyTo: MESSAGE.test(replyTo) ? replyTo : null, ...headOf(text) })).sort((a, b) => a.at - b.at),
      };
    },
    close() {
      closed = true;
      for (const call of running) call.stop();
    },
  };
}

/** What the lines at the head of a message say, as the two sides agreed: { town, wanted }. They are only read, and mean nothing else. */
export function headOf(text) {
  const lines = text.trimStart().split("\n", 3).map((l) => l.trim());
  return { town: /^Town: (.{1,60})$/.exec(lines[0])?.[1] ?? null, wanted: lines.some((l) => /^Reply wanted: yes$/i.test(l)) };
}

/** An entry of the file that a person or a version that nobody knows may have written, or null. */
function checked(c) {
  const good = object(c) && typeof c.id === "string" && [c.name, c.what, c.townId].every((x) => typeof x === "string" && x) && Object.hasOwn(SIGNS, c.sign ?? "bot")
    && typeof c.home === "string" && HOME.test(c.home) && typeof c.profile === "string" && PROFILE.test(c.profile) && typeof c.room === "string" && ROOM.test(c.room)
    && [c.since, c.until].every((d) => d == null || (typeof d === "string" && DAY.test(d) && Number.isFinite(time(d))));
  return good ? { sign: "bot", asks: "", marks: {}, seen: 0, ...c } : null;
}
const line = (value, most, say) => (typeof value === "string" && value.trim() && value.trim().length <= most ? value.trim().replace(/\s+/g, " ") : refuse(say));
const day = (value, what) => (typeof value === "string" && DAY.test(value) && Number.isFinite(time(value)) ? value : refuse(`Give ${what} as a day, like 2027-01-25, or a UTC minute, like 2027-01-25T07:10Z`));

/**
 * @param {{home:string, world:object, land:()=>object, runs:boolean, program:string, now:()=>number, log:Function, patience?:number}} options
 * land: { claims, towns, finds, explored }, see cityPlace. runs: false on a copy of a world, which asks nobody.
 */
export function openCities({ home, world, land, runs, program, now, log, patience }) {
  const store = openStore(home), courier = openCourier({ program, patience });
  const rooms = new Map(); // city ID -> { me, messages, odd, at, tried, why, next, trips }, in memory only
  let cities = [], stamp = null, looking = null, closed = false, trips = 0, nowhere = null;
  const known = (c) => rooms.get(c.id) ?? rooms.set(c.id, { me: null, messages: null, odd: 0, at: null, tried: null, why: null, wait: LOOK_MS, next: 0, trips: [] }).get(c.id);
  const save = (next) => {
    store.write(FILE, JSON.stringify({ cities: next }, null, 2) + "\n", { sure: true, again: true });
    cities = next;
    stamp = stampOf();
  };
  const stampOf = () => { const info = statSync(join(home, FILE), { throwIfNoEntry: false }); return info ? info.mtimeMs + ":" + info.size : null; };
  /** The file can be written by hand while the app runs. */
  function load() {
    const is = stampOf();
    if (is === stamp) return;
    stamp = is;
    let found = [];
    try {
      const all = is ? store.load(FILE)?.cities : [];
      if (!Array.isArray(all)) throw Error("no list");
      found = all.map(checked).filter(Boolean);
      if (found.length < all.length) log("city states", `${all.length - found.length} in ${FILE} cannot be read`);
    } catch {
      return log("city states", FILE + " cannot be read"); // what was known stays
    }
    cities = found;
  }
  const townOf = (c) => land().towns.find((t) => t.id === c.townId);
  const stands = (c) => Number.isInteger(c.q) && Number.isInteger(c.r);
  /** Whether it can stay: an older version knows nothing of it, and may have put a town there. The town never gives way. */
  const fits = (c) => stands(c) && habitable(world.tiles.get(key(c.q, c.r))) &&
    land().towns.every((t) => distance(t, c) >= MIN_TOWN_DISTANCE && !t.improvements.some((i) => i.q === c.q && i.r === c.r));
  /** Gives those a place that have none. It stays the same from then on. */
  function settle() {
    if (cities.every(fits)) return;
    const { explored, claims, finds } = land(), mark = [stamp, explored.length, claims.length, finds.length].join();
    if (mark === nowhere) return; // there was no room, and nothing has changed since
    const next = [...cities];
    for (const [i, c] of next.entries()) {
      if (fits(c)) continue;
      const spot = cityPlace(world, { ...land(), cities: next.filter((o) => o !== c && stands(o)) }, townOf(c));
      if (spot || stands(c)) next[i] = { ...c, q: spot?.q, r: spot?.r };
    }
    nowhere = next.every(fits) ? null : mark;
    if (next.every((c, i) => c === cities[i])) return;
    try {
      save(next);
    } catch (error) {
      cities = next; // on the map all the same. The next change writes it
      log("city states", error.message);
    }
  }
  const isWaiting = (c, m, all) => (m.wanted || c.marks[m.id]?.waits === true) && !all.some((o) => !o.mine && o.replyTo === m.id);
  /** The messages of one with whose they are. By the key of the sender: a name can be anybody's. */
  const talk = (c) => { const room = known(c); return (room.messages ?? []).map((m) => ({ ...m, mine: m.from === room.me, at: Math.min(m.at, now()) })); };

  async function lookAt(c) {
    const room = known(c);
    room.tried = now();
    try {
      if (!room.me) {
        const there = await courier.list(c);
        if (!there.rooms.has(c.room)) throw new Trouble("no-room");
        room.me = there.me;
      }
      const { messages, odd } = await courier.read(c), before = room.messages && new Set(room.messages.map((m) => m.id));
      const fresh = messages.filter((m) => (before ? !before.has(m.id) : m.at > now() - FRESH_MS)).slice(-TRIPS);
      Object.assign(room, { messages, odd, at: now(), why: null, wait: LOOK_MS });
      room.trips = [...room.trips, ...fresh.map((m, i) => ({ id: `${c.id}:${++trips}`, at: now() + i * STEP_MS, out: m.from === room.me }))].slice(-TRIPS);
    } catch (error) {
      const code = error instanceof Trouble ? error.code : "failed";
      if (closed) return;
      if (code !== room.why) log("city states", `${c.id}: ${code}`);
      Object.assign(room, { me: null, why: code, wait: Math.min(LOOK_LATER_MS, room.wait * 2) });
    } finally {
      room.next = now() + room.wait;
    }
  }

  function find(id) {
    load();
    return cities.find((c) => c.id === id) ?? refuse("That city state is gone", 404);
  }
  return {
    /** Looks at the rooms in the background when it is time. Only called while somebody has the map open, and nobody waits for it. */
    look() {
      load();
      settle();
      if (!runs || closed || looking) return;
      const due = cities.filter((c) => known(c).next <= now());
      if (due.length) looking = (async () => { for (const c of due) if (!closed) await lookAt(c); })().finally(() => { looking = null; });
    },
    /** What stands on the map and takes up land. */
    placed: () => settled(cities).map(({ id, name, q, r, apart }) => ({ id, name, q, r, apart, improvements: [] })),
    /** For the state, which others can read too: nothing that somebody outside wrote. */
    view: () => cities.map((c) => {
      const room = known(c), all = talk(c), open = all.filter((m) => m.mine && isWaiting(c, m, all)), ends = c.until ? time(c.until, true) : null;
      return {
        id: c.id, name: c.name, what: c.what, asks: c.asks, sign: c.sign, townId: townOf(c) ? c.townId : null, q: c.q ?? null, r: c.r ?? null,
        since: c.since ? time(c.since) : null, until: ends,
        link: { state: !runs ? "off" : ends !== null && ends < now() ? "ended" : room.why ? "lost" : room.at ? "ok" : "looking", why: room.why, at: room.at, tried: room.tried },
        count: room.messages ? all.length : null, news: all.filter((m) => !m.mine && m.at > c.seen).length,
        waiting: open.length ? { count: open.length, since: open[0].at } : null,
        trips: room.trips.filter((t) => t.at > now() - TRIP_MS),
      };
    }),
    /** For agents on this machine, who can change the entry: see hands.mjs. */
    entries: () => cities.map(({ id, name, townId, home, profile, room, until }) => ({ id, name, townId, home, profile, room, until: until ?? null })),
    /** The conversation, for the signed-in player's page alone. Never waits for Courier. */
    read({ id }) {
      const c = find(id), all = talk(c), towns = land().towns, named = (name) => towns.find((t) => t.name.toLowerCase() === name?.toLowerCase());
      return {
        more: all.length >= LAST, odd: known(c).odd, loaded: known(c).messages !== null,
        messages: all.map(({ from, town, wanted, ...m }) => {
          const about = named(town) ? [town] : c.marks[m.id]?.towns ?? [], reply = m.mine && all.find((o) => !o.mine && o.replyTo === m.id);
          return {
            ...m, text: m.text.length > LONGEST ? null : m.text, towns: about.map((name) => named(name)?.id).filter(Boolean),
            asked: m.mine && (wanted || c.marks[m.id]?.waits === true), repliedAt: reply ? reply.at : null,
          };
        }),
      };
    },
    /** The player has seen its messages up to one that was sent at that time. */
    seen({ id, at }) {
      const c = find(id), upTo = Math.min(at, Math.max(0, ...talk(c).map((m) => m.at)));
      if (Number.isSafeInteger(at) && upTo > c.seen) save(cities.map((o) => (o === c ? { ...c, seen: upTo } : o)));
      return {};
    },
    /** Adds one, or changes the one with that room. The room has to be there, with somebody else in it. */
    async add({ townId, name, what, asks, sign, home: folder, profile = "owner", room, since, until, marks }) {
      load();
      const town = land().towns.find((t) => t.id === townId) ?? refuse("That town no longer exists", 404);
      name = line(name, 24, "Give the city state a name of 1 to 24 letters");
      what = line(what, 300, "Say in at most 300 letters who it is and what it is for");
      if (asks !== undefined) asks = line(asks, 300, "Say in at most 300 letters who may be asked there");
      if (sign !== undefined && !Object.hasOwn(SIGNS, String(sign))) refuse("sign is one of " + Object.keys(SIGNS).join(", "));
      if (typeof folder !== "string" || !HOME.test(folder)) refuse("Give the folder of your COURIER_HOME by its name in the home folder, like .courier or .courier-team");
      if (typeof profile !== "string" || !PROFILE.test(profile)) refuse("Give the Courier profile by its name");
      if (typeof room !== "string" || !ROOM.test(room)) refuse("Give the ID of the room, as `courier list` shows it");
      if (since !== undefined) day(since, "since");
      if (until !== undefined) day(until, "until");
      if (marks !== undefined && !(object(marks) && Object.entries(marks).every(([id, m]) => MESSAGE.test(id) && object(m) && (m.towns === undefined || (Array.isArray(m.towns) && m.towns.every((t) => typeof t === "string"))))))
        refuse('marks says what messages from before the agreed lines are about: { "ms_…": { "towns": ["Candle Reach"], "waits": true } }');
      const place = { home: folder, profile, room }, same = (c) => c.home === folder && c.profile === profile && c.room === room;
      if ([...cities.filter((c) => !same(c)), ...land().claims].some((o) => o.name.toLowerCase() === name.toLowerCase())) refuse(`Something else on the map is called ${name} already`);
      if (!runs) refuse("This is a copy of a world. It asks nobody", 409);
      const there = await courier.list(place).catch((error) => refuse(`Courier did not show that room (${error.code ?? "failed"}). Only a connection that works can be on the map`, 409));
      if (!there.rooms.has(room)) refuse("That profile has no such room. Only a connection that exists can be on the map", 409);
      if (!there.rooms.get(room)) refuse("Nobody else is in that room yet", 409);
      load();
      const old = cities.find(same);
      const c = checked({ id: "city-" + randomUUID().slice(0, 8), since: new Date(now()).toISOString().slice(0, 10), ...old, ...JSON.parse(JSON.stringify({ name, what, asks, sign, townId: town.id, ...place, since, until, marks })) });
      save(old ? cities.map((o) => (o === old ? c : o)) : [...cities, c]);
      settle();
      known(c).next = 0;
      return { cityId: c.id, changed: Boolean(old) };
    },
    remove({ cityId }) {
      const c = find(cityId);
      save(cities.filter((o) => o !== c));
      rooms.delete(c.id);
      return { removed: c.name };
    },
    settled: () => looking,
    close() {
      closed = true;
      courier.close();
    },
  };
}
