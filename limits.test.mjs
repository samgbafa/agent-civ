import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, test } from 'node:test';
import { accountsOf, goOn, limitOf, openLimits } from './limits.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, T = Date.parse('2026-12-25T00:38:00Z');
const claude = (wait) => `[System Error] 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account's rate limit. Please try again later."},"request_id":"req_${++serial}"}${wait ? ' retry-after-ms=' + wait : ''} (stopReason=error, model=anthropic/claude-opus-5-6)`;
const devin = '[System Error] Devin stream error resource_exhausted: Reached free model rate limit. Your limit will reset in 12 minutes (at 03:01 UTC). (trace ID: 4c51)';
let serial = 0, clock, words, deep, pool, reads, sent, logged, limits;

const agent = (id) => ({ id });
const row = (id, more = {}) => ({ id, status: 'error', provider: 'omp/anthropic/claude-opus-5-6', updatedAt: new Date(clock).toISOString(), ...more });
/** What an agent has said last. mark: the message before that, somebody's by default. */
const said = (id, text, mark = 'm' + ++serial) => { words[id] = [{ role: 'user', mark, text: 'Build' }, { role: 'assistant', text }]; };
const account = (more) => ({ pool: 'omp/anthropic', readAt: clock, disabled: false, full: !more.open, open: false, freeAt: null, ...more });
const full = (minutes) => account({ freeAt: T + minutes * MINUTE });
/** Messages arrive at once, unless a test says something else. */
const mail = { free: () => true, leaving: () => false, send(a) { sent.push(a.id); limits.told(a, a.limit.id); } };
const tend = (...agents) => limits.tend(agents, mail);
function start(more = {}) {
  limits = openLimits({
    now: () => clock, log: (...all) => logged.push(all.join(' ')),
    transcript: async (id, far) => { if (words[id] instanceof Error) throw words[id]; return (far && deep[id]) || words[id]; },
    accounts: async () => { reads++; if (pool instanceof Error) throw pool; return pool; },
    ...more,
  });
}
/** An agent that has just stopped at its limit. */
async function stopped(id, wait = 8_490_000) {
  const a = agent(id);
  said(id, claude(wait));
  await limits.see(a, row(id));
  return a;
}
/** Lets time pass and looks once a minute. */
async function pass(minutes, ...agents) {
  for (let n = 0; n < minutes; n++) {
    clock += MINUTE;
    if (Array.isArray(pool)) pool = pool.map((p) => ({ ...p, readAt: clock }));
    await tend(...agents);
  }
}
/** An agent went on, and stops at its limit again right away. */
async function relapse(a) {
  said(a.id, claude(), a.limit.id);
  await limits.see(a, row(a.id));
}

beforeEach(() => {
  deep = {};
  [clock, words, pool, reads, sent, logged] = [T, {}, [full(142)], 0, [], []];
  start();
});

test('tells a usage limit from other errors, and how long it lasts', () => {
  assert.deepEqual(limitOf(claude(8_490_000)), { wait: 8_490_000 });
  assert.deepEqual(limitOf(claude()), { wait: null });
  assert.deepEqual(limitOf(devin), { wait: 12 * MINUTE });
  assert.deepEqual(limitOf(claude(99 * 24 * HOUR)), { wait: null });
  for (const real of [
    '[System Error] Codex error event: The usage limit has been reached (code=usage_limit_reached)',
    '[System Error] Devin stream error failed_precondition: Your weekly usage quota has been exhausted. Visit https://app.devin.ai/settings/usage to purchase on-demand usage or turn on auto-reload. (trace ID: X)',
    "[System Error] You've hit your session limit · resets 3pm", "[System Error] You've hit your limit · resets 3pm",
    '[System Error] You’ve reached your weekly Opus limit.', "[System Error] You've hit your 5-hour limit", "[System Error] You've hit your usage limit for GPT-6",
    "[System Error] You've hit your individual usage limit", "[System Error] You've hit your org's monthly spend limit",
    '[System Error] 429 {"error":{"type":"rate_limit_error"},"request_id":"req_401_9abc"}',
  ]) assert.deepEqual(limitOf(real), { wait: null }, real);
  // Limits of a conversation or a turn, which no waiting changes, and missing keys.
  for (const other of [
    '[System Error] You’ve hit your context limit. Shorten this conversation.', "[System Error] You've reached your tool call limit for this turn",
    "[System Error] You've hit your limit of tool calls for this turn", "[System Error] You've reached your output token limit", "[System Error] You've hit your context window limit",
    '[System Error] Turn usage limit reached.', '[System Error] Context usage limit reached. Shorten this conversation.',
    '[System Error] You’ve hit your limit: maximum tool calls for this turn.', '[System Error] Devin stream error resource_exhausted: Reached maximum output token limit.',
    '[System Error] resource_exhausted: Reached maximum context limit', '[System Error] No API key found (rate_limit_error)', '[System Error] Bad api_key: usage_limit_reached',
    '[System Error] x-api-key header is required. See rate_limit_error',
  ]) assert.equal(limitOf(other), null, other);
  for (const denied of [
    '[System Error] Provider authentication failed (401): invalid key. See rate_limit_error troubleshooting.',
    '[System Error] Anthropic: status=403, permission_error, not rate_limit_error',
    '[System Error] Could not authenticate. The usage limit has been reached (code=usage_limit_reached)',
    '[System Error] Invalid API key. See rate_limit_error troubleshooting.', '[System Error] HTTP_403: usage_limit_reached',
    '[System Error] invalid_api_key: usage_limit_reached', '[System Error] The API key you provided is not valid. See rate_limit_error.',
    '[System Error] Your token has expired (rate_limit_error)', '[System Error] Forbidden: usage_limit_reached', '[System Error] status_code=500 rate_limit_error',
  ]) assert.equal(limitOf(denied), null, denied);
  assert.deepEqual(limitOf('[System Error] Devin stream error resource_exhausted: Reached free model rate limit. Your limit will reset in 403 seconds (at 03:01 UTC).'), { wait: 403_000 });
  assert.deepEqual(limitOf(claude(401)), { wait: 401 });
  for (const real of [
    '[System Error] 429 {"error":{"type":"rate_limit_error"},"request_id":"req_a403b_401c"} (status=429)', '[System Error] HTTP 429: usage_limit_reached',
    '[System Error] 429 rate_limit_error: 30,000 input tokens per minute',
  ]) assert.ok(limitOf(real), real);
  for (const other of [
    '[System Error] 401 Invalid API key; read docs on rate limits', '[System Error] 401 rate_limit_error', '[System Error] 429 Too Many Requests',
    '[System Error] 429 <html>You are being rate limited</html>', '[System Error] Codex error event: Codex is at capacity, please try again later (code=turn_rate_limit_exceeded)',
    '[System Error] typesafe/jev API error (402): {"detail":{"error_type":"billing_error","message":"Your organization has no available API credits"}}',
  ]) assert.equal(limitOf(other), null, other);
  for (const other of ['[System Error] 529 {"type":"overloaded_error"}', '[System Error] 401 invalid key', 'I fixed the 429 rate limit error.', 'It said: [System Error] 429 rate_limit_error'])
    assert.equal(limitOf(other), null, other);
});

