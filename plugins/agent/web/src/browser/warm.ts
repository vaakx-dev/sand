import { untilAborted } from '@sand/util'
import { navigate, PageError, type Visit } from './navigate'
import { paced } from './pace'
import type { Running } from './process'

class Unavailable extends Error {}

type Start = () => Promise<Running | undefined>

class WarmBrowser {
  readonly #start: Start
  readonly #report: (error: unknown) => void
  readonly #queue = paced({ lanes: 1, gapMs: 250 })
  readonly #stop = new AbortController()
  readonly #idleMs: number
  readonly #timeoutMs: number
  #timer?: Timer
  #current?: Promise<Running>
  #closing: Promise<void> = Promise.resolve()

  constructor(start: Start, report: (error: unknown) => void, idleMs = 300_000, timeoutMs = 12_000) {
    this.#start = start
    this.#report = report
    this.#idleMs = idleMs
    this.#timeoutMs = timeoutMs
  }

  #release() {
    clearTimeout(this.#timer)
    const current = this.#current
    if (!current) return this.#closing
    this.#current = undefined
    this.#closing = current.then(running => running.close(), () => {}).catch(this.#report)
    return this.#closing
  }

  async #open() {
    await this.#closing
    this.#stop.signal.throwIfAborted()
    const current = this.#current
    const running = await this.#start()
    if (!running) throw new Unavailable('Browser not installed')
    void running.browser.closed.then(() => {
      if (current === this.#current) void this.#release()
    })
    return running
  }

  readonly visit: Visit = (url, signal) => {
    const active = AbortSignal.any([signal, this.#stop.signal])
    return this.#queue(active, async () => {
      clearTimeout(this.#timer)
      const deadline = AbortSignal.any([active, AbortSignal.timeout(this.#timeoutMs)])
      try {
        const running = await untilAborted(this.#current ??= this.#open(), deadline)
        deadline.throwIfAborted()
        return await untilAborted(navigate(running.browser, url), deadline)
      } catch (error) {
        if (error instanceof PageError) throw error
        void this.#release()
        active.throwIfAborted()
        throw new Unavailable(error instanceof Error ? error.message : 'Browser failed', { cause: error })
      } finally {
        if (this.#current) {
          this.#timer = setTimeout(() => void this.#release(), this.#idleMs)
          this.#timer.unref()
        }
      }
    })
  }

  close() {
    this.#stop.abort()
    return this.#release()
  }
}

export { WarmBrowser, Unavailable }
