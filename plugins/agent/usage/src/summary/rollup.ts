import type { Billing, LLM, ModelPrice, Usage, UsageRecord } from '@sand/accounts/contract'
import type { Sessions, UsageRow, UsageWatermark } from '@sand/chats/contract'
import { grouped } from '@sand/util'
import type {
  AccountUsage,
  ModelUsage,
  PeriodUsage,
  ProjectUsage,
  UnpricedModel,
  UsageBucket,
  UsageOrigin,
  UsageQuery,
  UsageSummary,
  UsageTotals,
} from '../contract'
import {
  type CompactHistoryPeriod,
  type CompactSpendRow,
  type CompactUsageHistory,
  encodeCompactHistory,
  encodeCompactSummary,
  type UsageHistorySlimResponse,
  type UsageSummarySlimResponse,
} from '../contract/compact'
import { isBilled } from '../contract/billed'
import { profileOf, type Activity } from '../forecast/calibrate'
import type { HourUsage, Spend, UsageHistory } from '../forecast/history'
import { limitsOf } from '../limits'
import { byCost, costOf, emptyTotals, emptyUsage, sumUsage, tokensOf } from '../records'
import { accountBook } from './accounts'
import { type AccountId, identityResolver, knownAccounts } from './identity'
import { modelLabels, nameOf } from './models'
import type { OutsideTurns } from './outside'
import { isWholeHourZone, periodKeyOf } from './periods'
import { summarize, type UsageEntries } from './summarize'
import type { Turn } from './turns'

const HOUR_MS = 3_600_000

export type RollupSessions = UsageEntries & Partial<Pick<Sessions, 'usageWatermark' | 'usageAll' | 'usageAfter' | 'usagePage'>>

export interface RollupSources {
  sessions: RollupSessions
  llm(): LLM | undefined
  outside?: OutsideTurns
}

export interface SummarySlimQuery extends UsageQuery {
  ifNoneMatch?: string
}

export interface HistoryQueryInput {
  since: number
  zone: string
}

export interface HistorySlimQuery extends HistoryQueryInput {
  includeAccounts?: boolean
  ifNoneMatch?: string
}

interface RawIdentity {
  source?: string
  account?: string
  provider?: string
  billing?: Billing
  plan?: string
  pc?: string
  pcName?: string
}

interface SeriesInfo {
  id: number
  key: string
  identityKey: string
  identity: RawIdentity
  model: string
}

interface CwdTotals {
  usage: Usage
  turns: number
}

interface HourlyBucket {
  seriesId: number
  usage: Usage
  turns: number
  byCwd: Map<string, CwdTotals>
}

interface StoredTurn {
  turn: Turn
  hour: number
  seriesId: number
  cwd: string
}

interface OriginStore {
  turnsByHour: Map<number, Turn[]>
  seriesByKey: Map<string, number>
  series: SeriesInfo[]
  buckets: Map<number, Map<number, HourlyBucket>>
  hourKeys: number[]
  dirtyKeys: boolean
  models: Set<string>
}

interface HashState {
  h1: number
  h2: number
}

function mixNum(state: HashState, value: number): void {
  const lo = value | 0
  const hi = Math.floor(value / 4_294_967_296) | 0
  state.h1 = Math.imul(state.h1 ^ lo, 0x01000193)
  state.h2 = Math.imul(state.h2 ^ hi, 0x85ebca6b)
  state.h1 = Math.imul(state.h1 ^ hi, 0x01000193)
  state.h2 = Math.imul(state.h2 ^ lo, 0xc2b2ae35)
}

function mixStr(state: HashState, value: string | undefined): void {
  if (!value) {
    mixNum(state, 0xff)
    return
  }
  mixNum(state, value.length)
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    state.h1 = Math.imul(state.h1 ^ code, 0x01000193)
    state.h2 = Math.imul(state.h2 ^ (code + i), 0x85ebca6b)
  }
}

function createOriginStore(): OriginStore {
  return {
    turnsByHour: new Map(),
    seriesByKey: new Map(),
    series: [],
    buckets: new Map(),
    hourKeys: [],
    dirtyKeys: false,
    models: new Set(),
  }
}

function clearOriginStore(store: OriginStore): void {
  store.turnsByHour.clear()
  store.seriesByKey.clear()
  store.series = []
  store.buckets.clear()
  store.hourKeys = []
  store.dirtyKeys = false
  store.models.clear()
}

function ensureHourKeys(store: OriginStore): number[] {
  if (store.dirtyKeys) {
    store.hourKeys = [...store.buckets.keys()].sort((a, b) => a - b)
    store.dirtyKeys = false
  }
  return store.hourKeys
}

