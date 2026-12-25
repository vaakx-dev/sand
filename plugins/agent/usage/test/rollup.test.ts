import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Limits, LLM, ModelInfo, ModelPrice, PastTurn, SourceInfo, UsageRecord } from '@sand/accounts/contract'
import { startSand } from '@sand/harness'
import { expect, test } from 'bun:test'
import {
  decodeCompactHistory,
  decodeCompactSummary,
  historyOf,
  day,
  hour,
  poolForecast,
  usageQuery,
  isUsageUnchanged,
  type UsageSummary,
} from '../src/contract'
import { OutsideTurns } from '../src/summary/outside'
import { isWholeHourZone, periodKeyOf } from '../src/summary/periods'
import { UsageRollup } from '../src/summary/rollup'
import { usageHandlers } from '../src/summary/serve'
import { summarize } from '../src/summary/summarize'

const makeRecord = (id: string, overrides: Partial<UsageRecord> = {}): UsageRecord => ({
  id,
  model: 'claude/opus',
  source: 'claude',
  provider: 'anthropic',
  billing: 'plan',
  usage: { input: 100, output: 20, cacheRead: 500, cacheWrite: 50 },
  ...overrides,
})

const stripVolatile = ({ until: _, rev: __, ...rest }: UsageSummary) => rest

const makeSource = (id: string, label: string, provider: string, billing: SourceInfo['billing']): SourceInfo => ({
  id,
  kind: billing === 'api' ? 'api-key' : 'login',
  label,
  provider,
  billing,
  shown: 1,
  total: 1,
  fresh: 0,
  newModels: 'show',
  search: false,
  slugs: false,
})

const makeLlm = (prices: Record<string, ModelPrice>, past: PastTurn[] = []): LLM => ({
  stream: async function* () {},
  price: model => prices[model],
  accounts: () => [
    makeSource('claude', 'Claude', 'anthropic', 'plan'),
    makeSource('api', 'API', 'openai', 'api'),
  ],
  pastTurns: async since => past.filter(t => t.at >= since),
})

test('a single quota sample anchors a week of ledger and outside activity for each plan and scope', async () => {
  const sand = await startSand([])
  try {
    const now = Date.UTC(2030, 3, 15, 14)
    const duration = 7 * day
    const since = now - duration
    const plans = [
      { source: 'codex', model: 'gpt', scope: null, used: 0.16, remaining: 162 },
      { source: 'agy', model: 'gemini-pro', scope: 'Gemini', used: 0.06, remaining: 164 },
      { source: 'agy', model: 'claude', scope: 'Claude and GPT models', used: 0.02, remaining: 6 },
    ]
    const limits: Limits[] = []
    const past: PastTurn[] = []
    const chat = sand.sessions.thread(sand.home)
    for (const { source, model, scope, used, remaining } of plans) {
      const window = { id: model, label: scope ? 'Weekly · ' + scope : 'Weekly', used, duration, resetsAt: now + remaining * hour }
      const limit = limits.find(item => item.source === source)
      if (limit) limit.windows.push(window)
      else limits.push({ source, updated: now, windows: [window] })
      const name = source + '/' + model
      for (let i = 0; i < 168; i++) {
        const at = since + (i + 0.5) * hour
        const id = model + i
        const record = makeRecord(id, { source, model: name })
        if (model === 'claude') past.push({ at, native: id, source, model: name, usage: record.usage })
        else chat.append('usage', record, { at, turn: id })
      }
    }
    const llm: LLM = {
      ...makeLlm({}, past),
      sourceLimits: () => limits,
      quotaReadings: () => plans.map(({ source, model, scope, used, remaining }) => ({ source, windowId: model, scope, used, duration, at: now, reset: now + remaining * hour })),
    }
    const ready = Promise.withResolvers<void>()
    const outside = new OutsideTurns({ llm: () => llm, native: () => undefined, changed: () => ready.resolve() })
    outside.snapshot(since)
    await ready.promise
    const rollup = new UsageRollup({ sessions: sand.sessions, llm: () => llm, outside })
    await rollup.prime(since, () => false)
    const profiles = await rollup.profiles(since, now, () => false)
    expect(profiles).toHaveLength(3)
    for (const { source, window } of limits.flatMap(({ source, windows }) => windows.map(window => ({ source, window })))) {
      const forecast = poolForecast([{ account: source, window }], { profiles, since, periods: [] }, now)!
      expect(forecast.past[0]).toMatchObject({ at: since, estimated: true })
      expect(forecast.past.at(-1)).toMatchObject({ at: now, left: 1 - window.used, estimated: false })
      expect(forecast.past.filter(point => point.breakBefore)).toMatchObject([{ at: window.resetsAt! - duration, left: 1 }])
      expect(forecast.past).toHaveLength(169)
      expect(forecast.ahead[0]).toEqual({ at: now, left: 1 - window.used })
      expect(forecast.ahead.at(-1)?.at).toBe(window.resetsAt!)
      expect(forecast.ahead[1]?.left).toBeCloseTo(1 - window.used - window.used * hour / (now + duration - window.resetsAt!), 6)
    }
  } finally {
    await sand.stop()
  }
})

