import { expect, test } from 'bun:test'
import type { DraftStore } from '../src/contract'
import { createStore } from '../src/drafts/store'

test('drafts typed before the store connects flush once per thread, including a later clear', async () => {
  let remote: DraftStore | undefined
  const saved = new Map<string, string | undefined>()
  const store = createStore(() => remote, { get: async () => undefined, all: async () => [], async put() {}, async remove() {} }, () => [])
  store.save('a', { text: 'early', items: [] })
  store.save('a', { text: 'early words', items: [] })
  store.save('b', { text: 'draft', items: [] })
  store.remove('b')
  remote = {
    read: async () => undefined,
    all: async () => [],
    async write(key, draft) {
      saved.set(key, draft?.text)
    },
  }
  store.flush()
  expect(saved).toEqual(new Map([['a', 'early words'], ['b', undefined]]))
  await Promise.resolve()
  saved.clear()
  store.flush()
  expect(saved.size).toBe(0)
})
