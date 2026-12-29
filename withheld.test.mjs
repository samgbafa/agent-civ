// reads: README.md, AGENTS.md, docs/CONTRACT.md, docs/life.md
// What must not get into the offline copy, and that the rest of a text stays as it is.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withFiles } from './public/files.js';
import { cleanList, cleanState, cleanTalk, cleanText, cleanThing, isDoor, requestCommentProblem } from './public/hud/withheld.js';

const KEY = ['aB3dE5fG', '7hJ9kL1m', 'N3pQ5rS7', 'tU9vW1xY', '3zA5bC7d'].join('');

test('keys and secrets do not stay', () => {
  // Made up here from pieces, so that nobody and no program takes them for real ones.
  const long = 'x1y2'.repeat(6), block = (kind, end = true) => `-----BEGIN ${kind} KEY-----\n${long}${end ? `\n-----END ${kind} KEY-----` : ''}`;
  for (const [secret, text] of [
    ...['sk-', 'ghp_', 'npm_', 'AIza', 'eyJ'].map((start) => [start + long, `Set it to ${start + long} now`]), ['hunter22', 'password: hunter22'], ['hunter-2', 'The password is `hunter-2`.'],
    [long, `Here:\n${block('PRIVATE')}\nDone`], [long, block('OPENSSH PRIVATE', false)], [long, 'Authorization: Bearer ' + long],
    ['f'.repeat(64), 'The key 0x' + 'f'.repeat(64)], [KEY, 'It says ' + KEY], ['s3cret', 'postgres://admin:' + 's3cret@db.example/one'],
    ['legal', 'legal winner thank year wave sausage worth useful legal winner thank yellow'],
  ]) assert.ok(!cleanText(text).includes(secret), text);
  assert.equal(cleanText('One\npassword: hunter22\nTwo').split('\n').length, 3);
  assert.match(cleanText('One\npassword: hunter22\nTwo'), /^One\n.*Not kept.*\nTwo$/);
});

/** [what must not stay, the text]. From the independent check of 6 October 2026, and others of their kind. All of it is made up, in pieces. */
const R = (n, letters = 'k7Qm2xW9bT4vR8zL') => letters.repeat(4).slice(0, n), HEX = 'a1b2c3d4e5f60789'.repeat(4);
const AWS = 'wJalrXUtnFEMI/K7' + 'MDENG/bPxRfiCY' + 'EXAMPLEKEY', WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const GIVEN_AWAY = [
  ['hunter22', 'DB_PASSWORD=' + 'hunter22'], [HEX.slice(0, 32), 'export VOX_DEMO_KEY=' + HEX.slice(0, 32)], ['mysecretvalue9911', 'CLIENT_SECRET=' + 'mysecretvalue9911'], [AWS, 'AWS_SECRET_ACCESS_KEY=' + AWS],
  ['tok9988', 'GITHUB_TOKEN=' + 'tok9988776655443322'], [R(24), 'STRIPE_WEBHOOK_SECRET=whsec_' + R(24)], [AWS, `I saved ${AWS} to the vault.`], [R(20), `Use glpat-${R(20)} to clone the repo`],
  ['abcdefghijklmnop', 'SendGrid: SG.' + 'abcdefghijklmnop123456.' + 'qrstuvwxyzABCDEF1234567890abcd'], ['1QQQQ', 'Backup key: AGE-SECRET-KEY-1' + 'Q'.repeat(52) + '42P42P'], ['1vl029', 'Identity: nsec1vl029mgpspedva04g90vltkh6' + 'fvh240zqtv9k0t9af8935ke9laqsnlfe5'],
  [HEX.slice(0, 32), 'Configured source token ' + HEX.slice(0, 32)], ['k12345', 'Run tailscale up --authkey tskey-auth-' + 'k1234567890123456-abcdefghijklmnopqrstuvwxyz123456'], ['YWRtaW4', 'Authorization: Basic ' + 'YWRtaW46c3VwZXJzZWNyZXQ='],
  [HEX.slice(0, 32), 'Cookie: civ-session=' + HEX.slice(0, 32)], ['01020304', 'Set sbp_' + '0102030405060708090a0b0c0d0e0f1011121314'], ['Tr0ub4dor', '| Field | Value |\n|---|---|\n| Password | Tr0ub4' + 'dor&3 |'], ['correcthorse', '{"password": "correcthorse' + 'battery"}'],
  ['correct horse', 'The passphrase is correct horse battery staple'], ['hunter22', 'I changed the password to ' + 'hunter22.'], ['s3cr3t', 'Password:\n`s3cr3t-' + 'v4lu3`'], ['legal', 'Seed phrase: ' + WORDS],
  ['legal', WORDS.split(' ').map((it, n) => `${n + 1}. ${it}`).join(' ')], ['winner', 'Legal' + WORDS.slice(5)], ['worth', WORDS.replace('sausage ', 'sausage\n')], ['MySecret', 'curl -u admin:' + 'MySecret123 https://api.example.org/v1/items'],
  // Others of their kind
  ['legal', WORDS.split(' ').map((it, n) => `${n + 1}. ${it}`).join('\n')], ['winner', WORDS.split(' ').join(', ')], ['hunterxx', '| Service | Password |\n|---|---|\n| Mail | hunterxx |'], ['blue-door', 'clientSecret: "blue-door"'], ['swordfish', '**Password:** swordfish'],
  ['open-sesame', '- Password: `open-sesame`'], ['7391', 'PIN: 7391'], ['hunter22', 'hunter22 is the new password'], ['letmein99', 'mysql --password letmein99 shop'], ['pa55word', '"db_password" => "pa55word"'], ['4f9a1c', 'The API key is 4f9a1c'],
  ['swordfish', 'Password for the router: swordfish'], ['swordfish', 'Password:\n```\nswordfish\n```'], [R(40), 'It says ' + R(40)], ['ASIA', 'Key ASIA' + 'IOSFODNN7EXAMPLE'], [R(43), `key ${R(20)}-${R(22)}`], ['hunter22', 'export PGPASSWORD=hunter22; psql'],
  ['x9y8z7', 'X-Api-Key: x9y8z7'], ['ab12cd34', 'refresh_token=ab12cd34ef'],
];
test('a secret goes in whatever form it is given: with its name before it, in tables and files, on the next line, or because it looks random', () => {
  for (const [secret, text] of GIVEN_AWAY) assert.ok(!cleanText(text).includes(secret), `${text}\n-> ${cleanText(text)}`);
});