test('rollup matches reference summarize and history field-for-field across duplicates, multi-step turns, boundaries, appends, relocations, and prices', async () => {
  const sand = await startSand([])
  try {
    const { sessions } = sand
    const chatA = sessions.thread(sand.home)
    const chatB = sessions.thread(sand.home)
    const boundary = Date.UTC(2030, 3, 15, 10, 30, 0)

    chatA.append('usage', makeRecord('early'), { at: boundary - 3_600_000, turn: 'spanning' })
    chatB.append('usage', makeRecord('early'), { at: boundary - 1_000, turn: 'dup-later' })
    chatA.append('usage', makeRecord('span-step2'), { at: boundary + 1_000, turn: 'spanning' })

    chatA.append('usage', makeRecord('fresh-1', { usage: { input: 200, output: 40, cacheRead: 100, cacheWrite: 80, cacheWriteLong: 30 } }), {
      at: boundary,
      turn: 'fresh',
    })
    chatA.append('usage', makeRecord('fresh-2', { usage: { input: 50, output: 10, cacheRead: 25, cacheWrite: 20, cacheWriteLong: 10 } }), {
      at: boundary + 5_000,
      turn: 'fresh',
    })
    chatB.append('usage', makeRecord('api-turn', { model: 'api/gpt', source: 'api', provider: 'openai', billing: 'api' }), {
      at: boundary + 4_000_000,
    })
    chatB.append('usage', makeRecord('unpriced-turn', { model: 'api/mystery', source: 'api', provider: 'openai', billing: 'api' }), {
      at: boundary + 7_200_000,
    })

    const prices: Record<string, ModelPrice> = {
      'claude/opus': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75, cacheWriteLong: 30 },
      'api/gpt': { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2 },
    }
    let currentLlm = makeLlm(prices)
    const rollup = new UsageRollup({ sessions, llm: () => currentLlm })
    const fullHistory = { list: sessions.list, usageSince: () => sessions.entriesOfType('usage') }

    const assertParity = (since: number, zone: string, bucket: 'day' | 'hour') => {
      const query = { since, zone, bucket }
      const expected = summarize({ sessions: fullHistory, llm: currentLlm }, query)
      const actual = rollup.summary(query)
      expect(stripVolatile(actual)).toEqual(stripVolatile(expected))

      const expectedHistory = historyOf(summarize({ sessions: fullHistory, llm: currentLlm }, { since, zone, bucket: 'hour' }))
      const actualHistory = rollup.history({ since, zone })
      expect({ since: actualHistory.since, accounts: actualHistory.accounts, periods: actualHistory.periods }).toEqual(expectedHistory)
    }

    for (const since of [0, boundary - 1, boundary, boundary + 1, boundary + 4_000_000]) {
      assertParity(since, 'UTC', 'day')
      assertParity(since, 'UTC', 'hour')
      assertParity(since, 'Australia/Sydney', 'day')
      assertParity(since, 'Asia/Kolkata', 'hour')
    }

    chatA.append('usage', makeRecord('fresh-3', { usage: { input: 75, output: 15, cacheRead: 0, cacheWrite: 0 } }), {
      at: boundary + 10_000,
      turn: 'fresh',
    })
    chatB.append('usage', makeRecord('after-append', { model: 'api/gpt', source: 'api', provider: 'openai', billing: 'api' }), {
      at: boundary + 10_800_000,
    })
    assertParity(boundary, 'UTC', 'day')
    assertParity(boundary, 'UTC', 'hour')

    chatA.append('usage', makeRecord('api-turn', { model: 'api/gpt', source: 'api', provider: 'openai', billing: 'api', usage: { input: 999, output: 1, cacheRead: 0, cacheWrite: 0 } }), {
      at: boundary + 2_000_000,
    })
    assertParity(boundary, 'UTC', 'day')

    const movedDir = join(sand.home, 'moved')
    mkdirSync(movedDir, { recursive: true })
    const beforeReloc = rollup.summarySlim({ since: boundary, bucket: 'day', zone: 'UTC' })
    expect(isUsageUnchanged(beforeReloc)).toBe(false)
    await sessions.relocate(chatB.id, { cwd: movedDir, project: null, note: 'moved' })
    assertParity(boundary, 'UTC', 'day')

    const beforePrice = rollup.summarySlim({ since: boundary, bucket: 'day', zone: 'UTC' })
    expect(isUsageUnchanged(beforePrice)).toBe(false)
    const unchanged = rollup.summarySlim({ since: boundary, bucket: 'day', zone: 'UTC', ifNoneMatch: beforePrice.rev })
    expect(unchanged).toEqual({ unchanged: true, rev: beforePrice.rev })

    currentLlm = makeLlm({ ...prices, 'api/mystery': { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 } })
    const afterPrice = rollup.summarySlim({ since: boundary, bucket: 'day', zone: 'UTC', ifNoneMatch: beforePrice.rev })
    expect(isUsageUnchanged(afterPrice)).toBe(false)
    expect(afterPrice.rev).not.toBe(beforePrice.rev)
    assertParity(boundary, 'UTC', 'day')
  } finally {
    await sand.stop()
  }
})

