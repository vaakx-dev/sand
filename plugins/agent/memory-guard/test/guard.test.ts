import { textOf, type ToolResultBlock } from '@sand/chats/contract'
import { engine } from '@sand/engine/contract'
import { startSand, type Sand } from '@sand/harness'
import { backgroundJobs, type JobSpec } from '@sand/jobs/contract'
import { afterEach, expect, test } from 'bun:test'
import { createChatStopper } from '../src/stop'

const EATEN_MB = 400
const ENDED_WAIT_MS = 15_000

let sand: Sand

afterEach(() => sand.stop())

const eater = `bun -e "const kept = Buffer.alloc(${EATEN_MB} * 1024 * 1024, 1); setInterval(() => kept[0]++, 1000)"`

const alwaysLow = { low_percent: 100, low_mb: 1_000_000_000 }

const until = async <T>(found: () => T | undefined) => {
  for (const end = Date.now() + ENDED_WAIT_MS; Date.now() < end; await Bun.sleep(50)) {
    const value = found()
    if (value) return value
  }
  throw new Error('It never happened')
}

test('when memory stays low, the chat using the most is stopped and its command killed, and the agent hears why', async () => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'call', name: 'shell', id: 'eat', input: { command: eater } }]] }], {
    plugins: ['agent/shell', 'agent/processes', 'agent/memory-guard'],
    options: { processes: { every_ms: 100 }, 'memory-guard': alwaysLow },
  })
  const chat = sand.chat('fake/m')
  await sand.turns.send(chat, { prompt: 'Eat memory', clientRequestId: 'one' })

  const [turn] = await until(() => {
    const turns = sand.turns.list(chat)
    return sand.turns.current(chat) ? undefined : turns
  })

  expect(turn).toMatchObject({ status: 'interrupted', stopReason: 'interrupted', error: 'out of memory' })
  const result = chat
    .path()
    .flatMap(entry => (entry.type === 'message' ? (entry.data as { content: ToolResultBlock[] }).content : []))
    .find(block => block.type === 'tool_result' && block.callId === 'eat')
  expect(textOf(result?.content ?? [])).toMatch(/ran out of memory.*this chat's processes used \d+ MB/)
})

const backgroundSpec = (parent: ReturnType<Sand['chat']>, label: string): JobSpec => ({
  parent,
  label,
  command: `echo ${label}`,
  cwd: parent.cwd,
  work: signal => new Promise<string>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })),
  outlives: () => false,
  read: () => '',
  output: () => '',
})

test('first OOM kill wakes an idle chat with a background job, repeat kill within 10 minutes suppresses wake, and expiry allows wake again', async () => {
  sand = await startSand(
    [
      {
        id: 'fake',
        models: ['m'],
        replies: [[{ type: 'text', text: 'First wake handled.' }], [{ type: 'text', text: 'Third wake handled.' }]],
        api: 'anthropic',
      },
    ],
    { plugins: ['agent/jobs'] },
  )
  const chat = sand.chat('fake/m')
  const jobs = sand.app.get(backgroundJobs)!
  const eng = sand.app.get(engine)!
  let clock = 1_000_000
  const stopChat = createChatStopper({ now: () => clock })
  const memory = { freeBytes: 100 * 1024 * 1024, totalBytes: 16 * 1024 * 1024 * 1024 }
  const usage = { conversation: chat.id, bytes: 2 * 1024 * 1024 * 1024, pids: [] }

  const first = jobs.start(backgroundSpec(chat, 'job-one'))
  stopChat(sand.app, eng, usage, memory)
  const [firstTurn] = await until(() => {
    const turns = sand.turns.list(chat)
    return turns.length === 1 && !sand.turns.current(chat) ? turns : undefined
  })
  expect(firstTurn).toMatchObject({ status: 'completed', origin: 'job' })
  expect(first.status).toBe('failed')
  expect(sand.requests('fake')).toHaveLength(1)

  clock += 60_000
  const second = jobs.start(backgroundSpec(chat, 'job-two'))
  stopChat(sand.app, eng, usage, memory)
  await Bun.sleep(50)
  expect(second.status).toBe('cancelled')
  expect(sand.turns.list(chat)).toHaveLength(1)
  expect(sand.requests('fake')).toHaveLength(1)
  const suppressedEntry = chat.path().at(-1)
  expect(textOf((suppressedEntry?.data as { content: Parameters<typeof textOf>[0] }).content)).toContain('Auto-wake was suppressed after repeated out-of-memory kills')

  clock += 10 * 60_000 + 1
  const third = jobs.start(backgroundSpec(chat, 'job-three'))
  stopChat(sand.app, eng, usage, memory)
  await until(() => (sand.turns.list(chat).length === 2 && !sand.turns.current(chat) ? true : undefined))
  expect(third.status).toBe('failed')
  expect(sand.requests('fake')).toHaveLength(2)
})
