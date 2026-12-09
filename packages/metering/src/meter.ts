import type { LLM, Usage, UsageRecord } from '@sand/accounts/contract'
import { billedCost } from '@sand/usage/contract'
import { dollars } from '@sand/util'

const capKeys = ['turnsPerHour', 'turnsPerDay', 'tokensPerHour', 'tokensPerDay'] as const

type CapKey = (typeof capKeys)[number]

type Caps = Partial<Record<CapKey, number | null>>

type Hold = 'paused' | 'limit'

type LimitKind = 'budget' | 'estimate' | CapKey

interface Limit {
  kind: LimitKind
  reason: string
  until: number
  stops: boolean
}

interface Charge {
  id: string
  turn: string
  session: string
  at: number
  record: UsageRecord
  cost: number
  tokens: number
}

interface UsageEntry {
  session: string
  at: number
  data: unknown
  turn?: string
}

interface Metered extends Caps {
  budget: number | null
}

interface Reading {
  target: Metered
  rolled: Charge[]
  caps?: Caps
  month: number
  now: number
  estimate(): number
}

type Window = 'hour' | 'day'

type Measure = 'turns' | 'tokens'

interface Mark {
  at: number
  amount: number
}

const HOUR_MS = 3_600_000

const WINDOW_MS: Record<Window, number> = { hour: HOUR_MS, day: 24 * HOUR_MS }

const PER: Record<Window, string> = { hour: 'an hour', day: 'a day' }

const STOPS: Record<Measure, boolean> = { turns: false, tokens: true }

const CAP_RULES: Record<CapKey, { measure: Measure; window: Window }> = {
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

const capOf = (override: number | null | undefined, fallback: number | null | undefined): number | null => {
  if (override === 0) return null
  const value = override ?? fallback
  return value !== undefined && value !== null && value > 0 ? value : null
}

const capLimit = (key: CapKey, cap: number | null, marks: Record<Measure, Mark[]>, now: number): Limit | undefined => {
  if (cap === null) return undefined
  const { measure, window } = CAP_RULES[key]
  const until = clearsAt(marks[measure], cap, window, now)
  if (until === undefined) return undefined
  return { kind: key, reason: `Reached its limit of ${cap.toLocaleString('en')} ${measure} ${PER[window]}`, until, stops: STOPS[measure] }
}

const budgetLimit = ({ target: { budget }, rolled, month, estimate }: Reading): Limit | undefined => {
  if (budget === null) return undefined
  const spent = costSince(rolled, month)
  const until = nextMonth(month)
  if (spent >= budget) return { kind: 'budget', reason: `Reached its ${dollars(budget)} monthly limit`, until, stops: true }
  if (spent + estimate() > budget) return { kind: 'estimate', reason: `Would likely pass its ${dollars(budget)} monthly limit with the next turn`, until, stops: false }
  return undefined
}

const strongest = (limits: Limit[]) => limits.find(limit => limit.stops) ?? limits[0]

const stopsWork = ({ hold, limit }: { hold?: Hold; limit?: Pick<Limit, 'stops'> }) => hold === 'paused' || limit?.stops === true

const limitOf = (reading: Reading) => {
  const { target, rolled, caps = {}, now } = reading
  const marks = marksOf(rolled)
  const capped = capKeys.map(key => capLimit(key, capOf(target[key], caps[key]), marks, now))
  return strongest([budgetLimit(reading), ...capped].filter((limit): limit is Limit => limit !== undefined))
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

export {
  type CapKey,
  capKeys,
  type Caps,
  type Charge,
  costSince,
  estimateOf,
  type Hold,
  HOUR_MS,
  type Limit,
  type LimitKind,
  limitOf,
  type Metered,
  nextMonth,
  type Reading,
  stopsWork,
  strongest,
  type UsageEntry,
}
