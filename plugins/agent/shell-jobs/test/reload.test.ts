import { type Session, textOf } from '@sand/chats/contract'
import { devServerList } from '@sand/dev-servers/contract'
import { type Sand, startHost, startSand, type TestHost, watchFileCommand } from '@sand/harness'
import { runtimeDrain } from '@sand/host-runtimes/contract'
import { backgroundJobs, jobEnd } from '@sand/jobs/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PLUGINS = ['core/watch', 'agent/jobs', 'agent/shell', 'agent/shell-jobs', 'agent/processes', 'agent/dev-servers']
const WAIT_MS = 20_000

const server = `
Bun.serve({ port: Number(process.argv[2]), fetch: () => new Response('<!doctype html><title>Tide tables</title>', { headers: { 'content-type': 'text/html' } }) })
`

const launcher = `
const child = Bun.spawn([process.execPath, ...process.argv.slice(2)], { stdio: ['ignore', 'inherit', 'inherit'] })
process.exit(await child.exited)
`

let home: string
let host: TestHost
let running: Sand[]

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'sand-reload-'))
  host = await startHost(home, ['agent/command-keeper'])
  running = []
})

afterEach(async () => {
  for (const sand of running) await sand.stop()
  await host.stop()
  rmSync(home, { recursive: true, force: true })
})

const start = async (heavy = 1) => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { home, host, plugins: PLUGINS, options: { shell: { max_heavy_concurrent: heavy }, 'dev-servers': { every_ms: 100 } } })
  running.push(sand)
  return sand
}

const stopRuntime = async (sand: Sand) => {
  sand.app.emit(runtimeDrain)
  running = running.filter(other => other !== sand)
  await sand.stop()
}

const use = async (sand: Sand, session: Session, name: string, input: Record<string, unknown>, progress = (_text: string) => {}, signal = new AbortController().signal) => {
  const call = { type: 'tool_call', id: `${name}-${Bun.randomUUIDv7()}`, name, input } as const
  const result = await sand.app.get(tools)!.run(call, { cwd: session.cwd, signal, conversation: session, turn: 'test', progress, wait: () => () => {}, messaged: new AbortController().signal })
  return textOf(result.content)
}

const background = async (sand: Sand, session: Session, command: string, resource?: string) => /^Started (\S+)\./.exec(await use(sand, session, 'run_background', { command, resource }))?.[1] ?? ''

const until = async (met: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + WAIT_MS
  while (!(await met()) && Date.now() < deadline) await Bun.sleep(100)
  return met()
}

const answers = (port: number) =>
  fetch(`http://localhost:${port}/`).then(
    () => true,
    () => false,
  )

const freePort = () => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

const unixPath = (path: string) => path.replaceAll('\\', '/')

const notified = (sand: Sand, session: Session, job: string) => JSON.stringify(sand.sessions.require(session.id).messages()).includes(job)

test('background commands outlive a plugin reload: the fresh runtime lists, reads and stops them, and their exits still reach the thread', async () => {
  const old = await start()
  const thread = old.chat('fake/m')
  const [serverScript, launcherScript, built] = ['server.ts', 'launcher.ts', 'built'].map(name => unixPath(join(home, name)))
  await Promise.all([Bun.write(serverScript!, server), Bun.write(launcherScript!, launcher)])
  const port = freePort()
  const site = await background(old, thread, `"${unixPath(process.execPath)}" "${launcherScript}" "${serverScript}" ${port}`)
  const build = await background(old, thread, `echo compiling; ${watchFileCommand(built!)}; echo linked`)
  await use(old, thread, 'job_wait', { ids: [build], until: 'compiling' })
  expect(await until(() => answers(port))).toBe(true)

  const fresh = await start()
  await stopRuntime(old)
  const carried = fresh.sessions.require(thread.id)

  const listed = () => fresh.app.get(backgroundJobs)!.list(thread.id).map(job => [job.id, job.status])
  expect(await answers(port)).toBe(true)
  expect(await until(() => listed().length === 2)).toBe(true)
  expect(listed()).toEqual([
    [site, 'running'],
    [build, 'running'],
  ])
  expect(await use(fresh, carried, 'job_read', { id: build })).toContain('compiling')
  expect(await until(async () => (await fresh.ask(devServerList, { session: thread.id })).some(listed => listed.port === port))).toBe(true)

  const ended = new Promise<string>(resolve =>
    fresh.app.on(jobEnd, (job, output) => {
      if (job.id === build) resolve(`${job.status}: ${output}`)
    }),
  )
  await Bun.write(built!, '')
  expect(await ended).toStartWith('done: compiling\nlinked\n')
  expect(await until(() => notified(fresh, carried, build))).toBe(true)

  await use(fresh, carried, 'job_stop', { id: site })
  expect(await until(async () => !(await answers(port)))).toBe(true)
})

