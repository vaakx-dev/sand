import { agentNotify, type AgentNotify } from '@sand/agents/contract'
import { startSand, type Sand } from '@sand/harness'
import type { McpToolContext } from '@sand/mcp-server/contract'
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

type Actor = NonNullable<McpToolContext['actor']>

function runWith(instance: Sand, name: string, input: Record<string, unknown>, actor?: Actor) {
  const tool = threadTools.find(each => each.name === name)
  if (!tool) throw new Error(`No tool ${name}`)
  const call = actor ? instance.askAs({ device: 'sand', kind: 'agent', actor }) : instance.ask
  return tool.run(tool.input.parse(input), { call, here: instance.home, actor })
}

function run(name: string, input: Record<string, unknown>) {
  return runWith(sand, name, input)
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

test('normalizes notify on create and send and emits agentNotify only when targets are present', async () => {
  const replies = Array.from({ length: 8 }, (_, index) => [{ type: 'text' as const, text: `reply ${index}` }])
  const local = await startSand([{ id: 'fake', models: ['m'], replies }], {
    plugins: ['core/agents', 'agent/mcp-server', 'agent/threads-mcp'],
  })
  try {
    const notifications: AgentNotify[] = []
    local.app.on(agentNotify, registration => {
      notifications.push(registration)
    })

    const callerOut = String(await runWith(local, 'agent', { action: 'create', role: 'bot', name: 'Lead', model: 'fake/m' }))
    const [, callerId = ''] = /^Created agent (\S+) \[bot\]/.exec(callerOut) ?? []
    expect(callerId).toBeTruthy()
    const caller: Actor = { owner: 'thread', id: callerId }

    const createChild = async (name: string, notify?: boolean | string | string[], clientRequestId?: string) => {
      const out = String(
        await runWith(
          local,
          'agent',
          {
            action: 'create',
            role: 'sub',
            name,
            model: 'fake/m',
            prompt: `work for ${name}`,
            ...(notify !== undefined && { notify }),
            ...(clientRequestId && { clientRequestId }),
          },
          caller,
        ),
      )
      const [, id = ''] = /^Created agent (\S+) \[sub\]/.exec(out) ?? []
      await runWith(local, 'agent', { action: 'wait', agentId: id }, caller)
      return id
    }

    const childTrue = await createChild('NotifyTrue', true, 'req-create-true')
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({ requestId: 'req-create-true', thread: childTrue, targets: [callerId] })
    expect(notifications[0]?.turn).toBeTruthy()

    await createChild('NotifyOmitted')
    await createChild('NotifyFalse', false)
    expect(notifications).toHaveLength(1)

    const sendAndWait = async (notify?: boolean | string | string[], clientRequestId?: string) => {
      await runWith(
        local,
        'agent',
        {
          action: 'send',
          agentId: childTrue,
          prompt: 'follow up',
          ...(notify !== undefined && { notify }),
          ...(clientRequestId && { clientRequestId }),
        },
        caller,
      )
      await runWith(local, 'agent', { action: 'wait', agentId: childTrue }, caller)
    }

    await sendAndWait('target-a', 'req-send-string')
    expect(notifications).toHaveLength(2)
    expect(notifications[1]).toMatchObject({ requestId: 'req-send-string', thread: childTrue, targets: ['target-a'] })
    expect(notifications[1]?.turn).toBeTruthy()

    await sendAndWait(['target-a', 'target-b', 'target-a'], 'req-send-array')
    expect(notifications).toHaveLength(3)
    expect(notifications[2]).toMatchObject({ requestId: 'req-send-array', thread: childTrue, targets: ['target-a', 'target-b'] })

    await sendAndWait(true, 'req-send-true')
    expect(notifications).toHaveLength(4)
    expect(notifications[3]).toMatchObject({ requestId: 'req-send-true', thread: childTrue, targets: [callerId] })

    await sendAndWait(false)
    await sendAndWait(undefined)
    expect(notifications).toHaveLength(4)
  } finally {
    await local.stop()
  }
})