test('recovery words and credential formats stay out of both offline and Telegram text', () => {
  const words = 'absolute bramble carriage delight evidence festival garnish harbor incident jasmine kindled lantern'.split(' ');
  const secrets = [
    [words.join(' '), words[0]],
    [words.map((word) => `- ${word}`).join('\n'), words.at(-1)],
    ['The cache URL is redis://:hazelnut@cache.example.test:6379.', 'hazelnut'],
    ['ADMIN_PASS=cloudberry', 'cloudberry'],
    ['smtp_pass = "honeycomb"', 'honeycomb'],
    ['I rotated the password from `rainwater` to `moonbeam`.', 'rainwater'],
    ['I changed the password from sandstone to snowdrop.', 'snowdrop'],
    ['Your 2FA is 481926.', '481926'],
    ['sshpass -p rainstorm ssh host.example.test', 'rainstorm'],
    ['Authorization: Bearer juniperbranch', 'juniperbranch'],
    ['Bearer riverside', 'riverside'],
  ];
  for (const offline of [true, false]) {
    for (const [text, value] of secrets) assert.ok(!cleanText(text, undefined, { offline }).includes(value), text);
    for (const text of ['The cache is on redis://cache.example.test:6379.', 'Bearer authentication', 'We turned on 2FA this afternoon.'])
      assert.equal(cleanText(text, undefined, { offline }), text);
  }
});

test('a credential assignment stays out, including when it says which account the value belongs to', () => {
  const values = [
    ['staging42x', 'The password for the test account is staging42x and only works on staging.'],
    ['waterfall', 'The password for the staging box is waterfall.'],
    ['copperfalcon', 'The token for the test bot is copperfalcon until it rotates.'],
    ['7341', 'The PIN for the kiosk lautet 7341.'],
    ['opal', 'The passcode for the desk is `opal` today.'],
    ['amber creek', 'The recovery phrase for the example account: “amber creek”.'],
    ['night7', 'Das Passwort für das Testkonto lautet „night7“.'],
    ['remote51', 'The key for the demo = remote51.'],
  ];
  const ordinary = [
    'The key is ready.', 'The token is valid until 3 January.', 'The password is stored.',
    'The PIN for the kiosk is set.', 'The password for the test account is stored now.',
    'The token is valid. The build identifier is staging42x.',
    'The password for this account has changed. Its public build number is stage42x.',
    'Das Passwort für das Testkonto ist bereit.',
  ];
  for (const offline of [true, false]) {
    for (const [value, text] of values) assert.ok(!cleanText(text, false, { offline }).includes(value), text);
    for (const text of ordinary) assert.equal(cleanText(text, false, { offline }), text);
  }
});

