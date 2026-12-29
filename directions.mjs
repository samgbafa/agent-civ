// reads: nothing
// What the chancellor directs others to do. Each direction has a number and is in the world before anything leaves. The messages then
// deliver it to each receiver under an ID of its own, so a restart in between repeats nothing and forgets nobody. docs/CONTRACT.md,
// "The chancellor", has what makes one real, and why it settles no card.
import { OFFICE, directionText, plain, readDirection } from "./chancellor.mjs";
import { sameness } from "./decisions.mjs";
import { limitOf } from "./limits.mjs";
import { refuse } from "./refusal.mjs";
import { isShown, stopOf } from "./public/hud/said.js";
import { digest, shorten } from "./text.mjs";

const FIELDS = ["to", "text"];
const GROUPS = { governors: ["town"], advisors: ["advisor"], all: ["town", "advisor"] };
const MAX_TEXT = 7000; // with what the map puts around it, a page still shows all of it
const MAX_KEPT = 200;
const MAX_REPLY = 2000;
const HOUR = 3_600_000;
const MAX_WAKES = 10; // that he and one other may wake each other within an hour, without a word from the player
const AGAIN_MS = 3_600_000; // the same words to the same receivers within this time are one direction: he may not have heard that it was taken
/** What became of it for one receiver. Everything else is under way. */
const SETTLED = ["delivered", "refused", "unsure", "dropped"];

export const DIRECT = {
  direct: {
    fields: "to text",
    example: { to: ["Keystone", "Quill"], text: "Candle Reach changes the login next week. Keep your release until they are done, and tell me if that costs you a deadline." },
  },
};
export const isDirecting = (action) => ["direct", "direction"].includes(action);

/** The call about a direction that did not arrive. */
export const lostCall = (c, d, t) => `direction:${c.founded}:${d.n}:${t.id}`;

/**
 * options: what it shares with game.mjs. office: the office, or null. people: everybody he can direct: [{ id, kind, names, agent }]. accept, fate, told,
 * arrivedAt, drop: the messages. noteId: names a message that the app writes, and not the player. leaveOut: takes the cards out of what an agent said.
 * prove: see proof.mjs. acked: whether the player has seen that call.
 */
