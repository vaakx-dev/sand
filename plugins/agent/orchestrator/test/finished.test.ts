import { agentChange, agentRemove, agents, type AgentSummary } from '@sand/agents/contract'
import { contextLink, type ContextRecord, type Message, type Session, sessionRemove } from '@sand/chats/contract'
import type { Ledger } from '@sand/ledger/contract'
import { type PendingItem, turnEnd, type TurnInfo, turnLost, type TurnResult, turnStart } from '@sand/turns-contract/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { openAssignments } from '../src/assignments'
import type { OrchestratorContext } from '../src/context'
import type { Notice } from '../src/contract'
import { reportFinished } from '../src/finished'
import type { Outbox } from '../src/outbox'
import type { Owners } from '../src/owners'
import { schema } from '../src/schema'
import type { Starters } from '../src/starters'
import { createWaits } from '../src/waits'

function createLedger(): Ledger {
  const db = new Database(':memory:', { strict: true })
  for (const step of schema) {
    for (const statement of step) db.run(statement)
  }
  return {
    db,
    migrate: () => {},
    tx: <T>(fn: () => T) => fn(),
    compact: () => {},
  }
}

function sessionOf(id: string, kind: Session['kind'], parent: string | null, title = id): Session {
  return { id, owner: 'thread', kind, parent, title, archived: null, path: () => [] } as unknown as Session
}

