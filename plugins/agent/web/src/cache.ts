import { untilAborted } from '@sand/util'

interface Flight<T> {
  controller: AbortController
  readers: number
  work: Promise<T>
}

function cached<T>(load: (key: string, signal: AbortSignal) => Promise<T>, limit: number, now = Date.now) {
  const entries = new Map<string, { value: T; expires: number }>()
  const flights = new Map<string, Flight<T>>()

  function begin(key: string) {
    const controller = new AbortController()
    const work = load(key, controller.signal).then(value => {
      controller.signal.throwIfAborted()
      entries.set(key, { value, expires: now() + 300_000 })
      const oldest = entries.keys().next().value
      if (entries.size > limit && oldest !== undefined) entries.delete(oldest)
      return value
    }).finally(() => {
      if (flights.get(key)?.controller === controller) flights.delete(key)
    })
    const flight = { controller, work, readers: 0 }
    flights.set(key, flight)
    return flight
  }

  return async (key: string, signal: AbortSignal) => {
    signal.throwIfAborted()
    const entry = entries.get(key)
    entries.delete(key)
    if (entry && entry.expires > now()) {
      entries.set(key, entry)
      return entry.value
    }
    const flight = flights.get(key) ?? begin(key)
    flight.readers++
    try {
      return await untilAborted(flight.work, signal)
    } finally {
      if (--flight.readers === 0 && flights.get(key) === flight) {
        flights.delete(key)
        flight.controller.abort()
      }
    }
  }
}

export { cached }
