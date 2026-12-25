import type { PastTurn, UsageRecord } from '@sand/accounts/contract'
import type { Entry } from '@sand/chats/contract'
import { expect, test } from 'bun:test'
import type { UsageOrigin } from '../src/contract'
import { OutsideTurns } from '../src/summary/outside'
import { usageHandlers } from '../src/summary/serve'

const usage = (input: number) => ({ input, output: 1, cacheRead: 0, cacheWrite: 0 })

const tags = { source: 'claude', account: 'Claude Code', provider: 'anthropic', billing: 'plan' as const }

const sandRecord: UsageRecord = { id: 'u1', model: 'claude/opus', ...tags, usage: usage(100) }

const sandEntry: Entry = { id: 'e1', session: 'thread', parent: null, at: 2_000, type: 'usage', data: sandRecord, seq: 1 }

const past = (native: string, input: number, at = 2_000): PastTurn => ({ ...tags, model: 'claude/opus', native, at, usage: usage(input), cwd: '/work' })

const llm = () => ({ stream: async function* () {}, pastTurns: async (since: number) => [past('ran-in-sand', 100), past('ran-in-cli', 40), past('old', 7, 10)].filter(turn => turn.at >= since) })

const changed = Promise.withResolvers<void>()

const outside = new OutsideTurns({ llm, native: () => ({ natives: () => new Set(['ran-in-sand']) }), changed: changed.resolve })

const { summary } = usageHandlers({ sessions: { list: () => [], usageSince: () => [sandEntry] }, llm, outside })

const inputFor = async (origin?: UsageOrigin) => (await summary({ since: 1_000, bucket: 'day', zone: 'UTC', ...(origin && { origin }) })).total.usage.input

test('usage from apps run outside sand arrives after sand own, without counting the sessions sand ran twice', async () => {
  expect(await inputFor()).toBe(100)
  await changed.promise
  expect(await inputFor()).toBe(140)
  expect(await inputFor('sand')).toBe(100)
  expect(await inputFor('outside')).toBe(40)
})

test('reading outside history that holds nothing new tells no one, so pages do not load twice', async () => {
  let announced = 0
  const quiet = new OutsideTurns({ llm: () => ({ stream: async function* () {}, pastTurns: async () => [] }), native: () => undefined, changed: () => announced++ })
  quiet.turns(1_000)
  await Bun.sleep(0)
  expect(quiet.turns(1_000)).toEqual([])
  expect(announced).toBe(0)
})

test('a wider range request arriving while reading is queued and runs as soon as the active scan finishes', async () => {
  const firstRead = Promise.withResolvers<PastTurn[]>()
  const seenSince: number[] = []
  let announced = 0
  const queued = new OutsideTurns({
    llm: () => ({
      stream: async function* () {},
      pastTurns: async (since: number) => {
        seenSince.push(since)
        if (seenSince.length === 1) return firstRead.promise
        return [past('recent', 50, 5_000), past('older', 80, 2_000)].filter(t => t.at >= since)
      },
    }),
    native: () => undefined,
    changed: () => announced++,
  })

  queued.turns(4_000)
  queued.turns(1_000)
  firstRead.resolve([past('recent', 50, 5_000)])
  await Bun.sleep(10)

  expect(seenSince).toEqual([4_000, 1_000])
  expect(queued.turns(1_000).map(t => t.usage.input)).toEqual([50, 80])
  expect(announced).toBe(2)
})

test('fingerprint detects corrected token counts even when turn count and timestamps stay identical', async () => {
  let input = 100
  let announced = 0
  const scanner = new OutsideTurns({
    llm: () => ({
      stream: async function* () {},
      pastTurns: async () => [past('same', input, 5_000)],
    }),
    native: () => undefined,
    changed: () => announced++,
  })

  scanner.turns(4_000)
  await Bun.sleep(5)
  expect(announced).toBe(1)

  input = 250
  scanner.turns(1_000)
  await Bun.sleep(5)
  expect(announced).toBe(2)
  expect(scanner.turns(1_000)[0]?.usage.input).toBe(250)
})

test('a hung pastTurns scanner times out cleanly without stalling subsequent refreshes', async () => {
  let call = 0
  const scanner = new OutsideTurns({
    llm: () => ({
      stream: async function* () {},
      pastTurns: async () => {
        call++
        if (call === 1) return new Promise<PastTurn[]>(() => {})
        return [past('recovered', 42, 5_000)]
      },
    }),
    native: () => undefined,
    changed: () => {},
    timeoutMs: 20,
  })

  scanner.turns(4_000)
  await Bun.sleep(40)
  expect(scanner.turns(4_000)).toEqual([])

  scanner.turns(1_000)
  await Bun.sleep(10)
  expect(scanner.turns(1_000).map(t => t.usage.input)).toEqual([42])
})

test('signals slow pastTurns scanners before the hard timeout so partial turns still arrive', async () => {
  let announced = 0
  let sawAbort = false
  const scanner = new OutsideTurns({
    llm: () => ({
      stream: async function* () {},
      pastTurns: async (_since, signal) =>
        new Promise<PastTurn[]>(resolve => {
          signal?.addEventListener(
            'abort',
            () => {
              sawAbort = true
              resolve([past('partial', 77, 5_000)])
            },
            { once: true },
          )
        }),
    }),
    native: () => undefined,
    changed: () => announced++,
    timeoutMs: 80,
  })

  scanner.turns(1_000)
  await Bun.sleep(110)

  expect(sawAbort).toBe(true)
  expect(announced).toBe(1)
  expect(scanner.turns(1_000).map(t => t.usage.input)).toEqual([77])
})

test('large external snapshots yield before publishing complete turn totals', async () => {
  const turns = Array.from({ length: 4096 }, (_, i) => past('external-' + i, i + 1))
  const ready = Promise.withResolvers<void>()
  const source = new OutsideTurns({
    llm: () => ({ stream: async function* () {}, pastTurns: async () => turns }),
    native: () => undefined,
    changed: ready.resolve,
  })
  let ticks = 0
  const interval = setInterval(() => ticks++, 0)
  try {
    expect(source.turns(0)).toEqual([])
    await ready.promise
    expect(ticks).toBeGreaterThan(1)
    expect(source.turns(0).reduce((sum, turn) => sum + turn.usage.input, 0)).toBe(4096 * 4097 / 2)
  } finally {
    clearInterval(interval)
  }
})
