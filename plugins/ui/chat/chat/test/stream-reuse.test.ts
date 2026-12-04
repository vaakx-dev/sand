import { expect, test } from 'bun:test'
import type { Item, Row } from '@sand/transcript/contract'
import { foldTurns, TurnFolder, type FoldOptions } from '../src/turns/fold'
import { RowCache, type TurnContext } from '../src/turns/rows'

const buildTurns = (count: number, streamingText: string): Item[] => {
  const items: Item[] = []
  for (let index = 0; index < count; index++) {
    const base = (index + 1) * 1000
    items.push({ kind: 'user', key: `u${index}`, opens: `u${index}`, parts: [{ kind: 'text', text: `Question ${index}` }], steer: false, at: base })
    items.push({
      kind: 'tools',
      key: `t${index}`,
      start: base + 10,
      end: base + 50,
      running: false,
      steps: [{ kind: 'tool', key: `c${index}`, tool: { call: { type: 'tool_call', id: `c${index}`, name: 'read', input: { path: `src/file-${index}.ts` } }, status: 'done', thread: 't' } }],
    })
    const last = index === count - 1
    items.push({ kind: 'text', key: `r${index}`, text: last ? streamingText : `Answer ${index}`, streaming: last, at: base + 100 })
  }
  return items
}

test('TurnFolder matches foldTurns across streaming updates and turn toggles', () => {
  const openKeys = new Set<string>()
  const folder = new TurnFolder()
  const baseOptions = (): FoldOptions => ({
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 200_000,
    nested: [],
    open: key => openKeys.has(key),
  })

  const frame1 = buildTurns(40, 'hello')
  const frame2 = [...frame1.slice(0, -1), { ...frame1.at(-1)!, text: 'hello world' } as Item]

  const folded1 = folder.fold(frame1, baseOptions())
  expect(folded1).toEqual(foldTurns(frame1, baseOptions()))

  const folded2 = folder.fold(frame2, baseOptions())
  expect(folded2).toEqual(foldTurns(frame2, baseOptions()))
  expect(folded2[0]).toBe(folded1[0])
  expect(folded2[1]).toBe(folded1[1])

  openKeys.add('turn:u0')
  const toggled = folder.fold(frame2, baseOptions())
  expect(toggled).toEqual(foldTurns(frame2, baseOptions()))
  expect(toggled.some(entry => entry.key === 't0')).toBe(true)
})

test('RowCache reuses unchanged Row wrappers during streaming frames', () => {
  const folder = new TurnFolder()
  const cache = new RowCache()
  let innerBuilds = 0
  const context = {
    rows: {
      item: (item: Item): Row[] => {
        innerBuilds++
        return [{ key: item.key, data: item, view: () => ({} as HTMLElement) }]
      },
    },
  } as unknown as TurnContext

  const options: FoldOptions = {
    older: false,
    running: true,
    waiting: false,
    streaming: true,
    started: 200_000,
    nested: [],
    open: () => false,
  }

  const settled = buildTurns(50, 'tok0')
  const first = cache.resolve(folder.fold(settled, options), context)
  innerBuilds = 0

  const next = [...settled.slice(0, -1), { ...settled.at(-1)!, text: 'tok0 tok1' } as Item]
  const second = cache.resolve(folder.fold(next, options), context)

  expect(second.length).toBe(first.length)
  let reused = 0
  for (let index = 0; index < first.length - 1; index++) {
    if (second[index]!.row === first[index]!.row) reused++
  }
  expect(reused).toBe(first.length - 2)
  expect(second.at(-1)!.row).not.toBe(first.at(-1)!.row)
  expect(innerBuilds).toBe(1)
})
