import type { AgentSummary } from '@sand/agents/contract'
import { effect } from '@sand/reactive'
import { createAgents } from '../src/data/agents'
import type { Entry, SessionSummary } from '@sand/chats/contract'
import { pcHello, type Pcs, pcsChange, type Wire, wireHello, type WireListener } from '@sand/devices-contract'
import { type HelloField, type Request, type WireEvent } from '@sand/host-hub/contract'
import {
  helloEfforts,
  helloModels,
  helloPicks,
  helloSources,
  modelsChange as modelsUpdate,
  type ModelsUpdate,
  type SettingsState,
} from '@sand/model/contract'
import { helloDelta, helloRemoved, helloSessions, helloSync } from '@sand/server/contract'
import { helloSkills, skillsChange as skillsUpdate, type SkillSummary } from '@sand/skills/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import { modelsChange, type Thread, type Threads, threadChange, threadSelect, threadsChange } from '../src/contract'
import { createProjects } from '../src/data/projects'
import { createModels } from '../src/data/models'
import { createSkillIndex } from '../src/data/skills'
import { applyHello } from '../src/threads/hello'
import { threadLoader } from '../src/threads/loading'
import { threadPages } from '../src/threads/pages'
import { Store } from '../src/threads/store'

let scheduled: (() => void)[] = []

beforeAll(() => {
  Object.assign(globalThis, {
    window: {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: (callback: () => void) => {
        scheduled.push(callback)
        return scheduled.length
      },
      cancelAnimationFrame: () => {},
    },
  })
})

afterAll(() => Reflect.deleteProperty(globalThis, 'window'))

const flushFrames = () => {
  const callbacks = scheduled
  scheduled = []
  for (const callback of callbacks) callback()
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

const settleBoot = async () => {
  await nextTask()
  await nextTask()
}

test('the bot list ignores subagent and spend updates without hiding changes to bot rows', async () => {
  const app = createApp()
  const { wire } = fakeWire()
  const { service } = createAgents(app, wire)
  const bot: AgentSummary = {
    id: 'bot', name: 'Scout', role: 'bot', initial: 'S', color: 'sky', computer: 'none', folders: [], paused: false,
    budget: null, model: null, effort: null, speed: null, turnsPerDay: null, turnsPerHour: null, tokensPerDay: null, tokensPerHour: null,
    created: 1, updated: 1, talked: 1, status: 'idle', spent: 0, spentOwn: 0, activeChildren: [], recentChildren: [], childCount: 0,
  }
  service.keep(bot)
  const snapshots: string[][] = []
  const stop = effect(() => {
    snapshots.push(service.byRole('bot').map(agent => agent.name))
  })
  try {
    service.keep({ ...bot, id: 'helper', role: 'sub', parent: bot.id })
    service.keep({ ...bot, spent: 1, updated: 2 })
    service.drop('helper')
    expect(service.get(bot.id)?.spent).toBe(1)
    expect(snapshots).toEqual([['Scout']])
    service.keep({ ...bot, name: 'Editor' })
    service.keep({ ...bot, role: 'thread' })
    expect(snapshots).toEqual([['Scout'], ['Editor'], []])
  } finally {
    stop()
    await app.dispose()
  }
})

const fakeWire = (initialHello: Record<string, unknown> = {}) => {
  const listeners = new Map<string, WireListener<unknown>[]>()
  const calls: { type: string; input: unknown; pc?: string }[] = []
  let helloData = { ...initialHello }
  const responses = new Map<string, (input: unknown) => unknown>()

  const wire: Wire = {
    ready: () => true,
    call: <I, O>(request: Request<I, O>, input: I, to?: string) => {
      calls.push({ type: request.id, input, pc: to })
      const handler = responses.get(request.id)
      return handler ? Promise.resolve(handler(input) as O) : new Promise<O>(() => {})
    },
    on: <P>(event: WireEvent<P>, listener: WireListener<P>) => {
      listeners.set(event.id, [...(listeners.get(event.id) ?? []), listener as WireListener<unknown>])
      return () => {}
    },
    hello: <T>(field: HelloField<T>) => helloData[field.id] as T | undefined,
    fetch: () => Promise.reject(new Error('no fetch')),
    url: path => path,
  }

  const emit = <P>(event: WireEvent<P>, payload: P, pc = 'home') => {
    for (const listener of listeners.get(event.id) ?? []) listener(payload, pc)
  }

  const setHello = (next: Record<string, unknown>) => {
    helloData = { ...next }
  }

  return { wire, calls, emit, setHello, responses }
}

const fakePcs = (ids: string[] = ['home']): Pcs =>
  ({
    here: () => ({ id: 'home', name: 'Home', self: true, online: true }),
    list: () => ids.map(id => ({ id, name: id, self: id === 'home', online: true })),
    get: (id: string) => (ids.includes(id) ? { id, name: id, self: id === 'home', online: true } : undefined),
    online: () => true,
    name: (id: string) => id,
    rename: async () => {},
    remove: async () => {},
  }) as unknown as Pcs

test('missing project icons retry on home hello, not PC status updates', async () => {
  const ctx = createApp()
  const { wire } = fakeWire()
  let requests = 0
  wire.fetch = async () => {
    requests++
    return new Response(null, { status: 404 })
  }
  const { projects } = createProjects(ctx, wire, fakePcs([]), new Store(ctx, 'home'))
  const iconFile = { hash: 'file', type: 'image/png', updated: 1 }
  const group = { id: 'notes', name: 'Notes', iconFile, pinned: false, archived: false, updated: 1, locations: [] }
  projects.groupIcon(group)
  await nextTask()
  for (let i = 0; i < 3; i++) {
    ctx.emit(pcsChange)
    projects.groupIcon(group)
    await nextTask()
  }
  expect(requests).toBe(1)
  ctx.emit(pcHello, 'home', false)
  projects.groupIcon(group)
  expect(requests).toBe(2)
})

const summary = (id: string, overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  created: 1,
  updated: 1,
  messages: 1,
  cwd: '',
  project: null,
  head: 'e1',
  kind: 'thread',
  parent: null,
  origin: null,
  title: id,
  talked: 1,
  seen: true,
  pinned: false,
  archived: null,
  snoozed: null,
  position: null,
  ...overrides,
})

