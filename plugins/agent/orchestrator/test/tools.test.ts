import { type Message, type Session, textOf } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { modelSettings, pickSet } from '@sand/model/contract'
import { orchestrator, threadSend, threadStart, threadStop, waitThread } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string): Reply => [{ type: 'text', text }]

const start = async (replies = [said('child done'), said('Noted.'), said('Noted again.')]) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies }], {
    plugins: ['core/watch', 'core/agents', 'agent/jobs', 'agent/mcp-server', 'agent/builtin-tools'],
  })
}

const LIMITED = ['alpha', 'agent']

const agent = (depth: number) => {
  const chat = sand.chat('fake/m')
  chat.append('agent', { depth, tools: LIMITED })
  return chat
}

const asAgent = (session: Session) => sand.askAs({ device: 'sand', kind: 'agent', actor: { id: session.id } })

const use = async (session: Session, name: string, input: Record<string, unknown>) => {
  const registry = sand.app.get(tools)
  if (!registry) throw new Error('tools did not start')
  const call = { type: 'tool_call', id: `${name}-call`, name, input } as const
  const result = await registry.run(call, { cwd: session.cwd, signal: new AbortController().signal, conversation: session, turn: 'test', progress() {}, wait: () => () => {}, messaged: new AbortController().signal })
  return { isError: Boolean(result.isError), text: textOf(result.content) }
}

test("a thread an agent starts runs with the agent's tool limits one level deeper, and the agent can wait for its reply", async () => {
  await start()
  const parent = agent(2)
  const call = asAgent(parent)

  const sent = await call(threadStart, { prompt: 'child work', model: 'fake/m', origin: 'mcp', clientRequestId: 'child-1' })
  expect(sand.sessions.require(sent.thread).latest('agent')?.data).toEqual({ name: 'thread', depth: 3, tools: LIMITED })
  expect(sent.turn).toBeDefined()
  expect(sand.turns.get(sent.turn!)?.origin).toBe('agent')

  const waited = await waitThread(call, sent.thread, 'attention')
  expect(waited).toMatchObject({ thread: sent.thread, turn: sent.turn, status: 'completed', reply: 'child done' })
})

test('an agent can neither start a thread past the deepest nesting nor message a thread with wider tools', async () => {
  await start()
  const wide = sand.chat('fake/m')

  await expect(asAgent(agent(6))(threadStart, { prompt: 'too deep', origin: 'mcp', clientRequestId: 'too-deep' })).rejects.toThrow('only nest 6 levels deep')
  await expect(asAgent(agent(1))(threadSend, { session: wide.id, prompt: 'do more', origin: 'mcp', clientRequestId: 'too-wide' })).rejects.toThrow("you can't message it")
  expect(await use(agent(6), 'agent', { action: 'list' })).toEqual({ isError: true, text: 'Unknown tool: agent' })
  expect(sand.sessions.list().filter(chat => chat.kind === 'thread')).toHaveLength(4)
})

test('a thread looks up its own past: what it did, and when', async () => {
  await start()
  const chat = sand.chat('fake/m')
  const asked = chat.append('message', { role: 'user', content: [{ type: 'text', text: 'Find otters' }] })
  const searched = chat.append('message', { role: 'assistant', content: [{ type: 'tool_call', id: 'search-1', name: 'web_search', input: { query: 'otters' } }] })
  const found = chat.append('message', { role: 'user', content: [{ type: 'tool_result', callId: 'search-1', content: [{ type: 'text', text: 'Otters hold hands.' }] }] })
  chat.append('message', { role: 'assistant', content: [{ type: 'text', text: 'They hold hands.' }] })

  const { text } = await use(chat, 'history_read', { view: 'activity', query: 'otters' })
  const header = (seq: number, role: string) => expect.stringMatching(new RegExp(`^#${seq} ${role} \\w{3} \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d [+-]\\d\\d:\\d\\d$`))
  expect(text.split('\n')).toEqual([
    header(asked.seq, 'user'),
    'Find otters',
    '',
    header(searched.seq, 'assistant'),
    '[web_search] otters',
    '',
    header(found.seq, 'user'),
    '[web_search result] Otters hold hands.',
  ])
})

