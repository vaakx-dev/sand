import { slimEntry, slimTail, type Session, type Sessions } from '@sand/chats/contract'
import type { Caller, WireHost } from '@sand/host-hub/contract'
import { modelSettings } from '@sand/model/contract'
import { joinDisposers } from '@sand/util'
import type { ContextCore } from 'drydock'
import { server, sessionCarry, sessionOpened } from '../contract'
import type { LiveSnapshot, OpenedSession } from '../contract/relay'
import { sessionEntries, sessionEntriesRead, sessionOpen, sessionPage, sessionSince } from '../contract/requests'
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
  ctx: ContextCore,
  sessions: Sessions,
  wire: Pick<WireHost, 'handle'>,
  snapshot: (session: string) => LiveSnapshot | undefined,
) => {
  const session = (id: string) => sessions.require(id)
  const opened = async (found: Session, caller: Caller, rest: Pick<OpenedSession, 'entries' | 'partial' | 'carried'>) => {
    const settings = ctx.get(modelSettings)?.state(found)
    const live = snapshot(found.id)
    const entries = live ? slimTail(rest.entries) : rest.entries.map(slimEntry)
    const base: OpenedSession = { info: info(found), ...rest, entries, settings, ...live }
    try {
      const send: WireHost['broadcast'] = (event, payload) => ctx.get(server)?.tell(caller, event, payload)
      const opening = { ...base, send }
      const result: OpenedSession & { send?: typeof send } = await ctx.waterfall(sessionOpened, opening, found)
      const { send: _, ...response } = result
      return response
    } catch {
      return base
    }
  }
  return joinDisposers(
    wire.handle(sessionOpen, async (request, caller) => {
      const found = session(request.session)
      return opened(found, caller, await tailOf(ctx, found))
    }),
    wire.handle(sessionPage, request => {
      const limit = Math.floor(Number(request.limit))
      const size = limit > 0 ? { entries: Math.min(pageLimit, limit) } : {}
      const { entries, more } = session(request.session).page(request.before, size)
      return { entries: entries.map(slimEntry), more }
    }),
    wire.handle(sessionSince, (request, caller) => {
      const found = session(request.session)
      const entries = found.since(request.after)
      return entries ? opened(found, caller, { entries }) : null
    }),
    wire.handle(sessionEntries, request => session(request.session).entries()),
    wire.handle(sessionEntriesRead, request => session(request.session).entriesById(request.entries)),
  )
}
