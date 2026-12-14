import { expect, test } from 'bun:test'
import {
  batch,
  collectScope,
  Derive,
  derive,
  disposeAll,
  effect,
  keys,
  once,
  prevent,
  preventThen,
  read,
  registerReactiveBridge,
  scoped,
  sig,
  stored,
  untrack,
} from '../src'

test('sig, derive, effect, and batch handle reactive updates cleanly', () => {
  const count = sig(1)
  const doubled = derive(() => count.get() * 2)
  const seen: number[] = []
  const cleanups: number[] = []

  expect(doubled instanceof Derive).toBe(true)
  expect(typeof doubled).toBe('function')
  expect(doubled()).toBe(2)
  expect(read(doubled)).toBe(2)

  const stop = effect(() => {
    const value = doubled.get()
    seen.push(value)
    return () => cleanups.push(value)
  })

  expect(seen).toEqual([2])

  count.set(1)
  expect(seen).toEqual([2])

  count.set(3)
  expect(seen).toEqual([2, 6])
  expect(cleanups).toEqual([2])

  batch(() => {
    count.set(4)
    count.set(5)
  })
  expect(seen).toEqual([2, 6, 10])

  stop()
  expect(cleanups).toEqual([2, 6, 10])

  count.set(6)
  expect(seen).toEqual([2, 6, 10])
  doubled.dispose()
})

test('untrack reads without subscribing', () => {
  const a = sig(1)
  const b = sig(10)
  const seen: number[] = []
  const stop = effect(() => {
    seen.push(a.get() + untrack(() => b.get()))
  })
  expect(seen).toEqual([11])
  b.set(20)
  expect(seen).toEqual([11])
  a.set(2)
  expect(seen).toEqual([11, 22])
  stop()
})

test('collectScope and disposeAll clean up scoped effects and disposers', () => {
  const count = sig(0)
  let runs = 0
  let cleaned = 0

  const { scope } = collectScope(() => {
    effect(() => {
      count.get()
      runs++
    })
    scoped(once(() => {
      cleaned++
    }))
  })

  expect(runs).toBe(1)
  count.set(1)
  expect(runs).toBe(2)

  disposeAll(scope)
  expect(cleaned).toBe(1)
  disposeAll(scope)
  expect(cleaned).toBe(1)

  count.set(2)
  expect(runs).toBe(2)
})

test('sig transforms and helpers work as expected', () => {
  const flag = sig(false)
  const toggle = flag.toggle()
  toggle()
  expect(flag.get()).toBe(true)

  const user = sig<{ name: string } | undefined>(undefined)
  const fallback = user.or({ name: 'guest' })
  expect(fallback.get().name).toBe('guest')
  user.set({ name: 'ada' })
  expect(fallback.get().name).toBe('ada')

  const items = sig(['apple', 'banana', 'apricot'])
  const query = sig('ap')
  const filtered = items.filter(query, (item, q) => item.startsWith(q))
  expect(filtered.get()).toEqual(['apple', 'apricot'])
  query.set('ba')
  expect(filtered.get()).toEqual(['banana'])

  fallback.dispose()
  filtered.dispose()
})

test('stored persists and validates values via localStorage', () => {
  const backing = new Map<string, string>()
  const prev = (globalThis as { localStorage?: Storage }).localStorage
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => void backing.set(key, value),
      removeItem: (key: string) => void backing.delete(key),
    },
  })

  try {
    backing.set('theme', JSON.stringify('light'))
    const theme = stored('theme', 'dark')
    expect(theme.get()).toBe('light')
    theme.set('dark')
    expect(backing.get('theme')).toBe(JSON.stringify('dark'))

    backing.set('broken', JSON.stringify(42))
    const validated = stored('broken', 'fallback')
    expect(validated.get()).toBe('fallback')
  } finally {
    if (prev === undefined) Reflect.deleteProperty(globalThis, 'localStorage')
    else Object.assign(globalThis, { localStorage: prev })
  }
})

test('keys, prevent, and preventThen handle DOM events', () => {
  let called = 0
  let prevented = false
  let stopped = false

  const handler = keys({
    'Mod+k': () => {
      called++
    },
  })
  handler({
    key: 'k',
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  } as KeyboardEvent)
  expect(called).toBe(1)

  const fakeEvent = {
    preventDefault: () => {
      prevented = true
    },
    stopPropagation: () => {
      stopped = true
    },
  } as Event

  prevent(() => {
    called++
  })(fakeEvent)
  expect(prevented).toBe(true)
  expect(called).toBe(2)

  preventThen(() => {
    called++
  })(fakeEvent)
  expect(stopped).toBe(true)
  expect(called).toBe(3)
})

test('registerReactiveBridge receives track, notify, and dispose callbacks', () => {
  const events: string[] = []
  const stop = registerReactiveBridge({
    track: () => events.push('track'),
    notify: () => events.push('notify'),
    dispose: () => events.push('dispose'),
  })
  const value = sig(1)
  value.get()
  value.set(2)
  value.dispose()
  stop()
  expect(events).toEqual(['track', 'notify', 'dispose'])
})
