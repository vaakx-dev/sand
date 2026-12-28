import { agentCreate, agentGet, agentNotify, agentWait, type AgentNotify } from '@sand/agents/contract'
import { startSand, type Sand } from '@sand/harness'
import type { McpToolContext } from '@sand/mcp-server/contract'
import { pickSet } from '@sand/model/contract'
import { orchestrator, type Orchestrator } from '@sand/orchestrator/contract'
import { messagedNote, tools } from '@sand/tools/contract'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { WAIT_REPLY_LIMIT, waitText } from '../src/threads/text'
import { agentDeleteTool, createThreadTools, threadTools } from '../src/threads/tools'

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
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/builtin-tools'] },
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

test('threads and bots can create agents while subagents can inspect and message existing agents', async () => {
  const registry = sand.app.get(tools)!
  const names = (id: string) => registry.specs([], sand.sessions.require(id)).map(spec => spec.name)
  const thread = sand.agents.create({ role: 'thread', name: 'Planning' })
  const bot = sand.agents.create({ role: 'bot', name: 'Lead' })
  const sub = sand.agents.create({ role: 'sub', parent: bot.id, name: 'Review' })
  try {
    expect(names(thread.id)).toContain('agent_create')
    expect(names(bot.id)).toContain('agent_create')
    const available = names(sub.id)
    expect(available).toContain('agent_get')
    expect(available).toContain('agent_send')
    expect(available).not.toContain('agent_create')
  } finally {
    await sand.agents.remove(sub.id)
    await sand.agents.remove(bot.id)
    await sand.agents.remove(thread.id)
  }
})

test('agent creation needs a role and both name inputs report the exact excess', () => {
  expect(() => run('agent_create', {})).toThrow(/Required.*thread, bot, or sub/)
  const name = 'a'.repeat(63)
  expect(() => run('agent_create', { role: 'thread', name })).toThrow(/63 characters.*60.*trim 3/)
  expect(() => run('agent_update', { name })).toThrow(/63 characters.*60.*trim 3/)
})

test('subagents run with job defaults unless creation overrides them', async () => {
  const local = await startSand(
    [
      { id: 'main', models: ['m'], replies: [] },
      { id: 'custom', models: ['m'], replies: [[{ type: 'text', text: 'override' }]] },
      { id: 'build', models: ['m'], replies: [[{ type: 'text', text: 'built' }], [{ type: 'text', text: 'fallback' }]] },
      { id: 'check', models: ['m'], replies: [[{ type: 'text', text: 'checked' }]] },
    ],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/builtin-tools'] },
  )
  try {
    await local.ask(pickSet, { use: 'default', model: 'main/m' })
    await local.ask(pickSet, { use: 'subagent', model: 'build/m' })
    const lead = await local.ask(agentCreate, { role: 'bot', model: 'custom/m' })
    const actor = { id: lead.id }

    async function delegate(options: Record<string, string>) {
      const created = await runWith(local, 'agent_create', { role: 'sub', prompt: 'Inspect the build', notify: false, ...options }, actor)
      const [, agentId = ''] = /^Created agent (\S+) \[sub\]/.exec(String(created)) ?? []
      return runWith(local, 'agent_wait', { agentId }, actor)
    }
    expect(await delegate({})).toContain('built')
    expect(await delegate({ purpose: 'reviewer' })).toContain('fallback')
    await local.ask(pickSet, { use: 'reviewer', model: 'check/m' })
    expect(await delegate({ purpose: 'reviewer' })).toContain('checked')
    expect(await delegate({ purpose: 'reviewer', model: 'custom/m' })).toContain('override')
    expect(await local.ask(agentGet, { agentId: lead.id })).toMatchObject({ model: 'custom/m' })
  } finally {
    await local.stop()
  }
})