test('compact summary and history round-trip losslessly and support ifNoneMatch unchanged responses', async () => {
  const sand = await startSand([])
  try {
    const { sessions } = sand
    const chat = sessions.thread(sand.home)
    const base = Date.UTC(2030, 5, 1, 8, 0, 0)
    chat.append('usage', makeRecord('c1', { usage: { input: 300, output: 50, cacheRead: 1000, cacheWrite: 120, cacheWriteLong: 40 } }), { at: base })
    chat.append('usage', makeRecord('c2', { model: 'api/unpriced', source: 'api', provider: 'openai', billing: 'api' }), { at: base + 3_600_000 })

    const llm = makeLlm({ 'claude/opus': { input: 10, output: 30, cacheRead: 1, cacheWrite: 12, cacheWriteLong: 20 } })
    const rollup = new UsageRollup({ sessions, llm: () => llm })

    const fullSum = rollup.summary({ since: base, bucket: 'day', zone: 'UTC' })
    const compactSum = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC' })
    expect(isUsageUnchanged(compactSum)).toBe(false)
    if (!isUsageUnchanged(compactSum)) {
      const decoded = decodeCompactSummary(compactSum)
      expect(decoded.total).toEqual(fullSum.total)
      expect(decoded.accounts).toEqual(fullSum.accounts)
      expect(decoded.models).toEqual(fullSum.models)
      expect(decoded.unpriced).toEqual(fullSum.unpriced)
      expect(decoded.periods.map(p => ({ key: p.key, models: p.models }))).toEqual(fullSum.periods.map(p => ({ key: p.key, models: p.models })))
      expect(decoded.projects).toEqual([])

      const sum304 = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC', ifNoneMatch: compactSum.rev })
      expect(sum304).toEqual({ unchanged: true, rev: compactSum.rev })
    }

    const fullHist = rollup.history({ since: base, zone: 'UTC' })
    const compactHist = rollup.historySlim({ since: base, zone: 'UTC' })
    expect(isUsageUnchanged(compactHist)).toBe(false)
    if (!isUsageUnchanged(compactHist)) {
      expect(compactHist.accounts).toBeUndefined()
      const decoded = decodeCompactHistory(compactHist, fullSum.accounts)
      expect(decoded.since).toBe(fullHist.since)
      expect(decoded.periods).toEqual(fullHist.periods)
      expect(decoded.accounts).toEqual(fullSum.accounts)

      const hist304 = rollup.historySlim({ since: base, zone: 'UTC', ifNoneMatch: compactHist.rev })
      expect(hist304).toEqual({ unchanged: true, rev: compactHist.rev })
    }

    chat.append('usage', makeRecord('c3'), { at: base + 7_200_000 })
    const afterAppend = rollup.historySlim({ since: base, zone: 'UTC', ifNoneMatch: compactHist.rev })
    expect(isUsageUnchanged(afterAppend)).toBe(false)
  } finally {
    await sand.stop()
  }
})