test('an adopted heavy job still holds capacity until it exits', async () => {
  const old = await start()
  const thread = old.chat('fake/m')
  const finish = join(home, 'finish')
  const build = await background(old, thread, `echo 'cargo build'; ${watchFileCommand(finish)}`)
  await use(old, thread, 'job_wait', { ids: [build], until: 'cargo build' })
  const fresh = await start()
  await stopRuntime(old)
  const carried = fresh.sessions.require(thread.id)
  expect(await until(() => fresh.app.get(backgroundJobs)!.list(thread.id).some(job => job.id === build))).toBe(true)

  const waiting = Promise.withResolvers<string>()
  const next = use(fresh, carried, 'shell', { command: 'echo "cargo test"' }, waiting.resolve)
  expect(await Promise.race([waiting.promise, next])).toContain('Waiting for a heavy command slot')
  expect(await use(fresh, carried, 'shell', { command: 'echo light' })).toContain('light')
  await Bun.write(finish, '')
  expect(await next).toContain('cargo test')
}, WAIT_MS)

test('a foreground lease survives a swap; queued jobs can be adopted, cancelled and restarted', async () => {
  const old = await start()
  const thread = old.chat('fake/m')
  const finish = join(home, 'release')
  const started = Promise.withResolvers<string>()
  const controller = new AbortController()
  const resource = 'test-board'
  const first = use(old, thread, 'shell', { command: `echo mounted; ${watchFileCommand(finish)}`, resource }, started.resolve, controller.signal)
  expect(await Promise.race([started.promise, first])).toBe('mounted')
  const queued = await background(old, thread, 'echo should-not-run', resource)
  const waiting = (sand: Sand, id: string) => sand.app.get(backgroundJobs)!.list(thread.id).some(job => job.id === id && job.note?.includes(resource))
  expect(await until(() => waiting(old, queued))).toBe(true)
  const fresh = await start()
  const carried = fresh.sessions.require(thread.id)
  expect(await until(() => waiting(fresh, queued))).toBe(true)
  await use(fresh, carried, 'job_stop', { id: queued })
  const restarted = await background(fresh, carried, 'echo remounted', resource)
  expect(await until(() => waiting(fresh, restarted))).toBe(true)
  expect(await use(fresh, carried, 'shell', { command: 'echo unrelated', resource: 'other-board' })).toContain('unrelated')
  controller.abort()
  await first
  expect(await use(fresh, carried, 'job_wait', { id: restarted })).toContain('remounted')
  expect(await use(fresh, carried, 'job_read', { id: queued })).not.toContain('should-not-run')
  await stopRuntime(old)
}, WAIT_MS)

test('lowering and raising capacity on reload re-evaluates existing waiters without stopping running jobs', async () => {
  const old = await start(2)
  const thread = old.chat('fake/m')
  const build = (name: string, resource?: string) => background(old, thread, `echo 'cargo build ${name}'; ${watchFileCommand(join(home, name))}`, resource)
  const first = await build('first')
  const second = await build('second')
  await use(old, thread, 'job_wait', { id: first, until: 'cargo build first' })
  await use(old, thread, 'job_wait', { id: second, until: 'cargo build second' })
  const third = await build('third', 'board')
  const waiting = (sand: Sand) => sand.app.get(backgroundJobs)!.list(thread.id).some(job => job.id === third && job.note?.includes('heavy command slot'))
  expect(await until(() => waiting(old))).toBe(true)

  const lower = await start(1)
  await stopRuntime(old)
  expect(await until(() => waiting(lower))).toBe(true)
  const carried = lower.sessions.require(thread.id)
  await Bun.write(join(home, 'first'), '')
  await use(lower, carried, 'job_wait', { id: first })
  const blocked = Promise.withResolvers<string>()
  const probe = use(lower, carried, 'shell', { command: 'echo available', resource: 'board' }, blocked.resolve)
  expect(await Promise.race([blocked.promise, probe])).toContain('available')

  const higher = await start(2)
  await stopRuntime(lower)
  const jobs = () => higher.app.get(backgroundJobs)!.list(thread.id)
  expect(await until(() => jobs().some(job => job.id === third))).toBe(true)
  expect(await use(higher, higher.sessions.require(thread.id), 'job_wait', { id: third, until: 'cargo build third' })).toContain('cargo build third')
  expect(jobs().find(job => job.id === second)?.status).toBe('running')
}, WAIT_MS)
