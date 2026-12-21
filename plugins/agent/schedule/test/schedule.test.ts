import type { AgentSummary } from '@sand/agents/contract'
import type { Session } from '@sand/chats/contract'
import type { Moment } from '@sand/devices-notify/contract'
import type { Schedule, Schedules } from '@sand/schedules/contract'
import type { SendInput, TurnInfo, Turns } from '@sand/engine/contract'
import type { Kind, Watch, Watches } from '@sand/watches/contract'
import { expect, test } from 'bun:test'
import { z } from 'zod'
import { fireRoutine } from '../src/routine'
import { scheduleAdd, scheduleList, schedulePause, scheduleRemove, scheduleRetry, scheduleWatchKinds } from '../src/contract'
import { createScheduleService } from '../src/service'
import { scheduleAddRoutineTool, scheduleAddWatchTool, scheduleListTool, scheduleManageTool, scheduleWatchKindsTool } from '../src/tools'
import { wakeAgent } from '../src/watch'

test('routine and watch names report how much to trim', () => {
  const name = 'a'.repeat(61)
  for (const tool of [scheduleAddRoutineTool, scheduleAddWatchTool]) {
    expect(() => tool.input.parse({ name, instructions: 'Check', kind: 'files', in_minutes: 5 })).toThrow(/61 characters.*60.*trim 1 character/)
  }
})

function createFakeStores() {
  const scheduleMap = new Map<string, Schedule>()
  const watchMap = new Map<string, Watch>()
  let seq = 0

  const kinds: Kind[] = [
    {
      name: 'files',
      label: 'Files',
      description: 'Watch files for changes',
      input: z.object({ path: z.string() }),
      describe: () => 'files',
      start: () => {},
    },
    {
      name: 'bot-state',
      label: 'Agent state',
      description: 'Watch another agent',
      input: z.object({ bot: z.string() }),
      describe: () => 'bot-state',
      start: () => {},
    },
  ]

  const schedules: Schedules = {
    create(input: Parameters<Schedules['create']>[0]) {
      seq += 1
      const item: Schedule = {
        id: `sched-${seq}`,
        owner: input.owner,
        subject: input.subject,
        when: input.when,
        missed: input.missed ?? 'run',
        data: input.data,
        paused: false,
        created: 1000 + seq,
        next: Date.now() + 60_000,
      }
      scheduleMap.set(item.id, item)
      return item
    },
    update(id, data, when) {
      const item = scheduleMap.get(id)!
      const updated = { ...item, data, when: when ?? item.when }
      scheduleMap.set(id, updated)
      return updated
    },
    run: () => {},
    get: id => scheduleMap.get(id),
    list: (owner, subject) =>
      [...scheduleMap.values()].filter(item => item.owner === owner && (subject === undefined || item.subject === subject)),
    pause(id, paused) {
      const found = scheduleMap.get(id)
      if (!found) throw new Error(`No schedule ${id}`)
      const updated = { ...found, paused }
      scheduleMap.set(id, updated)
      return updated
    },
    remove: id => scheduleMap.delete(id),
    retry(id) {
      const found = scheduleMap.get(id)
      if (!found) throw new Error(`No schedule ${id}`)
      const updated = { ...found, next: Date.now() + 1000 }
      scheduleMap.set(id, updated)
      return updated
    },
    handle: () => () => {},
  }

  const watches: Watches = {
    async create(input: Parameters<Watches['create']>[0]) {
      seq += 1
      const item: Watch = {
        id: `watch-${seq}`,
        owner: input.owner,
        subject: input.subject,
        kind: input.kind,
        input: input.input,
        label: input.label,
        target: String(input.input.path ?? input.input.bot ?? 'target'),
        data: input.data,
        ...(input.filter && { filter: input.filter }),
        ...(input.pace && { pace: input.pace }),
        created: 1000 + seq,
      }
      watchMap.set(item.id, item)
      return item
    },
    update(id, label, data) {
      const updated = { ...watchMap.get(id)!, label, data }
      watchMap.set(id, updated)
      return updated
    },
    get: id => watchMap.get(id),
    list: (owner, subject) =>
      [...watchMap.values()].filter(item => item.owner === owner && (subject === undefined || item.subject === subject)),
    remove: id => watchMap.delete(id),
    kinds: () => kinds,
    kind: () => () => {},
    handle: () => () => {},
  }

  return { schedules, watches }
}

