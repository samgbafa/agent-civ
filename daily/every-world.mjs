// A world made up in the page's own form, with everything in it that can be selected or opened. For every-panel.test.mjs and cut-off.test.mjs.
import { demoState } from '../public/demo.js';
import { demoAdvisors } from '../public/demo-advisors.js';
import { generate } from '../public/world.js';

const MINUTE = 60_000;
/** What the page knows an answer of the app by, see isOurs in public/copy.js. */
export const OURS = { 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:" };

/** The demo world with a scout that studies nothing, a former governor and reports. busy: everything is in trouble or asks for something. */
export function worldOf(busy) {
  const world = generate(), now = Date.now(), state = { ...demoState(now, world), demo: undefined, land: world.land, advisors: [], hands: [] }, talks = new Map();
  let made = 0;
  const calls = [], papers = demoAdvisors({ s: state, talks, says() {}, fail() {}, call: (it) => calls.push({ at: now, ...it }), calm() {}, id: (kind) => kind + '-' + ++made }, false);
  const { units, towns } = state;
  units.push({ ...units.find((u) => u.id === 'scout-1'), id: 'scout-2', study: undefined, agent: undefined, exploring: false });
  towns[1].formerGovernors = [{ ...towns[1].governor, id: 'gov-1-before', name: 'Ada' }];
  state.chancellor.formerGovernors = [{ ...state.chancellor.governor, id: 'chancellor-before', name: 'Ada' }];
  const report = (n, town, more) => ({ id: 'report-' + n, kind: 'report', state: 'new', news: now - n * MINUTE, agentId: town.governor.id, townId: town.id, unitId: null, from: town.governor.name, former: null, to: { type: 'town', id: town.id },
    title: 'Why the shop was slow, part ' + n, parts: [{ key: 'why', text: 'You asked.' }, { key: 'found', text: 'The disk was full.' }], before: null, source: 'r' + n, at: now - n * MINUTE, changedAt: null, edition: 0, doneAt: null, talk: [], asks: [], pictures: [], ...more });
  state.reports = [report(1, towns[0]), report(2, towns[1], { state: 'done', doneAt: now - MINUTE })];
  const finding = (id, more) => ({ id, kind: 'research', title: 'About ' + id, question: 'What would it take?', area: 'Sign-in', sign: null, state: 'researched', at: now - MINUTE, usedIn: null, usedBy: null, owner: towns[0].id, from: towns[0].name, agentId: towns[0].governor.id, to: towns[0].governor.id, townId: towns[0].id, gist: 'It works.', buildsOn: [], news: now - MINUTE, isNew: true, talk: [], ...more });
  state.research = [finding('passkeys'), finding('recovery', { state: 'used', usedIn: towns[1].name, usedBy: towns[1].id, buildsOn: ['passkeys'], isNew: false }), finding('tv', { state: 'idea', gist: '', news: 0, isNew: false, to: null, buildsOn: ['passkeys', 'recovery'] }),
    finding('find-9', { state: 'researching', status: busy ? 'waiting' : 'working', scout: true, area: 'Asked of scouts', gist: '', news: 0, isNew: false, to: null })];
  if (!busy) {
    state.decisions = state.decisions.filter((d) => d.state !== 'open');
    Object.assign(state, { attention: [], messages: [], approvals: [], feed: undefined });
    for (const { agent } of [...units, ...state.advisors, { agent: state.chancellor.governor }]) if (agent) agent.status = 'idle';
    for (const t of towns) for (const a of [t.governor, ...t.workers]) Object.assign(a, { status: 'idle', permissions: [] });
    return { state, talks, papers };
  }
  // Every agent asks something, stands still for a permission and has a call. Everything without an agent has a call.
  const open = state.decisions.find((d) => d.kind === 'question' && d.state === 'open'), held = state.decisions.find((d) => d.kind === 'permission');
  const agents = [...towns.flatMap((t) => [t.governor, ...t.workers].map((agent) => ({ agent, townId: t.id }))), ...units.filter((u) => u.agent).map((u) => ({ agent: u.agent, unitId: u.id })), ...state.advisors.map((a) => ({ agent: a.agent, advisorId: a.id })), { agent: state.chancellor.governor }];
  for (const { agent, townId = null, unitId = null, advisorId } of agents) {
    const by = { agentId: agent.id, townId, unitId, ...(advisorId && { advisorId }) };
    state.decisions.push({ ...open, ...by, id: 'ask-of-' + agent.id, question: `May ${agent.id} go on?` }, { ...held, ...by, id: 'stop-of-' + agent.id });
    Object.assign(agent, { status: 'waiting', permissions: [{ id: 'p-' + agent.id, tool: 'Bash', description: 'git push' }] });
  }
  towns[2].governor.status = towns[3].governor.status = 'error';
  towns[1].avoided = ['omp/openai-codex/gpt-6.2-sol'];
  towns[1].stoppedBy = { model: 'omp/openai-codex/gpt-6.2-sol', since: now - MINUTE };
  state.attention.push(...calls, { id: 'error:gov-3', type: 'error', townId: towns[3].id, agentId: 'gov-3', title: 'Fernhollow ran into an error', detail: 'The model did not answer', at: now },
    { id: 'error:gov-2:safety:1:both', type: 'error', townId: towns[2].id, agentId: 'gov-2', title: 'The safety checks of 2 models stopped ' + towns[2].governor.name, detail: 'You can choose another one, or go back to before the last message.', at: now, stopped: { name: towns[2].governor.name, models: true, back: true } },
    ...units.map((u) => ({ id: 'unit:' + u.id, type: 'unit', unitId: u.id, title: 'It needs orders', detail: 'Arrived', at: now })));
  return { state, talks, papers };
}

/** What the server says, by the address: (url) => the JSON, or something false for what is left to the real one. */
export function answersOf({ state, talks, papers }) {
  const advisor = state.advisors[0];
  const talk = (id) => talks.get(id) ?? [{ key: id + ':1', at: Date.now() - MINUTE, role: 'user', text: 'Go on.' }, { key: id + ':2', at: Date.now(), role: 'assistant', text: 'Done. All is **well**.' }];
  return (url) => {
    const { pathname, searchParams } = new URL(url), id = searchParams.get('id');
    const answer = { '/api/state': { ...state, now: Date.now() }, '/api/activity': talk(id), '/api/notes': { text: 'It found land.' }, '/api/research': { text: 'It works.[1]\n\n![A drawing](gone.png)\n\n## What we found\n\n' + 'Every browser can do it. '.repeat(120) + '[1]\n\n| Browser | Since when it can do this |\n|---|---|\n| Safari | for years, on every device that people have |\n\n## What we suggest\n\n' + 'Begin now. '.repeat(50) + '\n\n## Sources\n\n1. [The standard](https://example.org/)', pictures: [{ src: 'gone.png', alt: 'A drawing', id: null, why: 'it is not there' }] }, '/api/chancellor': { profile: '---\nname: Merrick\n---\n\n# Who you are\n\nYou are calm.', memories: null }, '/api/directions': [{ n: 1, at: Date.now() - MINUTE, by: 'Merrick', text: 'Hold the **release**. '.repeat(40), to: [{ id: state.towns[0].id, name: 'Ada', town: 'Keystone', state: 'delivered', at: Date.now(), answer: 'Held.', answeredAt: Date.now() }, { id: 'town-gone', name: 'Eno', town: 'Harbor', state: 'refused', why: 'is not in the realm any more' }, { id: advisor.id, name: 'Quill', town: null, state: 'waiting', why: 'stands at a usage limit' }] }], '/api/advisor': state.advisors.some((a) => a.id === id) && papers.records(id) }[pathname];
    return answer;
  };
}
/** Everything that can be selected on the map: a name -> what is selected. */
export function thingsOf(state) {
  const { towns, units, finds } = state, built = towns[0].improvements[0], raised = towns.flatMap((t) => t.improvements).find((i) => i.workerId);
  return {
    ...Object.fromEntries(towns.map((x) => ['the town ' + x.name, { type: 'town', id: x.id }])),
    ...Object.fromEntries(units.map((x) => [x.founding ? 'settlers on their way' : x.id, { type: 'unit', id: x.id }])),
    ...Object.fromEntries(towns.flatMap((x) => x.workers).map((x) => ['the worker ' + x.id, { type: 'agent', id: x.id }])),
    'the agent of the scout': { type: 'agent', id: 'scout-agent-1' },
    'a building': { type: 'tile', q: built.q, r: built.r }, 'a building site': { type: 'tile', q: raised.q, r: raised.r },
    'free land': { type: 'tile', q: units[0].q, r: units[0].r }, 'land in the dark': { type: 'tile', q: 0, r: 0 }, 'a find': { type: 'find', id: finds[0].id },
    'a city state': { type: 'city', id: state.cities[0].id }, 'a trader': { type: 'trader', id: 'trade:town-0:town-1' }, 'all trade': { type: 'trades' }, 'messages': { type: 'messages' }, 'recordings': { type: 'recordings' },
    'the capital': { type: 'town', id: 'chancellor' },
  };
}
/** Every page of the governors, as its address goes on after #governors/. */
export function pagesOf(state) {
  const { towns, units } = state, advisor = state.advisors[0];
  return ['', 'decisions', 'reports', 'history', 'held', 'messages', 'recordings', 'compute', 'research', ...state.research.map((r) => 'research/' + r.id), 'advisors', 'prepared', 'town-1/former/gov-1-before', 'chancellor', 'chancellor/about', 'chancellor/directions', 'chancellor/former/chancellor-before', `${advisor.id}/visit/${advisor.visits[0].id}`,
    ...[...towns, ...units.filter((u) => u.study), ...state.advisors].flatMap(({ id }) => [id, id + '/about']), ...towns.flatMap((x) => x.workers.map((w) => `${x.id}/worker/${w.id}`)),
    ...state.reports.map((r) => 'reports/' + r.id), ...state.decisions.map((d) => (d.state === 'open' ? 'decisions/' : 'history/') + d.id)];
}
