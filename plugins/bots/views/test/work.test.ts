import type { BotSummary } from '@sand/bots/contract'
import { expect, test } from 'bun:test'
import { botStatus, faceStateOf, memberLine, statusLine, teamStatus, workingSince } from '../src/web/work'

const bot = (extra: Partial<BotSummary> = {}): BotSummary => ({
  id: 'harbor',
  name: 'Harbor',
  initial: 'H',
  color: 'sky',
  computer: 'this-pc',
  projects: [],
  paused: false,
  budget: null,
  folderId: null,
  parent: null,
  domain: '',
  turnsPerHour: null,
  turnsPerDay: null,
  tokensPerHour: null,
  tokensPerDay: null,
  model: null,
  effort: null,
  speed: null,
  created: 1,
  updated: 1,
  folder: '/bots/harbor',
  subagents: [],
  background: [],
  talked: 1,
  status: 'idle',
  spent: 0,
  spentOwn: 0,
  jobs: [],
  last: { entry: 'ask', role: 'user', text: 'Check the harbour schedule', at: 500 },
  ...extra,
})

test("a bot's line counts the jobs it runs itself, even while it replies, leaves subagents to their own rows, and times its work from the first to start", () => {
  const replying = bot({ status: 'working', subagents: [300], background: [400, 450] })
  expect(statusLine(replying)).toBe('2 jobs working')
  expect(workingSince(replying)).toBe(300)
  expect(botStatus(replying)).toBe('running')

  const delegating = bot({ subagents: [100, 200] })
  expect(statusLine(delegating)).toBe('Check the harbour schedule')
  expect(botStatus(delegating)).toBe('running')
  expect(statusLine(bot({ background: [100] }))).toBe('1 job working')
  expect(botStatus(bot({ background: [100] }))).toBe('running')
  expect(statusLine(bot({ status: 'working' }))).toBe('Working')
  expect(workingSince(bot({ status: 'working' }))).toBe(500)
  expect(statusLine(bot())).toBe('Check the harbour schedule')
  expect(workingSince(bot())).toBeUndefined()
})

test('a Team Lead that waits is with its Project Lead, never needing the user, and its Project rolls up the lead needing the user, then the team waiting on the lead, then working, then held', () => {
  const lead = bot({ id: 'atlas', name: 'Atlas', projects: ['harbor'] })
  const asking = bot({ id: 'tide', parent: 'atlas', status: 'waiting' })
  const job = { id: 'j', bot: 'tide', title: 'Tide tables', goal: 'g', done: 'd', paused: false, status: 'needs' as const, runs: [], created: 1, updated: 1 }
  const withJob = bot({ id: 'tide', parent: 'atlas', jobs: [job] })
  const busy = bot({ id: 'mast', parent: 'atlas', background: [100] })
  const paused = bot({ id: 'keel', parent: 'atlas', paused: true, hold: 'paused' })
  const noChat = () => undefined

  for (const member of [asking, withJob]) {
    expect(botStatus(member)).toBeUndefined()
    expect(faceStateOf(member)).toBeUndefined()
    expect(memberLine(member, lead)).toBe('With Atlas')
  }
  expect(botStatus(bot({ parent: 'atlas' }), { childWaiting: true })).toBeUndefined()
  expect(memberLine(busy, lead)).toBe('1 job working')

  expect(teamStatus(bot({ ...lead, status: 'waiting' }), [busy, paused, asking], noChat)).toBe('waiting')
  expect(teamStatus(lead, [busy, paused, asking], noChat)).toBe('team')
  expect(teamStatus(lead, [busy, paused], noChat)).toBe('running')
  expect(teamStatus(lead, [paused], noChat)).toBe('stopped')
  expect(teamStatus(lead, [bot({ parent: 'atlas' })], noChat)).toBeUndefined()
  expect(teamStatus(lead, [bot({ id: 'tide', parent: 'atlas' })], id => (id === 'tide' ? { childWaiting: true } : undefined))).toBe('team')
})

test('a bot shows waiting when its chat or a descendant subagent needs the user', () => {
  const idle = bot({ subagents: [100] })
  expect(botStatus(idle, { childWaiting: true })).toBe('waiting')
  expect(faceStateOf(idle, { childWaiting: true })).toBe('waiting')
  expect(botStatus(idle, { childWaiting: false })).toBe('running')
  expect(faceStateOf(idle, { childWaiting: false })).toBe('running')
})
