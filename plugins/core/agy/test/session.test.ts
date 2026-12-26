import { type AppCall, type AppExitOptions, type AppOutput, ProviderTrouble, type ToolSpec, type Usage, UsageLimited } from '@sand/accounts/contract'
import type { Json } from '@sand/app-plan'
import type { StopReason } from '@sand/chats/contract'
import type { Media } from '@sand/media/contract'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AcpClient, startAcp } from '../src/acp'
import { SESSION_AGENT } from '../src/agents'
import { acpArgs } from '../src/binary'
import { openSession } from '../src/session'

interface Prompt {
  text: string
  reply: PromiseWithResolvers<Json>
}

interface StdioServer {
  command: string
  args: string[]
  env: Array<{ name: string; value: string }>
}

interface Opened {
  method: string
  sessionId: string
}

interface McpReply {
  id: number
  result: { content: Array<{ type: string; text: string }> }
}

interface Opening {
  tools?: ToolSpec[]
  resume?: string
}

interface FakeOptions {
  attachFrom?: number
}

const LOOK: ToolSpec[] = [{ name: 'look', description: 'Look at something', inputSchema: { type: 'object' } }]

const media: Media = { put: () => ({ hash: '', size: 0, mediaType: '' }), putFile: async () => ({ hash: '', size: 0, mediaType: '' }), path: () => '', data: () => undefined, exclude: () => {}, include: () => {}, inUse: () => () => {} }

const lines = async function* (stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true })
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      yield buffer.slice(0, at)
      buffer = buffer.slice(at + 1)
    }
  }
}

const mcpChild = ({ command, args, env }: StdioServer) => {
  const child = Bun.spawn([command, ...args], { env: { ...process.env, ...Object.fromEntries(env.map(({ name, value }) => [name, value])) }, stdin: 'pipe', stdout: 'pipe' })
  const waiting = new Map<number, (reply: McpReply) => void>()
  let count = 0
  void (async () => {
    for await (const line of lines(child.stdout)) {
      const reply: McpReply = JSON.parse(line)
      waiting.get(reply.id)?.(reply)
    }
  })()
  const request = (method: string, params: Json = {}) =>
    new Promise<McpReply>(resolve => {
      const id = ++count
      waiting.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      void child.stdin.flush()
    })
  return { request, kill: () => child.kill(), hangUp: () => void child.stdin.end(), exited: child.exited }
}