function lowerBound(sorted: number[], target: number): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid]! < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

function identityKeyOf(turn: RawIdentity): string {
  return `${turn.source ?? ''}\x1f${turn.account ?? ''}\x1f${turn.provider ?? ''}\x1f${turn.billing ?? ''}\x1f${turn.plan ?? ''}\x1f${turn.pc ?? ''}\x1f${turn.pcName ?? ''}`
}

function rawIdentityOf(turn: Turn): RawIdentity {
  return {
    ...(turn.source !== undefined && { source: turn.source }),
    ...(turn.account !== undefined && { account: turn.account }),
    ...(turn.provider !== undefined && { provider: turn.provider }),
    ...(turn.billing !== undefined && { billing: turn.billing }),
    ...(turn.plan !== undefined && { plan: turn.plan }),
    ...(turn.pc !== undefined && { pc: turn.pc }),
    ...(turn.pcName !== undefined && { pcName: turn.pcName }),
  }
}

function addUsageInto(into: Usage, from: Usage): void {
  into.input += from.input
  into.output += from.output
  into.cacheRead += from.cacheRead
  into.cacheWrite += from.cacheWrite
  if (from.cacheWriteLong) into.cacheWriteLong = (into.cacheWriteLong ?? 0) + from.cacheWriteLong
}

function addBucketUsage<T extends UsageTotals>(totals: T, usage: Usage, turns: number, price: ModelPrice | undefined, billed: boolean): T {
  addUsageInto(totals.usage, usage)
  totals.turns += turns
  if (!price) {
    totals.unpriced += turns
    return totals
  }
  const cost = costOf(usage, price)
  totals.cost += cost
  if (billed) totals.billed += cost
  return totals
}

function parseUsageRecord(raw: string): UsageRecord | undefined {
  try {
    const parsed = JSON.parse(raw) as UsageRecord | null
    if (!parsed || typeof parsed !== 'object' || typeof parsed.id !== 'string' || !parsed.usage) return undefined
    return parsed
  } catch {
    return undefined
  }
}

function rowTurnKey(row: UsageRow, record: UsageRecord): string {
  return [row.turn || record.id, record.model, record.source, record.pc].join('\n')
}

function seriesIdFor(store: OriginStore, turn: Turn): number {
  const idKey = identityKeyOf(turn)
  const sKey = `${idKey}\x1e${turn.model}`
  const existing = store.seriesByKey.get(sKey)
  if (existing !== undefined) return existing
  const id = store.series.length
  store.seriesByKey.set(sKey, id)
  store.series.push({
    id,
    key: sKey,
    identityKey: idKey,
    identity: rawIdentityOf(turn),
    model: turn.model,
  })
  store.models.add(turn.model)
  return id
}

function addTurnToStore(store: OriginStore, turn: Turn, cwd: string): { hour: number; seriesId: number } {
  const hour = Math.floor(turn.at / HOUR_MS)
  const seriesId = seriesIdFor(store, turn)

  let hourTurns = store.turnsByHour.get(hour)
  if (!hourTurns) {
    hourTurns = []
    store.turnsByHour.set(hour, hourTurns)
  }
  hourTurns.push(turn)

  let hourBuckets = store.buckets.get(hour)
  if (!hourBuckets) {
    hourBuckets = new Map()
    store.buckets.set(hour, hourBuckets)
    store.dirtyKeys = true
  }
  let bucket = hourBuckets.get(seriesId)
  if (!bucket) {
    bucket = { seriesId, usage: emptyUsage(), turns: 0, byCwd: new Map() }
    hourBuckets.set(seriesId, bucket)
  }
  addUsageInto(bucket.usage, turn.usage)
  bucket.turns += 1

  let cwdTotals = bucket.byCwd.get(cwd)
  if (!cwdTotals) {
    cwdTotals = { usage: emptyUsage(), turns: 0 }
    bucket.byCwd.set(cwd, cwdTotals)
  }
  addUsageInto(cwdTotals.usage, turn.usage)
  cwdTotals.turns += 1

  return { hour, seriesId }
}

function addStepUsageToStore(store: OriginStore, hour: number, seriesId: number, cwd: string, usage: Usage): void {
  const bucket = store.buckets.get(hour)?.get(seriesId)
  if (!bucket) return
  addUsageInto(bucket.usage, usage)
  const cwdTotals = bucket.byCwd.get(cwd)
  if (cwdTotals) addUsageInto(cwdTotals.usage, usage)
}

