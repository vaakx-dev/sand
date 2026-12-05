import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { scheduleChecks } from '../src/schedule'

const MINUTE = 60_000

beforeEach(() => {
  jest.useFakeTimers()
})

afterEach(() => {
  jest.useRealTimers()
})

test('scheduled checks run after 20 seconds and then every 30 minutes', () => {
  let checks = 0
  const stop = scheduleChecks(() => {
    checks++
  })

  jest.advanceTimersByTime(19_999)
  expect(checks).toBe(0)

  jest.advanceTimersByTime(1)
  expect(checks).toBe(1)

  jest.advanceTimersByTime(29 * MINUTE + 40_000)
  expect(checks).toBe(1)

  jest.advanceTimersByTime(MINUTE)
  expect(checks).toBe(2)

  jest.advanceTimersByTime(29 * MINUTE)
  expect(checks).toBe(2)

  jest.advanceTimersByTime(MINUTE)
  expect(checks).toBe(3)

  stop()
  jest.advanceTimersByTime(60 * MINUTE)
  expect(checks).toBe(3)
})