const fakeAgy = ({ attachFrom = 0 }: FakeOptions = {}) => {
  const prompts: Prompt[] = []
  const waiters: Array<(prompt: Prompt) => void> = []
  const opened: Opened[] = []
  const launches: Array<{ agent?: string; cwd?: string }> = []
  const sessionCwds: string[] = []
  const systems: string[] = []
  const servers: Array<ReturnType<typeof mcpChild>> = []
  const closed: number[] = []
  let onRequest: (method: string, params: Json) => Promise<unknown> = async () => ({})
  let onNotify: (method: string, params: Json) => void = () => {}

  const attach = async ([server]: StdioServer[]) => {
    const mcp = mcpChild(server!)
    servers.push(mcp)
    await mcp.request('initialize', { protocolVersion: '2025-06-18' })
    await mcp.request('tools/list')
  }

  const agyProcess = (pid: number): AcpClient => {
    const request = async (method: string, params: Json = {}) => {
      if (method === 'session/new' || method === 'session/resume') {
        const sessionId = String(params.sessionId ?? `agy-session-${pid}`)
        const content = (params.systemPrompt as { content?: Array<{ text?: string }> } | undefined)?.content
        if (content?.[0]?.text) systems.push(content[0].text)
        sessionCwds.push(String(params.cwd ?? ''))
        opened.push({ method, sessionId })
        if (pid >= attachFrom) await attach(params.mcpServers as StdioServer[])
        return { sessionId }
      }
      if (method === 'session/close') {
        prompts.splice(0).forEach(prompt => prompt.reply.reject(new Error('session closed')))
        return {}
      }
      if (method !== 'session/prompt') return {}
      const [block] = params.prompt as Array<{ text: string }>
      const prompt = { text: block!.text, reply: Promise.withResolvers<Json>() }
      prompts.push(prompt)
      waiters.shift()?.(prompt)
      return prompt.reply.promise
    }
    const close = async () => {
      closed.push(pid)
      servers.forEach(server => server.hangUp())
    }
    return { pid, init: { agentCapabilities: { sessionCapabilities: { systemPrompt: {} } } }, request, notify() {}, close }
  }

  let started = 0
  const connect: typeof startAcp = async options => {
    launches.push({ agent: options.agent, cwd: options.cwd })
    onRequest = options.onRequest ?? onRequest
    onNotify = options.onNotify ?? onNotify
    return agyProcess(started++)
  }
  const permissionOptions = [
    { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
    { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
  ]

  return {
    connect,
    opened,
    launches,
    sessionCwds,
    systems,
    closed,
    servers,
    askPermission: (name: string) => onRequest('session/request_permission', { sessionId: opened.at(-1)?.sessionId, toolCall: { name }, options: permissionOptions }),
    emitText: (text: string) => onNotify('session/update', { sessionId: opened.at(-1)?.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } }),
    nextPrompt: () => new Promise<Prompt>(resolve => waiters.push(resolve)),
    callTool: (name: string, input: Json) => servers.at(-1)!.request('tools/call', { name, arguments: input }),
  }
}

const recorder = () => {
  const calls: AppCall[] = []
  const callsAtPause: number[] = []
  const paused = Promise.withResolvers<void>()
  const usage: Partial<Usage>[] = []
  const finishes: (StopReason | undefined)[] = []
  const called = Promise.withResolvers<AppCall>()
  const finished = Promise.withResolvers<void>()
  const failed = Promise.withResolvers<unknown>()
  const texts: string[] = []
  const exits: Error[] = []
  const exitOptions: Array<AppExitOptions | undefined> = []
  const failedErrors: unknown[] = []
  const exited = Promise.withResolvers<void>()
  const output: AppOutput = {
    text: text => void texts.push(text),
    thinking() {},
    call: call => {
      calls.push(call)
      called.resolve(call)
    },
    usage: reported => void usage.push(reported),
    context() {},
    pause: () => {
      callsAtPause.push(calls.length)
      paused.resolve()
    },
    finish: stopReason => {
      finishes.push(stopReason)
      finished.resolve()
    },
    fail: error => {
      failedErrors.push(error)
      failed.resolve(error)
    },
    exit: (error, options) => {
      exits.push(error)
      exitOptions.push(options)
      exited.resolve()
    },
  }
  return { output, texts, calls, callsAtPause, usage, finishes, called: called.promise, paused: paused.promise, finished: finished.promise, failed: failed.promise, failedErrors, exits, exitOptions, exited: exited.promise }
}

let workspace: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'sand-agy-session-'))
})

afterEach(() => rm(workspace, { recursive: true, force: true }))

const open = (agy: ReturnType<typeof fakeAgy>, seen: ReturnType<typeof recorder>, { tools = LOOK, resume }: Opening = {}) =>
  openSession({ model: 'gemini-test', system: '', tools, cwd: '/work', persist: false }, seen.output, { media, workspace, report() {}, connect: agy.connect }, resume)

test('a session without advertised models must accept the requested model before it can answer', async () => {
  const setup = { model: 'gemini-test', system: '', tools: [], cwd: workspace, persist: false }
  const closed: unknown[] = []
  const connect: typeof startAcp = async () => ({
    pid: 1,
    init: {},
    async request(method, params = {}) {
      if (method === 'session/new') return { sessionId: 'cold' }
      if (method === 'session/set_model') throw new Error(`Unavailable: ${params.modelId}`)
      if (method === 'session/close') closed.push(params.sessionId)
      return {}
    },
    notify() {},
    async close() {},
  })
  await expect(openSession(setup, recorder().output, { media, workspace, report() {}, connect })).rejects.toThrow('Unavailable: gemini-test')
  expect(closed).toEqual(['cold'])
})