function llmFingerprint(llm: LLM | undefined, models: Iterable<string>): string {
  const state: HashState = { h1: 0x811c9dc5, h2: 0x9e3779b9 }
  if (!llm) return 'none'
  const accounts = llm.accounts?.() ?? []
  mixNum(state, accounts.length)
  for (const acc of accounts) {
    mixStr(state, acc.id)
    mixStr(state, acc.account)
    mixStr(state, acc.kind)
    mixStr(state, acc.label)
    mixStr(state, acc.provider)
    mixStr(state, acc.billing)
    mixStr(state, acc.plan)
    mixStr(state, acc.pc)
    mixStr(state, acc.via)
    mixNum(state, acc.reportsLimits === undefined ? 2 : acc.reportsLimits ? 1 : 0)
  }
  const limits = limitsOf(llm)
  mixNum(state, limits.length)
  for (const lim of limits) {
    mixStr(state, lim.source)
    mixStr(state, lim.pc)
    mixStr(state, lim.pcName)
    mixStr(state, lim.status)
    mixNum(state, lim.updated)
    mixNum(state, lim.windows.length)
    for (const w of lim.windows) {
      mixStr(state, w.id)
      mixStr(state, w.label)
      mixStr(state, w.status)
      mixNum(state, Math.round(w.used * 1e6))
      mixNum(state, w.duration ?? -1)
      mixNum(state, w.resetsAt ?? -1)
    }
  }
  const sortedModels = [...models].sort()
  mixNum(state, sortedModels.length)
  for (const model of sortedModels) {
    mixStr(state, model)
    const price = llm.price?.(model)
    if (price) {
      mixNum(state, 1)
      mixNum(state, Math.round(price.input * 1e6))
      mixNum(state, Math.round(price.output * 1e6))
      mixNum(state, Math.round(price.cacheRead * 1e6))
      mixNum(state, Math.round(price.cacheWrite * 1e6))
      mixNum(state, Math.round((price.cacheWriteLong ?? -1) * 1e6))
    } else {
      mixNum(state, 0)
    }
    const found = llm.find?.(model)
    const byName = llm.find?.(nameOf(model))
    mixStr(state, found?.label)
    mixStr(state, found?.source)
    mixStr(state, byName?.label)
  }
  return `${(state.h1 >>> 0).toString(36)}-${(state.h2 >>> 0).toString(36)}`
}

function hashRevision(parts: string[]): string {
  const state: HashState = { h1: 0x811c9dc5, h2: 0x9e3779b9 }
  for (const part of parts) mixStr(state, part)
  return `u1-${(state.h1 >>> 0).toString(36)}-${(state.h2 >>> 0).toString(36)}`
}

interface ResolvedSeries {
  id: AccountId
  model: string
  modelName: string
  modelLabel: string
  price: ModelPrice | undefined
  billed: boolean
  accountTotals?: AccountUsage
  modelTotals?: ModelUsage
  unpricedEntry?: UnpricedModel
  accountIdx?: number
}

function resolveStoreSeries(store: OriginStore, llm: LLM | undefined, known: ReturnType<typeof knownAccounts>): ResolvedSeries[] {
  const identify = identityResolver(llm, known)
  const labelOf = modelLabels(llm)
  const priceCache = new Map<string, ModelPrice | undefined>()
  const nameCache = new Map<string, string>()

  return store.series.map(info => {
    const id = identify({ ...info.identity, model: info.model })
    let price: ModelPrice | undefined
    if (priceCache.has(info.model)) {
      price = priceCache.get(info.model)
    } else {
      price = llm?.price?.(info.model)
      priceCache.set(info.model, price)
    }
    let modelName = nameCache.get(info.model)
    if (modelName === undefined) {
      modelName = nameOf(info.model)
      nameCache.set(info.model, modelName)
    }
    return {
      id,
      model: info.model,
      modelName,
      modelLabel: labelOf(info.model),
      price,
      billed: isBilled(id.billing),
    }
  })
}

class UsageRollup {
  private readonly instance = crypto.randomUUID()
  private watermark: UsageWatermark | undefined
  private priming?: Promise<void>
  private sandVersion = 0
  private cwdVersion = 0
  private sessionCwds = new Map<string, string>()
  private seenRecords = new Map<string, number>()
  private turnsByKey = new Map<string, StoredTurn>()
  private readonly sand = createOriginStore()
  private outside = createOriginStore()
  private outsideRevision = ''

  constructor(private readonly sources: RollupSources) {}

