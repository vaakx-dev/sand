import { expect, test } from 'bun:test'
import type { ScriptUpdate } from '../src/contract'
import { createRuns } from '../src/runs'

test('runs list only active scripts without code, omit code from live updates, and return full code on end', () => {
  const updates: ScriptUpdate[] = []
  const runs = createRuns(update => updates.push(update))

  const handle = runs.start({
    id: 'run-1',
    thread: 'thread-1',
    title: 'Inspect files',
    code: 'const files = await tools.glob({ pattern: "*.ts" })',
  })

  expect(updates).toHaveLength(1)
  expect(updates[0]?.head.code).toBe('')

  const active = runs.list('thread-1')
  expect(active).toHaveLength(1)
  expect(active[0]).toMatchObject({ id: 'run-1', status: 'running', code: '' })

  handle.record({
    call: { type: 'tool_call', id: 'call-1', name: 'glob', input: { pattern: '*.ts' } },
    result: { type: 'tool_result', callId: 'call-1', content: [{ type: 'text', text: 'a.ts' }] },
  })
  expect(updates[1]?.head.code).toBe('')
  expect(runs.list('thread-1')[0]?.calls).toHaveLength(1)

  const finished = handle.end('done')
  expect(finished.code).toBe('const files = await tools.glob({ pattern: "*.ts" })')
  expect(finished.status).toBe('done')
  expect(updates[2]?.head).toMatchObject({ id: 'run-1', status: 'done', code: '' })
  expect(runs.list('thread-1')).toEqual([])
})
