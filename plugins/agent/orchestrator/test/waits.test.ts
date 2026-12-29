import { type Message, notificationField, type Session, textOf } from '@sand/chats/contract'
import { serverCommand, startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import type { Reply, Source } from '@sand/replay/contract'
import { type ToolContext, tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const PLUGINS = ['core/watch', 'core/agents', 'agent/shell', 'agent/jobs', 'agent/shell-jobs', 'agent/mcp-server', 'agent/builtin-tools']

const said = (text: string): Reply => [{ type: 'text', text }]

const calls = (name: string, input: Record<string, unknown> = {}): Reply => [{ type: 'call', name, input }]

const source = (id: string, replies: Reply[]): Source => ({ id, models: ['m'], replies, api: 'anthropic' })

const holding = source('held', [[{ type: 'hold' }]])

const start = (sources: Source[]) => startSand(sources, { plugins: PLUGINS })

const results = (session: Session) =>
  session.path().flatMap(entry => (entry.type === 'message' ? (entry.data as Message).content.flatMap(block => (block.type === 'tool_result' ? [textOf(block.content)] : [])) : []))

const prompts = (session: Session) =>
  session.path().flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [textOf((entry.data as Message).content)].filter(Boolean) : []))

const relay = async (context: ToolContext, name: string, input: Record<string, unknown>) => {
  const call = { type: 'tool_call' as const, id: `${context.call.id}.${name}`, name, input }
  return textOf((await sand.app.get(tools)!.run(call, context)).content)
}

const use = (session: Session, name: string, input: Record<string, unknown>) => {
  const call = { type: 'tool_call' as const, id: `${name}-${Bun.randomUUIDv7()}`, name, input }
  return relay({ cwd: session.cwd, signal: new AbortController().signal, messaged: new AbortController().signal, conversation: session, call, turn: 'test', progress() {}, wait: () => () => {} }, name, input)
}

test('a bot receives the task name when its unnamed subagent finishes', async () => {
  sand = await start([source('parent', [said('Noted.')]), source('worker', [said('Done.')])])
  const bot = sand.agent({ role: 'bot', name: 'Lead', model: 'parent/m' })
  const chat = sand.sessions.require(bot.id)
  await use(chat, 'agent_create', { role: 'sub', prompt: 'Review the release notes', model: 'worker/m', notify: true })

  const report = await until(() => prompts(chat).find(text => notificationField(text, 'thread')))
  const id = notificationField(report, 'thread')
  expect(notificationField(report, 'label')).toBe('Review the release notes')
  expect(sand.agents.get(id)?.name).toBe('Review the release notes')
  expect(sand.sessions.require(id).title).toBe('Review the release notes')
})

const background = async (session: Session, command: string) => {
  const [, job] = /^Started (\S+)\./.exec(await use(session, 'run_background', { command, label: 'Slow' })) ?? []
  return job!
}

const waitingTool = (name: string, input: () => Record<string, unknown>) => {
  const entered = Promise.withResolvers<void>()
  sand.tool('wait_here', (_, context) => {
    entered.resolve()
    return relay(context, name, input())
  })
  return entered.promise
}

const interruptedBy = async (chat: Session, entered: Promise<void>) => {
  const turn = sand.turns.run(chat, 'Wait for it')
  await entered
  await sand.turns.send(chat, { prompt: 'Are you there?', origin: 'user', clientRequestId: 'ping' })
  await turn
  return results(chat)[0]!
}

test('a message from the user stops job wait at once, and the thread reads it in the same turn', async () => {
  sand = await start([source('parent', [calls('wait_here'), said('Heard you.')])])
  const chat = sand.chat('parent/m')
  const job = await background(chat, serverCommand)
  const entered = waitingTool('job_wait', () => ({ ids: [job] }))

  const waited = await interruptedBy(chat, entered)

  expect(waited).toStartWith('Stopped waiting')
  expect(waited).toContain(`${job} · running`)
  expect(prompts(chat).at(-1)).toBe('Are you there?')
  expect(sand.turns.list(chat)).toHaveLength(1)
  await use(chat, 'job_stop', { id: job })
})