test('agy opens and resumes with a single prompt in the supported ACP field', async () => {
  expect(acpArgs({ agent: SESSION_AGENT })).toContain('--include-default-customizations=false')
  const system = 'GLOBAL_SAND_ONLY\nREPO_SCOPED_ONLY'
  const setup = { model: 'gemini-test', system, tools: [], cwd: workspace, persist: true }
  for (const capabilities of [{ sessionCapabilities: { systemPrompt: {} } }, { _meta: { antigravity: { systemPrompt: { append: true } } } }]) {
    const calls: Array<{ method: string; params: Json }> = []
    const connect: typeof startAcp = async () => ({
      pid: 1,
      init: { agentCapabilities: capabilities },
      async request(method, params = {}) {
        if (method === 'session/new' || method === 'session/resume') calls.push({ method, params })
        return { sessionId: 'saved' }
      },
      notify() {},
      async close() {},
    })
    for (const resume of [undefined, 'saved']) {
      const session = await openSession(setup, recorder().output, { media, workspace, report() {}, connect }, resume)
      await session.close()
    }
    expect(calls.map(call => call.method)).toEqual(['session/new', 'session/resume'])
    for (const { params } of calls) {
      if (capabilities.sessionCapabilities) expect(params.systemPrompt).toEqual({ mode: 'append', content: [{ type: 'text', text: system }] })
      else expect(params._meta).toEqual({ antigravity: { systemPrompt: { append: system } } })
      expect(JSON.stringify(params).match(/GLOBAL_SAND_ONLY/g)).toHaveLength(1)
    }
  }
})

test('a sand tool call gets its answer and the prompt’s reply ends the step with its usage; agy takes no second prompt mid-turn', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const first = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Look at the sky' }])
  const opening = await first
  const toolReply = agy.callTool('mcp_sand_look', { at: 'sky' })
  const call = await seen.called

  expect(session.steer).toBeUndefined()
  session.answer(call.id, { type: 'tool_result', callId: call.id, content: [{ type: 'text', text: 'Clear and blue' }] })
  expect(await toolReply).toMatchObject({ result: { content: [{ type: 'text', text: 'Clear and blue' }] } })
  expect(seen.finishes).toEqual([])

  opening.reply.resolve({ stopReason: 'max_tokens', usage: { inputTokens: 20, outputTokens: 7, cachedReadTokens: 90 } })
  await seen.finished

  expect(seen.finishes).toEqual(['max_tokens'])
  expect(seen.usage).toEqual([{ input: 20, output: 7, cacheRead: 90, cacheWrite: 0 }])
  await session.close()
})

const failureFor = async (message: string) => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)
  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Hi' }])
  const prompt = await next
  prompt.reply.reject(new Error(message))
  const error = await seen.failed
  await session.close()
  return error
}

test('agy failing a prompt on a busy server is provider trouble that sand retries, and a refusal is a plain failure', async () => {
  const busy = await failureFor('generating and executing: transport error (Unavailable, HTTP 503): The model is overloaded. Please try again later.')
  const refused = await failureFor('generating and executing: transport error (InvalidArgument, HTTP 400): Request contains an invalid argument.')

  expect(busy).toBeInstanceOf(ProviderTrouble)
  expect(refused).toBeInstanceOf(Error)
  expect(refused).not.toBeInstanceOf(ProviderTrouble)
})

test('agy may run sand’s tools, but its own built-in tools are refused and the turn fails naming the tool', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen, { tools: [{ name: 'read', description: 'Read a file', inputSchema: { type: 'object' } }] })
  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Read the notes outside the workspace' }])
  const prompt = await next

  expect(await agy.askPermission('mcp_sand_read')).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
  expect(await agy.askPermission('read_file')).toEqual({ outcome: { outcome: 'selected', optionId: 'deny' } })
  prompt.reply.resolve({ stopReason: 'end_turn' })

  expect(String(await seen.failed)).toContain('read_file')
  expect(seen.finishes).toEqual([])
  await session.close()
})

test('agy may load sand’s tools through its MCP tool caller without ending the turn', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen, { tools: [{ name: 'read', description: 'Read a file', inputSchema: { type: 'object' } }] })
  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Read the notes' }])
  const prompt = await next

  expect(await agy.askPermission('call_mcp_tool')).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } })
  prompt.reply.resolve({ stopReason: 'end_turn' })

  await seen.finished
  expect(seen.finishes).toEqual(['end_turn'])
  await session.close()
})

test('sand tool calls agy makes together reach sand as one batch, with one pause after the last', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const opening = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Look everywhere' }])
  await opening
  const places = ['sky', 'sea', 'hills']
  const replies = places.map(at => agy.callTool('mcp_sand_look', { at }))
  await seen.paused

  expect(seen.callsAtPause).toEqual([places.length])
  seen.calls.forEach(call => session.answer(call.id, { type: 'tool_result', callId: call.id, content: [{ type: 'text', text: `Saw ${String(call.input.at)}` }] }))
  expect((await Promise.all(replies)).flatMap(reply => reply.result.content.map(block => block.text)).sort()).toEqual(['Saw hills', 'Saw sea', 'Saw sky'])
  await session.close()
})

