import type { AppTurn } from '@sand/accounts/contract'
import { expect, test } from 'bun:test'
import { fileHistory, type Listed, mapConcurrent } from '../src'

const turn = (session: string, at: number): AppTurn => ({
  session,
  at,
  model: 'test-model',
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
})

test('fileHistory yields to timers during synchronous reads, scans newest first, and keeps completed files when aborted', async () => {
  const files: Listed[] = Array.from({ length: 6 }, (_, index) => ({
    path: `file-${index}.db`,
    size: 100,
    mtimeMs: (index + 1) * 1_000,
    stamp: `100:${(index + 1) * 1_000}`,
  }))
  const order: string[] = []
  const controller = new AbortController()
  let timerTicks = 0
  const tick = setInterval(() => {
    timerTicks++
  }, 5)

  const history = fileHistory<AppTurn[]>({
    list: async () => files,
    read: async ({ path, mtimeMs }) => {
      order.push(path)
      const until = performance.now() + 12
      while (performance.now() < until) {}
      if (order.length === 3) controller.abort()
      return [turn(path, mtimeMs)]
    },
    turns: states => states.flat(),
  })

  try {
    const partial = await history(0, controller.signal)
    expect(order).toEqual(['file-5.db', 'file-4.db', 'file-3.db'])
    expect(timerTicks).toBeGreaterThan(0)
    expect(partial.map(entry => entry.session)).toEqual(['file-5.db', 'file-4.db'])

    const full = await history(0)
    expect(order).toEqual(['file-5.db', 'file-4.db', 'file-3.db', 'file-3.db', 'file-2.db', 'file-1.db', 'file-0.db'])
    expect(full).toHaveLength(6)
  } finally {
    clearInterval(tick)
  }
})

test('mapConcurrent bounds active work to the configured limit and stops scheduling after abort', async () => {
  const items = Array.from({ length: 12 }, (_, index) => index)
  let active = 0
  let peak = 0
  const controller = new AbortController()
  const started: number[] = []

  const results = await mapConcurrent(
    items,
    3,
    async item => {
      started.push(item)
      active++
      peak = Math.max(peak, active)
      await Bun.sleep(5)
      if (item === 4) controller.abort()
      active--
      return item * 2
    },
    controller.signal,
  )

  expect(peak).toBeLessThanOrEqual(3)
  expect(started.length).toBeLessThan(items.length)
  expect(results.every(value => value % 2 === 0)).toBe(true)
})