test('period formatting handles DST transitions and fractional timezone offsets identically to Intl.DateTimeFormat', () => {
  expect(isWholeHourZone('UTC')).toBe(true)
  expect(isWholeHourZone('Australia/Sydney')).toBe(true)
  expect(isWholeHourZone('America/New_York')).toBe(true)
  expect(isWholeHourZone('Asia/Kolkata')).toBe(false)
  expect(isWholeHourZone('Asia/Kathmandu')).toBe(false)
  expect(isWholeHourZone('Australia/Lord_Howe')).toBe(false)

  const reference = (zone: string, bucket: 'day' | 'hour', at: number) => {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      timeZone: zone,
    })
    const parts = Object.fromEntries(fmt.formatToParts(at).map(p => [p.type, p.value]))
    const day = `${parts.year}-${parts.month}-${parts.day}`
    return bucket === 'day' ? day : `${day} ${parts.hour}`
  }

  const samples = [
    Date.UTC(2026, 2, 8, 6, 30),
    Date.UTC(2026, 2, 8, 7, 15),
    Date.UTC(2026, 3, 4, 15, 45),
    Date.UTC(2026, 3, 4, 16, 15),
    Date.UTC(2026, 3, 4, 16, 45),
    Date.UTC(2026, 9, 3, 15, 45),
    Date.UTC(2026, 9, 3, 16, 15),
    Date.UTC(2026, 5, 15, 18, 15),
    Date.UTC(2026, 5, 15, 18, 45),
    Date.UTC(2026, 5, 15, 18, 10),
    Date.UTC(2026, 5, 15, 18, 20),
  ]

  for (const zone of ['UTC', 'America/New_York', 'Australia/Sydney', 'Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Lord_Howe']) {
    const dayKey = periodKeyOf(zone, 'day')
    const hourKey = periodKeyOf(zone, 'hour')
    for (const at of samples) {
      expect(dayKey(at)).toBe(reference(zone, 'day', at))
      expect(hourKey(at)).toBe(reference(zone, 'hour', at))
    }
  }
})

test('rollup incorporates outside turns and invalidates when native sessions adopt a session', async () => {
  const sand = await startSand([])
  try {
    const { sessions } = sand
    const base = Date.UTC(2030, 1, 1, 12, 0, 0)
    let nativeRev = 1
    const nativeIds = new Set<string>(['already-in-sand'])
    const past: PastTurn[] = [
      { source: 'claude', account: 'Claude', provider: 'anthropic', billing: 'plan', model: 'claude/opus', native: 'already-in-sand', at: base, usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 } },
      { source: 'claude', account: 'Claude', provider: 'anthropic', billing: 'plan', model: 'claude/opus', native: 'outside-only', at: base + 1_000, usage: { input: 250, output: 20, cacheRead: 0, cacheWrite: 0 } },
    ]
    const llm = makeLlm({ 'claude/opus': { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 } }, past)
    const ready = Promise.withResolvers<void>()
    const outside = new OutsideTurns({
      llm: () => llm,
      native: () => ({ natives: () => nativeIds, revision: () => nativeRev }),
      changed: ready.resolve,
    })
    const rollup = new UsageRollup({ sessions, llm: () => llm, outside })

    expect(rollup.summary({ since: base, bucket: 'day', zone: 'UTC' }).total.usage.input).toBe(0)
    await ready.promise
    const beforeAdopt = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC' })
    expect(isUsageUnchanged(beforeAdopt)).toBe(false)
    if (!isUsageUnchanged(beforeAdopt)) expect(beforeAdopt.total.usage.input).toBe(250)

    nativeIds.add('outside-only')
    nativeRev++
    const afterAdopt = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC', ifNoneMatch: beforeAdopt.rev })
    expect(isUsageUnchanged(afterAdopt)).toBe(false)
    if (!isUsageUnchanged(afterAdopt)) expect(afterAdopt.total.usage.input).toBe(0)
  } finally {
    await sand.stop()
  }
})

