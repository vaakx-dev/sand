import type { AppCall, AppOutput, AppSetup, Usage } from '@sand/accounts/contract'
import type { Json } from '@sand/app-plan'
import type { StopReason } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AcpClient, startAcp } from '../src/acp'
import { createAcpPool } from '../src/pool'
import { openSession } from '../src/session'

interface StdioServer {
  name: string
  command: string
  args: string[]
  env: Array<{ name: string; value: string }>
}

interface FakeProcess {
  pid: number
  closed: boolean
  requests: Array<{ method: string; params: Json }>
  serversBySession: Map<string, StdioServer>
  notify(method: string, params: Json): void
  request(method: string, params: Json): Promise<unknown>
  crash(error: Error): void
}

const media: Media = {
  put: () => ({ hash: '', size: 0, mediaType: '' }),
  putFile: async () => ({ hash: '', size: 0, mediaType: '' }),
  path: () => '',
  data: () => undefined,
  exclude: () => {},
  include: () => {},
  inUse: () => () => {},
}

const mcpChild = ({ command, args, env }: StdioServer) => {
  const child = Bun.spawn([command, ...args], {
    env: { ...process.env, ...Object.fromEntries(env.map(({ name, value }) => [name, value])) },
    stdin: 'pipe',
    stdout: 'pipe',
  })
  const decoder = new TextDecoder()
  let buffer = ''
  const waiting = new Map<number, (reply: Json) => void>()
  let count = 0
  void (async () => {
    for await (const chunk of child.stdout) {
      buffer += decoder.decode(chunk, { stream: true })
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const reply = JSON.parse(buffer.slice(0, at)) as Json
        waiting.get(Number(reply.id))?.(reply)
        buffer = buffer.slice(at + 1)
      }
    }
  })()
  const request = (method: string, params: Json = {}) =>
    new Promise<Json>(resolve => {
      const id = ++count
      waiting.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      void child.stdin.flush()
    })
  return { request, close: () => child.kill() }
}

function fakeConnector() {
  const processes: FakeProcess[] = []
  const bridges: Array<ReturnType<typeof mcpChild>> = []
  let nextSession = 0

  const connect: typeof startAcp = async options => {
    const pid = 1000 + processes.length
    const requests: Array<{ method: string; params: Json }> = []
    const serversBySession = new Map<string, StdioServer>()
    const proc: FakeProcess = {
      pid,
      closed: false,
      requests,
      serversBySession,
      notify: (method, params) => options.onNotify?.(method, params),
      request: (method, params) => options.onRequest?.(method, params) ?? Promise.resolve({}),
      crash: error => options.onExit?.(error),
    }
    processes.push(proc)
    const client: AcpClient = {
      pid,
      init: {},
      async request(method, params = {}) {
        requests.push({ method, params })
        if (method === 'session/new' || method === 'session/resume') {
          const sessionId = typeof params.sessionId === 'string' ? params.sessionId : `sid-${++nextSession}`
          const [server] = (params.mcpServers as StdioServer[] | undefined) ?? []
          if (server) {
            serversBySession.set(sessionId, server)
            const child = mcpChild(server)
            bridges.push(child)
            await child.request('initialize', { protocolVersion: '2025-06-18' })
            await child.request('tools/list')
          }
          return { sessionId }
        }
        return {}
      },
      notify() {},
      async close() {
        proc.closed = true
      },
    }
    return client
  }

  return {
    connect,
    processes,
    cleanup: () => bridges.forEach(b => b.close()),
  }
}

function recorder() {
  const texts: string[] = []
  const exits: Error[] = []
  const calls: AppCall[] = []
  const output: AppOutput = {
    text: chunk => texts.push(chunk),
    thinking() {},
    call: call => calls.push(call),
    pause() {},
    usage(_u: Partial<Usage>) {},
    context() {},
    finish(_reason?: StopReason) {},
    fail() {},
    exit: error => exits.push(error),
  }
  return { output, texts, exits, calls }
}

const setup = (cwd: string): AppSetup => ({
  model: 'gemini-4-neon',
  cwd,
  system: '',
  persist: true,
  tools: [{ name: 'read', description: 'read file', inputSchema: { type: 'object' } }],
})

const permissionOptions = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
]

let workspace: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'sand-agy-pool-'))
})

afterEach(() => rm(workspace, { recursive: true, force: true }))

test('shared pool assigns unique per-session MCP names, isolates permissions, and routes updates by sessionId', async () => {
  const { connect, processes, cleanup } = fakeConnector()
  const pool = createAcpPool(connect, { idleMs: 20 })
  const recA = recorder()
  const recB = recorder()

  try {
    const a = await openSession(setup('/work/a'), recA.output, { media, workspace, report() {}, connect, pool })
    const b = await openSession(setup('/work/b'), recB.output, { media, workspace, report() {}, connect, pool })

    expect(processes).toHaveLength(1)
    expect(a.pid).toBeUndefined()
    expect(b.pid).toBeUndefined()

    const proc = processes[0]!
    const serverA = proc.serversBySession.get(a.id!)!
    const serverB = proc.serversBySession.get(b.id!)!
    expect(serverA.name).toMatch(/^sand_[0-9a-f]{8}$/)
    expect(serverB.name).toMatch(/^sand_[0-9a-f]{8}$/)
    expect(serverA.name).not.toBe(serverB.name)

    const aOwn = await proc.request('session/request_permission', {
      sessionId: a.id,
      toolCall: { name: `mcp_${serverA.name}_read` },
      options: permissionOptions,
    })
    const aCross = await proc.request('session/request_permission', {
      sessionId: a.id,
      toolCall: { name: `mcp_${serverB.name}_read` },
      options: permissionOptions,
    })
    const bOwn = await proc.request('session/request_permission', {
      sessionId: b.id,
      toolCall: { name: `mcp_${serverB.name}_read` },
      options: permissionOptions,
    })
    const bCross = await proc.request('session/request_permission', {
      sessionId: b.id,
      toolCall: { name: `mcp_${serverA.name}_read` },
      options: permissionOptions,
    })

    expect(aOwn).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
    expect(aCross).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })
    expect(bOwn).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
    expect(bCross).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })

    proc.notify('session/update', { sessionId: a.id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello-a' } } })
    proc.notify('session/update', { sessionId: b.id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello-b' } } })

    expect(recA.texts).toEqual(['hello-a'])
    expect(recB.texts).toEqual(['hello-b'])

    await a.close()
    expect(proc.closed).toBe(false)

    await b.close()
    await Bun.sleep(40)
    expect(proc.closed).toBe(true)
  } finally {
    await pool.close()
    cleanup()
  }
})

test('shared pool notifies all active sessions on crash and spawns a fresh process afterward', async () => {
  const { connect, processes, cleanup } = fakeConnector()
  const pool = createAcpPool(connect, { idleMs: 20 })
  const recA = recorder()
  const recB = recorder()
  const recC = recorder()

  try {
    await openSession(setup('/work/a'), recA.output, { media, workspace, report() {}, connect, pool })
    await openSession(setup('/work/b'), recB.output, { media, workspace, report() {}, connect, pool })

    processes[0]!.crash(new Error('agy crashed'))
    expect(recA.exits.map(e => e.message)).toEqual(['agy crashed'])
    expect(recB.exits.map(e => e.message)).toEqual(['agy crashed'])

    const c = await openSession(setup('/work/c'), recC.output, { media, workspace, report() {}, connect, pool })
    expect(processes).toHaveLength(2)
    await c.close()
  } finally {
    await pool.close()
    cleanup()
  }
})
