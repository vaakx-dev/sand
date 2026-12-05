import type { LLM, Usage, UsageRecord } from '@sand/accounts/contract'
import { billedCost } from '@sand/usage/contract'
import { dollars } from '@sand/util'
import { type Bot, type BotCap, botCaps, type BotCaps, type BotLimit } from './contract'

interface Charge {
  id: string
  turn: string
  session: string
  at: number
  record: UsageRecord
  cost: number
  tokens: number
}

type Window = 'hour' | 'day'

type Measure = 'turns' | 'tokens'

interface Mark {
  at: number
  amount: number
}

interface Reading {
  bot: Bot
  rolled: Charge[]
  caps: BotCaps
  month: number
  now: number
  estimate(): number
}

const HOUR_MS = 3_600_000

const WINDOW_MS: Record<Window, number> = { hour: HOUR_MS, day: 24 * HOUR_MS }

const PER: Record<Window, string> = { hour: 'an hour', day: 'a day' }

const STOPS: Record<Measure, boolean> = { turns: false, tokens: true }

const CAPS: Record<BotCap, { measure: Measure; window: Window }> = {
  turnsPerHour: { measure: 'turns', window: 'hour' },
  turnsPerDay: { measure: 'turns', window: 'day' },
  tokensPerHour: { measure: 'tokens', window: 'hour' },
  tokensPerDay: { measure: 'tokens', window: 'day' },
}

const RECENT_TURNS = 5

const newestFirst = (first: { at: number }, second: { at: number }) => second.at - first.at

const costOf = (charges: Charge[]) => charges.reduce((sum, charge) => sum + charge.cost, 0)

const costSince = (charges: Charge[], since: number) => costOf(charges.filter(charge => charge.at >= since))

const nextMonth = (month: number) => {
  const date = new Date(month)
  date.setMonth(date.getMonth() + 1)
  return date.getTime()
}

const byTurn = (charges: Charge[]) => [...Map.groupBy(charges, charge => charge.turn).values()]

const latest = (charges: Charge[]) => Math.max(...charges.map(charge => charge.at))

const marksOf = (charges: Charge[]): Record<Measure, Mark[]> => ({
  turns: byTurn(charges).map(turn => ({ at: latest(turn), amount: 1 })),
  tokens: charges.map(charge => ({ at: charge.at, amount: charge.tokens })),
})

const clearsAt = (marks: Mark[], cap: number, window: Window, now: number) => {
  const span = WINDOW_MS[window]
  let kept = 0
  for (const mark of marks.filter(mark => mark.at > now - span).toSorted(newestFirst)) {
    kept += mark.amount
    if (kept >= cap) return mark.at + span
  }
  return undefined
}

const capLimit = (key: BotCap, cap: number, marks: Record<Measure, Mark[]>, now: number): BotLimit | undefined => {
  const { measure, window } = CAPS[key]
  const until = clearsAt(marks[measure], cap, window, now)
  if (until === undefined) return undefined
  return { reason: `Reached its limit of ${cap.toLocaleString('en')} ${measure} ${PER[window]}`, until, stops: STOPS[measure] }
}

const budgetLimit = ({ bot: { budget }, rolled, month, estimate }: Reading): BotLimit | undefined => {
  if (budget === null) return undefined
  const spent = costSince(rolled, month)
  const until = nextMonth(month)
  if (spent >= budget) return { reason: `Reached its ${dollars(budget)} monthly limit`, until, stops: true }
  if (spent + estimate() > budget) return { reason: `Would likely pass its ${dollars(budget)} monthly limit with the next turn`, until, stops: false }
  return undefined
}

const strongest = (limits: BotLimit[]) => limits.find(limit => limit.stops) ?? limits[0]

const limitOf = (reading: Reading) => {
  const { bot, rolled, caps, now } = reading
  const marks = marksOf(rolled)
  const capped = botCaps.map(key => capLimit(key, bot[key] ?? caps[key], marks, now))
  return strongest([budgetLimit(reading), ...capped].filter(limit => limit !== undefined))
}

const contextOf = ({ input, cacheRead, cacheWrite }: Usage): Usage => ({ input: input + cacheRead + cacheWrite, output: 0, cacheRead: 0, cacheWrite: 0 })

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

const estimateOf = (own: Charge[], model: string | undefined, llm: LLM) => {
  const turns = byTurn(own.filter(charge => charge.record.model === model)).toSorted((first, second) => latest(second) - latest(first))
  if (turns.length) return average(turns.slice(0, RECENT_TURNS).map(costOf))
  const [last] = own.toSorted(newestFirst)
  if (!last) return 0
  return billedCost([{ ...last.record, ...(model && { model }), usage: contextOf(last.record.usage) }], llm)
}

export { type Charge, costSince, estimateOf, HOUR_MS, limitOf, nextMonth, strongest }
