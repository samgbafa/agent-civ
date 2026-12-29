import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createOutbox } from './public/hud/outbox.js';

const HOUR = 3_600_000;
let disk, clock, arrived, late, answer;

/** A browser's storage, shared by its tabs. */
const keep = {
  get: (key) => JSON.parse(disk.get(key) ?? null),
  set: (key, value) => void disk.set(key, JSON.stringify(value)),
  remove: (key) => void disk.delete(key),
  keys: (prefix) => [...disk.keys()].filter((k) => k.startsWith(prefix)),
  safe: () => true,
};
/** A server that recognises repeats, as messages.mjs does. `answer` decides what its replies look like on the way back. */
async function post(path, body) {
  await null;
  return answer(path, body, () => {
    const id = body.messageId ?? body.id;
    if (path === 'message/drop' && !arrived.has(id)) arrived.set(id, null);
    if (path !== 'message/drop' && !arrived.has(id)) arrived.set(id, body);
    return { ok: true, state: arrived.get(id) ? 'delivered' : 'dropped' };
  });
}
const no = (status, message = 'No') => { throw Object.assign(new Error(message), { status }); };
const away = () => { throw new Error('Nobody there'); };
const well = (path, body, act) => act();
let there; // the files the server has
const fill = ({ body, files }) => (files.every((f) => there.has(f)) ? { prompt: [body.prompt, ...files].join(' + ') } : null);
const tab = () => createOutbox({ keep, post, changed() {}, late: (m) => late.push(m.body.prompt), fill, now: () => clock });
const say = (box, prompt, to = 'a', files) => (clock++, box.write('send', { prompt }, { to, name: 'Keystone' }, files));
const texts = () => [...arrived.values()].filter(Boolean).map((b) => b.prompt);
const idle = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  [disk, clock, arrived, late, answer, there] = [new Map(), 1_800_000_000_000, new Map(), [], well, new Set()];
});

test('a grouped answer waits out an older server and leaves once the current server returns', async () => {
  const box = tab(), group = [{ title: 'Which town?', selected: ['Hilltop'], text: '' }, { title: 'When?', selected: [], text: 'Today' }];
  const decisions = [{ id: 'card', kind: 'question', state: 'open', terms: 'shown' }];
  box.meet({ decisions, messages: [], comments: true });
  const reply = box.write('decision/answer', { decisions: [{ id: 'card', shown: 'shown', text: 'Hilltop today', group }] }, { to: 'a', name: 'Keystone' });
  await box.pump();
  assert.equal(arrived.size, 0);
  assert.deepEqual(keep.keys('answer:'), [], 'an older page would try to send a regular answer');
  const reload = tab();
  reload.meet({ decisions, messages: [], comments: true, grouped: true });
  await reload.pump();
  assert.deepEqual(arrived.get(reply.id).decisions[0].group, group);
  assert.equal(arrived.size, 1);
});

test('a message waits for its files, is kept meanwhile, and holds back later ones to the same agent', async () => {
  const box = tab();
  say(box, 'Look', 'a', ['x', 'y']);
  say(box, 'Then this');
  say(box, 'Other', 'b');
  there.add('x');
  box.pump();
  await idle();
  assert.deepEqual([texts(), box.all().map((m) => m.body.prompt)], [['Other'], ['Look', 'Then this']]);
  assert.deepEqual(keep.keys('message:').map((k) => keep.get(k).body.prompt), ['Then this']);

  there.add('y');
  const [left, right] = [tab(), tab()]; // after a reload, in two tabs
  left.pump();
  right.pump();
  await idle();
  assert.deepEqual([texts(), disk.size], [['Other', 'Look + x + y', 'Then this'], 0]);
});