  async prime(since: number, stopped: () => boolean) {
    const snapshot = this.sources.outside?.snapshot(since)
    if (snapshot && snapshot.revision !== this.outsideRevision) {
      const next = createOriginStore()
      for (const [index, turn] of snapshot.turns.entries()) {
        if (index && index % 512 === 0) await Bun.sleep(0)
        if (stopped()) return
        addTurnToStore(next, turn, turn.cwd ?? '')
      }
      this.outside = next
      this.outsideRevision = snapshot.revision
    }
    await this.primeSand(stopped)
  }

  primeSand(stopped: () => boolean) {
    if (this.watermark) return
    return this.priming ??= this.loadSand(stopped).finally(() => { this.priming = undefined })
  }

  private async loadSand(stopped: () => boolean) {
    const { sessions } = this.sources
    if (!sessions.usagePage || !sessions.usageWatermark) return
    const before = sessions.usageWatermark()
    this.refreshSessionCwds()
    let at = Number.MIN_SAFE_INTEGER
    let rowid = 0
    while (!stopped() && !this.watermark) {
      const page = sessions.usagePage(at, rowid)
      const last = page.at(-1)
      if (!last) {
        this.watermark = before
        this.sandVersion++
        return
      }
      this.ingest(page)
      at = last.at
      rowid = last.rowid
      await Bun.sleep(0)
    }
  }

  async profiles(since: number, now: number, stopped: () => boolean) {
    const llm = this.sources.llm()
    const limits = limitsOf(llm).filter(limit => !limit.pc)
    if (!limits.length) return []
    const snapshots = llm?.quotaReadings?.(since) ?? []
    const activity = new Map<string, Activity[]>()
    const identify = identityResolver(llm)
    const prices = new Map<string, ModelPrice | undefined>()
    let processed = 0
    for (const store of this.storesFor(undefined)) {
      for (const [hour, turns] of store.turnsByHour) {
        if ((hour + 1) * HOUR_MS <= since) continue
        for (const turn of turns) {
          if (turn.at < since) continue
          if (++processed % 512 === 0) await Bun.sleep(0)
          if (stopped()) return []
          const account = identify(turn).key
          if (!prices.has(turn.model)) prices.set(turn.model, llm?.price?.(turn.model))
          const price = prices.get(turn.model)
          grouped(activity, account, () => []).push({ at: turn.at, model: turn.model, cost: price ? costOf(turn.usage, price) : 0, tokens: tokensOf(turn.usage) })
        }
      }
    }
    return limits.flatMap(({ source, windows, updated }) => windows.map(window => profileOf(source, window, snapshots, activity.get(source) ?? [], now, updated)))
  }

  summary(query: UsageQuery): UsageSummary {
    const llm = this.sources.llm()
    if (!this.canUseIncremental()) {
      const outside = query.origin === 'sand' ? [] : (this.sources.outside?.turns(query.since) ?? [])
      return summarize({ sessions: this.sources.sessions, llm, outside }, query)
    }
    this.sync(query.origin, query.since)
    const rev = this.revision('summary', query.since, query.bucket, query.zone, query.origin, false, llm)
    return { ...this.computeSummary(query, llm, true), rev }
  }

  summarySlim(query: SummarySlimQuery): UsageSummarySlimResponse {
    const llm = this.sources.llm()
    if (!this.canUseIncremental()) {
      const full = this.summary(query)
      const { until: _, rev: __, ...stable } = full
      const rev = full.rev ?? hashRevision(['fallback-summary', JSON.stringify(stable)])
      if (query.ifNoneMatch && query.ifNoneMatch === rev) return { unchanged: true, rev }
      return encodeCompactSummary(full, rev)
    }
    this.sync(query.origin, query.since)
    const rev = this.revision('summary-slim', query.since, query.bucket, query.zone, query.origin, false, llm)
    if (query.ifNoneMatch && query.ifNoneMatch === rev) return { unchanged: true, rev }
    return encodeCompactSummary(this.computeSummary(query, llm, false), rev)
  }

  history(query: HistoryQueryInput): UsageHistory {
    const llm = this.sources.llm()
    if (!this.canUseIncremental()) {
      const full = this.summary({ since: query.since, bucket: 'hour', zone: query.zone })
      return {
        since: full.since,
        accounts: full.accounts,
        periods: full.periods.map(period => ({
          key: period.key,
          accounts: Object.fromEntries(
            Object.entries(period.accounts).map(([account, totals]) => [
              account,
              { cost: totals.cost, tokens: tokensOf(totals.usage), ...(totals.unpriced && { unpriced: true }) },
            ]),
          ),
        })),
      }
    }
    this.sync(undefined, query.since)
    const rev = this.revision('history', query.since, 'hour', query.zone, undefined, true, llm)
    return { ...this.computeHistory(query, llm), rev }
  }

