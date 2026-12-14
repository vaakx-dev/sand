import type { AppOutput, AppSetup, Usage } from '@sand/accounts/contract'
import type { Json } from '@sand/app-plan'
import type { StopReason } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import type { AcpClient, startAcp } from '../src/acp'
import { createAcpPool, type AcpLease } from '../src/pool'
import { openSession } from '../src/session'

const FOLDERS = ['/work/a', '/work/b'] as const
const AGENTS = ['sand', 'sand-aside'] as const
const SEED = 20260417

let workspace: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'sand-agy-prop-'))
})

afterEach(() => rm(workspace, { recursive: true, force: true }))

interface StubProcess {
  id: number
  key: string
  closed: boolean
  notify(method: string, params: Json): void
  request(method: string, params: Json): Promise<unknown>
  crash(error: Error): void
}

interface PoolKeySpec {
  folder: string
  agent?: string
}

type PoolAction =
  | { kind: 'acquire'; key: PoolKeySpec; failConnect: boolean }
  | { kind: 'bind'; slot: number }
  | { kind: 'notify'; slot: number; text: string }
  | { kind: 'request'; slot: number; value: string }
  | { kind: 'release'; slot: number }
  | { kind: 'crash'; key: PoolKeySpec }

interface TrackedLease {
  id: number
  key: string
  process: StubProcess
  lease: AcpLease
  sessionId?: string
  released: boolean
  exits: number
  notifications: string[]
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

function keyString({ folder, agent }: PoolKeySpec): string {
  return JSON.stringify([folder, agent ?? ''])
}

function poolKeyArb(): fc.Arbitrary<PoolKeySpec> {
  return fc.record({
    folder: fc.constantFrom(...FOLDERS),
    agent: fc.constantFrom(...AGENTS),
  })
}

function poolActionArb(): fc.Arbitrary<PoolAction> {
  return fc.oneof(
    fc.record({ kind: fc.constant('acquire' as const), key: poolKeyArb(), failConnect: fc.boolean() }),
    fc.record({ kind: fc.constant('bind' as const), slot: fc.integer({ min: 0, max: 12 }) }),
    fc.record({ kind: fc.constant('notify' as const), slot: fc.integer({ min: 0, max: 12 }), text: fc.constantFrom('a', 'b', 'c') }),
    fc.record({ kind: fc.constant('request' as const), slot: fc.integer({ min: 0, max: 12 }), value: fc.constantFrom('ok', 'yes') }),
    fc.record({ kind: fc.constant('release' as const), slot: fc.integer({ min: 0, max: 12 }) }),
    fc.record({ kind: fc.constant('crash' as const), key: poolKeyArb() }),
  )
}

test('shared ACP pool preserves refcounts, demux isolation, crash eviction, and zero leaked processes', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(poolActionArb(), { minLength: 8, maxLength: 45 }), async actions => {
      const processes: StubProcess[] = []
      const liveByKey = new Map<string, StubProcess>()
      const leases: TrackedLease[] = []
      let failNext = false
      let nextLeaseId = 0

      const connect: typeof startAcp = async options => {
        if (failNext) {
          failNext = false
          throw new Error('connect failed')
        }
        const id = processes.length + 1
        const key = JSON.stringify([options.folder ?? '', options.agent ?? ''])
        const proc: StubProcess = {
          id,
          key,
          closed: false,
          notify: (method, params) => options.onNotify?.(method, params),
          request: (method, params) => options.onRequest?.(method, params) ?? Promise.resolve({}),
          crash: error => options.onExit?.(error),
        }
        processes.push(proc)
        liveByKey.set(key, proc)
        const client: AcpClient = {
          pid: 2000 + id,
          init: {},
          async request() {
            return {}
          },
          notify() {},
          async close() {
            proc.closed = true
            if (liveByKey.get(key) === proc) liveByKey.delete(key)
          },
        }
        return client
      }

      const pool = createAcpPool(connect, { idleMs: 0 })

      try {
        for (const action of actions) {
          if (action.kind === 'acquire') {
            const key = keyString(action.key)
            const hasLive = liveByKey.has(key)
            failNext = !hasLive && action.failConnect
            if (failNext) {
              await expect(pool.acquire({ folder: action.key.folder, agent: action.key.agent, cwd: action.key.folder })).rejects.toThrow('connect failed')
              expect(liveByKey.has(key)).toBe(false)
            } else {
              const lease = await pool.acquire({ folder: action.key.folder, agent: action.key.agent, cwd: action.key.folder })
              const proc = liveByKey.get(key)!
              expect(proc).toBeDefined()
              expect(proc.closed).toBe(false)
              leases.push({
                id: ++nextLeaseId,
                key,
                process: proc,
                lease,
                released: false,
                exits: 0,
                notifications: [],
              })
            }
          } else if (action.kind === 'bind') {
            const tracked = leases[action.slot % Math.max(1, leases.length)]
            if (!tracked || tracked.released || tracked.process.closed) continue
            const sessionId = `sid-${tracked.id}`
            tracked.sessionId = sessionId
            tracked.lease.bind(sessionId, {
              onNotify(_method, params) {
                tracked.notifications.push(String(params.payload))
              },
              async onRequest(_method, params) {
                return { owner: sessionId, value: params.value }
              },
              onExit() {
                tracked.exits += 1
              },
            })
          } else if (action.kind === 'notify') {
            const tracked = leases[action.slot % Math.max(1, leases.length)]
            if (!tracked || tracked.released || !tracked.sessionId || tracked.process.closed) continue
            const before = leases.map(item => item.notifications.length)
            tracked.process.notify('session/update', { sessionId: tracked.sessionId, payload: action.text })
            for (let index = 0; index < leases.length; index++) {
              const expectedCount = leases[index] === tracked ? before[index]! + 1 : before[index]!
              expect(leases[index]!.notifications.length).toBe(expectedCount)
            }
          } else if (action.kind === 'request') {
            const tracked = leases[action.slot % Math.max(1, leases.length)]
            if (!tracked || tracked.released || !tracked.sessionId || tracked.process.closed) continue
            const reply = await tracked.process.request('session/request_permission', { sessionId: tracked.sessionId, value: action.value })
            expect(reply).toEqual({ owner: tracked.sessionId, value: action.value })
          } else if (action.kind === 'release') {
            const tracked = leases[action.slot % Math.max(1, leases.length)]
            if (!tracked) continue
            await tracked.lease.release()
            tracked.released = true
            await tracked.lease.release()
            const remaining = leases.filter(item => item.process === tracked.process && !item.released)
            if (remaining.length === 0) {
              expect(tracked.process.closed || liveByKey.get(tracked.key) !== tracked.process).toBe(true)
            } else if (!tracked.process.closed) {
              expect(liveByKey.get(tracked.key)).toBe(tracked.process)
            }
          } else if (action.kind === 'crash') {
            const key = keyString(action.key)
            const proc = liveByKey.get(key)
            if (!proc) continue
            const boundOnProc = leases.filter(item => item.process === proc && !item.released && item.sessionId !== undefined)
            const others = leases.filter(item => item.process !== proc)
            const otherExitsBefore = others.map(item => item.exits)
            liveByKey.delete(key)
            proc.closed = true
            proc.crash(new Error('boom'))
            for (const item of boundOnProc) expect(item.exits).toBe(1)
            for (let index = 0; index < others.length; index++) expect(others[index]!.exits).toBe(otherExitsBefore[index]!)
          }
        }
      } finally {
        await pool.close()
      }

      for (const proc of processes) expect(proc.closed).toBe(true)
      expect(liveByKey.size).toBe(0)
    }),
    { numRuns: 50, seed: SEED },
  )
})