test('the player can send one now that waits behind the files of another', async () => {
  const box = tab();
  const first = say(box, 'Read this', 'a', ['big']), stop = say(box, 'STOP the last order'), other = say(box, 'And then'), elsewhere = say(box, 'Hi', 'b');
  await idle();
  assert.deepEqual(texts(), ['Hi']);
  assert.deepEqual([stop, other].map((m) => box.behind(m).id), [first.id, first.id]);
  assert.deepEqual([box.behind(first), box.behind(elsewhere)], [null, null]);
  box.hurry(stop.id);
  await idle();
  assert.deepEqual([texts(), box.all().map((m) => m.body.prompt)], [['Hi', 'STOP the last order'], ['Read this', 'And then']]);
  there.add('big');
  box.pump();
  await idle();
  assert.deepEqual(texts(), ['Hi', 'STOP the last order', 'Read this + big', 'And then']);
});

test('another file can take the place of one that a message waits for', async () => {
  const box = tab(), file = { id: 'old' };
  box.write('send', { prompt: 'Look' }, { to: 'a', name: 'Keystone' }, [{ id: 'x' }, file]);
  box.swap(file, { id: 'new' });
  assert.deepEqual(box.all()[0].files, [{ id: 'x' }, { id: 'new' }]);
});

test('a message whose files are there is sent as one with a lost reply is: again, and once', async () => {
  answer = (path, body, act) => (act(), away());
  there.add('x');
  const box = tab(), { id } = say(box, '', 'a', ['x']);
  await idle();
  assert.deepEqual(box.all().map((m) => [m.id, m.files, m.body.prompt]), [[id, undefined, ' + x']]);
  answer = well;
  tab().pump();
  await idle();
  assert.deepEqual([[...arrived.keys()], disk.size], [[id], 0]);

  box.drop(say(box, 'Never mind', 'a', ['z']).id);
  assert.equal(disk.size, 0, 'one that waits for files never left, so it is gone at once');
});

test('an answer rests before it leaves, can be taken back for certain, and holds back what is written after it', async () => {
  const box = tab(), to = { to: 'a', name: 'Ada' }, settle = (id) => box.write('decision/answer', { decisions: [{ id, option: '1' }] }, to, [], 6000);
  const slip = settle('d1');
  say(box, 'And another thing');
  await idle();
  assert.deepEqual([...arrived.keys()], [], 'in the order it was written');
  box.drop(slip.id);
  assert.equal(box.all().some((m) => m.id === slip.id), false, 'nobody has to be asked for it back');
  box.pump();
  await idle();
  assert.deepEqual(texts(), ['And another thing']);

  const meant = settle('d1');
  clock += 5999;
  box.pump();
  await idle();
  assert.equal(arrived.has(meant.id), false);
  clock += 1;
  tab().pump(); // the deadline is in the saved answer, not the page's timer
  await idle();
  assert.deepEqual([arrived.has(meant.id), disk.size], [true, 0]);

  const last = settle('d2');
  await box.release(); // leaving the page ends Undo
  await idle();
  assert.equal(arrived.has(last.id), true);
});

test('leaving during Undo tries immediately; reopening on a good line keeps the same ID and option', async () => {
  const box = tab(), tried = [], given = { id: 'd1', option: '2', shown: 'edition' };
  const send = (_path, body, act) => { tried.push(body); return act(); };
  answer = (_path, body) => { tried.push(body); return away(); };
  const { id } = box.write('decision/answer', { decisions: [given] }, { to: 'a' }, [], 6000);
  await box.release();
  await idle();
  assert.deepEqual(tried.map((b) => b.messageId), [id]);
  assert.equal(tab().all()[0].until, 0);
  answer = send;
  await tab().pump();
  assert.deepEqual(tried.map((b) => [b.messageId, b.decisions[0]]), [[id, given], [id, given]]);
  assert.deepEqual([...arrived.keys()], [id]);
});

