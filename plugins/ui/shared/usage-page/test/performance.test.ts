import { pcHello, pcsChange, type PcView, type Wire, type WireListener } from '@sand/devices-contract'
import { type Caller, nothingAnswers, type Request, type WireEvent } from '@sand/host-hub/contract'
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { createApp } from 'drydock'
import { applied, changeOf } from '../src/performance/change'
import { type CompactReport, type PcChange, type Report, watchRequest } from '../src/performance/contract'
import { pack, unpack } from '../src/performance/packed'
import { expand, History } from '../src/performance/series'
import { Watchers } from '../src/performance/watchers'
import { createModel } from '../src/performance/web/model'

function sample(): CompactReport {
  const history = new History()
  history.add({ at: 120_000, totalBytes: 16, freeBytes: 8, cpu: 0.143, cores: 8 })
  return {
    totalBytes: 16,
    freeBytes: 8,
    cpu: 0.143,
    cores: 8,
    series: history.series(120_000),
    chats: [{ conversation: 'docs', title: 'Build docs', place: { kind: 'bot' }, bytes: 2, cpu: 0.1, trees: [{ label: 'build', kind: 'command', bytes: 2, cpu: 0.1 }] }],
    sand: { bytes: 1, cpu: 0, parts: [] },
    other: { bytes: 5, cpu: 0.043 },
  }
}

test('rolling windows preserve gaps and send only the tail and changed metrics until labels change', () => {
  const old = sample()
  const history = new History()
  history.add({ at: 120_000, totalBytes: 16, freeBytes: 8, cpu: 0.143, cores: 8 })
  history.add({ at: 140_000, totalBytes: 16, freeBytes: 4, cpu: 0.357, cores: 8 })
  const now = { ...sample(), series: history.series(140_000) }
  old.sand.parts = [{ label: 'sand', kind: 'sand', bytes: 1, cpu: 0 }]
  now.sand.parts = [{ ...old.sand.parts[0]!, cpu: 0.01 }]
  now.chats[0]!.cpu = 0.3
  now.chats[0]!.trees[0]!.cpu = 0.3
  expect(unpack(pack(now))).toEqual(now)
  const delta = changeOf(old, now)!
  expect(delta.series?.['5m']).toEqual({ end: 14, cpu: [-1, 357], mem: [-1, 750] })
  expect(delta.series?.['15m']).toEqual({ end: 4, cpu: [250], mem: [625] })
  expect(delta.sandMetrics).toEqual({ trees: { 0: { cpu: 0.01 } } })
  expect(delta.chats).toEqual({ metrics: { docs: { cpu: 0.3, trees: { 0: { cpu: 0.3 } } } } })
  expect(applied(old, delta)).toEqual(now)
  expect(changeOf(now, structuredClone(now))).toBeUndefined()
  const renamed = structuredClone(now)
  renamed.chats[0]!.trees[0]!.label = 'test'
  expect(applied(now, changeOf(now, renamed)!)).toEqual(renamed)
})

test('legacy and compact callers share one machine read across ranges', async () => {
  let scans = 0
  let clock = 0
  const watchers = new Watchers({
    everyMs: 10_000,
    now: () => clock,
    fail: error => {
      throw error
    },
    tell: () => {},
    report: async () => {
      scans++
      return sample()
    },
  })
  const phone: Caller = { kind: 'phone', device: 'phone' }
  const desktop: Caller = { kind: 'browser', device: 'browser' }
  const [all, legacy] = await Promise.all([watchers.watch(phone, '1h', true), watchers.watch(desktop, '5m')])
  expect(all).toEqual(sample())
  expect(legacy).toMatchObject({ bars: { end: 12 } })
  clock += 12_000
  expect(await watchers.watch(desktop, '15m')).toMatchObject({ bars: { end: 4 } })
  expect(scans).toBe(1)
})

const storage = new Map<string, string>()
let writes = 0
beforeEach(() => {
  writes = 0
  storage.clear()
  Object.assign(globalThis, {
    window: new EventTarget(),
    localStorage: {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, value: string) => {
        storage.set(key, value)
        writes++
      },
    },
  })
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'localStorage')
})

