import type { Runtimes, RuntimeView } from '@sand/host-runtimes/contract'
import { type Client, type HelloKnown, sendResult } from './client'
import { createOutbound, type Hello } from './contract'
import { peek } from './frames'
import type { Greetings } from './greetings'
import { mergeHello } from './hello'

const currentOnly = new Set(['web.build', 'skills.change', 'models.change'])

export const createDownstream = (runtimes: Runtimes, greetings: Pick<Greetings, 'values'>) => {
  const helloResult = (raw: string, client: Client, runtime: RuntimeView, known: HelloKnown) => {
    const host = greetings.values(client)
    const others = runtimes.live().filter(other => other.id !== runtime.id && other.state === 'draining')
    if (!others.length && !Object.keys(host.fresh).length && !Object.keys(host.shared).length) return raw
    const message = JSON.parse(raw) as { error?: string; result?: Hello }
    if (message.error !== undefined || !message.result) return raw
    return JSON.stringify({ ...message, result: mergeHello(message.result, others, host, known) })
  }

  return (client: Client, runtime: RuntimeView, raw: string) => {
    if (!client.open) return
    const frame = peek(raw)
    if (!frame) return console.error(`hub dropped a malformed frame from runtime ${runtime.id}`)
    if (frame.type === 'result') {
      if (frame.id < 0) return
      const pending = client.waiting.get(frame.id)
      if (pending?.runtime !== runtime.id) return
      const known = pending.hello?.known
      return sendResult(client, frame.id, known ? helloResult(raw, client, runtime, known) : raw)
    }
    if (currentOnly.has(frame.name) && runtimes.current()?.id !== runtime.id) return
    const entity = createOutbound.routes(frame.name) ? createOutbound.entity(raw) : undefined
    client.outbound.send(raw, frame.name, undefined, entity)
  }
}
