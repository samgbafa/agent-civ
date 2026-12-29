// Addresses in what agents and the player write: found, shown, and tapped on a phone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressAt, beginningOf, opens } from './public/hud/addresses.js';
import { bare } from './public/hud/said.js';
import { opening, squeeze } from './text.mjs';

const PLAYERS = 'https://openkey.so/a/QzXkPmRtYb#v=4&k=Zk3_8Qw-xY7__aB-cD9eF0gH1iJ2kL3_mN4oP5qR6sT7uV8_&c=abcdefghij';
/** The address a text begins with, or null. */
const first = (text, at = text.indexOf('http')) => addressAt(text, at)?.address ?? null;

test('an address ends where the sentence goes on', () => {
  for (const [text, address] of [
    [PLAYERS, PLAYERS],
    [`${PLAYERS}.`, PLAYERS],
    ['See https://a.example/x, and', 'https://a.example/x'],
    ['(see https://a.example/x).', 'https://a.example/x'],
    ['https://a.example/Rome_(city)?', 'https://a.example/Rome_(city)'],
    ['(https://a.example/Rome_(city)), then', 'https://a.example/Rome_(city)'],
    ['[https://a.example/x]', 'https://a.example/x'],
    ['**https://a.example/x_y~z**', 'https://a.example/x_y~z'],
    ['__https://a.example/x__', 'https://a.example/x'],
    ['_see https://a.example/x_', 'https://a.example/x'],
    ['https://a.example/key_', 'https://a.example/key_'],
    ['"https://a.example/x"', 'https://a.example/x'],
    ['„https://a.example/x“', 'https://a.example/x'],
    ['https://münchen.example/straße?q=ä%20b&c=~d#e', 'https://münchen.example/straße?q=ä%20b&c=~d#e'],
    ['https://a.example/x\\_y', 'https://a.example/x_y'],
    ['https://a.example/x\\nNext', 'https://a.example/x'],
    ['http://127.0.0.1:4900/?demo!', 'http://127.0.0.1:4900/?demo'],
  ]) assert.equal(first(text), address, text);
  assert.equal(first('Open https://a.example/abc… to go on'), null, 'nobody can open half an address');
});

test('only web pages and mail open', () => {
  for (const address of ['https://a.example', 'HTTP://a.example/', 'mailto:a@b.example']) assert.ok(opens(address), address);
  for (const address of ['javascript:alert(1)', ' javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'vbscript:x', 'blob:https://a.example/x', '/home/me/x.md', '//a.example', 'x'])
    assert.ok(!opens(address), address);
});

test('a shortened address always says the whole site', () => {
  const site = 'https://bank.example.' + 'a'.repeat(60) + '.example';
  assert.ok(beginningOf(site + '/login/' + 'b'.repeat(60)).startsWith(site + '/'));
  assert.ok(PLAYERS.startsWith(beginningOf(PLAYERS)) && beginningOf(PLAYERS).length < 50);
  assert.equal(beginningOf('https://a.example/docs/start'), 'https://a.example/docs/start');
});

test('what is cut out of a message keeps an address whole, or shows that it is not', () => {
  assert.ok(opening(`Please open ${PLAYERS} now.`).includes(PLAYERS));
  assert.equal(bare(`**${PLAYERS}** and __this__`), `${PLAYERS} and this`);
  const long = 'x '.repeat(20) + PLAYERS + ' y'.repeat(200), short = squeeze(long, 200);
  assert.equal(first(short), null);
  assert.equal(first(squeeze(PLAYERS + ' z'.repeat(400), 400)), PLAYERS);
});
