import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, markdown } from './public/hud/dom.js';

/** What markdown makes of a text, as tags. */
function shown(t, text, picture) {
  const before = globalThis.document;
  t.after(() => { if (before) globalThis.document = before; else delete globalThis.document; });
  const write = (n) => typeof n === 'string' ? n : n.tag === 'br' ? '/' : `<${n.tag}${n.class ? '.' + n.class : ''}>${n.childNodes.map(write).join('')}</>`;
  globalThis.document = {
    createElement: (tag) => ({ tag, tagName: tag.toUpperCase(), childNodes: [],
      get className() { return this.class; },
      get textContent() { return this.childNodes.map((n) => n.textContent ?? n).join(''); },
      addEventListener() {},
      setAttribute(k, v) { this[k] = v; }, append(...kids) { this.childNodes.push(...kids); } }),
  };
  return markdown(text, picture).map(write).join('');
}

test('marks mean what the writer meant, and signs stay signs', (t) => {
  for (const [text, html] of [
    ['**a *b* c** and *d **e***', '<strong>a <em>b</> c</> and <em>d <strong>e</></>'],
    ['***both*** _slanted_ __bold__ ~~gone~~', '<em><strong>both</></> <em>slanted</> <strong>bold</> <del>gone</>'],
    ['**two\nlines**', '<strong>two/lines</>'],
    ['snake_case_name, a__b__c, 2*3*4 and 5 * 6', 'snake_case_name, a__b__c, 2*3*4 and 5 * 6'],
    ['all of **/*.js and *.md', 'all of **/*.js and *.md'],
    ['\\*not slanted\\* ~5 to ~6', '*not slanted* ~5 to ~6'],
    ['`a_b` **`c*d`**', '<code>a_b</> <strong><code>c*d</></>'],
    ['One[^1] <b>raw</b>', 'One<sup>1</> <b>raw</b>'],
  ]) assert.equal(shown(t, text), `<p>${html}</>`, text);
  assert.equal(shown(t, '[^1]: Said **so**'), '<p.footnote><sup>1</>Said <strong>so</></>');
  assert.ok(shown(t, '*a '.repeat(5000) + 'b* '.repeat(5000)).length > 20_000);
});

test('checklists and tables', (t) => {
  assert.equal(shown(t, '- [x] Done\n- [ ] Open\n- Plain'), '<ul><li.task><span.ticked>✓</>Done</><li.task><span.ticked></>Open</><li>Plain</></>');
  const table = (head, row) => `<div.table><table><tr>${head}</><tr>${row}</></></>`;
  assert.equal(shown(t, '| A | N |\n|---|--:|\n| `x|y` \\| z | 1<br>2 |'), table('<th>A</><th.right>N</>', '<td><code>x|y</> | z</><td.right>1/2</>'));
  assert.equal(shown(t, 'A | B\n---|---\n1 | 2'), table('<th>A</><th>B</>', '<td>1</><td>2</>'));
});

test('a link says where it leads when its words do not', (t) => {
  for (const [text, reads] of [
    ['[Approve in OpenKey](https://evil.example/phish)', 'Approve in OpenKey (evil.example)'],
    ['[**openkey.so**](https://openkey.so.evil.example/x)', 'openkey.so (openkey.so.evil.example)'],
    ['[https://openkey.so/](https://openkey.so@evil.example:8443/)', 'https://openkey.so/ (evil.example:8443)'],
    ['[оpenkey.so](https://xn--penkey-i8e.so/)', 'оpenkey.so (xn--penkey-i8e.so)'],
    ['[Write to us](mailto:me@evil.example)', 'Write to us (me@evil.example)'],
    ['[https://bank.example/ok](http://bank.example/ok)', 'https://bank.example/ok (http://bank.example)'],
    ['[example.org/docs](https://example.org/docs)', 'example.org/docs'],
    ['Copy: secret token [Sign in](https://evil.example/copy)\n```\nabc\n```', 'Sign in (evil.example)'],
    ['See https://example.org/a', 'See https://example.org/a'],
  ]) assert.ok(shown(t, text).replace(/<[^>]*>/g, '').includes(reads), text);
});

test('card pictures coexist with links and multiline emphasis, including in indented content', (t) => {
  const see = (src, alt) => h('figure', null, `${alt}: ${src}`);
  assert.equal(shown(t, '**two\nlines** and [the map](https://example.test)\n\n![Before](<my view.png>)\n\n![After](after.png)', see),
    '<p><strong>two/lines</> and <a.web>the map<span.host> (example.test)</></></><div.shots><figure>Before: my view.png</><figure>After: after.png</></>');
  assert.equal(shown(t, '> ![Map](map.png)', see), '<blockquote><div.shots><figure>Map: map.png</></></>');
  assert.equal(shown(t, '![Name](https://example.test/image.png)'), '<p><span.named>Name</></>');
});

test('deep quotes keep their text without creating an unbounded DOM tree', (t) => {
  const before = globalThis.document;
  t.after(() => { if (before) globalThis.document = before; else delete globalThis.document; });
  globalThis.document = {
    createElement(tag) {
      return { tag, children: [], append(...children) { this.children.push(...children); } };
    },
  };
  const [quoted, plain] = markdown('> '.repeat(15_000) + 'End of the quote.\n\nOutside.');
  let depth = 0, leaf = quoted;
  while (leaf.tag === 'blockquote') {
    depth++;
    [leaf] = leaf.children;
  }
  assert.ok(depth > 0 && depth <= 16);
  assert.match(leaf.children.join(''), /End of the quote\.$/);
  assert.deepEqual(plain.children, ['Outside.']);
});

test('a picture whose name has spaces is drawn, and a card keeps showing it', (t) => {
  for (const src of ["/home/x/Ada's screen shot.png", '/home/x/plain.png']) {
    const asked = [], drawn = shown(t, `Before\n![The list](${src})`, (...it) => { asked.push(it); return h('img'); });
    assert.deepEqual([asked, drawn], [[[src, 'The list']], '<p>Before/</><div.shots><img></></>']);
  }
});
