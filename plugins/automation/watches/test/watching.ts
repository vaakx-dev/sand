import { afterEach } from 'bun:test'
import type { Change, KindContext, Started } from '../src/contract'

export const cleanups: (() => unknown)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

export const watching = (state?: unknown) => {
  const changes: Change[] = []
  const errors: unknown[] = []
  let finished = false
  const controller = new AbortController()
  cleanups.push(() => controller.abort())
  const context: KindContext = {
    id: 'watch',
    subject: 'owner',
    state,
    save: next => void (context.state = next),
    emit: change => void changes.push(change),
    fail: error => void errors.push(error),
    finish: () => void (finished = true),
    signal: controller.signal,
  }
  const started = (running: Started | void) => {
    if (running?.stop) cleanups.push(running.stop)
    return running
  }
  const until = async (done: () => boolean) => {
    const deadline = Date.now() + 5_000
    while (!done()) {
      if (errors.length) throw errors[0]
      if (Date.now() > deadline) throw new Error(`timed out with ${JSON.stringify(changes)}`)
      await Bun.sleep(20)
    }
  }
  return { context, changes, errors, started, until, finished: () => finished }
}

export const serving = (body: () => string, contentType = 'text/plain') => {
  const requests: Headers[] = []
  const listener = Bun.serve({
    port: 0,
    fetch: request => {
      requests.push(new Headers(request.headers))
      return new Response(body(), { headers: { 'content-type': contentType } })
    },
  })
  cleanups.push(() => listener.stop(true))
  return { url: `http://127.0.0.1:${listener.port}/feed`, requests }
}