function stubAgent(id: string, overrides: Partial<AgentSummary> = {}): AgentSummary {
  const now = Date.now()
  return {
    id,
    role: 'bot',
    name: id,
    initial: id[0]?.toUpperCase() ?? 'A',
    color: 'sky',
    computer: 'none',
    model: null,
    effort: null,
    speed: null,
    turnsPerHour: null,
    turnsPerDay: null,
    tokensPerHour: null,
    tokensPerDay: null,
    folders: [],
    paused: false,
    budget: null,
    spent: 0,
    spentOwn: 0,
    status: 'idle',
    created: now,
    updated: now,
    talked: now,
    activeChildren: [],
    recentChildren: [],
    childCount: 0,
    ...overrides,
  }
}

test('createScheduleService unifies routine and watch add, list, pause, retry, remove, and forgetAgent', async () => {
  const { schedules, watches } = createFakeStores()
  const changed: string[] = []
  const service = createScheduleService({
    runWatch: async () => {},
    schedules: () => schedules,
    watches: () => watches,
    onWatchChange: agentId => changed.push(agentId),
  })

  const routine = await service.add({
    kind: 'routine',
    agentId: 'bot-1',
    name: 'Morning check',
    instructions: 'Check build status',
    in_minutes: 15,
  })
  const watch = await service.add({
    kind: 'watch',
    agentId: 'bot-1',
    name: 'Logs watch',
    instructions: 'Inspect new errors',
    watchKind: 'files',
    input: { path: '/var/log/app.log' },
    include: 'ERROR',
    cooldown_minutes: 5,
  })
  await service.add({
    kind: 'routine',
    agentId: 'bot-2',
    name: 'Weekly report',
    instructions: 'Summarize week',
    repeat: '0 9 * * 1',
  })

  expect(routine.kind).toBe('routine')
  expect(watch.kind).toBe('watch')
  expect(service.list('bot-1').map(item => item.id)).toEqual([routine.id, watch.id])
  expect(service.list()).toHaveLength(3)

  const pausedRoutine = await service.pause(routine.id, true)
  expect(pausedRoutine.paused).toBe(true)

  const pausedWatch = await service.pause(watch.id, true)
  expect(pausedWatch.paused).toBe(true)
  expect(service.isWatchPaused(watch.id)).toBe(true)
  expect(changed).toEqual(['bot-1'])

  const retried = await service.retry(routine.id)
  expect(retried.id).toBe(routine.id)
  await expect(service.retry(watch.id)).rejects.toThrow(/Only routines can be retried/)

  expect(service.watchKinds().map(kind => kind.kind)).toEqual(['files', 'bot-state'])

  expect(await service.remove(routine.id)).toBe(true)
  expect(service.list('bot-1').map(item => item.id)).toEqual([watch.id])

  service.forgetAgent('bot-1')
  expect(service.list('bot-1')).toEqual([])
  expect(service.isWatchPaused(watch.id)).toBe(false)
})

test('createScheduleService rejects self-watch and mutual bot-state watch loops', async () => {
  const { schedules, watches } = createFakeStores()
  const service = createScheduleService({
    runWatch: async () => {},
    schedules: () => schedules,
    watches: () => watches,
    onWatchChange: () => {},
  })

  await expect(
    service.add({
      kind: 'watch',
      agentId: 'bot-a',
      name: 'Self watch',
      instructions: 'Loop',
      watchKind: 'bot-state',
      input: { bot: 'bot-a' },
    }),
  ).rejects.toThrow(/own state/)

  await service.add({
    kind: 'watch',
    agentId: 'bot-a',
    name: 'Watch B',
    instructions: 'Track B',
    watchKind: 'bot-state',
    input: { bot: 'bot-b' },
  })

  await expect(
    service.add({
      kind: 'watch',
      agentId: 'bot-b',
      name: 'Watch A',
      instructions: 'Track A',
      watchKind: 'bot-state',
      input: { bot: 'bot-a' },
    }),
  ).rejects.toThrow(/already watches/)
})

