import { type Session, textOf } from '@sand/chats/contract'
import { serverCommand, startSand } from '@sand/harness'
import { backgroundJobs } from '@sand/jobs/contract'
import { shellRefusal } from '@sand/shell/contract'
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

test('foreground and background waits are refused before the first job starts', async () => {
  sand = await startSand([{ id: 'parent', models: ['m'], replies: [], api: 'anthropic' }], {
    plugins: ['core/watch', 'agent/jobs', 'agent/shell', 'agent/shell-jobs'],
  })
  const thread = sand.chat('parent/m')
  const clockWait = 'python3 -c "import time, datetime; now = datetime.datetime.now(); target = now.replace(hour=11, minute=16); wait = (target - now).total_seconds(); print(wait); time.sleep(wait)"'
  for (const name of ['run_background', 'shell']) {
    for (const command of [clockWait, 'sleep 300', 'bun -e "await Bun.sleep(600000)"', 'node -e "setTimeout(() => {}, 300000)"']) {
      const blocked = await runTool(thread, name, { command })
      expect(blocked.isError).toBe(true)
      expect(textOf(blocked.content)).toContain('schedule_add_routine')
    }
    const ci = await runTool(thread, name, { command: 'while true; do gh pr checks 123; sleep 1; done' })
    expect(textOf(ci.content)).toContain('pr_checks')
  }
})

test('job tools are always loaded alongside run_background, hints reference job_wait, and shell rejects long sleeps while a job runs', async () => {
  sand = await startSand([{ id: 'parent', models: ['m'], replies: [], api: 'anthropic' }], {
    plugins: ['core/watch', 'agent/jobs', 'agent/shell', 'agent/shell-jobs'],
  })
  const thread = sand.chat('parent/m')
  const registry = sand.app.get(tools)!

  const loaded = registry.specs([], thread).map(spec => spec.name)
  expect(loaded).toContain('run_background')
  expect(loaded).toContain('job_list')
  expect(loaded).toContain('job_read')
  expect(loaded).toContain('job_wait')
  expect(loaded).toContain('job_stop')

  const started = await runTool(thread, 'run_background', {
    command: serverCommand,
    label: 'dev server',
  })
  const startedText = textOf(started.content)
  const [, jobId] = /^Started (\S+)\./.exec(startedText) ?? []
  expect(jobId).toBeDefined()
  expect(startedText).toContain(`job_wait(id: "${jobId}")`)

  const blocked = await runTool(thread, 'shell', { command: 'sleep 30' })
  expect(blocked.isError).toBe(true)
  expect(textOf(blocked.content)).toContain(`job_wait(id: "${jobId}")`)
  expect(textOf(blocked.content)).toContain(`${jobId} (dev server)`)

  if (loaded.includes('powershell')) {
    const blockedPs = await runTool(thread, 'powershell', { command: 'Start-Sleep -Seconds 30' })
    expect(blockedPs.isError).toBe(true)
    expect(textOf(blockedPs.content)).toContain(`job_wait(id: "${jobId}")`)
  }

  const shortSleep = await runTool(thread, 'shell', { command: 'sleep 0.05' })
  expect(shortSleep.isError).toBeFalsy()

  const stopped = await runTool(thread, 'job_stop', { id: jobId! })
  expect(stopped.isError).toBeFalsy()
  expect(textOf(stopped.content)).toBe(`Stopped ${jobId}.`)
})

test('a failed worktree setup refuses both launches before creating a job', async () => {
  sand = await startSand([{ id: 'parent', models: ['m'], replies: [] }], {
    plugins: ['agent/jobs', 'agent/shell', 'agent/shell-jobs'],
  })
  const thread = sand.chat('parent/m')
  sand.app.on(shellRefusal, () => 'Setup failed')
  for (const name of ['shell', 'run_background']) {
    const result = await runTool(thread, name, { command: 'echo unsafe' })
    expect(result.isError).toBe(true)
    expect(textOf(result.content)).toContain('Setup failed')
  }
  expect(sand.app.get(backgroundJobs)!.list(thread.id)).toEqual([])
})
