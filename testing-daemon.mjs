// Stands in for Paseo's daemon where the app reads a conversation back: the same pages as Paseo 0.21 gives, from memory.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export const NOWHERE = "127.0.0.1:9"; // where the stand-in says that it listens. Never the address of a real Paseo, which would get what a test sends

/**
 * talks: agent ID -> { epoch, entries:[{ item, timestamp, seqStart }] }, oldest first, which can change while it runs.
 * asked gets every request. most: how many entries fit into one message. work: agent ID -> what it left running.
 * take: gets every message to an agent, and what it returns is the answer. null: the line breaks. onPath: whether `paseo` is asked where it listens.
 * Returns { asked, hello, stop }.
 */
export function standInDaemon(talks, { most = Infinity, delay = 0, work = {}, take = null, features = {}, onPath = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "civ-daemon-")), path = process.env.PATH, Saved = globalThis.WebSocket, asked = [], hello = [];
  if (onPath) writeFileSync(join(dir, "paseo"), `#!/bin/sh\n[ "$*" = "daemon status --json" ] && echo '{"listen":"${NOWHERE}"}' && exit 0\nPATH='${path}' exec paseo "$@"\n`, { mode: 0o700 });
  if (onPath) process.env.PATH = dir + delimiter + path;
  function page({ agentId, direction, cursor, limit, requestId }) {
    const { epoch, entries } = talks[agentId], stale = Boolean(cursor) && cursor.epoch !== epoch;
    const before = direction === "before" && !stale ? entries.filter((e) => e.seqStart < cursor.seq) : entries, got = before.slice(-limit);
    if (got.length > most) return { requestId, error: "Logical message too large", entries: [] };
    return { requestId, agentId, epoch, reset: stale, staleCursor: stale, gap: false, entries: got, hasOlder: got.length < before.length,
      startCursor: got.length ? { epoch, seq: got[0].seqStart } : null, error: null };
  }
  globalThis.WebSocket = class extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor() {
      super();
      queueMicrotask(() => this.onopen());
    }
    close() { this.readyState = 3; }
    send(data) {
      const { type, message, ...more } = JSON.parse(data), answer = (type, payload) => this.readyState === 1 && this.onmessage({ data: JSON.stringify({ message: { type, payload } }) });
      if (type === "hello") return hello.push(more), answer("status", { status: "server_info", features });
      asked.push(message);
      if (message.type === "send_agent_message_request") return void take(message).then((got) => {
        if (got) return answer("send_agent_message_response", { requestId: message.requestId, agentId: message.agentId, error: null, ...got });
        this.close();
        this.dispatchEvent(new Event("close"));
      });
      if (message.type === "agent.background_work.list.request")
        return void setTimeout(() => answer("agent.background_work.list.response", { requestId: message.requestId, agentId: message.agentId, items: work[message.agentId] ?? [], error: null }), delay);
      setTimeout(() => answer("fetch_agent_timeline_response", page(message)), delay);
    }
  };
  return { asked, hello, stop() {
    globalThis.WebSocket = Saved;
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  } };
}

/**
 * Paseo's receipts, as in its message-receipts and agent-messages: the same message under the same ID is taken once. deliver puts it
 * into the conversation. busy: agents that are at work and cannot take one in between, so it waits in Paseo's queue, where no
 * conversation shows it. next: what goes wrong with the next ones: "lost before", "lost after", "no" or "unknown".
 */
export function standInReceipts(deliver) {
  const receipts = new Map(), queue = [], busy = new Set(), next = [];
  let line = Promise.resolve();
  async function once({ agentId, messageId, text, activeTurnBehavior, sourceAgentId = null }) {
    const wrong = next.shift(), key = agentId + " " + messageId, print = JSON.stringify([text, activeTurnBehavior, sourceAgentId]), known = receipts.get(key);
    if (wrong === "lost before") return null;
    if (known && known.print !== print) return { accepted: false, error: "agent_request_key_conflict" };
    if (known?.state === "completed") return { accepted: true };
    if (known) return { accepted: false, error: "agent_request_outcome_unknown" };
    if (wrong === "no") return { accepted: false, error: "Provider is not available" };
    if (wrong === "unknown") return receipts.set(key, { print, state: "pending" }), { accepted: false, error: "Provider exited" };
    const queued = { accepted: true, deliveryStatus: "queued", messageId };
    if (queue.some((it) => it.key === key)) return queued;
    if (busy.has(agentId)) {
      queue.push({ key, print, agentId, text, sourceAgentId });
      return wrong === "lost after" ? null : queued;
    }
    receipts.set(key, { print, state: "completed" }); // first, for a test that stops the app while it is delivered: Paseo goes on
    await deliver(agentId, text, sourceAgentId);
    return wrong === "lost after" ? null : { accepted: true };
  }
  return {
    receipts, queue, busy, next,
    features: { agentRequestReceipts: true, agentMessageProvenance: true },
    take: (message) => (line = line.then(() => once(message))),
    /** The agent has time again. */
    async flush() {
      busy.clear();
      for (const { key, print, agentId, text, sourceAgentId } of queue.splice(0)) {
        await deliver(agentId, text, sourceAgentId);
        receipts.set(key, { print, state: "completed" });
      }
    },
  };
}

/** A long conversation as Paseo keeps it: mostly tool calls, and an agent that has forgotten its beginning several times. */
export function longTalk(words, { epoch = "e1", from = Date.UTC(2026, 0, 5), tools = 4 } = {}) {
  const entries = [];
  const put = (item) => entries.push({ item, seqStart: entries.length + 1, timestamp: new Date(from + entries.length * 90_000).toISOString() });
  for (let n = 0; n < words; n++) {
    if (n % 5 === 0) put({ type: "user_message", messageId: "you-" + n, text: `Question ${n}: what about part ${n}?` });
    else put({ type: "assistant_message", messageId: "say-" + n, text: n % 5 === 4 ? `Report ${n}.\n\n${"It is done, and this is how it went. ".repeat(8 + (n * 7) % 30)}\n\n- First\n- Second` : `Looking at part ${n}` });
    for (let i = 0; i < (n * 3) % (2 * tools + 1); i++) put({ type: "tool_call", callId: `call-${n}-${i}`, name: "read", status: "completed", error: null, detail: { type: "read", filePath: "/x" } });
    if (n % 400 === 399) put({ type: "compaction", status: "completed", trigger: "auto" });
  }
  return { epoch, entries };
}
