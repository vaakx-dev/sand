import { textOf } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { afterEach, expect, test } from 'bun:test'
import { backgroundJobs, type JobSpec } from '../src/contract'

let sand: Sand | undefined

afterEach(async () => {
  await sand?.stop()
  sand = undefined
})

const runningSpec = (parent: ReturnType<Sand['chat']>, label: string): JobSpec => ({
  parent,
  label,
  command: `echo ${label}`,
  cwd: parent.cwd,
  work: signal => new Promise<string>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
  outlives: () => false,
  read: () => '',
  output: () => '',
})

const until = async <T>(found: () => T | undefined) => {
  for (const end = Date.now() + 5_000; Date.now() < end; await Bun.sleep(20)) {
    const value = found()
    if (value) return value
  }
  throw new Error('Timed out waiting for condition')
}

test('failAll marks running jobs failed and wakes the owning chat, while stopAll cancels silently', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'text', text: 'Adapted to OOM.' }]], api: 'anthropic' }], { plugins: ['agent/jobs'] })
  const chat = sand.chat('fake/m')
  const jobs = sand.app.get(backgroundJobs)!

  const first = jobs.start(runningSpec(chat, 'heavy-build'))
  expect(jobs.failAll(chat.id, 'Stopped: out of memory')).toBe(true)

  const [turn] = await until(() => {
    const turns = sand!.turns.list(chat)
    return turns.length === 1 && !sand!.turns.current(chat) ? turns : undefined
  })
  expect(turn).toMatchObject({ status: 'completed', origin: 'job' })
  expect(first.status).toBe('failed')
  expect(sand.requests('fake')).toHaveLength(1)

  const second = jobs.start(runningSpec(chat, 'manual-stop'))
  expect(jobs.stopAll(chat.id, 'Stopped manually')).toBe(true)
  await Bun.sleep(50)

  expect(second.status).toBe('cancelled')
  expect(sand.turns.list(chat)).toHaveLength(1)
  expect(sand.requests('fake')).toHaveLength(1)
  const lastEntry = chat.path().at(-1)
  expect(lastEntry?.type).toBe('message')
  expect(textOf((lastEntry?.data as { content: Parameters<typeof textOf>[0] }).content)).toContain('Stopped manually')
})
