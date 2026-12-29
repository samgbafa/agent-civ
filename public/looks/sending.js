// Hands the player's choices to their governor, as a message like any other. It goes through the app's own outbox and is kept
// where the app keeps its messages, under the same ID. So when this page is closed too early, the app sends it when it is open next.
import { createOutbox } from "../hud/outbox.js";

const PATIENCE = 20_000;

/** The browser's storage, but only what this page has written there: the app's other messages are none of its business. */
export function ownShelf(area, isMine) {
  const mine = (key) => isMine(key.slice(key.lastIndexOf(":") + 1));
  return {
    get(key) { try { return mine(key) ? JSON.parse(area.getItem(key)) : null; } catch { return null; } },
    set(key, value) { area.setItem(key, JSON.stringify(value)); },
    remove(key) { if (mine(key)) area.removeItem(key); },
    keys: (prefix) => Object.keys(area).filter((key) => key.startsWith(prefix) && mine(key)),
    safe: (key) => area.getItem(key) !== null,
  };
}

async function answerOf(response) {
  const data = (response.headers.get("content-type") ?? "").includes("json") ? await response.json() : null;
  if (!response.ok) throw Object.assign(Error(typeof data === "string" ? data : `The server could not do that (${response.status})`), { status: response.status });
  return data;
}
const post = async (path, body) => answerOf(await fetch("/api/" + path, { method: "POST", headers: { "Content-Type": "application/json", "X-Civ-Map": "huge" }, body: JSON.stringify(body), signal: AbortSignal.timeout(PATIENCE) }));

/** The town and its governor, or null when this map has no such town. */
export async function findTown(request = fetch) {
  const state = await answerOf(await request("/api/state?packed&trades=omit", { signal: AbortSignal.timeout(PATIENCE) }));
  const town = state.looksTown && state.towns.find((t) => t.id === state.looksTown && t.governor?.id);
  return town ? { state, town } : null;
}

/**
 * @param {{ area?: Storage, send?: Function, changed: (state: "waiting"|"arrived"|"refused", why?: string) => void }} options
 * Returns { write(text, found), look(id) }: write puts a message into the outbox and starts sending it. Its ID comes back.
 */
export function createSending({ area = localStorage, send = post, changed }) {
  const mine = new Set();
  let id = null;
  const keep = ownShelf(area, (it) => mine.has(it) || it === id);
  function tell() {
    const m = id && outbox.all().find((it) => it.id === id);
    if (!id) return;
    if (!m) changed("arrived");
    else if (m.state === "waiting") changed("waiting", m.trouble);
    else changed("refused", m.reason);
  }
  const outbox = createOutbox({ keep: { ...keep, set(key, value) { mine.add(value.id); keep.set(key, value); } }, post: send, changed: () => tell(), late() {}, fill: () => null });
  let timer = null;
  /** Goes on trying while the page is open, as the app does. */
  function again() {
    clearTimeout(timer);
    if (!outbox.waiting()) return;
    timer = setTimeout(() => outbox.pump().then(again), 8000);
    timer.unref?.(); // only node has that, in the tests
  }
  return {
    write(text, { state, town }) {
      outbox.meet({ decisions: [], messages: [], ...state });
      if (id && outbox.all().some((m) => m.state !== "waiting")) void outbox.drop(id); // the one before was not taken, and this one stands in for it
      ({ id } = outbox.write("send", { agentId: town.governor.id, prompt: text }, { to: town.governor.id, name: town.governor.name, town: town.id, answers: null }));
      again();
      return id;
    },
    pump: () => outbox.pump(),
    /** What became of one from an earlier visit. */
    look(earlier) {
      id = earlier;
      tell();
    },
  };
}