const readFrom =
  (values: Record<string, unknown>) =>
  <T>(field: HelloField<T>) =>
    values[field.id] as T | undefined

const sampleSettings: SettingsState = {
  current: {
    model: 'a/m1',
    speed: 'normal',
    supportsEffort: false,
    supportsFast: false,
    chosen: {},
    source: { model: 'default', speed: 'default' },
  },
}

const baseCatalog: ModelsUpdate = {
  models: [{ id: 'a/m1', name: 'M1', label: 'M1', source: 'a', efforts: [], fast: false }],
  sources: [],
  efforts: [],
  picks: { shown: {}, chosen: {} },
}

test('createSkillIndex uses helloSkills without calling skills.list on hello or unchanged reconnect', async () => {
  const ctx = createApp()
  const globalSkills: SkillSummary[] = [{ name: 'commit', description: 'Make a commit' }]
  const projectSkills: SkillSummary[] = [
    ...globalSkills,
    { name: 'deploy', description: 'Deploy project' },
  ]
  const { wire, calls, emit, responses } = fakeWire({ [helloSkills.id]: globalSkills })
  responses.set('skills.list', () => projectSkills)

  let active: Thread | undefined
  const threads = {
    current: () => active,
    cwd: () => '',
  } as unknown as Threads

  const index = createSkillIndex(ctx, wire, threads)
  await settleBoot()

  expect(index.list()).toEqual(globalSkills)
  expect(calls).toEqual([])

  ctx.emit(wireHello)
  await settleBoot()
  expect(calls).toEqual([])

  const store = new Store(ctx, 'home')
  active = store.upsert(summary('t1', { cwd: '/repo', project: 'p1' }), 'home')
  ctx.emit(threadSelect, 't1')
  await settleBoot()

  expect(calls).toEqual([{ type: 'skills.list', input: { session: 't1' }, pc: undefined }])
  expect(index.list()).toEqual(projectSkills)

  ctx.emit(wireHello)
  await settleBoot()
  expect(calls).toHaveLength(1)
  expect(index.list()).toEqual(projectSkills)

  emit(skillsUpdate, undefined)
  await settleBoot()
  expect(calls).toHaveLength(2)
})

