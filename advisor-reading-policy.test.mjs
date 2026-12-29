import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { acts, answerRequests, harmless, openedCredentials, outsideAccess, wildDeeds } from './advising.mjs';

const scopeAt = (cwd, world) => ({ cwd, world, folders: [cwd], wideReading: '2027-02-28' });
const read = (path, more) => ({ name: 'read_file', kind: 'read', path, ...more });

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'civ-reading-policy-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const cwd = join(root, 'town'), world = join(root, 'realm');
  await mkdir(cwd);
  const put = async (name) => {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, 'fixture');
    return path;
  };
  return { root, scope: scopeAt(cwd, world), put };
}

test('credential locations refuse reads by name and after resolving links, not by opening the files', async (t) => {
  const { root, scope, put } = await folder(t);
  const places = [
    'realm.access/machine-key', 'realm.approvals/example', 'realm.telegram/token', 'another-world.access/ledger.sqlite',
    'home/.ssh/id_rsa', 'home/.gnupg/keys', 'home/.aws/credentials', 'home/.npmrc', 'home/.yarnrc.yaml', 'home/.pgpass',
    'home/.config/gh/hosts.yml', 'home/.CONFIG/gh/hosts.yml', 'home/.config/foo/.config/gh/hosts.yml', 'home/.config/git/config',
    'home/.config/chromium/Default/Cookies', 'home/.local/share/tinycloud/profiles/key', 'home/.local/share/openkey/key',
    'home/.local/state/tc-secrets/key', 'home/.claude/.credentials.json', 'home/.codex/auth.json', 'home/.claude.json',
    'home/.gemini/settings.json', 'home/.omp/agent/auth.json', 'home/.paseo/config.json', 'home/.courier-team/keys.json',
    'town/.git/config', 'town/.envrc', 'town/prod.env', 'town/.env2', 'town/.env.local', 'town/.ENV',
  ];
  for (const [name, path] of await Promise.all(places.map(async (name) => [name, await put(name)]))) {
    assert.equal(harmless(read(path), scope), false, name);
    assert.deepEqual(openedCredentials(read(path), scope), [path], name);
  }
  for (const path of ['/proc/self/environ', '/proc/self/cmdline', '/proc/self/mem', '/proc/self/fd/0', '/proc/thread-self/environ', '/proc//self/environ']) {
    assert.equal(harmless(read(path), scope), false, path);
    assert.equal(openedCredentials(read(path), scope).length, 1, path);
  }
  const cwd = '../home/.ssh', secret = join(root, 'home/.ssh/id_rsa'), safe = await put('town/id_rsa');
  assert.ok(harmless(read(safe), scope));
  assert.equal(harmless(read('id_rsa', { cwd }), scope), false, 'a decoy under the town is not the relative target');
  await symlink(secret, join(root, 'hop'));
  await symlink('../hop', join(root, 'town', 'decoy'));
  await symlink(join(root, 'home/.ssh'), join(root, 'town', 'linked'));
  await symlink(join(root, 'realm.access', 'missing'), join(root, 'town', 'not-there'));
  await put('home/notes.txt');
  assert.equal(harmless(read('decoy:1-5'), scope), false);
  assert.deepEqual(openedCredentials(read('decoy:1-5'), scope), [secret]);
  assert.equal(harmless(read('linked/../.ssh/id_rsa'), scope), false);
  assert.equal(harmless(read('not-there'), scope), false);
  assert.equal(harmless(read('../home/.ssh/../notes.txt'), scope), false);
  assert.equal(harmless({ name: 'run_command', kind: 'shell', command: 'cat -n .envrc' }, scope), false);
});