test('deleting the latest chat and reusing its rowid or promoting an older row to usage never loses data', async () => {
  const sand = await startSand([])
  const db = new Database(join(sand.home, 'sand.db'))
  try {
    const { sessions } = sand
    const base = Date.UTC(2030, 6, 1, 10, 0, 0)
    const keeper = sessions.thread(sand.home)
    const doomed = sessions.thread(sand.home)

    keeper.append('usage', makeRecord('k1', { usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0 } }), { at: base })
    keeper.append('note', { text: 'placeholder' }, { at: base + 1_000 })
    doomed.append('usage', makeRecord('d1', { usage: { input: 200, output: 20, cacheRead: 0, cacheWrite: 0 } }), { at: base + 2_000 })

    const rollup = new UsageRollup({ sessions, llm: () => makeLlm({}) })
    expect(rollup.summary({ since: base, bucket: 'day', zone: 'UTC' }).total.usage.input).toBe(300)

    await sessions.remove(doomed.id)
    expect(rollup.summary({ since: base, bucket: 'day', zone: 'UTC' }).total.usage.input).toBe(100)

    keeper.append('usage', makeRecord('reused', { usage: { input: 400, output: 40, cacheRead: 0, cacheWrite: 0 } }), { at: base + 3_000 })
    expect(rollup.summary({ since: base, bucket: 'day', zone: 'UTC' }).total.usage.input).toBe(500)

    const promoted = JSON.stringify(makeRecord('promoted', { usage: { input: 70, output: 7, cacheRead: 0, cacheWrite: 0 } }))
    db.query("update entries set type = 'usage', data = ? where session = ? and type = 'note'").run(promoted, keeper.id)
    expect(rollup.summary({ since: base, bucket: 'day', zone: 'UTC' }).total.usage.input).toBe(570)
  } finally {
    db.close()
    await sand.stop()
  }
})

test('ifNoneMatch invalidates when limit status, limit updated, window status, or fallback model label changes', async () => {
  const sand = await startSand([])
  try {
    const { sessions } = sand
    const chat = sessions.thread(sand.home)
    const base = Date.UTC(2030, 7, 1, 12, 0, 0)
    chat.append('usage', makeRecord('lim-1'), { at: base })

    let currentLimits: Limits = {
      source: 'claude',
      status: 'ok',
      updated: 1_000,
      windows: [{ id: 'five', label: '5-hour', used: 0.25, duration: 18_000_000, resetsAt: base + 3_600_000, status: 'ok' }],
    }
    let opusLabel = 'Opus'
    const llm: LLM = {
      ...makeLlm({ 'claude/opus': { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 } }),
      sourceLimits: () => [currentLimits],
      find: (id: string) => (id === 'opus' ? ({ id: 'opus', label: opusLabel } as ModelInfo) : undefined),
    }

    const rollup = new UsageRollup({ sessions, llm: () => llm })
    const initial = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC' })
    expect(isUsageUnchanged(initial)).toBe(false)

    currentLimits = { ...currentLimits, status: 'rate-limited' }
    const afterLimStatus = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC', ifNoneMatch: initial.rev })
    expect(isUsageUnchanged(afterLimStatus)).toBe(false)

    currentLimits = { ...currentLimits, updated: 2_000 }
    const afterLimUpdated = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC', ifNoneMatch: afterLimStatus.rev })
    expect(isUsageUnchanged(afterLimUpdated)).toBe(false)

    currentLimits = { ...currentLimits, windows: [{ ...currentLimits.windows[0]!, status: 'warning' }] }
    const afterWinStatus = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC', ifNoneMatch: afterLimUpdated.rev })
    expect(isUsageUnchanged(afterWinStatus)).toBe(false)

    opusLabel = 'Claude Opus'
    const afterModelLabel = rollup.summarySlim({ since: base, bucket: 'day', zone: 'UTC', ifNoneMatch: afterWinStatus.rev })
    expect(isUsageUnchanged(afterModelLabel)).toBe(false)
    if (!isUsageUnchanged(afterModelLabel)) {
      expect(afterModelLabel.models[0]?.label).toBe('Claude Opus')
    }
  } finally {
    await sand.stop()
  }
})


