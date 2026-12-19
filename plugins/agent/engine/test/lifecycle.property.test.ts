import { type Entry, type Message, sessions, type ToolCallBlock } from '@sand/chats/contract'
import { createLedger } from '@sand/ledger/contract'
import type { Selection } from '@sand/model/contract'
import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import fc from 'fast-check'
import { type Conversation, type TurnInfo, turnLost, type TurnStatus } from '../src/contract'
import type { EngineContext } from '../src/context'
import { createRecovery } from '../src/lifecycle/recover'
import type { Owned } from '../src/owned'
import { createPendingStore } from '../src/store/pending'
import { schema } from '../src/store/schema'
import { createTurnStore } from '../src/store/turns'

const CONVERSATIONS = ['c1', 'c2', 'c3'] as const
const HOLDERS = ['holder-a', 'holder-b'] as const
const SELECTION: Selection = { source: 'fake', model: 'fake/m', speed: 'normal' }
const TERMINAL_STATUSES = new Set<TurnStatus>(['completed', 'interrupted', 'failed', 'lost'])
const ACTIVE_STATUSES = new Set<TurnStatus>(['running', 'waiting'])
const LEASE_MS = 60_000
const SEED = 20260417

type Action =
  | { kind: 'open'; conversation: string; holder: string }
  | { kind: 'step'; conversation: string }
  | { kind: 'wait'; conversation: string; waiting: boolean }
  | { kind: 'partial'; conversation: string; text: string }
  | { kind: 'outputs'; conversation: string; output: string }
  | { kind: 'renew'; holder: string }
  | { kind: 'expire'; conversation: string }
  | { kind: 'handOver'; conversation: string; holder: string }
  | { kind: 'cancel'; conversation: string }
  | { kind: 'adopt'; conversation: string; holder: string }
  | { kind: 'finish'; conversation: string; holder: string; status: 'completed' | 'interrupted' | 'failed' }
  | { kind: 'lose'; conversation: string }
  | { kind: 'enqueue'; conversation: string; pendingKind: 'steer' | 'queue'; priority: 'user' | 'watch' }
  | { kind: 'settle'; conversation: string }

interface TurnModel {
  id: string
  conversation: string
  ordinal: number
  holder: string
  status: TurnStatus
  ended: boolean
  cancelled: boolean
  handed: boolean
  expired: boolean
  recoveries: number
}

function createMemoryDb() {
  const db = new Database(':memory:', { strict: true })
  createLedger(db).migrate('turns', schema)
  return db
}

function actionArb(): fc.Arbitrary<Action> {
  const conversation = fc.constantFrom(...CONVERSATIONS)
  const holder = fc.constantFrom(...HOLDERS)
  return fc.oneof(
    fc.record({ kind: fc.constant('open' as const), conversation, holder }),
    fc.record({ kind: fc.constant('step' as const), conversation }),
    fc.record({ kind: fc.constant('wait' as const), conversation, waiting: fc.boolean() }),
    fc.record({ kind: fc.constant('partial' as const), conversation, text: fc.constantFrom('hello', 'working', '') }),
    fc.record({ kind: fc.constant('outputs' as const), conversation, output: fc.constantFrom('ok', 'err') }),
    fc.record({ kind: fc.constant('renew' as const), holder }),
    fc.record({ kind: fc.constant('expire' as const), conversation }),
    fc.record({ kind: fc.constant('handOver' as const), conversation, holder }),
    fc.record({ kind: fc.constant('cancel' as const), conversation }),
    fc.record({ kind: fc.constant('adopt' as const), conversation, holder }),
    fc.record({
      kind: fc.constant('finish' as const),
      conversation,
      holder,
      status: fc.constantFrom('completed' as const, 'interrupted' as const, 'failed' as const),
    }),
    fc.record({ kind: fc.constant('lose' as const), conversation }),
    fc.record({
      kind: fc.constant('enqueue' as const),
      conversation,
      pendingKind: fc.constantFrom('steer' as const, 'queue' as const),
      priority: fc.constantFrom('user' as const, 'watch' as const),
    }),
    fc.record({ kind: fc.constant('settle' as const), conversation }),
  )
}

