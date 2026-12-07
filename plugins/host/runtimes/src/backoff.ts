import { backoffDelay } from '@sand/util'

const FIRST_MS = 1_000
const LONGEST_MS = 30_000
const STABLE_MS = 60_000

export const createBackoff = (restart: () => void) => {
  let failures = 0
  let timer: Timer | undefined
  let calm: Timer | undefined

  const schedule = () => {
    if (timer) return
    const delay = backoffDelay(failures++, { baseMs: FIRST_MS, maxMs: LONGEST_MS })
    timer = setTimeout(() => {
      timer = undefined
      restart()
    }, delay)
    return delay
  }

  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const healthy = () => {
    clearTimeout(calm)
    calm = setTimeout(() => {
      failures = 0
    }, STABLE_MS)
  }

  const unhealthy = () => clearTimeout(calm)

  const clear = () => {
    cancel()
    unhealthy()
  }

  return { schedule, cancel, healthy, unhealthy, clear }
}
