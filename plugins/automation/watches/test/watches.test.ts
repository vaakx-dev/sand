import { type Agents, agents, type AgentSummary } from '@sand/agents/contract'
import { type Permissions, permissions, type Vetted } from '@sand/permissions/contract'
import { until } from '@sand/harness/until'
import { createLedger, ledger } from '@sand/ledger/contract'
import { type ShellRunner, shellRunner } from '@sand/shell/contract'
import { type Change, type Handled, type Kind, type KindContext, type NewWatch, type Watches, watches } from '@sand/watches/contract'
import { Database } from 'bun:sqlite'
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { createApp, type Context } from 'drydock'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import plugin from '../src/index'

const timings = { debounce_ms: 30, retry_ms: 150 }

let db = new Database(':memory:', { strict: true })
let app: Context | undefined
let dir: string | undefined

afterEach(async () => {
  setSystemTime()
  await app?.dispose()
  app = undefined
  db.close()
  db = new Database(':memory:', { strict: true })
  if (dir) rmSync(dir, { recursive: true, force: true })
  dir = undefined
})

const start = async (runner?: ShellRunner) => {
  await app?.dispose()
  app = createApp()
  app.provide(ledger, createLedger(db))
  if (runner) app.provide(shellRunner, runner)
  app.plugin(plugin, timings)
  await app.settled()
  return app.get(watches)!
}

const pastDebounce = () => Bun.sleep(timings.debounce_ms * 2)

const input = z.object({ name: z.string() })

const fakeKind = (service: Watches) => {
  const live = new Map<string, KindContext>()
  const kind: Kind<typeof input> = {
    name: 'fake',
    label: 'Fake',
    description: 'Emits when the test says so',
    input,
    describe: ({ name }) => `fake ${name}`,
    start: (_, context) => {
      live.set(context.id, context)
      return { info: { url: `fake://${context.id}` }, stop: () => void live.delete(context.id) }
    },
  }
  const unregister = service.kind(kind)
  const emit = (id: string, ...summaries: string[]) => {
    for (const summary of summaries) live.get(id)!.emit({ at: Date.now(), from: 'fake', summary })
  }
  return { live, emit, unregister }
}

const handled = (service: Watches, run: (changes: Change[]) => Promise<Handled | void> | Handled | void = () => {}) => {
  const batches: string[][] = []
  service.handle('test', async (_, changes) => {
    batches.push(changes.map(change => change.summary))
    return (await run(changes)) ?? 'done'
  })
  return batches
}

const create = (service: Watches, options: Pick<NewWatch, 'filter' | 'pace'> = {}) =>
  service.create({ owner: 'test', subject: 'a', kind: 'fake', input: { name: 'x' }, label: 'Fake x', ...options })

test('a burst of changes reaches the owner as one batch, and later ones as the next', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const batches = handled(service)
  const watch = await create(service)
  expect(watch).toMatchObject({ target: 'fake x', info: { url: `fake://${watch.id}` } })

  emit(watch.id, 'a', 'b', 'c')
  await until(() => batches.length === 1)
  emit(watch.id, 'd')
  await until(() => batches.length === 2)
  expect(batches).toEqual([['a', 'b', 'c'], ['d']])
  expect(service.get(watch.id)?.changed).toBeNumber()
})

test('changes that come while the owner handles a batch go out together once it is done', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const { promise: release, resolve } = Promise.withResolvers<void>()
  const batches = handled(service, () => (batches.length === 1 ? release : undefined))
  const watch = await create(service)

  emit(watch.id, 'a')
  await until(() => batches.length === 1)
  emit(watch.id, 'b')
  await pastDebounce()
  emit(watch.id, 'c')
  await pastDebounce()
  expect(batches).toEqual([['a']])

  resolve()
  await until(() => batches.length === 2)
  expect(batches).toEqual([['a'], ['b', 'c']])
})

test("a watch's state and its pending changes, even ones being handled, last across a restart, and its kind starts it again", async () => {
  const before = await start()
  const { live, emit } = fakeKind(before)
  const stuck = handled(before, () => new Promise(() => {}))
  const watch = await create(before)
  live.get(watch.id)!.save({ offset: 3 })
  emit(watch.id, 'a')
  await until(() => stuck.length === 1)
  emit(watch.id, 'b')

  const after = await start()
  const batches = handled(after)
  await until(() => batches.length === 1)
  expect(batches).toEqual([['a', 'b']])

  const kind = fakeKind(after)
  expect(kind.live.get(watch.id)?.state).toEqual({ offset: 3 })
  kind.unregister()
  await until(() => kind.live.size === 0)
  expect(after.get(watch.id)).toMatchObject({ target: 'fake x' })
})

