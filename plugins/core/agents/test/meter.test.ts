import type { Billing, LLM, ModelPrice, Usage, UsageRecord } from '@sand/accounts/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { createBills } from '../src/metering/bills'
import { type Charge, costSince, estimateOf, HOUR_MS, limitOf, nextMonth, stopsWork, type UsageEntry } from '../src/metering/meter'
import { createSpend, type ListedSession, type MeteredEntity, type Place, type SpendSessions } from '../src/metering/spend'

interface Agent extends MeteredEntity {
  parent: string | null
  role: string
}

const DAY_MS = 24 * HOUR_MS

const MONTH = new Date(2026, 4, 1, 0, 0, 0, 0).getTime()

const NOW = MONTH + 10 * DAY_MS

const PRICE_ONE: ModelPrice = { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }

const PRICE_TWO: ModelPrice = { input: 2, output: 0, cacheRead: 0, cacheWrite: 0 }

const fakeLlm = (prices: Record<string, ModelPrice>): LLM => ({
  async *stream() {},
  price: model => prices[model],
})

const usageOf = (input: number, extra: Partial<Usage> = {}): Usage => ({
  input,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  ...extra,
})

const recordOf = (id: string, input: number, options: { model?: string; billing?: Billing; usage?: Usage } = {}): UsageRecord => ({
  id,
  model: options.model ?? 'fake/m',
  source: 'fake',
  billing: options.billing ?? 'api',
  usage: options.usage ?? usageOf(input),
})

const chargeOf = (
  id: string,
  {
    turn = id,
    session = 's1',
    at = NOW,
    cost = 1,
    tokens = 1_000,
    model = 'fake/m',
    usage,
  }: { turn?: string; session?: string; at?: number; cost?: number; tokens?: number; model?: string; usage?: Usage } = {},
): Charge => ({
  id,
  turn,
  session,
  at,
  record: recordOf(id, tokens, { model, usage }),
  cost,
  tokens,
})

const memorySessions = () => {
  const places = new Map<string, ListedSession>()
  const entries = new Map<string, UsageEntry[]>()

  const put = (place: Place, updated = NOW) => {
    places.set(place.id, { ...place, updated })
  }

  const append = (session: string, record: UsageRecord, { turn, at = NOW }: { turn?: string; at?: number } = {}): UsageEntry => {
    const entry: UsageEntry = { session, at, data: record, ...(turn !== undefined && { turn }) }
    const list = entries.get(session) ?? []
    list.push(entry)
    entries.set(session, list)
    const current = places.get(session)
    if (current && at > current.updated) places.set(session, { ...current, updated: at })
    return entry
  }

  const sessions: SpendSessions = {
    open: id => places.get(id),
    list: () => [...places.values()],
    entriesIn: (session, _type, since = 0) => (entries.get(session) ?? []).filter(entry => entry.at >= since),
  }

  return { put, append, sessions }
}

test('moving an unevaluated charged session invalidates its cached parent', () => {
  const { sessions, put, append } = memorySessions()
  const parent = { id: 'parent', paused: false, budget: null }
  const child = { id: 'child', paused: false, budget: null }
  const children: MeteredEntity[] = []
  put({ id: child.id, kind: 'agent', parent: null })
  const spend = createSpend<MeteredEntity>({
    llm: fakeLlm({ 'fake/m': PRICE_ONE }), sessions, now: () => NOW,
    ownerOf: place => place.id,
    modelOf: () => 'fake/m',
    childrenOf: id => id === parent.id ? children : [],
  })
  spend.add(append(child.id, recordOf('before', 1_000_000)))
  expect(spend.of(parent).spent).toBe(0)
  children.push(child)
  spend.moved(child.id, parent.id)
  expect(spend.of(parent)).toEqual({ spent: 1, spentOwn: 0 })
  spend.add(append(child.id, recordOf('after', 500_000)))
  expect(spend.of(parent).spent).toBe(1.5)
})

