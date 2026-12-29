import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { hung } from './patience.mjs';
import { decide, enrich } from './permission.mjs';

const originalPath = process.env.PATH;
const ids = Array.from({ length: 10 }, (_, i) => `94dbe583-390e-45a1-9596-4bc52fc589e${i}`);
const [agentId, otherId] = ids;
const opaque = { id: 'req_1', tool: 'Bash' };
const detailed = { id: 'req_2', tool: 'Read', description: 'Read /example/README.md' };
let directory;

function agent(id, status = 'running') {
  return { id, status, title: 'Session', workspaceId: 'wks_example', parentId: null };
}

function setFixture(inspections, permitResult) {
  return writeFile(join(directory, 'responses.json'), JSON.stringify({ inspections, permitResult }));
}

async function events() {
  const contents = await readFile(join(directory, 'calls.jsonl'), 'utf8');
  return contents.split('\n').filter(Boolean).map(line => JSON.parse(line));
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'paseo-permission-test-'));
  await writeFile(join(directory, 'paseo'), `#!/usr/bin/env node
    const { appendFileSync, readFileSync } = require('node:fs');
    const { join } = require('node:path');
    const args = process.argv.slice(2);
    const fixture = JSON.parse(readFileSync(join(__dirname, 'responses.json'), 'utf8'));
    function record(event) {
      appendFileSync(join(__dirname, 'calls.jsonl'), JSON.stringify(event) + '\\n');
    }
    record({ args });
    if (args[0] === 'inspect' && args[1] === '--json' && args[2] === '--' && args.length === 4) {
      const id = args[3];
      const result = fixture.inspections[id];
      if (result === 'hung') {
        process.on('SIGTERM', () => {});
        setInterval(() => {}, 100);
      } else if (result === 'invalid') {
        console.log('not json');
      } else if (result === 'failed') {
        console.error('private CLI output');
        process.exitCode = 1;
      } else if (result) {
        // Starting a program can take longer than the delay, so nobody finishes before that many are there.
        const started = () => readFileSync(join(__dirname, 'calls.jsonl'), 'utf8').split('"args"').length - 1;
        while (started() < (result.together ?? 0)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
        setTimeout(() => {
          record({ finished: id });
          console.log(JSON.stringify({ Id: result.id ?? id, PendingPermissions: result.pending }));
        }, result.delay ?? 0);
      } else {
        process.exitCode = 1;
      }
    } else if (args[0] === 'permit' && ['allow', 'deny'].includes(args[1])
        && args[2] === '--json' && args[3] === '--' && args.length === 6) {
      const [agentId, requestId] = args.slice(4);
      console.log(JSON.stringify(fixture.permitResult ?? [{
        agentId, requestId, result: args[1] === 'allow' ? 'allowed' : 'denied',
      }]));
    } else {
      process.exitCode = 1;
    }
  `, { mode: 0o700 });
  process.env.PATH = [directory, originalPath].filter(Boolean).join(delimiter);
});

beforeEach(async () => {
  hung.clear();
  await writeFile(join(directory, 'calls.jsonl'), '');
});

