import { startSand, type Sand } from '@sand/harness'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { threadTools } from '../src/tools'

let sand: Sand

beforeAll(async () => {
  sand = await startSand(
    [
      {
        id: 'fake',
        models: ['m'],
        replies: [[{ type: 'text', text: 'pong' }], [{ type: 'text', text: 'second reply' }]],
      },
    ],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/threads-mcp'] },
  )
})

afterAll(() => sand.stop())

function run(name: string, input: Record<string, unknown>) {
  const tool = threadTools.find(each => each.name === name)
  if (!tool) throw new Error(`No tool ${name}`)
  return tool.run(tool.input.parse(input), { call: sand.ask, here: sand.home })
}

test('unified agent tool creates, sends, waits, lists, updates role, stops, deletes and reads history', async () => {
  const created = String(
    await run('agent', {
      action: 'create',
      role: 'thread',
      name: 'Ping',
      model: 'fake/m',
      prompt: 'ping',
      clientRequestId: 'once',
    }),
  )
  const [, agentId = ''] = /^Created agent (\S+) \[thread\] "Ping":/.exec(created) ?? []
  expect(agentId).toBeTruthy()
  expect(created).toContain(`Agent ${agentId} started turn `)
  expect(created).toContain(`[Ping](thread:${agentId})`)

  const waited = String(await run('agent', { action: 'wait', agentId }))
  expect(waited).toBe(`Agent ${agentId} is idle.\n\npong`)

  const history = String(await run('history_read', { thread: agentId }))
  expect(history).toMatch(/^#\d+ user [^\n]+\nping\n\n#\d+ assistant [^\n]+\npong$/)

  const listed = String(await run('agent', { action: 'list', role: 'thread' }))
  expect(listed).toContain(`- ${agentId} [thread] "Ping": idle`)
  expect(await run('agent', { action: 'list', role: 'project' })).toBe('No agents.')

  const promoted = String(
    await run('agent', {
      action: 'update',
      agentId,
      role: 'bot',
      name: 'Helper',
      budget: 25,
    }),
  )
  expect(promoted).toContain(`Updated agent ${agentId} [bot] "Helper": idle`)
  expect(promoted).toContain('spent $0.00 of $25.00')

  const sent = String(await run('agent', { action: 'send', agentId, prompt: 'again' }))
  expect(sent).toStartWith(`Agent ${agentId} started turn `)
  expect(await run('agent', { action: 'wait', agentId })).toBe(`Agent ${agentId} is idle.\n\nsecond reply`)

  expect(await run('agent', { action: 'stop', agentId })).toBe(`Agent ${agentId} had no running turn.`)
  expect(await run('agent', { action: 'delete', agentId })).toBe(`Deleted agent ${agentId}.`)
  expect(await run('agent', { action: 'list' })).toBe('No agents.')
})
