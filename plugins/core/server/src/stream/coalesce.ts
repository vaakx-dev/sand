import type { LLMEvent } from '@sand/accounts/contract'

type Delta = Extract<LLMEvent, { type: 'text' | 'thinking' | 'tool_input' }>

interface Held<S> {
  event: Delta
  session: S
  sentAt: number
  timer?: Timer
}

const isDelta = (event: LLMEvent): event is Delta => event.type === 'text' || event.type === 'thinking' || event.type === 'tool_input'

const contentOf = (event: Delta) => (event.type === 'tool_input' ? event.json : event.text)

const withContent = (event: Delta, content: string): Delta =>
  event.type === 'tool_input' ? { ...event, json: content } : { ...event, text: content }

const join = (held: Delta, next: Delta): Delta | undefined =>
  held.type === next.type && held.index === next.index ? withContent(held, contentOf(held) + contentOf(next)) : undefined

export const createCoalescer = <S extends { id: string }>(send: (event: LLMEvent, session: S) => void, frameMs: number) => {
  const pending = new Map<string, Held<S>>()

  const sendHeld = (held: Held<S>) => {
    clearTimeout(held.timer)
    held.timer = undefined
    const event = held.event
    if (!contentOf(event)) return
    held.event = withContent(event, '')
    held.sentAt = performance.now()
    send(event, held.session)
  }

  const release = (id: string) => {
    const held = pending.get(id)
    if (!held) return
    pending.delete(id)
    sendHeld(held)
  }

  const flush = (session?: string) => {
    if (session !== undefined) return release(session)
    for (const id of [...pending.keys()]) release(id)
  }

  const push = (event: LLMEvent, session: S) => {
    if (!isDelta(event)) {
      release(session.id)
      return send(event, session)
    }
    const held = pending.get(session.id)
    const joined = held && join(held.event, event)
    if (!held || !joined) {
      release(session.id)
      pending.set(session.id, { event: withContent(event, ''), session, sentAt: performance.now() })
      return send(event, session)
    }
    held.event = joined
    const remaining = held.sentAt + frameMs - performance.now()
    if (remaining <= 0) return sendHeld(held)
    held.timer ??= setTimeout(() => sendHeld(held), Math.ceil(remaining))
  }

  return { push, flush, stop: () => flush() }
}