test('reads the accounts as omp prints them', () => {
  const limit = (id, status, usedFraction, resetsAt) => ({ id, status, scope: { shared: true }, window: { resetsAt }, amount: { usedFraction } });
  const report = (state, reservePct, ...limits) => ({ provider: 'anthropic', fetchedAt: 7, policy: { state, reservePct }, limits });
  assert.deepEqual(accountsOf({ reports: [
    report('eligible', 10, limit('5h', 'ok', 0.41, 50), limit('7d', 'ok', 0.05, 90)),
    report('exhausted', 0, limit('5h', 'exhausted', 1, 50), limit('7d', 'exhausted', 1, 90)),
    report('reserved', 10, limit('5h', 'ok', 0.99, 50), limit('7d', 'ok', 0.2, 90)),
    { provider: 'devin', fetchedAt: 8, policy: null, limits: [limit('daily', 'ok', 0.02, 5)] },
  ] }), [
    { pool: 'omp/anthropic', readAt: 7, disabled: false, full: false, near: false, open: true, freeAt: null },
    { pool: 'omp/anthropic', readAt: 7, disabled: false, full: true, near: true, open: false, freeAt: 90 },
    { pool: 'omp/anthropic', readAt: 7, disabled: false, full: true, near: true, open: false, freeAt: 50 },
    { pool: 'omp/devin', readAt: 8, disabled: false, full: false, near: false, open: true, freeAt: null },
  ]);
});

test('an account has room only when nothing in its report says otherwise', () => {
  const window = (id, usedFraction, more) => ({ id, status: 'ok', scope: { shared: true }, window: { resetsAt: 90 }, amount: { usedFraction }, ...more });
  const report = (more) => ({ provider: 'anthropic', fetchedAt: 7, policy: { state: 'eligible', reservePct: 0 }, metadata: { credentialId: 3 }, limits: [window('5h', 0.1)], ...more });
  const open = (report, disabledCredentials) => accountsOf({ reports: [report], disabledCredentials })[0].open;
  assert.equal(open(report()), true);
  assert.equal(open(report({ policy: undefined })), true);
  assert.equal(open(report({ limits: [window('5h', 0.1), window('7d', 1)] })), false, 'eligible, with a full week');
  assert.equal(open(report({ limits: [window('5h', 0.1), window('7d', 0.2, { status: 'exhausted' })] })), false);
  assert.equal(open(report(), [{ id: 3 }]), false, 'disabled');
  assert.equal(open(report(), [{ id: 4 }]), true);
  assert.equal(open(report({ policy: undefined, limits: [] })), false, 'nothing known');
  assert.equal(open(report({ limits: [window('5h', undefined, { status: 'unknown' })] })), false, 'nothing measured');
  assert.equal(open(report({ policy: { state: 'unknown', reservePct: 0 } })), false);
});

test('an account without a report is disabled, or nothing is known of it', async () => {
  const one = (id, provider = 'anthropic') => ({ id, provider, email: 'x' }), report = { provider: 'anthropic', fetchedAt: 7, metadata: { credentialId: 1 }, limits: [] };
  const read = (more) => accountsOf({ reports: [], generatedAt: 9, ...more }).map((a) => [a.pool, a.readAt, a.disabled, a.open]);
  assert.deepEqual(read({ disabledCredentials: [one(1), one(2, 'openai-codex')] }), [['omp/anthropic', 9, true, false], ['omp/openai-codex', 9, true, false]]);
  assert.deepEqual(read({ accountsWithoutUsage: [one(3)] }), [['omp/anthropic', 9, false, false]]);
  assert.equal(accountsOf({ reports: [report], disabledCredentials: [one(1)], generatedAt: 9 }).length, 1, 'once, not twice');
  const a = await stopped('a', null);
  pool = accountsOf({ reports: [], disabledCredentials: [one(1)], generatedAt: clock });
  await pass(600, a);
  assert.deepEqual([sent, a.limit.blocked, limits.waits(a)], [[], true, true]);
});

