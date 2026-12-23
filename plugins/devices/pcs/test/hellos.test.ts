import { expect, test } from 'bun:test'
import { helloField } from '@sand/host-hub/contract'
import { helloMemory } from '../src/fleet/hellos'

test('large greetings stay usable in memory without serializing or replacing the last small snapshot', () => {
  const saved = new Map<string, string>()
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) }
  Object.assign(globalThis, { localStorage: storage })
  try {
    const field = helloField<string[]>('items')
    const memory = helloMemory('desk')
    memory.take({ tag: 'small', shared: { items: ['one'] }, fresh: {} })
    const items = Array.from({ length: 2000 }, () => 'x'.repeat(1024))
    let serialized = false
    Object.defineProperty(items, 'toJSON', { value: () => { serialized = true; return items } })
    memory.take({ tag: 'large', shared: { items }, fresh: {} })
    expect(serialized).toBe(false)
    expect(memory.read(field)).toBe(items)
    expect(memory.greeting(undefined).known).toBe('large')
    expect(helloMemory('desk').greeting(undefined).known).toBe('small')
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
})

test('helloMemory sends per-field tags and merges partial shared updates', () => {
  const modelsField = helloField<string[]>('models')
  const botsField = helloField<string[]>('bots')
  const activeField = helloField<string[]>('active')

  const memory = helloMemory('pc-test-merge')
  expect(memory.greeting(undefined)).toEqual({ since: null })

  memory.take({
    tag: 't1',
    tags: { models: 'm1', bots: 'b1' },
    fresh: { active: ['s1'] },
    shared: { models: ['gpt', 'gemini'], bots: ['helper'] },
  })
  expect(memory.read(modelsField)).toEqual(['gpt', 'gemini'])
  expect(memory.read(botsField)).toEqual(['helper'])
  expect(memory.read(activeField)).toEqual(['s1'])

  expect(memory.greeting('cursor-1')).toEqual({
    since: 'cursor-1',
    known: 't1',
    tags: { models: 'm1', bots: 'b1' },
  })

  const retagged = memory.take({
    tag: 't2',
    tags: { models: 'm1', bots: 'b2' },
    fresh: { active: [] },
    shared: { bots: ['helper', 'reviewer'] },
  })
  expect(retagged).toBe(true)
  expect(memory.read(modelsField)).toEqual(['gpt', 'gemini'])
  expect(memory.read(botsField)).toEqual(['helper', 'reviewer'])
  expect(memory.read(activeField)).toEqual([])

  const notRetagged = memory.take({
    tag: 't2',
    tags: { models: 'm1', bots: 'b2' },
    fresh: { active: ['s2'] },
  })
  expect(notRetagged).toBe(false)
  expect(memory.read(modelsField)).toEqual(['gpt', 'gemini'])
  expect(memory.read(botsField)).toEqual(['helper', 'reviewer'])
  expect(memory.read(activeField)).toEqual(['s2'])
})