  historySlim(query: HistorySlimQuery): UsageHistorySlimResponse {
    const llm = this.sources.llm()
    const includeAccounts = query.includeAccounts === true
    if (!this.canUseIncremental()) {
      const full = this.history(query)
      const { rev: _, ...stable } = full
      const rev = full.rev ?? hashRevision(['fallback-history', includeAccounts ? '1' : '0', JSON.stringify(stable)])
      if (query.ifNoneMatch && query.ifNoneMatch === rev) return { unchanged: true, rev }
      return encodeCompactHistory(full, rev, includeAccounts)
    }
    this.sync(undefined, query.since)
    const rev = this.revision('history-slim', query.since, 'hour', query.zone, undefined, includeAccounts, llm)
    if (query.ifNoneMatch && query.ifNoneMatch === rev) return { unchanged: true, rev }
    return this.computeCompactHistory(query, llm, rev, includeAccounts)
  }

  private canUseIncremental(): boolean {
    const { sessions } = this.sources
    return Boolean(sessions.usageWatermark && sessions.usageAll && sessions.usageAfter)
  }

  private sync(origin: UsageOrigin | undefined, since: number): void {
    if (origin !== 'outside') this.syncSand()
    if (origin !== 'sand') this.syncOutside(since)
  }

  private refreshSessionCwds(): boolean {
    const nextList = this.sources.sessions.list()
    let changed = false
    const seen = new Set<string>()
    for (const info of nextList) {
      seen.add(info.id)
      const prev = this.sessionCwds.get(info.id)
      if (prev !== info.cwd) {
        if (prev !== undefined) changed = true
        this.sessionCwds.set(info.id, info.cwd)
      }
    }
    if (seen.size !== this.sessionCwds.size) {
      for (const id of this.sessionCwds.keys()) {
        if (!seen.has(id)) {
          this.sessionCwds.delete(id)
          changed = true
        }
      }
    }
    if (changed) this.cwdVersion++
    return changed
  }

  private syncSand(): void {
    const { sessions } = this.sources
    const next = sessions.usageWatermark!()
    const prev = this.watermark
    const cwdsChanged = !prev || next.chatSeq !== prev.chatSeq || next.epoch !== prev.epoch ? this.refreshSessionCwds() : false

    const needsFullRebuild =
      !prev ||
      next.epoch !== prev.epoch ||
      next.count < prev.count ||
      next.rev - prev.rev !== next.count - prev.count

    if (needsFullRebuild) {
      this.rebuildSand(sessions.usageAll!())
      this.sandVersion++
      this.watermark = next
      return
    }

    if (next.count > prev.count) {
      const appended = sessions.usageAfter!(prev.maxRowid)
      const ok = appended.length === next.count - prev.count && this.appendSandRows(appended)
      if (!ok) this.rebuildSand(sessions.usageAll!())
      else if (cwdsChanged) this.rebuildSandBucketsFromTurns()
      this.sandVersion++
      this.watermark = next
      return
    }

    if (cwdsChanged) {
      this.rebuildSandBucketsFromTurns()
      this.sandVersion++
    }
    this.watermark = next
  }

  private rebuildSand(rows: UsageRow[]): void {
    this.seenRecords.clear()
    this.turnsByKey.clear()
    clearOriginStore(this.sand)
    this.ingest(rows)
  }

  private ingest(rows: UsageRow[]) {
    for (const row of rows) {
      const record = parseUsageRecord(row.data)
      if (!record) continue
      if (this.seenRecords.has(record.id)) continue
      this.seenRecords.set(record.id, row.at)

      const tKey = rowTurnKey(row, record)
      const existing = this.turnsByKey.get(tKey)
      if (existing) {
        existing.turn.usage = sumUsage(existing.turn.usage, record.usage)
        addStepUsageToStore(this.sand, existing.hour, existing.seriesId, existing.cwd, record.usage)
        continue
      }

      const { id: _, model, ...tags } = record
      const turn: Turn = {
        ...tags,
        at: row.at,
        session: row.session,
        model: model ?? 'unknown',
      }
      const cwd = this.sessionCwds.get(row.session) ?? ''
      const location = addTurnToStore(this.sand, turn, cwd)
      this.turnsByKey.set(tKey, { turn, ...location, cwd })
    }
  }