test('monthly budget triggers pre-turn estimate hold before budget hard-stop and ignores prior month spend', () => {
  const priorMonth = chargeOf('old', { at: MONTH - 1, cost: 50 })
  const current = chargeOf('cur', { at: MONTH + HOUR_MS, cost: 4 })
  const rolled = [priorMonth, current]

  expect(costSince(rolled, MONTH)).toBe(4)

  const ok = limitOf({ target: { budget: 5 }, rolled, month: MONTH, now: NOW, estimate: () => 1 })
  expect(ok).toBeUndefined()

  const estimated = limitOf({ target: { budget: 5 }, rolled, month: MONTH, now: NOW, estimate: () => 1.5 })
  expect(estimated).toEqual({
    kind: 'estimate',
    reason: 'Would likely pass its $5.00 monthly limit with the next turn',
    until: nextMonth(MONTH),
    stops: false,
  })
  expect(stopsWork({ hold: 'limit', limit: estimated })).toBe(false)

  const hard = limitOf({ target: { budget: 4 }, rolled, month: MONTH, now: NOW, estimate: () => 0 })
  expect(hard).toEqual({
    kind: 'budget',
    reason: 'Reached its $4.00 monthly limit',
    until: nextMonth(MONTH),
    stops: true,
  })
  expect(stopsWork({ hold: 'limit', limit: hard })).toBe(true)
})

test('estimateOf averages up to five recent turns on the chosen model and falls back to last context when switching models', () => {
  const llm = fakeLlm({ 'fake/m': PRICE_ONE, 'fake/big': PRICE_TWO })
  const charges = [1, 2, 3, 4, 5, 6].map(index =>
    chargeOf(`c${index}`, {
      turn: `t${index}`,
      at: NOW + index * 1_000,
      cost: index,
      tokens: 1_000_000,
      model: 'fake/m',
      usage: usageOf(500_000, { cacheRead: 300_000, cacheWrite: 200_000 }),
    }),
  )

  expect(estimateOf(charges, 'fake/m', llm)).toBe(4)
  expect(estimateOf(charges, 'fake/big', llm)).toBe(2)
  expect(estimateOf([], 'fake/m', llm)).toBe(0)
})

test('rolling hourly and daily turn and token caps count turns once, expire after their window, and let hard stops beat soft stops', () => {
  const t1 = NOW - 40 * 60_000
  const t2 = NOW - 10 * 60_000
  const rolled = [
    chargeOf('a1', { turn: 'turn-1', at: t1 - 5_000, cost: 0, tokens: 300 }),
    chargeOf('a2', { turn: 'turn-1', at: t1, cost: 0, tokens: 300 }),
    chargeOf('b1', { turn: 'turn-2', at: t2, cost: 0, tokens: 500 }),
  ]

  const turnsHour = limitOf({
    target: { budget: null, turnsPerHour: 2 },
    rolled,
    month: MONTH,
    now: NOW,
    estimate: () => 0,
  })
  expect(turnsHour).toEqual({
    kind: 'turnsPerHour',
    reason: 'Reached its limit of 2 turns an hour',
    until: t1 + HOUR_MS,
    stops: false,
  })

  const afterHour = limitOf({
    target: { budget: null, turnsPerHour: 2 },
    rolled,
    month: MONTH,
    now: t1 + HOUR_MS,
    estimate: () => 0,
  })
  expect(afterHour).toBeUndefined()

  const turnsDay = limitOf({
    target: { budget: null, turnsPerDay: 2 },
    rolled,
    month: MONTH,
    now: NOW,
    estimate: () => 0,
  })
  expect(turnsDay).toMatchObject({ kind: 'turnsPerDay', until: t1 + DAY_MS, stops: false })

  const tokensDay = limitOf({
    target: { budget: null, tokensPerDay: 1_000 },
    rolled,
    month: MONTH,
    now: NOW,
    estimate: () => 0,
  })
  expect(tokensDay).toEqual({
    kind: 'tokensPerDay',
    reason: 'Reached its limit of 1,000 tokens a day',
    until: t1 - 5_000 + DAY_MS,
    stops: true,
  })

  const combined = limitOf({
    target: { budget: null, turnsPerHour: 2, tokensPerHour: 1_000 },
    rolled,
    month: MONTH,
    now: NOW,
    estimate: () => 0,
  })
  expect(combined).toMatchObject({ kind: 'tokensPerHour', stops: true })
})

