import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { accounts, createCompute, paseoOmp } from './compute.mjs';
import { bottleneck, roomOf, working } from './public/compute.js';

const now = Date.UTC(2026, 11, 25), hour = 3600_000;
// Reduced omp recording: four full short windows, one at 99%; identities replaced.
const raw = () => ({ reports: [100,100,100,99,100].map((used,i) => ({ provider: 'anthropic', fetchedAt: now,
  metadata: { credentialId: i + 1, email: `private-${i}@example.test` }, policy: { reservePct: 10 },
  limits: [[used,'5h',i+1], [[100,63,86,27,44][i],'7d',20+i]].map(([n, span, t]) => ({ id: 'anthropic:'+span, amount: { unit: 'percent', used: n }, window: { id: span, resetsAt: now + t * hour } })),
  resetCredits: { availableCount: 1, credits: [{ status: 'available', expiresAt: new Date(now + 7*hour).toISOString() }] } })), accountsWithoutUsage: [] });
const status = (data, t = now) => bottleneck({ sources: [{ name: 'omp', at: now, rows: accounts('omp',data) }] }, t, ms => `${(ms-now)/hour}:00`);

test('a near limit gets a named recovery; a weekly block outlasts the short window', () => {
  const data = raw();
  assert.equal(status(data).text, '4 of 5 Claude accounts are at the 5-hour limit; 1 more is close. Next known relief: private-1 at 2:00.');
  assert.equal(status(data).sign, null);
  data.reports.forEach(r => { r.limits[0].amount.used = 99; r.limits[1].amount.used = 0; });
  assert.equal(status(data).text, 'All 5 Claude accounts are near the 5-hour limit. Next known relief: private-0 at 1:00.');
  assert.equal(status(data).sign, null);
  data.reports.forEach(r => r.limits[0].amount.used = 100);
  data.reports[0].limits[1].amount.used = 100;
  assert.deepEqual(status(data), { text:'All 5 Claude accounts are at the 5-hour limit. Next known relief: private-1 at 2:00.', sign:'Claude limited' });
  data.reports[0].limits[1].window.resetsAt = null;
  assert.match(status(data).text,/private-1 at 2:00/);
});
test('mixed-age recordings: an expired reading is not free, and missing usage does not erase the other accounts', () => {
  const data = raw();
  data.reports[0].fetchedAt -= hour;
  data.reports[0].limits[1].amount.used = 20;
  data.reports[1].fetchedAt -= 8*60_000;
  data.reports[2].limits[0].amount.used = 3;
  const removed = data.reports.pop().metadata;
  data.accountsWithoutUsage.push({provider:'anthropic',id:removed.credentialId,email:removed.email});
  assert.equal(status(data).text,'2 of 5 Claude accounts are at the 5-hour limit; 1 more is close. Next known relief: private-0 at 1:00. 1 couldn’t be read. 1 has an out-of-date reading.');
  assert.match(status(data, now + hour).text,/1 of 5 Claude accounts is at the 5-hour limit.*private-1 at 2:00/);
});
test('unknown usage never becomes empty or zero, including malformed rows beside good readings', () => {
  const data = raw();
  for (const bad of [null,'100',-1,101]) {
    data.reports[0].limits[0].amount.used = bad;
    assert.equal(accounts('omp',data)[0].windows[0].used, null);
  }
  assert.throws(() => accounts('omp',{}));
  data.reports.push(null);
  assert.match(status(data).text,/Claude accounts are at a quota limit/);
  assert.equal(status({reports:[],accountsWithoutUsage:[]}).text,'No accounts were reported.');
  const calm = raw(); calm.reports.forEach(r => r.limits.forEach(l => l.amount.used = 10));
  assert.equal(status(calm).text,'No pool bottleneck is visible.');
});
test('only email names reach the page; include domains for collisions, never IDs or diagnostic text', () => {
  const data = raw(), addresses = ['team@one.test','team@two.test','team-1@one.test','sk-secret@one.test','not-a-mail'];
  data.reports.forEach((r,i) => { r.metadata.email=addresses[i]; r.metadata.credentialId='hidden-id-'+i; r.notes=['private']; });
  const rows = accounts('omp',data);
  assert.deepEqual(rows.map(a => a.account),['team@one.test','team@two.test','team-1','Account 4','Account 5']);
  assert.doesNotMatch(JSON.stringify(rows),/hidden-id|private|sk-secret|not-a-mail|team-1@/);
  assert.deepEqual(rows[0].credits,{count:1,dates:[now+7*hour]});
  const native = accounts('Paseo',[{sourceId:'omp'},{sourceId:'copilot',report:{status:'error',error:'private'}}]);
  assert.equal(native.length,1); assert.equal(native[0].unknown,true);
});
test('Compute uses daemon OMP quota when the local CLI has none, without counting duplicate accounts', async () => {
  const reported = {
    sourceId: 'omp', successfulAt: new Date(now).toISOString(),
    report: { status: 'available', windows: [
      { id: 'openai-codex:primary', usedPct: 20, durationSeconds: 18000 },
      { id: 'openai-codex:secondary', usedPct: 15, durationSeconds: 604800 },
    ] },
  };
  assert.deepEqual(paseoOmp(reported), {
    provider: 'openai-codex', at: now, windows: reported.report.windows, complete: true,
  });
  assert.equal(paseoOmp({ ...reported, report: { ...reported.report, windows: reported.report.windows.slice(0, 1) } }).complete, false);
  assert.equal(paseoOmp({ ...reported, sourceId: 'codex' }), null);
  const local = { reports: [], accountsWithoutUsage: [] };
  let clock = now;
  const get = createCompute(async name => name === 'omp' ? local : [reported], () => clock, async () => null);
  get(); await setImmediate();
  assert.deepEqual(get().sources.map(s => s.rows.map(r => [r.provider, r.windows.map(w => w.used)])), [[['Codex', [20, 15]]], []]);
  local.reports = raw().reports;
  clock += 300_000;
  get(); await setImmediate();
  assert.deepEqual(get().sources.map(s => s.rows.length), [5, 0]);
});