function userPrompt(text: string): Message {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function signedMessage(fromId: string, text: string, label = fromId): Message {
  const record: ContextRecord = { v: 1, id: `ctx-${fromId}`, kind: 'thread', label, data: { id: fromId, sent: true } }
  return {
    role: 'user',
    content: [{ type: 'text', text: `${contextLink(record)} ${text}` }, { type: 'context', records: [record] }],
  }
}

function setup(
  sessionsById: Map<string, Session>,
  options?: {
    running?: Set<string>
    paused?: Set<string>
    pending?: Map<string, PendingItem[]>
    latestTurns?: Map<string, TurnInfo>
    ledger?: Ledger
    onDeliver?: (toId: string, notice: Notice) => Promise<void> | void
    errors?: unknown[]
  },
) {
  let onTurnStart: ((session: Session, prompt: Message, info: TurnInfo) => void) | undefined
  let onTurnEnd: ((session: Session, result: TurnResult, info: TurnInfo) => void) | undefined
  let onTurnLost: ((session: Session, info: TurnInfo) => void) | undefined
  let onSessionRemove: ((id: string) => void) | undefined
  let onAgentChange: ((agent: AgentSummary) => void) | undefined
  let onAgentRemove: ((id: string) => void) | undefined
  const delivered: Array<{ to: { owner: string; id: string }; notice: Notice }> = []
  const running = options?.running ?? new Set<string>()
  const paused = options?.paused ?? new Set<string>()
  const pending = options?.pending ?? new Map<string, PendingItem[]>()
  const latestTurns = options?.latestTurns ?? new Map<string, TurnInfo>()
  const ledger = options?.ledger ?? createLedger()
  const waits = createWaits()
  const agentService = {
    get: (id: string) => (paused.has(id) ? ({ id, paused: true } as AgentSummary) : ({ id, paused: false } as AgentSummary)),
  }

  const ctx = {
    get: (service: unknown) => (service === agents ? agentService : undefined),
    report: (error: unknown) => {
      if (options?.errors) options.errors.push(error)
      else throw error
    },
    sessions: {
      open: (id: string) => sessionsById.get(id),
      children: () => [],
    },
    turns: {
      pending: (session: Session) => pending.get(session.id) ?? [],
      current: (session: Session) => (running.has(session.id) ? ({ status: 'running' } as TurnInfo) : undefined),
      list: (session: Session) => {
        const latest = latestTurns.get(session.id)
        return latest ? [latest] : []
      },
    },
    on(event: unknown, handler: (...args: unknown[]) => void) {
      if (event === turnStart) onTurnStart = handler as typeof onTurnStart
      if (event === turnEnd) onTurnEnd = handler as typeof onTurnEnd
      if (event === turnLost) onTurnLost = handler as typeof onTurnLost
      if (event === sessionRemove) onSessionRemove = handler as typeof onSessionRemove
      if (event === agentChange) onAgentChange = handler as typeof onAgentChange
      if (event === agentRemove) onAgentRemove = handler as typeof onAgentRemove
      return () => {}
    },
  } as unknown as OrchestratorContext

  const starters = { of: () => undefined } as unknown as Starters
  const assignments = openAssignments(ledger)
  const owners = {
    deliver: async (to: { owner: string; id: string }, notice: Notice) => {
      await options?.onDeliver?.(to.id, notice)
      delivered.push({ to, notice })
      return true
    },
    record: async () => {},
  } as unknown as Owners

  reportFinished(ctx, {
    starters,
    assignments,
    waits,
    owners,
    stopped: new Set(),
    answered: new Set(),
    outbox: {} as Outbox,
  })

  const start = (session: Session, prompt: Message, origin: TurnInfo['origin'], turnId: string) => {
    running.add(session.id)
    onTurnStart!(session, prompt, { id: turnId, origin, status: 'running' } as unknown as TurnInfo)
  }

  const end = async (session: Session, text: string, origin: TurnInfo['origin'], turnId: string, status: TurnInfo['status'] = 'completed') => {
    running.delete(session.id)
    onTurnEnd!(session, { text } as TurnResult, { id: turnId, origin, status, ended: 1_000 } as unknown as TurnInfo)
    await Bun.sleep(0)
  }

  const lose = async (session: Session, origin: TurnInfo['origin'], turnId: string) => {
    running.delete(session.id)
    onTurnLost?.(session, { id: turnId, origin, status: 'lost', ended: 1_000 } as unknown as TurnInfo)
    await Bun.sleep(0)
  }

  const pause = async (id: string) => {
    paused.add(id)
    onAgentChange?.({ id, paused: true } as AgentSummary)
    await Bun.sleep(0)
  }

  const remove = async (id: string) => {
    sessionsById.delete(id)
    onSessionRemove?.(id)
    await Bun.sleep(0)
  }

  const removeAgent = async (id: string) => {
    sessionsById.delete(id)
    onAgentRemove?.(id)
    await Bun.sleep(0)
  }

  return { delivered, ledger, assignments, waits, start, end, lose, pause, remove, removeAgent }
}

test('a user-triggered turn on an internal bot never notifies its parent', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const child = sessionOf('internal-1', 'agent', parent.id, 'Builder')
  const { delivered, start, end } = setup(
    new Map([
      [parent.id, parent],
      [child.id, child],
    ]),
  )

  start(child, userPrompt('Quick question directly from user'), 'user', 'turn-user-1')
  await end(child, 'Here is your answer.', 'user', 'turn-user-1')

  expect(delivered).toEqual([])
})

test('a peer-triggered turn replies to the requesting sibling and never notifies the parent', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const siblingA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const siblingB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const { delivered, start, end } = setup(
    new Map([
      [parent.id, parent],
      [siblingA.id, siblingA],
      [siblingB.id, siblingB],
    ]),
  )

  start(siblingB, signedMessage(siblingA.id, 'Please export the new helper'), 'agent', 'turn-peer-1')
  await end(siblingB, 'Exported it.', 'agent', 'turn-peer-1')

  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: siblingA.id })
  expect(delivered[0]!.notice.text).toContain('Core')
  expect(delivered[0]!.notice.text).toContain('Exported it.')
})

