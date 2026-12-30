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

const start = async () => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [] }], { home, host, plugins: PLUGINS, options: { 'dev-servers': { every_ms: 100 } } })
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
  const build = await background(old, thread, `echo compiling; ${watchFileCommand(built!)}; echo linked`, 'board')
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
  const probe = () => use(fresh, carried, 'shell', { command: 'echo usable', resource: 'board' })
  expect(await probe()).toContain(build)
  await Bun.write(built!, '')
  expect(await ended).toStartWith('done: compiling\nlinked\n')
  expect(await probe()).toContain('usable')
  expect(await until(() => notified(fresh, carried, build))).toBe(true)

  await use(fresh, carried, 'job_stop', { id: site })
  expect(await until(async () => !(await answers(port)))).toBe(true)
})

test('a foreground lock rejects another runtime immediately and is released on cancellation', async () => {
  const old = await start()
  const thread = old.chat('fake/m')
  const started = Promise.withResolvers<string>()
  const controller = new AbortController()
  const resource = 'test-board'
  const first = use(old, thread, 'shell', { command: `echo mounted; ${watchFileCommand(join(home, 'release'))}`, resource }, started.resolve, controller.signal)
  expect(await Promise.race([started.promise, first])).toBe('mounted')
  const fresh = await start()
  const carried = fresh.sessions.require(thread.id)
  const busy = await use(fresh, carried, 'run_background', { command: 'echo blocked', resource })
  expect(busy).toContain(resource)
  expect(busy).toContain(thread.id)
  expect(busy).toMatch(/busy: held by shell call .* for \d+s/)
  expect(fresh.app.get(backgroundJobs)!.list(thread.id)).toHaveLength(0)
  expect(await use(fresh, carried, 'shell', { command: 'echo unrelated', resource: 'other-board' })).toContain('unrelated')
  controller.abort()
  await first
  await stopRuntime(old)
  const next = await background(fresh, carried, 'echo remounted', resource)
  expect(await use(fresh, carried, 'job_wait', { id: next })).toContain('remounted')
}, WAIT_MS)

test('parallel background launches have one winner per resource and independent builds start before it exits', async () => {
  const sand = await start()
  const thread = sand.chat('fake/m')
  const resource = 'board'
  const run = () => use(sand, thread, 'run_background', { label: 'Flash firmware', command: watchFileCommand(join(home, 'release')), resource })
  const results = await Promise.all([run(), run()])
  const [winner] = sand.app.get(backgroundJobs)!.list(thread.id)
  expect(winner?.status).toBe('running')
  expect(results.filter(text => text.startsWith('Started'))).toHaveLength(1)
  expect(results.find(text => text.includes('busy'))).toContain(`${winner!.id} (Flash firmware)`)
  const builds = await Promise.all(['cargo build', 'bun test', 'gradle test'].map(name =>
    background(sand, thread, `echo '${name}'; ${watchFileCommand(join(home, 'build'))}`),
  ))
  for (const id of builds) expect(await use(sand, thread, 'job_wait', { id, until: 'cargo build|bun test|gradle test' })).toMatch(/cargo build|bun test|gradle test/)
  expect(await use(sand, thread, 'shell', { command: 'echo "cargo check"' })).toContain('cargo check')
  expect(sand.app.get(backgroundJobs)!.list(thread.id).map(job => job.status)).toEqual(Array(4).fill('running'))
  await Bun.write(join(home, 'build'), '')
  await use(sand, thread, 'job_wait', { ids: builds })
  await use(sand, thread, 'job_stop', { id: winner!.id })
  expect(sand.app.get(backgroundJobs)!.list(thread.id).filter(job => job.status === 'done')).toHaveLength(builds.length)
}, WAIT_MS)