test('a reading from a time still to come proves nothing', async () => {
  const a = await stopped('a', 2 * HOUR);
  for (let n = 0; n < 60; n++) {
    clock += MINUTE;
    pool = [account({ open: true, readAt: clock + 24 * HOUR })];
    await tend(a);
  }
  assert.deepEqual(sent, []);
});

test('one proof lets one agent go, and a reset in an old report is one', async () => {
  const all = [];
  for (let n = 0; n < 40; n++) all.push(await stopped('a' + n, null));
  pool = [account({ freeAt: T + 10 * MINUTE })]; // and omp says so for ever
  for (let n = 0; n < 24; n++) { clock += MINUTE; await tend(...all); }
  assert.equal(sent.length, 1);
  start(); // also after a restart
  for (const a of all) await limits.see(a, row(a.id, { updatedAt: a.limit.version }));
  await tend(...all);
  assert.equal(sent.length, 1);
  pool = [account({ open: true, readAt: clock })];
  clock += MINUTE;
  await tend(...all);
  assert.equal(sent.length, 2);
  for (let n = 0; n < 10; n++) { clock += MINUTE; await tend(...all); }
  assert.equal(sent.length, 2, 'the same reading again');
});

test('the minute between two agents begins when the first has its message', async () => {
  const [a, b] = [await stopped('a'), await stopped('b')], out = new Set();
  const slow = { free: (x) => !out.has(x), leaving: (x) => out.has(x), send(x) { sent.push(x.id); out.add(x); } };
  const look = async () => { clock += MINUTE; pool = [account({ open: true })]; await limits.tend([a, b], slow); };
  for (let n = 0; n < 20; n++) await look();
  assert.deepEqual(sent, ['a']);
  out.clear();
  limits.told(a, a.limit.id);
  clock += MINUTE / 2;
  pool = [account({ open: true })];
  await limits.tend([a, b], slow);
  assert.deepEqual(sent, ['a']);
  await look();
  assert.deepEqual(sent, ['a', 'b']);
});

test('after five relapses in a row the player decides, and a message of theirs starts anew', async () => {
  const a = await stopped('a', null);
  pool = [account({ open: true })];
  for (let n = 0; n < 5; n++) {
    while (sent.length === n) await pass(1, a);
    assert.equal(limits.waits(a), true);
    await relapse(a);
  }
  assert.deepEqual([limits.waits(a), a.limit.off], [false, 'often']);
  await pass(36 * 60, a);
  assert.equal(sent.length, 5);
  said('a', claude()); // the player wrote, and it stopped again
  await limits.see(a, row('a'));
  assert.deepEqual([limits.waits(a), a.limit.tries], [true, 1]);
});

test('a stop from more than a day ago is left to the player, one that was seen in time is not', async () => {
  const [old, seen] = [agent('old'), await stopped('seen')];
  said('old', claude());
  await limits.see(old, row('old', { updatedAt: new Date(T - 25 * HOUR).toISOString() }));
  assert.deepEqual([limits.waits(old), old.limit.off], [false, 'old']);
  clock += 48 * HOUR;
  await limits.see(seen, row('seen', { updatedAt: seen.limit.version }));
  pool = [account({ open: true })];
  await pass(1, old, seen);
  assert.deepEqual(sent, ['seen']);
});

test('what an agent did after the limit error counts, not the error', async () => {
  const a = agent('a');
  said('a', claude());
  words.a.at(-1).after = true;
  await limits.see(a, row('a'));
  assert.equal(limits.waits(a), false);
});

test('the last look has to read the conversation, also when Paseo reports no change', async () => {
  const a = await stopped('a'), same = () => row('a', { updatedAt: a.limit.version }), kept = words.a;
  assert.equal(await limits.see(a, same(), true), true);
  words.a = new Error('paseo logs timed out');
  assert.equal(await limits.see(a, same()), true);
  assert.equal(await limits.see(a, same(), true), false);
  words.a = [...kept, { role: 'user', mark: 'x', text: 'Go on' }];
  assert.equal(await limits.see(a, same(), true), null, 'somebody has just written to it');
});

test('an archived agent in the list is gone', async () => {
  const [a, b] = [await stopped('a'), await stopped('b')];
  await limits.see(a, row('a', { archived: true }));
  pool = [account({ open: true })];
  await pass(6, a, b);
  assert.deepEqual([sent, limits.waits(a)], [['b'], false]);
});

test('a message that does not get through is tried again later, and never given up without a word', async () => {
  const [a, b] = [await stopped('a'), await stopped('b')];
  for (let n = 0; n < 50; n++) limits.returned(a, a.limit.id, n % 2 ? 'away' : 'changed');
  assert.deepEqual([limits.waits(a), a.limit.earliest], [true, T + MINUTE]);
  for (let n = 0; n < 3; n++) limits.returned(a, a.limit.id, 'refused');
  limits.returned(b, b.limit.id, 'unsure');
  assert.deepEqual([a.limit.off, b.limit.off], ['lost', 'lost']);
  const c = await stopped('c');
  limits.returned(c, c.limit.id, 'unseen');
  clock += HOUR;
  limits.returned(c, c.limit.id, 'unseen');
  assert.equal(limits.waits(c), true);
  clock += MINUTE;
  limits.returned(c, c.limit.id, 'unseen');
  assert.equal(c.limit.off, 'lost');
});

