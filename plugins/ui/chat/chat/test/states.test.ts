import type { Entry } from '@sand/chats/contract'
import { expect, test } from 'bun:test'
import { chatState } from '../src/states'

test('settings alone do not displace loading, empty or pending message states', () => {
  const settings: Entry = { id: 'start', session: 'chat', parent: null, at: 0, seq: 1, type: 'settings', data: {} }
  const entries = new Map([[settings.id, settings]])
  const thread = { loaded: false, turn: false, entries, live: [], pending: [] }
  expect(chatState(thread, () => false)).toBe('loading')
  expect(chatState(thread, () => true)).toBe('content')
  expect(chatState({ ...thread, loaded: true }, () => false)).toBe('empty')
  expect(chatState({ ...thread, loaded: true, turn: true }, () => false)).toBe('loading')
  entries.set('message', { ...settings, id: 'message', type: 'message' })
  expect(chatState(thread, () => false)).toBe('content')
})
