import type { LLM, Usage, UsageRecord } from '@sand/accounts/contract'
import { billedCost } from '@sand/usage/contract'
import { DAY_MS, grouped } from '@sand/util'
import type { Bill, Bills } from './bills'
import {
  type Caps,
  type Charge,
  costSince,
  estimateOf,
  type Hold,
  type Limit,
  limitOf,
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

  const rolled = (id: string, roster?: R, seen = new Set<string>()): Charge[] => {
    if (seen.has(id)) return []
    seen.add(id)
    const children = childrenOf ? childrenOf(id, roster) : []
    return [...paidBy(id), ...children.flatMap(child => rolled(child.id, roster, seen))]
  }

  const ownChat = (id: string) => paidBy(id).filter(charge => charge.session === id)

  const estimateFor = (entity: T) => () => estimateOf(ownChat(entity.id), modelOf(entity.id), llm)

  const limitFor = (entity: T, roster: R | undefined, turnTaker: T) =>
    limitOf({ target: entity, rolled: rolled(entity.id, roster), caps, month, now: now(), estimate: estimateFor(turnTaker) })

  const holdOf = (entity: T, roster?: R): { hold?: Hold; limit?: Limit } => {
    const ancestors = ancestorsOf(entity, roster)
    if (entity.paused || ancestors.some(ancestor => ancestor.paused)) return { hold: 'paused' }
    const own = limitFor(entity, roster, entity)
    const inherited = ancestors.flatMap(ancestor => {
      const parentLimit = limitFor(ancestor, roster, entity)
      return parentLimit ? [{ ...parentLimit, reason: inheritReason(ancestor, parentLimit) }] : []
    })
    const limit = strongest([own, ...inherited].filter((found): found is Limit => found !== undefined))
    return limit ? { hold: 'limit', limit } : {}
  }

  const of = (entity: T, roster?: R): Spend => ({
    spent: costSince(rolled(entity.id, roster), month),
    spentOwn: costSince(ownChat(entity.id), month),
    ...holdOf(entity, roster),
  })

  return { load, add, bill, renew, forget, of, payerOf, renewsAt: () => nextMonth(month) }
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
