import type { SessionSummary } from '@sand/chats/contract'
import { helloJobs, type WireJob } from '@sand/jobs/contract'
import { helloDelta, helloRemoved, helloSessions, helloSync } from '@sand/server/contract'
import { helloTurns, type TurnInfo, type WaitReason } from '@sand/turns-contract/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import fc from 'fast-check'
import type { HelloRead } from '../src/greeted'
import { applyHello } from '../src/threads/hello'
import { Store } from '../src/threads/store'

beforeAll(() => Object.assign(globalThis, { window: { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} } }))
afterAll(() => Reflect.deleteProperty(globalThis, 'window'))

const DEVICES = ['home', 'pc-b'] as const
const THREAD_IDS = ['t1', 't2', 't3', 't4', 't5'] as const
const WAITS: Array<WaitReason | undefined> = [
  undefined,
  { kind: 'permission', call: 'c1', title: 'Allow' },
  { kind: 'question', call: 'c2', title: 'Choose' },
]
const SEED = 20260417

interface RunningTurn {
  started: number
  waiting?: WaitReason
}

interface DeviceTruth {
  sessions: Map<string, SessionSummary>
  turns: Map<string, RunningTurn>
  jobs: Map<string, WireJob>
  dirty: Set<string>
  removed: Set<string>
  sync: string | undefined
  seq: number
}

type SyncAction =
  | { kind: 'upsert'; device: string; id: string; parentSlot: number; title: string; pinned: boolean; archived: boolean }
  | { kind: 'remove'; device: string; id: string }
  | { kind: 'setTurn'; device: string; id: string; active: boolean; waitIndex: number }
  | { kind: 'setJob'; device: string; id: string; jobSlot: number; running: boolean }
  | { kind: 'deltaHello'; device: string }
  | { kind: 'fullHello'; device: string }
  | { kind: 'corruptClient'; device: string; id: string }

function makeDeviceTruth(): DeviceTruth {
  return {
    sessions: new Map(),
    turns: new Map(),
    jobs: new Map(),
    dirty: new Set(),
    removed: new Set(),
    sync: undefined,
    seq: 0,
  }
}

function makeSummary(id: string, parent: string | null, title: string, pinned: boolean, archived: boolean, updated: number): SessionSummary {
  return {
    id,
    created: 1,
    updated,
    messages: updated,
    cwd: '/work',
    project: null,
    head: `h-${updated}`,
    kind: parent ? 'agent' : 'thread',
    parent,
    origin: null,
    title,
    talked: updated,
    seen: true,
    pinned,
    archived: archived ? updated : null,
    snoozed: null,
    position: null,
  }
}

function isDescendant(sessions: Map<string, SessionSummary>, candidate: string, ancestor: string): boolean {
  let current: string | null | undefined = candidate
  const seen = new Set<string>()
  while (current && !seen.has(current)) {
    if (current === ancestor) return true
    seen.add(current)
    current = sessions.get(current)?.parent
  }
  return false
}

function helloReader(payload: Map<string, unknown>): HelloRead {
  return slot => payload.get(slot.id) as never
}

function sendHello(store: Store, truth: DeviceTruth, device: string, delta: boolean) {
  truth.seq += 1
  truth.sync = `sync-${device}-${truth.seq}`
  const payload = new Map<string, unknown>()
  const sessions = delta
    ? [...truth.dirty].flatMap(id => {
        const found = truth.sessions.get(id)
        return found ? [found] : []
      })
    : [...truth.sessions.values()]
  payload.set(helloSessions.id, sessions)
  payload.set(helloDelta.id, delta)
  if (delta) payload.set(helloRemoved.id, [...truth.removed])
  const turnsObj: Record<string, Partial<Pick<TurnInfo, 'started' | 'waiting'>>> = {}
  for (const [id, turn] of truth.turns) {
    if (truth.sessions.has(id)) turnsObj[id] = { started: turn.started, ...(turn.waiting && { waiting: turn.waiting }) }
  }
  payload.set(helloTurns.id, turnsObj)
  payload.set(
    helloJobs.id,
    [...truth.jobs.values()].filter(job => truth.sessions.has(job.parent)),
  )
  payload.set(helloSync.id, truth.sync)
  truth.dirty.clear()
  truth.removed.clear()
  applyHello(store, helloReader(payload), device)
}

function expectedTreeState(truth: DeviceTruth) {
  const children = new Map<string, string[]>()
  for (const session of truth.sessions.values()) {
    if (!session.parent || !truth.sessions.has(session.parent)) continue
    children.set(session.parent, [...(children.get(session.parent) ?? []), session.id])
  }

  const hasOwnJob = (id: string) => [...truth.jobs.values()].some(job => job.parent === id && job.status === 'running')

  const running = (id: string, seen = new Set<string>()): boolean => {
    if (seen.has(id)) return false
    seen.add(id)
    if (truth.turns.has(id) || hasOwnJob(id)) return true
    return (children.get(id) ?? []).some(child => running(child, seen))
  }

  const waiting = (id: string) => truth.turns.get(id)?.waiting

  const childWaiting = (id: string, seen = new Set<string>()): boolean => {
    if (seen.has(id)) return false
    seen.add(id)
    return (children.get(id) ?? []).some(child => waiting(child) !== undefined || childWaiting(child, seen))
  }

  return { running, waiting, childWaiting }
}