test('fireRoutine skips paused agents, runs due routines, and notifies on completion', async () => {
  const sent: SendInput[] = []
  const told: Array<{ agent: AgentSummary; moment: Moment }> = []
  const active = stubAgent('bot-1', { name: 'Ops', last: { entry: 'e-1', role: 'assistant', text: 'All green', at: Date.now() } })
  const paused = stubAgent('bot-2', { name: 'Sleepy', paused: true })
  const byId = new Map([active, paused].map(item => [item.id, item]))

  const turns = {
    send: async (_session: Session, input: SendInput) => {
      sent.push(input)
      return { disposition: 'started' as const, turn: 'turn-1' }
    },
    follow: async () => ({ id: 'turn-1', status: 'completed' }) as unknown as TurnInfo,
  } as unknown as Turns

  const handler = fireRoutine({
    turns,
    chat: id => ({ id } as unknown as Session),
    agent: id => byId.get(id),
    check: async () => ({ kind: 'found', output: 'ok' }),
    tell: (agent, moment) => told.push({ agent, moment }),
  })

  const pausedSchedule: Schedule = {
    id: 's-paused',
    owner: 'agent-routines',
    subject: 'bot-2',
    when: { kind: 'once', at: Date.now() },
    missed: 'run',
    paused: false,
    created: Date.now(),
    data: { name: 'Check', instructions: 'Run check' },
  }
  const skipped = await handler(pausedSchedule, { due: Date.now(), late: false, final: false, key: 'k-1' }, new AbortController().signal)
  expect(skipped).toEqual({ skipped: 'Sleepy is paused' })

  const activeSchedule: Schedule = {
    id: 's-active',
    owner: 'agent-routines',
    subject: 'bot-1',
    when: { kind: 'once', at: Date.now() },
    missed: 'run',
    paused: false,
    created: Date.now(),
    data: { name: 'Health', instructions: 'Check health' },
  }
  await handler(activeSchedule, { due: Date.now(), late: false, final: false, key: 'k-2' }, new AbortController().signal)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.origin).toBe('routine')
  expect(told).toEqual([{ agent: active, moment: { kind: 'routine', title: 'Health', text: 'All green' } }])
})

test('wakeAgent skips paused watches, rejects paused agents, and completes active wakeups', async () => {
  const sent: SendInput[] = []
  const active = stubAgent('bot-1', { name: 'Ops' })
  const paused = stubAgent('bot-2', { name: 'Sleepy', paused: true })
  const byId = new Map([active, paused].map(item => [item.id, item]))

  const turns = {
    send: async (_session: Session, input: SendInput) => {
      sent.push(input)
      return { disposition: 'started' as const, turn: 'turn-2' }
    },
    follow: async () => ({ id: 'turn-2', status: 'completed' }) as unknown as TurnInfo,
  } as unknown as Turns

  const pausedIds = new Set<string>(['w-paused'])
  const handler = wakeAgent({
    turns,
    agent: id => byId.get(id),
    chat: id => ({ id } as unknown as Session),
    isPaused: id => pausedIds.has(id),
  })

  const makeWatch = (id: string, subject: string): Watch => ({
    id,
    owner: 'agent-watches',
    subject,
    kind: 'files',
    input: { path: '/tmp/a' },
    label: 'Watch A',
    target: '/tmp/a',
    data: { instructions: 'Handle change' },
    created: Date.now(),
  })

  const changes = [{ at: Date.now(), from: 'files', summary: 'modified' }]
  const signal = new AbortController().signal

  expect(await handler(makeWatch('w-paused', 'bot-1'), changes, signal)).toBe('done')
  expect(sent).toHaveLength(0)

  await expect(handler(makeWatch('w-2', 'bot-2'), changes, signal)).rejects.toThrow(/Sleepy is paused/)

  expect(await handler(makeWatch('w-1', 'bot-1'), changes, signal)).toBe('done')
  expect(sent).toHaveLength(1)
  expect(sent[0]!.origin).toBe('wake')
  expect(sent[0]!.priority).toBe('watch')
})