test('a parent-triggered batch stays quiet across multiple children and peer follow-ups, then sends one consolidated summary', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const childA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const childB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const sessions = new Map([
    [parent.id, parent],
    [childA.id, childA],
    [childB.id, childB],
  ])

  let followUpStarted = false
  const harness = setup(sessions, {
    onDeliver(toId, notice) {
      if (toId === childA.id && !followUpStarted) {
        followUpStarted = true
        harness.start(childA, userPrompt(notice.text), 'job', 'turn-a-2')
      }
    },
  })

  harness.start(childA, signedMessage(parent.id, 'Build UI'), 'agent', 'turn-a-1')
  harness.start(childB, signedMessage(parent.id, 'Build Core'), 'agent', 'turn-b-1')

  await harness.end(childB, 'Core ready.', 'agent', 'turn-b-1')
  expect(harness.delivered).toEqual([])

  harness.start(childB, signedMessage(childA.id, 'Need extra field on contract'), 'agent', 'turn-b-2')
  await harness.end(childA, 'Waiting on Core for extra field.', 'agent', 'turn-a-1')
  expect(harness.delivered).toEqual([])

  await harness.end(childB, 'Added extra field.', 'agent', 'turn-b-2')
  expect(harness.delivered).toHaveLength(1)
  expect(harness.delivered[0]!.to).toEqual({ owner: 'thread', id: childA.id })

  await harness.end(childA, 'UI complete using extra field.', 'job', 'turn-a-2')

  expect(harness.delivered).toHaveLength(2)
  const parentNotice = harness.delivered[1]!
  expect(parentNotice.to).toEqual({ owner: 'thread', id: parent.id })
  expect(parentNotice.notice.text).toContain('2 child agents finished')
  expect(parentNotice.notice.text).toContain('UI')
  expect(parentNotice.notice.text).toContain('UI complete using extra field.')
  expect(parentNotice.notice.text).toContain('Core')
  expect(parentNotice.notice.text).toContain('Added extra field.')
})

test('a child agent does not notify its parent while the parent is actively waiting on it', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const child = sessionOf('sub-1', 'agent', parent.id, 'Researcher')
  const { delivered, waits, start, end } = setup(
    new Map([
      [parent.id, parent],
      [child.id, child],
    ]),
  )

  start(child, signedMessage(parent.id, 'Look this up'), 'agent', 'turn-wait-1')
  await waits.during({ owner: 'thread', id: parent.id }, child.id, () => end(child, 'Found it.', 'agent', 'turn-wait-1'))

  expect(delivered).toEqual([])
})

test('a top-level agent with no parent does not emit a parent completion notice', async () => {
  const topLevel = sessionOf('project-1', 'agent', null, 'Project')
  const { delivered, start, end } = setup(new Map([[topLevel.id, topLevel]]))

  start(topLevel, userPrompt('Do work'), 'user', 'turn-top-1')
  await end(topLevel, 'Done.', 'user', 'turn-top-1')

  expect(delivered).toEqual([])
})

test('a parent-dispatched child reports back after a follow-up background job turn', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const child = sessionOf('internal-1', 'agent', parent.id, 'Builder')
  const { delivered, start, end } = setup(
    new Map([
      [parent.id, parent],
      [child.id, child],
    ]),
  )

  start(child, signedMessage(parent.id, 'Run the full build and report back'), 'agent', 'turn-1')
  await end(child, 'Started build in background.', 'agent', 'turn-1')

  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })

  start(child, userPrompt('Background job finished with exit 0'), 'job', 'turn-2')
  await end(child, 'Build passed and PR merged.', 'job', 'turn-2')

  expect(delivered).toHaveLength(2)
  expect(delivered[1]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(delivered[1]!.notice.text).toContain('Build passed and PR merged.')
})

test('a parent-dispatched child still reports its follow-up job turn across a restart', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const child = sessionOf('internal-1', 'agent', parent.id, 'Builder')
  const sessions = new Map([
    [parent.id, parent],
    [child.id, child],
  ])
  const ledger = createLedger()

  const beforeRestart = setup(sessions, { ledger })
  beforeRestart.start(child, signedMessage(parent.id, 'Ship the release'), 'agent', 'turn-1')
  await beforeRestart.end(child, 'Kicked off release job.', 'agent', 'turn-1')
  expect(beforeRestart.delivered).toHaveLength(1)

  const afterRestart = setup(sessions, { ledger })
  afterRestart.start(child, userPrompt('Release job completed'), 'job', 'turn-2')
  await afterRestart.end(child, 'Release v2.0 is live.', 'job', 'turn-2')

  expect(afterRestart.delivered).toHaveLength(1)
  expect(afterRestart.delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(afterRestart.delivered[0]!.notice.text).toContain('Release v2.0 is live.')
})

