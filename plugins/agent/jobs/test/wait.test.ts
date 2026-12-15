import { type Session, textOf } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { messagedNote, tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'
import { backgroundJobs, type JobSpec } from '../src/contract'

let sand: Awaited<ReturnType<typeof startSand>>

afterEach(() => sand.stop())

const start = (replies: Parameters<typeof startSand>[0][number]['replies'] = []) =>
  startSand([{ id: 'parent', models: ['m'], replies, api: 'anthropic' }], { plugins: ['core/watch', 'agent/jobs', 'agent/shell', 'agent/shell-jobs'] })

interface UseOptions {
  progress?: (text: string) => void
  signal?: AbortSignal
  messaged?: AbortSignal
}

const runTool = (session: Session, name: string, input: Record<string, unknown>, { progress = () => {}, signal = new AbortController().signal, messaged = new AbortController().signal }: UseOptions = {}) => {
  const call = { type: 'tool_call', id: `${name}-${Bun.randomUUIDv7()}`, name, input } as const
  return sand.app.get(tools)!.run(call, { cwd: session.cwd, signal, conversation: session, turn: 'test', progress, wait: () => () => {}, messaged })
}

const use = async (session: Session, name: string, input: Record<string, unknown>, progress: (text: string) => void = () => {}) => {
  const result = await runTool(session, name, input, { progress })
  return textOf(result.content)
}

const deferredJob = (parent: Session, label: string) => {
  let resolveWork: (output: string) => void = () => {}
  let latest = ''
  const spec: JobSpec = {
    parent,
    label,
    command: `echo ${label}`,
    cwd: parent.cwd,
    work: signal =>
      new Promise<string>((resolve, reject) => {
        resolveWork = output => {
          latest = output
          resolve(output)
        }
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      }),
    outlives: () => false,
    read: () => latest || 'running output',
    output: () => latest,
  }
  const job = sand.app.get(backgroundJobs)!.start(spec)
  return { job, finish: (output: string) => resolveWork(output) }
}

const waitUntil = async <T>(found: () => T | undefined) => {
  for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(20)) {
    const value = found()
    if (value) return value
  }
  throw new Error('Timed out waiting for condition')
}

const background = async (session: Session, command: string, label: string) => {
  const [, job] = /^Started (\S+)\./.exec(await use(session, 'run_background', { command, label })) ?? []
  return job!
}

test('until returns as soon as a background command prints a line that matches, while it keeps running', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')
  const job = await background(thread, 'echo booting; echo "Server ready on :3000"; sleep 60', 'Server')

  const value = await use(thread, 'job_wait', { ids: [job], until: 'listening on|ready' })

  expect(value).toStartWith(`${job} output matched; it keeps running.`)
  expect(value).toContain('Server ready on :3000')
  expect(await use(thread, 'job_wait', { ids: [job], until: 'ready' })).toStartWith(`${job} output matched`)
  await use(thread, 'job_stop', { id: job })
})

test("while it waits, progress shows how many jobs are done and each running one's latest output", async () => {
  sand = await start()
  const thread = sand.chat('parent/m')
  const quick = deferredJob(thread, 'Warm')
  const slow = deferredJob(thread, 'Slow')
  const lines: string[] = []
  const waiting = use(thread, 'job_wait', { ids: [quick.job.id, slow.job.id] }, text => lines.push(...text.split('\n')))
  await waitUntil(() => lines.includes('0/2 done · Warm · running'))
  quick.finish('ready')
  await waitUntil(() => lines.includes('1/2 done · Warm · done'))
  slow.finish('finished')
  expect(await waiting).toStartWith('All finished.')
})

test('wait without timeout waits until completion, while timeoutSeconds times out cleanly', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')
  const indefinite = deferredJob(thread, 'Indefinite')

  const waiting = use(thread, 'job_wait', { id: indefinite.job.id })
  indefinite.finish('completed without timeout')
  const result = await waiting

  expect(result).toStartWith('All finished.')
  expect(result).toContain('completed without timeout')

  const slow = deferredJob(thread, 'Slow')
  const timedOutSeconds = await use(thread, 'job_wait', { id: slow.job.id, timeoutSeconds: 0.04 })
  expect(timedOutSeconds).toStartWith('Timed out after ')
  expect(timedOutSeconds).toContain('running jobs keep running.')
  expect(timedOutSeconds).toContain(`${slow.job.id} · running`)
  expect(slow.job.status).toBe('running')

  expect(await use(thread, 'job_read', { id: slow.job.id })).toBe('running output')
  expect(await use(thread, 'job_stop', { id: slow.job.id })).toBe(`Stopped ${slow.job.id}.`)
})

