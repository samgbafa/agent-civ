const minute = 60_000;
export const windowName = s => ({ '5h': '5-hour', '7d': 'weekly', '1d': 'daily', '30d': 'monthly', '1m': 'monthly' })[s] ?? s;
// A dated, exhausted window stays exhausted until its reset. Never turn a past reset into observed room.
export function evidence(a, w, now) {
  if (w.used === null || !a.at || a.at > now + minute || w.reset && w.reset <= now) return null;
  return now - a.at <= 20 * minute || w.used === 100 && w.reset > now ? w.used : null;
}
export function pressure(a, now) {
  const general = a.windows.filter(w => w.general), known = general.map(w => evidence(a,w,now));
  const full = general.filter((_,i) => known[i] === 100), near = general.filter((_,i) => known[i] >= 90 && known[i] < 100);
  const limits = full.length ? full : near;
  // All binding windows must refresh; never promise the short reset when the week binds too.
  const next = limits.length ? limits.every(w => w.reset > now) ? Math.max(...limits.map(w => w.reset)) : null : null;
  return { a, full, near, next, unknown: a.unknown || !general.length || known.includes(null) };
}
export function pools(sources) {
  return sources.flatMap(source => {
    const groups = new Map();
    for (const a of source.rows) {
      if (!groups.has(a.provider)) groups.set(a.provider, []);
      groups.get(a.provider).push(a);
    }
    return [...groups].map(([name, rows]) => ({ name, rows, source })).sort((a,b) => a.name === 'Claude' ? -1 : b.name === 'Claude' ? 1 : a.name.localeCompare(b.name));
  });
}
export function bottleneck(report, now, time) {
  const say = (text, sign = null) => ({ text, sign });
  if (!report || report.reading && report.sources.every(s => !s.at && !s.failed)) return say('Reading account limits…');
  const groups = pools(report.sources);
  let best, meter, unknown = report.sources.some(s => s.failed || !s.at);
  for (const { name, rows, source } of groups) {
    const views = rows.map(a => pressure(a,now)), n = rows.length;
    unknown ||= rows.some(a => a.unknown || a.windows.some(w => evidence(a,w,now) === null));
    if (source.name !== 'omp') {
      // A native meter can restrict just one feature; do not call the whole account blocked.
      for (const a of rows) for (const w of a.windows) if (!meter && evidence(a,w,now) >= 90) {
        meter = say(`${name}: ${a.account} is ${w.used === 100 ? 'at' : 'near'} the ${w.name.toLowerCase()} limit. ${w.reset > now ? `Next refresh: ${time(w.reset)}.` : 'No refresh time is known.'}`);
      }
      continue;
    }
    const full = views.filter(p => p.full.length), close = views.filter(p => !p.full.length && p.near.length);
    if (!full.length && !close.length) continue;
    const limited = full.length > 0, affected = limited ? full : close, k = affected.length;
    const score = (full.length === n ? 2 : limited ? 1 : 0) + k/n;
    if (best && best.score >= score) continue;
    const meters = p => limited ? p.full : p.near;
    const common = meters(affected[0]).find(w => affected.every(p => meters(p).some(v => v.name === w.name)));
    const subject = n === 1 ? `The ${name} account is` : `${k === n ? `All ${n}` : `${k} of ${n}`} ${name} accounts ${k === 1 ? 'is' : 'are'}`;
    const next = views.filter(p => p.next).sort((a,b) => a.next - b.next)[0];
    const unreadable = views.filter(p => p.a.unknown).length, stale = views.filter(p => !p.a.unknown && p.unknown).length;
    const text = `${subject} ${limited ? 'at' : 'near'} ${common ? 'the ' + windowName(common.name) + ' limit' : 'a quota limit'}${limited && close.length ? `; ${close.length} more ${close.length === 1 ? 'is' : 'are'} close` : ''}. `
      + (next ? `Next known relief: ${next.a.account} at ${time(next.next)}.` : 'No refresh time is known.')
      + (unreadable ? ` ${unreadable} couldn’t be read.` : '') + (stale ? ` ${stale} ${stale === 1 ? 'has' : 'have'} an out-of-date reading.` : '');
    best = { score, result: say(text, full.length === n ? `${name} limited` : null) };
  }
  if (best?.result.sign) return best.result;
  const m = report.system;
  if (m && now - m.at <= 600_000 && m.cpuWait >= 20 && m.load >= m.cores) return say('Work on this machine is waiting for CPU time.', 'CPU contention');
  if (best) return best.result;
  if (meter) return meter;
  if (unknown) return say('No limit is visible in the readings we have. Some usage is unknown.');
  if (!groups.length) return say('No accounts were reported.');
  return say('No pool bottleneck is visible.');
}
const POOLS = { 'omp/anthropic': 'Claude', 'omp/openai-codex': 'Codex', 'omp/devin': 'Devin', antigravity: 'Antigravity' };
/** Whether the accounts of a model have room: { state: 'open' | 'near' | 'full', next }, or null when the readings don't say. next: when a full one has some again, or null. */
export function roomOf(report, pool, now) {
  const native = !pool.startsWith('omp/'), source = report?.sources.find(s => (s.name === 'omp') !== native);
  const states = (source?.rows ?? []).filter(a => a.provider === POOLS[pool]).map(a => {
    const windows = a.windows.filter(w => native ? w.name.startsWith('Gemini ') : w.general), used = windows.map(w => evidence(a,w,now)), most = 100 - (a.reserve ?? 0);
    const spent = windows.filter((_,i) => used[i] !== null && used[i] >= most);
    if (spent.length) return { state: 'full', next: spent.every(w => w.reset > now) ? Math.max(...spent.map(w => w.reset)) : null };
    return { state: !used.length || used.includes(null) ? null : used.some(u => u >= 90) ? 'near' : 'open', next: null };
  });
  const best = ['open','near',null].map(state => states.find(s => s.state === state)).find(Boolean);
  if (best || !states.length) return best?.state ? best : null;
  const times = states.map(s => s.next).filter(Boolean);
  return { state: 'full', next: times.length ? Math.min(...times) : null };
}
export function working(state, stopped = false) {
  const byTown = new Map();
  function add(town, agent, title) {
    if (!agent || !(stopped ? agent.limitStop : ['working','starting'].includes(agent.status))) return;
    if (!byTown.has(town)) byTown.set(town, []);
    byTown.get(town).push({ title, model: agent.provider || 'Model unknown', starting: agent.status === 'starting' });
  }
  add(state?.chancellor?.capital?.name ?? 'Above all towns', state?.chancellor?.governor, state?.chancellor?.governor.name);
  for (const t of state?.towns ?? []) {
    add(t.name, t.governor, t.governor.name || 'Governor');
    for (const w of t.workers) add(t.name, w, w.title);
  }
  for (const u of state?.units ?? []) {
    if (u.agent) add(state.towns.find(t => t.id === u.fromTown)?.name ?? 'In the field', u.agent, u.agent.title || 'Scout');
    if (u.founding) add(u.founding.name, u.founding, u.founding.governor || 'Founding governor');
  }
  return [...byTown];
}
export function stopLabel(towns) {
  const agents = towns.flatMap(([,a]) => a);
  return agents.length ? `${agents.length} ${agents.length === 1 ? 'agent' : 'agents'} stopped at a ${agents.every(a => /claude|anthropic|opus|sonnet|haiku/i.test(a.model)) ? 'Claude' : 'provider'} limit` : '';
}
