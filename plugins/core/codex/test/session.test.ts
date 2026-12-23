import { type AppOutput, type ContextReport, ProviderTrouble, type ToolSpec, type Usage, UsageLimited } from '@sand/accounts/contract'
import type { Media } from '@sand/media/contract'
import { expect, test } from 'bun:test'
import type { Json } from '@sand/app-plan'
import { sandArgs } from '../src/server/args'
import { type Pool, serverPool } from '../src/server/pool'
import type { ServerHandlers } from '../src/server/server'
import { openSession } from '../src/session/session'

interface Sent {
  method: string
  params: Json
}

const media: Media = { put: () => ({ hash: '', size: 0, mediaType: '' }), putFile: async () => ({ hash: '', size: 0, mediaType: '' }), path: () => '', data: () => undefined, exclude: () => {}, include: () => {}, inUse: () => () => {} }

const schema = { type: 'object' }

const fakePool = () => {
  const servers: ServerHandlers[] = []
  const sent: Sent[] = []
  const pool: Pool = {
    request: async () => ({}),
    async open(handlers) {
      servers.push(handlers)
      return {
        pid: 1,
        async request(method: string, params: Json = {}) {
          sent.push({ method, params })
          return method === 'thread/start' ? { thread: { id: 'codex-thread' } } : {}
        },
        close: async () => {},
      }
    },
    listen: () => () => true,
    close() {},
  }
  const notify = (method: string, params: Json) => servers.forEach(server => server.notify(method, params))
  return { pool, notify, sent }
}

const recorder = () => {
  const seen = { contexts: [] as ContextReport[], usage: [] as Partial<Usage>[], failed: [] as unknown[] }
  const output: AppOutput = {
    text() {},
    thinking() {},
    call() {},
    usage: usage => void seen.usage.push(usage),
    context: report => void seen.contexts.push(report),
    pause() {},
    finish() {},
    fail: error => void seen.failed.push(error),
    exit() {},
  }
  return { seen, output }
}

const opened = async (tools: ToolSpec[] = []) => {
  const { pool, notify, sent } = fakePool()
  const { seen, output } = recorder()
  const session = await openSession({ pool, media, report() {} }, { model: 'gpt-test', system: '', tools, cwd: '/work', persist: false }, output)
  return { session, notify, sent, seen }
}

test('Codex starts and resumes with one Sand prompt and no native project or developer instructions', async () => {
  const args = sandArgs({ features: [] })
  for (const setting of ['project_doc_max_bytes=0', 'developer_instructions=""']) {
    expect(args[args.indexOf(setting) - 1]).toBe('-c')
  }
  const { pool, sent } = fakePool()
  const system = 'GLOBAL_SAND_ONLY\nREPO_SCOPED_ONLY'
  const setup = { model: 'gpt-test', system, tools: [], cwd: '/work', persist: true }
  for (const resume of [undefined, 'codex-thread']) {
    const session = await openSession({ pool, media, report() {} }, setup, recorder().output, resume)
    await session.close()
  }
  const opened = sent.filter(call => call.method.startsWith('thread/'))
  expect(opened.map(call => call.method)).toEqual(['thread/start', 'thread/resume'])
  for (const { params } of opened) {
    expect(params.baseInstructions).toBe(system)
    expect(JSON.stringify(params).match(/GLOBAL_SAND_ONLY/g)).toHaveLength(1)
  }
})

test('ten Codex sessions can finish setup and run turns together without losing a server', async () => {
  const running = new Set<number>()
  const closed: number[] = []
  const errors: unknown[] = []
  const servers: ServerHandlers[] = []
  const pool = serverPool(async handlers => {
    const pid = servers.push(handlers)
    return {
      pid,
      notify() {},
      async request(method) {
        if (closed.includes(pid)) throw new Error('Codex was closed')
        if (method === 'turn/start') running.add(pid)
        return method === 'thread/start' ? { thread: { id: String(pid) } } : {}
      },
      async close() {
        closed.push(pid)
        running.delete(pid)
      },
    }
  })
  const sessions = []
  const setup = { model: 'gpt-test', system: '', tools: [], cwd: '/work', persist: false }
  const output = { ...recorder().output, exit: (error: Error) => errors.push(error), fail: (error: unknown) => errors.push(error) }
  for (let i = 0; i < 10; i++) sessions.push(await openSession({ pool, media, report() {} }, setup, output))
  for (const session of sessions) session.send([{ type: 'text', text: 'Hi' }])
  await Promise.resolve()
  expect(errors).toEqual([])
  expect(running.size).toBe(10)
  expect(closed).toEqual([])
  for (const server of servers) server.notify('turn/completed', { turn: { status: 'completed' } })
  await sessions[0]!.close()
  pool.close()
  await Promise.resolve()
  expect(closed).toHaveLength(10)
  expect(running.size).toBe(0)
})

const failedTurn = (codexErrorInfo: unknown) => ({ turn: { id: 'turn-1', status: 'failed', error: { message: 'Codex stopped', codexErrorInfo } } })