  private appendSandRows(rows: UsageRow[]): boolean {
    for (const row of rows) {
      const record = parseUsageRecord(row.data)
      if (!record) continue
      const prevRecordAt = this.seenRecords.get(record.id)
      if (prevRecordAt !== undefined) {
        if (row.at < prevRecordAt) return false
        continue
      }
      this.seenRecords.set(record.id, row.at)

      const tKey = rowTurnKey(row, record)
      const existing = this.turnsByKey.get(tKey)
      if (existing) {
        if (row.at < existing.turn.at) return false
        existing.turn.usage = sumUsage(existing.turn.usage, record.usage)
        addStepUsageToStore(this.sand, existing.hour, existing.seriesId, existing.cwd, record.usage)
        continue
      }

      const { id: _, model, ...tags } = record
      const turn: Turn = {
        ...tags,
        at: row.at,
        session: row.session,
        model: model ?? 'unknown',
      }
      const cwd = this.sessionCwds.get(row.session) ?? ''
      const location = addTurnToStore(this.sand, turn, cwd)
      this.turnsByKey.set(tKey, { turn, ...location, cwd })
    }
    return true
  }

  private rebuildSandBucketsFromTurns(): void {
    clearOriginStore(this.sand)
    for (const stored of this.turnsByKey.values()) {
      const cwd = stored.turn.session ? (this.sessionCwds.get(stored.turn.session) ?? '') : ''
      const location = addTurnToStore(this.sand, stored.turn, cwd)
      stored.hour = location.hour
      stored.seriesId = location.seriesId
      stored.cwd = cwd
    }
  }

  private syncOutside(since: number): void {
    const outside = this.sources.outside
    if (!outside) {
      if (this.outsideRevision !== 'empty') {
        clearOriginStore(this.outside)
        this.outsideRevision = 'empty'
      }
      return
    }
    const snap = outside.snapshot(since)
    if (snap.revision === this.outsideRevision) return
    clearOriginStore(this.outside)
    for (const turn of snap.turns) {
      addTurnToStore(this.outside, turn, turn.cwd ?? '')
    }
    this.outsideRevision = snap.revision
  }

  private storesFor(origin: UsageOrigin | undefined): OriginStore[] {
    if (origin === 'sand') return [this.sand]
    if (origin === 'outside') return [this.outside]
    return [this.sand, this.outside]
  }

  private revision(
    kind: string,
    since: number,
    bucket: UsageBucket,
    zone: string,
    origin: UsageOrigin | undefined,
    includeAccounts: boolean,
    llm: LLM | undefined,
  ): string {
    const models = new Set<string>()
    for (const store of this.storesFor(origin)) {
      for (const m of store.models) models.add(m)
    }
    return hashRevision([
      this.instance,
      kind,
      String(since),
      bucket,
      zone,
      origin ?? 'all',
      includeAccounts ? '1' : '0',
      origin === 'outside' ? '0' : String(this.sandVersion),
      origin === 'sand' ? '0' : this.outsideRevision,
      String(this.cwdVersion),
      llmFingerprint(llm, models),
    ])
  }