test('turn and token caps are unlimited by default, apply when configured globally or per target, and can be disabled with zero or null', () => {
  const heavy = Array.from({ length: 500 }, (_, index) =>
    chargeOf(`h${index}`, { turn: `t-${index}`, at: NOW - 1_000, cost: 0, tokens: 1_000_000 }),
  )

  expect(limitOf({ target: { budget: null }, rolled: heavy, month: MONTH, now: NOW, estimate: () => 0 })).toBeUndefined()
  expect(
    limitOf({
      target: { budget: null },
      rolled: heavy,
      caps: { turnsPerHour: 0, turnsPerDay: null, tokensPerHour: 0, tokensPerDay: null },
      month: MONTH,
      now: NOW,
      estimate: () => 0,
    }),
  ).toBeUndefined()

  const globalCap = limitOf({
    target: { budget: null, tokensPerHour: null },
    rolled: heavy,
    caps: { tokensPerHour: 100_000_000 },
    month: MONTH,
    now: NOW,
    estimate: () => 0,
  })
  expect(globalCap).toMatchObject({ kind: 'tokensPerHour', stops: true })

  const disabledOverride = limitOf({
    target: { budget: null, tokensPerHour: 0 },
    rolled: heavy,
    caps: { tokensPerHour: 100_000_000 },
    month: MONTH,
    now: NOW,
    estimate: () => 0,
  })
  expect(disabledOverride).toBeUndefined()
})

test('createSpend excludes cacheRead tokens from token rate limits while still billing cacheRead cost', () => {
  const { put, append, sessions } = memorySessions()
  const llm = fakeLlm({ 'fake/m': { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25 } })
  put({ id: 'bot', kind: 'bot', parent: null })

  const spend = createSpend({
    llm,
    sessions,
    now: () => NOW,
    ownerOf: place => (place.kind === 'bot' ? place.id : undefined),
    modelOf: () => 'fake/m',
  })

  const bot: MeteredEntity = { id: 'bot', paused: false, budget: null, tokensPerHour: 1_000_000 }
  spend.add(
    append('bot', recordOf('cached-turn', 0, { usage: usageOf(200_000, { output: 100_000, cacheWrite: 200_000, cacheRead: 50_000_000 }) }), {
      turn: 'turn-1',
    }),
  )

  const underLimit = spend.of(bot)
  expect(underLimit.hold).toBeUndefined()
  expect(underLimit.spent).toBeCloseTo(0.2 + 0.2 + 5.0 + 0.25, 5)

  spend.add(
    append('bot', recordOf('second-turn', 0, { usage: usageOf(300_000, { output: 200_000, cacheRead: 10_000_000 }) }), {
      turn: 'turn-2',
    }),
  )

  expect(spend.of(bot)).toMatchObject({ hold: 'limit', limit: { kind: 'tokensPerHour', stops: true } })
})