function assertDeviceConverged(store: Store, truth: DeviceTruth, device: string) {
  const clientOwned = [...store.threads.values()].filter(thread => thread.device === device)
  const expectedIds = [...truth.sessions.keys()].sort()
  const actualIds = clientOwned.map(thread => thread.id).sort()
  expect(actualIds).toEqual(expectedIds)

  const expected = expectedTreeState(truth)
  for (const [id, session] of truth.sessions) {
    const thread = store.threads.get(id)!
    expect(thread.info).toEqual(session)
    expect(thread.turn).toBe(truth.turns.has(id))
    expect(thread.waiting).toEqual(expected.waiting(id))
    expect(thread.running).toBe(expected.running(id))
    expect(thread.childWaiting).toBe(expected.childWaiting(id))

    const expectedJobs = new Map(
      [...truth.jobs.values()]
        .filter(job => job.parent === id && job.status === 'running')
        .map(job => [job.id, job.started] as const),
    )
    expect([...thread.jobs.entries()].sort()).toEqual([...expectedJobs.entries()].sort())
  }

  expect(store.synced.get(device)).toBe(truth.sync)
  if (device === 'home') expect(store.known).toBe(true)
}

function syncActionArb(): fc.Arbitrary<SyncAction> {
  const device = fc.constantFrom(...DEVICES)
  const id = fc.constantFrom(...THREAD_IDS)
  return fc.oneof(
    fc.record({
      kind: fc.constant('upsert' as const),
      device,
      id,
      parentSlot: fc.integer({ min: 0, max: 5 }),
      title: fc.constantFrom('Alpha', 'Beta', 'Gamma'),
      pinned: fc.boolean(),
      archived: fc.boolean(),
    }),
    fc.record({ kind: fc.constant('remove' as const), device, id }),
    fc.record({ kind: fc.constant('setTurn' as const), device, id, active: fc.boolean(), waitIndex: fc.integer({ min: 0, max: WAITS.length - 1 }) }),
    fc.record({ kind: fc.constant('setJob' as const), device, id, jobSlot: fc.integer({ min: 1, max: 2 }), running: fc.boolean() }),
    fc.record({ kind: fc.constant('deltaHello' as const), device }),
    fc.record({ kind: fc.constant('fullHello' as const), device }),
    fc.record({ kind: fc.constant('corruptClient' as const), device, id }),
  )
}

test('applyHello converges client store to server truth across delta patches, reparenting, reconnects, and multiple devices', () => {
  fc.assert(
    fc.property(fc.array(syncActionArb(), { minLength: 10, maxLength: 60 }), actions => {
      const store = new Store(createApp(), 'home')
      const truths = new Map<string, DeviceTruth>(DEVICES.map(device => [device, makeDeviceTruth()]))
      const syncedOnce = new Set<string>()
      let tick = 0

      const scopedId = (device: string, id: string) => `${device}:${id}`

      try {
        for (const action of actions) {
          const truth = truths.get(action.device)!

          if (action.kind === 'upsert') {
            const id = scopedId(action.device, action.id)
            const candidates = [...truth.sessions.keys()].filter(other => other !== id && !isDescendant(truth.sessions, other, id))
            const parent = action.parentSlot === 0 || candidates.length === 0 ? null : candidates[(action.parentSlot - 1) % candidates.length]!
            truth.sessions.set(id, makeSummary(id, parent, action.title, action.pinned, action.archived, ++tick))
            truth.dirty.add(id)
            truth.removed.delete(id)
          } else if (action.kind === 'remove') {
            const id = scopedId(action.device, action.id)
            if (!truth.sessions.has(id)) continue
            const toRemove = [...truth.sessions.keys()].filter(other => other === id || isDescendant(truth.sessions, other, id))
            for (const target of toRemove) {
              truth.sessions.delete(target)
              truth.turns.delete(target)
              for (const [jobId, job] of truth.jobs) if (job.parent === target) truth.jobs.delete(jobId)
              truth.dirty.delete(target)
              truth.removed.add(target)
            }
          } else if (action.kind === 'setTurn') {
            const id = scopedId(action.device, action.id)
            if (!truth.sessions.has(id)) continue
            if (action.active) {
              const prev = truth.turns.get(id)
              truth.turns.set(id, { started: prev?.started ?? ++tick, waiting: WAITS[action.waitIndex] })
            } else {
              truth.turns.delete(id)
            }
          } else if (action.kind === 'setJob') {
            const id = scopedId(action.device, action.id)
            if (!truth.sessions.has(id)) continue
            const jobId = `${id}:j${action.jobSlot}`
            if (action.running) {
              truth.jobs.set(jobId, { id: jobId, label: 'job', command: 'echo', cwd: '/work', parent: id, status: 'running', started: ++tick })
            } else {
              truth.jobs.delete(jobId)
            }
          } else if (action.kind === 'deltaHello') {
            if (!syncedOnce.has(action.device)) {
              sendHello(store, truth, action.device, false)
              syncedOnce.add(action.device)
            } else {
              sendHello(store, truth, action.device, true)
            }
            assertDeviceConverged(store, truth, action.device)
          } else if (action.kind === 'fullHello') {
            sendHello(store, truth, action.device, false)
            syncedOnce.add(action.device)
            assertDeviceConverged(store, truth, action.device)
          } else if (action.kind === 'corruptClient') {
            const id = scopedId(action.device, action.id)
            const thread = store.threads.get(id)
            if (!thread) continue
            thread.turn = !thread.turn
            thread.waiting = thread.turn ? WAITS[1] : undefined
            thread.live = thread.turn ? [{ type: 'text', index: 0, text: 'stale' }] : []
            store.changed(id)
            sendHello(store, truth, action.device, false)
            syncedOnce.add(action.device)
            assertDeviceConverged(store, truth, action.device)
          }
        }

        for (const device of DEVICES) {
          const truth = truths.get(device)!
          sendHello(store, truth, device, false)
          assertDeviceConverged(store, truth, device)
        }
      } finally {
        store.dispose()
      }
    }),
    { numRuns: 70, seed: SEED },
  )
})
