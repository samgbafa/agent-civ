// Usage is a separate, demand-driven read. Never run a model or read a credential store here.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { availableParallelism, homedir, loadavg } from 'node:os';
import { join } from 'node:path';
import { ompFallback } from './installation.mjs';
import { promisify } from 'node:util';

const exec = promisify(execFile), interval = 300_000;
const names = new Map(Object.entries({ anthropic: 'Claude', 'openai-codex': 'Codex', devin: 'Devin', codex: 'Codex', copilot: 'GitHub Copilot', antigravity: 'Antigravity', claude: 'Claude', openrouter: 'OpenRouter', cursor: 'Cursor', zai: 'Z.ai', grok: 'Grok', openai: 'OpenAI' }));
const nativeWindows = new Map(Object.entries({ weekly: 'Weekly', primary: 'Primary', secondary: 'Secondary', 'gemini-weekly': 'Gemini weekly', 'gemini-5h': 'Gemini 5h', '3p-weekly': 'Claude & GPT weekly', '3p-5h': 'Claude & GPT 5h', premium_interactions: 'Premium requests' }));
const pct = n => Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
const date = n => { const t = typeof n === 'string' ? Date.parse(n) : n; return Number.isSafeInteger(t) && t > 0 && t < Date.UTC(2150, 0) ? t : null; };
const list = value => { if (!Array.isArray(value)) throw Error('Unreadable report'); return value; };
const ompWindows = new Map([
  ['anthropic', ['anthropic:5h', 'anthropic:7d']],
  ['openai-codex', ['openai-codex:primary', 'openai-codex:secondary']],
  ['devin', ['devin:quota:daily', 'devin:quota:weekly']],
]);
/** A daemon with OMP credentials may report accounts the app's own OMP CLI cannot see. */
export function paseoOmp(row) {
  if (row?.sourceId !== 'omp' || row.report?.status !== 'available' || !Array.isArray(row.report.windows)) return null;
  const windows = row.report.windows;
  const id = windows[0]?.id;
  const provider = typeof id === 'string' && id.split(':', 1)[0], expected = ompWindows.get(provider);
  if (!expected) return null;
  const at = date(row.successfulAt);
  const known = expected.map(id => windows.find(w => w?.id === id)).filter(Boolean);
  return { provider, at, windows: known, complete: known.length === expected.length && known.every(w => pct(w.usedPct) !== null) };
}
// Private join key for a failed read; symbol properties are never serialized to JSON.
const identity = Symbol('account identity');
function address(value) {
  if (typeof value !== 'string') return null;
  const m = /^([a-z0-9][a-z0-9._+-]{0,47})@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i.exec(value);
  return m && !/^(?:sk-|gh[pousr]_|eyJ)|[a-z0-9]{28}|^[\da-f-]{32,}$/i.test(m[1]) ? [m[1], m[2].toLowerCase()] : null;
}
function grants(r) {
  if (!Number.isSafeInteger(r?.availableCount) || r.availableCount < 0) return null;
  return { count: r.availableCount, dates: Array.isArray(r.credits) ? r.credits.filter(c => c?.status === 'available').map(c => date(c.expiresAt)) : [] };
}