test('an hour-old answer waits for Send or Not now, never sends changed terms, and keeps its ID', async () => {
  const d = { id: 'd1', terms: 'edition', state: 'open' };
  for (const what of ['Send', 'Not now', 'changed']) {
    const box = tab(), given = { id: d.id, option: '2', shown: d.terms };
    answer = away;
    const { id } = box.write('decision/answer', { decisions: [given] }, { to: 'a', choice: { id: '2', label: 'Only a button' } }, [], 6000);
    await box.release();
    await idle();
    clock += HOUR + 1;
    answer = well;
    const back = tab();
    back.meet({ messages: [], decisions: [what === 'changed' ? { ...d, terms: 'new terms' } : d] });
    await back.pump();
    assert.equal(arrived.has(id), false);
    assert.deepEqual(back.all().map((m) => [m.id, m.state, m.confirm ?? false, m.choice.label]),
      [[id, what === 'changed' ? 'refused' : 'old', what !== 'changed', 'Only a button']]);
    if (what === 'Send') {
      back.again(id);
      await idle();
      assert.deepEqual(arrived.get(id).decisions[0], given);
    } else {
      back.drop(id);
      await idle(); // it was tried once, so only the server can say that nobody has it
      assert.equal(arrived.get(id) ?? null, null);
      assert.deepEqual(back.all(), []);
    }
  }
});

test('a send that succeeded while closing never asks again on reopen just because its reply was lost', async () => {
  const box = tab();
  answer = (_path, _body, act) => { act(); return away(); };
  const { id } = box.write('decision/answer', { decisions: [{ id: 'd1', option: '2' }] }, { to: 'a' }, [], 6000);
  await box.release();
  await idle();
  assert.ok(arrived.has(id));
  clock += HOUR + 1;
  const back = tab();
  back.meet({ messages: [], decisions: [{ id: 'd1', state: 'answered', answer: { messageId: id } }] });
  await back.pump();
  assert.deepEqual(back.all(), []);
});

test('reopening after an hour clears an already applied permission from server state without resending it', async () => {
  const box = tab(), d = { id: 'command', kind: 'permission', state: 'open', terms: 'edition' };
  const given = { id: d.id, option: 'allow', shown: d.terms };
  answer = (_path, _body, act) => { act(); return away(); };
  const { id } = box.write('decision/answer', { decisions: [given] }, { to: 'a' }, [], 6000);
  await box.release();
  await idle();
  assert.ok(arrived.has(id));
  clock += HOUR + 1;
  let retried = false;
  answer = () => { retried = true; return away(); };
  const back = tab();
  back.meet({ messages: [], decisions: [{ ...d, state: 'answered', answer: { option: 'allow', messageId: null } }] });
  await back.pump();
  assert.deepEqual(back.all(), []);
  assert.equal(retried, false);
});

test('a saved confirmation from the prior build is rewritten in a form the rollback understands', async () => {
  const box = tab(), d = { id: 'd1', state: 'open', terms: 'edition' };
  const m = box.write('decision/answer', { decisions: [{ id: d.id, option: '2', shown: d.terms }] }, { to: 'a' }, [], 6000);
  const key = 'answer:' + m.id;
  keep.set(key, { ...m, state: 'confirm' });
  box.meet({ messages: [], decisions: [d] });
  assert.equal(keep.get(key).state, 'old');
  assert.match(keep.get(key).reason, /more than an hour/);
  assert.equal(keep.get(key).confirm, true);
});

test('pages from before decisions never see an answer', async () => {
  const box = tab();
  const { id } = box.write('decision/answer', { decisions: [{ id: 'd1', option: '1' }] }, { to: 'a', name: 'Ada' }), other = say(box, 'Hello', 'b');
  await idle();
  assert.deepEqual([arrived.has(id), arrived.has(other.id)], [true, true]);
  assert.deepEqual([...keep.keys('message:'), ...keep.keys('message-with-files:')], []);
});