test('who should stay stays, also when the message to go on had just left', async () => {
  const a = await stopped('a');
  limits.leave(a);
  assert.equal(limits.told(a, a.limit.id), true);
  await relapse(a);
  assert.deepEqual([limits.waits(a), a.limit.off], [false, 'player']);
});

test('an agent that Paseo unloaded before anybody looked is held like one in error', async () => {
  const [a, idle, done] = ['a', 'idle', 'done'].map(agent), closed = (id, more) => row(id, { status: 'closed', ...more });
  said('a', claude());
  const unloaded = closed('a');
  await limits.see(a, unloaded);
  assert.deepEqual([unloaded.status, limits.waits(a)], ['error', true]);
  said('done', 'The tests pass.');
  const quiet = closed('done');
  await limits.see(done, quiet);
  assert.deepEqual([quiet.status, limits.waits(done)], ['closed', false]);
  const old = agent('old');
  said('old', claude());
  await limits.see(old, closed('old', { updatedAt: new Date(T - 25 * HOUR).toISOString() }));
  assert.equal(old.limit.off, 'old');
  // Somebody opens it in Paseo. That is no change of mind.
  clock += MINUTE;
  const opened = row('a', { status: 'idle' });
  await limits.see(a, opened);
  assert.deepEqual([opened.status, limits.waits(a)], ['error', true]);
  await limits.see(idle, row('idle', { status: 'idle' })); // nothing to read, and nothing read
  assert.equal(idle.limit, undefined);
});

test('a saved stop from the previous version keeps its continuation ID after unloading and switching', async () => {
  const text = claude(), mark = 'old-order';
  const id = createHash('sha256').update(['continue', 'a', text, mark].join('\0')).digest('hex').slice(0, 20);
  said('a', text, mark);
  const a = { id: 'a', limit: { on: true, id, pool: 'omp/anthropic', at: T, tries: 1, sentAt: null, blocked: true } };
  limits.moved(a.limit, 'omp/devin/swe-2');
  await limits.see(a, row('a', { provider: 'omp/devin/swe-2', status: 'closed' }), true);
  assert.deepEqual([a.limit.id, a.limit.pool, a.limit.blocked, a.limit.modelTried, limits.holds(a, id)],
    [id, 'omp/devin', false, true, true]);
  limits.told(a, id);
  assert.equal(limits.holds(a, id), false);
});

test('the same quota error after a successful turn gets a fresh continuation ID', async () => {
  const a = agent('a'), text = claude();
  said('a', text);
  await limits.see(a, row('a'));
  const prior = a.limit.id;
  limits.told(a, prior);
  clock += MINUTE;
  said('a', 'Work finished.', prior);
  await limits.see(a, row('a', { status: 'idle' }));
  assert.equal(a.limit.on, null);
  clock += MINUTE;
  said('a', text);
  await limits.see(a, row('a'));
  assert.notEqual(a.limit.id, prior);
  assert.equal(limits.holds(a, a.limit.id), true);
});

test('an unloaded agent is read once, not at every look', async () => {
  const a = agent('a');
  let read = 0;
  said('a', 'The tests pass.');
  const l = openLimits({ now: () => clock, log() {}, accounts: async () => [], transcript: async () => (read++, words.a) });
  for (let n = 0; n < 5; n++) await l.see(a, row('a', { status: 'closed', updatedAt: 'x' }));
  assert.equal(read, 1);
});

/** So much has happened since that only the end of a conversation is read, unless it is read from further back. */
const buried = (id, all) => { words[id] = all.slice(-1); deep[id] = all; };

test('a pause holds when what the player wrote before it can no longer be read', async () => {
  const a = await stopped('a');
  limits.leave(a);
  words.a = words.a.slice(-1); // notices have pushed the rest out
  clock += MINUTE;
  await limits.see(a, row('a'));
  pool = [account({ open: true })];
  await pass(10, a);
  assert.deepEqual([sent, a.limit.off], [[], 'player']);
});

test('a pause holds when a notice wakes the agent and it stops again, and ends when somebody writes', async () => {
  const a = await stopped('a');
  limits.leave(a);
  await limits.see(a, row('a', { status: 'running' }));
  clock += MINUTE;
  words.a = [...words.a, { role: 'assistant', text: 'A worker is done.' }, { role: 'assistant', text: claude() }];
  await limits.see(a, row('a'));
  assert.equal(a.limit.off, 'player');
  await limits.see(a, row('a', { status: 'running' }));
  clock += MINUTE;
  words.a = [...words.a, { role: 'user', mark: 'word', text: 'Go on then' }, { role: 'assistant', text: claude() }];
  await limits.see(a, row('a'));
  assert.deepEqual([limits.waits(a), a.limit.tries], [true, 1]);
});

test('relapses count however much an agent did in between, until a turn ends without a limit', async () => {
  const a = await stopped('a', null), all = [...words.a];
  pool = [account({ open: true })];
  const again = async () => {
    const n = sent.length;
    while (sent.length === n) await pass(1, a);
    all.push({ role: 'user', mark: a.limit.id, text: 'Go on' });
    await limits.see(a, row('a', { status: 'running' }));
    clock += HOUR;
    all.push({ role: 'assistant', text: claude() });
    buried('a', all);
    await limits.see(a, row('a'));
  };
  for (let n = 0; n < 5; n++) await again();
  assert.deepEqual([sent.length, a.limit.tries, a.limit.off], [5, 6, 'often']);

  const b = await stopped('b', null);
  await pass(30, b);
  await limits.see(b, row('b', { status: 'running' }));
  said('b', 'Done.', b.limit.id);
  await limits.see(b, row('b', { status: 'idle' }));
  words.b.push({ role: 'assistant', text: claude() });
  clock += MINUTE;
  await limits.see(b, row('b'));
  assert.equal(b.limit.tries, 1);
});

