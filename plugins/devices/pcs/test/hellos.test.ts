import { expect, test } from 'bun:test'
import { helloField } from '@sand/host-hub/contract'
import { helloMemory } from '../src/fleet/hellos'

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