test('an unattended answer wakes at its retained Undo deadline without a poll or page event', async () => {
  let sent;
  const arrived = new Promise((resolve) => { sent = resolve; });
  const box = createOutbox({ keep, post: async (_path, body) => (sent(body), { ok: true }), changed() {}, late() {} });
  const { id } = box.write('decision/answer', { decisions: [{ id: 'd1', option: '2' }] }, { to: 'a' }, [], 25);
  const timeout = setTimeout(() => sent(null), 300);
  try {
    assert.equal((await arrived)?.messageId, id);
  } finally { clearTimeout(timeout); }
});

test('a decision POST receipt holds the answer when the state reply is lost, without sending it twice', async () => {
  const box = tab(), d = { id: 'd1', state: 'open' };
  const state = (decisions) => ({ messages: [], decisions });
  box.meet(state([d]));
  const sent = [];
  answer = (_path, body, act) => {
    sent.push(body.messageId);
    act();
    return { ok: true, decisions: [{ id: d.id, state: 'answered', messageId: body.messageId }] };
  };
  const { id } = box.write('decision/answer', { decisions: [{ id: d.id, option: '2', shown: 'edition' }] }, { to: 'a', choice: { id: '2', label: 'Only a button' } });
  await idle();
  const back = tab();
  back.meet(state([d]));
  back.pump();
  await idle();
  assert.deepEqual(sent, [id]);
  assert.equal(back.all()[0].choice.label, 'Only a button');
  back.meet(state([{ ...d, state: 'answered', answer: { messageId: id } }]));
  assert.deepEqual(back.all(), []);
});

test('closing the page ends comment Undo but keeps its ID and text until the server confirms it', async () => {
  const box = tab(), d = { id: 'd1', state: 'open' }, rest = 6000;
  const state = (decisions = [d], comments = true) => ({ messages: [], decisions, comments });
  box.meet(state());
  const sent = [];
  answer = (path, body, act) => { sent.push([path, body.messageId]); return act(); };
  const draft = { id: d.id, text: 'Can we see the before picture?', voices: ['take-1'] };
  const { id, until } = box.write('decision/comment', draft, { to:'a' }, [], rest);
  clock += rest - 1;
  await box.pump();
  assert.deepEqual([sent, box.all()[0].body, box.all()[0].until], [[], draft, until]);
  answer = (path, body) => { sent.push([path, body.messageId]); return away(); };
  await box.release();
  await idle();
  const back = tab();
  assert.deepEqual([sent, back.all()[0].body, back.all()[0].until], [[['decision/comment', id]], draft, 0]);
  back.meet(state([d], false));
  await back.pump();
  assert.equal(sent.length, 1, 'a server that only knows answers must not receive the comment');
  answer = (path, body, act) => { sent.push([path, body.messageId]); return act(); };
  back.meet(state());
  await back.pump();
  assert.equal(back.all()[0].receipt.messageId, id);
  await tab().pump();
  assert.deepEqual(sent, [['decision/comment', id], ['decision/comment', id]]);
  back.meet(state([{ ...d, talk: [{ id, mine: true, text: draft.text }] }]));
  assert.deepEqual(back.all(), []);
  assert.equal(arrived.get(id).decisions, undefined);
});

test('a successful answer receipt is retired if a picture revision returns it before the state arrives', async () => {
  const box = tab(), d = { id: 'd1', state: 'open' };
  const state = (decision) => ({ messages: [], decisions: [decision] });
  box.meet(state(d));
  answer = (_path, body, act) => {
    act();
    return { ok: true, decisions: [{ id: d.id, state: 'answered', messageId: body.messageId }] };
  };
  const { id } = box.write('decision/answer', { decisions: [{ id: d.id, option: '2', shown: 'old picture' }] }, { to: 'a' });
  await idle();
  assert.equal(box.all()[0].receipt.messageId, id);
  box.meet(state({ ...d, terms: 'new picture', earlier: { messageId: id, option: 'Yes' } }));
  assert.deepEqual(box.all(), [], 'the open revised card is no longer hidden by an earlier accepted answer');
});

