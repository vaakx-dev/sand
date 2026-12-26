import { llmLimits, llmLimitsWire } from '@sand/accounts/contract'
import {
  type Entry,
  type Session,
  sessionEntry,
  sessionEntryWire,
  sessionRemove,
  sessionRemoveWire,
  sessionUpdate,
  sessionUpdateWire,
} from '@sand/chats/contract'
import type { WireEvent } from '@sand/host-hub/contract'
import { artifactSaved, artifactSavedWire } from '@sand/html/contract'
import {
  toolProgress,
  toolProgressWire,
  toolResult,
  toolResultWire,
  toolStart,
  toolStartWire,
  turnChangeWire,
  type TurnInfo,
  turnPendingWire,
  turnEnd,
  turnEndWire,
  turnStart,
  turnStartWire,
} from '@sand/engine/contract'
import { sessionHeadWire } from '../contract'
import type { ServerContext } from '../context'
import { createProgressCoalescer } from '../stream/progress'
import { sessionRef } from '../stream/wire'
import { isSession } from './serialize'
import type { Audience, Socket } from './sockets'

export type Send = (event: WireEvent<unknown>, payload: unknown, to?: Audience, session?: string) => void

export type Emit = (event: WireEvent<unknown>, payload: unknown, to?: Audience) => void

export type Sees = (socket: Socket, session: string) => boolean

const headOf = ({ data, ...head }: Entry) => head

export const turnStatus = ({ detail, pending, error, ...turn }: TurnInfo): TurnInfo => ({ ...turn, prompt: '' })

export const broadcastToWatchers = (send: Send, sees: Sees): Emit => (event, payload) => {
  if ('watching' in event && typeof event.watching === 'string') {
    const session = event.watching
    return send(event, payload, socket => sees(socket, session))
  }
  if (event.id === turnPendingWire.id && Array.isArray(payload)) {
    return send(event, payload, socket => sees(socket, payload[0]))
  }
  if (event.id === turnChangeWire.id && Array.isArray(payload)) {
    const [ref, info] = payload
    send(event, payload, socket => sees(socket, info.session))
    return send(event, [ref, turnStatus(info)], socket => !sees(socket, info.session))
  }
  send(event, payload)
}

export const forwardEvents = (ctx: ServerContext, send: Send, emit: Emit, sees: Sees) => {
  const watching = (session: Session): Audience => socket => sees(socket, session.id)
  const elsewhere = (session: Session): Audience => socket => !sees(socket, session.id)
  const watchingFamily = (session: Session): Audience => socket => sees(socket, session.id) || (!!session.parent && sees(socket, session.parent))
  const watchingParentOnly = (session: Session): Audience => socket => !sees(socket, session.id) && !!session.parent && sees(socket, session.parent)

  const progress = createProgressCoalescer((call, text, session) =>
    emit(toolProgressWire, [call, text, sessionRef(session)], watching(session)),
  )
  ctx.effect(() => progress.stop)

  const split = (session: Session, event: WireEvent<unknown>, full: unknown, slim: unknown) => {
    send(event, full, watching(session), session.id)
    send(event, slim, elsewhere(session))
  }

  ctx.on(turnStart, (session, prompt) => split(session, turnStartWire, [session, prompt], [session, { ...prompt, content: [] }]))
  ctx.on(turnEnd, (session, result) => {
    progress.flush(session.id)
    send(turnEndWire, [session, { ...result, text: '' }], undefined, session.id)
  })
  ctx.on(llmLimits, limits => send(llmLimitsWire, limits))
  ctx.on(sessionEntry, (session, entry) => {
    send(sessionEntryWire, [session, entry], watching(session), session.id)
    if (entry.type !== 'finish' && entry.type !== 'usage') send(sessionHeadWire, [session, headOf(entry)], elsewhere(session))
  })
  ctx.on(sessionUpdate, session => send(sessionUpdateWire, session))
  ctx.on(sessionRemove, id => send(sessionRemoveWire, id))
  ctx.on(artifactSaved, (conversation, artifact) => {
    if (isSession(conversation)) send(artifactSavedWire, [conversation, artifact])
  })
  ctx.on(toolStart, (call, session, started) => {
    const ref = sessionRef(session)
    send(toolStartWire, [call, ref, started], watching(session), session.id)
    if (session.parent) send(toolStartWire, [{ ...call, input: {} }, ref, started], watchingParentOnly(session))
  })
  ctx.on(toolProgress, (call, text, session) => progress.push(call, text, session))
  ctx.on(toolResult, (result, call, session) => {
    progress.flush(session.id, call.id)
    const outcome = { ...result, content: [] }
    send(toolResultWire, [outcome, { ...call, input: {} }, sessionRef(session)], watchingFamily(session), session.id)
    return undefined
  })
}