  private computeSummary(query: UsageQuery, llm: LLM | undefined, includeProjectsAndPeriodAccounts: boolean): UsageSummary {
    const known = knownAccounts(llm)
    const accounts = accountBook(known, llm)
    const models = new Map<string, ModelUsage>()
    const unpriced = new Map<string, UnpricedModel>()
    const periods = new Map<string, PeriodUsage>()
    const projects = new Map<string, ProjectUsage>()
    const total = emptyTotals()
    const keyOf = periodKeyOf(query.zone, query.bucket)
    const wholeHour = isWholeHourZone(query.zone)
    const sinceHour = Math.floor(query.since / HOUR_MS)
    const exactHourBoundary = query.since === sinceHour * HOUR_MS

    const bindResolved = (entry: ResolvedSeries) => {
      entry.accountTotals ??= accounts.add(entry.id)
      entry.modelTotals ??= grouped(models, `${entry.id.key}\n${entry.model}`, () => ({
        ...emptyTotals(),
        model: entry.model,
        name: entry.modelName,
        label: entry.modelLabel,
        provider: entry.id.provider,
        account: entry.id.key,
      }))
      if (!entry.price && entry.id.billing !== 'local') {
        entry.unpricedEntry ??= grouped(unpriced, entry.modelName, () => ({ model: entry.modelName, turns: 0, tokens: 0 }))
      }
      return entry
    }

    const applyResolved = (pKey: string, entry: ResolvedSeries, usage: Usage, turns: number) => {
      bindResolved(entry)
      addBucketUsage(total, usage, turns, entry.price, entry.billed)
      addBucketUsage(entry.accountTotals!, usage, turns, entry.price, entry.billed)
      addBucketUsage(entry.modelTotals!, usage, turns, entry.price, entry.billed)
      if (entry.unpricedEntry) {
        entry.unpricedEntry.turns += turns
        entry.unpricedEntry.tokens += tokensOf(usage)
      }
      const period = grouped(periods, pKey, (): PeriodUsage => ({ key: pKey, accounts: {}, models: {} }))
      if (includeProjectsAndPeriodAccounts) {
        addBucketUsage((period.accounts[entry.id.key] ??= emptyTotals()), usage, turns, entry.price, entry.billed)
      }
      addBucketUsage((period.models[entry.modelName] ??= emptyTotals()), usage, turns, entry.price, entry.billed)
    }

    for (const store of this.storesFor(query.origin)) {
      const hourKeys = ensureHourKeys(store)
      const startIdx = lowerBound(hourKeys, sinceHour)
      if (startIdx >= hourKeys.length) continue

      const resolved = resolveStoreSeries(store, llm, known)
      const isSand = store === this.sand

      for (let i = startIdx; i < hourKeys.length; i++) {
        const hour = hourKeys[i]!
        if (!wholeHour || (!exactHourBoundary && hour === sinceHour)) {
          const turns = store.turnsByHour.get(hour)
          if (!turns) continue
          for (const turn of turns) {
            if (turn.at < query.since) continue
            const sId = store.seriesByKey.get(`${identityKeyOf(turn)}\x1e${turn.model}`)!
            const entry = resolved[sId]!
            applyResolved(keyOf(turn.at), entry, turn.usage, 1)
            if (includeProjectsAndPeriodAccounts) {
              const cwd = isSand ? (turn.session ? (this.sessionCwds.get(turn.session) ?? '') : '') : (turn.cwd ?? '')
              addBucketUsage(grouped(projects, cwd, () => ({ ...emptyTotals(), cwd })), turn.usage, 1, entry.price, entry.billed)
            }
          }
          continue
        }

        const pKey = keyOf(hour * HOUR_MS)
        const hourBuckets = store.buckets.get(hour)
        if (!hourBuckets) continue
        for (const bucket of hourBuckets.values()) {
          const entry = resolved[bucket.seriesId]!
          applyResolved(pKey, entry, bucket.usage, bucket.turns)
          if (includeProjectsAndPeriodAccounts) {
            for (const [cwd, cwdTotals] of bucket.byCwd) {
              addBucketUsage(grouped(projects, cwd, () => ({ ...emptyTotals(), cwd })), cwdTotals.usage, cwdTotals.turns, entry.price, entry.billed)
            }
          }
        }
      }
    }

    return {
      ...query,
      until: Date.now(),
      total,
      accounts: accounts.finish(),
      models: [...models.values()].sort(byCost),
      unpriced: [...unpriced.values()].sort((a, b) => b.tokens - a.tokens),
      periods: [...periods.values()].sort((a, b) => a.key.localeCompare(b.key)),
      projects: includeProjectsAndPeriodAccounts ? [...projects.values()].sort(byCost) : [],
    }
  }

