import type { Request } from '@sand/host-hub/contract'
import {
  helloUpdates,
  updatesApply,
  updatesChange,
  updatesChannel,
  updatesCheck,
  updatesDismiss,
  updatesLater,
  updatesState,
  type ReleaseInfo,
  type UpdateChannel,
  type UpdateState,
} from '../../contract'
import { pcHello, type pcs, pcsChange, type wire } from '@sand/devices-contract'
import { errorMessage } from '@sand/util'
import { derive, onTimeout, pulse, sig } from '@sand/reactive'
import type { Context } from 'drydock'
import { isSettled, runStatus, type Run, type RunStatus } from './run'
import { canUpdate, pcStatus, pickTarget, type Pc, type PcStatus } from './status'

export interface PcView extends Pc {
  status: PcStatus
}

export interface RunRow {
  key: string
  pc?: PcView
  status: RunStatus
}

const without = <T>(map: Map<string, T>, key: string) => {
  const next = new Map(map)
  next.delete(key)
  return next
}

const withEntry = <T>(map: Map<string, T>, key: string, value: T) => new Map(map).set(key, value)

const isState = (value: unknown): value is UpdateState => typeof value === 'object' && value !== null && 'phase' in value

export const createFleet = (ctx: Context<{ wire: typeof wire; pcs: typeof pcs }>) => {
  const changes = pulse(ctx, [pcsChange, pcHello])
  const states = sig(new Map<string, UpdateState>())
  const failures = sig(new Map<string, string>())
  const run = sig<Run | undefined>(undefined)
  const busy = sig(false)

  const call = <I, O>(key: string, request: Request<I, O>, input: I) => ctx.wire.call(request, input, key)
  const here = () => ctx.pcs.here().id

  const store = (key: string, state: unknown) => {
    if (isState(state)) states.set(withEntry(states.get(), key, state))
  }

  const load = (key: string) => {
    const greeted = ctx.wire.hello(helloUpdates, key)
    if (greeted) {
      store(key, greeted)
      return Promise.resolve()
    }
    return call(key, updatesState, {}).then(state => store(key, state), () => {})
  }

  const pcs = changes.read<Pc[]>(() => {
    const known = states.get()
    const failed = failures.get()
    return ctx.pcs.list().map(pc => ({ key: pc.id, name: pc.name, home: pc.home, online: pc.online, state: known.get(pc.id), failure: failed.get(pc.id) }))
  })

  const channel = derive<UpdateChannel | undefined>(() => {
    const known = states.get()
    return known.get(here())?.channel ?? [...known.values()][0]?.channel
  })

  const target = derive<ReleaseInfo | undefined>(() => {
    const online = new Set(pcs.get().filter(pc => pc.online).map(pc => pc.key))
    return pickTarget([...states.get()].filter(([key]) => online.has(key)).map(([, state]) => state), channel.get())
  })

  const views = derive<PcView[]>(() => pcs.get().map(pc => ({ ...pc, status: pcStatus(pc, target.get(), channel.get()) })))

  const pending = derive(() => views.get().filter(pc => canUpdate(pc.status) && pc.status.kind !== 'failed'))

  const runRows = derive<RunRow[]>(() => {
    const current = run.get()
    if (!current) return []
    const byKey = new Map(views.get().map(pc => [pc.key, pc]))
    return current.keys.map(key => ({ key, pc: byKey.get(key), status: runStatus(byKey.get(key), current.build) }))
  })

  const runFinished = derive(() => Boolean(run.get()) && runRows.get().every(row => isSettled(row.status)))

  const review = derive(() => {
    const release = target.get()
    if (!release || release.build.id === run.get()?.build || !runFinished.get()) return
    const failed = runRows.get().filter(row => row.status.kind === 'failed' && row.pc && canUpdate(row.pc.status))
    if (failed.length) return failed.map(row => row.key)
  })

  const seen = new Set<string>()
  const refresh = () => {
    for (const pc of pcs.get()) {
      if (!pc.online) seen.delete(pc.key)
      else if (!seen.has(pc.key)) {
        seen.add(pc.key)
        void load(pc.key)
      }
    }
  }

  ctx.on(pcHello, pc => {
    seen.add(pc)
    void load(pc)
  })
  ctx.effect(() => ctx.wire.on(updatesChange, (state, key) => store(key, state), { from: 'all' }))
  ctx.on(pcsChange, refresh)
  onTimeout(refresh)

  const everyOnline = <I>(request: Request<I, UpdateState>, input: I) =>
    Promise.all(
      pcs
        .get()
        .filter(pc => pc.online && pc.state)
        .map(pc =>
          call(pc.key, request, input).then(
            state => store(pc.key, state),
            () => {},
          ),
        ),
    )

  const guarded = async (work: () => Promise<unknown>) => {
    if (busy.get()) return
    busy.set(true)
    await work().catch(() => {})
    busy.set(false)
  }

  const applyOn = async (key: string, release: ReleaseInfo) => {
    failures.set(without(failures.get(), key))
    try {
      if (states.get().get(key)?.channel !== release.channel) store(key, await call(key, updatesChannel, { channel: release.channel }))
      store(key, await call(key, updatesApply, { build: release.build.id }))
    } catch (error) {
      await call(key, updatesState, {}).then(state => store(key, state), () => {})
      failures.set(withEntry(failures.get(), key, errorMessage(error)))
    }
  }

  const update = async (keys: string[]) => {
    const release = target.get()
    if (!release || !keys.length) return
    const local = here()
    const remote = keys.filter(key => key !== local)
    const ordered = keys.includes(local) ? [...remote, local] : remote
    run.set({ build: release.build.id, name: release.name, keys: ordered })
    await Promise.all(remote.map(key => applyOn(key, release)))
    if (keys.includes(local)) await applyOn(local, release)
  }

  const retry = (key: string) => {
    const current = run.get()
    const release = target.get()
    if (!release) return
    if (!current || current.build !== release.build.id) return update([key])
    if (!current.keys.includes(key)) run.set({ ...current, keys: [...current.keys, key] })
    return applyOn(key, release)
  }

  const dismiss = (key: string, id: string) =>
    call(key, updatesDismiss, { id }).then(
      state => store(key, state),
      () => {},
    )

  const finish = () => {
    run.set(undefined)
    failures.set(new Map())
  }

  return {
    pcs: views,
    pending,
    target,
    channel,
    run,
    runRows,
    runFinished,
    review,
    busy,
    update,
    retry,
    dismiss,
    finish,
    check: () => guarded(async () => {
      if (runFinished.get()) finish()
      await everyOnline(updatesCheck, {})
    }),
    later: () => guarded(() => everyOnline(updatesLater, {})),
    setChannel: (next: UpdateChannel) => guarded(() => everyOnline(updatesChannel, { channel: next })),
  }
}

export type Fleet = ReturnType<typeof createFleet>
