import { expect, test } from 'bun:test'
import type { ListEntry } from '../src/groups'
import { EntryCache } from '../src/items/items'

const makeEntry = (index: number, title = `Thread ${index}`, updated = 1000 + index): ListEntry => ({
  row: {
    id: `thread-${index}`,
    label: title,
    at: updated,
    to: { kind: 'thread', id: `thread-${index}` },
  },
  moved: updated,
  archived: false,
  pinned: false,
})

test('EntryCache reuses unchanged thread rows by reference across updates', () => {
  const cache = new EntryCache()
  const initial = cache.reuse(Array.from({ length: 500 }, (_, index) => makeEntry(index)))

  expect(cache.reuse(Array.from({ length: 500 }, (_, index) => makeEntry(index)))).toBe(initial)

  const rebuilt = Array.from({ length: 500 }, (_, index) =>
    index === 123 ? makeEntry(index, 'Renamed thread', 9999) : makeEntry(index),
  )
  const next = cache.reuse(rebuilt)

  let reused = 0
  let replaced = 0
  for (let index = 0; index < 500; index++) {
    if (next[index] === initial[index] && next[index]!.row === initial[index]!.row) reused++
    else replaced++
  }

  expect(reused).toBe(499)
  expect(replaced).toBe(1)
  expect(next[123]!.row.label).toBe('Renamed thread')
})
