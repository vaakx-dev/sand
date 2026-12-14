import { upstreamSocketUrl } from '@sand/boot'
import { removeFolder } from '@sand/util/fs'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync } from 'node:fs'
import { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { RuntimeView } from '../src/contract'
import { createSupervisor } from '../src/supervisor'

const MAIN = resolve(import.meta.dir, '..', '..', '..', '..', 'apps', 'sand', 'src', 'main.ts')

const until = async (met: () => boolean | Promise<boolean>, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs
  while (!(await met()) && Date.now() < deadline) await Bun.sleep(50)
  return met()
}

const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

interface WsClient {
  call<T = unknown>(type: string, input: Record<string, unknown>): Promise<T>
  events: { name: string; payload: unknown }[]
  close(): void
}

const connectRuntime = (runtime: RuntimeView) =>
  new Promise<WsClient>((resolve, reject) => {
    const ws = new WebSocket(upstreamSocketUrl(runtime.url, runtime.secret, { device: 'test-browser', kind: 'browser' }))
    let nextId = 0
    const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
    const events: { name: string; payload: unknown }[] = []

    ws.addEventListener('message', event => {
      const frame = JSON.parse(String(event.data)) as { type?: string; id?: number; name?: string; payload?: unknown; result?: unknown; error?: string }
      if (frame.type === 'result' && typeof frame.id === 'number') {
        const waiter = pending.get(frame.id)
        if (!waiter) return
        pending.delete(frame.id)
        if (frame.error !== undefined) waiter.reject(new Error(frame.error))
        else waiter.resolve(frame.result)
        return
      }
      if (frame.type === 'event' && typeof frame.name === 'string') {
        events.push({ name: frame.name, payload: frame.payload })
      }
    })
    ws.addEventListener('error', () => reject(new Error('websocket error')))
    ws.addEventListener('open', () => {
      resolve({
        events,
        call: <T>(type: string, input: Record<string, unknown>) =>
          new Promise<T>((ok, fail) => {
            const id = ++nextId
            pending.set(id, { resolve: ok as (v: unknown) => void, reject: fail })
            ws.send(JSON.stringify({ id, type, input }))
          }),
        close: () => ws.close(),
      })
    })
  })

let home: string
let supervisors: ReturnType<typeof createSupervisor>[]
let clients: WsClient[]
let strayPids: number[]
let prevReattachEnv: string | undefined

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'sand-detached-'))
  supervisors = []
  clients = []
  strayPids = []
  prevReattachEnv = process.env.SAND_REATTACH_TIMEOUT_MS
})

afterEach(async () => {
  if (prevReattachEnv === undefined) delete process.env.SAND_REATTACH_TIMEOUT_MS
  else process.env.SAND_REATTACH_TIMEOUT_MS = prevReattachEnv
  for (const client of clients) client.close()
  for (const sup of supervisors) await sup.stop()
  for (const pid of strayPids) {
    if (!pidAlive(pid)) continue
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  await removeFolder(home)
})

const startHostSupervisor = (heartbeatMs?: number) => {
  const sup = createSupervisor(
    { home, main: MAIN, port: 0, watch: false, drainTimeout: 60_000, heartbeatMs },
    () => MAIN,
    {
      runtimes() {},
      changed() {},
      failed() {},
      good() {},
      restore: async () => [],
      asked: async (_runtime, call) => ({ error: `Nothing answers ${call.request}` }),
    },
    false,
    true,
  )
  supervisors.push(sup)
  sup.start()
  return sup
}

const writeFixturePlugin = async () => {
  const dir = join(home, 'plugins', 'detached-fixture')
  await Bun.write(join(dir, 'package.json'), JSON.stringify({ name: 'detached-fixture', type: 'module', sand: { runtime: './index.ts' } }))
  await Bun.write(
    join(dir, 'index.ts'),
    `import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { paths } from '@sand/paths/contract'
import { tools } from '@sand/tools/contract'
import { z } from 'zod'

export default {
  name: 'detached-fixture',
  inject: { tools, paths },
  apply(ctx) {
    ctx.effect(() =>
      ctx.tools.register({
        name: 'risky_op',
        description: 'A write tool that triggers a permission prompt in ask mode',
        input: z.object({ label: z.string() }),
        act: ({ label }) => ({ effect: 'send', summary: 'risky_op ' + label }),
        async run({ label }) {
          return 'ran:' + label
        },
      }),
    )
    ctx.effect(() =>
      ctx.tools.register({
        name: 'file_gate',
        description: 'Waits until a marker file exists in home',
        input: z.object({ file: z.string() }),
        act: () => ({ effect: 'read', summary: 'wait for gate' }),
        async run({ file }) {
          const target = join(ctx.paths.home, file)
          while (!existsSync(target)) await Bun.sleep(50)
          if (file === 'block-loop') Bun.sleepSync(60_000)
          return 'gate-open'
        },
      }),
    )
  },
}
`,
  )
}

const toTomlValue = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(toTomlValue).join(', ')}]`
  if (value && typeof value === 'object') {
    return `{ ${Object.entries(value)
      .map(([k, v]) => `${k} = ${toTomlValue(v)}`)
      .join(', ')} }`
  }
  return '""'
}

const writeConfig = async (replies: unknown[]) => {
  const config = `[host]