test('split agent tools create, get, search, send, wait, update, stop, delete, and read history', async () => {
  const created = String(
    await run('agent_create', {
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

  const waited = String(await run('agent_wait', { agentId }))
  expect(waited).toBe(`Agent ${agentId} is idle.\n\npong`)

  const details = String(await run('agent_get', { agentId }))
  expect(details).toContain(`${agentId} [thread] "Ping": idle`)
  expect(await runWith(sand, 'agent_get', {}, { id: agentId })).toBe(details)
  expect(await runWith(sand, 'agent_get', { agentId: '' }, { id: agentId })).toBe(details)
  await expect(run('agent_get', {})).rejects.toThrow('agentId')
  expect(details).toContain('model: fake/m')
  expect(details).toContain('spend: spent $0.00')

  const history = String(await run('history_read', { thread: agentId }))
  expect(history).toMatch(/^#\d+ user [^\n]+\nping\n\n#\d+ assistant [^\n]+\npong$/)

  const listed = String(await run('agent_search', { role: 'thread', query: 'ping' }))
  expect(listed).toContain(`- ${agentId} [thread] "Ping": idle`)
  expect(await run('agent_search', { role: 'bot' })).toBe('No agents.')

  const promoted = String(
    await run('agent_update', {
      agentId,
      role: 'bot',
      name: 'Helper',
      budget: 25,
    }),
  )
  expect(promoted).toContain(`Updated agent ${agentId} [bot] "Helper": idle`)
  expect(promoted).toContain('spent $0.00 of $25.00')

  const sent = String(await run('agent_send', { agentId, prompt: 'again', notify: false }))
  expect(sent).toStartWith(`Agent ${agentId} started turn `)
  expect(await run('agent_wait', { agentId })).toBe(`Agent ${agentId} is idle.\n\nsecond reply`)

  expect(agentDeleteTool.act?.({ agentId })).toEqual({ effect: 'delete', uses: 'agents' })
  expect(await run('agent_stop', { agentId })).toBe(`Agent ${agentId} had no running turn.`)
  expect(await run('agent_delete', { agentId })).toBe(`Deleted agent ${agentId}.`)
  expect(await run('agent_get', { agentId })).toBe(`No agent ${agentId}.`)
  expect(await run('agent_search', {})).toBe('No agents.')
})

test('agent_search paginates newest-first with cursor, status, and updatedAfter filters, and agent_wait caps huge replies', async () => {
  const firstOut = String(await run('agent_create', { role: 'bot', name: 'Alpha', model: 'fake/m' }))
  const [, firstId = ''] = /^Created agent (\S+) \[bot\]/.exec(firstOut) ?? []
  await Bun.sleep(15)
  const secondOut = String(await run('agent_create', { role: 'bot', name: 'Beta', model: 'fake/m' }))
  const [, secondId = ''] = /^Created agent (\S+) \[bot\]/.exec(secondOut) ?? []
  const afterAlpha = Date.now()
  await Bun.sleep(15)
  const thirdOut = String(await run('agent_create', { role: 'thread', name: 'Gamma', model: 'fake/m' }))
  const [, thirdId = ''] = /^Created agent (\S+) \[thread\]/.exec(thirdOut) ?? []

  try {
    const page1 = String(await run('agent_search', { limit: 2 }))
    const lines1 = page1.split('\n')
    expect(lines1[0]).toContain(thirdId)
    expect(lines1[1]).toContain(secondId)
    expect(lines1[2]).toBe('Showing 2 of 3 agents. Next cursor: 2')

    const page2 = String(await run('agent_search', { limit: 2, cursor: '2' }))
    expect(page2).toContain(firstId)
    expect(page2).not.toContain('Next cursor:')

    const recent = String(await run('agent_search', { updatedAfter: afterAlpha, status: 'idle' }))
    expect(recent).toContain(thirdId)
    expect(recent).not.toContain(firstId)

    const longReply = 'r'.repeat(WAIT_REPLY_LIMIT + 500)
    const clipped = waitText({ agentId: firstId, status: 'idle', reply: longReply })
    expect(clipped).toContain('500 more chars omitted')
    expect(clipped).toContain(`history_read({ thread: "${firstId}" })`)
    expect(clipped.length).toBeLessThan(WAIT_REPLY_LIMIT + 200)
  } finally {
    await run('agent_delete', { agentId: firstId })
    await run('agent_delete', { agentId: secondId })
    await run('agent_delete', { agentId: thirdId })
  }
})

test('normalizes notify on agent_create and agent_send and requires notify at schema level', async () => {
  const replies = Array.from({ length: 8 }, (_, index) => [{ type: 'text' as const, text: `reply ${index}` }])
  const local = await startSand([{ id: 'fake', models: ['m'], replies }], {
    plugins: ['core/agents', 'agent/mcp-server', 'agent/builtin-tools'],
  })
  try {
    const notifications: AgentNotify[] = []
    local.app.on(agentNotify, registration => {
      notifications.push(registration)
    })

    const callerOut = String(await runWith(local, 'agent_create', { role: 'bot', name: 'Lead', model: 'fake/m' }))
    const [, callerId = ''] = /^Created agent (\S+) \[bot\]/.exec(callerOut) ?? []
    expect(callerId).toBeTruthy()
    const caller: Actor = { id: callerId }

    const createChild = async (name: string, notify?: boolean | string | string[], clientRequestId?: string) => {
      const out = String(
        await runWith(
          local,
          'agent_create',
          {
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
      await runWith(local, 'agent_wait', { agentId: id }, caller)
      return id
    }

    const childTrue = await createChild('NotifyTrue', true, 'req-create-true')
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({ requestId: 'req-create-true', thread: childTrue, targets: [callerId] })
    expect(notifications[0]?.turn).toBeTruthy()

    await expect(createChild('NotifyOmitted')).rejects.toThrow('notify is required when sending a prompt')
    expect(String(await runWith(local, 'agent_search', {}, caller))).not.toContain('NotifyOmitted')

    await createChild('NotifyFalse', false)
    expect(notifications).toHaveLength(1)

    const sendAndWait = async (notify?: boolean | string | string[], clientRequestId?: string) => {
      await runWith(
        local,
        'agent_send',
        {
          agentId: childTrue,
          prompt: 'follow up',
          ...(notify !== undefined && { notify }),
          ...(clientRequestId && { clientRequestId }),
        },
        caller,
      )
      await runWith(local, 'agent_wait', { agentId: childTrue }, caller)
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
    await expect(sendAndWait(undefined)).rejects.toThrow()
    expect(notifications).toHaveLength(4)
  } finally {
    await local.stop()
  }
})

test('agent_wait has no default timeout, supports explicit timeoutSeconds, and passes infinite transport timeout', async () => {
  const local = await startSand(
    [
      { id: 'slow', models: ['m'], replies: [[{ type: 'wait', ms: 120 }, { type: 'text', text: 'slow reply' }]] },
      { id: 'held', models: ['m'], replies: [[{ type: 'hold' }]] },
    ],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/builtin-tools'] },
  )
  try {
    const slowOut = String(await runWith(local, 'agent_create', { role: 'thread', name: 'Slow', model: 'slow/m', prompt: 'go', notify: false }))
    const [, slowId = ''] = /^Created agent (\S+) \[thread\]/.exec(slowOut) ?? []

    const tool = threadTools.find(each => each.name === 'agent_wait')!
    const callOptions: Array<{ timeout?: number } | undefined> = []
    const trackedCall: McpToolContext['call'] = (request, body, options) => {
      if (request.id === agentWait.id) callOptions.push(options)
      return local.ask(request, body)
    }

    const waited = String(await tool.run(tool.input.parse({ agentId: slowId }), { call: trackedCall, here: local.home }))
    expect(waited).toBe(`Agent ${slowId} is idle.\n\nslow reply`)
    expect(callOptions).toEqual([{ timeout: Infinity }])

    const heldOut = String(await runWith(local, 'agent_create', { role: 'thread', name: 'Held', model: 'held/m', prompt: 'stay', notify: false }))
    const [, heldId = ''] = /^Created agent (\S+) \[thread\]/.exec(heldOut) ?? []

    const timedOut = String(await runWith(local, 'agent_wait', { agentId: heldId, timeoutSeconds: 1 }))
    expect(timedOut).toBe(`Agent ${heldId} is still working.`)
  } finally {
    await local.stop()
  }
})

test('agent_wait supports multi-target any/all modes, already-settled targets, deduplication, and releases duringWait', async () => {
  const local = await startSand(
    [
      { id: 'lead', models: ['m'], replies: [[{ type: 'text', text: 'lead ack' }], [{ type: 'text', text: 'lead ack 2' }]] },
      { id: 'fast', models: ['m'], replies: [[{ type: 'wait', ms: 20 }, { type: 'text', text: 'fast done' }]] },
      { id: 'slow', models: ['m'], replies: [[{ type: 'wait', ms: 200 }, { type: 'text', text: 'slow done' }]] },
      { id: 'ready', models: ['m'], replies: [[{ type: 'text', text: 'already done' }]] },
      { id: 'mid', models: ['m'], replies: [[{ type: 'wait', ms: 80 }, { type: 'text', text: 'mid done' }]] },
    ],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/builtin-tools'] },
  )
  try {
    const leadOut = String(await runWith(local, 'agent_create', { role: 'bot', name: 'Lead', model: 'lead/m' }))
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
    const waitWithOrch = createThreadTools(() => trackedOrchestrator).find(each => each.name === 'agent_wait')!
    const callAsCaller = local.askAs({ device: 'sand', kind: 'agent', actor: caller })

    const createSub = async (name: string, model: string) => {
      const out = String(await runWith(local, 'agent_create', { role: 'sub', name, model, prompt: `work ${name}`, notify: true }, caller))
      const [, id = ''] = /^Created agent (\S+) \[sub\]/.exec(out) ?? []
      return id
    }

    const slowId = await createSub('Slow', 'slow/m')
    const fastId = await createSub('Fast', 'fast/m')

    const anyResult = String(
      await waitWithOrch.run(waitWithOrch.input.parse({ agentIds: [slowId, fastId], mode: 'any' }), {
        call: callAsCaller,
        here: local.home,
        actor: caller,
      }),
    )
    expect(anyResult).toBe(`Agent ${fastId} is idle.\n\nfast done\n\nAgent ${slowId} is still working.`)
    expect(enteredWaits).toEqual([slowId, fastId])
    expect(activeWaits.size).toBe(0)

    const slowFinished = String(await runWith(local, 'agent_wait', { agentId: slowId }, caller))
    expect(slowFinished).toBe(`Agent ${slowId} is idle.\n\nslow done`)

    const readyId = await createSub('Ready', 'ready/m')
    await runWith(local, 'agent_wait', { agentId: readyId }, caller)
    const midId = await createSub('Mid', 'mid/m')

    const immediateAny = String(
      await waitWithOrch.run(waitWithOrch.input.parse({ agentIds: [midId, readyId], mode: 'any' }), {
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
      await waitWithOrch.run(waitWithOrch.input.parse({ agentId: readyId, agentIds: [readyId, midId, midId] }), {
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

test('agent_wait cleans up cleanly on signal abort and messaged interrupt', async () => {
  const local = await startSand(
    [{ id: 'held', models: ['m'], replies: [[{ type: 'hold' }], [{ type: 'hold' }]] }],
    { plugins: ['core/agents', 'agent/mcp-server', 'agent/builtin-tools'] },
  )
  try {
    const out1 = String(await runWith(local, 'agent_create', { role: 'thread', name: 'Held1', model: 'held/m', prompt: 'stay', notify: false }))
    const [, id1 = ''] = /^Created agent (\S+) \[thread\]/.exec(out1) ?? []
    const out2 = String(await runWith(local, 'agent_create', { role: 'thread', name: 'Held2', model: 'held/m', prompt: 'stay', notify: false }))
    const [, id2 = ''] = /^Created agent (\S+) \[thread\]/.exec(out2) ?? []

    const tool = threadTools.find(each => each.name === 'agent_wait')!

    const controller = new AbortController()
    setTimeout(() => controller.abort(new Error('cancelled by test')), 25)
    await expect(
      tool.run(tool.input.parse({ agentIds: [id1, id2] }), {
        call: local.ask,
        here: local.home,
        signal: controller.signal,
      }),
    ).rejects.toThrow('cancelled by test')

    const messaged = new AbortController()
    setTimeout(() => messaged.abort(), 25)
    const interrupted = String(
      await tool.run(tool.input.parse({ agentIds: [id1, id2] }), {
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
