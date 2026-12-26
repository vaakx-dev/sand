import type { Session } from '@sand/chats/contract'
import { pairPcs, startSand, type Sand } from '@sand/harness'
import { orchestrator } from '@sand/orchestrator/contract'
import type { ThreadUsage } from '@sand/usage/contract'
import { afterEach, expect, test } from 'bun:test'
import { usageThread, usageThreadChange, usageThreadLeave } from '../src/contract'

let sand: Sand
let box: Sand | undefined

afterEach(async () => {
  await Promise.all([sand.stop(), box?.stop()])
  box = undefined
})

const price = { input: 1, output: 10, cacheRead: 0, cacheWrite: 0 }

const reply = (input: number, output: number) => [{ type: 'text', text: 'Done.' }, { type: 'usage', input, output }] as const

const finished = async (chat: Session, count: number) => {
  for (const end = Date.now() + 10_000; Date.now() < end; await Bun.sleep(20)) if (sand.turns.list(chat).length === count && !sand.turns.current(chat)) return
  throw new Error('The turns never finished')
}

test("a thread's usage adds up its own turns and its subagents' turns, per model", async () => {
  sand = await startSand(
    [{ id: 'fake', models: ['big', 'small'], price, replies: [[...reply(1_000, 100)], [...reply(2_000, 200)]] }],
    { plugins: ['ui/inspector/inspector'] },
  )
  const thread = sand.chat('fake/big')
  await sand.turns.send(thread, { prompt: 'One', clientRequestId: 'one' })
  await finished(thread, 1)
  await sand.turns.send(thread, { prompt: 'Two', clientRequestId: 'two' })
  await finished(thread, 2)
  const helper = sand.sessions.agent({ parent: thread.id, cwd: thread.cwd, title: 'Helper' })
  helper.append('usage', { id: 'u-helper', model: 'fake/small', source: 'fake', usage: { input: 500, output: 50, cacheRead: 0, cacheWrite: 0 } })

  const usage = await sand.ask(usageThread, { session: thread.id })

  expect(usage.total).toMatchObject({ turns: 3, usage: { input: 3_500, output: 350 } })
  expect(usage.models.map(model => [model.name, model.turns, model.subagents])).toEqual([
    ['big', 2, 0],
    ['small', 1, 1],
  ])
  expect(usage.total.cost).toBeCloseTo((3_500 * 1 + 350 * 10) / 1_000_000)
})

test("a thread's usage counts its subagents on other PCs, and pages hear when they spend", async () => {
  const plugins = ['ui/inspector/inspector', 'core/agents', 'core/watch']
  box = await startSand([{ id: 'fake', models: ['small'], price, api: 'anthropic', replies: [[...reply(500, 50)]] }], { plugins })
  const delegate = { type: 'call', name: 'spawn_remote', input: { pc: 'box', folder: box.home } } as const
  const parentReplies = [[delegate, { type: 'usage', input: 1_000, output: 100 } as const], [...reply(2_000, 200)], [...reply(0, 0)], [...reply(0, 0)]]
  sand = await startSand([{ id: 'fake', models: ['small', 'big'], price, api: 'anthropic', replies: parentReplies }], { plugins })
  sand.tool('spawn_remote', async ({ pc, folder }, context) => {
    const sent = await sand.app.get(orchestrator)!.start({
      prompt: 'Dig into it',
      cwd: String(folder),
      origin: 'agent',
      clientRequestId: context.call.id,
      from: { id: context.conversation.id },
      subagent: { call: context.call.id, limits: { depth: 1 }, pc: String(pc) },
    })
    return `Started ${sent.thread}.`
  })
  pairPcs(sand, box)
  const thread = sand.chat('fake/big')
  await sand.ask(usageThread, { session: thread.id, watch: 'remote' })
  const withSubagent = (usage: ThreadUsage) => usage.session === thread.id && usage.models.some(model => model.name === 'small')
  const heard = new Promise<ThreadUsage>(resolve => {
    const stop = sand.hear(usageThreadChange, usage => {
      if (!withSubagent(usage)) return
      stop()
      resolve(usage)
    })
  })

  await sand.turns.run(thread, 'Go')

  const small = (usage: ThreadUsage) => usage.models.find(model => model.name === 'small')
  expect(small(await heard)).toMatchObject({ turns: 1, subagents: 1, usage: { input: 500, output: 50 } })
  const usage = await sand.ask(usageThread, { session: thread.id })
  expect(small(usage)?.cost).toBeCloseTo((500 * 1 + 50 * 10) / 1_000_000)
})