test('somebody who wrote long ago is found further back', async () => {
  const a = await stopped('a');
  limits.leave(a);
  await limits.see(a, row('a', { status: 'running' }));
  clock += HOUR;
  buried('a', [...words.a, { role: 'user', mark: 'word', text: 'Go on then' }, { role: 'assistant', text: claude() }]);
  await limits.see(a, row('a'));
  assert.equal(limits.waits(a), true);
});

const codexLimit = '[System Error] Codex error event: The usage limit has been reached (code=usage_limit_reached)';
/** An agent that uses the same words at every stop, kept paused by the player, after a restart. */
async function pausedCodex() {
  let a = agent('a');
  said('a', codexLimit);
  await limits.see(a, row('a'));
  limits.leave(a);
  a = JSON.parse(JSON.stringify(a));
  start();
  return a;
}
test('an old pause does not swallow a new stop with the same words', async () => {
  for (const far of [false, true]) {
    const a = await pausedCodex(), { id } = a.limit;
    clock += 72 * HOUR; // nobody looked while it worked
    const all = [...words.a, { role: 'user', mark: 'order', text: 'Next' }, { role: 'assistant', text: codexLimit }];
    if (far) buried('a', all); else words.a = all;
    await limits.see(a, row('a'));
    assert.deepEqual([limits.waits(a), a.limit.off, a.limit.tries, a.limit.at], [true, false, 1, clock], 'far: ' + far);
    assert.notEqual(a.limit.id, id);
  }
});

test('an old pause ends with a turn without a limit, and holds when only notices came', async () => {
  const a = await pausedCodex(), before = words.a;
  clock += MINUTE;
  words.a = [...before, { role: 'assistant', text: 'Good to know.' }, { role: 'assistant', text: codexLimit }];
  await limits.see(a, row('a'));
  assert.deepEqual([limits.waits(a), a.limit.off, a.limit.at], [false, 'player', clock]);
  clock += MINUTE;
  await limits.see(a, row('a')); // Paseo touched it, nothing else
  assert.deepEqual([limits.waits(a), a.limit.at], [false, clock - MINUTE]);
  words.a = [...words.a, { role: 'assistant', text: 'All is built.', ended: true }, { role: 'assistant', text: codexLimit }];
  clock += MINUTE;
  await limits.see(a, row('a'));
  assert.equal(limits.waits(a), true);
});

test('a pause from the version before places were kept holds', async () => {
  const a = await pausedCodex();
  delete a.limit.place;
  clock += MINUTE;
  await limits.see(a, row('a'));
  assert.deepEqual([a.limit.off, a.limit.place], ['player', { by: words.a[0].mark, nth: 1 }]);
});

test('what cannot be read from further back leaves everything as it was', async () => {
  const a = await stopped('a');
  limits.leave(a);
  const kept = structuredClone(a.limit);
  clock += MINUTE;
  start({ transcript: async (id, far) => { if (far) throw new Error('too much'); return words[id].slice(-1); } });
  assert.equal(await limits.see(a, row('a')), false);
  assert.deepEqual([a.limit, a.unseen], [kept, clock]);
});

test('two errors with the same words are two stops when the agent went on in between', async () => {
  const a = agent('a'), same = '[System Error] Codex error event: The usage limit has been reached (code=usage_limit_reached)';
  said('a', same);
  await limits.see(a, row('a'));
  const { id } = a.limit;
  pool = [account({ open: true })];
  await pass(5, a);
  words.a = [...words.a, { role: 'user', mark: id, text: 'Go on' }, { role: 'assistant', text: same }];
  await limits.see(a, row('a'));
  assert.notEqual(a.limit.id, id);
  assert.deepEqual([a.limit.tries, a.limit.sentAt], [2, null]);

  while (sent.length < 2) await pass(1, a);
  await limits.see(a, row('a', { status: 'running' }));
  buried('a', [...words.a, { role: 'user', mark: a.limit.id, text: 'Go on' }, { role: 'assistant', text: same }]);
  await limits.see(a, row('a'));
  assert.deepEqual([a.limit.tries, a.limit.sentAt], [3, null], 'also when the message is further back');
});

test('a message to go on that left no trace makes no new stop', async () => {
  const a = await stopped('a'), { id } = a.limit;
  pool = [account({ open: true })];
  await pass(5, a);
  await limits.see(a, row('a', { status: 'running' }));
  clock += 11 * MINUTE;
  await limits.see(a, row('a'));
  await limits.see(a, row('a', { updatedAt: a.limit.version }));
  assert.deepEqual([a.limit.id, a.limit.off], [id, 'lost']);
});

test('a limit without a time after another error has a time to wait for', async () => {
  const a = agent('a');
  words.a = [{ role: 'user', text: 'Build' }, { role: 'assistant', text: '[System Error] connection lost' }];
  await limits.see(a, row('a'));
  clock += MINUTE;
  words.a.push({ role: 'assistant', text: claude() });
  await limits.see(a, row('a'));
  assert.deepEqual([a.limit.tries, a.limit.until], [1, clock + 10 * MINUTE]);
  pool = new Error('omp usage failed');
  await pass(10, a);
  assert.deepEqual(sent, ['a']);
});

