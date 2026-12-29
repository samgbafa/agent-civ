import { execFile } from 'node:child_process'

const profile = 'agent-civ'
const space = 'applications'
const appId = 'xyz.tinycloud.tinyapps.agent-civ'
const discoveryKey = 'xyz.tinycloud.tinyapps.catalog/agent-civ/entry'
const prefix = `${appId}/goal/`
const configuredCli = process.env.TC_BIN
const cli = configuredCli?.endsWith('/tc') ? `${configuredCli.slice(0, -2)}tinycloud` : configuredCli || 'tinycloud'

function goalKey(workspaceId) {
  if (typeof workspaceId !== 'string' || !workspaceId || !workspaceId.isWellFormed()) {
    throw new TypeError('workspaceId must be a non-empty, well-formed string')
  }
  return prefix + Buffer.from(workspaceId).toString('hex')
}

function runKv(operation, key, input) {
  const flag = operation === 'put' ? '--stdin' : '--raw'
  const args = ['--profile', profile, '--json', '--no-diagnostic-logs', '--no-replication', 'kv', operation, key, '--space', space, flag]

  return new Promise((resolve, reject) => {
    const child = execFile(cli, args, { timeout: 20_000 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout)

      let cliCode
      try {
        cliCode = JSON.parse(stderr)?.error?.code
      } catch {
        // CLI startup and transport errors may have no JSON output.
      }
      if (operation === 'get' && error.code === 4 && ['NOT_FOUND', 'KV_NOT_FOUND'].includes(cliCode)) {
        return resolve(null)
      }

      let reason
      if (error.code === 'ENOENT') reason = 'the tinycloud CLI was not found on PATH'
      else if (error.killed) reason = 'the CLI timed out'
      else if (error.code === 3 || cliCode === 'PROFILE_NOT_FOUND') reason = `the ${profile} CLI profile needs an active owner-authorized session`
      else if (error.code === 5) reason = `the ${profile} CLI profile needs ${operation} access to ${space}/${key}`
      else reason = typeof cliCode === 'string' && /^[A-Z0-9_]+$/.test(cliCode)
        ? cliCode
        : 'the CLI command failed'

      reject(new Error(`TinyCloud ${operation} failed: ${reason}`))
    })

    // The CLI can exit before reading stdin. Its callback handles that failure.
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

async function readRecord(key) {
  const stored = await runKv('get', key)
  if (stored === null) return null
  let record
  try {
    record = JSON.parse(stored)
  } catch {
    throw new Error(`TinyCloud returned invalid JSON for ${key}`)
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`TinyCloud returned an invalid record for ${key}`)
  }
  return record
}

async function verifyDiscovery() {
  const entry = await readRecord(discoveryKey)
  if (entry?.v !== 1 || entry.app !== profile || entry.id !== appId || typeof entry.title !== 'string') {
    throw new Error('Agent Civ needs a valid TinyCloud discovery entry')
  }
}

export async function saveGoal({ workspaceId, goal, createdAt }) {
  const key = goalKey(workspaceId)
  if (typeof goal !== 'string' || typeof createdAt !== 'string') {
    throw new TypeError('goal and createdAt must be strings')
  }
  await verifyDiscovery()
  const record = { v: 1, at: createdAt, data: { workspace_id: workspaceId, goal }, by: profile }
  await runKv('put', key, JSON.stringify(record))
}

export async function getGoal(workspaceId) {
  const key = goalKey(workspaceId)
  await verifyDiscovery()
  const record = await readRecord(key)
  if (record === null) return null
  if (record.v !== 1 || record.data?.workspace_id !== workspaceId || typeof record.data.goal !== 'string' || typeof record.at !== 'string') {
    throw new Error('TinyCloud returned an invalid goal record')
  }
  return { goal: record.data.goal, createdAt: record.at, workspaceId }
}
