import { type AgentNotify, agentNotify, agentRemove } from '@sand/agents/contract'
import { type Message, type Session, sessionRemove } from '@sand/chats/contract'
import type { ConversationRef } from '@sand/engine/contract'
import type { Ledger } from '@sand/ledger/contract'
import { turnEnd, type TurnInfo, turnLost, type TurnOrigin, type TurnResult, turnStart } from '@sand/turns-contract/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { openCallbacks } from '../src/callbacks'
import type { OrchestratorContext } from '../src/context'
import type { Notice } from '../src/contract'
import { reportFinished } from '../src/finished'
import type { Outbox } from '../src/outbox'
import type { Owners } from '../src/owners'
import { schema } from '../src/schema'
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

function sessionOf(id: string, title = id, owner: Session['owner'] = 'thread'): Session {
  return { id, owner, kind: 'agent', parent: null, title, archived: null, path: () => [] } as unknown as Session
}

function userPrompt(text: string): Message {
  return { role: 'user', content: [{ type: 'text', text }] }
}

function setup(
  sessionsById: Map<string, Session>,
  options?: {
    ledger?: Ledger
    onDeliver?: (to: ConversationRef, notice: Notice) => Promise<void> | void
    errors?: unknown[]
  },
) {
  let onNotify: ((registration: AgentNotify) => void) | undefined
  let onTurnStart: ((session: Session, prompt: Message, info: TurnInfo) => void) | undefined
  let onTurnEnd: ((session: Session, result: TurnResult, info: TurnInfo) => void) | undefined
  let onTurnLost: ((session: Session, info: TurnInfo) => void) | undefined
  let onSessionRemove: ((id: string) => void) | undefined
  let onAgentRemove: ((id: string) => void) | undefined

  const delivered: Array<{ to: ConversationRef; notice: Notice }> = []
  const ledger = options?.ledger ?? createLedger()
  const callbacks = openCallbacks(ledger)
  const waits = createWaits()

  const ctx = {
    get: () => undefined,
    report: (error: unknown) => {
      if (options?.errors) options.errors.push(error)
      else throw error
    },
    sessions: {
      open: (id: string) => sessionsById.get(id),
    },
    on(event: unknown, handler: (...args: unknown[]) => void) {
      if (event === agentNotify) onNotify = handler as typeof onNotify
      if (event === turnStart) onTurnStart = handler as typeof onTurnStart
      if (event === turnEnd) onTurnEnd = handler as typeof onTurnEnd
      if (event === turnLost) onTurnLost = handler as typeof onTurnLost
      if (event === sessionRemove) onSessionRemove = handler as typeof onSessionRemove
      if (event === agentRemove) onAgentRemove = handler as typeof onAgentRemove
    },
  } as unknown as OrchestratorContext

  const owners = {
    deliver: async (to: ConversationRef, notice: Notice) => {
      await options?.onDeliver?.(to, notice)
      delivered.push({ to, notice })
      return true
    },
    record: async () => {},
  } as unknown as Owners

  const outbox = { put: () => {} } as unknown as Outbox

  reportFinished(ctx, {
    callbacks,
    waits,
    owners,
    stopped: new Set(),
    answered: new Set(),
    outbox,
  })

  const notify = (registration: AgentNotify) => {
    onNotify?.(registration)
  }

  const start = (session: Session, turnId: string, { origin = 'agent', pending }: { origin?: TurnOrigin; pending?: string } = {}) => {
    onTurnStart?.(session, userPrompt('work'), { id: turnId, origin, status: 'running', pending } as TurnInfo)
  }

  const end = async (session: Session, text: string, turnId: string, origin: TurnOrigin = 'agent') => {
    onTurnEnd?.(session, { text } as TurnResult, { id: turnId, origin, status: 'completed', ended: 100 } as TurnInfo)
    await Bun.sleep(0)
  }

  const lose = (session: Session, turnId: string, origin: TurnOrigin = 'agent') => {
    onTurnLost?.(session, { id: turnId, origin, status: 'lost' } as TurnInfo)
  }

  const removeSession = (id: string) => {
    onSessionRemove?.(id)
  }

  const removeAgent = (id: string) => {
    onAgentRemove?.(id)
  }

  return { delivered, ledger, callbacks, notify, start, end, lose, removeSession, removeAgent }
}