function page(reply: (range: string, timeout?: number) => Report | Promise<Report>) {
  const online = new Set<string>()
  let calls = 0
  let listener: WireListener<PcChange> | undefined
  const wire: Pick<Wire, 'call' | 'on'> = {
    call: async <I, O>(request: Request<I, O>, input: I, _pc?: string, options?: { timeout?: number }) => {
      if (request.id === 'features.set') throw new Error('Changes disabled')
      if (request.id !== watchRequest.id) return undefined as O
      calls++
      return pack(await reply((input as { range: string }).range, options?.timeout)) as O
    },
    on: <P>(_event: WireEvent<P>, receive: WireListener<P>) => {
      listener = receive as WireListener<PcChange>
      return () => {
        listener = undefined
      }
    },
  }
  const pcs = { online: (id: string) => online.has(id), list: () => [...online].map(id => ({ id, name: id, online: true }) as PcView) }
  const ctx = Object.assign(createApp(), { pcs, wire })
  const model = createModel(ctx as Parameters<typeof createModel>[0])
  const close = model.open()
  return {
    model,
    close,
    calls: () => calls,
    tick: (pc: string, cpu: number) => listener?.({ cpu }, pc),
    connect(pc: string) {
      online.add(pc)
      ctx.emit(pcsChange)
    },
    hello(pc: string) {
      ctx.emit(pcHello, pc, false)
    },
    disconnect(pc: string) {
      online.delete(pc)
      ctx.emit(pcsChange)
    },
  }
}

async function settle() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

test('a late PC retries on timeout and reconnects without waiting for hello', async () => {
  let attempts = 0
  const app = page((_range, timeout) => {
    attempts++
    if (attempts === 1) return new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out')), timeout))
    if (attempts === 2) throw nothingAnswers(watchRequest.id)
    return sample()
  })
  app.connect('studio')
  jest.advanceTimersByTime(4999)
  await settle()
  const state = app.model.state('studio')
  expect(state.get().error).toBeUndefined()
  jest.advanceTimersByTime(1)
  await settle()
  expect(state.get().error).toContain('5 seconds')
  jest.advanceTimersByTime(5000)
  await settle()
  expect(state.get().error).toContain('disabled')
  app.model.retry('studio')
  await settle()
  expect(state.get()).toEqual({ data: { report: sample() } })
  app.disconnect('studio')
  app.connect('studio')
  await settle()
  await app.model.setGuard(true)
  expect(app.model.guardError.get()).toContain('Changes disabled')
  jest.advanceTimersByTime(10000)
  expect(app.calls()).toBe(4)
  app.close()
})

test('range selection stays local and live reports save together at 30 seconds, pagehide and close', async () => {
  const app = page(sample)
  app.connect('north')
  app.hello('north')
  app.connect('south')
  await settle()
  const south = app.model.state('south').get()
  for (const range of ['5m', '1h', '15m'] as const) {
    app.model.choose(range)
    expect(app.model.range.get()).toBe(range)
    app.tick('north', 0.2)
  }
  expect(app.calls()).toBe(2)
  expect(app.model.state('south').get()).toBe(south)
  jest.advanceTimersByTime(29999)
  expect(writes).toBe(0)
  jest.advanceTimersByTime(1)
  expect(writes).toBe(1)
  app.tick('south', 0.6)
  window.dispatchEvent(new Event('pagehide'))
  expect(writes).toBe(2)
  app.tick('north', 0.9)
  app.close()
  jest.advanceTimersByTime(30000)
  expect(writes).toBe(3)
  const reopened = page(sample)
  expect(reopened.model.state('north').get().data?.report).toMatchObject({ cpu: 0.9, series: sample().series })
  expect(reopened.model.state('south').get().data?.report.cpu).toBe(0.6)
  reopened.close()
})

test('a legacy reply is tagged with its range and a late reply cannot overwrite a newer selection', async () => {
  const { series, ...snapshot } = sample()
  const app = page(range => ({ ...snapshot, bars: expand(series[range as keyof typeof series]) }))
  app.connect('studio')
  await settle()
  app.model.choose('1h')
  app.model.choose('5m')
  await settle()
  const current = app.model.state('studio').get().data
  expect(current).toEqual({ range: '5m', report: { ...snapshot, bars: expand(series['5m']) } })
  app.close()
})