test('a receipt clears when the card is answered otherwise, withdrawn or replaced before reopen', async () => {
  const open = { id: 'd1', state: 'open' };
  for (const now of [{ ...open, state: 'answered', answer: { messageId: 'other' } }, { ...open, state: 'withdrawn' },
    { ...open, state: 'outdated', replacedBy: 'new' }, { ...open, id: 'new' }]) {
    const box = tab();
    box.meet({ messages: [], decisions: [open] });
    answer = (_path, body) => ({ ok: true, decisions: [{ id: 'd1', state: 'answered', messageId: body.messageId }] });
    box.write('decision/answer', { decisions: [{ id: 'd1', option: '2' }] }, { to: 'a' });
    await idle();
    assert.ok(box.all()[0].receipt);
    const back = tab();
    back.meet({ messages: [], decisions: [now] });
    assert.deepEqual(back.all(), []);
  }
});

test('a lost reply keeps the exact option, terms and ID for a retry, with a reason visible to the player', async () => {
  const box = tab(), tried = [], given = { id: 'decision', option: '2', shown: 'what was shown' };
  answer = (_path, body, act) => { tried.push(body); act(); return away(); };
  const { id } = box.write('decision/answer', { decisions: [given] }, { to: 'a', choice: { id: '2', label: 'Only a button' } });
  await idle();
  assert.match(tab().all()[0].trouble, /No reply/);
  answer = (_path, body, act) => { tried.push(body); return act(); };
  tab().pump();
  await idle();
  assert.deepEqual(tried.map((body) => [body.messageId, body.decisions[0]]), [[id, given], [id, given]]);
  assert.equal(arrived.size, 1);
});

test('a message is on disk before it leaves, and gone from there once the server has it', async () => {
  const box = tab();
  const { id } = say(box, 'Hello');
  assert.equal(keep.get('message:' + id).body.prompt, 'Hello');
  assert.match(id, /^[a-f\d]{20}$/);
  await idle();
  assert.deepEqual([texts(), disk.size], [['Hello'], 0]);
});

test('messages survive a reload and go out once, in the order written, whoever sends them', async () => {
  answer = away;
  const first = tab();
  for (const prompt of ['One', 'Two', 'Three']) say(first, prompt);
  await idle();
  answer = well;
  const [left, right] = [tab(), tab()];
  left.pump();
  right.pump();
  await idle();
  assert.deepEqual([texts(), disk.size], [['One', 'Two', 'Three'], 0]);
});

test('a lost reply is asked for again with the same ID', async () => {
  answer = (path, body, act) => (act(), away());
  const box = tab();
  const { id } = say(box, 'Hello');
  await idle();
  assert.equal(box.all().length, 1);
  answer = well;
  box.pump();
  await idle();
  assert.deepEqual([[...arrived.keys()], disk.size], [[id], 0]);
});

test('only a server that has read a message can refuse it', async () => {
  const box = tab();
  for (const reply of [() => no(502), () => no(403), () => null, away]) {
    answer = reply;
    if (!box.waiting()) say(box, 'Hello');
    box.pump();
    await idle();
    assert.deepEqual(box.all().map((m) => m.state), ['waiting']);
  }
  answer = () => no(404, 'That town no longer exists.');
  box.pump();
  await idle();
  assert.deepEqual(box.all().map((m) => [m.state, m.reason, m.body.prompt]), [['refused', 'That town no longer exists', 'Hello']]);
  answer = well;
  box.pump();
  await idle();
  assert.deepEqual(texts(), [], 'nobody sends it again');
  box.drop(box.all()[0].id);
  assert.equal(disk.size, 0);
});