function latestOf(turns: TurnModel[], conversation: string): TurnModel | undefined {
  return turns.filter(turn => turn.conversation === conversation).at(-1)
}

function assertInvariants(db: Database, store: ReturnType<typeof createTurnStore>, model: TurnModel[]) {
  const liveRows = store.live()
  const liveByConversation = new Map<string, TurnInfo[]>()
  for (const turn of liveRows) {
    const bucket = liveByConversation.get(turn.session) ?? []
    bucket.push(turn)
    liveByConversation.set(turn.session, bucket)
  }

  for (const conversation of CONVERSATIONS) {
    const live = liveByConversation.get(conversation) ?? []
    expect(live.length).toBeLessThanOrEqual(1)

    const current = store.current(conversation)
    expect(current?.id).toBe(live[0]?.id)

    const listed = store.list(conversation, Number.MAX_SAFE_INTEGER, 200)
    const expected = model.filter(turn => turn.conversation === conversation)
    expect(listed.length).toBe(expected.length)
    for (let index = 0; index < listed.length; index++) {
      expect(listed[index]!.ordinal).toBe(expected.length - index)
    }
  }

  for (const turn of model) {
    const stored = store.get(turn.id)!
    expect(stored).toBeDefined()
    expect(stored.status).toBe(turn.status)
    if (turn.ended) {
      expect(TERMINAL_STATUSES.has(stored.status)).toBe(true)
      expect(stored.ended).toBeDefined()
      expect(stored.waiting).toBeUndefined()
      const raw = db.query<{ partial: string | null; outputs: string | null }, { id: string }>('select partial, outputs from turns where id = $id').get({ id: turn.id })
      expect(raw?.partial).toBeNull()
      expect(raw?.outputs).toBeNull()
    } else {
      expect(ACTIVE_STATUSES.has(stored.status)).toBe(true)
      expect(stored.ended).toBeUndefined()
    }
  }
}