test('single caller receives turn report on turnEnd and callback row is removed', async () => {
  const parent = sessionOf('parent-1', 'Lead')
  const worker = sessionOf('worker-1', 'Builder')
  const { delivered, callbacks, notify, start, end } = setup(
    new Map([
      [parent.id, parent],
      [worker.id, worker],
    ]),
  )

  notify({ requestId: 'req-1', thread: worker.id, targets: [parent.id], turn: 'turn-1' })
  start(worker, 'turn-1')
  await end(worker, 'Build succeeded.', 'turn-1')

  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: parent.id })
  expect(delivered[0]!.notice.clientRequestId).toBe('worker-1@turn-1')
  expect(delivered[0]!.notice.text).toContain('Build succeeded.')
  expect(callbacks.list()).toEqual([])
})

test('multi-recipient callbacks deliver independently without blocking each other', async () => {
  const recipientA = sessionOf('agent-a', 'Reviewer A')
  const recipientB = sessionOf('agent-b', 'Reviewer B')
  const worker = sessionOf('worker-1', 'Builder')
  const gate = Promise.withResolvers<void>()

  const { delivered, callbacks, notify, start, end } = setup(
    new Map([
      [recipientA.id, recipientA],
      [recipientB.id, recipientB],
      [worker.id, worker],
    ]),
    {
      onDeliver: async to => {
        if (to.id === recipientA.id) await gate.promise
      },
    },
  )

  notify({ requestId: 'req-1', thread: worker.id, targets: [recipientA.id, recipientB.id], turn: 'turn-1' })
  start(worker, 'turn-1')
  await end(worker, 'Ready for review.', 'turn-1')

  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: recipientB.id })
  expect(callbacks.list().map(row => row.target.id)).toEqual([recipientA.id])

  gate.resolve()
  await Bun.sleep(0)

  expect(delivered).toHaveLength(2)
  expect(delivered[1]!.to).toEqual({ owner: 'thread', id: recipientA.id })
  expect(callbacks.list()).toEqual([])
})

test('user and agent turns without notify deliver nothing', async () => {
  const parent = sessionOf('parent-1', 'Lead')
  const worker = sessionOf('worker-1', 'Builder')
  const { delivered, start, end } = setup(
    new Map([
      [parent.id, parent],
      [worker.id, worker],
    ]),
  )

  start(worker, 'turn-1', { origin: 'user' })
  await end(worker, 'User reply.', 'turn-1', 'user')
  start(worker, 'turn-2', { origin: 'agent' })
  await end(worker, 'Quiet agent reply.', 'turn-2', 'agent')

  expect(delivered).toEqual([])
})

test('concurrent siblings deliver immediately as each finishes', async () => {
  const parent = sessionOf('parent-1', 'Lead')
  const childA = sessionOf('child-a', 'UI')
  const childB = sessionOf('child-b', 'Core')
  const { delivered, callbacks, notify, start, end } = setup(
    new Map([
      [parent.id, parent],
      [childA.id, childA],
      [childB.id, childB],
    ]),
  )

  notify({ requestId: 'req-a', thread: childA.id, targets: [parent.id], turn: 'turn-a' })
  notify({ requestId: 'req-b', thread: childB.id, targets: [parent.id], turn: 'turn-b' })
  start(childA, 'turn-a')
  start(childB, 'turn-b')

  await end(childA, 'UI complete.', 'turn-a')
  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.notice.clientRequestId).toBe('child-a@turn-a')
  expect(delivered[0]!.notice.text).toContain('UI complete.')
  expect(callbacks.list().map(row => row.requestId)).toEqual(['req-b'])

  await end(childB, 'Core complete.', 'turn-b')
  expect(delivered).toHaveLength(2)
  expect(delivered[1]!.notice.clientRequestId).toBe('child-b@turn-b')
  expect(delivered[1]!.notice.text).toContain('Core complete.')
  expect(callbacks.list()).toEqual([])
})

