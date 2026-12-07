import type { LLM } from '@sand/accounts/contract'
import type { ChatKind, Session, Sessions } from '@sand/chats/contract'
import type { Ledger } from '@sand/ledger/contract'
import { DEFAULT_CAPS } from '@sand/metering'
import type { ModelSettings } from '@sand/model/contract'
import { turnChange, type TurnInfo, type Turns, type TurnStatus, type WaitReason } from '@sand/turns-contract/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { createApp } from 'drydock'
import fc from 'fast-check'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgents } from '../src/agents'
import { type AgentRole, type AgentSummary, isChildRole, isTopLevel, RECENT_CHILDREN_LIMIT } from '../src/contract'
import { schema } from '../src/schema'

const ROLES: readonly AgentRole[] = ['thread', 'bot', 'project', 'internal', 'sub']
const TURN_STATUSES: readonly TurnStatus[] = ['running', 'waiting', 'completed', 'interrupted', 'failed', 'lost']
const SEED = 20260417

type AgentAction =
  | { kind: 'create'; role: AgentRole; parentSlot: number; name: string }
  | { kind: 'createRaw'; sessionKind: 'thread' | 'quick'; name: string }
  | { kind: 'updateRole'; targetSlot: number; role: AgentRole }
  | { kind: 'togglePause'; targetSlot: number }
  | { kind: 'turn'; targetSlot: number; status: TurnStatus; waitKind: 'permission' | 'question' }
  | { kind: 'remove'; targetSlot: number }

interface FakeSessionRecord {
  session: Session
}

function createHarness() {
  const app = createApp()
  const db = new Database(':memory:', { strict: true })
  for (const statement of schema[0]!) db.run(statement)

  const ledger: Ledger = {
    db,
    migrate: () => {},
    tx: <T>(fn: () => T) => fn(),
    compact: () => {},
  }

  const storedSessions = new Map<string, FakeSessionRecord>()
  const activeTurns = new Map<string, TurnInfo>()
  let seq = 0

  const makeSession = (id: string, kind: ChatKind, cwd: string, parent: string | null, title: string): Session => {
    const now = ++seq
    const session = {
      id,
      owner: 'thread' as const,
      kind,
      cwd,
      parent,
      title,
      created: now,
      talked: now,
      append: () => ({ id: `e-${++seq}`, parent: null, at: seq, type: 'message', data: {} }),
      path: () => [],
      entries: () => [],
      page: () => ({ entries: [], hasMore: false }),
    } as unknown as Session
    storedSessions.set(id, { session })
    return session
  }

  const sessions = {
    open: (id: string) => storedSessions.get(id)?.session,
    thread: (cwd: string, options?: { id?: string }) => makeSession(options?.id ?? `raw-t-${++seq}`, 'thread', cwd, null, ''),
    quick: () => makeSession(`raw-q-${++seq}`, 'quick', join(tmpdir(), 'sand-prop-quick'), null, ''),
    agent: (options: { id?: string; parent?: string; cwd: string; title?: string }) =>
      makeSession(options.id ?? `ag-${++seq}`, 'agent', options.cwd, options.parent ?? null, options.title ?? ''),
    update: (id: string, patch: { kind?: ChatKind; parent?: string | null; title?: string }) => {
      const record = storedSessions.get(id)
      if (!record) return undefined
      Object.assign(record.session, patch)
      return record.session
    },
    remove: async (id: string) => {
      storedSessions.delete(id)
    },
    list: () => [],
    entriesOfType: () => [],
  } as unknown as Sessions

  const turns = {
    current: (chat: Session) => {
      const found = activeTurns.get(chat.id)
      return found && (found.status === 'running' || found.status === 'waiting') ? found : undefined
    },
    list: (chat: Session) => {
      const found = activeTurns.get(chat.id)
      return found ? [found] : []
    },
    interrupt: () => false,
    wait: async () => undefined,
  } as unknown as Turns

  const models = {
    state: () => ({ current: { chosen: {} }, next: undefined }),
    select: () => undefined,
    match: () => ({}),
    change: () => {},
  } as unknown as ModelSettings

  const llm = {
    price: () => undefined,
  } as unknown as LLM

  const service = createAgents(app, {
    ledger,
    root: join(tmpdir(), 'sand-prop-agents'),
    llm,
    sessions,
    turns,
    models,
    caps: DEFAULT_CAPS,
  })

  return { app, db, service, sessions, activeTurns, storedSessions, nextSeq: () => ++seq }
}

function isActive(status: AgentSummary['status']): boolean {
  return status === 'working' || status === 'waiting'
}

