import { expect, test } from 'bun:test'
import type { Caller } from '@sand/host-hub/contract'
import type { PcChange, PcReport } from '../src/performance/contract'
import { Watchers } from '../src/performance/watchers'

const reportOf = (cpu: number): PcReport => ({
  totalBytes: 16,
  freeBytes: 8,
  cpu,
  cores: 8,
  bars: { end: 10, values: [{ cpu, memory: 0.5 }] },
  chats: [],
  sand: { bytes: 1, cpu: 0, parts: [] },
  other: { bytes: 1, cpu: 0 },
})

const caller = (id: string) => ({ id } as unknown as Caller)

test('Watchers coalesces concurrent reads, serves fresh cache immediately, and refreshes stale cache in the background', async () => {
  let clock = 1_000
  let calls = 0
  let releaseSecond: ((report: PcReport) => void) | undefined
  const told: Array<{ caller: Caller; change: PcChange }> = []

  const watchers = new Watchers({
    everyMs: 10_000,
    staleMs: 60_000,
    now: () => clock,
    tell: (target, change) => told.push({ caller: target, change }),
    fail: error => {
      throw error
    },
    report: () => {
      calls += 1
      if (calls === 1) return Promise.resolve(reportOf(0.2))
      return new Promise(resolve => {
        releaseSecond = resolve
      })
    },
  })

  const first = caller('a')
  const second = caller('b')
  const [r1, r2] = await Promise.all([watchers.watch(first, '15m'), watchers.watch(second, '15m')])
  expect(calls).toBe(1)
  expect(r1.cpu).toBe(0.2)
  expect(r2.cpu).toBe(0.2)

  clock += 5_000
  const fresh = await watchers.watch(caller('c'), '15m')
  expect(calls).toBe(1)
  expect(fresh.cpu).toBe(0.2)

  clock += 15_000
  const third = caller('d')
  const stale = await watchers.watch(third, '15m')
  expect(stale.cpu).toBe(0.2)
  expect(calls).toBe(2)

  releaseSecond!(reportOf(0.5))
  await Bun.sleep(0)

  expect(told.some(entry => entry.caller === third && entry.change.cpu === 0.5)).toBe(true)
})