test('a session agy resumes without sand’s tools is resumed again in a fresh agy, whose tools work, and every tool server exits once the session closes', async () => {
  const agy = fakeAgy({ attachFrom: 1 })
  const seen = recorder()
  const session = await open(agy, seen, { resume: 'saved-session' })

  expect(agy.opened).toEqual([
    { method: 'session/resume', sessionId: 'saved-session' },
    { method: 'session/resume', sessionId: 'saved-session' },
  ])
  expect(agy.closed).toEqual([0])
  expect(session.pid).toBe(1)

  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Look at the sky' }])
  const prompt = await next
  const reply = agy.callTool('mcp_sand_look', { at: 'sky' })
  const call = await seen.called
  session.answer(call.id, { type: 'tool_result', callId: call.id, content: [{ type: 'text', text: 'Clear' }] })
  expect((await reply).result.content).toEqual([{ type: 'text', text: 'Clear' }])
  prompt.reply.resolve({ stopReason: 'end_turn' })
  await seen.finished

  await session.close()
  await Promise.all(agy.servers.map(server => server.exited))
  expect(seen.exits).toEqual([])
})

test('agy that never loads sand’s tools fails the open instead of running without them, and leaves no agy running', async () => {
  const agy = fakeAgy({ attachFrom: Infinity })
  const seen = recorder()

  await expect(open(agy, seen)).rejects.toThrow("without sand's tools")
  expect(agy.opened.length).toBeGreaterThan(1)
  expect(agy.closed).toEqual(agy.opened.map((_, pid) => pid))
})

test('when sand’s tool server dies under a running agy, sand closes that agy and reports a resumable exit without emitting a prompt failure', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Working' }])
  await next

  agy.servers[0]!.kill()
  await seen.exited

  expect(agy.closed).toEqual([0])
  expect(seen.exits).toHaveLength(1)
  expect(seen.exitOptions).toEqual([{ resumable: true }])
  expect(seen.failedErrors).toEqual([])
  await session.close()
})

test('appended system prompt includes compact argument shapes for active sand tools and skips unfound deferred tools', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const tools: ToolSpec[] = [
    {
      name: 'edit',
      description: 'Edit files',
      inputSchema: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } },
              required: ['path', 'old_string', 'new_string'],
            },
          },
          path: { type: 'string' },
        },
      },
    },
    {
      name: 'plan',
      description: 'Manage plan',
      inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['get', 'set'] } }, required: ['action'] },
      deferred: { found: true },
    },
    {
      name: 'secret_tool',
      description: 'Hidden until found',
      inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] },
      deferred: { found: false },
    },
  ]
  const session = await open(agy, seen, { tools })
  const system = agy.systems[0] ?? ''
  expect(system).toContain('- edit: { edits?: [{ path, old_string, new_string, replace_all? }], path? }')
  expect(system).toContain('- plan: { action: "get"|"set" }')
  expect(system).not.toContain('secret_tool')
  await session.close()
})

test('normal sessions run with the sand agent definition from workspace while keeping setup.cwd for the session', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const agentFile = await Bun.file(join(workspace, '.agents', 'agents', `${SESSION_AGENT}.md`)).text()
  expect(agentFile).toContain(`name: ${SESSION_AGENT}`)
  expect(agentFile).toContain('excludeDefaultComponents: true')
  expect(agentFile).toContain('tools: []')
  expect(agy.launches).toEqual([{ agent: SESSION_AGENT, cwd: workspace }])
  expect(agy.sessionCwds).toEqual(['/work'])
  expect(agy.systems[0]).toContain('ServerName "sand"')
  await session.close()
})

test('inline NOT_FOUND (code 404) warning text closes the link as a resumable exit instead of ending the turn', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Keep going' }])
  const prompt = await next
  agy.emitText('\n⚠ NOT_FOUND (code 404): Requested entity was not found.\n')
  prompt.reply.resolve({ stopReason: 'end_turn' })

  await seen.exited
  expect(agy.closed).toEqual([0])
  expect(seen.texts).toEqual([])
  expect(seen.finishes).toEqual([])
  expect(seen.exits).toHaveLength(1)
  expect(seen.exits[0]!.message).toContain('NOT_FOUND (code 404)')
  expect(seen.exitOptions).toEqual([{ resumable: true }])
  await session.close()
})

