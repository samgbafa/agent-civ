// Plays the server's part with recordings for /?demo, in memory. The speech itself is turned into text by the real one.
import { transcribe } from "./link.js";
import { BYTES, RATE } from "/wav.js";
import { certain, holds } from "/words.js";

export function demoVoice() {
  const all = new Map();
  const view = ({ parts, ...r }) => ({ ...r, arriving: false, done: r.text !== null, share: Number(r.text !== null), text: r.text ?? "", partly: null });
  const progress = ({ size, whole }) => ({ received: size, whole });
  async function read(r) {
    Object.assign(r, { writing: true, trouble: null });
    try {
      r.text = await transcribe(new Blob(r.parts));
    } catch (e) {
      r.trouble = e.message.replace(/\.$/, "");
    }
    r.writing = false;
  }
  return {
    async start({ id, age, box, name }) {
      if (!all.has(id)) all.set(id, { id, at: Date.now() - age, box, name, size: 0, parts: [], whole: false, writing: false, text: null, trouble: null });
      return progress(all.get(id));
    },
    async part(id, at, samples) {
      const r = all.get(id);
      r.parts.push(samples);
      r.size += samples.length * BYTES;
      return progress(r);
    },
    async finish({ id }) {
      all.get(id).whole = true;
      return progress(all.get(id));
    },
    async write({ id, again }) {
      const r = all.get(id);
      if (again || r.text === null) await read(r);
      return view(r);
    },
    drop: async ({ id }) => void all.delete(id),
    sound: async (id) => all.get(id).parts,
    /** @param messages the player's, with what became of them */
    list(messages) {
      for (const m of messages) for (const id of m.voices ?? []) {
        const r = all.get(id);
        if (!r?.whole || r.writing || r.trouble || !r.text || m.state !== "delivered") continue;
        if (certain(m.words, r.text, r.size / BYTES / RATE)) all.delete(id);
        else if (!r.sent && holds(m.words, r.text)) r.sent = Date.now();
      }
      return [...all.values()].map(view);
    },
  };
}