test('one that waits holds back later ones to the same agent, and nobody else', async () => {
  answer = (path, body, act) => body.prompt === 'One' ? no(502) : act();
  const box = tab();
  say(box, 'One');
  say(box, 'Two');
  say(box, 'Other', 'b');
  await idle();
  assert.deepEqual(texts(), ['Other']);
  answer = (path, body, act) => body.prompt === 'One' ? no(400) : act();
  box.pump();
  await idle();
  assert.deepEqual(texts(), ['Other', 'Two'], 'a refused one is out of the way');
});

test('taking back: certain before it left, asked for after', async () => {
  answer = away;
  const box = tab();
  const one = say(box, 'One'), two = say(box, 'Two');
  await idle();
  box.drop(two.id); // still behind the first, so it never left
  assert.deepEqual(box.all().map((m) => m.body.prompt), ['One']);
  box.drop(one.id);
  await idle();
  assert.equal(box.all()[0].dropping, true);
  answer = well;
  box.pump();
  await idle();
  assert.deepEqual([texts(), disk.size, late], [[], 0, []]);

  answer = (path, body, act) => (act(), away());
  const three = say(box, 'Three');
  await idle();
  box.drop(three.id);
  answer = well;
  await idle();
  box.pump();
  await idle();
  assert.deepEqual([disk.size, late], [0, ['Three']], 'the player hears that it was too late');
});

test('an old message says its age, and waits for the player when the server thinks it too old', async () => {
  answer = away;
  const box = tab();
  const { id } = say(box, 'Hello');
  await idle();
  clock += 30 * HOUR;
  answer = (path, body, act) => body.age > 24 * HOUR ? no(410) : act();
  box.pump();
  await idle();
  assert.deepEqual(box.all().map((m) => m.state), ['old']);
  box.again(id);
  await idle();
  assert.deepEqual([texts(), disk.size], [['Hello'], 0]);
});

test('nothing goes out until the server has shown its map, and then all of it in order', async () => {
  const box = tab(), { id } = say(box, 'One');
  await idle();
  answer = away;
  say(box, 'Two');
  await idle();
  answer = well;
  box.hold();
  box.pump();
  say(box, 'Three');
  await idle();
  assert.deepEqual([texts(), box.all().length, arrived.has(id)], [['One'], 2, true]);
  box.meet({ towns: [], messages: [], decisions: [] });
  box.pump();
  await idle();
  assert.deepEqual(texts(), ['One', 'Two', 'Three']);
});

test('a message says which report the player had read, and why it has to wait', async () => {
  let posted;
  answer = (path, body, act) => (posted = body, no(507, 'The app cannot write to its disk.'));
  const box = tab();
  box.write('send', { prompt: 'Hi' }, { to: 'a', name: 'Keystone', answers: 'r1' });
  await idle();
  assert.equal(posted.answers, 'r1');
  assert.deepEqual(box.all().map((m) => [m.state, m.trouble]), [['waiting', 'The app cannot write to its disk']]);
  answer = () => no(410, 'It waited for more than a day.');
  box.pump();
  await idle();
  assert.deepEqual(box.all().map((m) => [m.state, m.reason]), [['old', 'It waited for more than a day']]);
});

test('a comment waits for support and stays separate from a decision answer', async () => {
  const box = tab();
  box.meet({ messages: [], decisions: [] });
  const { id } = box.write('decision/comment', { id: 'd1', text: 'Why?' }, { to: 'a', name: 'Ada' });
  box.pump();
  await idle();
  assert.deepEqual([...disk.keys()], ['comment:' + id]);
  assert.equal(arrived.size, 0);
  box.meet({ messages: [], decisions: [], comments: true });
  box.pump();
  await idle();
  assert.deepEqual([arrived.get(id)?.text, disk.size], ['Why?', 1], 'keep the receipt until state knows the comment');
  box.meet({ messages: [], decisions: [{ id: 'd1', state: 'open', talk: [{ id }] }], comments: true });
  assert.equal(disk.size, 0);
});

