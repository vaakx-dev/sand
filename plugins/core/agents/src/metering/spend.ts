import type { LLM, Usage, UsageRecord } from '@sand/accounts/contract'
import type { Sessions } from '@sand/chats/contract'
import { billingReader } from '@sand/usage/contract'
import { DAY_MS, grouped } from '@sand/util'
import { Totals } from './totals'
import type { Bill, Bills } from './bills'
import {
  budgetLimitOf,
  type Caps,
  capLimitOf,
  type Charge,
  hasAnyCap,
  type Hold,
  type Limit,
  type Metered,
  nextMonth,
  strongest,
  type UsageEntry,
} from './meter'

interface Place {
  id: string
  kind: string
  parent: string | null
}

interface ListedSession extends Place {
  updated: number
}

interface SpendSessions extends Pick<Sessions, 'usagePage'> {
  open(id: string): Place | undefined
  list(): ListedSession[]
  entriesIn(session: string, type: string, since?: number): UsageEntry[]
}

interface SpendTurns {
  get(turn: string): { session: string; started: number } | undefined
}

interface MeteredEntity extends Metered {
  id: string
  paused: boolean
  name?: string
}

interface Spend {
  spent: number
  spentOwn: number
  hold?: Hold
  limit?: Limit
}

interface SpendOptions<T extends MeteredEntity, R = ReadonlyMap<string, T>> {
  bills?: Bills
  llm: LLM
  sessions: SpendSessions
  turns?: SpendTurns
  caps?: Caps
  now?(): number
  ownerOf(place: Place): string | undefined
  parentSessionOf?(place: Place): string | undefined
  modelOf(id: string): string | undefined
  parentOf?(entity: T, roster?: R): T | undefined
  childrenOf?(id: string, roster?: R): T[]
  inheritReason?(ancestor: T, limit: Limit): string
}

interface SpendTracker<T extends MeteredEntity, R = ReadonlyMap<string, T>> {
  load(listed?: ListedSession[]): Promise<void>
  moved(id: string, parent?: string): void
  add(entry: UsageEntry): string | undefined
  bill(turn: string, payer: string): string[]
  renew(): void
  forget(id: string): void
  of(entity: T, roster?: R): Spend
  ofMany(entities: Iterable<T>, roster?: R): Map<string, Spend>
  payerOf(session: string): string | undefined
  renewsAt(): number
}

