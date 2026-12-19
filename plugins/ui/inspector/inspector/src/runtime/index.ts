import { llm } from '@sand/accounts/contract'
import { type Entry, type Session, sessionEntry, sessionRemove, sessions, type Sessions } from '@sand/chats/contract'
import { isPcUnavailable, peers } from '@sand/devices-contract'
import { orchestrator } from '@sand/orchestrator/contract'
import type { Caller } from '@sand/host-hub/contract'
import { pageLeft, server } from '@sand/server/contract'
import { joinThreadUsage, threadFamily, threadUsage } from '@sand/usage/contract'
import { grouped, joinDisposers } from '@sand/util'
import { definePlugin } from 'drydock'
import { editorOpen, editorsList, usageThread, usageThreadChange, usageThreadDirty, usageThreadLeave } from '../contract'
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
    const viewers = new Map<string, Map<string, Caller>>()
    const leave = (session: string, watch: string) => {
      const watching = viewers.get(session)
      watching?.delete(watch)
      if (!watching?.size) {
        viewers.delete(session)
        pending.delete(session)
      }
      if (!viewers.size) cachedUsage.clear()
    }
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
      const sessions = viewers.has(session) ? cachedSessions : ctx.sessions
      const here = threadUsage({ sessions, llm: ctx.get(llm) }, session, root)
      const there = await Promise.all(awayFrom(session).map(({ thread, pc }) => usageThere(pc, thread, root)))
      return joinThreadUsage(here, there.filter(usage => usage !== undefined))
    }

    const schedule = (root: string) => {
      const version = ++generation
      pending.set(root, version)
      void Bun.sleep(CHANGE_COALESCE_MS).then(async () => {
        if (stopped || pending.get(root) !== version || !viewers.has(root)) return
        try {
          const usage = await usageOf(root)
          if (!stopped && pending.get(root) === version && viewers.has(root)) ctx.get(server)?.broadcast(usageThreadChange, usage)
        } catch (error) {
          if (!stopped) ctx.report(error)
        } finally {
          if (pending.get(root) === version) pending.delete(root)
        }
      })
    }

    const scheduleChanged = (session: Session) => {
      if (stopped) return
      let current: Session | undefined = session
      const seen = new Set<string>()
      while (current && !seen.has(current.id)) {
        seen.add(current.id)
        if (viewers.has(current.id)) schedule(current.id)
        if (!current.parent) {
          if (ctx.get(orchestrator)?.starterOf(current.id)?.pc) ctx.get(server)?.broadcast(usageThreadDirty, current.id)
          break
        }
        current = ctx.sessions.open(current.parent)
      }
    }

    const changedAway = (session: string) => {
      const starter = ctx.get(orchestrator)?.starterOf(session)
      const parent = starter && ctx.sessions.open(starter.id)
      if (parent) scheduleChanged(parent)
    }

    ctx.on(pageLeft, caller => {
      for (const [session, watching] of viewers) {
        for (const [watch, owner] of watching) if (owner === caller) leave(session, watch)
      }
    })

    ctx.effect(() => () => {
      stopped = true
      viewers.clear()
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
      viewers.delete(id)
      pending.delete(id)
    })
    ctx.watch(peers, found => found?.on(usageThreadDirty, changedAway))
    ctx.watch(server, found =>
      found
        ? joinDisposers(
            found.handle(editorsList, () => detect(system)),
            found.handle(editorOpen, input => openFolder(input, system, launch)),
            found.handle(usageThread, ({ session, root, watch }, caller) => {
              if (watch) grouped(viewers, session, () => new Map()).set(watch, caller)
              return usageOf(session, root)
            }),
            found.handle(usageThreadLeave, ({ session, watch }) => leave(session, watch)),
          )
        : undefined,
    )
  },
})
