import { sessions } from '@sand/chats/contract'
import {
  hashHelloTags,
  hashHelloValue,
  type Hello,
  type HelloField,
  type HelloTags,
  type HelloValues,
  helloActive,
  type InputOf,
  type hello,
} from '@sand/host-hub/contract'
import { helloTurns, type TurnInfo, turnEnd, turnStart } from '@sand/engine/contract'
import { errorMessage } from '@sand/util'
import { helloDelta, helloRemoved, helloSessions, helloStarted, helloSync } from '../contract/hello'
import type { HelloOptions, HelloValue } from '../contract/server'
import type { ServerContext } from '../context'
import { turnStatus } from '../socket/forward'

interface Field {
  value: HelloValue<unknown>
  fresh: boolean
  hasLast?: boolean
  lastValue?: unknown
  lastTag?: string
}

const tagFor = (field: Field, value: unknown) => {
  if (field.hasLast && Object.is(field.lastValue, value) && field.lastTag !== undefined) return field.lastTag
  const tag = hashHelloValue(value)
  field.hasLast = true
  field.lastValue = value
  field.lastTag = tag
  return tag
}

export const createHello = (ctx: ServerContext) => {
  const fields = new Map<string, Field>()
  const active = new Map<string, number>()
  ctx.on(turnStart, session => void active.set(session.id, Date.now()))
  ctx.on(turnEnd, session => void active.delete(session.id))

  const register = <T>(field: HelloField<T>, value: HelloValue<T>, options?: HelloOptions) => {
    const entry: Field = { value, fresh: !!options?.fresh }
    fields.set(field.id, entry)
    return () => {
      if (fields.get(field.id) === entry) fields.delete(field.id)
    }
  }

  const threads = (since: string | null, turns: unknown): HelloValues => {
    const live = new Set(active.keys())
    if (turns && typeof turns === 'object') for (const id of Object.keys(turns)) live.add(id)
    const synced = ctx.get(sessions)?.synced(since, [...live])
    if (!synced) return {}
    return {
      [helloSessions.id]: synced.delta ? synced.sessions : synced.sessions.filter(chat =>
        chat.kind !== 'agent' || !chat.parent || live.has(chat.id),
      ),
      [helloSync.id]: synced.sync,
      [helloDelta.id]: synced.delta,
      ...(synced.removed.length > 0 && { [helloRemoved.id]: synced.removed }),
    }
  }

  const own = (): HelloValues => ({
    [helloActive.id]: [...active.keys()],
    [helloStarted.id]: Object.fromEntries(active),
  })

  const failed = new WeakSet<Field>()

  const leaveOut = (id: string, field: Field, why: string) => {
    if (!failed.has(field)) ctx.report(new Error(`The hello field ${id} was left out: ${why}`))
    failed.add(field)
    return undefined
  }

  const read = (id: string, field: Field) => {
    try {
      const value: unknown = field.value()
      if (!(value instanceof Promise)) return value
      void value.catch(() => {})
      return leaveOut(id, field, 'it returned a promise, and a hello value has to be ready at once')
    } catch (error) {
      return leaveOut(id, field, errorMessage(error))
    }
  }

  const answer = ({ since, known, tags: knownTags }: InputOf<typeof hello>): Hello => {
    const fresh = own()
    const tags: HelloTags = {}
    const shared: HelloValues = {}
    for (const [id, field] of fields) {
      const value = read(id, field)
      if (value === undefined) continue
      if (field.fresh) {
        fresh[id] = id === helloTurns.id
          ? Object.fromEntries(Object.entries(value as Record<string, TurnInfo>).map(([session, turn]) => [session, turnStatus(turn)]))
          : value
        continue
      }
      const fieldTag = tagFor(field, value)
      tags[id] = fieldTag
      if (!knownTags || knownTags[id] !== fieldTag) shared[id] = value
    }
    Object.assign(fresh, threads(since, fresh[helloTurns.id]))
    const tag = hashHelloTags(tags)
    if (knownTags) return Object.keys(shared).length > 0 ? { tag, tags, fresh, shared } : { tag, tags, fresh }
    if (known === tag) return { tag, tags, fresh }
    return Object.keys(shared).length > 0 ? { tag, tags, fresh, shared } : { tag, tags, fresh }
  }

  return { register, answer }
}