test('split schedule tools support compact/verbose list filtering, on-demand watch kinds, add, and manage', async () => {
  const { schedules, watches } = createFakeStores()
  const service = createScheduleService({ runWatch: async () => {}, schedules: () => schedules, watches: () => watches, onWatchChange: () => {} })
  const call = (async (method: unknown, input: Record<string, unknown>) => {
    if (method === scheduleList) return service.list(input.agentId as string | undefined)
    if (method === scheduleWatchKinds) return service.watchKinds()
    if (method === scheduleAdd) return service.add({ ...input, agentId: (input.agentId as string | undefined) ?? 'bot-1' } as Parameters<typeof service.add>[0])
    if (method === schedulePause) return service.pause(input.id as string, input.paused as boolean)
    if (method === scheduleRemove) return service.remove(input.id as string)
    if (method === scheduleRetry) return service.retry(input.id as string)
    throw new Error(`Unexpected method ${String(method)}`)
  }) as unknown as Parameters<typeof scheduleListTool.run>[1]['call']
  const ctx = { call } as Parameters<typeof scheduleListTool.run>[1]

  const longInstructions = `${'Check deploy logs carefully. '.repeat(5)}END_MARKER`
  const addedRoutine = await scheduleAddRoutineTool.run(
    { name: 'Morning', instructions: longInstructions, in_minutes: 10 },
    ctx,
  )
  expect(addedRoutine).toContain('Added schedule sched-1 [routine] "Morning"')

  const addedWatch = await scheduleAddWatchTool.run(
    { name: 'Logs', instructions: 'Inspect errors', watchKind: 'files', input: { path: '/tmp/app.log' }, include: 'ERR' },
    ctx,
  )
  expect(addedWatch).toContain('Added schedule watch-2 [watch] "Logs"')

  const compact = String(await scheduleListTool.run({}, ctx))
  expect(compact).toContain('sched-1 [routine] "Morning"')
  expect(compact).not.toContain('END_MARKER')
  expect(compact).not.toContain('Watch kinds:')

  const verbose = String(await scheduleListTool.run({ verbose: true }, ctx))
  expect(verbose).toContain('END_MARKER')
  expect(verbose).toContain('include /ERR/')

  const limited = String(await scheduleListTool.run({ limit: 1 }, ctx))
  expect(limited).toContain('Showing 1 of 2 schedules.')

  await scheduleManageTool.run({ action: 'pause', id: 'sched-1' }, ctx)
  const onlyPaused = String(await scheduleListTool.run({ paused: true }, ctx))
  expect(onlyPaused).toContain('sched-1')
  expect(onlyPaused).not.toContain('watch-2')

  const onlyActive = String(await scheduleListTool.run({ paused: false }, ctx))
  expect(onlyActive).toContain('watch-2')
  expect(onlyActive).not.toContain('sched-1')

  expect(await scheduleManageTool.run({ action: 'resume', id: 'sched-1' }, ctx)).toContain('Resumed schedule sched-1')
  expect(await scheduleManageTool.run({ action: 'retry', id: 'sched-1' }, ctx)).toContain('Retrying schedule sched-1')
  expect(await scheduleManageTool.run({ action: 'remove', id: 'watch-2' }, ctx)).toBe('Removed schedule watch-2.')

  const allKinds = String(await scheduleWatchKindsTool.run({}, ctx))
  expect(allKinds).toContain('- files (Files):')
  expect(allKinds).toContain('- bot-state (Agent state):')

  const oneKind = String(await scheduleWatchKindsTool.run({ kind: 'files' }, ctx))
  expect(oneKind).toContain('- files (Files):')
  expect(oneKind).not.toContain('bot-state')
})

test('manual runs use the revised instructions without losing checks, filters, zones or pauses', async () => {
  const { schedules, watches } = createFakeStores()
  const runs: string[] = []
  const service = createScheduleService({
    schedules: () => schedules,
    watches: () => watches,
    onWatchChange: () => {},
    runWatch: async item => { runs.push(item.instructions) },
  })
  schedules.run = id => { runs.push(id) }
  const fields = { agentId: 'bot-1', name: 'Daily', instructions: 'Check', fresh: true }
  const routine = await service.add({ ...fields, kind: 'routine', repeat: '0 9 * * *', zone: 'UTC', check: 'echo ready' })
  const watch = await service.add({ ...fields, kind: 'watch', watchKind: 'files', input: { path: 'report.txt' }, include: 'ready' })
  const patch = { name: 'Morning', instructions: 'Report results' }
  await service.pause(watch.id, true)
  expect(await service.update({ ...patch, id: routine.id, repeat: '0 4 * * *' })).toMatchObject({ ...patch, check: 'echo ready', fresh: true, when: { cron: '0 4 * * *', zone: 'UTC' } })
  expect(await service.update({ ...patch, id: watch.id })).toMatchObject({ ...patch, paused: true, fresh: true, filter: { include: 'ready' } })
  await service.run(routine.id)
  await service.run(watch.id)
  expect(runs).toEqual([routine.id, patch.instructions])
  await expect(service.run('missing')).rejects.toThrow('No schedule')
  await expect(service.update({ ...patch, id: watch.id, repeat: '0 4 * * *' })).rejects.toThrow('no timed schedule')
})
