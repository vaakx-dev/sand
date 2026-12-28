import { textOf } from '@sand/chats/contract'
import { startSand } from '@sand/harness'
import { until } from '@sand/harness/until'
import { threadStop } from '@sand/orchestrator/contract'
import { type KindContext, watches } from '@sand/watches/contract'
import { expect, test } from 'bun:test'
import { z } from 'zod'
import { schedulePause, schedulesChangeWire } from '../src/contract'

test('stopping a parent retires the delegated wake without replaying it on the next change', async () => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'hold' }], [{ type: 'hold' }], [{ type: 'text', text: 'Done.' }]] }], {
    plugins: ['core/watch', 'core/agents', 'automation/schedules', 'automation/watches', 'agent/schedule'],
    options: { watches: { debounce_ms: 10 } },
  })
  try {
    const parent = sand.agent({ role: 'thread', name: 'Lead', model: 'fake/m' })
    const child = sand.agent({ role: 'sub', parent: parent.id, name: 'Review', model: 'fake/m' })
    const chat = sand.sessions.require(child.id)
    const started = Promise.withResolvers<KindContext>()
    sand.app.get(watches)!.kind({
      name: 'build',
      label: 'Build',
      description: 'Build results',
      input: z.object({}),
      describe: () => 'Project',
      start: (_, context) => started.resolve(context),
    })
    await sand.schedules.add({ kind: 'watch', watchKind: 'build', agentId: child.id, name: 'Build', instructions: 'Review', input: {} })
    const watch = await started.promise
    await sand.agents.send(parent.id, 'Wait')
    watch.emit({ at: Date.now(), from: 'build', summary: 'First result' })
    const first = await until(() => sand.turns.current(chat))
    expect(await sand.ask(threadStop, { session: parent.id })).toBe(true)
    expect((await sand.turns.wait(first.id, 'end')).status).toBe('interrupted')
    watch.emit({ at: Date.now(), from: 'build', summary: 'Second result' })
    const next = await until(() => chat.messages().filter(message => message.role === 'user')[1])
    expect(textOf(next.content)).toContain('Second result')
    expect(textOf(next.content)).not.toContain('First result')

    const change = sand.heard(schedulesChangeWire)
    const paused = await sand.ask(schedulePause, { id: watch.id, paused: true })
    expect(await change).toEqual([child.id, [paused]])
    expect(watch.signal.aborted).toBe(true)
  } finally {
    await sand.stop()
  }
})