export function openDirections({ office, people, prove, acked, now, log, save, trySave, accept, fate, told, arrivedAt, drop, noteId, leaveOut }) {
  const all = () => office()?.directions ?? [];
  const underWay = (t) => !SETTLED.includes(t.state);

  /** Whom these names mean, each once. Refused as a whole, so that nobody has to wonder who was told. */
  function resolve(to) {
    const names = typeof to === "string" ? [to] : to, there = people();
    if (!Array.isArray(names) || !names.length || names.length > 100 || names.some((n) => typeof n !== "string" || !n.trim())) refuse('Say in "to" whom it is for: names, or "governors", "advisors" or "all"');
    const found = new Map(), away = [], isHere = (p) => p.agent.id && p.agent.status !== "gone";
    for (const name of names) {
      const kinds = Object.hasOwn(GROUPS, sameness(name)) && GROUPS[sameness(name)];
      if (kinds) {
        for (const p of there.filter((p) => kinds.includes(p.kind))) isHere(p) ? found.set(p.id, p) : away.push(p);
        continue;
      }
      const meant = there.filter((p) => p.names.some((n) => n && sameness(n) === sameness(name)));
      if (!meant.length) refuse(`Nobody here is called "${shorten(name.trim(), 60)}". Nothing was sent. See who is there with: node civ.mjs state realm`, 404);
      if (meant.length > 1) refuse(`"${shorten(name.trim(), 60)}" can mean ${meant.map((p) => `${p.agent.name} (${p.id})`).join(" or ")}. Use the ID. Nothing was sent`, 409);
      if (!isHere(meant[0])) refuse(`${meant[0].agent.name} is not there now. Nothing was sent`, 409);
      found.set(meant[0].id, meant[0]);
    }
    if (!found.size) refuse("Nobody of those is there now. Nothing was sent", 409);
    return { found: [...found.values()], away };
  }

  /** When the player last wrote to him or to that one. */
  const lastWord = (c, agent) => Math.max(c.governor.playerAt ?? 0, agent.playerAt ?? 0);
  /** Whether he and that one have woken each other so often that the next direction waits. */
  function isBraked(id, agent) {
    const c = office(), since = Math.max(now() - HOUR, lastWord(c, agent));
    return all().flatMap((d) => d.to.filter((t) => t.id === id && t.taken && (t.takenAt ?? d.at) > since)).length + (c.letters ?? []).filter((l) => l.id === id && l.at > since).length >= MAX_WAKES;
  }
  /** The same, and notes since when, because the player hears of it once each time it begins. */
  function tooOften(id, agent, name) {
    const c = office(), braked = isBraked(id, agent), { [id]: known, ...others } = c.brakes ?? {};
    if (braked !== Boolean(known)) c.brakes = braked ? { ...others, [id]: { at: now(), name } } : others;
    return braked;
  }

  /** Hands on what has not been handed on, and notes what became of the rest. */
  function post() {
    const c = office();
    if (!c || c.leaving) return;
    let changed = false;
    const { brakes } = c, note = (t, more) => { Object.assign(t, more); changed = true; };
    for (const d of all()) for (const t of d.to) if (underWay(t)) {
      const state = fate(t.messageId);
      if (state === undefined && t.taken) note(t, { state: "unsure", why: "the app lost its list of messages" });
      else if (state === "delivered") note(t, { state, at: arrivedAt(t.messageId) ?? now(), why: null });
      else if (SETTLED.includes(state)) note(t, { state, why: told(t.messageId)?.reason ?? null });
      else if (state === undefined) {
        const p = people().find((p) => p.id === t.id);
        if (!p) note(t, { state: "refused", why: "is not in the realm any more" });
        else if (!p.agent.id || p.agent.status === "gone") t.why = "is not there now";
        else if (p.agent.limit?.on) t.why = "stands at a usage limit"; // it would be woken in vain
        else if (tooOften(p.id, p.agent, p.agent.name)) t.why = `and the chancellor have woken each other ${MAX_WAKES} times within an hour, so it waits until the player has written to one of them, or for a while`;
        else try {
          accept({ messageId: t.messageId, answers: null, agentId: p.agent.id, note: { as: c.governor.id, text: textOf(d, t, c), direction: d.n } });
          note(t, { taken: true, takenAt: now(), agentId: p.agent.id, why: null });
        } catch (error) {
          t.why = error.message;
          log("direction", error.message);
        }
      }
    }
    if (changed || brakes !== c.brakes) trySave();
  }
  const textOf = (d, t, c) => directionText({ n: d.n, name: d.by, text: d.text, heir: c.governor.name === d.by ? null : c.governor.name, advises: t.kind === "advisor" });

  /**
   * The direction that a message brought to this agent, when the map delivered it: { d, t }, or undefined. from: who sent it, as Paseo says. Its
   * number, its receiver and every word have to be what the map wrote down, so nobody can put on the name of a real one.
   */
  function broughtBy({ mark, from, text }, to, isHis) {
    if (!mark || !isHis(from)) return;
    const words = readDirection(text);
    for (const d of all()) for (const t of d.to) if (t.messageId === mark)
      return words?.n === d.n && words.text === plain(d.text) && [t.agentId, people().find((p) => p.id === t.id)?.agent.id].includes(to) ? { d, t } : undefined;
  }
  const find = (n) => all().find((d) => d.n === n);
  const agoOf = (t) => ({ to: t.name, state: t.state, ...(t.at && { at: t.at }), ...(t.why && { why: t.why }), ...(t.reply && { answer: t.reply.text, answeredAt: t.reply.at }) });

  return {
    all, post, broughtBy,
    /** How the text of one that waits stands now, for `plans.send`: { as, text }. Null when the office has ended, so that it does not go out. */
    asNow({ direction }, messageId) {
      const c = office(), d = c && !c.leaving && find(direction), t = d && d.to.find((t) => t.messageId === messageId);
      return t ? { as: c.governor.id, text: textOf(d, t, c) } : null;
    },
    /**
     * One command of the chancellor. body: the JSON as the command got it, letter for letter, because these letters have to stand in his conversation.
     * agent, by: who says to be calling. That only spares others the look: who he is does not depend on it.
     */
    async give({ body: json, agent, by }) {
      const c = office(), id = c?.governor.id;
      if (!id) refuse("There is no chancellor, so nobody can give a direction", 403);
      if ([agent, by].some((it) => it && it !== id)) refuse("Only the chancellor gives directions. Write to a governor with send_agent_prompt instead", 403);
      if (c.leaving || c.handover) refuse("The office is changing hands. Nothing was sent", 409);
      if (typeof json !== "string") refuse("Send the JSON as it stands in the command");
      let body;
      try { body = JSON.parse(json); } catch { refuse("Give a JSON object"); }
      if (!body || typeof body !== "object" || Array.isArray(body)) refuse("Give a JSON object");
      const odd = Object.keys(body).find((key) => !FIELDS.includes(key));
      if (odd !== undefined) refuse(`direct has no field ${JSON.stringify(odd)}`);
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.includes("\0")) refuse('Write in "text" what you want');
      if (text.length > MAX_TEXT) refuse(`Keep it under ${MAX_TEXT} characters. Name a file for the rest`);
      const { found, away } = resolve(body.to), isSpent = (call) => Boolean(c.calls?.some((it) => it.id === call));
      const call = await prove(id, "direct", json, { whose: "the chancellor's", example: JSON.stringify(DIRECT.direct.example), spent: isSpent });
      if (office() !== c || c.leaving || c.handover || c.governor.id !== id) refuse("The office is changing hands. Nothing was sent", 409);
      const ids = found.map((p) => p.id).sort().join(), known = all().findLast((d) => d.text === text && now() - d.at < AGAIN_MS && d.to.map((t) => t.id).sort().join() === ids);
      const missing = away.length ? ` Not there, so not told: ${away.map((p) => p.agent.name).join(", ")}.` : "";
      // One call gives one direction. Whoever repeats it word for word while it runs changes nothing.
      const given = c.calls?.find((it) => it.id === call)?.n ?? known?.n;
      if (given) {
        // Even a call that merely repeated recent words is spent, also after that direction leaves the short history.
        if (!isSpent(call)) {
          const before = c.calls;
          c.calls = [...(before ?? []), { id: call, n: given }];
          try { save({ sure: true }); } catch (error) { c.calls = before; throw error; }
        }
        return { summary: `You have given this already, as number ${given}. It is not sent twice.` };
      }
      const n = (c.directed ?? 0) + 1, before = c.directions;
      const d = {
        n, at: now(), by: c.governor.name, text,
        to: found.map((p) => ({ id: p.id, kind: p.kind, name: p.agent.name, town: p.town ?? null, messageId: noteId(OFFICE, String(c.founded), String(n), p.id), state: "waiting" })),
      };
      const { calls } = c;
      Object.assign(c, { directed: n, directions: [...before, d].slice(-MAX_KEPT), calls: [...(calls ?? []), { id: call, n }] });
      try {
        save({ sure: true });
      } catch (error) {
        Object.assign(c, { directed: n - 1, directions: before, calls });
        throw error;
      }
      post();
      const waits = d.to.filter((t) => t.why);
      return { summary: `Direction ${n} is on its way to ${d.to.map((t) => t.name).join(", ")}.${waits.length ? ` Later: ${waits.map((t) => `${t.name} (${t.why})`).join(", ")}.` : ""}${missing} The answers will be in "state realm". Don't wait for them.` };
    },
    /** For anybody on this machine who wants to know whether a direction is real, and for the chancellor: what was given, and what came back. */
    show(n) {
      const d = find(Number(n)) ?? refuse(`The chancellor has given no direction with the number ${shorten(String(n), 20)}`, 404);
      return { number: d.n, from: d.by, at: new Date(d.at).toISOString(), text: d.text, to: d.to.map(agoOf).map((t) => ({ ...t, ...(t.at && { at: new Date(t.at).toISOString() }), ...(t.answeredAt && { answeredAt: new Date(t.answeredAt).toISOString() }) })) };
    },
    /** All that are kept, newest first, for the player: whole words, and what came of each. */
    list: () => all().toReversed().map(({ n, at, by, text, to }) => ({ n, at, by, text, to: to.map((t) => ({ id: t.id, name: t.name, town: t.town, ...agoOf(t) })) })),
    /** What the state says of them: how many there are, and a sign that changes when `list` does. */
    sum: () => ({ count: all().length, sign: digest(JSON.stringify(all().map((d) => [d.n, d.to.map((t) => [t.state, t.why, t.reply?.at])]))) }),
    /** Notes what a receiver said at the end of the turn that a direction began. It is his answer, and wakes nobody. messages: with those of other agents. */
    heard(agentId, messages, at) {
      for (const d of all()) for (const t of d.to) if (!t.reply) {
        const came = messages.find((m) => m.role === "user" && m.mark === t.messageId);
        const words = came && messages.findLast((m) => m.role === "assistant" && m.turn === came.turn && isShown(m.text));
        if (!words || stopOf(words.text) || limitOf(words.text)) continue;
        const { text, cards } = leaveOut(words.text);
        t.reply = { at, text: shorten([text.trim(), ...cards.map((c) => `(A card for the player: ${c.title})`)].filter(Boolean).join("\n"), MAX_REPLY), agentId };
      }
    },
    /** Directions that surely did not arrive, or nobody knows: { d, t }, for the player to hear. */
    lost: () => all().flatMap((d) => d.to.filter((t) => ["refused", "unsure"].includes(t.state)).map((t) => ({ d, t }))),
    /** He and that one wrote to each other without the map, which wakes them as well. id: a town's or an advisor's. */
    letter(id, at) {
      const c = office(), p = people().find((p) => p.id === id);
      // Only ten per pair can affect the brake. Keep those, without letting traffic with others evict them.
      const counts = new Map();
      c.letters = [...(c.letters ?? []), { id, at }].filter((l) => l.at > now() - HOUR).toReversed()
        .filter((l) => { const n = (counts.get(l.id) ?? 0) + 1; counts.set(l.id, n); return n <= MAX_WAKES; }).toReversed();
      if (p) tooOften(id, p.agent, p.agent.name);
    },
    /** Those with whom it goes back and forth too often right now, and since when: [{ id, name, at }]. */
    brakes: () => Object.entries(office()?.brakes ?? {}).map(([id, it]) => ({ id, ...it })).filter((it) => isBraked(it.id, people().find((p) => p.id === it.id)?.agent ?? {})),
    /**
     * Takes back what has not left yet, when the office ends, and says what the player has to hear: [{ by, n, to, text, unsure?, leaving? }]. unsure: nobody
     * knows whether it arrived. leaving: the ID of a message that was just on its way. `follow` tells what became of it.
     */
    takeBack() {
      const c = office(), left = [];
      for (const d of all()) for (const t of d.to) if (!["delivered", "dropped"].includes(t.state)) {
        if (!underWay(t) && acked("error:" + lostCall(c, d, t))) continue; // the player knows
        const state = !underWay(t) ? t.state : fate(t.messageId) === undefined ? (t.taken ? "unsure" : "dropped") : drop(t.messageId).state;
        if (state === "delivered") continue;
        left.push({ by: d.by, n: d.n, to: t.name, text: shorten(d.text, 300), ...(state === "unsure" ? { unsure: true } : ["sending", "checking"].includes(state) && { leaving: t.messageId }) });
      }
      return left;
    },
    /** The same after a while, for what was just on its way. ended: `world.officeEnded`. Null when nothing is left to tell. */
    follow(ended) {
      if (!ended?.left.some((l) => l.leaving)) return ended;
      const left = ended.left.flatMap(({ leaving, ...l }) => {
        const state = leaving && fate(leaving);
        if (!leaving || state === "dropped") return [l];
        if (state === "delivered") return [];
        if (state === undefined || state === "unsure") return [{ ...l, unsure: true }];
        return ["refused", "old"].includes(state) ? (drop(leaving), [l]) : [{ ...l, leaving }];
      });
      return left.length ? { ...ended, left } : null;
    },
  };
}