test('createSpend rolls up a three-level project tree, propagates parent pauses and limits downward, and works flat without a roster', async () => {
  const { put, append, sessions } = memorySessions()
  const llm = fakeLlm({ 'fake/m': PRICE_ONE })

  const lead: Agent = { id: 'lead', name: 'Atlas', role: 'Project Lead', parent: null, paused: false, budget: 5 }
  const team: Agent = { id: 'team', name: 'Docs', role: 'Team Lead', parent: 'lead', paused: false, budget: null }
  const worker: Agent = { id: 'worker', name: 'Scout', role: 'Worker', parent: 'team', paused: false, budget: null }
  const roster = new Map<string, Agent>([lead, team, worker].map(agent => [agent.id, agent]))

  put({ id: 'lead', kind: 'project', parent: null })
  put({ id: 'team', kind: 'project', parent: null })
  put({ id: 'worker', kind: 'project', parent: null })
  put({ id: 'sub', kind: 'agent', parent: 'worker' })

  const spend = createSpend<Agent>({
    llm,
    sessions,
    now: () => NOW,
    ownerOf: place => (place.kind === 'project' ? place.id : undefined),
    modelOf: () => 'fake/m',
    parentOf: (agent, map) => (agent.parent ? map?.get(agent.parent) : undefined),
    childrenOf: (id, map) => (map ? [...map.values()].filter(agent => agent.parent === id) : []),
    inheritReason: (ancestor, limit) => `Its ${ancestor.role} ${ancestor.name} ${limit.reason.charAt(0).toLowerCase()}${limit.reason.slice(1)}`,
  })

  spend.add(append('lead', recordOf('r1', 1_000_000), { turn: 't-lead' }))
  spend.add(append('team', recordOf('r2', 500_000), { turn: 't-team' }))
  spend.add(append('worker', recordOf('r3', 2_000_000), { turn: 't-worker' }))
  spend.add(append('sub', recordOf('r4', 500_000), { turn: 't-sub' }))

  expect(spend.of(lead, roster)).toEqual({ spent: 4, spentOwn: 1 })
  expect(spend.of(team, roster)).toMatchObject({ spent: 3, spentOwn: 0.5 })
  expect(spend.of(team, roster).hold).toBeUndefined()
  expect(spend.of(worker, roster)).toMatchObject({
    spent: 2.5,
    spentOwn: 2,
    hold: 'limit',
    limit: {
      kind: 'estimate',
      reason: 'Its Project Lead Atlas would likely pass its $5.00 monthly limit with the next turn',
      stops: false,
    },
  })

  spend.add(append('sub', recordOf('r5', 1_500_000), { turn: 't-sub-2' }))
  expect(spend.of(lead, roster)).toMatchObject({ spent: 5.5, hold: 'limit', limit: { kind: 'budget', stops: true } })
  expect(spend.of(team, roster)).toMatchObject({
    spent: 4.5,
    hold: 'limit',
    limit: { kind: 'budget', reason: 'Its Project Lead Atlas reached its $5.00 monthly limit', stops: true },
  })
  expect(spend.of(worker, roster)).toMatchObject({
    spent: 4,
    hold: 'limit',
    limit: { kind: 'budget', reason: 'Its Project Lead Atlas reached its $5.00 monthly limit', stops: true },
  })

  const pausedLead = { ...lead, paused: true }
  const pausedRoster = new Map(roster)
  pausedRoster.set(lead.id, pausedLead)
  expect(spend.of(worker, pausedRoster)).toEqual({ spent: 4, spentOwn: 2, hold: 'paused' })
  expect(stopsWork(spend.of(worker, pausedRoster))).toBe(true)

  const flat = createSpend({
    llm,
    sessions,
    now: () => NOW,
    ownerOf: place => (place.kind === 'project' ? place.id : undefined),
    modelOf: () => 'fake/m',
  })
  await flat.load()
  expect(flat.of({ id: 'lead', paused: false, budget: 2 })).toEqual({ spent: 1, spentOwn: 1 })
})

