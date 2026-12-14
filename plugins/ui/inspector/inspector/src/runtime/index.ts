import { llm } from '@sand/accounts/contract'
import { type Entry, type Session, sessionEntry, sessionRemove, sessions, type Sessions } from '@sand/chats/contract'
import { isPcUnavailable, peers } from '@sand/devices-contract'
import { orchestrator } from '@sand/orchestrator/contract'
import { server } from '@sand/server/contract'
import { joinThreadUsage, threadFamily, threadUsage, type ThreadUsage } from '@sand/usage/contract'
import { joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { editorOpen, editorsList, usageThread, usageThreadChange } from '../contract'
import { detect } from './editors'
import { openFolder } from './open'
import { launch, system } from './system'

const CHANGE_COALESCE_MS = 250

export default definePlugin({
  name: 'inspector-runtime',
  description: 'Lists local editors and opens thread folders, and computes thread and subagent usage costs across paired PCs',
  inject: { sessions },
  apply(ctx) {
    const cachedUsage = new Map<string, Entry[]>()
    const pending = new Map<string, number>()
    let generation = 0
    let stopped = false

    const cachedSessions: Sessions = {
      ...ctx.sessions,
      entriesIn(session, type, since = 0) {
        if (type !== 'usage' || since !== 0) return ctx.sessions.entriesIn(session, type, since)
        let entries = cachedUsage.get(session)
        if (!entries) {
          entries = ctx.sessions.entriesIn(session, 'usage')
          cachedUsage.set(session, entries)
        }
        return entries
      },
    }

    const awayFrom = (session: string) => threadFamily(ctx.sessions, session).flatMap(id => ctx.get(orchestrator)?.elsewhere(id) ?? [])

    const usageThere = (pc: string, session: string, root: string) =>
      ctx
        .get(peers)
        ?.call(pc, usageThread, { session, root })
        .catch(error => {
          if (!isPcUnavailable(error)) ctx.report(error)
        })

    const usageOf = async (session: string, root = session) => {
      const here = threadUsage({ sessions: cachedSessions, llm: ctx.get(llm) }, session, root)
      const there = await Promise.all(awayFrom(session).map(({ thread, pc }) => usageThere(pc, thread, root)))
      return joinThreadUsage(here, there.filter(usage => usage !== undefined))
    }

    const rootOf = (session: Session): string => {
      const parent = session.parent ? ctx.sessions.open(session.parent) : undefined
      return parent ? rootOf(parent) : session.id
    }

    const flush = (root: string) => {
      pending.delete(root)
      if (stopped) return
      void usageOf(root).then(
        usage => {
          if (!stopped) ctx.get(server)?.broadcast(usageThreadChange, usage)
        },
        error => {
          if (!stopped) ctx.report(error)
        },
      )
    }

    const scheduleChanged = (session: Session) => {
      if (stopped) return
      const root = rootOf(session)
      const version = ++generation
      pending.set(root, version)
      void Bun.sleep(CHANGE_COALESCE_MS).then(() => {
        if (stopped || pending.get(root) !== version) return
        flush(root)
      })
    }

    const changedAway = ({ session }: ThreadUsage) => {
      const starter = ctx.get(orchestrator)?.starterOf(session)
      const parent = starter && ctx.sessions.open(starter.id)
      if (parent) scheduleChanged(parent)
    }

    ctx.effect(() => () => {
      stopped = true
      pending.clear()
      cachedUsage.clear()
    })

    ctx.on(sessionEntry, (session, entry) => {
      if (entry.type !== 'usage') return
      const cached = cachedUsage.get(session.id)
      if (cached) cached.push(entry)
      scheduleChanged(session)
    })
    ctx.on(sessionRemove, id => {
      cachedUsage.delete(id)
      pending.delete(id)
    })
    ctx.watch(peers, found => found?.on(usageThreadChange, changedAway))
    ctx.watch(server, found =>
      found
        ? joinDisposers(
            found.handle(editorsList, () => detect(system)),
            found.handle(editorOpen, input => openFolder(input, system, launch)),
            found.handle(usageThread, ({ session, root }) => usageOf(session, root)),
          )
        : undefined,
    )
  },
})
