import type { SessionInfo } from '@sand/chats/contract'
import type { Wire, WireListener } from '@sand/devices-contract'
import type { Request, WireEvent } from '@sand/host-hub/contract'
import { type LiveSnapshot, liveSnapshot, llmEventWire, type Mark } from '@sand/server/contract'
import { type TurnInfo, toolProgressWire, turnChangeWire } from '@sand/engine/contract'
import { jobEndWire, jobStartWire, type WireJob } from '@sand/jobs/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { listenThreads } from '../src/threads/events'
import { threadChange, threadsChange } from '../src/contract'
import { Store } from '../src/threads/store'

beforeAll(() => Object.assign(globalThis, { window: { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} } }))
afterAll(() => Reflect.deleteProperty(globalThis, 'window'))

const pc = 'pc-b'

const fakeWire = () => {
  const listeners = new Map<string, WireListener<unknown>[]>()
  const calls: { type: string; input: unknown; pc?: string }[] = []
  const wire: Wire = {
    ready: () => true,
    call: <I, O>(request: Request<I, O>, input: I, to?: string) => {
      calls.push({ type: request.id, input, pc: to })
      return new Promise<O>(() => {})
    },
    on: <P>(event: WireEvent<P>, listener: WireListener<P>) => {
      listeners.set(event.id, [...(listeners.get(event.id) ?? []), listener as WireListener<unknown>])
      return () => {}
    },
    hello: () => undefined,
    fetch: () => Promise.reject(new Error('no fetch')),
    url: path => path,
  }
  const emit = <P>(event: WireEvent<P>, payload: P) => {
    for (const listener of listeners.get(event.id) ?? []) listener(payload, pc)
  }
  return { wire, calls, emit }
}

const info = (id: string): SessionInfo => ({
  id,
  created: 0,
  cwd: '/',
  project: null,
  head: null,
  kind: 'thread',
  parent: null,
  origin: null,
  title: '',
  talked: 0,
  seen: true,
  pinned: false,
  archived: null,
  snoozed: null,
  position: null,
})

const shown = (store: Store) => store.threads.get('chat')?.live.map(block => (block.type === 'tool' ? '' : block.text)).join('')

test('a gap in the live stream is not applied; the page asks for a fresh snapshot once and follows on from it', () => {
  const { wire, calls, emit } = fakeWire()
  const store = new Store(createApp(), 'home')
  store.upsert(info('chat'), pc)
  store.current = 'chat'
  listenThreads(wire, store, () => {})
  const text = (text: string, mark: Mark) => emit(llmEventWire, [{ type: 'text', index: 0, text }, { $session: { id: 'chat' } }, mark])
  const snapshot = (live: string, mark: Mark): LiveSnapshot => ({ live: [{ type: 'text', index: 0, text: live }], tools: {}, mark })

  text('a', { turn: 't1', n: 1 })
  text('b', { turn: 't1', n: 2 })
  text('d', { turn: 't1', n: 4 })
  text('e', { turn: 't1', n: 5 })

  expect(shown(store)).toBe('ab')
  expect(calls).toEqual([{ type: 'ui.focus', input: { session: 'chat' }, pc }])

  emit(liveSnapshot, ['chat', snapshot('abcde', { turn: 't1', n: 5 })])
  text('f', { turn: 't1', n: 6 })
  expect(shown(store)).toBe('abcdef')

  text('x', { turn: 't2', n: 3 })
  expect(shown(store)).toBe('abcdef')
})

test('a thread knows what its turn waits on until the turn moves on or ends', () => {
  const { wire, emit } = fakeWire()
  const store = new Store(createApp(), 'home')
  store.upsert(info('chat'), pc)
  listenThreads(wire, store, () => {})
  const turn: TurnInfo = {
    id: 't1',
    session: 'chat',
    ordinal: 1,
    status: 'running',
    origin: 'user',
    selection: { source: 'a', model: 'a/m', speed: 'normal' },
    prompt: 'go',
    step: 1,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    started: 1,
  }
  const change = (info: TurnInfo) => emit(turnChangeWire, [{ $session: { id: 'chat' } }, info])
  const waiting = { kind: 'question', call: 'c1', title: 'Which day?' } as const

  change({ ...turn, status: 'waiting', waiting })
  expect(store.threads.get('chat')).toMatchObject({ running: true, waiting })
  change(turn)
  expect(store.threads.get('chat')?.waiting).toBeUndefined()
  change({ ...turn, status: 'waiting', waiting })
  change({ ...turn, status: 'completed', ended: 2 })
  expect(store.threads.get('chat')).toMatchObject({ running: false, waiting: undefined })
})

test('a thread between turns counts as running while a background job it launched is still going', () => {
  const { wire, emit } = fakeWire()
  const store = new Store(createApp(), 'home')
  store.upsert(info('chat'), pc)
  listenThreads(wire, store, () => {})
  const job: WireJob = { id: 'job-1', label: 'bun test', command: 'bun test', cwd: 'home', parent: 'chat', status: 'running', started: 1 }

  emit(jobStartWire, job)
  expect(store.threads.get('chat')?.running).toBe(true)

  emit(jobEndWire, [{ ...job, status: 'done', ended: 2 }, 'ok'])
  expect(store.threads.get('chat')?.running).toBe(false)
})

