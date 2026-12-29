// Loopback Telegram Bot API for the relay tests. It never uses an account or forwards a request.
import assert from 'node:assert/strict';
import http from 'node:http';
import { telegramSecret } from "./installation.mjs";
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openTelegram } from './telegram.mjs';

export const FAKE_TOKEN = '123456789:' + 'only_a_made_up_token_for_tests_0000000';
export const FAKE_BOT = { is_bot: true, id: 123456789, username: 'FakeMerrick_bot', first_name: 'Merrick' };
export const OWNER = '0x0000000000' + '000000000000000000000000000001';
export const hash = (s) => createHash('sha256').update(s).digest('hex');
export async function fakeTelegram(t) {
  const bot = { calls: [], waiting: [], sent: [], webhook: '', code: null, otherReader: false, offline: false, loseSend: false, refuse: false, offset: 0 };
  const server = http.createServer(async (req, res) => {
    try {
      const [token, method] = /^\/bot([^/]+)\/([^/]+)$/.exec(req.url)?.slice(1) ?? [];
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body), answer = (code, json) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
      const ok = (result) => answer(200, { ok: true, result });
      const error = (code, parameters) => answer(code, { ok: false, error_code: code, description: `Fake upstream detail ${FAKE_TOKEN}`, parameters });
      bot.calls.push({ method, ...data });
      if (bot.offline) return res.destroy();
      if (token !== FAKE_TOKEN || bot.code === 401) return error(401);
      if (method === 'getMe') return ok(FAKE_BOT);
      if (method === 'getWebhookInfo') return ok({ url: bot.webhook });
      if (method === 'getUpdates') {
        if (bot.otherReader || bot.webhook) return error(409);
        if (bot.code === 429) return error(429, { retry_after: 90 });
        if (data.offset) {
          bot.offset = Math.max(bot.offset, data.offset);
          bot.waiting = bot.waiting.filter((u) => u.update_id >= data.offset);
        }
        return ok(bot.waiting.slice(0, data.limit ?? 100));
      }
      if (method === 'sendMessage') {
        if (bot.refuse) return error(403);
        if (data.parse_mode || data.text.length > 4096 || !data.text.trim()) return error(400);
        bot.sent.push(data);
        if (bot.loseSend) { bot.loseSend = false; return res.destroy(); }
        return ok({ message_id: bot.sent.length });
      }
      return error(400);
    } catch { res.destroy(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
  bot.fetch = (url, options) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api.telegram.org');
    return fetch(`http://127.0.0.1:${server.address().port}${parsed.pathname}`, options);
  };
  return bot;
}

export function update(n, text, clock, peer = 111, more = {}) {
  return { update_id: n, message: { date: Math.floor(clock / 1000), message_id: n, from: { id: peer, is_bot: false, first_name: 'Linden', last_name: 'Example', username: 'linden_example' }, chat: { id: peer, type: 'private' }, text, ...more } };
}

/** A previously approved, owner-bound named read, in a sandbox. The stand-in will return no other secret. */
export async function approvedTelegram(stage, agent) {
  const dir = stage.home + '.approvals', profile = join(dir, 'home/.tinycloud/profiles/civ-telegram01');
  await mkdir(profile, { recursive: true, mode: 0o700 });
  await writeFile(join(profile, 'key.json'), '{}', { mode: 0o600 });
  await writeFile(join(dir, 'requests.json'), JSON.stringify([{ id: 'telegram01', kind: 'secret', need: { name: telegramSecret, scope: null, hours: 1 }, why: 'Use only for the test relay', at: stage.clock, agent: { id: agent, name: 'Merrick' }, sure: true,
    townId: null, owner: 'did:pkh:eip155:1:' + OWNER, state: 'granted', own: true, expiresAt: stage.clock + 60 * 60_000 }]));
  await writeFile(join(stage.bin, 'tinycloud'), `#!/bin/sh\n[ "$*" = '--profile civ-telegram01 --no-diagnostic-logs secrets get ${telegramSecret} --raw' ] || exit 5\nprintf '%s' '${FAKE_TOKEN}'\n`, { mode: 0o700 });
  return profile;
}

// ---- The line alone, without a map

export const WEB = 'https://map.example.test', T = Date.parse('2026-12-27T15:00:00Z');
export const OWNER_TAP = { alive: () => true, consent: true, origin: WEB };
export async function wait(check, why) {
  for (const until = Date.now() + 2300; Date.now() < until; await sleep(12)) if (await check()) return;
  assert.fail('Timed out: ' + why);
}
/** items: what waits for the player on the map. here: whether they look at it. */
export async function openLine(t) {
  const root = await mkdtemp(join(tmpdir(), 'telegram-')), home = join(root, 'world'), fake = await fakeTelegram(t);
  const s = { home, fake, at: T, owner: OWNER, office: { id: 'merrick' }, visited: [], taken: new Map(), reads: 0, ended: 0, relay: null, looks: 0, logged: [], // looks: how often the line has seen whether it may still run, which it does first of all
    items: [], here: { open: false, shown: () => false, opened: -Infinity } };
  s.open = () => {
    s.relay?.close();
    s.relay = openTelegram({ home, now: () => s.at, everyMs: 8, pollingSeconds: 0, fetch: fake.fetch,
      owner: () => s.owner, office: () => { s.looks++; return s.office; }, cards: () => s.items, here: () => s.here, log: (...words) => s.logged.push(words.join(' ')),
      readToken: () => { s.reads++; return { value: FAKE_TOKEN, alive: () => true, end: () => { s.ended++; } }; },
      take: (item) => {
        s.visited.push(item.mark); s.taken.set(item.mark, item);
        if (s.crashAfterTake) { s.crashAfterTake = false; s.relay.close(); throw Error('Stopped before saving the cursor'); }
      },
    });
    s.relay.start();
    return s.relay;
  };
  s.open();
  t.after(async () => {
    s.relay.close();
    await chmod(home + '.telegram', 0o700).catch(() => {}); // a test can have taken that right away
    await rm(root, { force: true, recursive: true });
  });
  return s;
}
export const status = (s) => s.relay.configure('status', OWNER_TAP);
export const inspect = (s, code) => s.relay.configure('connect', { ...OWNER_TAP, code });
export const put = (s, n, words, peer, more) => s.fake.waiting.push(update(n, words, s.at, peer, more));
export async function pair(s, n = 20) {
  const made = await s.relay.configure('pair', OWNER_TAP), code = new URL(made.link).searchParams.get('start');
  assert.equal(code.length, 43);
  put(s, n, `/start ${code}`);
  await wait(() => s.relay.view().state === 'review', 'account available for review');
  const { review } = await status(s);
  assert.equal((await s.relay.configure('yes', { ...OWNER_TAP, review })).state, 'on');
  await wait(() => s.fake.sent.length >= 1, 'pair confirmation');
}