test('a request comment waits through a downgrade and is cleared only once its request shows it', async () => {
  const box = tab(), older = { messages: [], decisions: [], approvals: [{ id: 'r1', state: 'waiting' }], comments: true };
  box.meet(older);
  const { id } = box.write('decision/comment', { id: 'r1', text: 'Why?', request: true }, { to: 'a', name: 'Ada' });
  await box.pump();
  assert.deepEqual([...disk.keys()], ['request-comment:' + id]);
  assert.equal(arrived.size, 0);
  const next = tab(); // a reload while the old server runs
  await next.trust(older);
  assert.equal(arrived.size, 0);
  await next.trust({ ...older, requestComments: true });
  assert.equal(arrived.get(id).text, 'Why?');
  next.meet(older); // downgrade after POST but before the matching state is shown
  assert.ok(disk.size);
  next.meet({ ...older, requestComments: true, approvals: [{ id: 'r1', state: 'declined', talk: [{ id }] }] });
  assert.equal(disk.size, 0);
});

test('a page from before the note knows by the last word of the server which answers were given without a connection', async () => {
  const box = tab(), given = (id) => ({ decisions: [{ id, option: '2', shown: 'edition' }] });
  answer = away;
  const heard = clock, stale = box.write('decision/answer', given('tapped'), { to: 'a' }); // the line broke with the tap
  await idle();
  clock += 5 * 60_000;
  const flown = box.write('decision/answer', given('flown'), { to: 'b' }); // the page had said that there is no connection
  await idle();
  clock += 10 * HOUR;
  const next = tab(), sent = [];
  answer = (path, body, act) => { sent.push(body); return act(); };
  next.hold();
  next.adopt(heard);
  next.meet({ messages: [], decisions: ['tapped', 'flown'].map((id) => ({ id, terms: 'edition', state: 'open' })) });
  await next.pump();
  assert.deepEqual(sent.map((b) => [b.messageId, b.away, b.age]), [[flown.id, true, 10 * HOUR]]);
  assert.deepEqual(next.all().find((m) => m.id === stale.id).confirm, true);
});

test('on a thin line what was written goes out before the cards have come, and only an old tap waits for them', async () => {
  const sent = [];
  answer = away;
  const box = tab();
  box.write('decision/answer', { decisions: [{ id: 'old', option: '2', shown: 'x' }] }, { to: 'a' });
  await idle();
  clock += 2 * HOUR;
  const next = tab();
  answer = (path, body, act) => { sent.push(body.prompt ?? body.decisions[0].id); return act(); };
  next.hold();
  next.write('send', { prompt: 'Words' }, { to: 'b' });
  next.write('decision/answer', { decisions: [{ id: 'new', option: '1', shown: 'x' }] }, { to: 'c' });
  await next.trust({ comments: true, grouped: true, held: true });
  assert.deepEqual(sent, ['Words', 'new']);
  next.meet({ messages: [], comments: true, grouped: true, decisions: ['old', 'new'].map((id) => ({ id, terms: 'x', state: 'open' })) });
  await next.pump();
  assert.deepEqual([sent, next.all().find((m) => m.body.decisions?.[0].id === 'old').confirm], [['Words', 'new'], true]);
});

test('without a connection nothing is tried, so everything can be taken back for certain', async () => {
  let line = false, tried = 0;
  answer = () => { tried++; return away(); };
  const box = createOutbox({ keep, post, changed() {}, late() {}, fill, isAway: () => line, now: () => clock });
  box.write('send', { prompt: 'Just before' }, { to: 'a' });
  await idle();
  assert.equal(tried, 1);
  line = true;
  box.strand();
  const { id } = box.write('send', { prompt: 'In the air' }, { to: 'b' });
  await box.release();
  assert.equal(tried, 1);
  assert.equal(await box.drop(id, 'say:b'), true);
  assert.deepEqual(box.all().map((m) => [m.body.prompt, m.away]), [['Just before', true]]);
});