test('createSkillIndex loads cwd project skills on wireHello for a draft with cwd set', async () => {
  const ctx = createApp()
  const globalSkills: SkillSummary[] = [{ name: 'global', description: 'Global skill' }]
  const draftSkills: SkillSummary[] = [
    ...globalSkills,
    { name: 'draft-project', description: 'Draft project skill' },
  ]
  const { wire, calls, responses } = fakeWire({ [helloSkills.id]: globalSkills })
  responses.set('skills.list', () => draftSkills)

  const threads = {
    current: () => undefined,
    cwd: () => '/repo',
  } as unknown as Threads

  const index = createSkillIndex(ctx, wire, threads)
  await settleBoot()

  expect(calls).toEqual([{ type: 'skills.list', input: { cwd: '/repo' }, pc: undefined }])
  expect(index.list()).toEqual(draftSkills)

  ctx.emit(wireHello)
  await settleBoot()
  expect(calls).toHaveLength(1)
  expect(index.list()).toEqual(draftSkills)
})

test('applyHello emits zero store.changed events on an empty reconnect delta and updates only changed or removed threads', () => {
  const ctx = createApp()
  const store = new Store(ctx, 'home')
  const threadEvents: string[] = []
  let listEvents = 0
  ctx.on(threadChange, id => void threadEvents.push(id))
  ctx.on(threadsChange, () => void listEvents++)

  applyHello(
    store,
    readFrom({
      [helloSessions.id]: [summary('t1'), summary('t2')],
      [helloDelta.id]: false,
      [helloSync.id]: 's1',
    }),
    'home',
  )
  flushFrames()
  threadEvents.length = 0
  listEvents = 0

  const t1 = store.threads.get('t1')!
  const t2 = store.threads.get('t2')!
  t1.loaded = true
  t2.loaded = true
  const v1 = t1.version
  const v2 = t2.version

  applyHello(
    store,
    readFrom({
      [helloSessions.id]: [],
      [helloDelta.id]: true,
      [helloSync.id]: 's1',
    }),
    'home',
  )
  flushFrames()

  expect(threadEvents).toEqual([])
  expect(listEvents).toBe(0)
  expect(t1.loaded).toBe(true)
  expect(t2.loaded).toBe(true)
  expect(t1.version).toBe(v1)
  expect(t2.version).toBe(v2)

  applyHello(
    store,
    readFrom({
      [helloSessions.id]: [summary('t1', { head: 'e2', updated: 2 })],
      [helloRemoved.id]: ['t2'],
      [helloDelta.id]: true,
      [helloSync.id]: 's2',
    }),
    'home',
  )
  flushFrames()

  expect(threadEvents).toEqual(['t1'])
  expect(listEvents).toBe(1)
  expect(t1.loaded).toBe(false)
  expect(t1.info.head).toBe('e2')
  expect(store.threads.has('t2')).toBe(false)
})

test('createModels preserves cached thread settings on unchanged reconnect or modelsChange and clears them when the catalog changes', async () => {
  const ctx = createApp()
  const store = new Store(ctx, 'home')
  store.upsert(summary('t1'), 'home')
  store.current = 't1'
  store.settings.set('t1', sampleSettings)

  const { wire, calls, emit, setHello, responses } = fakeWire({
    [helloModels.id]: baseCatalog.models,
    [helloSources.id]: baseCatalog.sources,
    [helloEfforts.id]: baseCatalog.efforts,
    [helloPicks.id]: baseCatalog.picks,
  })
  responses.set('settings.get', () => sampleSettings)

  const threads = {
    current: () => store.currentThread(),
  } as unknown as Threads

  const models = createModels(ctx, wire, fakePcs(), threads, store)
  await settleBoot()

  expect(store.settings.get('t1')).toEqual(sampleSettings)
  expect(models.state('t1')).toEqual(sampleSettings)
  expect(calls).toEqual([])

  ctx.emit(pcHello, 'home', false)
  emit(modelsUpdate, baseCatalog, 'home')
  await settleBoot()

  expect(store.settings.get('t1')).toEqual(sampleSettings)
  expect(calls).toEqual([])

  store.current = undefined
  expect(models.state()).toBeUndefined()
  await settleBoot()
  expect(calls).toEqual([{ type: 'settings.get', input: { settings: {} }, pc: 'home' }])
  expect(models.state()).toEqual(sampleSettings)

  const updatedCatalog = {
    ...baseCatalog,
    models: [
      ...baseCatalog.models,
      { id: 'a/m2', name: 'M2', label: 'M2', source: 'a', efforts: [], fast: false },
    ],
  }
  setHello({
    [helloModels.id]: updatedCatalog.models,
    [helloSources.id]: updatedCatalog.sources,
    [helloEfforts.id]: updatedCatalog.efforts,
    [helloPicks.id]: updatedCatalog.picks,
  })
  emit(modelsUpdate, updatedCatalog, 'home')
  await settleBoot()

  expect(store.settings.has('t1')).toBe(false)
})