test('a full queue keeps the newest changes and says how many it dropped', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const watch = await create(service)
  const summaries = Array.from({ length: 53 }, (_, index) => `s${index}`)
  emit(watch.id, ...summaries)

  const batches = handled(service)
  await until(() => batches.length === 1)
  expect(batches[0]).toEqual(['3 earlier changes were dropped', ...summaries.slice(3)])
})

test('pausing one watch cancels its retry and survives restart without stopping other watches', async () => {
  const before = await start()
  const { emit, live } = fakeKind(before)
  const paused = await create(before)
  const other = await create(before)
  handled(before, () => {
    throw new Error('Unavailable')
  })
  emit(paused.id, 'old')
  await until(() => before.get(paused.id)?.error)
  before.pause(paused.id, true)
  expect(live.has(paused.id)).toBe(false)
  expect(live.has(other.id)).toBe(true)

  const after = await start()
  const resumed = fakeKind(after)
  const batches = handled(after)
  expect(after.get(paused.id)?.paused).toBe(true)
  expect(resumed.live.has(paused.id)).toBe(false)
  resumed.emit(other.id, 'other')
  await until(() => batches.length > 0)
  after.pause(paused.id, false)
  resumed.emit(paused.id, 'new')
  await until(() => batches.length > 1)
  expect(batches).toEqual([['other'], ['new']])
})

test('a late failure cannot restore a batch cancelled by a pause', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const watch = await create(service)
  const first = Promise.withResolvers<void>()
  const batches = handled(service, () => (batches.length === 1 ? first.promise : undefined))
  emit(watch.id, 'old')
  await until(() => batches.length === 1)
  service.pause(watch.id, true)
  service.pause(watch.id, false)
  emit(watch.id, 'new')
  first.reject(new Error('Unavailable'))
  await until(() => batches.length === 2)
  expect(batches).toEqual([['old'], ['new']])
})

test('a batch the owner fails on is kept and tried again with what came since', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const batches = handled(service, () => {
    if (batches.length === 1) throw new Error('no model picked')
  })
  const watch = await create(service)

  emit(watch.id, 'a')
  await until(() => service.get(watch.id)?.error === 'no model picked')
  emit(watch.id, 'b')
  await until(() => batches.length === 2)
  expect(batches).toEqual([['a'], ['a', 'b']])
})

test('a batch the owner keeps goes out again with the next change, with no error', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const batches = handled(service, () => (batches.length === 1 ? 'kept' : 'done'))
  const watch = await create(service)

  emit(watch.id, 'a')
  await until(() => batches.length === 1)
  await pastDebounce()
  expect(batches).toEqual([['a']])
  expect(service.get(watch.id)?.error).toBeUndefined()

  emit(watch.id, 'b')
  await until(() => batches.length === 2)
  expect(batches).toEqual([['a'], ['a', 'b']])
})

test('a filter lets through only the changes it includes and does not exclude', async () => {
  const service = await start()
  const { emit } = fakeKind(service)
  const batches = handled(service)
  const watch = await create(service, { filter: { include: '^release', exclude: 'beta' } })

  emit(watch.id, 'Release 2.0', 'commit pushed', 'Release 2.1-BETA', 'release 2.1')
  await until(() => batches.length === 1)
  await pastDebounce()
  expect(batches).toEqual([['Release 2.0', 'release 2.1']])
  await expect(create(service, { filter: { include: '(' } })).rejects.toThrow('Not a valid regex')
  await expect(create(service, { filter: { exclude: '^(\\w+\\s?)+$' } })).rejects.toThrow('Nested repeats')
  await expect(create(service, { filter: { include: '((ab)*c)+' } })).rejects.toThrow('Nested repeats')
  await expect(create(service, { filter: { include: 'a'.repeat(201) } })).rejects.toThrow('under 200 characters')
  await expect(create(service, { filter: { include: '^(fix|feat)+: [a-z+*]+ (v\\d+)?' } })).resolves.toBeDefined()
})

test('a paced watch holds its next wake back until the cooldown and hourly cap allow it, across a restart', async () => {
  setSystemTime(Date.parse('2026-11-04T09:00:00Z'))
  const before = await start()
  const first = fakeKind(before)
  const early = handled(before)
  const watch = await create(before, { pace: { cooldownMinutes: 10, wakesPerHour: 2 } })

  first.emit(watch.id, 'a')
  await until(() => early.length === 1)
  first.emit(watch.id, 'b')
  await pastDebounce()
  await pastDebounce()
  expect(early).toEqual([['a']])

  setSystemTime(Date.parse('2026-11-04T09:10:01Z'))
  const cooled = await start()
  const second = fakeKind(cooled)
  const later = handled(cooled)
  await until(() => later.length === 1)
  second.emit(watch.id, 'c')
  await pastDebounce()
  await pastDebounce()
  expect(later).toEqual([['b']])

  setSystemTime(Date.parse('2026-11-04T10:00:01Z'))
  const capped = await start()
  fakeKind(capped)
  const last = handled(capped)
  await until(() => last.length === 1)
  expect(last).toEqual([['c']])
})

