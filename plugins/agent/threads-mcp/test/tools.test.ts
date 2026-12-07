import { agentNotify, agentWait, type AgentNotify } from '@sand/agents/contract'
import { startSand, type Sand } from '@sand/harness'
import type { McpToolContext } from '@sand/mcp-server/contract'
import { orchestrator, type Orchestrator } from '@sand/orchestrator/contract'
import { messagedNote } from '@sand/tools/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createThreadTools, threadTools } from '../src/tools'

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
      notify: false,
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

  const sent = String(await run('agent', { action: 'send', agentId, prompt: 'again', notify: false }))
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
    const caller: Actor = { id: callerId }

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

    await expect(createChild('NotifyOmitted')).rejects.toThrow('notify is required when sending a prompt')
    expect(String(await runWith(local, 'agent', { action: 'list' }, caller))).not.toContain('NotifyOmitted')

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
    await expect(sendAndWait(undefined)).rejects.toThrow('notify is required when sending a prompt')
    expect(notifications).toHaveLength(4)
  } finally {
    await local.stop()
  }
})

test('agent wait has no default timeout, supports explicit timeoutSeconds, and passes infinite transport timeout', async () => {
  const local = await startSand(
    [
      { id: 'slow', models: ['m'], replies: [[{ type: 'wait', ms: 120 }, { type: 'text', text: 'slow reply' }]] },
      { id: 'held', models: ['m'], replies: [[{ type: 'hold' }]] },
    ],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/threads-mcp'] },
  )
  try {
    const slowOut = String(await runWith(local, 'agent', { action: 'create', role: 'thread', name: 'Slow', model: 'slow/m', prompt: 'go', notify: false }))
    const [, slowId = ''] = /^Created agent (\S+) \[thread\]/.exec(slowOut) ?? []

    const tool = threadTools.find(each => each.name === 'agent')!
    const callOptions: Array<{ timeout?: number } | undefined> = []
    const trackedCall: McpToolContext['call'] = (request, body, options) => {
      if (request.id === agentWait.id) callOptions.push(options)
      return local.ask(request, body)
    }

    const waited = String(await tool.run(tool.input.parse({ action: 'wait', agentId: slowId }), { call: trackedCall, here: local.home }))
    expect(waited).toBe(`Agent ${slowId} is idle.\n\nslow reply`)
    expect(callOptions).toEqual([{ timeout: Infinity }])

    const heldOut = String(await runWith(local, 'agent', { action: 'create', role: 'thread', name: 'Held', model: 'held/m', prompt: 'stay', notify: false }))
    const [, heldId = ''] = /^Created agent (\S+) \[thread\]/.exec(heldOut) ?? []

    const timedOut = String(await runWith(local, 'agent', { action: 'wait', agentId: heldId, timeoutSeconds: 1 }))
    expect(timedOut).toBe(`Agent ${heldId} is still working.`)
  } finally {
    await local.stop()
  }
})