test('threadLoader only emits modelsChange when settings change and does not block sessionOpen on hydrate', async () => {
  const ctx = createApp()
  const store = new Store(ctx, 'home')
  store.upsert(summary('t1', { head: 'e1' }), 'home')

  let modelEvents = 0
  ctx.on(modelsChange, () => {
    modelEvents++
  })

  const { wire, calls, responses } = fakeWire({})
  const liveEntry: Entry = {
    id: 'e1',
    session: 't1',
    parent: null,
    at: 10,
    type: 'message',
    data: { role: 'user', content: [{ type: 'text', text: 'live' }] },
    seq: 1,
  }
  responses.set('session.open', () => ({
    info: summary('t1', { head: 'e1' }),
    entries: [liveEntry],
    partial: true,
    settings: sampleSettings,
  }))
  responses.set('session.since', () => ({
    info: summary('t1', { head: 'e1' }),
    entries: [],
    settings: sampleSettings,
  }))

  let finishHydrate: (() => void) | undefined
  const hydrate = () =>
    new Promise<void>(resolve => {
      finishHydrate = resolve
    })

  const loader = threadLoader(ctx, wire, store, hydrate)
  const loaded = await loader.load('t1')

  expect(loaded?.loaded).toBe(true)
  expect(calls.map(call => call.type)).toEqual(['session.open', 'context.get'])
  expect(modelEvents).toBe(1)

  finishHydrate?.()
  await settleBoot()

  await loader.load('t1')
  expect(calls.map(call => call.type)).toEqual(['session.open', 'context.get', 'session.since', 'context.get'])
  expect(modelEvents).toBe(1)
})

test('loadEntries fetches full bodies for slim entries, deduplicates concurrent calls, and resists slim downgrades', async () => {
  const ctx = createApp()
  const store = new Store(ctx, 'home')
  const thread = store.upsert(summary('t1', { head: 'e1' }), 'home')
  const slimmed: Entry = {
    id: 'e1',
    session: 't1',
    parent: null,
    at: 10,
    type: 'message',
    data: { role: 'assistant', content: [{ type: 'thinking', thinking: 'short' }] },
    seq: 1,
    slim: true,
  }
  const full: Entry = {
    id: 'e1',
    session: 't1',
    parent: null,
    at: 10,
    type: 'message',
    data: { role: 'assistant', content: [{ type: 'thinking', thinking: 'full detailed reasoning' }] },
    seq: 1,
  }
  thread.entries.set('e1', slimmed)

  const { wire, calls, responses } = fakeWire({})
  responses.set('session.entries.read', () => [full])
  responses.set('session.open', () => ({
    info: summary('t1', { head: 'e1' }),
    entries: [slimmed],
    partial: true,
  }))

  const pages = threadPages(wire, store)
  await Promise.all([pages.loadEntries('t1', ['e1']), pages.loadEntries('t1', ['e1'])])

  expect(calls).toEqual([{ type: 'session.entries.read', input: { session: 't1', entries: ['e1'] }, pc: 'home' }])
  expect(thread.entries.get('e1')).toEqual(full)

  await pages.loadEntries('t1', ['e1'])
  expect(calls).toHaveLength(1)

  const loader = threadLoader(ctx, wire, store, () => undefined)
  thread.cursor = undefined
  await loader.load('t1')
  expect(thread.entries.get('e1')).toEqual(full)
})