test('a Codex turn reports the context window and the tokens Codex counted for it', async () => {
  const { session, notify, seen } = await opened()

  session.send([{ type: 'text', text: 'Hi' }])
  notify('turn/started', { turn: { id: 'turn-1' } })
  const tokens = { inputTokens: 1_200, cachedInputTokens: 200, outputTokens: 30 }
  notify('thread/tokenUsage/updated', { tokenUsage: { total: tokens, last: tokens, modelContextWindow: 258_400 } })

  expect(seen.contexts).toEqual([{ window: 258_400, used: 1_230 }])
  expect(seen.usage).toEqual([{ input: 1_000, cacheRead: 200, cacheWrite: 0, output: 30 }])
})

test('a Codex turn that makes several model requests bills them all, while its context is the last request’s', async () => {
  const { session, notify, seen } = await opened()
  const request = (inputTokens: number) => ({ inputTokens, cachedInputTokens: inputTokens - 2_000, outputTokens: 1_000 })

  session.send([{ type: 'text', text: 'Hi' }])
  notify('turn/started', { turn: { id: 'turn-1' } })
  notify('thread/tokenUsage/updated', { tokenUsage: { total: { inputTokens: 133_000, cachedInputTokens: 131_000, outputTokens: 1_000 }, last: request(133_000), modelContextWindow: 258_400 } })
  notify('thread/tokenUsage/updated', { tokenUsage: { total: { inputTokens: 267_000, cachedInputTokens: 263_000, outputTokens: 2_000 }, last: request(134_000), modelContextWindow: 258_400 } })
  notify('thread/tokenUsage/updated', { tokenUsage: { total: { inputTokens: 402_000, cachedInputTokens: 396_000, outputTokens: 3_000 }, last: request(135_000), modelContextWindow: 258_400 } })

  expect(seen.contexts.at(-1)?.used).toBe(136_000)
  expect(seen.usage.reduce((total, spent) => total + (spent.input ?? 0) + (spent.cacheRead ?? 0) + (spent.output ?? 0), 0)).toBe(405_000)
})

test('a steer that comes before Codex has started the turn reaches the turn once it starts', async () => {
  const { session, notify, sent } = await opened()

  session.send([{ type: 'text', text: 'Plan the week' }])
  session.steer?.([{ type: 'text', text: 'Leave Friday free' }])
  notify('turn/started', { turn: { id: 'turn-1' } })

  expect(sent.filter(({ method }) => method === 'turn/steer').map(({ params }) => params)).toEqual([
    { threadId: 'codex-thread', expectedTurnId: 'turn-1', input: [{ type: 'text', text: 'Leave Friday free', text_elements: [] }] },
  ])
})

test('Codex searches sand’s on-demand tools itself, so they wait behind its tool search instead of sand’s find_tools', async () => {
  const tools: ToolSpec[] = [
    { name: 'find_tools', description: 'Load more tools', inputSchema: schema },
    { name: 'calendar', description: 'Read a calendar', inputSchema: schema },
    { name: 'tides', description: 'Look up tide times', inputSchema: schema, deferred: { found: false } },
  ]
  const { sent } = await opened(tools)

  expect(sent.find(({ method }) => method === 'thread/start')?.params.dynamicTools).toEqual([
    { type: 'function', name: 'calendar', description: 'Read a calendar', inputSchema: schema },
    { type: 'namespace', name: 'sand', description: expect.any(String), tools: [{ type: 'function', name: 'tides', description: 'Look up tide times', inputSchema: schema, deferLoading: true }] },
  ])
})

test('a Codex turn that hit a busy or dropped server is provider trouble, and one that spent the plan is out of usage', async () => {
  const failures = await Promise.all(
    ['serverOverloaded', { responseStreamDisconnected: { httpStatusCode: null } }, 'usageLimitExceeded', 'badRequest'].map(async info => {
      const { session, notify, seen } = await opened()
      session.send([{ type: 'text', text: 'Hi' }])
      notify('turn/started', { turn: { id: 'turn-1' } })
      notify('turn/completed', failedTurn(info))
      await Bun.sleep(0)
      return seen.failed[0]
    }),
  )

  expect(failures.map(error => [error instanceof ProviderTrouble, error instanceof UsageLimited])).toEqual([
    [true, false],
    [true, false],
    [false, true],
    [false, false],
  ])
})

test('a Codex turn at none effort asks for no reasoning summary', async () => {
  const { session, sent } = await opened()

  session.send([{ type: 'text', text: 'Title this' }], 'none')
  session.send([{ type: 'text', text: 'Think through this' }], 'low')

  const starts = sent.filter(({ method }) => method === 'turn/start').map(({ params }) => ({ effort: params.effort, summary: params.summary }))
  expect(starts).toEqual([
    { effort: 'none', summary: 'none' },
    { effort: 'low', summary: 'auto' },
  ])
})