test('turn store and lease transitions never create duplicate active turns or corrupt terminal states', () => {
  fc.assert(
    fc.property(fc.array(actionArb(), { minLength: 10, maxLength: 60 }), actions => {
      const db = createMemoryDb()
      const turns = createTurnStore(db)
      const pending = createPendingStore(db)
      const expireSql = db.query('update turns set lease = $lease where id = $id and ended is null')
      const model: TurnModel[] = []
      let nextId = 0

      try {
        for (const action of actions) {
          const now = Date.now()
          if (action.kind === 'open') {
            const existing = turns.current(action.conversation)
            if (existing) continue
            const id = `t-${++nextId}`
            const opened = turns.open({
              id,
              session: action.conversation,
              origin: 'user',
              selection: SELECTION,
              prompt: 'run',
              holder: action.holder,
              lease: now + LEASE_MS,
              started: now,
            })
            model.push({
              id,
              conversation: action.conversation,
              ordinal: opened.ordinal,
              holder: action.holder,
              status: 'running',
              ended: false,
              cancelled: false,
              handed: false,
              expired: false,
              recoveries: 0,
            })
          } else if (action.kind === 'step') {
            const latest = latestOf(model, action.conversation)
            if (latest && !latest.ended) turns.step(latest.id, latest.holder)
            if (latest?.ended) expect(() => turns.step(latest.id, latest.holder)).toThrow('Turn ownership changed')
          } else if (action.kind === 'wait') {
            const latest = latestOf(model, action.conversation)
            if (!latest) continue
            const reasons = action.waiting ? [{ kind: 'permission' as const, call: 'c1', title: 'Allow' }] : []
            turns.wait(latest.id, latest.holder, reasons)
            if (!latest.ended) latest.status = action.waiting ? 'waiting' : 'running'
          } else if (action.kind === 'partial') {
            const latest = latestOf(model, action.conversation)
            if (!latest || latest.ended) continue
            const message: Message | undefined = action.text ? { role: 'assistant', content: [{ type: 'text', text: action.text }] } : undefined
            turns.partial(latest.id, latest.holder, message)
          } else if (action.kind === 'outputs') {
            const latest = latestOf(model, action.conversation)
            if (!latest || latest.ended) continue
            turns.outputs(latest.id, latest.holder, new Map([['tool-1', action.output]]))
          } else if (action.kind === 'renew') {
            const renewed = turns.renew(action.holder, now + LEASE_MS)
            const renewedIds = new Set((renewed ?? []).map(item => item.id))
            for (const turn of model) {
              if (!turn.ended && turn.holder === action.holder && !turn.handed) {
                expect(renewedIds.has(turn.id)).toBe(true)
                turn.expired = false
              }
            }
          } else if (action.kind === 'expire') {
            const latest = latestOf(model, action.conversation)
            if (!latest || latest.ended) continue
            expireSql.run({ id: latest.id, lease: now - 10_000 })
            latest.expired = true
          } else if (action.kind === 'handOver') {
            const latest = latestOf(model, action.conversation)
            if (!latest) continue
            const ok = turns.handOver(latest.id, action.holder)
            const expected = !latest.ended && latest.holder === action.holder && !latest.cancelled
            expect(ok).toBe(expected)
            if (ok) {
              latest.handed = true
              latest.expired = true
            }
          } else if (action.kind === 'cancel') {
            const latest = latestOf(model, action.conversation)
            if (!latest) continue
            turns.cancel(latest.id)
            if (!latest.ended) latest.cancelled = true
          } else if (action.kind === 'adopt') {
            const latest = latestOf(model, action.conversation)
            if (!latest) continue
            const adopted = turns.adopt(latest.id, action.holder, now + LEASE_MS)
            const canAdopt = !latest.ended && latest.expired && !latest.cancelled
            expect(Boolean(adopted)).toBe(canAdopt)
            if (canAdopt) {
              latest.holder = action.holder
              latest.status = 'running'
              latest.recoveries += latest.handed ? 0 : 1
              latest.handed = false
              latest.expired = false
            }
          } else if (action.kind === 'finish') {
            const latest = latestOf(model, action.conversation)
            if (!latest) continue
            const stopReason = action.status === 'completed' ? 'end_turn' : action.status === 'interrupted' ? 'interrupted' : 'error'
            const ok = turns.finish(latest.id, action.holder, { status: action.status, stopReason })
            const canFinish = !latest.ended && latest.holder === action.holder
            expect(ok).toBe(canFinish)
            if (canFinish) {
              latest.ended = true
              latest.status = action.status
            }
          } else if (action.kind === 'lose') {
            const latest = latestOf(model, action.conversation)
            if (!latest) continue
            const ok = turns.lose(latest.id)
            const canLose = !latest.ended && latest.expired
            expect(ok).toBe(canLose)
            if (canLose) {
              latest.ended = true
              latest.status = 'lost'
            }
          } else if (action.kind === 'enqueue') {
            pending.add(action.conversation, {
              kind: action.pendingKind,
              prompt: 'next',
              label: 'next',
              origin: 'user',
              priority: action.priority,
              fresh: false,
            })
          } else if (action.kind === 'settle') {
            pending.settle(action.conversation, 'user')
            expect(pending.steers(action.conversation)).toEqual([])
          }

          assertInvariants(db, turns, model)
        }
      } finally {
        db.close()
      }
    }),
    { numRuns: 80, seed: SEED },
  )
})

function fakeConversation(id: string, initialEntries: Entry[]): Conversation {
  const list = [...initialEntries]
  return {
    id,
    cwd: '/tmp',
    append(type, data, meta) {
      const entry: Entry = {
        id: `e-${list.length + 1}`,
        session: id,
        seq: list.length + 1,
        parent: list.at(-1)?.id ?? null,
        at: Date.now(),
        type,
        data,
        ...(meta?.turn && { turn: meta.turn }),
      }
      list.push(entry)
      return entry
    },
    path: () => list,
    entries: () => list,
  }
}