test('a plain no from every account lets nobody go, and says that nobody knows when', async () => {
  const [a, b] = [await stopped('a', null), await stopped('b', null)];
  const none = account({ disabled: true });
  pool = [none, none];
  await pass(600, a, b);
  assert.deepEqual([sent, a.limit.blocked, limits.waits(a)], [[], true, true]);
  pool = [none, account({})]; // full, without a reset
  await pass(600, a, b);
  assert.deepEqual([sent, a.limit.blocked], [[], true]);
  pool = [none, account({ freeAt: clock + HOUR })];
  await pass(1, a, b);
  assert.equal(a.limit.blocked, false);
  pool = [none, account({ open: true })];
  await pass(1, a, b);
  assert.deepEqual(sent, ['a']);
});

test('the minute of a pool outlives a relapse and a restart, and all models of a provider share it', async () => {
  const codex = async (id, provider) => { const x = agent(id); said(id, claude(MINUTE)); await limits.see(x, row(id, { provider })); return x; };
  const [a, b] = [await codex('a', 'codex/gpt-6.2'), await codex('b', 'codex/gpt-6.2-mini')];
  assert.equal(a.limit.pool, b.limit.pool);
  await pass(2, a, b);
  assert.deepEqual(sent, ['a', 'b']);
  const c = await codex('c', 'codex/gpt-6.2');
  said('b', claude(), b.limit.id);
  await limits.see(b, row('b', { provider: 'codex/gpt-6.2-mini' }));
  start();
  await limits.see(b, row('b', { updatedAt: b.limit.version }));
  clock += MINUTE - 1000;
  c.limit.earliest = c.limit.until = T;
  await tend(c);
  assert.equal(sent.length, 2);
  clock += 1000;
  await tend(c);
  assert.equal(sent.length, 3);
});

test('a copy of the world lets nobody go on', async () => {
  start({ active: false });
  const a = await stopped('a');
  pool = [account({ open: true })];
  await pass(20, a);
  assert.deepEqual([sent, limits.waits(a), a.limit.on], [[], false, true]);
});

test('waits for the reset, and goes on once', async () => {
  const a = await stopped('a');
  await pass(141, a);
  assert.deepEqual([sent, limits.waits(a), a.limit.until], [[], true, T + 142 * MINUTE]);
  await pass(5, a);
  assert.deepEqual(sent, ['a']);
});

test('goes on early when another account has room', async () => {
  const a = await stopped('a');
  pool = [full(142), account({ open: true })];
  await pass(4, a);
  assert.deepEqual(sent, []); // omp has just tried them all
  await pass(1, a);
  assert.deepEqual(sent, ['a']);
});

test('a reading from before the agent stopped proves nothing', async () => {
  pool = [account({ open: true, readAt: T - MINUTE })];
  const a = await stopped('a', HOUR);
  clock += 30 * MINUTE;
  await tend(a);
  assert.deepEqual(sent, []);
});

test('a backup needs fresh measured room in a different OMP pool; a past reset is not proof', async () => {
  const alternatives = ['omp/openai-codex/gpt-6.2-sol', 'omp/devin/swe-2', 'omp/anthropic/claude-opus-5-6'];
  pool = [
    account({ pool: 'omp/openai-codex', open: false, freeAt: T - 1 }),
    account({ pool: 'omp/devin', open: true, readAt: T + 1 }),
    account({ open: true }),
  ];
  assert.equal(await limits.available(alternatives, T, { except: 'omp/anthropic' }), undefined);
  clock += MINUTE;
  pool[0] = account({ pool: 'omp/openai-codex', open: true, readAt: T - 1 });
  pool[1] = account({ pool: 'omp/devin', open: true });
  assert.equal(await limits.available(alternatives, T, { except: 'omp/anthropic' }), alternatives[1]);
  const other = await stopped('other');
  limits.moved(other.limit, alternatives[1]);
  await tend(other);
  assert.deepEqual(sent, ['other']);
  assert.equal(await limits.available(alternatives, T, { except: 'omp/anthropic' }), alternatives[1], 'with plenty of room, one reading is enough for all who come');
  clock += MINUTE;
  pool[1] = account({ pool: 'omp/devin', open: true, near: true, readAt: T + MINUTE });
  assert.equal(await limits.available(alternatives, T, { except: 'omp/anthropic' }), undefined, 'nearly full, this reading already let another agent go');
  clock += MINUTE;
  pool[1] = account({ pool: 'omp/devin', open: true });
  assert.equal(await limits.available(alternatives, T, { except: 'omp/anthropic' }), alternatives[1]);
  clock += 5 * MINUTE + 1;
  assert.equal(await limits.available(alternatives, T, { except: 'omp/anthropic' }), undefined);
});

test('a dozen that moved to a backup with plenty of room go on together, those that wait for their own accounts still in turn', async () => {
  const sol = 'omp/openai-codex/gpt-6.2-sol', moved = [];
  for (let n = 0; n < 12; n++) {
    const a = await stopped('g' + n);
    limits.moved(a.limit, sol);
    moved.push(a);
  }
  const staying = [await stopped('x'), await stopped('y')];
  clock += 6 * MINUTE;
  const codex = { pool: 'omp/openai-codex', open: true, readAt: clock - 4 * MINUTE }; // OMP reads an account every five minutes
  pool = [account(codex), account({ open: true })];
  await tend(...moved, ...staying);
  assert.deepEqual(sent, [...moved.map((a) => a.id), 'x']);
  await tend(...moved, ...staying);
  assert.equal(sent.length, 13, 'and nobody twice');
});

