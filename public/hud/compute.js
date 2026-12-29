import { bottleneck, evidence, pools, pressure, roomOf, stopLabel, windowName, working } from '../compute.js';
import { modelPool } from '../model-routes.js';
import { signInNeeded } from '/signin.js';
import { ago, h, live, plural } from './dom.js';
import { demo, game, render } from './game.js';

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const calendar = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const time = t => !t ? 'time unknown' : (new Date(t).toDateString() === new Date().toDateString() ? '' : calendar.format(t) + ', ') + clock.format(t);
const day = 86_400_000;
let report = null, lost = false, busy = false, due = 0, refresh = false;
async function read() {
  if (document.hidden || signInNeeded() || busy || (!refresh && Date.now() < due)) return;
  busy = true;
  refresh = false;
  try {
    const r = await fetch('/api/compute', { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw Error();
    report = await r.json(); lost = false;
  } catch { lost = true; }
  busy = false;
  due = Date.now() + (report?.reading ? 2000 : lost ? 60_000 : 300_000);
  render();
  if (refresh) read();
}
if (demo === null) {
  read();
  setInterval(read, 2000);
  document.addEventListener('visibilitychange', read);
  document.addEventListener('civ:connected', () => { refresh = lost; read(); });
  document.addEventListener('civ:signed-in', () => { refresh = true; read(); });
}
const lead = () => demo !== null ? { text: 'The demo world has no connected accounts.' } : lost && !report ? { text: 'Account usage could not be read.' } : bottleneck(report, Date.now(), time);
/** What the sign for the bar and the list says, or null: { short, text }. It is short, because the towns stand next to it. */
export function computeSign() {
  const stops = game.state?.online !== false && working(game.state, true), text = (stops && stopLabel(stops)) || lead().sign;
  return text ? { text, short: text.replace(/ at a .*/, '') } : null;
}
/** Whether a model has room, as far as the accounts say, see roomOf. */
export const roomFor = model => roomOf(report, modelPool(model), Date.now());
const note = text => h('p', { class: 'compute-note' }, text);
function worth(n) {
  return n === 0 ? 'nothing' : n < .05 ? 'almost nothing' : `about ${Number(n.toFixed(n < .1 ? 2 : 1))} ${Math.round(n*10) === 10 ? 'account’s' : 'accounts’'} worth`;
}
function room(rows, now) {
  const totals = new Map();
  for (const a of rows) for (const w of a.windows) {
    const used = evidence(a,w,now);
    if (used === null || w.name.startsWith('Window ')) continue;
    const t = totals.get(w.name) ?? { left: 0, count: 0 };
    t.left += (100-used)/100; t.count++; totals.set(w.name,t);
  }
  return [...totals].map(([key,t]) => `${key === '5h' ? 'Left in the 5-hour window' : key === '7d' ? 'This week' : windowName(key)}: ${worth(t.left)}${t.count < rows.length ? ` (${t.count} of ${rows.length} known)` : ''}.`).join(' ');
}
export function computeBody() {
  const body = h('div', { class: 'body compute', tabindex: -1 });
  const open = new Set();
  function more(key, summary, ...children) {
    return h('details', { open: open.has(key), ontoggle: e => { if (!e.target.isConnected) return; if (e.target.open) open.add(key); else open.delete(key); } }, h('summary', { 'data-k': key }, summary), children);
  }
  function account(a, key, now) {
    const p = pressure(a, now), full = !!p.full.length, near = !!p.near.length;
    const relevant = a.windows.filter(w => w.general || !a.windows.some(v => v.general));
    const dated = relevant.filter(w => w.reset > now && w.used > 0);
    const next = full || near ? p.next : dated.length ? Math.min(...dated.map(w => w.reset)) : null;
    const label = full ? 'At limit' : near ? 'Near limit' : a.unknown ? 'Usage unavailable' : '';
    const when = next ? `Resets at ${time(next)}` : full || near ? 'Reset time unknown' : '';
    const meters = relevant.map(w => `${windowName(w.name)} ${w.used === null ? 'unknown' : Number(w.used.toFixed(1)) + '%'}`).join(' · ');
    const pos = ms => `${Math.min(100,(ms-now)/day*100)}%`;
    const graph = h('i', { class:'compute-track', 'aria-hidden':'true' },
      (full || near) && next && h('i',{ class: full ? 'held' : 'near', vars:{pos:pos(next)} }),
      dated.filter(w => w.reset <= now+day).map(w => h('b',{ vars:{pos:pos(w.reset)} })));
    return more(key + a.account, [h('strong',null,a.account), h('span',null,[label,when].filter(Boolean).join(' · ')),
      h('small',null,(a.at && (now-a.at > 1_200_000 || a.unknown) ? 'Last read: ' : '') + meters), graph],
      a.windows.map(w => h('p',null,`${windowName(w.name)}: ${w.used === null ? 'usage unknown' : w.used + '% used'}. ${w.reset ? 'Resets at ' + time(w.reset) + '.' : 'Reset time unknown.'}`)),
      h('p',null,`Reserve: ${a.reserve === null ? 'not reported' : a.reserve + '%'}. Saved resets: ${a.credits?.count ?? 'not reported'}.`),
      a.credits?.count > 0 && h('p',null,'Expires: ' + (a.credits.dates.length ? a.credits.dates.map(time).join(', ') : 'unknown') + '.'),
      note(a.at ? `Account read ${ago(a.at)}.` : 'No dated reading.'));
  }
  function provider({ name, source, rows }, now) {
    const total = room(rows,now);
    return h('section', { class:'compute-pool' }, h('h3',null,name,h('small',null,source.name + ' · ' + plural(rows.length,'account'))),
      h('p',{class:'compute-room'},total || 'How much is left is unknown.'),
      h('div',{class:'compute-axis'},h('small',null,'Now'),h('small',null,'+12 hours'),h('small',null,'+24 hours')),
      rows.map(a => account(a,`${source.name}/${name}/`,now)));
  }
  function update() {
    const now = Date.now(), towns = working(game.state), stopped = working(game.state,true), stops = stopLabel(stopped), first = lead();
    live(body, [report,lost,first.text,towns,stopped,game.state.online,Math.floor(now/60_000)], () => {
      const groups = pools(report?.sources ?? []), m = report?.system, count = towns.reduce((n,[,agents]) => n+agents.length,0);
      const stoppedFirst = stops && game.state.online !== false && !first.sign && !/ at | near /.test(first.text);
      return [h('div',{class:'compute-lead'}, h('h2',null,stoppedFirst ? stops + '.' : first.text),
        stops && !stoppedFirst && note(stops + (game.state.online === false ? ' in the last town reading.' : '.')),
        note((lost ? 'Couldn’t update. ' : '') + ((report?.sources ?? []).map(s => `${s.name}: ${s.failed ? 'unavailable' + (s.at ? ', last checked ' + ago(s.at) : '') : s.at ? 'checked ' + ago(s.at) : 'checking'}`).join(' · ') || 'No usage details yet.'))),
        h('section',null,h('h2',null,'Accounts'),note(groups.length ? 'Dots mark resets in the next 24 hours. Solid lines mark a limit; dashed lines mark a near limit. Available capacity includes reserves.' : report?.sources.every(s => s.at && !s.failed) ? 'No accounts listed.' : 'No account details yet.'),groups.map(g => provider(g,now))),
        h('section',null,h('h2',null,'Active agents'), note(`${plural(count,'active agent')}${game.state.online === false ? ' at last check; Paseo is offline' : ''}. Paseo doesn’t show which account each agent uses.`),
          stops && h('h3',null,stops),stopped.map(([town,agents]) => h('p',null,h('strong',null,town + ': '),agents.map(a => `${a.title} (${a.model})`).join(', '))),
          towns.map(([town,agents]) => more('town/'+town,[h('strong',null,town),h('span',null,[...new Set(agents.map(a => a.model))].map(model => `${agents.filter(a => a.model === model).length} × ${model}`).join(' · '))],agents.map(a => h('p',null,`${a.title} · ${a.model}${a.starting ? ' · starting' : ''}`)))),
          m && note(`Machine load: ${m.load} on ${m.cores} CPUs${m.cpuWait === null ? '' : `. Work waited for CPU time during ${m.cpuWait}% of the last minute`}.`))];
    });
  }
  return { body, update };
}
