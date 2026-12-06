import { type AppOutput, type ToolSpec } from '@sand/accounts/contract'
import type { Json } from '@sand/app-plan'
import type { Media } from '@sand/media/contract'
import { expect, test } from 'bun:test'
import type { AcpClient, startAcp } from '../src/acp'
import { createAcpPool } from '../src/pool'
import { openSession } from '../src/session'

const media: Media = { put: () => ({ hash: '', size: 0, mediaType: '' }), path: () => '', data: () => undefined, exclude: () => {}, include: () => {}, inUse: () => () => {} }

const permissionOptions = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
]

function createHarness() {
  let nextPid = 100
  let nextSession = 1
  const closedPids: number[] = []
  const closedSessions: string[] = []
  const spawned: Array<{
    pid: number
    folder?: string
    agent?: string
    onNotify: (method: string, params: Json) => void
    onRequest: (method: string, params: Json) => Promise<unknown>
    onExit: (error: Error) => void
  }> = []

  const attachBridge = async (servers: unknown) => {
    if (!Array.isArray(servers) || !servers.length) return
    const env = (servers[0] as { env?: Array<{ name: string; value: string }> }).env ?? []
    const url = env.find(entry => entry.name === 'SAND_MCP_URL')?.value
    const token = env.find(entry => entry.name === 'SAND_MCP_TOKEN')?.value
    if (!url || !token) return
    const headers = { authorization: `Bearer ${token}` }
    void fetch(url, { headers }).catch(() => {})
    await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
  }

  const connect: typeof startAcp = async options => {
    const pid = nextPid++
    const record = {
      pid,
      folder: options.folder,
      agent: options.agent,
      onNotify: options.onNotify ?? (() => {}),
      onRequest: options.onRequest ?? (async () => ({})),
      onExit: options.onExit ?? (() => {}),
    }
    spawned.push(record)
    const client: AcpClient = {
      pid,
      init: {},
      async request(method, params = {}) {
        if (method === 'session/new') {
          await attachBridge(params.mcpServers)
          return { sessionId: `s-${nextSession++}` }
        }
        if (method === 'session/close') {
          closedSessions.push(String(params.sessionId ?? ''))
          return {}
        }
        return { stopReason: 'end_turn' }
      },
      notify() {},
      async close() {
        closedPids.push(pid)
      },
    }
    return client
  }

  return { connect, spawned, closedPids, closedSessions }
}

function capture() {
  const texts: string[] = []
  const exits: Error[] = []
  const output: AppOutput = {
    text: chunk => {
      texts.push(chunk)
    },
    thinking() {},
    call() {},
    usage() {},
    context() {},
    pause() {},
    finish() {},
    fail() {},
    exit: error => {
      exits.push(error)
    },
  }
  return { output, texts, exits }
}

function setupOf(tools: ToolSpec[] = []) {
  return { cwd: process.cwd(), model: 'gemini', system: '', tools, persist: true }
}

test('shares one agy acp process per (folder, agent), demuxes updates and permissions, and keeps it alive until idle grace expires', async () => {
  const harness = createHarness()
  const pool = createAcpPool(harness.connect, { idleMs: 40 })
  const seenA = capture()
  const seenB = capture()
  const readTool: ToolSpec[] = [{ name: 'read', description: 'Read', inputSchema: { type: 'object' } }]

  const sessionA = await openSession(setupOf(readTool), seenA.output, { media, asides: '', folder: '/acct', report() {}, connect: harness.connect, pool })
  const sessionB = await openSession(setupOf(readTool), seenB.output, { media, asides: '', folder: '/acct', report() {}, connect: harness.connect, pool })

  expect(harness.spawned).toHaveLength(1)
  expect(sessionA.pid).toBeUndefined()
  expect(sessionB.pid).toBeUndefined()

  const proc = harness.spawned[0]!
  proc.onNotify('session/update', { sessionId: sessionA.id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'from-A' } } })
  proc.onNotify('session/update', { sessionId: sessionB.id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'from-B' } } })
  expect(seenA.texts).toEqual(['from-A'])
  expect(seenB.texts).toEqual(['from-B'])

  expect(await proc.onRequest('session/request_permission', { sessionId: sessionA.id, toolCall: { name: 'mcp_sand_read' }, options: permissionOptions })).toEqual({
    outcome: { outcome: 'selected', optionId: 'allow' },
  })
  expect(await proc.onRequest('session/request_permission', { sessionId: sessionB.id, toolCall: { name: 'mcp_sand_9c498897_read' }, options: permissionOptions })).toEqual({
    outcome: { outcome: 'selected', optionId: 'allow' },
  })
  expect(await proc.onRequest('session/request_permission', { sessionId: sessionB.id, toolCall: { name: 'read_file' }, options: permissionOptions })).toEqual({
    outcome: { outcome: 'selected', optionId: 'deny' },
  })

  await sessionA.close()
  expect(harness.closedSessions).toEqual([sessionA.id!])
  expect(harness.closedPids).toEqual([])

  await sessionB.close()
  expect(harness.closedSessions).toEqual([sessionA.id!, sessionB.id!])
  expect(harness.closedPids).toEqual([])

  const sessionC = await openSession(setupOf(), capture().output, { media, asides: '', folder: '/acct', report() {}, connect: harness.connect, pool })
  expect(harness.spawned).toHaveLength(1)
  await sessionC.close()

  await Bun.sleep(80)
  expect(harness.closedPids).toEqual([proc.pid])
})

test('separates processes by (folder, agent) and notifies all active sessions on unexpected exit', async () => {
  const harness = createHarness()
  const pool = createAcpPool(harness.connect, { idleMs: 1_000 })
  const seenA = capture()
  const seenB = capture()
  const seenAside = capture()

  await openSession(setupOf(), seenA.output, { media, asides: '', folder: '/acct', report() {}, connect: harness.connect, pool })
  await openSession(setupOf(), seenB.output, { media, asides: '', folder: '/acct', report() {}, connect: harness.connect, pool })
  await openSession(setupOf(), seenAside.output, { media, asides: '', folder: '/acct', agent: 'aside', report() {}, connect: harness.connect, pool })

  expect(harness.spawned).toHaveLength(2)

  const crash = new Error('agy exited')
  harness.spawned[0]!.onExit(crash)
  expect(seenA.exits).toEqual([crash])
  expect(seenB.exits).toEqual([crash])
  expect(seenAside.exits).toEqual([])

  await openSession(setupOf(), capture().output, { media, asides: '', folder: '/acct', report() {}, connect: harness.connect, pool })
  expect(harness.spawned).toHaveLength(3)

  await pool.close()
  expect(harness.closedPids).toEqual([harness.spawned[1]!.pid, harness.spawned[2]!.pid])
})