  private computeHistory(query: HistoryQueryInput, llm: LLM | undefined): UsageHistory {
    const known = knownAccounts(llm)
    const accounts = accountBook(known, llm)
    const periods = new Map<string, Record<string, Spend>>()
    const keyOf = periodKeyOf(query.zone, 'hour')
    const wholeHour = isWholeHourZone(query.zone)
    const sinceHour = Math.floor(query.since / HOUR_MS)
    const exactHourBoundary = query.since === sinceHour * HOUR_MS

    const apply = (pKey: string, entry: ResolvedSeries, usage: Usage, turns: number) => {
      entry.accountTotals ??= accounts.add(entry.id)
      addBucketUsage(entry.accountTotals, usage, turns, entry.price, entry.billed)

      let byAccount = periods.get(pKey)
      if (!byAccount) {
        byAccount = {}
        periods.set(pKey, byAccount)
      }
      const existing = byAccount[entry.id.key]
      const cost = entry.price ? costOf(usage, entry.price) : 0
      const tokens = tokensOf(usage)
      const unpriced = !entry.price
      if (existing) {
        existing.cost += cost
        existing.tokens += tokens
        if (unpriced) existing.unpriced = true
      } else {
        byAccount[entry.id.key] = unpriced ? { cost, tokens, unpriced: true } : { cost, tokens }
      }
    }

    for (const store of this.storesFor(undefined)) {
      const hourKeys = ensureHourKeys(store)
      const startIdx = lowerBound(hourKeys, sinceHour)
      if (startIdx >= hourKeys.length) continue
      const resolved = resolveStoreSeries(store, llm, known)

      for (let i = startIdx; i < hourKeys.length; i++) {
        const hour = hourKeys[i]!
        if (!wholeHour || (!exactHourBoundary && hour === sinceHour)) {
          const turns = store.turnsByHour.get(hour)
          if (!turns) continue
          for (const turn of turns) {
            if (turn.at < query.since) continue
            const sId = store.seriesByKey.get(`${identityKeyOf(turn)}\x1e${turn.model}`)!
            apply(keyOf(turn.at), resolved[sId]!, turn.usage, 1)
          }
          continue
        }
        const pKey = keyOf(hour * HOUR_MS)
        const hourBuckets = store.buckets.get(hour)
        if (!hourBuckets) continue
        for (const bucket of hourBuckets.values()) {
          apply(pKey, resolved[bucket.seriesId]!, bucket.usage, bucket.turns)
        }
      }
    }

    const sortedPeriods: HourUsage[] = [...periods.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, accs]) => ({ key, accounts: accs }))

    return {
      since: query.since,
      accounts: accounts.finish(),
      periods: sortedPeriods,
    }
  }

  private computeCompactHistory(query: HistoryQueryInput, llm: LLM | undefined, rev: string, includeAccounts: boolean): CompactUsageHistory {
    const known = knownAccounts(llm)
    const accounts = includeAccounts ? accountBook(known, llm) : undefined
    const periods = new Map<string, Map<number, Spend>>()
    const accountIndex = new Map<string, number>()
    const accountKeys: string[] = []
    const keyOf = periodKeyOf(query.zone, 'hour')
    const wholeHour = isWholeHourZone(query.zone)
    const sinceHour = Math.floor(query.since / HOUR_MS)
    const exactHourBoundary = query.since === sinceHour * HOUR_MS

    const indexOf = (key: string) => {
      const existing = accountIndex.get(key)
      if (existing !== undefined) return existing
      const next = accountKeys.length
      accountKeys.push(key)
      accountIndex.set(key, next)
      return next
    }

    const apply = (pKey: string, entry: ResolvedSeries, usage: Usage, turns: number) => {
      if (accounts) {
        entry.accountTotals ??= accounts.add(entry.id)
        addBucketUsage(entry.accountTotals, usage, turns, entry.price, entry.billed)
      }
      entry.accountIdx ??= indexOf(entry.id.key)

      let byAccount = periods.get(pKey)
      if (!byAccount) {
        byAccount = new Map()
        periods.set(pKey, byAccount)
      }
      const cost = entry.price ? costOf(usage, entry.price) : 0
      const tokens = tokensOf(usage)
      const unpriced = !entry.price
      const existing = byAccount.get(entry.accountIdx)
      if (existing) {
        existing.cost += cost
        existing.tokens += tokens
        if (unpriced) existing.unpriced = true
      } else {
        byAccount.set(entry.accountIdx, unpriced ? { cost, tokens, unpriced: true } : { cost, tokens })
      }
    }

    for (const store of this.storesFor(undefined)) {
      const hourKeys = ensureHourKeys(store)
      const startIdx = lowerBound(hourKeys, sinceHour)
      if (startIdx >= hourKeys.length) continue
      const resolved = resolveStoreSeries(store, llm, known)

      for (let i = startIdx; i < hourKeys.length; i++) {
        const hour = hourKeys[i]!
        if (!wholeHour || (!exactHourBoundary && hour === sinceHour)) {
          const turns = store.turnsByHour.get(hour)
          if (!turns) continue
          for (const turn of turns) {
            if (turn.at < query.since) continue
            const sId = store.seriesByKey.get(`${identityKeyOf(turn)}\x1e${turn.model}`)!
            apply(keyOf(turn.at), resolved[sId]!, turn.usage, 1)
          }
          continue
        }
        const pKey = keyOf(hour * HOUR_MS)
        const hourBuckets = store.buckets.get(hour)
        if (!hourBuckets) continue
        for (const bucket of hourBuckets.values()) {
          apply(pKey, resolved[bucket.seriesId]!, bucket.usage, bucket.turns)
        }
      }
    }

    const compactPeriods: CompactHistoryPeriod[] = [...periods.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, byAccount]) => {
        const rows: CompactSpendRow[] = []
        for (const [idx, spend] of byAccount) {
          rows.push(spend.unpriced ? [idx, spend.cost, spend.tokens, 1] : [idx, spend.cost, spend.tokens])
        }
        return [key, rows]
      })

    return {
      since: query.since,
      rev,
      ...(accounts && { accounts: accounts.finish() }),
      accountKeys,
      periods: compactPeriods,
    }
  }
}

export { UsageRollup }
