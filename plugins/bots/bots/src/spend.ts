import type { LLM, UsageRecord } from '@sand/accounts/contract'
import type { Entry, SessionInfo, Sessions } from '@sand/chats/contract'
import type { Orchestrator } from '@sand/orchestrator/contract'
import type { Turns } from '@sand/turns-contract/contract'
import { billedCost, tokensOf } from '@sand/usage/contract'
import { grouped } from '@sand/util'
import type { Database } from 'bun:sqlite'
import { type Bill, createBills } from './bills'
import { type Bot, type BotCaps, type BotHold, type BotLimit, botName, type BotSummary } from './contract'
import { type Charge, costSince, estimateOf, HOUR_MS, limitOf, nextMonth, strongest } from './meter'

interface SpendOptions {
  db: Database
  llm: LLM
  sessions: Sessions
  turns: Pick<Turns, 'get'>
  caps: BotCaps
  starterOf: Orchestrator['starterOf']
  modelOf(bot: string): string | undefined
}

type Spend = Pick<BotSummary, 'spent' | 'spentOwn' | 'hold' | 'limit'>

type Roster = ReadonlyMap<string, Bot>

type Place = Pick<SessionInfo, 'id' | 'kind' | 'parent'>

const DAY_MS = 24 * HOUR_MS

const monthStart = () => {
  const date = new Date()
  date.setHours(0, 0, 0, 0)
  date.setDate(1)
  return date.getTime()
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

const inherited = (parent: Bot, limit: BotLimit): BotLimit => ({ ...limit, reason: `Its Project Lead ${botName(parent)} ${lowerFirst(limit.reason)}` })

const childrenIn = (roster: Roster, id: string) => [...roster.values()].filter(bot => bot.parent === id)

const createSpend = ({ db, llm, sessions, turns, caps, starterOf, modelOf }: SpendOptions) => {
  const bills = createBills(db)
  const billed = new Map<string, Pick<Bill, 'payer' | 'at'>>()
  const charges = new Map<string, Map<string, Charge>>()
  const payers = new Map<string, string>()
  let month = monthStart()

  const windowStart = () => Math.min(month, Date.now() - DAY_MS)

  const payerBehind = (place: Place | undefined): string | undefined => {
    if (!place) return undefined
    if (place.kind === 'bot') return place.id
    const up = place.parent ?? starterOf(place.id)?.id
    return up && payerOf(up)
  }

  const payerOf = (session: string, place: (id: string) => Place | undefined = id => sessions.open(id)): string | undefined => {
    const known = payers.get(session)
    if (known) return known
    const found = payerBehind(place(session))
    if (found) payers.set(session, found)
    return found
  }

  const chargeOf = (entry: Entry): Charge => {
    const record = entry.data as UsageRecord
    return { id: record.id, turn: entry.turn ?? record.id, session: entry.session, at: entry.at, record, cost: billedCost([record], llm), tokens: tokensOf(record.usage) }
  }

  const add = (entry: Entry) => {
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
    const recent = bills.since(from)
    for (const { turn, payer, at } of recent) billed.set(turn, { payer, at })
    const listed = new Map(sessions.list().map(summary => [summary.id, summary]))
    const paying = [...listed.values()].filter(summary => summary.updated >= from && payerOf(summary.id, id => listed.get(id) ?? sessions.open(id)))
    const scanned = new Set([...paying.map(summary => summary.id), ...recent.map(bill => bill.session)])
    for (const session of scanned) for (const entry of sessions.entriesIn(session, 'usage', from)) add(entry)
  }

  const bill = (turn: string, payer: string) => {
    const info = turns.get(turn)
    if (!info) throw new Error(`No turn ${turn}`)
    bills.save({ turn, payer, session: info.session, at: info.started })
    billed.set(turn, { payer, at: info.started })
    const before = dropTurn(turn)
    for (const entry of sessions.entriesIn(info.session, 'usage', info.started)) if (entry.turn === turn) add(entry)
    return [payer, ...before]
  }

  const renew = () => {
    month = monthStart()
    const from = windowStart()
    bills.prune(from)
    for (const [turn, { at }] of billed) if (at < from) billed.delete(turn)
    for (const held of charges.values()) for (const charge of held.values()) if (charge.at < from) held.delete(charge.id)
  }

  const forget = (bot: string) => {
    charges.delete(bot)
    payers.clear()
  }

  const paidBy = (bot: string) => [...(charges.get(bot)?.values() ?? [])]

  const rolled = (bot: string, roster: Roster): Charge[] => [...paidBy(bot), ...childrenIn(roster, bot).flatMap(child => rolled(child.id, roster))]

  const ownChat = (bot: string) => paidBy(bot).filter(charge => charge.session === bot)

  const estimateFor = (bot: Bot) => () => estimateOf(ownChat(bot.id), modelOf(bot.id), llm)

  const limitFor = (bot: Bot, roster: Roster, turnTaker: Bot) =>
    limitOf({ bot, rolled: rolled(bot.id, roster), caps, month, now: Date.now(), estimate: estimateFor(turnTaker) })

  const holdOf = (bot: Bot, roster: Roster): { hold?: BotHold; limit?: BotLimit } => {
    const parent = bot.parent === null ? undefined : roster.get(bot.parent)
    if (bot.paused || parent?.paused) return { hold: 'paused' }
    const fromParent = parent && limitFor(parent, roster, bot)
    const limit = strongest([limitFor(bot, roster, bot), fromParent && inherited(parent, fromParent)].filter(found => found !== undefined))
    return limit ? { hold: 'limit', limit } : {}
  }

  const of = (bot: Bot, roster: Roster): Spend => ({
    spent: costSince(rolled(bot.id, roster), month),
    spentOwn: costSince(ownChat(bot.id), month),
    ...holdOf(bot, roster),
  })

  return { load, add, bill, renew, forget, of, payerOf, renewsAt: () => nextMonth(month) }
}

export { createSpend, type Spend }