const WAYS_IN = [
  ['WDJB', 'Go to github.com/login/device and enter WDJB-MJHT'], ['482913', 'Your OTP is 482913'], ['wolf', 'Open https://example.org/device and enter wolf-lamp'], ['wolf', 'Your sign-in code:\n\nwolf-lamp'], ['signin.aws', 'Open https://signin.aws.amazon.com/console to continue'],
  ['a1b2c3', 'Share link: https://share.example.test/s/a1b2c3d4e5f6g7h8'], ['def123', 'Open https://app.example.org/p/tok-abc-def1234567890xyz99'], ['WDJB', 'The string to enter is WDJB-MJHT'], ['openkey.so', 'It is openkey.so/delegate#abc'], ['4821', 'Backup codes: 4821-9932 5521-0043'],
];
test('a way in goes, also without https, with a code in small letters or on the next line', () => {
  for (const [code, text] of WAYS_IN) assert.ok(!cleanText(text).includes(code), `${text}\n-> ${cleanText(text)}`);
  const said = [{ text: 'Open https://github.com/login/device' }, { text: 'It says WDJB-MJHT' }, { text: 'The part WDJB-MJHT is worn' }];
  assert.deepEqual(cleanTalk(said).map((it) => it.text.includes('WDJB')), [false, false, true], 'the code can be in the message after the link');
});

test('a link that signs in goes, with the code beside it', () => {
  for (const [code, text] of [
    ['WDJB-MJHT', 'Open https://github.com/login/device and enter WDJB-MJHT'], ['C7RQ4B9YK', 'Go to [Microsoft](https://microsoft.com/devicelogin), then type C7RQ4B9YK.'],
    ['482913', 'Your verification code is 482913'], ['482 913', 'Use the code 482 913 to sign in'], ['wolf-lamp', 'The code is **wolf-lamp**, one time only'], ['GQVQJKEC', 'https://openkey.so/delegate#abc\n\nGQVQJKEC'],
    ['ABCD-EFGH', '- Link: [Open the page](https://plain.example/x) Type ABCD-EFGH there'],
  ]) assert.ok(!cleanText(text).includes(code), `${text} -> ${cleanText(text)}`);
  for (const url of ['https://openkey.so/delegate?x=1', 'https://github.com/login/device', 'https://example.org/oauth/authorize?client=1', 'https://example.org/x?user_code=AB', 'https://example.org/#access_token=1', 'https://www.npmjs.com/login?next=/login/cli/123',
    'https://share.example.org/s/9f8a7b6c5d4e3f2a1b0c9d8e', 'https://me:word@example.org/', 'https://example.org/reset/12', 'https://accounts.example.org/']) {
    assert.ok(isDoor(url), url);
    assert.ok(!cleanText(`See ${url} and [here](${url}) please`).includes(url), url);
  }
});

test('ordinary words, addresses and names stay letter for letter', () => {
  for (const text of ['Shall we build the parser first? It takes two days.', 'See https://github.com/ExampleGuild/field-notes/pull/12 and https://github.com/a/b/commit/' + '1a'.repeat(20), 'The secret is to ask early. The key is patience.',
    '| Browser | Since |\n|---|---|\n| Safari 26 | 2025 |', '`npm test` ran 214 tests in 19 s', 'https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API', '![The gate](/home/player/pictures/gate.png)',
    '- Link: [The plan](https://example.org/plan?for=quay) — page 3', 'We use AES-GCM and UTF-8 for GPT-6.2', 'Password reset is broken: nobody gets a mail', 'Release 0.17.4 on 14 April 2031 at 14:05',
    'Merged as 0000000, that is ' + 'c0ffee12'.repeat(5), 'Agent 91111111-0000-4000-8000-000000000001 in wks_abc123 is done', 'The token count is 48000, and tokens: 1200 were left', 'I read the secret from the vault and never printed it',
    'The password field is empty when the page opens', '| Test | Result |\n|---|---|\n| sign-in.test.mjs | 14 passed |', '`public/hud/outbox.js:214` calls `createServiceWorkerRegistration2()` in 20260301T120000Z', 'token: null, secret: undefined, PASSWORD=$DB_PASSWORD',
    'Set `MODEL_DEMO_KEY` in the vault; the token `GITHUB_TOKEN` is there already', 'Your session ended on 2026-10-06. Sign in again at https://github.com/ExampleGuild, with the code of last week in mind',
    'feat(cards): keep the answer when the connection drops, chromium and webkit pass, 172 files, 2.5 MB', 'docker run -u 1000:1000 node:22', 'He was the key to it: a key is only as good as its lock'])
    assert.equal(cleanText(text), text);
  // Whole texts of this repository, as agents write them. Only checksums and lines that give an example of a key may go.
  let lines = 0, gone = 0;
  for (const file of ['README.md', 'AGENTS.md', 'docs/CONTRACT.md', 'docs/life.md']) for (const part of readFileSync(new URL(file, import.meta.url), 'utf8').split(/\n(?=\n)/)) {
    lines += part.split('\n').length;
    gone += cleanText(part).split('\n').filter((line) => line.includes('looks like a password')).length;
  }
  assert.ok(gone < lines / 100, `${gone} of ${lines} lines`);
});