after(async () => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('enriches running agents from scoped inspect and preserves roster order and fields', async () => {
  await setFixture({
    [agentId]: { pending: [opaque, detailed, { id: 'req_placeholder', tool: 'Read', description: '-' }, null] },
    [otherId]: { pending: [] },
  });
  const rows = [agent(agentId), agent(ids[2], 'idle'), agent(otherId)];
  assert.deepEqual(await enrich(rows), [
    { ...rows[0], permissions: [
      { ...opaque, description: null },
      detailed,
      { id: 'req_placeholder', tool: 'Read', description: null },
    ] },
    { ...rows[1], permissions: [] },
    { ...rows[2], permissions: [] },
  ]);
  assert.equal(Object.hasOwn(rows[0], 'permissions'), false);
  const calls = (await events()).filter(event => event.args).map(event => event.args);
  assert.deepEqual(calls.map(args => args.join(' ')).sort(), [agentId, otherId].map(
    id => `inspect --json -- ${id}`,
  ));
});

test('caps inspect concurrency across overlapping rosters', async () => {
  await setFixture(Object.fromEntries(ids.map(id => [id, { pending: [], delay: 150, together: 4 }])));
  const result = await Promise.all([enrich(ids.slice(0, 5).map(id => agent(id))), enrich(
    ids.slice(5).map(id => agent(id)),
  )]);
  assert.equal(result.flat().length, ids.length);
  let active = 0;
  let peak = 0;
  let calls = 0;
  for (const event of await events()) {
    if (event.args) {
      calls++;
      peak = Math.max(peak, ++active);
    } else {
      active--;
    }
  }
  assert.equal(calls, ids.length);
  assert.equal(active, 0);
  assert.equal(peak, 4);
});

test('isolates failed, mismatched and hung inspections', async () => {
  hung.add(agentId);
  await setFixture({
    [agentId]: 'hung',
    [otherId]: 'invalid',
    [ids[2]]: 'failed',
    [ids[3]]: { id: agentId, pending: [opaque] },
    [ids[4]]: { pending: [detailed] },
  });
  const rows = ids.slice(0, 5).map(id => agent(id));
  assert.deepEqual(await enrich(rows), rows.map((row, i) => ({
    ...row, permissions: i === 4 ? [detailed] : [],
  })));
});

test('allows an exact pending request with a description and denies one without details', async () => {
  await setFixture({ [agentId]: { pending: [opaque, detailed] } });
  assert.deepEqual(await decide(agentId, detailed.id, true, detailed), {
    agentId, requestId: detailed.id, result: 'allowed',
  });
  assert.deepEqual(await decide(agentId, opaque.id, false), {
    agentId, requestId: opaque.id, result: 'denied',
  });
  assert.deepEqual((await events()).filter(event => event.args).map(event => event.args), [
    ['inspect', '--json', '--', agentId],
    ['permit', 'allow', '--json', '--', agentId, detailed.id],
    ['inspect', '--json', '--', agentId],
    ['permit', 'deny', '--json', '--', agentId, opaque.id],
  ]);
});

test('rechecks details and rejects stale, ambiguous, or opaque decisions before replying', async () => {
  await setFixture({ [agentId]: { pending: [detailed] } });
  await enrich([agent(agentId)]);
  await setFixture({
    [agentId]: { pending: [opaque, { ...opaque, id: detailed.id }, { ...detailed, id: 'req_10' }] },
  });
  await assert.rejects(decide(agentId, detailed.id, true), /details are unavailable/);
  await assert.rejects(decide(agentId, 'req_3', false), /no longer pending/);
  await assert.rejects(decide(agentId, 'req', false), /ID is ambiguous/);
  await assert.rejects(decide(agentId, opaque.id, false), /ID is ambiguous/);
  assert.ok((await events()).filter(event => event.args).every(event => event.args[0] === 'inspect'));
});

test('allows nothing that is not what the player saw, and still denies it', async () => {
  await setFixture({ [agentId]: { pending: [detailed] } });
  for (const shown of [undefined, { ...detailed, description: 'Read /example' }, { ...detailed, tool: 'Bash' }]) {
    await assert.rejects(decide(agentId, detailed.id, true, shown), { message: /has changed/, sure: true });
  }
  assert.ok((await events()).filter(event => event.args).every(event => event.args[0] === 'inspect'));
  assert.equal((await decide(agentId, detailed.id, false)).result, 'denied');
});

test('rejects invalid decision inputs without starting paseo', async () => {
  await assert.rejects(decide(agentId.slice(0, 7), opaque.id, false), TypeError);
  await assert.rejects(decide(agentId, '--all', false), TypeError);
  await assert.rejects(decide(agentId, '', false), TypeError);
  await assert.rejects(decide(agentId, opaque.id, 'false'), TypeError);
  assert.deepEqual(await events(), []);
});

test('reports an unconfirmed decision when the CLI returns a mismatched reply', async () => {
  await setFixture({ [agentId]: { pending: [opaque] } }, [{
    agentId: otherId, requestId: opaque.id, result: 'denied',
  }]);
  await assert.rejects(decide(agentId, opaque.id, false), /Unexpected JSON response from paseo permit deny/);
});
