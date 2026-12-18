import { expect, test } from 'bun:test'
import { knownPcs } from '../src/fleet/known'

test('last seen persists on connect and disconnect, not on repeated status updates', () => {
  const saved = new Map<string, string>()
  const storage = { getItem: (key: string) => saved.get(key), setItem: (key: string, value: string) => saved.set(key, value) }
  Object.assign(globalThis, { localStorage: storage })
  try {
    const pcs = knownPcs()
    pcs.learn({ id: 'desk', name: 'Desk' })
    pcs.noteConnection('desk', true, 1000)
    pcs.noteConnection('desk', true, 90_000)
    expect(knownPcs().get('desk')?.seen).toBe(1000)
    pcs.noteConnection('desk', false, 100_000)
    pcs.noteConnection('desk', false, 120_000)
    expect(knownPcs().get('desk')?.seen).toBe(100_000)
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