test('agents that share accounts go on a minute apart, and stop when the room is gone', async () => {
  const all = [await stopped('governor'), await stopped('a'), await stopped('b')];
  const other = agent('devin');
  said('devin', '[System Error] Devin stream error failed_precondition: Your weekly usage quota has been exhausted.');
  await limits.see(other, row('devin', { provider: 'omp/devin/swe-2' }));
  pool = [account({ open: true }), account({ pool: 'omp/devin', open: true })];
  await pass(5, ...all, other);
  assert.deepEqual(sent, ['governor', 'devin']);
  await tend(...all, other);
  assert.deepEqual(sent.length, 2);
  await pass(1, ...all, other);
  assert.deepEqual(sent, ['governor', 'devin', 'a']);
  pool = [full(200)];
  await pass(20, ...all, other);
  assert.equal(sent.length, 3);
});

const swe = 'omp/devin/swe-2';
const freeLimit = (seconds = 19) => `[System Error] Devin stream error resource_exhausted: Reached free model rate limit. Your limit will reset in ${seconds} seconds (at 16:20 UTC). (stopReason=error, model=devin/swe-2)`;

/** A worker at the shared model limit, with no report of progress since it was told to go on. */
async function freeStopped(id, more = {}) {
  const a = { id, ...more };
  said(id, freeLimit());
  await limits.see(a, row(id, { provider: swe }));
  return a;
}
async function freeRelapse(a) {
  clock += 1000;
  words[a.id].push({ role: 'user', mark: a.limit.id, text: goOn(false) }, { role: 'assistant', text: freeLimit() });
  await limits.see(a, row(a.id, { provider: swe }));
}

test('the five saved short waits are freed without a new error, whatever the daily quota says, five minutes apart', async () => {
  const workers = [];
  for (const id of ['one', 'two', 'three', 'four', 'five']) {
    const a = await freeStopped(id);
    // The old map knew the provider's time, but the account overwrote its wait.
    Object.assign(a.limit, { pool: 'omp/devin', until: T + 24 * HOUR, blocked: true });
    workers.push(a);
  }
  pool = accountsOf({ reports: [{ provider: 'devin', fetchedAt: T, metadata: { sweFree: true }, limits: [
    { status: 'exhausted', amount: { usedFraction: 1 }, window: { resetsAt: T + 24 * HOUR } },
  ] }] });
  start();
  for (const a of workers) await limits.see(a, row(a.id, { provider: swe }));
  assert.ok(workers.every((a) => a.limit.pool === swe && a.limit.until === T + MINUTE + 19_000 && !a.limit.blocked));
  await pass(1, ...workers);
  assert.deepEqual(sent, [], 'not before the provider time and its margin');
  await pass(1, ...workers);
  assert.deepEqual(sent, ['one']);
  // Restarting the map does not free the rest all at once.
  start();
  for (const a of workers) await limits.see(a, row(a.id, { provider: swe }));
  await pass(4, ...workers);
  assert.deepEqual(sent, ['one']);
  await pass(1, ...workers);
  assert.deepEqual(sent, ['one', 'two']);
  await pass(15, ...workers);
  assert.deepEqual(sent, ['one', 'two', 'three', 'four', 'five']);
});

test('a later reset reported to one worker holds every worker of that model, not an unrelated model', async () => {
  const a = await freeStopped('a'), b = await freeStopped('b'), other = agent('other');
  said('other', freeLimit(180));
  await limits.see(other, row('other', { provider: 'omp/devin/another-free-model' }));
  clock += MINUTE;
  words.b = [...words.b.slice(0, 1), { role: 'assistant', text: freeLimit(180) }];
  await limits.see(b, row('b', { provider: swe }));
  await pass(1, a, b, other);
  assert.deepEqual(sent, []);
  await pass(2, a, b, other);
  assert.deepEqual(sent, ['other']);
  await pass(1, a, b, other);
  assert.deepEqual(sent, ['other', 'a']);
});

test('Claude, Codex and Devin account limits still wait for their measured quota, not a shorter time in an error', async () => {
  const all = [];
  for (const [provider, error] of [
    ['omp/anthropic/claude-opus-5-6', claude(19_000)],
    ['omp/openai-codex/gpt-6.2-sol', codexLimit + ' retry-after-ms=19000'],
    [swe, '[System Error] Devin stream error failed_precondition: Your daily usage quota has been exhausted. It will reset in 19 seconds.'],
  ]) {
    const a = agent(provider);
    said(a.id, error);
    await limits.see(a, row(a.id, { provider }));
    all.push(a);
  }
  pool = ['omp/anthropic', 'omp/openai-codex', 'omp/devin'].map((pool) => account({ pool, freeAt: T + 24 * HOUR }));
  await pass(20, ...all);
  assert.deepEqual(sent, []);
  assert.ok(all.every((a) => a.limit.until === T + 24 * HOUR));
});