const heard = async (session: Session, count: number) => {
  for (let tries = 0; tries < 300; tries++) {
    const said = session.path().flatMap(entry => (entry.type === 'message' && (entry.data as Message).role === 'user' ? [textOf((entry.data as Message).content)] : []))
    if (said.length > count) return said.slice(1)
    await Bun.sleep(10)
  }
  throw new Error(`The thread heard ${count} notices or fewer`)
}

test('a reviewer starts with its own defaults and a retry keeps later choices', async () => {
  sand = await startSand([{ id: 'fake', models: ['m', { name: 'review', efforts: ['low', 'medium', 'high'] }], replies: [said('Checked.'), said('Noted.')] }], {
    plugins: ['core/agents', 'agent/orchestrator'],
  })
  await sand.ask(pickSet, { use: 'default', model: 'fake/m', effort: 'high', speed: 'fast' })
  await sand.ask(pickSet, { use: 'reviewer', model: 'fake/review' })
  const models = sand.app.get(modelSettings)!
  const start = sand.app.get(orchestrator)!.start
  const request = {
    prompt: 'Check the build',
    origin: 'agent',
    clientRequestId: 'review',
    from: { id: agent(1).id },
    subagent: { call: 'review-call', purpose: 'reviewer', limits: { depth: 1 } },
  } as const
  const sent = await start(request)
  await sand.turns.wait(sent.turn!, 'end')
  const selected = sand.turns.get(sent.turn!)!.selection
  expect(selected.model).toBe('fake/review')
  expect(selected.effort).toBeUndefined()
  expect(selected.speed).toBe('normal')
  const child = sand.sessions.require(sent.thread)
  expect(child.title).toBe('Check the build')
  models.change(child, { model: 'fake/m', effort: 'low', speed: 'normal' })
  expect(await start(request)).toEqual(sent)
  expect(models.effective(child).chosen).toEqual({ model: 'fake/m', effort: 'low', speed: 'normal' })
})

const startSubagent = async (parent: Session) => {
  const sent = await sand.app.get(orchestrator)!.start({
    prompt: 'child work',
    title: 'Child work',
    model: 'fake/m',
    origin: 'agent',
    clientRequestId: `sub-${Bun.randomUUIDv7()}`,
    from: { id: parent.id },
    subagent: { call: `call-${Bun.randomUUIDv7()}`, limits: { depth: 3, tools: LIMITED } },
  })
  return sent.thread
}

test('a subagent tells the thread that started it its final reply when it finishes; a thread it starts stands on its own but remembers who started it', async () => {
  await start()
  const parent = agent(2)
  parent.append('message', { role: 'user', content: [{ type: 'text', text: 'Start a child' }] })

  const subagent = await startSubagent(parent)
  const notices = await heard(parent, 1)
  const [notice] = notices
  expect(notice).toContain(`<thread>${subagent}</thread>`)
  expect(notice).toContain('<status>done</status>')
  expect(notice).toContain('child done')
  const [first] = sand.sessions.require(subagent).path().filter(entry => entry.type === 'message')
  expect((first!.data as Message).content.at(-1)).toEqual({ type: 'context', records: [expect.objectContaining({ kind: 'thread', data: { id: parent.id, sent: true } })] })
  const threads = sand.app.get(orchestrator)!
  expect(threads.starterOf(subagent)).toEqual({ id: parent.id })

  const started = await asAgent(parent)(threadStart, { prompt: 'own work', model: 'fake/m', origin: 'mcp', clientRequestId: 'own-work' })
  expect(started.turn).toBeDefined()
  expect(await sand.turns.wait(started.turn!, 'end')).toMatchObject({ status: 'completed' })
  expect(threads.starterOf(started.thread)).toEqual({ id: parent.id })
  await Bun.sleep(100)
  expect(await heard(parent, 0)).toEqual(notices)
})

test('a thread waiting on its subagent gets the reply from the wait, not as a notice too', async () => {
  await start([[{ type: 'hold' }]])
  const parent = agent(2)
  parent.append('message', { role: 'user', content: [{ type: 'text', text: 'Start a child' }] })

  const thread = await startSubagent(parent)
  const waited = waitThread(asAgent(parent), thread, 'attention')
  await Bun.sleep(50)
  sand.turns.interrupt(sand.sessions.require(thread))
  expect(await waited).toMatchObject({ thread, status: 'interrupted' })
  await Bun.sleep(100)
  expect(await heard(parent, 0)).toEqual([])
})

