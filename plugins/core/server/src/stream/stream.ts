import { llmEvent, type LLMEvent } from '@sand/accounts/contract'
import type { Session } from '@sand/chats/contract'
import { liveSnapshot, llmEventWire } from '../contract'
import type { ServerContext } from '../context'
import { type Audience, eventFrame, type Socket } from '../socket/sockets'
import { createCoalescer } from './coalesce'
import type { LiveTracker } from './live'
import { createWatchers } from './watch'
import { liveEvent, sessionRef } from './wire'

const FRAME_MS = 20

type Publish = (name: string, frame: () => string, to: Audience) => void

export const createStream = (ctx: ServerContext, publish: Publish, tracker: LiveTracker) => {
  const watchers = createWatchers<Socket>()

  const send = (event: LLMEvent, session: Session) => {
    const mark = tracker.sent(session.id)
    const payload = [liveEvent(event), sessionRef(session), ...(mark ? [mark] : [])]
    publish(llmEventWire.id, () => eventFrame(llmEventWire.id, payload), socket => watchers.sees(socket, session.id))
  }

  const coalescer = createCoalescer(send, FRAME_MS)
  ctx.on(llmEvent, coalescer.push)
  ctx.effect(() => coalescer.stop)

  const snapshot = (session: string) => {
    coalescer.flush(session)
    return tracker.snapshot(session)
  }

  const catchUp = (socket: Socket, session: string) => {
    const found = tracker.snapshot(session)
    if (found) publish(liveSnapshot.id, () => eventFrame(liveSnapshot.id, [session, found]), client => client === socket)
  }

  const focus = (socket: Socket, session: string | undefined) => {
    const added = session && !watchers.sees(socket, session)
    if (added) coalescer.flush(session)
    watchers.focus(socket, session)
    if (added) catchUp(socket, session)
  }

  const watch = (socket: Socket, sessions: string[]) => {
    const added = [...new Set(sessions)].filter(session => !watchers.sees(socket, session))
    for (const session of added) coalescer.flush(session)
    watchers.watch(socket, sessions)
    for (const session of added) catchUp(socket, session)
  }

  return { focus, watch, snapshot, forget: watchers.forget, focused: watchers.focused, sees: watchers.sees, flush: coalescer.flush }
}
