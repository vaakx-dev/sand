import { expect, test } from 'bun:test'
import { waitingLabel } from '../src/rows/subagents'

test('formats waiting-on-subagents label with optional waiting descendant count', () => {
  expect(waitingLabel({ running: 1, waiting: 0 })).toBe('Waiting on 1 subagent')
  expect(waitingLabel({ running: 3, waiting: 0 })).toBe('Waiting on 3 subagents')
  expect(waitingLabel({ running: 2, waiting: 1 })).toBe('Waiting on 2 subagents (1 needs you)')
  expect(waitingLabel({ running: 2, waiting: 2 })).toBe('Waiting on 2 subagents (2 need you)')
})