test('recovery converges every expired turn to either resumed or terminal lost without orphaned tool calls or steers', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          openTool: fc.constantFrom('none' as const, 'read' as const, 'write' as const),
          recoveries: fc.integer({ min: 0, max: 4 }),
          handed: fc.boolean(),
          cancelled: fc.boolean(),
          hasSteer: fc.boolean(),
          hasPartial: fc.boolean(),
        }),
        { minLength: 1, maxLength: 8 },
      ),
      async cases => {
        const db = createMemoryDb()
        const turns = createTurnStore(db)
        const pending = createPendingStore(db)
        const conversations = new Map<string, Conversation>()
        const started: Array<{ id: string; calls: ToolCallBlock[]; replied: boolean }> = []
        const lostTurns: string[] = []
        const now = Date.now()

        try {
          for (let index = 0; index < cases.length; index++) {
            const spec = cases[index]!
            const cid = `conv-${index}`
            const tid = `turn-${index}`
            const initial: Entry[] = []
            if (spec.openTool !== 'none') {
              const call: ToolCallBlock = { type: 'tool_call', id: `call-${index}`, name: spec.openTool === 'read' ? 'read_tool' : 'write_tool', input: {} }
              initial.push({
                id: `e-call-${index}`,
                session: cid,
                seq: 1,
                parent: null,
                at: now - 20_000,
                type: 'message',
                data: { role: 'assistant', content: [call] },
                turn: tid,
              })
            }
            const conv = fakeConversation(cid, initial)
            conversations.set(cid, conv)
            turns.open({
              id: tid,
              session: cid,
              origin: 'user',
              selection: SELECTION,
              prompt: 'go',
              holder: 'old-holder',
              lease: now - 10_000,
              started: now - 20_000,
            })
            if (spec.hasPartial) turns.partial(tid, 'old-holder', { role: 'assistant', content: [{ type: 'text', text: 'partial' }] })
            if (spec.handed) db.query('update turns set handed = 1, lease = $lease where id = $id').run({ id: tid, lease: now - 10_000 })
            if (spec.recoveries > 0) db.query('update turns set recoveries = $recoveries where id = $id').run({ id: tid, recoveries: spec.recoveries })
            if (spec.cancelled) turns.cancel(tid)
            if (spec.hasSteer) {
              pending.add(cid, { kind: 'steer', prompt: 'wait', label: 'wait', origin: 'user', priority: 'user', fresh: false })
            }
          }

          const ctx = {
            ledger: { tx: <T>(fn: () => T) => fn() },
            tools: {
              secrets: () => new Set<string>(),
              effect: (call: ToolCallBlock) => (call.name === 'read_tool' ? 'read' : 'write'),
            },
            get: (token: unknown) => (token === sessions ? { open: (id: string) => conversations.get(id), update: () => {} } : undefined),
            emit: (event: unknown, _session: unknown, info: TurnInfo) => {
              if (event === turnLost) lostTurns.push(info.id)
            },
          } as unknown as EngineContext

          const owned = {
            stores: { turns, pending },
            leases: { holder: 'new-holder', until: () => now + LEASE_MS },
            announce: { turn: () => {}, pending: () => {} },
            agentOf: () => ({ role: 'thread' }),
          } as unknown as Owned

          const recover = createRecovery(ctx, owned, {
            drive: {
              run: () => Promise.reject(new Error('unused')),
              async start(resumed) {
                started.push({
                  id: resumed.info.id,
                  calls: 'calls' in resumed ? resumed.calls : [],
                  replied: 'replied' in resumed ? resumed.replied : false,
                })
              },
            },
            running: () => true,
          })

          await recover()

          expect(turns.expired('new-holder')).toEqual([])

          for (let index = 0; index < cases.length; index++) {
            const spec = cases[index]!
            const cid = `conv-${index}`
            const tid = `turn-${index}`
            const info = turns.get(tid)!
            const shouldLose = spec.cancelled || (!spec.handed && spec.recoveries >= 3)
            if (shouldLose) {
              expect(info.status).toBe('lost')
              expect(info.ended).toBeDefined()
              expect(lostTurns).toContain(tid)
              expect(pending.steers(cid)).toEqual([])
            } else {
              expect(info.status).toBe('running')
              expect(info.ended).toBeUndefined()
              const resumed = started.find(item => item.id === tid)
              expect(resumed).toBeDefined()
              expect(resumed!.calls.length).toBe(spec.openTool === 'read' ? 1 : 0)
            }
          }
        } finally {
          db.close()
        }
      },
    ),
    { numRuns: 50, seed: SEED },
  )
})
