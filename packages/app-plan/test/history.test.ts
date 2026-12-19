import type { AppTurn } from '@sand/accounts/contract'
import { afterEach, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileHistory, jsonlHistory, type Listed, listFiles, mapConcurrent } from '../src'

const folders: string[] = []

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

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

test('jsonlHistory never duplicates turns when a grown file is aborted mid-read', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'app-plan-jsonl-'))
  folders.push(folder)
  const file = join(folder, 'rollout.jsonl')
  const line = (id: number) => `${JSON.stringify({ id, at: 1_000 + id })}\n`
  writeFileSync(file, line(1) + line(2))

  let abortOnId: number | undefined
  const controller = new AbortController()
  const history = jsonlHistory<AppTurn[]>({
    list: signal => listFiles(folder, '*.jsonl', signal),
    start: () => [],
    wanted: text => text.includes('"id"'),
    record(turns, entry) {
      const id = Number(entry.id)
      turns.push(turn(`turn-${id}`, Number(entry.at)))
      if (id === abortOnId) controller.abort()
    },
    turns: states => states.flat(),
  })

  expect((await history(0)).map(entry => entry.session)).toEqual(['turn-1', 'turn-2'])

  appendFileSync(file, line(3) + line(4) + line(5) + line(6))
  abortOnId = 4
  const afterAbort = await history(0, controller.signal)
  expect(afterAbort.map(entry => entry.session)).toEqual(['turn-1', 'turn-2', 'turn-3', 'turn-4'])

  abortOnId = undefined
  const complete = await history(0)
  expect(complete.map(entry => entry.session)).toEqual(['turn-1', 'turn-2', 'turn-3', 'turn-4', 'turn-5', 'turn-6'])
})

test('fileHistory keeps cached turns when list fails and retries files whose read failed', async () => {
  const file: Listed = { path: 'chat.db', size: 100, mtimeMs: 5_000, stamp: '100:5000' }
  let failList = false
  let failRead = true

  const history = fileHistory<AppTurn[]>({
    list: async () => {
      if (failList) throw new Error('disk unavailable')
      return [file]
    },
    read: async ({ path, mtimeMs }) => {
      if (failRead) throw new Error('SQLITE_BUSY')
      return [turn(path, mtimeMs)]
    },
    turns: states => states.flat(),
  })

  expect(await history(0)).toEqual([])

  failRead = false
  expect((await history(0)).map(entry => entry.session)).toEqual(['chat.db'])

  failList = true
  expect((await history(0)).map(entry => entry.session)).toEqual(['chat.db'])
})
