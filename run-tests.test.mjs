// reads: nothing
// run-tests.mjs and test-part.mjs count for every test, so they need no line here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

/** A small repository with its own passes. run() returns how it ended and which tests ran. */
function repository(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'civ-runner-')), app = join(root, 'app');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (name, text, at = app) => {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), text);
  };
  const base = { 'package.json': '{"type":"module"}', 'testing.mjs': '', 'deploy/stand-in/paseo': '', 'ops/none': '', ...files };
  const build = (at) => {
    for (const name of ['run-tests.mjs', 'test-part.mjs']) {
      mkdirSync(at, { recursive: true });
      cpSync(join(import.meta.dirname, name), join(at, name));
    }
    mkdirSync(join(at, 'ops'), { recursive: true });
    for (const [name, text] of Object.entries(base)) if (name !== 'ops/none') put(name, text, at);
  };
  build(app);
  const run = (args = [], at = app) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['run-tests.mjs', ...args], { cwd: at, encoding: 'utf8', env: { PATH: '/nowhere', HOME: root, CIV_TEST_PASSES: join(root, 'passes') } });
    return { status, text: stdout + stderr, ran: Number(/^# Ran (\d+) /m.exec(stdout)?.[1]) };
  };
  return { root, put, build, run };
}
const one = (name, body, head = '') => `${head}import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('${name}', async () => { ${body} });\n`;

test('what has passed runs again only when something it loads or names has changed, in every checkout', (t) => {
  const r = repository(t, {
    'a.test.mjs': one('a', 'assert.ok(deep);', "import { deep } from './lib.mjs';\n"),
    'b.test.mjs': one('b', "assert.ok((await import('node:fs')).readFileSync(new URL('./public/page.html', import.meta.url)).length);", '// reads: public/\n'),
    'lib.mjs': "export { deep } from './deep.mjs';\n", 'deep.mjs': 'export const deep = 1;\n', 'public/page.html': 'x',
  });
  const first = r.run();
  assert.deepEqual([first.status, first.ran], [0, 2], first.text);
  assert.equal(r.run().ran, 0);
  assert.equal(r.run(['--all']).ran, 2);
  const other = join(r.root, 'other');
  r.build(other);
  assert.equal(r.run([], other).ran, 0, 'another worktree with the same content');
  r.put('deep.mjs', 'export const deep = 2;\n');
  assert.match(r.run(['--list']).text, /^a\.test\.mjs$/m);
  assert.equal(r.run().ran, 1);
  r.put('public/new.css', 'b {}');
  assert.match(r.run(['--list']).text, /^b\.test\.mjs$/m);
  assert.equal(r.run().ran, 1);
  r.put('testing.mjs', '// changed');
  assert.equal(r.run().ran, 2);
  assert.equal(r.run().ran, 0);
});

test('a failure is never kept, a file that breaks fails, and a module that hides what it reads runs always', (t) => {
  const r = repository(t, {
    'bad.test.mjs': one('bad', 'assert.equal(1, 2);'), 'broken.test.mjs': "throw new Error('no');\n", 'early.test.mjs': one('early', 'process.exit(0);'),
    'hidden.test.mjs': one('hidden', '', "import './hides.mjs';\n"), 'hides.mjs': 'export const here = import.meta.dirname;\n',
    'named.test.mjs': one('named', '', "import './asks.mjs';\n"), 'asks.mjs': '// reads: what the test says\nexport const here = import.meta.dirname;\n',
  });
  for (let i = 0; i < 2; i++) {
    const { status, ran, text } = r.run();
    assert.deepEqual([status, ran], [1, 5], text);
    for (const name of ['bad', 'broken.test.mjs', 'early.test.mjs']) assert.match(text, new RegExp(`^not ok 1 - ${name}$`, 'm'));
    assert.match(text, /^# Always runs: hidden\.test\.mjs, because hides\.mjs /m);
    assert.match(text, /^# Always runs: named\.test\.mjs, because asks\.mjs /m);
  }
});

test('a central file that loses its line is noticed, instead of making most tests run every time', (t) => {
  const files = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}.test.mjs`, one('t' + i, '', "import './central.mjs';\n")]));
  const r = repository(t, { ...files(10), 'central.mjs': 'export const here = import.meta.dirname;\n' });
  const few = r.run();
  assert.deepEqual([few.status, few.ran], [0, 10], few.text);
  r.put('t10.test.mjs', files(11)['t10.test.mjs']);
  const many = r.run();
  assert.equal(many.status, 1, many.text);
  assert.match(many.text, /^# 11 test files would always run, and 10 may\./m);
  assert.doesNotMatch(many.text, /^# Ran /m);
  r.put('central.mjs', '// reads: nothing\nexport const here = import.meta.dirname;\n');
  assert.equal(r.run().ran, 11);
  assert.equal(r.run().ran, 0);
});

test('what fails beside the others and passes alone counts, and is named; what fails twice does not', (t) => {
  const r = repository(t, { 'fine.test.mjs': one('fine', '') }), mark = JSON.stringify(join(r.root, 'mark'));
  r.put('shaky.test.mjs', one('shaky', `const first = !fs.existsSync(${mark}); fs.writeFileSync(${mark}, ''); assert.ok(!first, 'too slow');`, "import fs from 'node:fs';\n"));
  const once = r.run();
  assert.deepEqual([once.status, once.ran], [0, 2], once.text);
  assert.match(once.text, /^# Needed a second try: shaky\.test\.mjs/m);
  assert.match(once.text, /^# +.*too slow/m, 'and why it failed');
  assert.doesNotMatch(once.text, /^ *not ok/m, 'the update refuses for such a line');
  assert.match(once.text, /^# pass 2\n# fail 0$/m);
  assert.equal(r.run().ran, 0);
  r.put('wrong.test.mjs', one('wrong', "assert.fail('a fault');"));
  const twice = r.run();
  assert.deepEqual([twice.status, twice.text.match(/^not ok/gm).length], [1, 1], twice.text);
  assert.doesNotMatch(twice.text, /Needed a second try/);
});

test('at the limit it stops and names what was too slow, and the next run goes on with the rest', (t) => {
  const r = repository(t, { 'fast.test.mjs': one('fast', ''), 'slow.test.mjs': one('waits for ever', 'await new Promise((done) => setTimeout(done, 60_000));') });
  const began = Date.now(), first = r.run(['--limit=2']);
  assert.ok(Date.now() - began < 20_000);
  assert.equal(first.status, 75, first.text);
  assert.match(first.text, /^# Not finished: slow\.test\.mjs, cut off after \d+ s in: waits for ever$/m);
  assert.equal(r.run(['--list']).text, 'slow.test.mjs\n# 1 parts would run, 1 are unchanged since they passed.\n');
});

test('the parts of a file run each of its tests once', (t) => {
  const names = Array.from({ length: 14 }, (_, i) => 'n' + i);
  const r = repository(t, { 'patience.mjs': "import { mock } from 'node:test';\nexport const all = mock;\n", 'testing.mjs': "import './patience.mjs';\nexport const x = 1;\n",
    'many.test.mjs': "import { test } from 'node:test';\nimport { x } from './testing.mjs';\n" + names.map((n) => `test('${n}', () => { if (process.env.HOME) throw new Error('ran ${n}.'); });`).join('\n') });
  const { text } = r.run();
  assert.match(text, /^# Ran 2 of 2 parts/m);
  assert.deepEqual([...text.matchAll(/^not ok \d+ - (.*)$/gm)].map(([, n]) => n).sort(), names.toSorted());
});
