import { llmEvent, type LLMEvent } from '@sand/accounts/contract'
import { sessions, type Session } from '@sand/chats/contract'
import { turnPendingWire } from '@sand/engine/contract'
import { liveSnapshot, llmEventWire, sessionOpened } from '../contract'
import type { ServerContext } from '../context'
import { type Audience, eventFrame, type Socket } from '../socket/sockets'
import { info } from '../socket/serialize'
import { markSeen } from '../threads'
import { createCoalescer } from './coalesce'
import type { LiveTracker } from './live'
import { createWatchers } from './watch'
import { liveEvent, sessionRef } from './wire'

const FRAME_MS = 20

type Publish = (name: string, frame: () => string, to: Audience) => void

export const createStream = (ctx: ServerContext, publish: Publish, tracker: LiveTracker) => {
  const watchers = createWatchers<Socket>()
  const clients = new Set<Socket>()

  const forget = (socket: Socket) => {
    clients.delete(socket)
    watchers.forget(socket)
  }

  const send = (event: LLMEvent, session: Session) => {
    const mark = tracker.sent(session.id)
    const payload = [liveEvent(event), sessionRef(session), ...(mark ? [mark] : [])]
    publish(llmEventWire.id, () => eventFrame(llmEventWire.id, payload), socket => watchers.sees(socket, session.id))
  }

  const coalescer = createCoalescer(send, FRAME_MS)
  ctx.on(llmEvent, (event, session) => {
    for (const socket of clients) if (watchers.sees(socket, session.id)) return coalescer.push(event, session)
  })
  ctx.effect(() => coalescer.stop)

  const snapshot = (session: string) => {
    coalescer.flush(session)
    return tracker.snapshot(session)
  }

  const catchUp = (socket: Socket, session: string) => {
    const found = tracker.snapshot(session)
    if (found) publish(liveSnapshot.id, () => eventFrame(liveSnapshot.id, [session, found]), client => client === socket)
  }

  const focus = async (socket: Socket, session: string | undefined, firstVisit = false) => {
    if (session) coalescer.flush(session)
    clients.add(socket)
    watchers.focus(socket, session)
    if (!session) return
    catchUp(socket, session)
    const store = ctx.get(sessions)
    const chat = store && markSeen(store, session)
    if (!chat) return
    const { pending } = await ctx.waterfall(sessionOpened, { info: info(chat), entries: [] }, chat)
    if (pending && (!firstVisit || pending.length) && watchers.sees(socket, session)) {
      publish(turnPendingWire.id, () => eventFrame(turnPendingWire.id, [session, pending]), client => client === socket)
    }
  }

  const watch = (socket: Socket, sessions: string[]) => {
    const unique = new Set(sessions)
    for (const session of unique) coalescer.flush(session)
    clients.add(socket)
    watchers.watch(socket, sessions)
    for (const session of unique) catchUp(socket, session)
  }

  return { focus, watch, snapshot, forget, focused: watchers.focused, sees: watchers.sees, flush: coalescer.flush }
}