test('a hanging read never holds the caller; one read per source per interval, failures retain age', async () => {
  let t = now, settle, calls = 0;
  const get = createCompute(async name => { calls++; if (name === 'Paseo') return []; if (t !== now) throw Error('private'); return new Promise(r => { settle = r; }); }, () => t, async () => null);
  assert.equal(get().reading, true); get(); assert.equal(calls, 2);
  settle(raw()); await setImmediate(); const old = get().sources[0].rows;
  t += 299_999; get(); assert.equal(calls, 2);
  t++; get(); await setImmediate(); const failed = get().sources[0];
  assert.equal(calls, 4); assert.deepEqual(failed.rows, old); assert.equal(failed.at, now); assert.equal(failed.failed, true);
});
test('says of a model whether its accounts have room, and when again, and nothing that nobody has read', () => {
  const account = (provider, used, reset, at = now) => ({ provider, at, reserve: null, windows: used === null ? [] : [{ name: '5h', general: true, used, reset }] });
  const room = (...rows) => roomOf({ sources: [{ name: 'omp', rows }, { name: 'Paseo', rows: [{ provider: 'Antigravity', at: now, reserve: null, windows: [{ name: 'Gemini 5h', general: false, used: 40, reset: now + 9 }, { name: 'Claude & GPT 5h', general: false, used: 100, reset: now + 9 }] }] }] }, 'omp/anthropic', now);
  assert.deepEqual(room(account('Claude', 100, now + 500), account('Claude', 30, now + 900)), { state: 'open', next: null });
  assert.equal(room(account('Claude', 95, now + 500), account('Claude', 100, now + 900)).state, 'near');
  assert.deepEqual(room(account('Claude', 100, now + 900), account('Claude', 100, now + 500), account('Codex', 1, now + 5)), { state: 'full', next: now + 500 });
  assert.deepEqual([room(), room(account('Claude', null)), room(account('Claude', 100, now - 1)), room(account('Claude', 100, now + 5), account('Claude', 10, now + 5, now - 7_200_000)), roomOf(null, 'omp/devin', now)], [null, null, null, null, null]);
  assert.equal(roomOf({ sources: [{ name: 'Paseo', rows: [{ provider: 'Antigravity', at: now, reserve: null, windows: [{ name: 'Gemini 5h', general: false, used: 40, reset: now + 9 }] }] }] }, 'antigravity', now).state, 'open');
});
test('permission waits are not counted as agents working or waiting on quota', () => {
  const a = {status:'working', provider:'Opus', title:'Builder'};
  const town = {name:'Mill', governor:{status:'waiting'},workers:[a]};
  assert.deepEqual(working({ towns:[town], units:[] }), [['Mill',[{title:'Builder',model:'Opus',starting:false}]]]);
});