test('removing a watch stops it and forgets its pending changes, and unknown kinds are refused', async () => {
  const service = await start()
  const { live, emit } = fakeKind(service)
  const watch = await create(service)
  const context = live.get(watch.id)!
  emit(watch.id, 'a')

  expect(service.remove(watch.id)).toBe(true)
  expect(context.signal.aborted).toBe(true)
  expect(live.size).toBe(0)
  context.emit({ at: Date.now(), from: 'fake', summary: 'late' })
  const batches = handled(service)
  await pastDebounce()
  expect(batches).toEqual([])
  expect(service.list('test')).toEqual([])

  await expect(service.create({ owner: 'test', subject: 'a', kind: 'weather', input: {}, label: 'Weather' })).rejects.toThrow('No watch kind named weather')
})

test('a watch that finishes delivers its last changes, then stops and is gone', async () => {
  const service = await start()
  const { live, emit } = fakeKind(service)
  const batches = handled(service)
  const watch = await create(service)
  const context = live.get(watch.id)!

  emit(watch.id, 'merged')
  context.finish()
  expect(context.signal.aborted).toBe(true)
  expect(service.get(watch.id)).toBeDefined()
  await until(() => batches.length === 1)
  await until(() => service.get(watch.id) === undefined)
  expect(batches).toEqual([['merged']])
  expect(service.list('test')).toEqual([])
})

const bunShell = () => {
  let runs = 0
  const runner: ShellRunner = {
    name: 'bun',
    async run(command, { cwd }) {
      const child = Bun.spawn([process.execPath, '-e', command], { cwd, stdout: 'pipe', stderr: 'pipe' })
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      runs++
      return { code, timedOut: false, stdout, stderr }
    },
    start() {
      throw new Error('Not used')
    },
    attach() {
      throw new Error('Not used')
    },
    follow: () => () => {},
    outlives: () => false,
    acquireHeavy: async () => () => {},
  }
  return { runner, runs: () => runs }
}

test('a command watch stays quiet on its first run and passes the new output once it changes', async () => {
  dir = mkdtempSync(join(tmpdir(), 'sand-watches-'))
  const file = join(dir, 'status.txt')
  writeFileSync(file, 'one\nsame\n')
  const command = `process.stdout.write(require('fs').readFileSync(${JSON.stringify(file)}, 'utf8'))`

  const shell = bunShell()
  const before = await start(shell.runner)
  const quiet = handled(before)
  const watch = await before.create({ owner: 'test', subject: 'a', kind: 'command', input: { command, cwd: dir }, label: 'Status' })
  expect(watch).toMatchObject({ target: command, input: { every_minutes: 5 } })
  await until(() => shell.runs() === 1)
  await pastDebounce()
  expect(quiet).toEqual([])

  writeFileSync(file, 'two\nsame\n')
  const after = await start(shell.runner)
  const changes: Change[] = []
  handled(after, batch => void changes.push(...batch))
  await until(() => changes.length === 1)
  expect(changes[0]?.from).toBe(command)
  expect(changes[0]?.detail).toContain('- one\n+ two')
  expect(changes[0]?.detail).toContain('Output now:\ntwo\nsame')
})

test("a bot's command watch runs only while its permissions let its shell calls through unattended", async () => {
  const shell = bunShell()
  const service = await start(shell.runner)
  let verdict: Vetted = 'ask'
  app!.provide(agents, { get: id => (id === 'bot-1' ? ({ id, role: 'bot' } as AgentSummary) : undefined) } as Pick<Agents, 'get'> as Agents)
  app!.provide(permissions, { vet: () => verdict } as Pick<Permissions, 'vet'> as Permissions)
  await app!.settled()

  const asked = await service.create({ owner: 'test', subject: 'bot-1', kind: 'command', input: { command: 'process.stdout.write("up")' }, label: 'Uptime' })
  await until(() => service.get(asked.id)?.error?.includes("need an OK, so the command can't run unattended") === true)
  verdict = 'deny'
  const denied = await service.create({ owner: 'test', subject: 'bot-1', kind: 'command', input: { command: 'process.stdout.write("up")' }, label: 'Uptime' })
  await until(() => service.get(denied.id)?.error?.includes('A saved rule denies') === true)
  expect(shell.runs()).toBe(0)

  verdict = 'allow'
  await service.create({ owner: 'test', subject: 'bot-1', kind: 'command', input: { command: 'process.stdout.write("up")' }, label: 'Uptime' })
  await until(() => shell.runs() === 1)
})

test('the plugin offers the calendar, JSON API and feed kinds', async () => {
  const service = await start()
  const names = () => service.kinds().map(kind => kind.name)
  expect(names()).toEqual(expect.arrayContaining(['page', 'calendar', 'json-api', 'rss']))
})
