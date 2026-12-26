import { slimEntry, slimTail, type Session, type Sessions } from '@sand/chats/contract'
import type { WireHost } from '@sand/host-hub/contract'
import { modelSettings } from '@sand/model/contract'
import { joinDisposers } from '@sand/util'
import type { ContextCore } from 'drydock'
import { sessionCarry, sessionOpened } from '../contract'
import type { LiveSnapshot, OpenedSession } from '../contract/relay'
import { sessionEntries, sessionEntriesRead, sessionOpen, sessionPage, sessionSince } from '../contract/requests'
import type { ServerContext } from '../context'
import { info } from '../socket/serialize'

const pageLimit = 200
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
  const opened = async (found: Session, rest: Pick<OpenedSession, 'entries' | 'partial' | 'carried'>) => {
    const settings = ctx.get(modelSettings)?.state(found)
    const live = snapshot(found.id)
    const entries = live ? slimTail(rest.entries) : rest.entries.map(slimEntry)
    const base: OpenedSession = { info: info(found), ...rest, entries, settings, ...live }
    try {
      return await ctx.waterfall(sessionOpened, base, found)
    } catch {
      return base
    }
  }
  return joinDisposers(
    wire.handle(sessionOpen, async request => {
      const found = session(request.session)
      return opened(found, await tailOf(ctx, found))
    }),
    wire.handle(sessionPage, request => {
      const limit = Math.floor(Number(request.limit))
      const size = limit > 0 ? { entries: Math.min(pageLimit, limit) } : {}
      const { entries, more } = session(request.session).page(request.before, size)
      return { entries: entries.map(slimEntry), more }
    }),
    wire.handle(sessionSince, request => {
      const found = session(request.session)
      const entries = found.since(request.after)
      return entries ? opened(found, { entries }) : null
    }),
    wire.handle(sessionEntries, request => session(request.session).entries()),
    wire.handle(sessionEntriesRead, request => session(request.session).entriesById(request.entries)),
  )
}
