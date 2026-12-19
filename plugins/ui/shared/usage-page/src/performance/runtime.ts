import { agents } from '@sand/agents/contract'
import { type Session, sessions } from '@sand/chats/contract'
import { type ChatUse, machineRead, processes } from '@sand/processes/contract'
import { pageLeft, server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { type Context, definePlugin } from 'drydock'
import { type ChatPlace, type ChatRow, performanceChange, performanceUnwatch, watchRequest } from './contract'
import { pack } from './packed'
import { shown } from './precision'
import { History } from './series'
import { Watchers } from './watchers'

const LIVE_MS = 10_000

const UNKNOWN_CHAT = 'A chat'

const placeOf = (session: Session, isAgent: boolean): ChatPlace =>
  isAgent ? { kind: 'bot' } : { kind: 'thread', cwd: session.cwd, project: session.project, quick: session.kind === 'quick' }

const named = (ctx: Context, chat: ChatUse): ChatRow => {
  const session = ctx.get(sessions)?.open(chat.conversation)
  if (!session) return { ...chat, title: UNKNOWN_CHAT, place: { kind: 'bot' } }
  const agent = ctx.get(agents)?.get(session.id)
  const isAgent = Boolean(agent && agent.role !== 'thread')
  const title = (isAgent && agent?.name ? agent.name : session.title) ?? UNKNOWN_CHAT
  return { ...chat, title, place: placeOf(session, isAgent) }
}

export default definePlugin({
  name: 'performance',
  description:
    "Sends the Performance page this PC's memory and CPU over time and what each chat, sand and other apps use, with the chats named, then only what changes while the page is open",
  inject: { processes },
  apply(ctx) {
    const history = new History()
    const report = async () => {
      const { bars, ...found } = await ctx.processes.performance('15m')
      const snapshot = shown({ ...found, chats: found.chats.map(chat => named(ctx, chat)) })
      return { ...snapshot, series: history.series(Date.now()) }
    }
    const watchers = new Watchers({
      report,
      tell: (caller, change) => ctx.get(server)?.tell(caller, performanceChange, change),
      fail: error => ctx.report(error),
      everyMs: LIVE_MS,
    })
    ctx.on(pageLeft, caller => watchers.leave(caller))
    ctx.on(machineRead, reading => {
      history.add(reading)
      watchers.heard(reading.at)
    })
    ctx.watch(
      server,
      found =>
        found &&
        joinDisposers(
          found.handle(watchRequest, ({ range, compact }, caller) => watchers.watch(caller, range, compact).then(pack)),
          found.handle(performanceUnwatch, (_, caller) => watchers.leave(caller)),
        ),
    )
  },
})