test('reading a busy thread says what it does now, though its history shows only the prompt; an idle one reads clean', async () => {
  const HOLD: Reply = [{ type: 'hold' }]
  const spawnChild: Reply = [{ type: 'call', name: 'agent_create', input: { role: 'sub', name: 'Dig', prompt: 'Dig into it', model: 'child/m', notify: false } }]
  const waitChild: Reply = [{ type: 'call', name: 'wait_child', input: {} }]
  sand = await startSand(
    [
      { id: 'parent', models: ['m'], replies: [spawnChild, waitChild, said('It stopped.'), spawnChild, said('Started it.')], api: 'anthropic' },
      { id: 'child', models: ['m'], replies: [HOLD, HOLD], api: 'anthropic' },
    ],
    { plugins: ['core/watch', 'core/agents', 'agent/mcp-server', 'agent/builtin-tools'] },
  )
  const parent = sand.sessions.require(sand.agent({ role: 'thread', name: 'Parent', model: 'parent/m' }).id)
  const reader = sand.chat('parent/m')
  const read = async () => (await use(reader, 'history_read', { thread: parent.id })).text.split('\n\n')
  const runningChild = async () => {
    const child = await until(() => sand.sessions.children(parent.id).find(found => sand.turns.current(sand.sessions.require(found.id))?.status === 'running'))
    return child.id
  }
  sand.tool('wait_child', async (_, context) => {
    const childId = await runningChild()
    const call = { type: 'tool_call' as const, id: `${context.call.id}.wait`, name: 'agent_wait', input: { agentId: childId } }
    return textOf((await sand.app.get(tools)!.run(call, context)).content)
  })
  const since = '\\(since \\w{3} \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d [+-]\\d\\d:\\d\\d\\)'

  const first = sand.turns.run(parent, 'Go')
  const child = await runningChild()
  await until(async () => (await read())[0]?.includes('in wait_child'))
  expect(await read()).toEqual([expect.stringMatching(new RegExp(`^Now: running for \\d+s ${since}, in wait_child for \\d+s; 1 subagent running$`)), expect.stringMatching(/^#\d+ user .*\nGo$/)])

  await sand.ask(threadStop, { session: child })
  await first
  expect((await read())[0]).toStartWith('#')

  await sand.turns.run(parent, 'Again')
  await runningChild()
  expect((await read())[0]).toBe('Now: idle; 1 subagent running')
})

test('a thread reads one item of its history in full, a long one in parts', async () => {
  await start()
  const chat = sand.chat('fake/m')
  const long = 'x'.repeat(9_000)
  const call = chat.append('message', { role: 'assistant', content: [{ type: 'tool_call', id: 'read-1', name: 'read', input: { path: 'a.txt' } }] })
  const result = chat.append('message', { role: 'user', content: [{ type: 'tool_result', callId: 'read-1', content: [{ type: 'text', text: long }] }] })
  const read = async (input: Record<string, unknown>) => {
    const [header = '', ...body] = (await use(chat, 'history_read', input)).text.split('\n')
    return { header, text: body.join('\n') }
  }

  const first = await read({ item: `${call.id}#read-1` })
  expect(first.header).toMatch(new RegExp(`^#${call.seq} assistant .* \\(cut; read on with offset=8000\\)$`))
  const rest = await read({ item: `${call.id}#read-1`, offset: 8_000 })
  expect(rest.header).toMatch(new RegExp(`^#${call.seq} assistant [^(]+$`))
  expect(first.text + rest.text).toBe(`[read] a.txt\n[read result] ${long}`)
  expect(await read({ item: String(result.seq) })).toEqual({
    header: expect.stringMatching(new RegExp(`^#${result.seq} user .*offset=8000\\)$`)),
    text: expect.stringMatching(/^\[read result\] x+$/),
  })
  expect(await use(chat, 'history_read', { item: 'missing' })).toEqual({ isError: true, text: expect.stringContaining('No item missing') })
})
