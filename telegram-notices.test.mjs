// reads: public/
// What Telegram says first: that a card waits, and what the chancellor calls urgent. telegram.test.mjs has the line itself.
import assert from 'node:assert/strict';
import { chmod, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { signed, wordsIn } from './bridge.mjs';
import { isMapOnly } from './mirror.mjs';
import { cardWords, noticeText } from './telegram-notices.mjs';
import { telegramWire } from './telegram-wire.mjs';
import { inspect, openLine, OWNER_TAP, pair, put, T, wait, WEB } from './testing-telegram.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, LIST = WEB + '/#governors/decisions';
const at = (time) => Date.parse(`2026-12-${time}:00Z`);
const item = (id, more = {}) => ({ id, known: false, deadline: null, before: () => [], words: () => ({ place: 'Harbor', title: `Ship ${id}?`, why: null, until: null }), ...more });
const text = (id) => `Harbor has a card for you: “Ship ${id}?”\n${LIST}/${id}`;
/** A paired line that has begun with what was open. Its confirmation is sent[0]. */
async function line(t, items = []) {
  const s = await openLine(t);
  s.items = items;
  await inspect(s);
  await pair(s);
  s.saved = async () => JSON.parse(await readFile(s.home + '.telegram/line.json', 'utf8'));
  await wait(async () => (await s.saved()).notices?.said, 'it has begun');
  /** Time goes by, and the line has looked several times since. */
  s.later = async (ms) => {
    s.at += ms;
    const before = s.looks;
    await sleep(70);
    for (let n = 0; n < 40 && s.looks < before + 12; n++) await sleep(10); // one that has ended does not look any more
  };
  s.told = () => s.fake.sent.slice(1).map((m) => m.text);
  return s;
}

test('cards that come together are one message, and each is told once, also after a restart', async (t) => {
  const s = await line(t);
  s.items = [item('a')];
  await s.later(5000);
  s.items.push(item('b'), item('c'));
  await s.later(5000);
  s.items = s.items.filter((it) => it.id !== 'c'); // gone at once
  await s.later(5000);
  assert.deepEqual(s.told(), []);
  await s.later(20_000);
  assert.deepEqual(s.told(), [`${text('a')}\n\n${text('b')}`]);
  assert.deepEqual(s.fake.sent.map((m) => [m.chat_id, m.parse_mode, m.link_preview_options]), Array(2).fill([111, undefined, { is_disabled: true }]));
  s.open();
  await s.later(HOUR);
  s.items = [...'abcdefgh'].map((id) => item(id)); // eight, of which two were told
  s.items[7].before = () => ['b']; // and one that stands for another
  await s.later(1000);
  await s.later(30_000);
  assert.deepEqual(s.told().slice(1), [[...'cdefg'].map(text).join('\n\n')]);
  s.items = [...'klmnopqr'].map((id) => item(id));
  await s.later(1000);
  await s.later(30_000);
  assert.deepEqual(s.told().slice(2), [[...'klmno'].map(text).join('\n\n') + `\n\nand 3 more\n${LIST}`]);
  assert.deepEqual(s.logged, []);
});

test('when it begins, what is open already is one line with the number', async (t) => {
  const s = await line(t, [item('a'), item('b'), item('c')]);
  s.items.shift(); // answered meanwhile
  await s.later(30_000);
  assert.deepEqual(s.told(), [`2 cards wait for you on the map.\n${LIST}`]);
  s.open();
  await s.later(HOUR);
  assert.equal(s.told().length, 1);
  // Whoever switches it on again sees the cards that are open then.
  assert.equal((await s.relay.configure('notices', { ...OWNER_TAP, on: false })).notices, false);
  s.items.push(item('d'));
  await s.later(HOUR);
  assert.equal((await s.relay.configure('notices', { ...OWNER_TAP, on: true })).notices, true);
  await s.later(HOUR);
  assert.equal(s.told().length, 1);
  s.items.push(item('e'));
  await s.later(0);
  await s.later(MINUTE);
  assert.deepEqual(s.told().slice(1), [text('e')]);
  assert.deepEqual(s.logged, []);
});

test('switched off, what waits for Telegram is gone from the outbox at once, and what is on its way comes once', async (t) => {
  const s = await line(t);
  s.fake.offline = true;
  s.items = [item('a')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(async () => (await s.saved()).out.length === 1, 'waits');
  await s.relay.configure('notices', { ...OWNER_TAP, on: false });
  assert.deepEqual((await s.saved()).out, [], 'so a version that knows no switch does not send it either');
  s.fake.offline = false;
  await s.later(HOUR);
  assert.deepEqual(s.told(), []);
  // Off while Telegram has it, with an answer behind it that must stay.
  await s.relay.configure('notices', { ...OWNER_TAP, on: true });
  const { fetch } = s.fake, held = Promise.withResolvers();
  s.fake.fetch = async (url, init) => { const answer = await fetch(url, init); if (/sendMessage$/.test(url)) await held.promise; return answer; };
  s.open();
  s.items = [item('b')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(() => s.told().length === 1, 'Telegram has it');
  const said = s.relay.urgent({ agent: 'merrick', call: 'call-1', text: 'Harbor is down.' });
  await s.relay.configure('notices', { ...OWNER_TAP, on: false });
  held.resolve();
  await said;
  assert.deepEqual([s.told(), (await s.saved()).out], [[text('b'), 'Harbor is down.'], []]);
});

test('an open page puts a card off for ten minutes and never swallows it', async (t) => {
  const s = await line(t), has = (...ids) => { s.here = { ...s.here, open: true, shown: (id) => ids.includes(id) }; };
  // The page asked last three seconds before the card came, and then the phone slept with its line open.
  has();
  s.items = [item('a')];
  await s.later(3000);
  await s.later(MINUTE);
  assert.deepEqual(s.told(), []);
  await s.later(MINUTE);
  assert.deepEqual(s.told(), [text('a')]);
  // A page has them, on a laptop where nobody sits. b is put off meanwhile.
  has('b', 'c', 'd');
  s.items = [item('b'), item('c'), item('d')];
  await s.later(0);
  await s.later(9 * MINUTE);
  assert.equal(s.told().length, 1);
  s.items[0].known = true;
  s.here = { ...s.here, open: false }; // closed, but the card was there
  await s.later(30_000);
  assert.equal(s.told().length, 1);
  await s.later(MINUTE);
  assert.deepEqual(s.told().slice(1), [`${text('c')}\n\n${text('d')}`]);
  // Due in less than ten minutes, in the night: at once, though it is on that page and has only just come.
  s.at = at('28T00:10');
  has('n', 'm');
  s.items = [item('n', { deadline: s.at + 9 * MINUTE }), item('m', { deadline: s.at + 30 * MINUTE })];
  await s.later(0);
  assert.deepEqual(s.told().slice(2), [text('n')]);
  await s.later(10 * MINUTE);
  assert.deepEqual(s.told().slice(3), [text('m')]);
  // At night the ten minutes do not matter.
  s.at = at('28T01:00');
  has('e');
  s.items = [item('e')];
  await s.later(0);
  await s.later(HOUR);
  assert.equal(s.told().length, 4);
  s.at = at('28T06:01');
  await s.later(MINUTE);
  assert.deepEqual(s.told().slice(4), [text('e')]);
});

test('what Telegram has taken is not sent again when the disk is full, and the line slows down', async (t) => {
  const s = await line(t), dir = s.home + '.telegram', { fetch } = s.fake, frees = () => { full = false; return chmod(dir, 0o700); };
  let full = true;
  s.fake.fetch = async (url, init) => { const answer = await fetch(url, init); if (full && /sendMessage$/.test(url)) await chmod(dir, 0o500); return answer; };
  s.open();
  s.items = [item('a')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(() => s.told().length === 1, 'sent');
  s.items.push(item('b'));
  await sleep(150); // the line looks every 8 ms
  const { length } = s.fake.calls;
  await sleep(100);
  assert.equal(s.fake.calls.length, length, 'it asks for nothing until it may try the disk again');
  for (let n = 0; n < 6; n++) await s.later(5 * MINUTE);
  assert.deepEqual(s.told(), [text('a')], 'and sends nothing that it could not write down');
  assert.match(s.relay.view().problem, /could not save/);
  await frees();
  await s.later(5 * MINUTE);
  await wait(async () => (await s.saved()).notices.said.a && !(await s.saved()).out.some((it) => it.cards.includes('a')), 'on disk');
  await s.later(MINUTE);
  await s.later(MINUTE);
  s.open();
  await s.later(HOUR);
  assert.deepEqual(s.told(), [text('a'), text('b')]);
  assert.equal(s.relay.view().problem, undefined);
});

test('the first write that succeeds ends the trouble with the disk, whichever it is', async (t) => {
  const s = await line(t), dir = s.home + '.telegram';
  await chmod(dir, 0o500);
  s.items = [item('a')];
  await s.later(0);
  for (let n = 0; n < 6; n++) await s.later(5 * MINUTE); // slower and slower by now
  assert.match(s.relay.view().problem, /could not save/);
  await chmod(dir, 0o700);
  await s.relay.configure('notices', { ...OWNER_TAP, on: false }); // long before the line would try again
  assert.equal(s.relay.view().problem, undefined);
  const { last, sending, reading } = await s.saved();
  assert.deepEqual([last, sending, reading], [null, null, null]);
  s.fake.offline = true;
  const said = s.relay.urgent({ agent: 'merrick', call: 'call-1', text: 'Harbor is down.' });
  await wait(async () => (await s.saved()).sending, 'it has tried');
  assert.deepEqual((await s.saved()).sending, { tries: 1, at: s.at + 2000 });
  s.fake.offline = false;
  s.at += 2000;
  assert.match(await said, /has it/);
});

test('at night it is quiet until morning, except for what is due before that', async (t) => {
  const s = await line(t);
  s.at = at('27T23:10');
  s.items = [item('a'), item('b', { deadline: at('28T07:00') })];
  await s.later(0);
  await s.later(HOUR);
  assert.deepEqual(s.told(), []);
  s.items.push(item('c', { deadline: at('28T04:00') }), item('d', { deadline: at('28T00:05') })); // d: that was over before
  await s.later(0);
  await s.later(MINUTE);
  assert.deepEqual(s.told(), [text('c')]);
  s.open();
  s.at = at('28T05:59');
  await s.later(0);
  assert.equal(s.told().length, 1);
  await s.later(2 * MINUTE);
  assert.deepEqual(s.told().slice(1), [['a', 'b', 'd'].map(text).join('\n\n')]);
  // Whoever opens the map at night is awake.
  s.at = at('28T23:00');
  s.items = [item('e')];
  await s.later(0);
  s.here = { ...s.here, opened: s.at + 1000 };
  await s.later(MINUTE);
  assert.deepEqual(s.told().slice(2), [text('e')]);
});

test('without Telegram nothing is lost, told twice or in the way of an answer, and what is settled meanwhile is not told', async (t) => {
  const s = await line(t);
  s.fake.offline = true;
  s.items = [item('a'), item('b')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(async () => (await s.saved()).out.length === 1, 'it is on disk');
  const [entry] = (await s.saved()).out;
  assert.deepEqual([entry.parts, entry.at], [[`${text('a')}\n\n${text('b')}`], 0], 'an older version sends this like an answer');
  s.items = [item('b')];
  s.open();
  s.fake.offline = false;
  await s.later(10 * MINUTE);
  await wait(() => s.told().length === 1, 'sent');
  assert.deepEqual(s.told(), [text('b')]);
  // Night falls while Telegram is away.
  s.at = at('27T21:55');
  s.fake.offline = true;
  s.items = [item('c')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(async () => (await s.saved()).out.length === 1, 'waits');
  s.at = at('27T22:30');
  s.fake.offline = false;
  await s.later(0);
  assert.equal(s.told().length, 1);
  s.at = at('28T06:00');
  await s.later(MINUTE);
  await s.later(MINUTE);
  assert.deepEqual(s.told().slice(1), [text('c')]);
  // Telegram refuses one. It is not tried for ever, and Merrick's answer goes out behind it.
  s.fake.refuse = true;
  s.items = [item('d')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(async () => { const { out, notices } = await s.saved(); return !out.length && notices.said.d; }, 'given up');
  s.fake.refuse = false;
  put(s, 40, 'How is it?');
  await wait(() => s.taken.size === 1, 'asked');
  const [{ mark }] = s.taken.values();
  s.relay.hear('merrick', wordsIn([{ type: 'user_message', text: signed(telegramWire('How is it?'), mark) }, { type: 'assistant_message', text: 'All is well.' }]).messages, true);
  await s.later(10 * MINUTE);
  assert.deepEqual(s.told().slice(2), ['All is well.']);
});

test('a mistake about the cards stops nothing else', async (t) => {
  const s = await line(t);
  s.items = [item('a', { words() { throw Error('odd card'); } })];
  await s.later(0);
  await s.later(MINUTE);
  assert.deepEqual(s.logged, ['telegram odd card']);
  assert.match(await s.relay.urgent({ agent: 'merrick', call: 'call-1', text: 'Still here.' }), /has it/);
  assert.deepEqual(s.told(), ['Still here.']);
});

test('more than ten messages in an hour are held back and come together', async (t) => {
  const s = await line(t);
  for (let n = 0; n < 14; n++) {
    s.items = [...s.items, item('n' + n)];
    await s.later(0);
    await s.later(MINUTE);
  }
  assert.equal(s.told().length, 10);
  await s.later(50 * MINUTE);
  assert.deepEqual(s.told().slice(10), [['n10', 'n11', 'n12', 'n13'].map(text).join('\n\n')]);
});

for (const why of ['owner', 'chancellor', 'no owner', 'off', 'blocked']) test(`nothing goes out and nothing waits for somebody else: ${why}`, async (t) => {
  const s = await line(t);
  s.fake.offline = true;
  s.items = [item('a')];
  await s.later(0);
  await s.later(MINUTE);
  await wait(async () => (await s.saved()).out.length === 1, 'on its way');
  if (why === 'owner') s.owner = '0x0000000000' + '000000000000000000000000000002';
  if (why === 'no owner') s.owner = null;
  if (why === 'chancellor') s.office = { id: 'successor' };
  if (why === 'off') await s.relay.configure('off', OWNER_TAP);
  if (why === 'blocked') s.fake.otherReader = true;
  s.fake.offline = false;
  if (why === 'blocked') s.fake.refuse = true;
  await s.later(10 * MINUTE);
  await wait(() => s.relay.view().state === (why === 'blocked' ? 'blocked' : 'off'), 'it has ended');
  assert.deepEqual(s.told(), []);
  await assert.rejects(s.relay.urgent({ agent: s.office.id, call: 'call-1', text: 'Harbor is down.' }), /nothing was sent/);
  if (why === 'blocked') return;
  s.office = { id: 'successor' };
  s.owner ??= '0x0000000000' + '000000000000000000000000000002';
  s.items = [];
  await inspect(s);
  await pair(s, 60);
  await s.later(HOUR);
  assert.deepEqual(s.fake.sent.map((m) => m.text), Array(2).fill('Telegram is connected. You can write to your chancellor here.'));
});

test('something urgent goes out at night too, three in an hour, once, and he hears what did not', async (t) => {
  const s = await line(t);
  s.at = at('28T02:00');
  const urgent = (call, text, agent = 'merrick') => s.relay.urgent({ agent, call, text }), down = 'Harbor is down. See [the log](https://example.org/log).';
  assert.match(await urgent('call-1', down), /has it on Telegram/);
  assert.equal(s.relay.isSpent('call-1'), true);
  assert.match(await urgent('call-1', down), /has it/);
  assert.match(await urgent('call-2', down), /not sent twice/);
  await assert.rejects(urgent('call-3', 'Down.', 'somebody'), /nothing was sent/);
  for (const text of ['The password: violet-river27', 'Private: a gap is open.', 'Approve at https://openkey.so/delegate?x=1', '**Your decisions**\n- **Ship it?** It is ready.\n  - Yes (suggested)\n  - No'])
    await assert.rejects(urgent('call-4', text), /The filter keeps that on the map/, text);
  await urgent('call-5', 'Second.');
  s.open();
  await urgent('call-6', 'Third.');
  await assert.rejects(urgent('call-7', 'Fourth.'), /You have sent 3 urgent messages within an hour/);
  s.at += HOUR;
  s.fake.refuse = true;
  await assert.rejects(urgent('call-8', 'Fifth.'), /Telegram refused it/);
  s.fake.refuse = false;
  s.at += 10 * MINUTE;
  s.fake.offline = true;
  const late = urgent('call-9', 'Sixth.');
  await wait(() => s.relay.calls().at(-1).text === 'Sixth.' && /could not be reached/.test(s.relay.view().problem), 'tried');
  s.at += HOUR;
  s.fake.offline = false;
  await assert.rejects(late, /could not be reached for an hour/);
  assert.deepEqual(s.told(), ['Harbor is down. See the log: https://example.org/log.', 'Second.', 'Third.']);
  assert.deepEqual(s.relay.calls().map((c) => c.state), ['sent', 'sent', 'sent', 'refused', 'late']);
});

test('what has the shape of a code keeps the title on the map, and ordinary titles keep their words', () => {
  const say = (question, context = '', options = []) => {
    const d = { id: 'x', kind: 'question', question, context, options: options.map((label, n) => ({ id: String(n + 1), label })), after: null };
    return noticeText([{ id: 'x', words: () => cardWords(d, 'Harbor', isMapOnly(d, () => false)) }], 0, WEB, T);
  };
  const neutral = `A card from Harbor waits for you.\n${LIST}/x`;
  for (const [title, ...rest] of [
    ['Confirm WDJB-MJHT?', 'It is ready.\n\n**Details**\nenter the verification code shown above'], ['Approve 482-917?', '', ['Enter this 2FA code', 'Wait']], ['Confirm WDJB-MJHT?', 'Go to openkey.so and enter the code above'],
    ['Confirm wolf-lamp?', 'It is ready.\n\n**Details**\nThen enter the code.'], ['Confirm Wolf-Lamp?', '', ['Enter the code', 'Wait']],
    ...['Approve 482 917?', 'Approve 482–917?', 'Approve 482.917?', 'Approve 482,917?', 'Approve 4 8 2 9 1 7?', 'Approve ４８２９１７?', 'Approve WDJB\u200b-MJHT?', 'Approve WDJB MJHT?', 'Approve 7XT-7HH?', 'Approve ABC-123?', 'Approve WDJBMJHT?',
      'Approve 4829?', 'Approve 1200?', 'Approve 4829173051?', 'Approve 482917 now?', 'Approve 2031-917?', 'Approve 917 2031?', 'Approve J8KD2M?', 'Approve h6x2wdg9?', 'Approve h6x2-wdg9?', 'Approve wolf-482?', 'Approve A4821?'].map((it) => [it]),
    ['Ship it?', 'It is 482917.'], ['Ship it?', 'WDJB-MJHT is on the screen.'],
  ]) assert.equal(say(title, ...rest), neutral, title);
  for (const [title, context] of [
    ['Publish the photos from 2027?'], ['Delete 1,200 photos?'], ['Delete 1200 photos?', 'We keep 300 of them.'], ['Close DOC-42?'], ['Update to 1.29.9?', 'The one before, v1.28.4, stops in 2028.'], ['Merge PR 42?'],
    ['Switch to a 24-hour clock?'], ['Meet at 17:30 on 1 March 2027?'], ['Send the follow-up letter?', 'It has 2 pages.'], ['Which code editor do we use?', 'All three are free.'], ['Move the backup to 2027-03-01?'], ['Ship the front-end of Harbor?', 'It costs 12.50 euros a month.'],
  ]) assert.equal(say(title, context), `Harbor has a card for you: “${title}”${context ? '\n' + context : ''}\n${LIST}/x`);
});

test('only what passes the filter stands in a line, as plain text with the map’s own link', () => {
  const card = (question, context = '', more = {}) => ({ id: 'x', kind: 'question', question, context, options: [], after: null, ...more });
  const say = (d, place = 'Harbor', stays = false, origin = WEB) => noticeText([{ id: 'x', words: () => cardWords(d, place, stays) }], 0, origin, T);
  const link = `\n${LIST}/x`, neutral = 'A card from Harbor waits for you.' + link, titled = (title, more = '') => `Harbor has a card for you: “${title}”${more}${link}`;
  for (const [d, expected] of [
    [card('Publish the note?', 'It is **ready** since noon. Two people read it.\n\n**Details**\nMore.', { deadline: { at: T + 2 * HOUR } }), titled('Publish the note?', '\nIt is ready since noon. Until 17:00 UTC.')],
    [card('Which paper?', '- the thick one\n- the thin one', { deadline: { at: T + 48 * HOUR } }), titled('Which paper?', '\nUntil 29 December, 15:00 UTC.')],
    [card('Merge game.mjs?', 'See https://example.org/pull/4 first.'), titled('Merge game.mjs?')],
    // A code or a value in the title, and what gives it away below
    [card('Sign in with code 482-917?', 'Open https://openkey.so/delegate?x=1 and confirm.'), neutral],
    [card('Approve WDJB-MJHT?', 'Go to https://github.com/login/device to finish.'), neutral],
    [card('Confirm wolf-lamp?', 'Open https://openkey.so/delegate#abc and enter the code.'), neutral],
    [card('Approve login 482917?', 'Visit https://accounts.example.org/verify to sign in.'), neutral],
    [card('Rotate violet-river27?', 'The database password is violet-river27 and needs rotation.'), neutral],
    [card('Ship it?', 'Reply yes here.'), titled('Ship it?')],
    [card('Ship\r\nit\u0000\u200b \u202enow?'), titled('Ship it now?')],
    ...['Is https://evil.example fine?', 'Is evil.example/x fine?', 'Is README.md fine?', 'Allow @somebody?', 'Send /approve now?', 'Ship it? (yes/no)', 'Is the password: violet-river27 right?',
      'Add BILLING_DEMO_KEY?', 'Use 482 917 when prompted?', 'Delete public/looks/old.css?'].map((title) => [card(title), neutral]),
    [card('Close the gap?', 'Private: the check can be passed.'), neutral],
    [card('Answer them?', 'Message from city state Argo:\n> Hello.'), neutral],
  ]) assert.equal(say(d, 'Harbor', isMapOnly(d, () => false)), expected, d.question);
  assert.equal(say(card('Ship it?', 'It is ready.'), 'Harbor', true), neutral);
  assert.equal(say(card('Ship it?'), 'evil.example'), `The map has a card for you: “Ship it?”${link}`);
  assert.ok(say(card('Is ' + 'very '.repeat(80) + 'long?')).length < 300);
  for (const odd of ['http://map.example.test', 'https://map.example.test/?token=1', 'https://a@map.example.test', null]) assert.equal(say(card('Ship it?'), 'Harbor', false, odd), 'Harbor has a card for you: “Ship it?”');
  assert.equal(noticeText([{ id: 'x', words: () => ({ asks: true, place: 'Harbor' }) }], 0, WEB, T), 'Harbor asks for access.' + link);
});