const monthStart = (now: number) => {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  date.setDate(1)
  return date.getTime()
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

const defaultInheritReason = <T extends MeteredEntity>(ancestor: T, limit: Limit) => `${ancestor.name || ancestor.id} ${lowerFirst(limit.reason)}`

const defaultParentSession = (place: Place) => place.parent ?? undefined

const meteredTokens = ({ input, output, cacheWrite }: Usage) => input + output + cacheWrite

const createSpend = <T extends MeteredEntity, R = ReadonlyMap<string, T>>({
  bills,
  llm,
  sessions,
  turns,
  caps = {},
  now = Date.now,
  ownerOf,
  parentSessionOf = defaultParentSession,
  modelOf,
  parentOf,
  childrenOf,
  inheritReason = defaultInheritReason,
}: SpendOptions<T, R>): SpendTracker<T, R> => {
  const billed = new Map<string, Pick<Bill, 'payer' | 'at'>>()
  const charges = new Map<string, Map<string, Charge>>()
  const payers = new Map<string, string>()
  const byTurn = new Map<string, Map<Charge, string>>()

  function unindex(charge: Charge) {
    const items = byTurn.get(charge.turn)
    items?.delete(charge)
    if (!items?.size) byTurn.delete(charge.turn)
  }
  const totals = new Map<string, Totals>()
  const families = new Map<string, Set<string>>()
  const order = new WeakMap<Charge, number>()
  let sequence = 0
  let currentRoster: R | undefined
  let month = monthStart(now())

  const windowStart = () => Math.min(month, now() - DAY_MS)

  const payerBehind = (place: Place | undefined, lookup: (id: string) => Place | undefined, seen: Set<string>): string | undefined => {
    if (!place || seen.has(place.id)) return undefined
    seen.add(place.id)
    const owner = ownerOf(place)
    if (owner) return owner
    const up = parentSessionOf(place)
    return up ? resolvePayer(up, lookup, seen) : undefined
  }

  const resolvePayer = (session: string, lookup: (id: string) => Place | undefined, seen = new Set<string>()): string | undefined => {
    const known = payers.get(session)
    if (known) return known
    const found = payerBehind(lookup(session), lookup, seen)
    if (found) payers.set(session, found)
    return found
  }

  const payerOf = (session: string) => resolvePayer(session, id => sessions.open(id))

  const invalidate = (payer: string) => {
    for (const id of families.get(payer) ?? []) totals.delete(id)
  }

  const moved = (id: string, parent?: string) => {
    if (parent) invalidate(parent)
    const previous = families.get(id)
    if (!previous) {
      if (parent) families.set(id, new Set(families.get(parent)))
      return
    }
    const oldRoots = [...previous]
    invalidate(id)
    for (const roots of families.values()) {
      if (!roots.has(id)) continue
      for (const root of oldRoots) if (root !== id) roots.delete(root)
      if (parent) for (const root of families.get(parent) ?? []) roots.add(root)
    }
  }

  const add = (entry: UsageEntry, cost = billingReader(llm)) => {
    const record = entry.data as UsageRecord
    const turn = entry.turn ?? record.id
    const payer = billed.get(turn)?.payer ?? payerOf(entry.session)
    if (!payer) return
    const charge = { id: record.id, turn, session: entry.session, at: entry.at, record, cost: cost(record), tokens: meteredTokens(record.usage) }
    const held = grouped(charges, payer, () => new Map())
    const previous = held.get(charge.id)
    if (previous) {
      unindex(previous)
      invalidate(payer)
    }
    grouped(byTurn, turn, () => new Map()).set(charge, payer)
    order.set(charge, ++sequence)
    held.set(charge.id, charge)
    for (const id of families.get(payer) ?? []) totals.get(id)?.add(charge, id === payer)
    return payer
  }

  const dropTurn = (turn: string) => {
    const found = byTurn.get(turn)
    if (!found) return []
    byTurn.delete(turn)
    for (const [charge, payer] of found) {
      charges.get(payer)?.delete(charge.id)
      invalidate(payer)
    }
    return [...found.values()]
  }

  const load = async (places = sessions.list()) => {
    const from = windowStart()
    const recent = bills?.since(from) ?? []
    for (const { turn, payer, at } of recent) billed.set(turn, { payer, at })
    const listed = new Map(places.map(summary => [summary.id, summary]))
    const lookup = (id: string) => listed.get(id) ?? sessions.open(id)
    const paying = [...listed.values()].filter(summary => summary.updated >= from && resolvePayer(summary.id, lookup))
    const scanned = new Set([...paying.map(summary => summary.id), ...recent.map(bill => bill.session)])
    const cost = billingReader(llm)
    if (!scanned.size) return
    if (!sessions.usagePage) {
      for (const session of scanned) for (const entry of sessions.entriesIn(session, 'usage', from)) add(entry, cost)
      return
    }
    let at = from
    let rowid = 0
    for (;;) {
      const rows = sessions.usagePage(at, rowid)
      const last = rows.at(-1)
      if (!last) return
      for (const { session, at, data, turn } of rows) {
        if (scanned.has(session)) add({ session, at, data: JSON.parse(data), ...(turn && { turn }) }, cost)
      }
      at = last.at
      rowid = last.rowid
      await Bun.sleep(0)
    }
  }

  const bill = (turn: string, payer: string) => {
    const info = turns?.get(turn)
    if (!info) throw new Error(`No turn ${turn}`)
    bills?.save({ turn, payer, session: info.session, at: info.started })
    billed.set(turn, { payer, at: info.started })
    const before = dropTurn(turn)
    for (const entry of sessions.entriesIn(info.session, 'usage', info.started)) if (entry.turn === turn) add(entry)
    return [payer, ...before]
  }

  const renew = () => {
    const next = monthStart(now())
    if (next === month) return
    totals.clear()
    month = next
    const from = windowStart()
    bills?.prune(from)
    for (const [turn, { at }] of billed) if (at < from) billed.delete(turn)
    for (const held of charges.values()) {
      for (const charge of held.values()) {
        if (charge.at >= from) continue
        unindex(charge)
        held.delete(charge.id)
      }
    }
  }

  const forget = (id: string) => {
    invalidate(id)
    families.delete(id)
    for (const charge of charges.get(id)?.values() ?? []) unindex(charge)
    charges.delete(id)
    payers.clear()
  }

  const ancestorsOf = (entity: T, roster?: R): T[] => {
    if (!parentOf) return []
    const chain: T[] = []
    const seen = new Set<string>([entity.id])
    let current = parentOf(entity, roster)
    while (current && !seen.has(current.id)) {
      seen.add(current.id)
      chain.push(current)
      current = parentOf(current, roster)
    }
    return chain
  }

  const evaluator = (roster?: R) => {
    if (currentRoster !== roster) {
      families.clear()
      totals.clear()
      currentRoster = roster
    }
    const nowMs = now()
    const capCache = new Map<string, Limit | undefined>()
    const estimateCache = new Map<string, number>()

    const stats = (id: string) => {
      const existing = totals.get(id)
      if (existing) return existing
      const result = new Totals(id, month, nowMs - DAY_MS)
      const members = new Set([id])
      const entries: Charge[] = []
      for (const member of members) {
        grouped(families, member, () => new Set()).add(id)
        for (const charge of charges.get(member)?.values() ?? []) entries.push(charge)
        for (const child of childrenOf?.(member, roster) ?? []) members.add(child.id)
      }
      if (members.size > 1) entries.sort((a, b) => order.get(a)! - order.get(b)!)
      for (const charge of entries) result.add(charge, charges.get(id)?.get(charge.id) === charge)
      totals.set(id, result)
      return result
    }

    const capFor = (entity: T): Limit | undefined => {
      if (capCache.has(entity.id)) return capCache.get(entity.id)
      const found = hasAnyCap(entity, caps) ? capLimitOf(entity, stats(entity.id).clearsAt, caps, nowMs) : undefined
      capCache.set(entity.id, found)
      return found
    }

    const estimateFor = (entity: T) => () => {
      const cached = estimateCache.get(entity.id)
      if (cached !== undefined) return cached
      const value = stats(entity.id).estimate(modelOf(entity.id), llm)
      estimateCache.set(entity.id, value)
      return value
    }

    const limitFor = (entity: T, turnTaker: T): Limit | undefined => {
      const budget = budgetLimitOf(entity.budget, stats(entity.id).spent, month, estimateFor(turnTaker))
      const cap = capFor(entity)
      return strongest([budget, cap].filter((limit): limit is Limit => limit !== undefined))
    }

    const holdOf = (entity: T): { hold?: Hold; limit?: Limit } => {
      const ancestors = ancestorsOf(entity, roster)
      if (entity.paused || ancestors.some(ancestor => ancestor.paused)) return { hold: 'paused' }
      const own = limitFor(entity, entity)
      const inherited = ancestors.flatMap(ancestor => {
        const parentLimit = limitFor(ancestor, entity)
        return parentLimit ? [{ ...parentLimit, reason: inheritReason(ancestor, parentLimit) }] : []
      })
      const limit = strongest([own, ...inherited].filter((found): found is Limit => found !== undefined))
      return limit ? { hold: 'limit', limit } : {}
    }

    return (entity: T): Spend => ({
      spent: stats(entity.id).spent,
      spentOwn: stats(entity.id).spentOwn,
      ...holdOf(entity),
    })
  }

  const of = (entity: T, roster?: R): Spend => evaluator(roster)(entity)

  const ofMany = (entities: Iterable<T>, roster?: R): Map<string, Spend> => {
    const evaluate = evaluator(roster)
    const results = new Map<string, Spend>()
    for (const entity of entities) results.set(entity.id, evaluate(entity))
    return results
  }

  return { load, moved, add, bill, renew, forget, of, ofMany, payerOf, renewsAt: () => nextMonth(month) }
}

export {
  createSpend,
  type ListedSession,
  type MeteredEntity,
  type Place,
  type Spend,
  type SpendOptions,
  type SpendSessions,
  type SpendTracker,
  type SpendTurns,
}
