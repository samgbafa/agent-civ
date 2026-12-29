// The part of a conversation before its last messages. It comes a page at a time, when the player goes up to it. The last
// messages are read again and again, and what drops out of them goes on here, so that nothing is missing in between.

/**
 * @param {(before:string)=>Promise<{messages:object[], before:string|null, whole?:boolean}>} ask
 * @param {{messages:object[], before:string|null|undefined, whole?:boolean}} [kept] what `keep` gave
 */
export function createPast(ask, kept) {
  let { messages, before, whole } = kept ?? { messages: [], before: undefined, whole: undefined }; // before: undefined while nothing was asked for, null at the end
  let turn = 0, asking = false, trouble = null;
  const past = {
    get messages() { return messages; },
    get asking() { return asking; },
    get trouble() { return trouble; },
    /** "begins" at the first message there ever was, "cut" where nothing older is known, or null when there may be more. */
    get end() { return before !== null ? null : whole ? "begins" : "cut"; },
    /**
     * The last messages have come in again: `was` were here before. False when they no longer meet what is here, because too
     * much was said meanwhile. Then the player keeps what they are reading until they leave it: see `leave`.
     */
    meet(was, now) {
      if (!asking && !messages.length && before === undefined) return true;
      const all = [...messages, ...was], at = all.findIndex((m) => m.key === now[0]?.key);
      if (at < 0) return false;
      if (at !== messages.length) messages = all.slice(0, at);
      return true;
    },
    /** Forgets all of it. It can be asked for again. */
    leave() {
      turn++;
      asking = false;
      messages = [];
      trouble = null;
      before = whole = undefined;
    },
    /**
     * Asks for the page before what is here. last: the last messages, as they are now. ready: resolves when it may be put in,
     * or at once. Resolves to whether something came.
     */
    async more(last, ready = () => {}) {
      if (asking || before === null || !last.length) return false;
      const mine = turn;
      asking = true;
      trouble = null;
      let got = null;
      try {
        const oldest = () => (messages[0] ?? last[0]).key;
        try {
          got = await ask(before ?? oldest());
        } catch (e) {
          if (e.status !== 409 || before === undefined) throw e;
          got = await ask(oldest()); // Paseo has put it in order anew. The message is still there
        }
        await ready();
      } catch (e) {
        got = null;
        if (mine === turn) trouble = e.message;
      }
      if (mine !== turn) return false;
      asking = false;
      if (!got) return false;
      const here = new Set([...messages, ...last].map((m) => m.key)), fresh = got.messages.filter((m) => !here.has(m.key));
      messages = [...fresh, ...messages];
      ({ before, whole } = got);
      return fresh.length > 0;
    },
    keep: () => (messages.length ? { messages, before, whole } : undefined),
  };
  return past;
}