test('a warmed page serves all standard ranges directly while the CLI scan is unresolved, then publishes new turns', async () => {
  const sand = await startSand([])
  const scan = Promise.withResolvers<PastTurn[]>()
  let ready = Promise.withResolvers<void>()
  const at = Date.now()
  const duration = 5 * 3_600_000
  const reset = at + duration
  const llm: LLM = {
    ...makeLlm({}),
    pastTurns: () => scan.promise,
    sourceLimits: () => [{ source: 'claude', updated: at, windows: [{ id: 'five', label: '5-hour', duration, used: 0.2, resetsAt: reset }] }],
    quotaReadings: () => [{ source: 'claude', windowId: 'five', at, reset, duration, used: 0.2, scope: null }],
  }
  let reads = 0
  const sessions = { ...sand.sessions, usageWatermark: () => { reads++; return sand.sessions.usageWatermark() } }
  const outside = new OutsideTurns({ llm: () => llm, native: () => undefined, changed: () => handlers.warm.schedule(0) })
  const handlers = usageHandlers({ sessions, outside, llm: () => llm }, () => ready.resolve(), error => ready.reject(error))
  try {
    const chat = sand.sessions.thread(sand.home)
    chat.append('usage', makeRecord('one'))
    handlers.warm.schedule(0)
    await ready.promise
    const before = reads
    for (const range of ['24h', '7d', '30d', '90d'] as const) {
      const summary = handlers.summarySlim({ ...usageQuery(range), cached: true })
      expect(summary).toMatchObject({ total: { turns: 1 } })
    }
    expect(handlers.historySlim({ since: 0, zone: 'UTC', includeAccounts: true, cached: true })).toMatchObject({
      profiles: [{ account: 'claude', id: 'five', readings: [{ at, reset, used: 0.2 }] }],
    })
    expect(reads).toBe(before)
    ready = Promise.withResolvers<void>()
    chat.append('usage', makeRecord('two'))
    expect(await handlers.summarySlim({ ...usageQuery('30d'), cached: false })).toMatchObject({ total: { turns: 2 } })
    expect(await handlers.historySlim({ since: 0, zone: 'UTC', includeAccounts: true, cached: false })).toMatchObject({
      profiles: [{ account: 'claude', id: 'five', readings: [{ at, reset, used: 0.2 }] }],
    })
    handlers.warm.schedule(0)
    await ready.promise
    expect(handlers.summarySlim({ ...usageQuery('30d'), cached: true })).toMatchObject({ total: { turns: 2 } })
    ready = Promise.withResolvers<void>()
    scan.resolve([{ at, native: 'outside', model: 'claude/opus', source: 'claude', usage: makeRecord('cli').usage }])
    await ready.promise
    expect(handlers.summarySlim({ ...usageQuery('30d'), cached: true })).toMatchObject({ total: { turns: 3 } })
    expect(handlers.summarySlim({ ...usageQuery('30d'), origin: 'outside', cached: true })).toMatchObject({ total: { turns: 1 } })
  } finally {
    scan.resolve([])
    handlers.warm.stop()
    await sand.stop()
  }
})

test('concurrent uncached requests share paged startup and do not block the next timer', async () => {
  const sand = await startSand([])
  const llm = () => makeLlm({})
  const outside = new OutsideTurns({ llm, native: () => undefined, changed() {} })
  const handlers = usageHandlers({ sessions: sand.sessions, outside, llm })
  try {
    const chat = sand.sessions.thread(sand.home)
    for (let i = 0; i < 520; i++) chat.append('usage', makeRecord(`u${i}`))
    const query = usageQuery('30d')
    let yielded = false
    const tick = setTimeout(() => { yielded = true }, 0)
    const [summary, compact] = await Promise.all([handlers.summary(query), handlers.summarySlim(query)])
    clearTimeout(tick)
    expect(yielded).toBe(true)
    expect(summary.total.turns).toBe(520)
    expect(compact).toMatchObject({ total: { turns: 520 } })
  } finally {
    handlers.warm.stop()
    await sand.stop()
  }
})
