import { sessions, type SessionSummary } from '@sand/chats/contract'
import { helloTurns } from '@sand/engine/contract'
import { helloField } from '@sand/host-hub/contract'
import { expect, test } from 'bun:test'
import type { ServerContext } from '../src/context'
import { helloDelta, helloRemoved, helloSessions, helloSync } from '../src/contract/hello'
import { createHello } from '../src/requests/hello'

const fakeContext = (synced?: (since: string | null) => { sessions: SessionSummary[]; removed: string[]; sync: string; delta: boolean }) =>
  ({
    on: () => () => {},
    get: (service: unknown) => (service === sessions && synced ? { synced } : undefined),
    report: () => {},
  }) as unknown as ServerContext

test('per-field hello tags only resend fields whose hash changed', () => {
  const hellos = createHello(fakeContext())
  const modelsField = helloField<string[]>('models')
  const agentsField = helloField<string[]>('agents')
  const clockField = helloField<number>('clock')

  let models = ['m1', 'm2']
  let agents = ['a1']
  let tick = 1

  hellos.register(modelsField, () => models)
  hellos.register(agentsField, () => agents)
  hellos.register(clockField, () => tick++, { fresh: true })

  const first = hellos.answer({ since: null })
  expect(first.shared).toEqual({ models: ['m1', 'm2'], agents: ['a1'] })
  expect(first.fresh.clock).toBe(1)
  expect(first.tags).toBeDefined()
  expect(Object.keys(first.tags!).sort()).toEqual(['agents', 'models'])

  const unchanged = hellos.answer({ since: null, known: first.tag, tags: first.tags })
  expect(unchanged.shared).toBeUndefined()
  expect(unchanged.tag).toBe(first.tag)
  expect(unchanged.fresh.clock).toBe(2)

  agents = ['a1', 'a2']
  const partial = hellos.answer({ since: null, known: first.tag, tags: first.tags })
  expect(partial.shared).toEqual({ agents: ['a1', 'a2'] })
  expect(partial.tag).not.toBe(first.tag)
  expect(partial.tags?.models).toBe(first.tags?.models)
  expect(partial.tags?.agents).not.toBe(first.tags?.agents)

  const tagOnlyMatch = hellos.answer({ since: null, known: partial.tag })
  expect(tagOnlyMatch.shared).toBeUndefined()
})

test('cold hello skips finished agent sessions but keeps roots, live children and changed sessions on resume', () => {
  const sessions = [
    { id: 'bot', kind: 'agent', parent: null },
    { id: 'chat', kind: 'thread', parent: null },
    { id: 'live', kind: 'agent', parent: 'bot' },
    { id: 'past', kind: 'agent', parent: 'bot' },
  ] as SessionSummary[]
  const hellos = createHello(fakeContext(since => ({ sessions, removed: [], sync: 'e1.2', delta: !!since })))
  hellos.register(helloField(helloTurns.id), () => ({ live: { status: 'waiting' } }), { fresh: true })
  expect(hellos.answer({ since: null }).fresh[helloSessions.id]).toEqual(sessions.slice(0, 3))
  expect(hellos.answer({ since: 'e1.1' }).fresh[helloSessions.id]).toEqual(sessions)
})

test('deleting a chat and reconnecting with since delivers removed tombstones in hello with delta true', () => {
  const removedIds: string[] = []
  let version = 1
  const hellos = createHello(
    fakeContext(since => {
      if (!since) {
        return {
          sessions: [{ id: 'kept' } as SessionSummary, { id: 'victim' } as SessionSummary],
          removed: [],
          sync: `e1.${version}`,
          delta: false,
        }
      }
      if (since === 'e1.1' && removedIds.length > 0) {
        return { sessions: [], removed: [...removedIds], sync: `e1.${version}`, delta: true }
      }
      return { sessions: [], removed: [], sync: `e1.${version}`, delta: true }
    }),
  )

  const initial = hellos.answer({ since: null })
  expect(initial.fresh[helloDelta.id]).toBe(false)
  expect(initial.fresh[helloRemoved.id]).toBeUndefined()
  expect(initial.fresh[helloSync.id]).toBe('e1.1')

  removedIds.push('victim')
  version = 2
  const afterDelete = hellos.answer({ since: 'e1.1' })
  expect(afterDelete.fresh[helloDelta.id]).toBe(true)
  expect(afterDelete.fresh[helloSessions.id]).toEqual([])
  expect(afterDelete.fresh[helloRemoved.id]).toEqual(['victim'])
  expect(afterDelete.fresh[helloSync.id]).toBe('e1.2')

  const steady = hellos.answer({ since: 'e1.2' })
  expect(steady.fresh[helloDelta.id]).toBe(true)
  expect(steady.fresh[helloSessions.id]).toEqual([])
  expect(steady.fresh[helloRemoved.id]).toBeUndefined()
})
