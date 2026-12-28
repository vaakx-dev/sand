import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { agentEndpoint } from '../src/http/endpoint'
import { startAgents } from './agents'

async function checkPrompts(client: Client) {
  async function call(name: string, input: Record<string, unknown>) {
    const { content, isError } = await client.callTool({ name, arguments: input })
    const [first] = content
    if (first?.type !== 'text') throw new Error(`${name} answered without text`)
    if (isError) throw new Error(first.text)
    return first.text
  }

  const created = await call('agent_create', { role: 'thread', model: 'fake/m', prompt: 'Start the report', notify: false })
  const agentId = /^Created agent (\S+)/.exec(created)?.[1]
  expect(agentId).toBeTruthy()
  expect(await call('agent_wait', { agentId })).toContain('Started')
  await call('agent_send', { agentId, prompt: 'Finish the report', notify: false })
  expect(await call('agent_wait', { agentId })).toContain('Finished')
  const history = await call('history_read', { thread: agentId })
  expect(history).toContain('Start the report')
  expect(history).toContain('Finish the report')
  expect(await call('history_read', { thread: agentId, view: 'requests' })).toBe('No items')
}

test('paired MCP messages appear in history but not human requests', async () => {
  const { sand, tools } = await startAgents()
  const fetch = agentEndpoint(
    () => ({ caller: { device: 'worker', kind: 'agent' }, name: 'Worker', access: 'operate' }),
    caller => work => work(sand.askAs(caller)),
    tools,
  )
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch })
  const client = new Client({ name: 'test', version: '1.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(server.url, { requestInit: { headers: { authorization: 'Bearer worker-token' } } }))
    await checkPrompts(client)
  } finally {
    await client.close()
    await server.stop()
    await sand.stop()
  }
})

test('stdio MCP messages appear in history but not human requests', async () => {
  const client = new Client({ name: 'test', version: '1.0.0' })
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(import.meta.dir, 'agents.ts')] }))
    await checkPrompts(client)
  } finally {
    await client.close()
  }
})
