import { isPcUnavailable, type PcView, pcHello, pcs, pcsChange, wire } from '@sand/devices-contract'
import { featureState, featuresSet } from '@sand/features/contract'
import { unanswered } from '@sand/host-hub/contract'
import { projects } from '@sand/web-client/contract'
import { owned, pulse, sig, type Sig } from '@sand/reactive'
import { tildeHome } from '@sand/util'
import type { Context } from 'drydock'
import { applied } from '../change'
import { type ChatPlace, type PcChange, performanceChange, performanceUnwatch, type Range, watchRequest } from '../contract'
import { unpack } from '../packed'
import { type CachedReport, readCachedReports, saveCachedReports } from './integrations/cache'

const GUARD = 'memory-guard'
const TIMEOUT_MS = 5_000
const SAVE_MS = 30_000
const MAX_BACKOFF_MS = 60_000

interface Heard {
  data?: CachedReport
  error?: string
}

interface Watch {
  retry?: ReturnType<typeof setTimeout>
  ready?: boolean
}

type ModelContext = Context<{ wire: typeof wire; pcs: typeof pcs }>

const homeFirst = (first: PcView, second: PcView) => Number(second.home) - Number(first.home) || first.name.localeCompare(second.name)

function reason(error: unknown) {
  if (unanswered(error) || (isPcUnavailable(error) && error.unavailable.reason === 'unsupported')) return 'Usage is disabled or unavailable on this PC.'
  const message = error instanceof Error ? error.message : String(error)
  return /timed? ?out|got no answer within/i.test(message) ? 'No response within 5 seconds.' : message
}

export function createModel(ctx: ModelContext) {
  const changes = pulse(ctx, [pcsChange, pcHello], [pcs, featureState])
  const range = sig<Range>('15m')
  const heard = new Map<string, Sig<Heard>>()
  const watches = new Map<string, Watch>()
  const choosing = sig<boolean | undefined>(undefined)
  const guardError = sig('')
  let save: ReturnType<typeof setTimeout> | undefined

  function state(pc: string) {
    let entry = heard.get(pc)
    if (!entry) {
      entry = sig<Heard>({})
      heard.set(pc, entry)
    }
    return entry
  }

  for (const [id, data] of Object.entries(readCachedReports())) state(id).set({ data })

  function flush() {
    if (!save) return
    clearTimeout(save)
    save = undefined
    const reports: Record<string, CachedReport> = {}
    for (const [pc, entry] of heard) {
      const { data } = entry.get()
      if (data) reports[pc] = data
    }
    saveCachedReports(reports)
  }

  function remember(pc: string, data: CachedReport) {
    state(pc).set({ data })
    save ??= setTimeout(flush, SAVE_MS)
  }

  function forget(pc: string) {
    clearTimeout(watches.get(pc)?.retry)
    watches.delete(pc)
  }

  async function watch(pc: string, delay = TIMEOUT_MS) {
    forget(pc)
    const active: Watch = {}
    watches.set(pc, active)
    const asked = range.get()
    try {
      const reply = await ctx.wire.call(watchRequest, { range: asked, compact: true }, pc, { timeout: TIMEOUT_MS })
      if (watches.get(pc) !== active) return
      const report = unpack(reply)
      const legacy = 'bars' in report
      if (legacy && asked !== range.get()) return void watch(pc)
      active.ready = true
      remember(pc, legacy ? { report, range: asked } : { report })
    } catch (error) {
      if (watches.get(pc) !== active) return
      state(pc).update(old => ({ ...old, error: reason(error) }))
      active.retry = setTimeout(() => {
        if (ctx.pcs.online(pc)) void watch(pc, Math.min(MAX_BACKOFF_MS, delay * 2))
        else forget(pc)
      }, delay)
    }
  }

  function changed(change: PcChange, pc: string) {
    const data = state(pc).get().data
    if (watches.get(pc)?.ready && data) remember(pc, { ...data, report: applied(data.report, change) })
  }

  function sync() {
    const online = new Set(
      ctx.pcs
        .list()
        .filter(pc => pc.online)
        .map(pc => pc.id),
    )
    for (const pc of watches.keys()) if (!online.has(pc)) forget(pc)
    for (const pc of online) if (!watches.has(pc)) void watch(pc)
  }

  function open() {
    const stopChanges = ctx.wire.on(performanceChange, changed, { from: 'all' })
    const stopSync = ctx.on(pcsChange, sync)
    const stopHello = ctx.on(pcHello, (pc, retagged) => {
      const active = watches.get(pc)
      if (active && !active.ready && !active.retry && !retagged) return
      if (ctx.pcs.online(pc)) void watch(pc)
    })
    window.addEventListener('pagehide', flush)
    sync()
    return () => {
      stopSync()
      stopHello()
      stopChanges()
      window.removeEventListener('pagehide', flush)
      flush()
      for (const pc of watches.keys()) {
        forget(pc)
        void ctx.wire.call(performanceUnwatch, {}, pc).catch(error => {
          if (!isPcUnavailable(error)) ctx.report(error)
        })
      }
    }
  }

  function guard() {
    changes.version.get()
    return choosing.get() ?? ctx.get(featureState)?.on(GUARD)
  }

  return {
    range,
    state,
    open,
    guard,
    guardError,
    choosing,
    machines: owned(ctx, () => changes.read(() => ctx.pcs.list().toSorted(homeFirst))),
    retry(pc: string) {
      if (!watches.has(pc)) return
      state(pc).update(({ data }) => ({ data }))
      void watch(pc)
    },
    where(place: ChatPlace, device: string) {
      if (place.kind === 'bot') return 'bot'
      return ctx.get(projects)?.shown({ path: place.cwd, device, project: place.project, quick: place.quick }).name ?? tildeHome(place.cwd)
    },
    choose(next: Range) {
      if (range.get() === next) return
      range.set(next)
      for (const [pc, active] of [...watches]) {
        if (active.ready && state(pc).get().data?.range) void watch(pc)
      }
    },
    async setGuard(on: boolean) {
      guardError.set('')
      choosing.set(on)
      const online = ctx.pcs.list().filter(pc => pc.online)
      const results = await Promise.allSettled(online.map(async pc => ctx.wire.call(featuresSet, { changes: { [GUARD]: on } }, pc.id, { timeout: TIMEOUT_MS })))
      choosing.set(undefined)
      guardError.set(results.flatMap((result, i) => (result.status === 'rejected' ? [`${online[i]!.name}: ${reason(result.reason)}`] : [])).join(' · '))
    },
  }
}

export type Model = ReturnType<typeof createModel>
