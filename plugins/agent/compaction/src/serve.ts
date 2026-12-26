import { type Conversation, turns } from '@sand/engine/contract'
import { type OpenedSession, type Server, sessionOpened } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import {
  type Compacted,
  contextChange,
  contextCompact,
  contextGet,
  contextUsage,
  type ContextUsage,
  helloIdleShares,
  type IdleShares,
  idleSharesChange,
  idleSharesSet,
} from './contract'

interface IdleSetting {
  current(): IdleShares
  set(next: IdleShares): Promise<IdleShares>
}

interface Actions {
  read(conversation: Conversation): Promise<ContextUsage | undefined>
  compact(session: string): Promise<Compacted>
  idle: IdleSetting
}

export const serveContext = (ctx: Context, server: Server, { read, compact, idle }: Actions) => {
  const compacting = new Map<string, ContextUsage>()
  return joinDisposers(
    ctx.on(sessionOpened, (opened: OpenedSession & { send?: Server['broadcast'] }, session) => {
      const usage = compacting.get(session.id)
      if (usage) opened.send?.(contextChange, [session.id, usage])
      return opened
    }),
    server.handle(contextGet, ({ session }) => {
      const conversation = ctx.get(turns)?.open(session)
      return conversation ? read(conversation) : undefined
    }),
    server.handle(contextCompact, ({ session }) => compact(session)),
    server.hello(helloIdleShares, idle.current),
    server.handle(idleSharesSet, async next => {
      const saved = await idle.set(next)
      server.broadcast(idleSharesChange, saved)
      return saved
    }),
    ctx.on(contextUsage, (conversation, usage) => {
      if (usage.compacting) compacting.set(conversation.id, usage)
      else compacting.delete(conversation.id)
      const change = { ...contextChange, watching: conversation.id }
      server.broadcast(change, [conversation.id, usage])
    }),
  )
}
