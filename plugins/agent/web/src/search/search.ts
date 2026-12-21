import type { Visit } from '../browser/navigate'
import { paced } from '../browser/pace'
import { acrossBrowsers, checkResponse } from '../browser/response'
import { Unavailable } from '../browser/warm'
import { cached } from '../cache'
import { engines, results } from './results'

const COOLDOWNS = [60_000, 300_000, 900_000]

function createSearch(browsers: Visit[], now = Date.now) {
  const routes = new Map(browsers.map(visit => [visit, engines.map(engine => ({ engine, failures: 0, retryAt: 0 }))]))
  const queue = paced({ lanes: 1, gapMs: 0 })

  async function search(query: string, signal: AbortSignal) {
    return acrossBrowsers('search', browsers, signal, async visit => {
      let lastError = new Error('Search engines are cooling down. Try again later.')
      for (const route of routes.get(visit) ?? []) {
        if (now() < route.retryAt) continue
        try {
          const page = await visit(route.engine.url + encodeURIComponent(query), signal)
          checkResponse(page)
          const hits = results(route.engine, page.body, query)
          route.failures = 0
          return hits
        } catch (error) {
          signal.throwIfAborted()
          if (error instanceof Unavailable) throw error
          route.retryAt = now() + COOLDOWNS[Math.min(route.failures++, COOLDOWNS.length - 1)]!
          if (error instanceof Error) lastError = error
        }
      }
      throw lastError
    })
  }

  return cached((query, signal) => queue(signal, () => search(query, signal)), 100, now)
}

export { createSearch }
