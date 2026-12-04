import { type Message, type Session, textOf } from '@sand/chats/contract'
import { startSand, type Sand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { orchestrator, threadStop } from '@sand/orchestrator/contract'
import type { Reply } from '@sand/replay/contract'
import { tools } from '@sand/tools/contract'
import { afterEach, expect, test } from 'bun:test'

let sand: Sand

afterEach(() => sand.stop())

const said = (text: string): Reply => [{ type: 'text', text }]

const start = async (replies = [said('child done'), said('Noted.'), said('Noted again.')]) => {
  sand = await startSand([{ id: 'fake', models: ['m'], replies }], {
    plugins: ['core/watch', 'agent/jobs', 'agent/subagents', 'agent/mcp-server', 'agent/threads-mcp'],
  })
}

const LIMITED = ['alpha', 'agent', 'thread_send', 'thread_start', 'thread_wait']

const agent = (depth: number) => {
  const chat = sand.chat('fake/m')
  chat.append('agent', { depth, tools: LIMITED })
  return chat
}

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

  const started = await use(parent, 'thread_start', { prompt: 'child work', model: 'fake/m' })
  expect(started.isError).toBe(false)
  const sent = startedIn(started.text)
  expect(sand.sessions.require(sent.thread).latest('agent')?.data).toEqual({ name: 'thread', depth: 3, tools: LIMITED })
  expect(sand.turns.get(sent.turn)?.origin).toBe('agent')

  const waited = await use(parent, 'thread_wait', { thread: sent.thread })
  expect(waited.text).toBe(`Thread ${sent.thread} completed (turn ${sent.turn}).\n\nchild done`)
})

test('an agent can neither start a thread past the deepest nesting nor message a thread with wider tools', async () => {
  await start()
  const wide = sand.chat('fake/m')

  expect(await use(agent(6), 'thread_start', { prompt: 'too deep' })).toEqual({ isError: true, text: expect.stringContaining('only nest 6 levels deep') })
  expect(await use(agent(1), 'thread_send', { thread: wide.id, prompt: 'do more' })).toEqual({
    isError: true,
    text: expect.stringContaining("you can't message it"),
  })
  expect(sand.sessions.list().filter(chat => chat.kind === 'thread')).toHaveLength(3)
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

const startedIn = (text: string) => {
  const [, thread = '', turn = ''] = /^Thread (\S+) started turn (\S+)\.\n/.exec(text) ?? []
  return { thread, turn }
}

const startSubagent = async (parent: Session) => {
  const { text } = await use(parent, 'agent', { label: 'Child work', task: 'child work', does: 'build', background: true })
  const subagent = /Started subagent (\S+?)\./.exec(text)?.[1]
  if (!subagent) throw new Error(`No subagent started: ${text}`)
  return subagent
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
  expect(threads.starterOf(subagent)).toEqual({ owner: 'thread', id: parent.id })

  const started = startedIn((await use(parent, 'thread_start', { prompt: 'own work', model: 'fake/m' })).text)
  expect(await sand.turns.wait(started.turn, 'end')).toMatchObject({ status: 'completed' })
  expect(threads.starterOf(started.thread)).toEqual({ owner: 'thread', id: parent.id })
  await Bun.sleep(100)
  expect(await heard(parent, 0)).toEqual(notices)
})

test('a thread waiting on its subagent gets the reply from the wait, not as a notice too', async () => {
  await start([[{ type: 'hold' }]])
  const parent = agent(2)
  parent.append('message', { role: 'user', content: [{ type: 'text', text: 'Start a child' }] })

  const thread = await startSubagent(parent)
  const waited = use(parent, 'thread_wait', { thread })
  await Bun.sleep(50)
  sand.turns.interrupt(sand.sessions.require(thread))
  expect((await waited).text).toStartWith(`Thread ${thread} was interrupted (turn `)
  await Bun.sleep(100)
  expect(await heard(parent, 0)).toEqual([])
})

test('reading a busy thread says what it does now, though its history shows only the prompt; an idle one reads clean', async () => {
  const HOLD: Reply = [{ type: 'hold' }]
  const delegate = (background: boolean): Reply => [{ type: 'call', name: 'agent', input: { label: 'Dig', task: 'Dig into it', does: 'build', background } }]
  sand = await startSand(
    [
      { id: 'parent', models: ['m'], replies: [delegate(false), said('It stopped.'), delegate(true), said('Started it.')], api: 'anthropic' },
      { id: 'child', models: ['m'], replies: [HOLD, HOLD], api: 'anthropic' },
    ],
    { plugins: ['core/watch', 'agent/subagents', 'agent/mcp-server', 'agent/threads-mcp'], options: { model: { subagent: { model: 'child/m' } } } },
  )
  const parent = sand.chat('parent/m')
  const reader = sand.chat('parent/m')
  const read = async () => (await use(reader, 'history_read', { thread: parent.id })).text.split('\n\n')
  const runningChild = async () => {
    const child = await until(() => sand.sessions.children(parent.id).find(found => sand.turns.current(sand.sessions.require(found.id))?.status === 'running'))
    return child.id
  }
  const since = '\\(since \\w{3} \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d [+-]\\d\\d:\\d\\d\\)'

  const first = sand.turns.run(parent, 'Go')
  const child = await runningChild()
  expect(await read()).toEqual([expect.stringMatching(new RegExp(`^Now: running for \\d+s ${since}, in agent for \\d+s; 1 subagent running$`)), expect.stringMatching(/^#\d+ user .*\nGo$/)])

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