test('signal abort and messaged cancel wait cleanly and leave running jobs running', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')
  const first = deferredJob(thread, 'AbortTarget')
  const abortController = new AbortController()

  const abortedWait = runTool(thread, 'job_wait', { id: first.job.id }, { signal: abortController.signal })
  abortController.abort(new Error('cancelled by caller'))
  const abortedResult = await abortedWait

  expect(abortedResult.isError).toBe(true)
  expect(first.job.status).toBe('running')
  first.finish('finished after abort')
  await waitUntil(() => first.job.status === 'done')

  const second = deferredJob(thread, 'MessagedTarget')
  const messagedController = new AbortController()
  const messagedWait = runTool(thread, 'job_wait', { id: second.job.id }, { messaged: messagedController.signal })
  messagedController.abort()
  const messagedResult = await messagedWait

  expect(messagedResult.isError).toBeUndefined()
  expect(textOf(messagedResult.content)).toStartWith(`${messagedNote} Running jobs keep running.`)
  expect(textOf(messagedResult.content)).toContain(`${second.job.id} · running`)
  expect(second.job.status).toBe('running')
  second.finish('finished after messaged')
  await waitUntil(() => second.job.status === 'done')
})

test('mode any returns on first completion and keeps delivery for unfinished jobs', async () => {
  sand = await start([
    [{ type: 'text', text: 'First done.' }],
    [{ type: 'text', text: 'Second done.' }],
  ])
  const thread = sand.chat('parent/m')
  const first = deferredJob(thread, 'First')
  const second = deferredJob(thread, 'Second')

  const waiting = use(thread, 'job_wait', { ids: [first.job.id, second.job.id], mode: 'any' })
  first.finish('first output')
  const result = await waiting

  expect(result).toStartWith(`${first.job.id} finished; the others keep running.`)
  expect(result).toContain('first output')
  expect(result).toContain(`${second.job.id} · running`)
  expect(second.job.status).toBe('running')

  await waitUntil(() => (sand.turns.list(thread).length === 1 && !sand.turns.current(thread) ? true : undefined))
  second.finish('second output')
  const turns = await waitUntil(() => {
    const list = sand.turns.list(thread)
    return list.length === 2 && !sand.turns.current(thread) ? list : undefined
  })
  expect(turns[1]).toMatchObject({ status: 'completed', origin: 'job' })
  const messages = thread.path().filter(entry => entry.type === 'message')
  expect(messages.some(entry => textOf((entry.data as { content: Parameters<typeof textOf>[0] }).content).includes('second output'))).toBe(true)
})

test('mode all and default multi-target wait for all jobs to complete', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')

  for (const mode of ['all', undefined] as const) {
    const first = deferredJob(thread, `AllFirst-${mode ?? 'default'}`)
    const second = deferredJob(thread, `AllSecond-${mode ?? 'default'}`)
    let settled = false
    const input = mode ? { ids: [first.job.id, second.job.id], mode } : { ids: [first.job.id, second.job.id] }
    const waiting = use(thread, 'job_wait', input).then(text => {
      settled = true
      return text
    })

    first.finish('one done')
    await waitUntil(() => first.job.status === 'done')
    expect(settled).toBe(false)

    second.finish('two done')
    const result = await waiting
    expect(result).toStartWith('All finished.')
    expect(result).toContain('one done')
    expect(result).toContain('two done')
  }
})

test('already-finished target resolves immediately on any and waits for remaining job on all', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')
  const done = deferredJob(thread, 'AlreadyDone')
  const running = deferredJob(thread, 'StillRunning')

  done.finish('already finished output')
  await waitUntil(() => (done.job.status === 'done' ? true : undefined))

  const anyResult = await use(thread, 'job_wait', { ids: [done.job.id, running.job.id], mode: 'any' })
  expect(anyResult).toStartWith(`${done.job.id} finished; the others keep running.`)
  expect(anyResult).toContain('already finished output')
  expect(anyResult).toContain(`${running.job.id} · running`)

  let allSettled = false
  const allWaiting = use(thread, 'job_wait', { ids: [done.job.id, running.job.id], mode: 'all' }).then(text => {
    allSettled = true
    return text
  })
  expect(allSettled).toBe(false)

  running.finish('later finished output')
  const allResult = await allWaiting
  expect(allResult).toStartWith('All finished.')
  expect(allResult).toContain('already finished output')
  expect(allResult).toContain('later finished output')
})

test('deduplicates repeated job ids across id and ids and job_list filters by status and limit', async () => {
  sand = await start()
  const thread = sand.chat('parent/m')
  const done = deferredJob(thread, 'Unique')
  const running = deferredJob(thread, 'Active')

  const waiting = use(thread, 'job_wait', { id: done.job.id, ids: [done.job.id, done.job.id] })
  done.finish('single output')
  const result = await waiting

  expect(result).toStartWith('All finished.')
  expect(result.split(done.job.id)).toHaveLength(2)
  expect(result.split('single output')).toHaveLength(2)

  const runningOnly = await use(thread, 'job_list', { status: 'running' })
  expect(runningOnly).toContain(running.job.id)
  expect(runningOnly).not.toContain(done.job.id)

  const limited = await use(thread, 'job_list', { status: 'all', limit: 1 })
  expect(limited).toContain('Showing 1 of 2 jobs.')

  await use(thread, 'job_stop', { id: running.job.id })
})
