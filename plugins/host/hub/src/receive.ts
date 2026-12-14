import type { Runtimes, RuntimeView } from '@sand/host-runtimes/contract'
import { errorMessage, isRecord } from '@sand/util'
import { answer, type Client, type HelloKnown } from './client'
import { connectionLog, deviceHint, type ClientMessage, type Handlers, type HelloTags, hello } from './contract'
import { route } from './route'
import type { Upstream } from './upstream'

const waitTimeout = 8_000
const helloWaitTimeout = 6_000
const everyRuntime = new Set(['ui.focus', 'ui.watch'])

interface ReceiveOptions {
  runtimes: Runtimes
  handlers: Handlers
  upstream(client: Client, runtime: RuntimeView): Upstream
}

const helloKnownOf = (input: unknown): HelloKnown => {
  if (!isRecord(input)) return {}
  const tag = typeof input.known === 'string' ? input.known : undefined
  let tags: HelloTags | undefined
  if (isRecord(input.tags)) {
    tags = {}
    for (const [key, value] of Object.entries(input.tags)) {
      if (typeof value === 'string') tags[key] = value
    }
  }
  return { ...(tag && { tag }), ...(tags && { tags }) }
}

const parse = (raw: string) => {
  const request = JSON.parse(raw) as ClientMessage
  if (typeof request?.id !== 'number' || typeof request.type !== 'string') throw new Error('the request has no id or type')
  return request
}

const local = async (client: Client, request: ClientMessage, handlers: Handlers) => {
  try {
    answer(client, request.id, { result: await handlers.answer(request.type, request.input, client.caller) })
  } catch (error) {
    answer(client, request.id, { error: errorMessage(error) })
  }
}

export const createReceiver = ({ runtimes, handlers, upstream }: ReceiveOptions) => {
  let copies = 0

  const target = (request: ClientMessage) => route(request, runtimes.live(), runtimes.current())

  const copyToOthers = (client: Client, request: ClientMessage, chosen: RuntimeView) => {
    for (const runtime of runtimes.live()) {
      if (runtime.id === chosen.id) continue
      upstream(client, runtime).send(JSON.stringify({ ...request, id: --copies }))
    }
  }

  const forward = async (client: Client, request: ClientMessage, raw: string) => {
    let runtime = target(request)
    if (!runtime) {
      await runtimes.wait(request.type === hello.id ? helloWaitTimeout : waitTimeout)
      runtime = target(request)
    }
    if (!client.open) return
    if (!runtime) {
      connectionLog('hub.runtime.timeout', { device: deviceHint(client.caller.device), timeoutMs: request.type === hello.id ? helloWaitTimeout : waitTimeout })
      return answer(client, request.id, { error: 'sand is not running a runtime right now' })
    }
    client.waiting.set(request.id, runtime.id)
    if (request.type === hello.id) client.hellos.set(request.id, helloKnownOf(request.input))
    upstream(client, runtime).send(raw)
    if (everyRuntime.has(request.type)) copyToOthers(client, request, runtime)
  }

  return (client: Client, raw: string) => {
    let request: ClientMessage
    try {
      request = parse(raw)
    } catch {
      return connectionLog('hub.frame.invalid', { device: deviceHint(client.caller.device) })
    }
    if (handlers.has(request.type)) return void local(client, request, handlers)
    client.queue = client.queue
      .then(() => forward(client, request, raw))
      .catch(error => {
        const message = errorMessage(error)
        connectionLog('hub.forward.failed', { device: deviceHint(client.caller.device) })
        client.waiting.delete(request.id)
        client.hellos.delete(request.id)
        answer(client, request.id, { error: message })
      })
  }
}