test('RPC NOT_FOUND (code 404) rejection closes the link as a resumable exit instead of failing the turn', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Keep going' }])
  const prompt = await next
  prompt.reply.reject(new Error('NOT_FOUND (code 404): Requested entity was not found.'))

  await seen.exited
  expect(agy.closed).toEqual([0])
  expect(seen.failedErrors).toEqual([])
  expect(seen.exits).toHaveLength(1)
  expect(seen.exitOptions).toEqual([{ resumable: true }])
  await session.close()
})

test('a split executor failure rejects an aside even when ACP reports end_turn', async () => {
  const agy = fakeAgy({ attachFrom: Infinity })
  const session = await open(agy, recorder(), { tools: [] })
  try {
    const next = agy.nextPrompt()
    const reply = session.aside!({ messages: [], question: 'What next?' })
    const prompt = await next
    agy.emitText('\n')
    agy.emitText('⚠ failed to construct executor: ')
    agy.emitText('plan model not specified; you must specify a valid model\n')
    prompt.reply.resolve({ stopReason: 'end_turn' })
    await expect(reply).rejects.toThrow('failed to construct executor: plan model not specified')
  } finally {
    await session.close()
  }
})

test('other inline agy warning banners classify as failures instead of completing the turn as assistant text', async () => {
  const runInline = async (...chunks: string[]) => {
    const agy = fakeAgy()
    const seen = recorder()
    const session = await open(agy, seen)
    const next = agy.nextPrompt()
    session.send([{ type: 'text', text: 'Hi' }])
    const prompt = await next
    for (const chunk of chunks) agy.emitText(chunk)
    prompt.reply.resolve({ stopReason: 'end_turn' })
    const error = await seen.failed
    expect(seen.finishes).toEqual([])
    expect(seen.texts).toEqual([])
    await session.close()
    return error
  }

  const quota = await runInline('\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h.\n')
  const busy = await runInline('\n⚠ UNAVAILABLE (code 503): The model is overloaded.\n')
  const invalid = await runInline('\n⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.\n')

  const executor = await runInline('\n', '⚠', ' failed to construct executor: ', 'missing model')
  expect(executor).toEqual(new Error('failed to construct executor: missing model'))
  expect(quota).toBeInstanceOf(UsageLimited)
  expect(busy).toBeInstanceOf(ProviderTrouble)
  expect(invalid).toBeInstanceOf(Error)
  expect(invalid).not.toBeInstanceOf(ProviderTrouble)
})

test.each([
  'The log showed:\n⚠ NOT_FOUND (code 404): Requested entity was not found.\n',
  '⚠ Back up your files first.',
  '\n⚠ Back up your files first.',
  '⚠ Failed to save the file.',
  '⚠️ Error: invalid input.',
  '⚠️ Beware of HTTP 404 responses on this route.',
  '⚠ failed to construct executor: missing model',
  '\n⚠️ Beware of HTTP 404 responses on this route.',
])('assistant prose stays intact: %s', async reply => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)

  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'What happened?' }])
  const prompt = await next
  try {
    agy.emitText(reply)
    if (!reply.startsWith('\n')) expect(seen.texts).toEqual([reply])
    prompt.reply.resolve({ stopReason: 'end_turn' })
    await Promise.race([seen.finished, seen.failed, seen.exited])
    expect(seen.finishes).toEqual(['end_turn'])
    expect(seen.texts).toEqual([reply])
    expect(seen.exits).toEqual([])
  } finally {
    await session.close()
  }
})

test('after normal text starts even warning-shaped chunks stream before the reply finishes', async () => {
  const agy = fakeAgy()
  const seen = recorder()
  const session = await open(agy, seen)
  const next = agy.nextPrompt()
  session.send([{ type: 'text', text: 'Explain the warning' }])
  const prompt = await next
  const chunks = ['Example:', '\n', '⚠ NOT_FOUND (code 404)', '\n']
  for (const chunk of chunks) agy.emitText(chunk)
  expect(seen.texts).toEqual(chunks)
  prompt.reply.resolve({ stopReason: 'end_turn' })
  await seen.finished
  await session.close()
})
