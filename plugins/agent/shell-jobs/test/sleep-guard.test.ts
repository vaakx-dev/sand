import { type Session, textOf } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Awaited<ReturnType<typeof startSand>>

afterEach(() => sand.stop())

const runTool = (session: Session, name: string, input: Record<string, unknown>) => {
  const call = { type: 'tool_call', id: `${name}-${Bun.randomUUIDv7()}`, name, input } as const
  return sand.app.get(tools)!.run(call, {
    cwd: session.cwd,
    signal: new AbortController().signal,
    conversation: session,
    turn: 'test',
    progress: () => {},
    wait: () => () => {},
    messaged: new AbortController().signal,
  })
}

test('job is always loaded alongside run_background, hints reference job, and shell rejects long sleeps while a job runs', async () => {
  sand = await startSand([{ id: 'parent', models: ['m'], replies: [], api: 'anthropic' }], {
    plugins: ['core/watch', 'agent/jobs', 'agent/shell', 'agent/shell-jobs'],
  })
  const thread = sand.chat('parent/m')
  const registry = sand.app.get(tools)!

  const loaded = registry.specs([], thread).map(spec => spec.name)
  expect(loaded).toContain('run_background')
  expect(loaded).toContain('job')

  const started = await runTool(thread, 'run_background', {
    command: `bun -e "setInterval(() => {}, 1000)"`,
    label: 'dev server',
  })
  const startedText = textOf(started.content)
  const [, jobId] = /^Started (\S+)\./.exec(startedText) ?? []
  expect(jobId).toBeDefined()
  expect(startedText).toContain(`job(action: "wait", id: "${jobId}")`)
  expect(startedText).not.toMatch(/\bjob_(?:wait|read|stop)\b/)

  const blocked = await runTool(thread, 'shell', { command: 'sleep 30' })
  expect(blocked.isError).toBe(true)
  expect(textOf(blocked.content)).toContain(`job(action: "wait", id: "${jobId}")`)
  expect(textOf(blocked.content)).toContain(`${jobId} (dev server)`)

  if (loaded.includes('powershell')) {
    const blockedPs = await runTool(thread, 'powershell', { command: 'Start-Sleep -Seconds 30' })
    expect(blockedPs.isError).toBe(true)
    expect(textOf(blockedPs.content)).toContain(`job(action: "wait", id: "${jobId}")`)
  }

  const shortSleep = await runTool(thread, 'shell', { command: 'sleep 0.05' })
  expect(shortSleep.isError).toBeFalsy()

  const stopped = await runTool(thread, 'job', { action: 'stop', id: jobId! })
  expect(stopped.isError).toBeFalsy()
  expect(textOf(stopped.content)).toBe(`Stopped ${jobId}.`)
})