test('a direct user turn clears the persisted assignment so later background jobs do not notify the parent', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const child = sessionOf('internal-1', 'agent', parent.id, 'Builder')
  const { delivered, start, end } = setup(
    new Map([
      [parent.id, parent],
      [child.id, child],
    ]),
  )

  start(child, signedMessage(parent.id, 'Earlier parent task'), 'agent', 'turn-parent-1')
  await end(child, 'Done with parent task.', 'agent', 'turn-parent-1')
  expect(delivered).toHaveLength(1)

  start(child, userPrompt('Run a quick local check for me directly'), 'user', 'turn-user-1')
  await end(child, 'Started check in background.', 'user', 'turn-user-1')
  expect(delivered).toHaveLength(1)

  start(child, userPrompt('Local check job finished'), 'job', 'turn-user-job-2')
  await end(child, 'Local check passed.', 'job', 'turn-user-job-2')
  expect(delivered).toHaveLength(1)
})

test('a peer-dispatched turn followed by a background job still replies to the peer across a restart', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const siblingA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const siblingB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const sessions = new Map([
    [parent.id, parent],
    [siblingA.id, siblingA],
    [siblingB.id, siblingB],
  ])
  const ledger = createLedger()

  const beforeRestart = setup(sessions, { ledger })
  beforeRestart.start(siblingB, signedMessage(siblingA.id, 'Run schema codegen'), 'agent', 'turn-peer-1')
  await beforeRestart.end(siblingB, 'Started codegen job.', 'agent', 'turn-peer-1')
  expect(beforeRestart.delivered).toHaveLength(1)
  expect(beforeRestart.delivered[0]!.to).toEqual({ owner: 'thread', id: siblingA.id })

  const afterRestart = setup(sessions, { ledger })
  afterRestart.start(siblingB, userPrompt('Codegen finished'), 'job', 'turn-peer-2')
  await afterRestart.end(siblingB, 'Schema types updated.', 'job', 'turn-peer-2')

  expect(afterRestart.delivered).toHaveLength(1)
  expect(afterRestart.delivered[0]!.to).toEqual({ owner: 'thread', id: siblingA.id })
  expect(afterRestart.delivered[0]!.notice.text).toContain('Schema types updated.')
})

test('an open sibling batch survives a restart and delivers one consolidated summary when the remaining child finishes', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const childA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const childB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const sessions = new Map([
    [parent.id, parent],
    [childA.id, childA],
    [childB.id, childB],
  ])
  const ledger = createLedger()

  const beforeRestart = setup(sessions, { ledger })
  beforeRestart.start(childA, signedMessage(parent.id, 'Build UI'), 'agent', 'turn-a-1')
  beforeRestart.start(childB, signedMessage(parent.id, 'Build Core'), 'agent', 'turn-b-1')
  await beforeRestart.end(childA, 'UI done.', 'agent', 'turn-a-1')
  expect(beforeRestart.delivered).toEqual([])

  const afterRestart = setup(sessions, { ledger, running: new Set([childB.id]) })
  await afterRestart.end(childB, 'Core done.', 'agent', 'turn-b-1')

  expect(afterRestart.delivered).toHaveLength(1)
  expect(afterRestart.delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(afterRestart.delivered[0]!.notice.text).toContain('2 child agents finished')
  expect(afterRestart.delivered[0]!.notice.text).toContain('UI done.')
  expect(afterRestart.delivered[0]!.notice.text).toContain('Core done.')
})

test('pausing a child with pending work unblocks already-finished siblings and does not block turnEnd reporting', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const childA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const childB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const pending = new Map<string, PendingItem[]>([[childB.id, [{ id: 'p-1', held: false } as PendingItem]]])
  const { delivered, start, end, pause } = setup(
    new Map([
      [parent.id, parent],
      [childA.id, childA],
      [childB.id, childB],
    ]),
    { pending },
  )

  start(childA, signedMessage(parent.id, 'Build UI'), 'agent', 'turn-a-1')
  start(childB, signedMessage(parent.id, 'Build Core'), 'agent', 'turn-b-1')
  await end(childA, 'UI done.', 'agent', 'turn-a-1')
  expect(delivered).toEqual([])

  await pause(childB.id)
  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(delivered[0]!.notice.text).toContain('UI done.')

  await end(childB, 'Core partial work done.', 'agent', 'turn-b-1')
  expect(delivered).toHaveLength(2)
  expect(delivered[1]!.notice.text).toContain('Core partial work done.')
})