test('request comments block standalone values and UUIDs without changing ordinary text filtering', () => {
  const short = 'Tr0ub4dor&3', uuid = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
  const address = `https://example.test/items/${uuid}`;
  const attached = [{ path: `/tmp/${'1'.repeat(20)}/${uuid}-release2026.pdf`, type: 'application/pdf', size: 15 }];
  for (const text of [short, 'a2345678', 'Tr0ub4dor.abc', 'MyPass2026.dev', 'k9m2x7p4.prod', 'sec998877.live', `Here:\n  ${short} `,
    `Here:\r\n${uuid}`, uuid, `This is the ID: ${uuid}.`, `See ${address} but not ${uuid}.`, withFiles(short, attached)]) {
    assert.match(requestCommentProblem(text), /not saved or sent.*add a few words/, text);
  }
  for (const text of ['yes', 'ok2', 'a123456', 'MODEL_DEMO_KEY', 'S3_ACCESS_KEY', 'OAUTH2_CLIENT_ID', 'ELEVENLABS_KEY_2',
    'Yes, use this account.', 'Where do I find this key?', 'Why do you need access to my notes?',
    'release2026.pdf', 'take10.mp4', 'backup2026.7z', `Can you check ${short} in the example?`, address, `See [the item](${address}).`,
    `[item](${address})`, '[docs](https://example.com/v2/guide)',
    `example.test/items/${uuid}`, withFiles('', attached), withFiles('Here is the report.', attached)]) {
    assert.equal(requestCommentProblem(text), null, text);
  }
  assert.ok(requestCommentProblem(`[item](https://example.test/items?token=${uuid})`), 'the named URL exception does not allow sign-in links');
  for (const text of [short, `Here:\n${short}`, uuid, `This is the ID: ${uuid}.`]) {
    assert.equal(cleanText(text, undefined, { offline: false }), text);
  }
});

test('a link and its code are told apart from others by the card they stand on', () => {
  const card = { id: 'WDJB-MJHT', terms: 'f'.repeat(64), context: 'Open https://github.com/login/device', after: 'It is WDJB-MJHT', options: [{ id: '1', label: 'Done' }] };
  const got = cleanThing(card);
  assert.ok(!got.after.includes('WDJB') && !got.context.includes('github'));
  assert.deepEqual([got.id, got.terms, got.options], [card.id, card.terms, card.options], 'what an answer names stays');
  const other = { id: 'b', context: 'The part WDJB-MJHT is worn' };
  assert.equal(cleanThing(other), other, 'nothing to take out, so it is the same thing');
  const list = [other];
  assert.equal(cleanList(list), list);
});

test('the state says where something is missing, and has nothing of strangers or of pasting', () => {
  const towns = [{ id: 't', governor: { report: 'All is well' } }], decisions = [{ id: 'd', terms: 'x', context: 'Link: [Open it](https://openkey.so/delegate)' }];
  const explored = 'aB3/'.repeat(80), { state, less } = cleanState({ now: 1, explored, towns, decisions, held: true, pasting: { state: 'granted' }, usage: true, approvals: [{ id: 'a', why: 'To read', addUrl: 'https://secrets.example/', keyUrl: 'https://keys.example/', found: { is: 'elsewhere', folders: ['private'] }, how: { steps: ['Sign in.'], link: 'https://keys.example/new' } }] });
  assert.equal(state.towns, towns);
  assert.equal(state.explored, explored, 'the chart is no key');
  assert.deepEqual(state.approvals, [{ id: 'a', why: 'To read' }]);
  assert.ok(!('held' in state) && !('pasting' in state) && !JSON.stringify(state).includes('https:'));
  assert.deepEqual(less.sort(), ['approvals', 'decisions', 'held', 'pasting', 'usage']);
});