port = 0

[plugins.devices-network]
enabled = false

[plugins.thread-titles]
enabled = false

[features]
permissions = true

[[plugins.replay.sources]]
id = "native"
models = ["m"]
replies = ${toTomlValue(replies)}
`
  await Bun.write(join(home, 'sand.toml'), config)
}

for (const fault of ['paused pipe', 'blocked loop']) {
  test('watchdog replaces a live runtime with a ' + fault, async () => {
    await writeConfig([[{ type: 'call', name: 'file_gate', input: { file: 'block-loop' } }]])
    await writeFixturePlugin()
    using logs = spyOn(console, 'error').mockImplementation(() => {})
    const { runtimes } = startHostSupervisor(350)
    const old = await runtimes.wait(20_000)
    if (!old || !('socket' in old) || !(old.socket instanceof Socket)) throw new Error('no control pipe')
    const client = await connectRuntime(old)
    clients.push(client)
    if (fault === 'paused pipe') old.socket.pause()
    else {
      const started = await client.call<{ thread: string }>('thread.start', {
        prompt: 'wait', cwd: home, model: 'native/m', origin: 'user', clientRequestId: 'blocked',
      })
      expect(await until(() => old.activity.sessions.includes(started.thread))).toBe(true)
      await Bun.write(join(home, 'block-loop'), 'go')
    }
    expect(pidAlive(old.pid)).toBe(true)
    expect(old.socket.destroyed).toBe(false)
    expect(await until(() => !runtimes.live().includes(old), 6000)).toBe(true)
    const next = await runtimes.wait(20_000)
    expect(pidAlive(old.pid)).toBe(false)
    if (!next) throw new Error('no replacement runtime')
    expect(next.id).not.toBe(old.id)
    const replacement = await connectRuntime(next)
    clients.push(replacement)
    expect(await replacement.call('hello', { since: null })).toBeDefined()
    const records = logs.mock.calls.map(([line]) => String(line))
    const snapshot = records.find(line => line.includes('watchdog'))
    expect(JSON.parse(snapshot!)).toMatchObject({ runtime: old.id, pid: old.pid, missed: 3, sessions: fault === 'paused pipe' ? 0 : 1 })
    expect(records.join('')).not.toContain(old.secret)
  }, 60_000)
}

const turnRow = (turnId: string) => {
  const db = new Database(join(home, 'sand.db'), { readonly: true })
  try {
    db.run('pragma busy_timeout = 5000')
    return db.query<{ status: string; stop_reason: string | null }, [string]>('select status, stop_reason from turns where id = ?').get(turnId)
  } catch {
    return null
  } finally {
    db.close()
  }
}

test(
  'a detached runtime holding a native turn and pending approval survives host stop/restart, reattaches, completes when answered, and exits',
  async () => {
    await writeConfig([
      [{ type: 'text', text: 'Ready.' }],
      [
        { type: 'text', text: 'Checking before acting. ' },
        { type: 'call', name: 'risky_op', input: { label: 'deploy' } },
      ],
      [{ type: 'text', text: 'Approved and finished!' }],
    ])
    await writeFixturePlugin()

    const host1 = startHostSupervisor()
    const rt1 = await host1.runtimes.wait(30_000)
    expect(rt1).toBeDefined()
    strayPids.push(rt1!.pid)

    const client1 = await connectRuntime(rt1!)
    clients.push(client1)
    const init = await client1.call<{ thread: string; turn: string }>('thread.start', {
      prompt: 'init',
      cwd: home,
      model: 'native/m',
      origin: 'user',
      clientRequestId: 'detached-init',
    })
    const threadId = init.thread
    expect(await until(() => turnRow(init.turn)?.status === 'completed')).toBe(true)

    await client1.call('permissions.mode.set', { id: threadId, mode: 'ask' })
    const sent = await client1.call<{ turn: string }>('thread.send', {
      session: threadId,
      prompt: 'do the risky op',
      origin: 'user',
      clientRequestId: 'detached-approval-1',
    })
    const turnId = sent.turn

    type DecisionView = { id: string; conversation: string; tool: string; outcome: string }
    let waitingDecision: DecisionView | undefined
    expect(
      await until(() => {
        const event = [...client1.events].reverse().find(item => item.name === 'permissions.questions')
        const list = (event?.payload as DecisionView[] | undefined) ?? []
        waitingDecision = list.find(item => item.conversation === threadId && item.outcome === 'waiting')
        return Boolean(waitingDecision && rt1!.activity.sessions.includes(threadId))
      }),
    ).toBe(true)
    expect(waitingDecision!.tool).toBe('risky_op')

    client1.close()
    host1.detach()
    await host1.stop()
    supervisors = supervisors.filter(sup => sup !== host1)

    expect(pidAlive(rt1!.pid)).toBe(true)

    const host2 = startHostSupervisor()
    const rt2 = await host2.runtimes.wait(30_000)
    expect(rt2).toBeDefined()
    expect(rt2!.id).not.toBe(rt1!.id)
    expect(rt2!.pid).not.toBe(rt1!.pid)
    strayPids.push(rt2!.pid)

    expect(
      await until(() => {
        const adopted = host2.runtimes.live().find(rt => rt.id === rt1!.id)
        return adopted?.state === 'draining' && adopted.activity.sessions.includes(threadId)
      }),
    ).toBe(true)
    expect(host2.runtimes.status().draining).toBe(1)

    const currentClient = await connectRuntime(rt2!)
    clients.push(currentClient)
    const greeting = await currentClient.call<{ fresh: Record<string, unknown>; shared?: Record<string, unknown> }>('hello', { since: null })
    const helloQuestions = (greeting.fresh['permissions.questions'] ?? greeting.shared?.['permissions.questions']) as { id: string; outcome: string }[] | undefined
    expect(helloQuestions?.some(question => question.id === waitingDecision!.id && question.outcome === 'waiting')).toBe(true)

    const adopted = host2.runtimes.live().find(rt => rt.id === rt1!.id)!
    const drainerClient = await connectRuntime(adopted)
    clients.push(drainerClient)
    await drainerClient.call('ui.focus', { session: threadId })

    const answered = await drainerClient.call<{ id: string; outcome: string }>('permissions.answer', {
      id: waitingDecision!.id,
      answer: 'once',
      session: threadId,
    })
    expect(answered).toMatchObject({ id: waitingDecision!.id, outcome: 'allowed' })

    expect(await until(() => turnRow(turnId)?.status === 'completed')).toBe(true)
    expect(turnRow(turnId)).toEqual({ status: 'completed', stop_reason: 'end_turn' })
    expect(
      await until(() => drainerClient.events.some(event => event.name === 'llm.event' && JSON.stringify(event.payload).includes('Approved and finished!'))),
    ).toBe(true)

    expect(await until(() => host2.runtimes.status().draining === 0 && !pidAlive(rt1!.pid))).toBe(true)
    expect(host2.runtimes.live()).toHaveLength(1)
  },
  60_000,
)

test(
  'an orphaned detached draining runtime finishes its active turn to sand.db and exits cleanly after reattachTimeout if no host returns',
  async () => {
    process.env.SAND_REATTACH_TIMEOUT_MS = '400'
    await writeConfig([
      [{ type: 'call', name: 'file_gate', input: { file: 'open-gate' } }],
      [{ type: 'text', text: 'Completed while orphaned.' }],
    ])
    await writeFixturePlugin()

    const host1 = startHostSupervisor()
    const rt1 = await host1.runtimes.wait(30_000)
    expect(rt1).toBeDefined()
    strayPids.push(rt1!.pid)

    const client1 = await connectRuntime(rt1!)
    clients.push(client1)
    const started = await client1.call<{ thread: string; turn: string }>('thread.start', {
      prompt: 'wait on gate',
      cwd: home,
      model: 'native/m',
      origin: 'user',
      clientRequestId: 'orphan-gate-1',
    })
    expect(await until(() => rt1!.activity.sessions.includes(started.thread))).toBe(true)

    client1.close()
    host1.detach()
    await host1.stop()
    supervisors = supervisors.filter(sup => sup !== host1)

    await Bun.sleep(600)
    expect(pidAlive(rt1!.pid)).toBe(true)

    await Bun.write(join(home, 'open-gate'), 'go')
    expect(await until(() => turnRow(started.turn)?.status === 'completed')).toBe(true)
    expect(turnRow(started.turn)).toEqual({ status: 'completed', stop_reason: 'end_turn' })
    expect(await until(() => !pidAlive(rt1!.pid))).toBe(true)
  },
  60_000,
)
