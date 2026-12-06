import type { Session, Sessions } from '@sand/chats/contract'
import type { WireHost } from '@sand/host-hub/contract'
import { modelSettings } from '@sand/model/contract'
import { joinDisposers } from '@sand/util'
import type { ContextCore } from 'drydock'
import { sessionCarry, sessionOpened } from '../contract'
import type { LiveSnapshot, OpenedSession } from '../contract/relay'
import { sessionEntries, sessionOpen, sessionPage, sessionSince, sessionTails, type SessionTail } from '../contract/requests'
import type { ServerContext } from '../context'
import { info } from '../socket/serialize'

const pageLimit = 200
const tailPreviewEntries = 8
const tailPreviewBytes = 24_000
const baseCarried = ['settings']

const tailOf = async (ctx: ContextCore, session: Session) => {
  const { entries, more } = session.page()
  const oldest = entries[0]
  const carried = more && oldest ? session.carried(oldest.id, await ctx.waterfall(sessionCarry, baseCarried)) : []
  return { entries, partial: true, ...(carried.length && { carried }) }
}

export const pagingRequests = (
  ctx: ServerContext,
  sessions: Sessions,
  wire: Pick<WireHost, 'handle'>,
  snapshot: (session: string) => LiveSnapshot | undefined,
) => {
  const session = (id: string) => sessions.require(id)
  const opened = (found: Session, rest: Pick<OpenedSession, 'entries' | 'partial' | 'carried'>) => {
    const settings = ctx.get(modelSettings)?.state(found)
    const base: OpenedSession = { info: info(found), ...rest, settings, ...snapshot(found.id) }
    return ctx.waterfall(sessionOpened, base, found)
  }
  return joinDisposers(
    wire.handle(sessionOpen, async request => {
      const found = session(request.session)
      return opened(found, await tailOf(ctx, found))
    }),
    wire.handle(sessionTails, request => {
      const entries = request.entries ?? tailPreviewEntries
      const result: Record<string, SessionTail> = {}
      for (const id of request.sessions) {
        const found = sessions.open(id)
        if (!found) continue
        const { entries: list, more } = found.page(undefined, { entries, bytes: tailPreviewBytes })
        result[id] = { entries: list, partial: more }
      }
      return result
    }),
    wire.handle(sessionPage, request => {
      const limit = Math.floor(Number(request.limit))
      const size = limit > 0 ? { entries: Math.min(pageLimit, limit) } : {}
      return session(request.session).page(request.before, size)
    }),
    wire.handle(sessionSince, request => {
      const found = session(request.session)
      const entries = found.since(request.after)
      return entries ? opened(found, { entries }) : null
    }),
    wire.handle(sessionEntries, request => session(request.session).entries()),
  )
}
