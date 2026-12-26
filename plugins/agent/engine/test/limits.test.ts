import { expect, test } from 'bun:test'
import { createPartial } from '../src/loop/partial'
import { toolResult } from '../src/contract'
import { startSand } from '@sand/harness'
import { spawnJsonLines } from '@sand/util/host'

test('a subprocess burst yields to other work without dropping or reordering lines', async () => {
  let count = 0
  let atYield = 0
  let ordered = true
  const source = "console.log(Array.from({length:10000}, (_, i) => i).join('\\n'))"
  const child = spawnJsonLines([process.execPath, '-e', source], {
    onMessage(value) {
      if (!count) setImmediate(() => { atYield = count })
      if (value !== count++) ordered = false
    },
  })
  expect(await child.exited).toBe(0)
  expect(count).toBe(10_000)
  expect(ordered).toBe(true)
  expect(atYield).toBeGreaterThan(0)
  expect(atYield).toBeLessThan(count)
})

test('partial snapshots bound both individual deltas and aggregate text', () => {
  const partial = createPartial(() => true)
  try {
    for (let index = 0; index < 12; index++) partial.observe({ type: 'text', index, text: 'x'.repeat(2_000_000) })
    const message = partial.message()!
    expect(message.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('xxx') })
    expect(JSON.stringify(message).length).toBeLessThan(150_000)
  } finally {
    partial.stop()
  }
})

test('oversized provider tool inputs never execute as truncated arguments', async () => {
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [[{ type: 'call', name: 'save', input: { body: 'x'.repeat(2_000_000) } }]] }])
  try {
    let executed = false
    sand.tool('save', () => { executed = true; return 'saved' })
    const chat = sand.chat('fake/m')
    await expect(sand.turns.run(chat, 'go')).rejects.toThrow('storage limit')
    expect(executed).toBe(false)
    expect(chat.messages()).toHaveLength(1)
  } finally {
    await sand.stop()
  }
})

test('the stored result limit counts JSON escapes and keeps the exact boundary intact', async () => {
  const call = { type: 'call' as const, name: 'read', input: {} }
  const sand = await startSand([{ id: 'fake', models: ['m'], replies: [[call, call], [{ type: 'text', text: 'done' }]] }])
  try {
    const sample = '\n"\\\u0000\ud800🙂'
    const exact = sample + 'x'.repeat(600_000 - JSON.stringify([{ type: 'text', text: sample }]).length)
    const outputs = [exact, exact + 'x']
    sand.tool('read', () => 'ok')
    sand.app.on(toolResult, result => ({ ...result, content: [{ type: 'text', text: outputs.shift()! }] }))
    const chat = sand.chat('fake/m')
    await sand.turns.run(chat, 'go')
    const results = chat.messages().flatMap(message => message.content.filter(block => block.type === 'tool_result'))
    expect(results[0]!.content).toEqual([{ type: 'text', text: exact }])
    expect(results[1]!.content).toEqual([{ type: 'text', text: expect.stringMatching(/… tool output truncated …$/) }])
  } finally {
    await sand.stop()
  }
})