test('rapid usage bursts coalesce into a single accurate usageThreadChange broadcast', async () => {
  sand = await startSand([{ id: 'fake', models: ['big'], price, replies: [] }], { plugins: ['ui/inspector/inspector'] })
  const thread = sand.chat('fake/big')
  const helper = sand.sessions.agent({ parent: thread.id, cwd: thread.cwd, title: 'Helper' })
  await sand.ask(usageThread, { session: thread.id, watch: 'burst' })
  const seen: ThreadUsage[] = []
  const settled = new Promise<ThreadUsage>(resolve => {
    const stop = sand.hear(usageThreadChange, usage => {
      if (usage.session !== thread.id) return
      seen.push(usage)
      if (usage.total.turns === 3) {
        stop()
        resolve(usage)
      }
    })
  })

  for (let i = 1; i <= 3; i++) {
    helper.append('usage', {
      id: `u-burst-${i}`,
      model: 'fake/big',
      source: 'fake',
      usage: { input: 1_000, output: 100, cacheRead: 0, cacheWrite: 0 },
    })
  }

  const final = await settled
  expect(seen).toHaveLength(1)
  expect(final.total).toMatchObject({ turns: 3, usage: { input: 3_000, output: 300 } })
})


test('family rollups are lazy and stop when the last inspector closes', async () => {
  sand = await startSand([{ id: 'fake', models: ['big'], price, replies: [] }], { plugins: ['ui/inspector/inspector'] })
  const thread = sand.chat('fake/big')
  const helper = sand.sessions.agent({ parent: thread.id, cwd: thread.cwd, title: 'Helper' })
  const input = { session: thread.id, watch: 'viewer' }
  const append = (id: string) => helper.append('usage', { id, model: 'fake/big', source: 'fake', usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0 } })
  const children = sand.sessions.children
  let reads = 0
  sand.sessions.children = parent => {
    if (parent === thread.id) reads++
    return children(parent)
  }
  const seen: ThreadUsage[] = []
  sand.hear(usageThreadChange, usage => seen.push(usage))
  append('first')
  await Bun.sleep(320)
  expect(reads).toBe(0)
  expect((await sand.ask(usageThread, input)).total.usage.input).toBe(10)
  expect(reads).toBeGreaterThan(0)
  append('second')
  await sand.ask(usageThreadLeave, input)
  reads = 0
  append('third')
  await Bun.sleep(320)
  expect(reads).toBe(0)
  expect(seen).toEqual([])
  expect((await sand.ask(usageThread, input)).total.usage.input).toBe(30)
})

test('overlapping inspector watches share usage only while their family is observed', async () => {
  sand = await startSand([{ id: 'fake', models: ['big'], price, replies: [] }], { plugins: ['ui/inspector/inspector'] })
  const parent = sand.chat('fake/big')
  const child = sand.sessions.agent({ parent: parent.id, cwd: parent.cwd, title: 'Helper' })
  const other = sand.chat('fake/big')
  const entries = sand.sessions.entriesIn
  let reads = 0
  sand.sessions.entriesIn = (id, type, since) => {
    if (id === child.id && type === 'usage') reads++
    return entries(id, type, since)
  }
  const root = { session: parent.id, watch: 'root' }
  const nested = { session: child.id, watch: 'nested' }
  await sand.ask(usageThread, { session: other.id, watch: 'other' })
  await sand.ask(usageThread, root)
  await sand.ask(usageThread, nested)
  await sand.ask(usageThreadLeave, root)
  await sand.ask(usageThread, nested)
  expect(reads).toBe(1)
  await sand.ask(usageThreadLeave, nested)
  await sand.ask(usageThread, root)
  expect(reads).toBe(2)
})