test('agent wait supports multi-target any/all modes, already-settled targets, deduplication, and releases duringWait', async () => {
  const local = await startSand(
    [
      { id: 'lead', models: ['m'], replies: [[{ type: 'text', text: 'lead ack' }], [{ type: 'text', text: 'lead ack 2' }]] },
      { id: 'fast', models: ['m'], replies: [[{ type: 'wait', ms: 20 }, { type: 'text', text: 'fast done' }]] },
      { id: 'slow', models: ['m'], replies: [[{ type: 'wait', ms: 200 }, { type: 'text', text: 'slow done' }]] },
      { id: 'ready', models: ['m'], replies: [[{ type: 'text', text: 'already done' }]] },
      { id: 'mid', models: ['m'], replies: [[{ type: 'wait', ms: 80 }, { type: 'text', text: 'mid done' }]] },
    ],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/threads-mcp'] },
  )
  try {
    const leadOut = String(await runWith(local, 'agent', { action: 'create', role: 'bot', name: 'Lead', model: 'lead/m' }))
    const [, leadId = ''] = /^Created agent (\S+) \[bot\]/.exec(leadOut) ?? []
    const caller: Actor = { id: leadId }

    const realOrchestrator = local.app.get(orchestrator)!
    const activeWaits = new Set<string>()
    const enteredWaits: string[] = []
    const trackedOrchestrator: Orchestrator = {
      ...realOrchestrator,
      async duringWait(by, thread, work) {
        activeWaits.add(thread)
        enteredWaits.push(thread)
        try {
          return await realOrchestrator.duringWait(by, thread, work)
        } finally {
          activeWaits.delete(thread)
        }
      },
    }
    const agentWithOrch = createThreadTools(() => trackedOrchestrator).find(each => each.name === 'agent')!
    const callAsCaller = local.askAs({ device: 'sand', kind: 'agent', actor: caller })

    const createSub = async (name: string, model: string) => {
      const out = String(
        await runWith(local, 'agent', { action: 'create', role: 'sub', name, model, prompt: `work ${name}`, notify: true }, caller),
      )
      const [, id = ''] = /^Created agent (\S+) \[sub\]/.exec(out) ?? []
      return id
    }

    const slowId = await createSub('Slow', 'slow/m')
    const fastId = await createSub('Fast', 'fast/m')

    const anyResult = String(
      await agentWithOrch.run(agentWithOrch.input.parse({ action: 'wait', agentIds: [slowId, fastId], mode: 'any' }), {
        call: callAsCaller,
        here: local.home,
        actor: caller,
      }),
    )
    expect(anyResult).toBe(`Agent ${fastId} is idle.\n\nfast done\n\nAgent ${slowId} is still working.`)
    expect(enteredWaits).toEqual([slowId, fastId])
    expect(activeWaits.size).toBe(0)

    const slowFinished = String(await runWith(local, 'agent', { action: 'wait', agentId: slowId }, caller))
    expect(slowFinished).toBe(`Agent ${slowId} is idle.\n\nslow done`)

    const readyId = await createSub('Ready', 'ready/m')
    await runWith(local, 'agent', { action: 'wait', agentId: readyId }, caller)
    const midId = await createSub('Mid', 'mid/m')

    const immediateAny = String(
      await agentWithOrch.run(agentWithOrch.input.parse({ action: 'wait', agentIds: [midId, readyId], mode: 'any' }), {
        call: callAsCaller,
        here: local.home,
        actor: caller,
      }),
    )
    expect(immediateAny).toBe(`Agent ${readyId} is idle.\n\nalready done\n\nAgent ${midId} is still working.`)
    expect(activeWaits.size).toBe(0)

    const waitedIds: string[] = []
    const countedCall: McpToolContext['call'] = (request, body) => {
      if (request.id === agentWait.id) waitedIds.push((body as { agentId: string }).agentId)
      return callAsCaller(request, body)
    }

    const allResult = String(
      await agentWithOrch.run(agentWithOrch.input.parse({ action: 'wait', agentId: readyId, agentIds: [readyId, midId, midId] }), {
        call: countedCall,
        here: local.home,
        actor: caller,
      }),
    )
    expect(waitedIds).toEqual([readyId, midId])
    expect(allResult).toBe(`Agent ${readyId} is idle.\n\nalready done\n\nAgent ${midId} is idle.\n\nmid done`)
    expect(activeWaits.size).toBe(0)
  } finally {
    await local.stop()
  }
})

test('agent wait cleans up cleanly on signal abort and messaged interrupt', async () => {
  const local = await startSand(
    [{ id: 'held', models: ['m'], replies: [[{ type: 'hold' }], [{ type: 'hold' }]] }],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/threads-mcp'] },
  )
  try {
    const out1 = String(await runWith(local, 'agent', { action: 'create', role: 'thread', name: 'Held1', model: 'held/m', prompt: 'stay', notify: false }))
    const [, id1 = ''] = /^Created agent (\S+) \[thread\]/.exec(out1) ?? []
    const out2 = String(await runWith(local, 'agent', { action: 'create', role: 'thread', name: 'Held2', model: 'held/m', prompt: 'stay', notify: false }))
    const [, id2 = ''] = /^Created agent (\S+) \[thread\]/.exec(out2) ?? []

    const tool = threadTools.find(each => each.name === 'agent')!

    const controller = new AbortController()
    setTimeout(() => controller.abort(new Error('cancelled by test')), 25)
    await expect(
      tool.run(tool.input.parse({ action: 'wait', agentIds: [id1, id2] }), {
        call: local.ask,
        here: local.home,
        signal: controller.signal,
      }),
    ).rejects.toThrow('cancelled by test')

    const messaged = new AbortController()
    setTimeout(() => messaged.abort(), 25)
    const interrupted = String(
      await tool.run(tool.input.parse({ action: 'wait', agentIds: [id1, id2] }), {
        call: local.ask,
        here: local.home,
        messaged: messaged.signal,
      }),
    )
    expect(interrupted).toBe(`Agent ${id1} is still working.\n\nAgent ${id2} is still working.\n${messagedNote}`)
  } finally {
    await local.stop()
  }
})