interface StdioServer {
  name: string
  env: Array<{ name: string; value: string }>
}

function attachInProcessBridge(server: StdioServer) {
  const env = Object.fromEntries(server.env.map(({ name, value }) => [name, value]))
  const url = env.SAND_MCP_URL!
  const headers = { authorization: `Bearer ${env.SAND_MCP_TOKEN!}` }
  const controller = new AbortController()
  void fetch(url, { method: 'GET', headers, signal: controller.signal })
    .then(async response => {
      const reader = response.body?.getReader()
      if (!reader) return
      while (!(await reader.read()).done) {}
    })
    .catch(() => undefined)
  const ready = fetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  }).then(async response => {
    await response.json()
    await Bun.sleep(5)
  })
  return {
    ready,
    close: () => controller.abort(),
  }
}

function outputRecorder() {
  const texts: string[] = []
  const output: AppOutput = {
    text: chunk => texts.push(chunk),
    thinking() {},
    call() {},
    pause() {},
    usage(_usage: Partial<Usage>) {},
    context() {},
    finish(_reason?: StopReason) {},
    fail() {},
    exit() {},
  }
  return { output, texts }
}

const PERMISSION_OPTIONS = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
]

test('concurrent openSession calls on a shared pool isolate MCP server names, permissions, and notifications', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.uniqueArray(fc.constantFrom('read', 'write', 'shell', 'grep'), { minLength: 1, maxLength: 3 }), { minLength: 2, maxLength: 4 }),
      async toolSets => {
        const bridges: Array<{ close(): void }> = []
        const serversBySession = new Map<string, StdioServer>()
        let processCount = 0
        let processClosed = false
        let nextSid = 0
        let notifyHost: ((method: string, params: Json) => void) | undefined
        let requestHost: ((method: string, params: Json) => Promise<unknown>) | undefined

        const connect: typeof startAcp = async options => {
          processCount += 1
          notifyHost = options.onNotify
          requestHost = options.onRequest
          return {
            pid: 3000 + processCount,
            init: {},
            async request(method, params = {}) {
              if (method === 'session/new') {
                const sessionId = `sid-${++nextSid}`
                const [server] = (params.mcpServers as StdioServer[] | undefined) ?? []
                if (server) {
                  serversBySession.set(sessionId, server)
                  const attached = attachInProcessBridge(server)
                  bridges.push(attached)
                  await attached.ready
                }
                return { sessionId }
              }
              return {}
            },
            notify() {},
            async close() {
              processClosed = true
            },
          }
        }

        const pool = createAcpPool(connect, { idleMs: 0 })
        const recorders = toolSets.map(() => outputRecorder())
        const opened: Array<Awaited<ReturnType<typeof openSession>>> = []

        try {
          const sessions = await Promise.all(
            toolSets.map((tools, index) => {
              const setup: AppSetup = {
                model: 'gemini-4-neon',
                cwd: `/work/${index}`,
                system: '',
                persist: true,
                tools: tools.map(name => ({ name, description: name, inputSchema: { type: 'object' } })),
              }
              return openSession(setup, recorders[index]!.output, { media, workspace, report() {}, connect, pool })
            }),
          )
          opened.push(...sessions)

          expect(processCount).toBe(1)
          const serverNames = sessions.map(session => serversBySession.get(session.id!)!.name)
          expect(new Set(serverNames).size).toBe(sessions.length)

          for (let index = 0; index < sessions.length; index++) {
            const session = sessions[index]!
            const ownServer = serverNames[index]!
            const otherServer = serverNames[(index + 1) % sessions.length]!
            const ownTool = toolSets[index]![0]!

            const ownReply = await requestHost!('session/request_permission', {
              sessionId: session.id,
              toolCall: { name: `mcp_${ownServer}_${ownTool}` },
              options: PERMISSION_OPTIONS,
            })
            expect(ownReply).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })

            const crossReply = await requestHost!('session/request_permission', {
              sessionId: session.id,
              toolCall: { name: `mcp_${otherServer}_${ownTool}` },
              options: PERMISSION_OPTIONS,
            })
            expect(crossReply).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })

            const builtinReply = await requestHost!('session/request_permission', {
              sessionId: session.id,
              toolCall: { name: 'run_command' },
              options: PERMISSION_OPTIONS,
            })
            expect(builtinReply).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })

            notifyHost!('session/update', {
              sessionId: session.id,
              update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `msg-${index}` } },
            })
          }

          for (let index = 0; index < sessions.length; index++) {
            expect(recorders[index]!.texts).toEqual([`msg-${index}`])
          }

          for (const session of opened) await session.close()
          expect(processClosed).toBe(true)
        } finally {
          await pool.close()
          for (const bridge of bridges) bridge.close()
        }
      },
    ),
    { numRuns: 15, seed: SEED },
  )
})
