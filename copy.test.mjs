import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDecisions } from './decisions.mjs';
import { toCopy } from './public/hud/code-block.js';
import { copyLine, markdown } from './public/hud/dom.js';
import { previewOf, pyramid } from './public/hud/pyramid.js';

const LINK = 'https://example.org/list/' + 'a1B2-_~'.repeat(40) + '?for=petra&x=%20y#k=a_b-c**d__e';
const TEXT = ['Hi Petra,', '', '  two spaces first, two last  ', '\tand a tab\tinside', '* no list, `no code`, **no bold**', LINK, '', '    deep', 'Copy: nothing', '~~~', 'Bye'].join('\n');
const card = (body, margin = '  ') => {
  const { questions: [q] } = readDecisions(`**Your decisions**\n- **Send Petra the list?** She waits for it.\n  - I send it (suggested)\n  - Not now\n\n${body.split('\n').map((l) => (l ? margin + l : l)).join('\n')}`);
  return { kind: 'question', ...q };
};
const offered = (d, of = previewOf) => { const { lead, details } = of(d); return toCopy([lead, details].filter(Boolean).join('\n\n')); };

/** A page that is just enough for dom.js. */
function page(t) {
  const before = globalThis.document;
  t.after(() => { if (before) globalThis.document = before; else delete globalThis.document; });
  const element = (tag) => {
    const el = { tag, tagName: tag.toUpperCase(), childNodes: [], on: {}, names: new Set(), get className() { return this.class; }, get textContent() { return this.childNodes.map((n) => n.textContent ?? n).join(''); },
      addEventListener(k, f) { this.on[k] = f; }, setAttribute(k, v) { this[k] = v; }, append(...kids) { for (const k of kids) if (k.tag) k.up = el; el.childNodes.push(...kids); },
      find(test) { return [el, ...el.childNodes.flatMap((n) => n.find?.(test) ?? [])].filter((n, i) => i || test(n)).filter(test); },
      closest: () => { let n = el; while (n && !/code-block|to-copy/.test(n.class)) n = n.up; return n; }, querySelector: (s) => el.find((n) => '.' + n.class === s)[0], remove() { el.up?.childNodes.splice(el.up.childNodes.indexOf(el), 1); },
      focus() {}, select() {}, setSelectionRange(...range) { el.range = range; }, scrollIntoView() {}, classList: { add: (n) => el.names.add(n), remove: (n) => el.names.delete(n) } };
    return el;
  };
  globalThis.document = { createElement: element, body: element('body'), activeElement: null, execCommand: () => false };
  return globalThis.document;
}
const clipboard = (t, writeText) => { const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText } }, configurable: true }); t.after(() => (own ? Object.defineProperty(globalThis, 'navigator', own) : delete globalThis.navigator)); };
const buttons = (els) => els.flatMap((el) => el.find?.((n) => n.tag === 'button') ?? []);

test('what a card offers to copy is what its agent wrote, letter for letter', () => {
  for (const margin of ['  ', '    ', '      ']) for (const ends of ['\n', '\r\n']) {
    const d = card(`**Details**\n\nBefore.\n\nCopy: the message to Petra\n\`\`\`text\n${TEXT}\n\`\`\`\n\nAfter.`.split('\n').join(ends), margin);
    for (const of of [previewOf, pyramid]) assert.deepEqual(offered(d, of), { name: 'the message to Petra', text: TEXT.split('\n').join(ends) }, JSON.stringify([margin, ends]));
  }
});

test('the mark is one line right above a block, and only the first counts', () => {
  const block = '```\nText\n```';
  for (const [line, name, go] of [['Copy: the message', 'the message'], ['**Copy:** The message.', 'the message'], ['**Copy: your answer**', 'your answer'], ['copy: Petra’s address:\n', 'Petra’s address'],
    ['Copy: the message to Petra [Open WhatsApp](https://wa.me/49?a=1)', 'the message to Petra', { words: 'Open WhatsApp', address: 'https://wa.me/49?a=1' }], ['Copy: the message, [Mail](mailto:petra@example.org)', 'the message', { words: 'Mail', address: 'mailto:petra@example.org' }]])
    assert.deepEqual(toCopy(`Before\n${line}\n${block}\n\nCopy: another\n${block}`), { name, text: 'Text', ...(go && { go }) }, line);
  for (const none of [block, `Copy: it\n\nWords\n${block}`, `Copy:\n${block}`, 'Copy: it', 'Copy: it\n```\nNever closed', 'Copy: it\n```\n\n```', `~~~\nCopy: it\n~~~\n${block}`, `Photocopy: it\n${block}`, `> Copy: it\n${block}`]) assert.equal(toCopy(none), null, none);
  assert.equal(toCopy('Copy: it [Go](javascript:alert)\n' + block).go, undefined);
});

test('every block has a button that copies it whole, and says so in the same place', async (t) => {
  page(t);
  const got = [];
  clipboard(t, async (text) => void got.push(text));
  const all = markdown(`Text\nCopy: the message to Petra\n\`\`\`\n${TEXT}\n\`\`\`\n1. In a list\n   \`\`\`js\n   a\tb\n     c\n   \`\`\`\n\n> \`\`\`\n> \tquoted\n> \`\`\`\n\n    by its margin\n\n\`\`\`\n\n\`\`\``);
  const found = buttons(all);
  assert.deepEqual(found.map((b) => b['aria-label']), ['Copy the message to Petra', 'Copy this text', 'Copy this text', 'Copy this text'], 'an empty one has none');
  for (const b of found) await b.on.click({ currentTarget: b });
  assert.deepEqual(got, [TEXT, 'a\tb\n  c', '\tquoted', 'by its margin']);
  assert.ok(found.every((b) => b.names.has('copied') && b['aria-label'] === 'Copied'));
  assert.equal(all[1].find((n) => n.tag === 'pre')[0].textContent, TEXT, 'and it is shown as it is');
  assert.equal(all[0].textContent, 'Text');
});

test('a browser that does not let the map copy gets a field with the text, once', async (t) => {
  const doc = page(t);
  clipboard(t, async () => { throw Error('no'); });
  const [block] = markdown('```\n' + TEXT + '\n```'), [button] = buttons([block]), fields = () => block.find((n) => n.tag === 'textarea');
  await button.on.click({ currentTarget: button });
  await button.on.click({ currentTarget: button });
  assert.deepEqual([fields().length, fields()[0].value, fields()[0].range, button.names.size, doc.body.childNodes.length], [1, TEXT, [0, TEXT.length], 0, 0]);
  // The older way keeps each line end.
  let copied;
  doc.execCommand = () => { doc.body.childNodes[0].on.copy({ clipboardData: { setData: (type, text) => { copied = [type, text]; } }, preventDefault() {} }); return true; };
  const [other] = buttons(markdown('```\na\r\nb\n```'));
  await other.on.click({ currentTarget: other });
  assert.deepEqual([copied, other.names.has('copied')], [['text/plain', 'a\r\nb'], true]);
});

test('a named block that looks like a password or a key gets no button', (t) => {
  page(t);
  for (const secret of ['sk-abcdefghijklmnop1234', 'ghp_' + 'a'.repeat(36), 'Password: hunter2hunter2', '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----\nabc']) {
    const text = 'Copy: the key\n```\n' + secret + '\n```';
    assert.deepEqual(buttons(markdown(text)), [], secret);
    const [line] = copyLine(toCopy(text));
    assert.match(line.textContent, /looks like a password or a key/);
    assert.ok(!line.textContent.includes(secret));
  }
});