test('a notice from a job does not stop job wait', async () => {
  sand = await start([source('parent', [calls('wait_here'), said('Done.'), said('Noted.')])])
  const chat = sand.chat('parent/m')
  const job = await background(chat, 'sleep 1')
  const entered = waitingTool('job_wait', () => ({ ids: [job] }))

  const turn = sand.turns.run(chat, 'Wait for it')
  await entered
  await sand.turns.send(chat, { prompt: 'Something else finished.', origin: 'job', clientRequestId: 'notice' })
  await turn

  expect(results(chat)[0]).toStartWith(`All finished.\n\n${job} · done`)
})

test('a message from the user stops agent wait at once, and the thread reads it in the same turn', async () => {
  sand = await start([source('parent', [calls('wait_here'), said('Heard you.')]), holding])
  const other = sand.sessions.require(sand.agent({ role: 'thread', name: 'Other', model: 'held/m' }).id)
  await sand.turns.send(other, { prompt: 'Take your time', origin: 'user', clientRequestId: 'busy' })
  await until(() => sand.turns.current(other))
  const chat = sand.chat('parent/m')
  const entered = waitingTool('agent_wait', () => ({ agentId: other.id, until: 'end', timeoutSeconds: 3600 }))

  const waited = await interruptedBy(chat, entered)

  expect(waited).toStartWith(`Agent ${other.id} is still working.`)
  expect(waited).toContain('Stopped waiting')
  expect(prompts(chat).at(-1)).toBe('Are you there?')
  expect(sand.turns.list(chat)).toHaveLength(1)
})

test('a thread waiting on one subagent stops waiting when another messages it, and answers it in the same turn', async () => {
  const subagent = (name: string, model: string) => ({ type: 'call' as const, name: 'agent_create', input: { role: 'sub', name, prompt: 'Paint the fence', model, notify: false } })
  sand = await start([
    source('parent', [[subagent('Hold', 'held/m'), subagent('Ask', 'asker/m')], calls('wait_on', { label: 'Hold' }), calls('answer', { label: 'Ask', answer: 'Use blue.' }), said('Thanks.')]),
    holding,
    source('asker', [calls('gate'), calls('ask_parent', { question: 'Which colour?' }), said('Waiting.'), said('Painted it blue.')]),
  ])
  const parent = sand.sessions.require(sand.agent({ role: 'thread', name: 'Parent', model: 'parent/m' }).id)
  const child = (label: unknown) => until(() => sand.agents.children(parent.id).find(row => row.name === label))
  const waiting = Promise.withResolvers<void>()
  sand.tool('gate', async () => {
    await waiting.promise
    return 'Go on.'
  })
  sand.tool('ask_parent', async ({ question }, context) => {
    await sand.turns.send(parent, { prompt: String(question), origin: 'agent', clientRequestId: context.call.id })
    return 'Asked.'
  })
  sand.tool('wait_on', async ({ label }, context) => {
    const { id } = await child(label)
    waiting.resolve()
    return relay(context, 'agent_wait', { agentId: id, until: 'end', timeoutSeconds: 3600 })
  })
  sand.tool('answer', async ({ label, answer }, context) => {
    const { id } = await child(label)
    await until(() => !sand.turns.current(sand.sessions.require(id)))
    await relay(context, 'agent_send', { agentId: id, prompt: String(answer), notify: false })
    return relay(context, 'agent_wait', { agentId: id, until: 'end', timeoutSeconds: 3600 })
  })

  await sand.turns.run(parent, 'Paint it')

  const held = await child('Hold')
  const [, , waited, answered] = results(parent)
  expect(waited).toStartWith(`Agent ${held.id} is still working.`)
  expect(waited).toContain('Stopped waiting')
  expect(prompts(parent).some(text => text.includes('Which colour?'))).toBe(true)
  expect(answered).toContain('Painted it blue.')
  expect(sand.turns.list(parent)).toHaveLength(1)
})