test('queued follow-up preserves earlier turn callback and binds via info.pending on turnStart', async () => {
  const callerA = sessionOf('caller-a', 'Caller A')
  const callerB = sessionOf('caller-b', 'Caller B')
  const worker = sessionOf('worker-1', 'Builder')
  const { delivered, callbacks, notify, start, end } = setup(
    new Map([
      [callerA.id, callerA],
      [callerB.id, callerB],
      [worker.id, worker],
    ]),
  )

  notify({ requestId: 'req-1', thread: worker.id, targets: [callerA.id], turn: 'turn-1' })
  start(worker, 'turn-1')
  notify({ requestId: 'req-2', thread: worker.id, targets: [callerB.id] })

  await end(worker, 'First turn done.', 'turn-1')
  expect(delivered).toHaveLength(1)
  expect(delivered[0]!.to).toEqual({ owner: 'thread', id: callerA.id })
  expect(delivered[0]!.notice.text).toContain('First turn done.')
  expect(callbacks.list().map(row => ({ requestId: row.requestId, turnId: row.turnId }))).toEqual([{ requestId: 'req-2', turnId: null }])

  start(worker, 'turn-2', { pending: 'req-2' })
  await end(worker, 'Second turn done.', 'turn-2')
  expect(delivered).toHaveLength(2)
  expect(delivered[1]!.to).toEqual({ owner: 'thread', id: callerB.id })
  expect(delivered[1]!.notice.text).toContain('Second turn done.')

  start(worker, 'turn-3')
  await end(worker, 'Third turn without notify.', 'turn-3')
  expect(delivered).toHaveLength(2)
  expect(callbacks.list()).toEqual([])
})

test('failed deliver preserves only the failed recipient row in SQLite across restart', async () => {
  const recipientA = sessionOf('agent-a', 'Recipient A')
  const recipientB = sessionOf('agent-b', 'Recipient B')
  const worker = sessionOf('worker-1', 'Builder')
  const sessions = new Map([
    [recipientA.id, recipientA],
    [recipientB.id, recipientB],
    [worker.id, worker],
  ])
  const ledger = createLedger()
  const errors: unknown[] = []

  const beforeRestart = setup(sessions, {
    ledger,
    errors,
    onDeliver: async to => {
      if (to.id === recipientA.id) throw new Error('delivery failed')
    },
  })

  beforeRestart.notify({ requestId: 'req-1', thread: worker.id, targets: [recipientA.id, recipientB.id], turn: 'turn-1' })
  beforeRestart.start(worker, 'turn-1')
  await beforeRestart.end(worker, 'Work finished.', 'turn-1')

  expect(errors).toHaveLength(1)
  expect(beforeRestart.delivered).toHaveLength(1)
  expect(beforeRestart.delivered[0]!.to).toEqual({ owner: 'thread', id: recipientB.id })

  const afterRestart = openCallbacks(ledger)
  expect(afterRestart.list().map(row => ({ requestId: row.requestId, targetId: row.target.id, turnId: row.turnId }))).toEqual([
    { requestId: 'req-1', targetId: recipientA.id, turnId: 'turn-1' },
  ])
})

test('turnLost, sessionRemove, and agentRemove clean up matching callbacks', () => {
  const parent = sessionOf('parent-1', 'Lead')
  const other = sessionOf('other-1', 'Other')
  const workerA = sessionOf('worker-a', 'Worker A')
  const workerB = sessionOf('worker-b', 'Worker B')
  const { callbacks, notify, lose, removeSession, removeAgent } = setup(
    new Map([
      [parent.id, parent],
      [other.id, other],
      [workerA.id, workerA],
      [workerB.id, workerB],
    ]),
  )

  notify({ requestId: 'req-1', thread: workerA.id, targets: [parent.id], turn: 'turn-1' })
  notify({ requestId: 'req-2', thread: workerA.id, targets: [parent.id], turn: 'turn-2' })
  notify({ requestId: 'req-3', thread: workerB.id, targets: [parent.id, other.id], turn: 'turn-3' })

  lose(workerA, 'turn-1')
  expect(callbacks.list().map(row => ({ requestId: row.requestId, targetId: row.target.id }))).toEqual([
    { requestId: 'req-2', targetId: parent.id },
    { requestId: 'req-3', targetId: other.id },
    { requestId: 'req-3', targetId: parent.id },
  ])

  removeSession(workerA.id)
  expect(callbacks.list().map(row => ({ requestId: row.requestId, targetId: row.target.id }))).toEqual([
    { requestId: 'req-3', targetId: other.id },
    { requestId: 'req-3', targetId: parent.id },
  ])

  removeAgent(parent.id)
  expect(callbacks.list().map(row => ({ requestId: row.requestId, targetId: row.target.id }))).toEqual([
    { requestId: 'req-3', targetId: other.id },
  ])
})