test('search and glob refuse unknown roots, credential-bearing parents and credential expansions', async (t) => {
  const { root, scope, put } = await folder(t);
  await put('home/.ssh/id_rsa');
  await put('home/.env');
  await put('home/.claude/ordinary.txt');
  await put('home/.config/gh/hosts.yml');
  await put('home/.local/share/agent-civ/world.access/ledger.sqlite');
  await put('home/.claude/child/.env');
  const safe = await put('town/src/app.js'), file = await put('home/notes.txt'), src = dirname(safe), home = dirname(file);
  const grep = (more) => ({ name: 'grep', kind: 'search', ...more });
  const glob = (pattern, more) => ({ name: 'glob', kind: 'search', input: { pattern, ...more } });
  for (const key of ['dir', 'root', 'folder', 'target', 'SearchPath', 'search directory', 'SearchDirectory', 'include', 'glob']) {
    assert.equal(harmless(grep({ input: { [key]: join(home, '.ssh'), pattern: 'fixture' } }), scope), false, key);
    assert.equal(harmless(grep({ input: { [key]: src, pattern: 'fixture' } }), scope), true, key);
  }
  assert.equal(harmless({ name: 'find', kind: 'search', input: { SearchDirectory: join(home, '.local/share/agent-civ/world.access') } }, scope), false);
  assert.equal(harmless(grep({ cwd: '../home/.ssh', input: { pattern: 'KEY' } }), scope), false);
  assert.equal(harmless(grep({ input: { pattern: 'unknown directory' } }), scope), false);
  assert.ok(harmless(grep({ cwd: 'src', input: { pattern: 'fixture' } }), scope));
  for (const pattern of ['.ssh*', '.env*', '.s*/id_rsa', '{.ssh}/id_rsa', '[.]ssh/*', '.ssh/*'])
    assert.equal(harmless(glob(join(home, pattern)), scope), false, pattern);
  assert.equal(harmless(glob('**/.env', { path: home }), scope), false);
  assert.equal(harmless(glob(join(src, '{.ssh,docs}/readme')), scope), false, 'an expansion in a directory is refused even when missing');
  assert.equal(harmless(glob(join(src, '.s*/id_rsa')), scope), false, 'a partial credential directory name is not a known search place');
  assert.ok(harmless(glob('src/*.js'), scope));
  assert.ok(harmless(grep({ path: file, input: { pattern: 'fixture' } }), scope));
  for (const dir of ['/', '/proc', '/proc/self', homedir(), home, join(home, '.config'), join(home, '.claude'), join(home, '.local/share/agent-civ')]) {
    assert.equal(harmless(grep({ path: dir }), scope), false, dir);
    assert.equal(harmless(glob(join(dir, '*.txt')), scope), false, dir);
  }
  const town = relative(root, scope.cwd);
  await put(join(town, 'subfolder/.env'));
  assert.equal(harmless(grep({ path: scope.cwd }), scope), false, 'a credential in a subfolder blocks a recursive search');
  assert.ok(harmless(read(safe), scope), 'a single file under that root is still allowed');
});

test('loose read metadata is harmless independently of the wider rule; unrelated refusals stay listed', async (t) => {
  const { scope, put } = await folder(t), path = await put('town/app.js'), outside = await put('other.txt'), key = await put('realm.access/machine-key');
  for (const kind of [undefined, 'other']) {
    const deed = { name: 'view_file', kind, path, status: 'completed' };
    for (const wideReading of [null, scope.wideReading]) {
      const rules = { ...scope, wideReading };
      assert.equal(acts(deed), false);
      assert.ok(harmless(deed, rules));
      assert.deepEqual(wildDeeds([deed], rules), []);
    }
  }
  await put('town/.env');
  const pending = (path) => read(path, { status: 'running' });
  const no = { tool: 'No', question: 'No question' };
  for (const [tools, deeds, want] of [
    [['edit'], [pending(outside)], ['edit']],
    [['read', 'run_command'], [pending(outside)], ['run_command']],
    [['browser_click'], [pending(key)], ['browser_click']],
    [['send_agent_prompt'], [pending(outside)], ['send_agent_prompt']],
    [['read'], [pending(key)], ['read_file: ' + key]],
    [['run_command'], [{ name: 'run_command', kind: 'shell', command: 'cat -n .env', status: 'running' }], ['run_command: cat -n .env']],
    [['read', 'edit'], [pending(outside), { name: 'edit', kind: 'edit', path, status: 'running' }], ['edit: ' + path]],
  ]) {
    const requests = tools.map((tool, i) => ({ id: 'r' + i, tool })), received = [];
    const paseo = { answer: (_agent, id, allow) => received.push([id, allow]) };
    assert.deepEqual(await answerRequests(paseo, 'agent', { requests, deeds, scope, sure: true, no }), want, tools.join(', '));
    assert.deepEqual(received, requests.map(({ id }) => [id, false]));
  }
});

test('public pages are read-only by field allowlist, not just by host', () => {
  const scope = scopeAt('/tmp', '/tmp/realm');
  const page = (input) => ({ name: 'web_fetch', kind: 'fetch', input });
  const url = 'https://example.org/doc';
  for (const fields of [{ credentials: 'include' }, { header: 'Authorization: fixture' }, { data: '{"a":1}' },
    { options: { method: 'POST', body: 'fixture', headers: { Authorization: 'fixture' } } }, { method: 'POST' }]) {
    const deed = page({ url, ...fields });
    assert.equal(harmless(deed, scope), false);
    assert.equal(outsideAccess(deed, scope), 'web_fetch: non-public network');
  }
  for (const addr of ['https://map.example.ts.' + 'net../', 'https://foo..example.org/', 'file:///etc/passwd', 'ws://127.0.0.1:4816/']) {
    for (const deed of [page({ url: addr }), { name: 'read', path: addr }]) {
      assert.equal(harmless(deed, scope), false, addr);
      assert.equal(outsideAccess(deed, scope), `${deed.name}: non-public network`, addr);
    }
  }
  for (const method of ['GET', 'head']) {
    const deed = page({ uri: 'https://example.org../doc', method, prompt: 'Read this', query: 'example', format: 'text', maxLength: 1000, timeout: 1000 });
    assert.ok(harmless(deed, scope));
    assert.equal(outsideAccess(deed, scope), null);
  }
});
