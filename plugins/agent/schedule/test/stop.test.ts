import { promptContent, textOf } from '@sand/chats/contract'
import { turnPrompt } from '@sand/engine/contract'
import { startSand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { threadStop } from '@sand/orchestrator/contract'
import { type KindContext, watches } from '@sand/watches/contract'
import { expect, test } from 'bun:test'
import { z } from 'zod'
import { schedulePause, schedulesChangeWire } from '../src/contract'

async function start(holds: number) {
  const waiting = Array.from({ length: holds }, () => [{ type: 'hold' } as const])
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [...waiting, [{ type: 'text', text: 'Done.' }]] }], {
    plugins: ['core/watch', 'core/agents', 'automation/schedules', 'automation/watches', 'agent/schedule'],
    options: { watches: { debounce_ms: 10 } },
  })
  const live = new Map<string, KindContext>()
  sand.app.get(watches)!.kind({
    name: 'build',
    label: 'Build',
    description: 'Build results',
    input: z.object({}),
    describe: () => 'Project',
    start: (_, context) => { live.set(context.id, context) },
  })
  async function add(agentId: string) {
    const { id } = await sand.schedules.add({ kind: 'watch', watchKind: 'build', agentId, name: 'Build', instructions: 'Review', input: {} })
    return {
      id,
      signal: live.get(id)!.signal,
      emit: (summary: string) => live.get(id)!.emit({ at: Date.now(), from: 'build', summary }),
      pause: (paused: boolean) => sand.ask(schedulePause, { id, paused }),
    }
  }
  return { sand, add }
}

test('pausing a queued watch withdraws only its delivery, even if resumed before dispatch', async () => {
  const { sand, add } = await start(1)
  try {
    const agent = sand.agent({ role: 'thread', name: 'Review', model: 'fake/m' })
    const chat = sand.sessions.require(agent.id)
    const first = await add(agent.id)
    const other = await add(agent.id)
    await sand.agents.send(agent.id, 'Wait')
    first.emit('Old result')
    await until(() => sand.turns.pending(chat).length === 1)
    other.emit('Other result')
    await until(() => sand.turns.pending(chat).some(item => textOf(promptContent(item.prompt)).includes('Other result')))
    await first.pause(true)
    const pending = sand.turns.pending(chat)
    expect(pending).toHaveLength(1)
    const remaining = textOf(promptContent(pending[0]!.prompt))
    expect(remaining).not.toContain('Old result')
    expect(remaining).toContain('Other result')
    await first.pause(false)
    first.emit('New result')
    await until(() => sand.turns.pending(chat).length === 2)
    expect(await sand.ask(threadStop, { session: agent.id })).toBe(true)
    const next = await until(() => chat.messages().filter(message => message.role === 'user')[1])
    expect(textOf(next.content)).toContain('Other result')
    expect(textOf(next.content)).toContain('New result')
    expect(textOf(next.content)).not.toContain('Old result')
  } finally {
    await sand.stop()
  }
})

test('a pause during prompt preparation prevents the old wake from starting after resume', async () => {
  const { sand, add } = await start(0)
  try {
    const agent = sand.agent({ role: 'thread', name: 'Review', model: 'fake/m' })
    const chat = sand.sessions.require(agent.id)
    const watch = await add(agent.id)
    const off = sand.app.on(turnPrompt, async content => {
      off()
      await watch.pause(true)
      await watch.pause(false)
      watch.emit('New result')
      return content
    })
    watch.emit('Old result')
    const first = await until(() => chat.messages().find(message => message.role === 'user'))
    expect(textOf(first.content)).toContain('New result')
    expect(textOf(first.content)).not.toContain('Old result')
  } finally {
    await sand.stop()
  }
})

test('stopping a parent retires the delegated wake without replaying it on the next change', async () => {
  const { sand, add } = await start(2)
  try {
    const parent = sand.agent({ role: 'thread', name: 'Lead', model: 'fake/m' })
    const child = sand.agent({ role: 'sub', parent: parent.id, name: 'Review', model: 'fake/m' })
    const chat = sand.sessions.require(child.id)
    const watch = await add(child.id)
    await sand.agents.send(parent.id, 'Wait')
    watch.emit('First result')
    const first = await until(() => sand.turns.current(chat))
    expect(await sand.ask(threadStop, { session: parent.id })).toBe(true)
    expect((await sand.turns.wait(first.id, 'end')).status).toBe('interrupted')
    watch.emit('Second result')
    const next = await until(() => chat.messages().filter(message => message.role === 'user')[1])
    expect(textOf(next.content)).toContain('Second result')
    expect(textOf(next.content)).not.toContain('First result')

    const change = sand.heard(schedulesChangeWire)
    const paused = await watch.pause(true)
    expect(await change).toEqual([child.id, [paused]])
    expect(watch.signal.aborted).toBe(true)
  } finally {
    await sand.stop()
  }
})
