import { expect, jest, test } from 'bun:test'
import { schedulePullRefresh } from '../src/changes/pull-refresh'

test('Changes pauses pull refreshes while hidden and catches up once when overdue', () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' as DocumentVisibilityState })
  function show(state: DocumentVisibilityState) {
    page.visibilityState = state
    page.dispatchEvent(new Event('visibilitychange'))
  }

  jest.useFakeTimers()
  let refreshes = 0
  const dispose = schedulePullRefresh(page, () => refreshes++)
  try {
    expect(refreshes).toBe(0)
    expect(jest.getTimerCount()).toBe(0)
    show('visible')
    expect(refreshes).toBe(1)
    show('hidden')
    jest.advanceTimersByTime(60_000)
    show('visible')
    expect(refreshes).toBe(1)
    jest.advanceTimersByTime(60_000)
    expect(refreshes).toBe(2)

    show('hidden')
    expect(jest.getTimerCount()).toBe(0)
    jest.advanceTimersByTime(6 * 60_000)
    expect(refreshes).toBe(2)
    show('visible')
    expect(refreshes).toBe(3)
    jest.advanceTimersByTime(2 * 60_000)
    expect(refreshes).toBe(4)

    dispose()
    expect(jest.getTimerCount()).toBe(0)
    show('hidden')
    jest.advanceTimersByTime(2 * 60_000)
    show('visible')
    expect(refreshes).toBe(4)
    expect(jest.getTimerCount()).toBe(0)
  } finally {
    jest.useRealTimers()
  }
})