test('a shared model that stays full holds all its workers back longer, but never gives up while there is a governor', async () => {
  start({ governed: (a) => a.town === 'keystone' });
  pool = [account({ pool: 'omp/devin', open: true })]; // free-model room is not account room, in either direction
  const a = await freeStopped('a', { town: 'keystone' }), b = await freeStopped('b', { town: 'keystone' }), since = clock;
  for (const minutes of [10, 20, 40, 80, 160, 160]) {
    clock = a.limit.until;
    await tend(a, b);
    assert.equal(sent.at(-1), 'a');
    await freeRelapse(a);
    assert.deepEqual([a.limit.earliest - clock, a.limit.off, a.limit.since], [minutes * MINUTE, false, since]);
    const before = sent.length;
    clock = a.limit.until - MINUTE;
    await tend(a, b);
    assert.equal(sent.length, before, 'its backoff holds its peers too');
    assert.equal(limits.full([a, b])[0][1].length, 2);
  }
  // With a real run between stops, this is no row of failures any more.
  clock = a.limit.until;
  await tend(a);
  clock += HOUR;
  words.a.push({ role: 'user', mark: a.limit.id, text: goOn(false) }, { role: 'assistant', text: freeLimit() });
  await limits.see(a, row('a', { provider: swe }));
  assert.deepEqual([a.limit.tries, a.limit.since, a.limit.heard], [1, clock, false]);
});

test('without a governor, the existing call after repeated failures still applies to a free-model limit', async () => {
  const a = await freeStopped('alone', { town: 'abandoned-town' });
  for (let n = 0; n < 5; n++) {
    clock = a.limit.until;
    await tend(a);
    await freeRelapse(a);
  }
  assert.deepEqual([a.limit.tries, a.limit.off, limits.waits(a)], [6, 'often', false]);
});

test('a shared model limit cannot undo a pause by the player or repeat a continuation', async () => {
  const a = await freeStopped('paused');
  limits.leave(a);
  clock += HOUR;
  await tend(a);
  assert.deepEqual(sent, []);
  assert.equal(limits.holds(a, a.limit.id), false);
  const b = await freeStopped('b');
  clock = b.limit.until;
  await tend(b);
  await tend(b);
  assert.deepEqual(sent, ['b']);
});

test('who stops again at once waits longer each time, and a real run starts anew', async () => {
  const a = await stopped('a', null);
  pool = [account({ open: true })];
  const gaps = [];
  for (let n = 0; n < 4; n++) {
    const from = clock;
    while (sent.length === n) await pass(1, a);
    gaps.push((clock - from) / MINUTE);
    await relapse(a);
  }
  assert.deepEqual(gaps, [5, 10, 20, 40]);
  while (sent.length === 4) await pass(1, a);
  await limits.see(a, row('a', { status: 'running' }));
  clock += HOUR;
  said('a', claude());
  await limits.see(a, row('a'));
  assert.equal(a.limit.tries, 1);
});

test('when omp cannot be asked, the time the provider gave counts, and omp is left alone for longer', async () => {
  pool = new Error('omp usage failed (ENOENT)');
  const a = await stopped('a', HOUR);
  await pass(59, a);
  assert.deepEqual([sent, logged, reads], [[], ['limits omp usage failed (ENOENT)'], 4]);
  await pass(1, a);
  assert.deepEqual(sent, ['a']);
});

test('nobody who has gone on, was archived or was told to stay goes on', async () => {
  const [on, gone, left, other] = [await stopped('on'), await stopped('gone'), await stopped('left'), await stopped('other')];
  const id = on.limit.id;
  assert.equal(limits.holds(on, id), true);
  await limits.see(on, row('on', { status: 'running' }));
  await limits.see(gone, undefined);
  limits.leave(left);
  said('other', '[System Error] 401 invalid key');
  clock += MINUTE;
  await limits.see(other, row('other'));
  assert.equal(limits.holds(on, id), false);
  pool = [account({ open: true })];
  await pass(20, on, gone, left, other);
  assert.deepEqual([sent, [on, gone, left, other].map(limits.waits)], [[], [false, false, false, false]]);
});

test('a pause outlives a restart, an unloaded agent and a conversation that cannot be read', async () => {
  let a = await stopped('a'), id = a.limit.id;
  a = JSON.parse(JSON.stringify(a));
  start();
  const unloaded = row('a', { status: 'closed' });
  await limits.see(a, unloaded);
  assert.deepEqual([unloaded.status, a.limit.id, limits.waits(a)], ['error', id, true]);
  clock += MINUTE;
  const kept = words.a;
  words.a = new Error('paseo logs timed out');
  await limits.see(a, row('a'));
  assert.equal(limits.waits(a), true);
  words.a = kept;
  await limits.see(a, row('a')); // touched, but it says the same
  assert.deepEqual([a.limit.id, a.limit.at], [id, T]);
});

test('an agent that does not move after all becomes the player\'s', async () => {
  const a = await stopped('a');
  pool = [account({ open: true })];
  await pass(5, a);
  clock += 9 * MINUTE;
  await limits.see(a, row('a', { updatedAt: a.limit.version }));
  assert.equal(limits.waits(a), true);
  clock += 2 * MINUTE;
  await limits.see(a, row('a', { updatedAt: a.limit.version }));
  assert.deepEqual([limits.waits(a), a.limit.off], [false, 'lost']);
});

test('one that cannot be told is told later', async () => {
  const a = await stopped('a');
  pool = [account({ open: true })];
  clock += 6 * MINUTE;
  pool[0].readAt = clock;
  await assert.rejects(limits.tend([a], { ...mail, send() { throw new Error('cannot write'); } }));
  await tend(a);
  assert.deepEqual(sent, ['a']);
});

test('only governors hear about workers', () => {
  assert.match(goOn(true), /replace/);
  assert.doesNotMatch(goOn(false), /workers/);
});