test('a thread counts as running while a subagent it started is in a turn', () => {
  const { wire, emit } = fakeWire()
  const store = new Store(createApp(), 'home')
  store.upsert(info('chat'), pc)
  store.upsert({ ...info('helper'), kind: 'agent', parent: 'chat' }, pc)
  listenThreads(wire, store, () => {})
  const turn: TurnInfo = {
    id: 't1',
    session: 'helper',
    ordinal: 1,
    status: 'running',
    origin: 'agent',
    selection: { source: 'a', model: 'a/m', speed: 'normal' },
    prompt: 'dig',
    step: 1,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    started: 1,
  }
  const change = (info: TurnInfo) => emit(turnChangeWire, [{ $session: { id: 'helper' } }, info])

  change(turn)
  expect(store.threads.get('chat')?.running).toBe(true)

  change({ ...turn, status: 'completed', ended: 2 })
  expect(store.threads.get('chat')?.running).toBe(false)
})

test('a waiting descendant subagent rolls childWaiting up through parent subagents to the root thread until it resumes or ends', () => {
  const { wire, emit } = fakeWire()
  const store = new Store(createApp(), 'home')
  store.upsert(info('chat'), pc)
  store.upsert({ ...info('lead'), kind: 'agent', parent: 'chat' }, pc)
  store.upsert({ ...info('worker'), kind: 'agent', parent: 'lead' }, pc)
  listenThreads(wire, store, () => {})
  const turn: TurnInfo = {
    id: 't1',
    session: 'worker',
    ordinal: 1,
    status: 'running',
    origin: 'agent',
    selection: { source: 'a', model: 'a/m', speed: 'normal' },
    prompt: 'dig',
    step: 1,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    started: 1,
  }
  const change = (next: TurnInfo) => emit(turnChangeWire, [{ $session: { id: 'worker' } }, next])
  const waiting = { kind: 'permission', call: 'c1', title: 'Run shell command?' } as const

  change({ ...turn, status: 'waiting', waiting })
  expect(store.threads.get('worker')).toMatchObject({ waiting, childWaiting: false })
  expect(store.threads.get('lead')?.waiting).toBeUndefined()
  expect(store.threads.get('lead')?.childWaiting).toBe(true)
  expect(store.threads.get('chat')?.waiting).toBeUndefined()
  expect(store.threads.get('chat')?.childWaiting).toBe(true)

  change(turn)
  expect(store.threads.get('lead')?.childWaiting).toBe(false)
  expect(store.threads.get('chat')?.childWaiting).toBe(false)

  change({ ...turn, status: 'waiting', waiting })
  expect(store.threads.get('chat')?.childWaiting).toBe(true)
  store.remove('worker')
  expect(store.threads.get('lead')?.childWaiting).toBe(false)
  expect(store.threads.get('chat')?.childWaiting).toBe(false)
})


test('live frames reach readers without invalidating metadata, the list or persistent storage', async () => {
  const ctx = createApp()
  const { wire, emit } = fakeWire()
  const store = new Store(ctx, 'home')
  const frames: FrameRequestCallback[] = []
  const previous = window.requestAnimationFrame
  window.requestAnimationFrame = callback => frames.push(callback)
  try {
    const thread = store.upsert(info('chat'), pc)
    listenThreads(wire, store, () => {})
    frames.shift()!(0)
    const version = thread.version
    const dirty: string[] = []
    store.watch({ changed: id => dirty.push(id), removed() {} })
    const changes: string[] = []
    ctx.on(threadChange, id => void changes.push(id))
    ctx.on(threadsChange, () => void changes.push('list'))
    const session = { $session: { id: thread.id } }
    let reads = 0
    Object.defineProperty(thread.info, 'title', { enumerable: true, get: () => { reads++; return '' } })
    for (let i = 1; i <= 10; i++) {
      emit(llmEventWire, [{ type: 'text', index: 0, text: 'a' }, session, { turn: 't', n: i }])
      emit(toolProgressWire, [{ type: 'tool_call', id: 'cmd', name: 'read', input: {} }, String(i), session])
      frames.shift()!(i)
    }
    expect(changes).toEqual(Array(10).fill('chat'))
    expect(thread.tools.logs.get('cmd')).toEqual(['7', '8', '9', '10'])
    expect(reads).toBe(0)
    expect(thread.version).toBe(version)
    expect(dirty).toEqual([])
    store.live(thread.id)
    store.upsert({ ...info('chat'), title: 'Library' }, pc)
    store.live(thread.id)
    frames.shift()!(11)
    expect(changes.slice(10)).toEqual(['chat', 'list'])
    expect(thread.version).toBeGreaterThan(version)
    expect(dirty).toEqual(['chat'])
  } finally {
    window.requestAnimationFrame = previous
    store.dispose()
    await ctx.dispose()
  }
})