test('createBills persists turn reassignments in a named table and createSpend preserves them across reloads', async () => {
  const db = new Database(':memory:', { strict: true })
  db.run('create table project_bills (turn text primary key, payer text not null, session text not null, at integer not null)')

  expect(() => createBills(db, 'bad; drop table project_bills')).toThrow()

  const bills = createBills(db, 'project_bills')
  const { put, append, sessions } = memorySessions()
  const llm = fakeLlm({ 'fake/m': PRICE_ONE })
  const turns = new Map<string, { session: string; started: number }>([['turn-9', { session: 'scout', started: NOW - 1_000 }]])

  put({ id: 'planner', kind: 'bot', parent: null })
  put({ id: 'scout', kind: 'bot', parent: null })

  const options = {
    bills,
    llm,
    sessions,
    turns: { get: (id: string) => turns.get(id) },
    now: () => NOW,
    ownerOf: (place: Place) => (place.kind === 'bot' ? place.id : undefined),
    modelOf: () => 'fake/m',
  }

  const planner: MeteredEntity = { id: 'planner', paused: false, budget: null }
  const scout: MeteredEntity = { id: 'scout', paused: false, budget: null }

  const first = createSpend(options)
  first.add(append('scout', recordOf('u1', 1_000_000), { turn: 'turn-9', at: NOW - 500 }))
  expect(first.of(scout)).toEqual({ spent: 1, spentOwn: 1 })

  expect(first.bill('turn-9', 'planner')).toEqual(['planner', 'scout'])
  first.add(append('scout', recordOf('u2', 500_000), { turn: 'turn-9', at: NOW }))
  expect(first.of(planner)).toEqual({ spent: 1.5, spentOwn: 0 })
  expect(first.of(scout)).toEqual({ spent: 0, spentOwn: 0 })

  const reloaded = createSpend(options)
  await reloaded.load()
  expect(reloaded.of(planner)).toEqual({ spent: 1.5, spentOwn: 0 })
  expect(reloaded.of(scout)).toEqual({ spent: 0, spentOwn: 0 })

  bills.prune(NOW)
  expect(bills.since(0)).toEqual([])
  db.close()
})

test('createSpend.ofMany matches createSpend.of across a multi-level tree with budgets, caps, and pauses', () => {
  const { put, append, sessions } = memorySessions()
  const llm = fakeLlm({ 'fake/m': PRICE_ONE })

  const root: Agent = { id: 'root', name: 'Root', role: 'Project', parent: null, paused: false, budget: 4, tokensPerHour: 3_500_000 }
  const branchA: Agent = { id: 'a', name: 'Branch A', role: 'Internal', parent: 'root', paused: false, budget: null }
  const branchB: Agent = { id: 'b', name: 'Branch B', role: 'Internal', parent: 'root', paused: true, budget: null }
  const leafA: Agent = { id: 'a1', name: 'Leaf A1', role: 'Sub', parent: 'a', paused: false, budget: null }
  const leafB: Agent = { id: 'b1', name: 'Leaf B1', role: 'Sub', parent: 'b', paused: false, budget: null }
  const all = [root, branchA, branchB, leafA, leafB]
  const roster = new Map<string, Agent>(all.map(agent => [agent.id, agent]))
  for (const agent of all) put({ id: agent.id, kind: 'project', parent: agent.parent })

  const spend = createSpend<Agent>({
    llm,
    sessions,
    now: () => NOW,
    ownerOf: place => (roster.has(place.id) ? place.id : undefined),
    modelOf: () => 'fake/m',
    parentOf: (agent, map) => (agent.parent ? map?.get(agent.parent) : undefined),
    childrenOf: (id, map) => (map ? [...map.values()].filter(agent => agent.parent === id) : []),
  })

  spend.add(append('a1', recordOf('u1', 1_500_000), { turn: 't1', at: NOW - 10_000 }))
  spend.add(append('b1', recordOf('u2', 2_000_000), { turn: 't2', at: NOW - 5_000 }))

  const batch = spend.ofMany(all, roster)
  for (const agent of all) expect(batch.get(agent.id)).toEqual(spend.of(agent, roster))
  expect(batch.get('a1')).toMatchObject({ hold: 'limit', limit: { kind: 'tokensPerHour', stops: true } })
  expect(batch.get('b1')).toEqual({ spent: 2, spentOwn: 2, hold: 'paused' })
})

