import type { LLM, Usage, UsageRecord } from '@sand/accounts/contract'
import { billedCost } from '@sand/usage/contract'
import { DAY_MS, grouped } from '@sand/util'
import type { Bill, Bills } from './bills'
import {
  budgetLimitOf,
  type Caps,
  capLimitOf,
  type Charge,
  estimateOf,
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

interface SpendSessions {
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
  load(): void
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

  const chargeOf = (entry: UsageEntry): Charge => {
    const record = entry.data as UsageRecord
    return { id: record.id, turn: entry.turn ?? record.id, session: entry.session, at: entry.at, record, cost: billedCost([record], llm), tokens: meteredTokens(record.usage) }
  }

  const add = (entry: UsageEntry) => {
    const charge = chargeOf(entry)
    const payer = billed.get(charge.turn)?.payer ?? payerOf(entry.session)
    if (payer) grouped(charges, payer, () => new Map()).set(charge.id, charge)
    return payer
  }

  const dropTurn = (turn: string) => {
    const found = [...charges].flatMap(([payer, held]) => [...held.values()].filter(charge => charge.turn === turn).map(charge => ({ payer, charge })))
    for (const { payer, charge } of found) charges.get(payer)?.delete(charge.id)
    return found.map(({ payer }) => payer)
  }

  const load = () => {
    const from = windowStart()
    const recent = bills?.since(from) ?? []
    for (const { turn, payer, at } of recent) billed.set(turn, { payer, at })
    const listed = new Map(sessions.list().map(summary => [summary.id, summary]))
    const lookup = (id: string) => listed.get(id) ?? sessions.open(id)
    const paying = [...listed.values()].filter(summary => summary.updated >= from && resolvePayer(summary.id, lookup))
    const scanned = new Set([...paying.map(summary => summary.id), ...recent.map(bill => bill.session)])
    for (const session of scanned) for (const entry of sessions.entriesIn(session, 'usage', from)) add(entry)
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
    month = monthStart(now())
    const from = windowStart()
    bills?.prune(from)
    for (const [turn, { at }] of billed) if (at < from) billed.delete(turn)
    for (const held of charges.values()) for (const charge of held.values()) if (charge.at < from) held.delete(charge.id)
  }

  const forget = (id: string) => {
    charges.delete(id)
    payers.clear()
  }

  const paidBy = (id: string) => [...(charges.get(id)?.values() ?? [])]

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

  const ownChat = (id: string) => paidBy(id).filter(charge => charge.session === id)

  const evaluator = (roster?: R) => {
    const nowMs = now()
    const dayCutoff = nowMs - DAY_MS
    const childCache = new Map<string, T[]>()
    const ownCache = new Map<string, { monthCost: number; ownChatMonthCost: number; recent: Charge[] }>()
    const spentCache = new Map<string, number>()
    const recentCache = new Map<string, Charge[]>()
    const capCache = new Map<string, Limit | undefined>()
    const estimateCache = new Map<string, number>()

    const getChildren = (id: string): T[] => {
      let found = childCache.get(id)
      if (!found) {
        found = childrenOf ? childrenOf(id, roster) : []
        childCache.set(id, found)
      }
      return found
    }

    const ownStats = (id: string) => {
      let found = ownCache.get(id)
      if (found) return found
      let monthCost = 0
      let ownChatMonthCost = 0
      const recent: Charge[] = []
      const held = charges.get(id)
      if (held) {
        for (const charge of held.values()) {
          if (charge.at >= month) {
            monthCost += charge.cost
            if (charge.session === id) ownChatMonthCost += charge.cost
          }
          if (charge.at > dayCutoff) recent.push(charge)
        }
      }
      found = { monthCost, ownChatMonthCost, recent }
      ownCache.set(id, found)
      return found
    }

    const subtreeSpent = (id: string, visiting = new Set<string>()): number => {
      const cached = spentCache.get(id)
      if (cached !== undefined) return cached
      if (visiting.has(id)) return 0
      visiting.add(id)
      let total = ownStats(id).monthCost
      let hitCycle = false
      for (const child of getChildren(id)) {
        if (visiting.has(child.id)) hitCycle = true
        else total += subtreeSpent(child.id, visiting)
      }
      visiting.delete(id)
      if (!hitCycle) spentCache.set(id, total)
      return total
    }

    const subtreeRecent = (id: string, visiting = new Set<string>()): Charge[] => {
      const cached = recentCache.get(id)
      if (cached !== undefined) return cached
      if (visiting.has(id)) return []
      visiting.add(id)
      const own = ownStats(id).recent
      const children = getChildren(id)
      let result: Charge[]
      let hitCycle = false
      if (children.length === 0) {
        result = own
      } else {
        result = own.slice()
        for (const child of children) {
          if (visiting.has(child.id)) hitCycle = true
          else for (const charge of subtreeRecent(child.id, visiting)) result.push(charge)
        }
      }
      visiting.delete(id)
      if (!hitCycle) recentCache.set(id, result)
      return result
    }

    const capFor = (entity: T): Limit | undefined => {
      if (capCache.has(entity.id)) return capCache.get(entity.id)
      const found = hasAnyCap(entity, caps) ? capLimitOf(entity, subtreeRecent(entity.id), caps, nowMs) : undefined
      capCache.set(entity.id, found)
      return found
    }

    const estimateFor = (entity: T) => () => {
      const cached = estimateCache.get(entity.id)
      if (cached !== undefined) return cached
      const value = estimateOf(ownChat(entity.id), modelOf(entity.id), llm)
      estimateCache.set(entity.id, value)
      return value
    }

    const limitFor = (entity: T, turnTaker: T): Limit | undefined => {
      const budget = budgetLimitOf(entity.budget, subtreeSpent(entity.id), month, estimateFor(turnTaker))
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
      spent: subtreeSpent(entity.id),
      spentOwn: ownStats(entity.id).ownChatMonthCost,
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

  return { load, add, bill, renew, forget, of, ofMany, payerOf, renewsAt: () => nextMonth(month) }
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