// Only these projected fields cross the HTTP boundary. Even unknown provider names and labels
// get local names: raw reports contain account IDs, emails, free text and upstream diagnostics.
export function accounts(source, data, { includeOmp = false } = {}) {
  const groups = new Map(), rows = [], addresses = [];
  function add(key, ref, email, at, windows, reserve = null, credits = null) {
    if (!groups.has(key)) groups.set(key, names.get(key) ?? `Provider ${groups.size + 1}`);
    const mail = address(email);
    addresses.push(mail);
    rows.push({ provider: groups.get(key), [identity]: ref ?? mail?.join('@'), at: date(at), windows, reserve, credits, unknown: !windows.length || windows.some(w => w.used === null) });
  }
  if (source === 'Paseo') {
    for (const r of list(data)) {
      if (r?.sourceId === 'omp') {
        const omp = includeOmp && paseoOmp(r);
        if (omp) add(omp.provider, r.id, r.account?.label, omp.at, omp.windows.map(w => ({
          name: w.durationSeconds === 18000 ? '5h' : w.durationSeconds === 604800 ? '7d' : w.id.split(':').at(-1),
          used: pct(w.usedPct), reset: date(w.resetsAt), general: omp.complete,
        })));
        continue; // do not count the same account twice
      }
      const ws = Array.isArray(r?.report?.windows) && r.report.status === 'available' ? r.report.windows : [];
      add(r?.sourceId, r?.account?.id, r?.account?.label, r?.successfulAt, ws.map((w, i) => ({ name: nativeWindows.get(w?.id) ?? `Window ${i + 1}`, used: pct(w?.usedPct), reset: date(w?.resetsAt), general: false })));
    }
  } else {
    for (const r of list(data?.reports)) {
      const windows = (Array.isArray(r?.limits) ? r.limits : []).map((l, i) => {
        const span = /^(5h|7d|1d|30d|1m)$/.exec(l?.window?.id)?.[0];
        const general = ['anthropic:5h','anthropic:7d','openai-codex:primary','openai-codex:secondary','devin:quota:daily','devin:quota:weekly'].includes(l?.id);
        const name = general && span ? span : l?.id === 'anthropic:7d:fable' ? 'Fable 7d' : `Window ${i + 1}${span ? ' · ' + span : ''}`;
        return { name, general, used: l?.amount?.unit === 'percent' ? pct(l.amount.used) : null, reset: date(l?.window?.resetsAt) };
      });
      add(r?.provider, r?.metadata?.credentialId, r?.metadata?.email, r?.fetchedAt, windows, pct(r?.policy?.reservePct), grants(r?.resetCredits));
    }
    for (const r of list(data?.accountsWithoutUsage)) add(r?.provider, r?.credentialId ?? r?.id, r?.email, null, []);
  }
  const seen = new Map();
  rows.forEach((r, i) => {
    const mail = addresses[i], collision = mail && addresses.some((m,j) => rows[j].provider === r.provider && m?.[0].toLowerCase() === mail[0].toLowerCase() && m[1] !== mail[1]);
    const label = mail ? collision ? mail.join('@') : mail[0] : `Account ${i + 1}`;
    const key = r.provider + '/' + label, n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    r.account = n === 1 ? label : `${label} (${n})`;
  });
  return rows;
}

async function ask(program, args) {
  const opts = { timeout: 12_000, killSignal: 'SIGKILL', maxBuffer: 2 * 1024 * 1024 };
  const override = program === 'omp' && process.env.CIV_OMP;
  let result;
  try { result = await exec(override || program, args, opts); }
  catch (e) {
    if (program !== 'omp' || override || !ompFallback || e.code !== 'ENOENT') throw e;
    // Try the configured fallback only when PATH has no OMP.
    result = await exec(join(homedir(), ompFallback), args, opts);
  }
  return JSON.parse(result.stdout);
}
/** What `omp usage --json` or `paseo usage --json` says. The map also asks before agents that stopped at a limit go on. */
export const command = (source, { refresh = false } = {}) => source === 'omp'
  ? ask('omp', ['usage', '--json', '--no-extensions']) : ask('paseo', ['usage', '--json', ...(refresh ? ['--refresh'] : [])]);
/** The lists of backup models in OMP's own settings on this machine: { "provider/model": ["provider/model"] }. */
export const machineChains = async () => (await ask('omp', ['config', 'get', 'retry.fallbackChains', '--json'])).value ?? {};
async function machine() {
  const load = loadavg()[0], cores = availableParallelism();
  const psi = await readFile('/proc/pressure/cpu', 'utf8').catch(() => '');
  const value = /^some avg10=\S+ avg60=([\d.]+)/m.exec(psi);
  return { at: Date.now(), load: Math.round(load * 10) / 10, cores, cpuWait: value ? pct(Number(value[1])) : null };
}

export function createCompute(read = command, clock = Date.now, host = machine) {
  const sources = ['omp', 'Paseo'].map(name => ({ name, at: null, failed: false, rows: [] }));
  let due = 0, pending, system = null, daemonOmp = [];
  return () => {
    if (!pending && clock() >= due) {
      due = clock() + interval;
      pending = Promise.all([host().then(value => { system = value; }, () => { system = null; }), ...sources.map(async s => {
        try {
          const data = await read(s.name);
          const rows = accounts(s.name, data);
          if (s.name === 'Paseo') daemonOmp = accounts(s.name, data.filter(r => r?.sourceId === 'omp'), { includeOmp: true });
          for (const r of rows) if (!r.windows.length) {
            const old = r[identity] != null && s.rows.find(o => o[identity] === r[identity] && o.provider === r.provider);
            if (old) Object.assign(r, { at: old.at, windows: old.windows, reserve: old.reserve, credits: old.credits });
          }
          Object.assign(s, { at: clock(), rows, failed: false });
        } catch { s.failed = true; } // retain last good; never log raw diagnostics
      })]).finally(() => { pending = null; });
    }
    const visible = !sources[0].rows.some(r => r.windows.length) && daemonOmp.length
      ? [{ ...sources[0], rows: daemonOmp, failed: sources[1].failed, at: sources[1].at }, sources[1]] : sources;
    return { sources: visible, system, reading: !!pending };
  };
}