function assertHierarchyInvariants(
  all: AgentSummary[],
  startedTimes: Map<string, number>,
  service: ReturnType<typeof createAgents>,
) {
  const byId = new Map(all.map(agent => [agent.id, agent]))

  for (const agent of all) {
    if (isTopLevel(agent.role)) {
      expect(agent.parent).toBeUndefined()
    } else {
      expect(agent.parent).toBeDefined()
      const parent = byId.get(agent.parent!)
      expect(parent).toBeDefined()
      expect(parent!.role).not.toBe('sub')
      if (agent.role === 'internal') expect(parent!.role).not.toBe('thread')
    }

    const seen = new Set<string>([agent.id])
    let cursor = agent.parent
    while (cursor) {
      expect(seen.has(cursor)).toBe(false)
      seen.add(cursor)
      cursor = byId.get(cursor)?.parent
    }

    const directChildren = all.filter(other => other.parent === agent.id && isChildRole(other.role))
    expect(agent.childCount).toBe(directChildren.length)

    const descendants: AgentSummary[] = []
    const visit = (parentId: string) => {
      for (const child of all) {
        if (child.parent !== parentId || !isChildRole(child.role)) continue
        descendants.push(child)
        visit(child.id)
      }
    }
    visit(agent.id)

    const activeDesc = descendants.filter(item => isActive(item.status))
    const waitingDesc = activeDesc.filter(item => item.status === 'waiting')

    expect(agent.activeDescendants ?? 0).toBe(activeDesc.length)
    expect(agent.waitingDescendants ?? 0).toBe(waitingDesc.length)
    expect(agent.recentChildren.length).toBeLessThanOrEqual(RECENT_CHILDREN_LIMIT)

    const expectedActiveDirect = directChildren.filter(child => isActive(child.status) || (child.activeDescendants ?? 0) > 0)
    expect(agent.activeChildren.map(child => child.id).sort()).toEqual(expectedActiveDirect.map(child => child.id).sort())

    const busyStarts: number[] = []
    if (isActive(agent.status)) busyStarts.push(startedTimes.get(agent.id) ?? (agent.updated || agent.created))
    for (const item of activeDesc) busyStarts.push(startedTimes.get(item.id) ?? (item.updated || item.created))
    const expectedBusySince = busyStarts.length ? Math.min(...busyStarts) : undefined
    expect(agent.busySince).toBe(expectedBusySince)

    const discovered = service.discover(agent.id)
    expect(discovered.some(target => target.id === agent.id)).toBe(false)
    expect(new Set(discovered.map(target => target.id)).size).toBe(discovered.length)
    for (const target of discovered) expect(byId.has(target.id)).toBe(true)
  }
}

function agentActionArb(): fc.Arbitrary<AgentAction> {
  return fc.oneof(
    fc.record({
      kind: fc.constant('create' as const),
      role: fc.constantFrom(...ROLES),
      parentSlot: fc.integer({ min: 0, max: 10 }),
      name: fc.constantFrom('Alpha', 'Beta', 'Gamma', 'Delta'),
    }),
    fc.record({
      kind: fc.constant('createRaw' as const),
      sessionKind: fc.constantFrom('thread' as const, 'quick' as const),
      name: fc.constantFrom('Quick', 'Draft'),
    }),
    fc.record({
      kind: fc.constant('updateRole' as const),
      targetSlot: fc.integer({ min: 0, max: 12 }),
      role: fc.constantFrom(...ROLES),
    }),
    fc.record({ kind: fc.constant('togglePause' as const), targetSlot: fc.integer({ min: 0, max: 12 }) }),
    fc.record({
      kind: fc.constant('turn' as const),
      targetSlot: fc.integer({ min: 0, max: 12 }),
      status: fc.constantFrom(...TURN_STATUSES),
      waitKind: fc.constantFrom('permission' as const, 'question' as const),
    }),
    fc.record({ kind: fc.constant('remove' as const), targetSlot: fc.integer({ min: 0, max: 12 }) }),
  )
}

test('agent hierarchy, role transitions, and descendant activity invariants hold across random sequences', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(agentActionArb(), { minLength: 10, maxLength: 45 }), async actions => {
      const { app, db, service, sessions, activeTurns, nextSeq } = createHarness()
      const rawSessionIds: string[] = []
      const startedTimes = new Map<string, number>()

      try {
        for (const action of actions) {
          const all = service.list()
          const candidates = [...all.map(agent => agent.id), ...rawSessionIds]

          if (action.kind === 'create') {
            const parent = isChildRole(action.role) && candidates.length > 0 ? candidates[action.parentSlot % candidates.length] : undefined
            try {
              service.create({
                role: action.role,
                ...(parent !== undefined && { parent }),
                name: action.name,
                cwd: join(tmpdir(), 'sand-prop-cwd'),
              })
            } catch {
            }
          } else if (action.kind === 'createRaw') {
            const session = action.sessionKind === 'quick' ? sessions.quick() : sessions.thread(join(tmpdir(), 'sand-prop-cwd'))
            sessions.update(session.id, { title: action.name })
            rawSessionIds.push(session.id)
          } else if (action.kind === 'updateRole') {
            if (candidates.length === 0) continue
            const targetId = candidates[action.targetSlot % candidates.length]!
            try {
              service.update(targetId, { role: action.role })
            } catch {
            }
          } else if (action.kind === 'togglePause') {
            if (all.length === 0) continue
            const target = all[action.targetSlot % all.length]!
            service.update(target.id, { paused: !target.paused })
          } else if (action.kind === 'turn') {
            if (all.length === 0) continue
            const target = all[action.targetSlot % all.length]!
            const now = 10_000 + nextSeq() * 10
            const waiting: WaitReason | undefined = action.status === 'waiting' ? { kind: action.waitKind, call: 'c1', title: 'Wait' } : undefined
            const info: TurnInfo = {
              id: `turn-${nextSeq()}`,
              session: target.id,
              ordinal: 1,
              status: action.status,
              origin: 'user',
              selection: { source: 'fake', model: 'fake/m', speed: 'normal' },
              prompt: 'go',
              step: 1,
              usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              started: now,
              ...(waiting && { waiting }),
              ...(action.status !== 'running' && action.status !== 'waiting' && { ended: now + 5 }),
            }
            activeTurns.set(target.id, info)
            if (action.status === 'running' || action.status === 'waiting') startedTimes.set(target.id, now)
            else startedTimes.delete(target.id)
            app.emit(turnChange, info)
          } else if (action.kind === 'remove') {
            if (all.length === 0) continue
            const target = all[action.targetSlot % all.length]!
            await service.remove(target.id)
            startedTimes.delete(target.id)
          }

          assertHierarchyInvariants(service.list(), startedTimes, service)
        }
      } finally {
        db.close()
      }
    }),
    { numRuns: 60, seed: SEED },
  )
})