test('startup reconciliation prunes paused or idle active batch rows and flushes ready siblings', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const childA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const childB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const childC = sessionOf('internal-c', 'agent', parent.id, 'Docs')
  const sessions = new Map([
    [parent.id, parent],
    [childA.id, childA],
    [childB.id, childB],
    [childC.id, childC],
  ])
  const ledger = createLedger()

  const beforeRestart = setup(sessions, { ledger })
  beforeRestart.start(childA, signedMessage(parent.id, 'Build UI'), 'agent', 'turn-a-1')
  beforeRestart.start(childB, signedMessage(parent.id, 'Build Core'), 'agent', 'turn-b-1')
  beforeRestart.start(childC, signedMessage(parent.id, 'Write Docs'), 'agent', 'turn-c-1')
  await beforeRestart.end(childA, 'UI done.', 'agent', 'turn-a-1')
  expect(beforeRestart.delivered).toEqual([])

  const afterRestart = setup(sessions, {
    ledger,
    paused: new Set([childB.id]),
    pending: new Map([[childB.id, [{ id: 'p-1', held: false } as PendingItem]]]),
  })
  await Bun.sleep(0)

  expect(afterRestart.delivered).toHaveLength(1)
  expect(afterRestart.delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(afterRestart.delivered[0]!.notice.text).toContain('UI done.')
  expect(afterRestart.assignments.listBatches()).toEqual([])
})

test('lost-turn recovery clears active batch state and flushes ready siblings', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const childA = sessionOf('internal-a', 'agent', parent.id, 'UI')
  const childB = sessionOf('internal-b', 'agent', parent.id, 'Core')
  const { delivered, assignments, start, end, lose } = setup(
    new Map([
      [parent.id, parent],
      [childA.id, childA],
      [childB.id, childB],
    ]),
  )

  start(childA, signedMessage(parent.id, 'Build UI'), 'agent', 'turn-a-1')
  start(childB, signedMessage(parent.id, 'Build Core'), 'agent', 'turn-b-1')
  await end(childA, 'UI done.', 'agent', 'turn-a-1')
  expect(delivered).toEqual([])

  await lose(childB, 'agent', 'turn-b-1')
  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(delivered[0]!.notice.text).toContain('UI done.')
  expect(assignments.listBatches()).toEqual([])
})

test('failed deliver preserves the batch in SQLite until a later delivery succeeds', async () => {
  const parent = sessionOf('project-1', 'agent', null, 'Project')
  const child = sessionOf('internal-1', 'agent', parent.id, 'Builder')
  const sessions = new Map([
    [parent.id, parent],
    [child.id, child],
  ])
  const ledger = createLedger()
  const errors: unknown[] = []
  let shouldFail = true

  const first = setup(sessions, {
    ledger,
    errors,
    onDeliver: async () => {
      if (shouldFail) throw new Error('temporary delivery failure')
    },
  })

  first.start(child, signedMessage(parent.id, 'Ship fix'), 'agent', 'turn-1')
  await first.end(child, 'Fix shipped.', 'agent', 'turn-1')

  expect(errors).toHaveLength(1)
  expect(first.delivered).toEqual([])
  expect(first.assignments.listBatches()).toHaveLength(1)
  expect(first.assignments.listBatches()[0]!.result?.report.result).toBe('Fix shipped.')

  shouldFail = false
  const afterRestart = setup(sessions, { ledger })
  await Bun.sleep(0)

  expect(afterRestart.delivered).toHaveLength(1)
  expect(afterRestart.delivered[0]!.notice.text).toContain('Fix shipped.')
  expect(afterRestart.assignments.listBatches()).toEqual([])
})
