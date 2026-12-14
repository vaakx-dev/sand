import type { HostOptions } from '@sand/host-daemon/contract'
import { connectionLog } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { createBackoff } from './backoff'
import { type FailedPlugin, type HostAnswer, type HostCall, listFailed, type RuntimeChange, type RuntimeMessage, type RuntimeReason, type Runtimes, type SwapResult } from './contract'
import { forceKill, running, stopAll, terminate } from './kill'
import { createLauncher, type Launched } from './launch'
import { restoredText } from './notices'
import { createPipeServer, type ReattachInfo } from './pipe'
import { createSafeMode } from './safe'
import { adoptedChild, sendTo, type Child } from './spawn'
import { createWaiters } from './waiters'
import { watchRuntime } from './watchdog'
import type { Socket } from 'node:net'

interface SupervisorEvents {
  runtimes(): void
  changed(change: RuntimeChange): void
  failed(error: string): void
  good(): void
  restore(): Promise<string[]>
  asked(runtime: string, call: HostCall): Promise<HostAnswer>
}

export const createSupervisor = (options: HostOptions & { heartbeatMs?: number }, main: () => string, events: SupervisorEvents, startSafe: boolean, detached = true) => {
  const safeMode = createSafeMode(startSafe)
  let current: Child | undefined
  let fenced: Child | undefined
  let watchdog: ReturnType<typeof watchRuntime> | undefined
  let lastError: string | undefined
  let lastFailed: FailedPlugin[] = []
  let lastSwap: SwapResult | undefined
  let announce = false
  let restoreTried = false
  let started = false
  let stopping = false
  let detaching = false
  let pipeListening: Promise<void> | undefined
  let swapping: Promise<boolean> | undefined
  let queued: { reason: RuntimeReason; result: PromiseWithResolvers<boolean> } | undefined
  const draining = new Set<Child>()
  const adopted = new Map<string, Child>()
  const drainTimers = new Map<Child, Timer>()
  const waiters = createWaiters()
  const backoff = createBackoff(() => {
    if (!current) void swap('crash')
  })

  const handover = new Set<string>()
  let retired: PromiseWithResolvers<void> | undefined

  const held = () => new Set([...draining].flatMap(child => child.activity.sessions))

  const release = (sessions: string[]) => {
    const still = held()
    const free = sessions.filter(id => !still.has(id))
    if (!current) {
      for (const id of free) handover.add(id)
      return
    }
    if (free.length) sendTo(current, { type: 'release', sessions: free })
  }

  const receive = (child: Child, message: RuntimeMessage) => {
    if (child === fenced) return
    const monitor = child === current ? watchdog : undefined
    if (message.type === 'pong') return monitor?.pong(message.sequence)
    monitor?.activity()
    if (message.type === 'ready') {
      child.failed = message.failed
      return launcher.ready(child, message.url)
    }
    if (message.type === 'failed') return launcher.failed(child, message.failed)
    if (message.type === 'call') {
      return void events.asked(child.id, message).then(answer => {
        if (child === fenced) return
        const sent = sendTo(child, { type: 'answer', id: message.id, ...answer })
        if (sent && answer.error === undefined) monitor?.rpc()
      })
    }
    if (message.type === 'handed') return release(message.sessions)
    if (message.type === 'drained') {
      child.drained = true
      return
    }
    const before = child.activity.sessions
    child.activity = message.activity
    if (child.state === 'draining') release(before.filter(id => !message.activity.sessions.includes(id)))
    settleRetired()
  }

  const launcher = createLauncher(main, options.home, detached)

  const findChild = (id: string) => launcher.find(id) ?? adopted.get(id)

  const adopt = (info: ReattachInfo, socket: Socket) => {
    if (stopping || detaching) return void socket.destroy()
    const existing = adopted.get(info.id)
    if (existing) {
      existing.socket = socket
      existing.activity = info.activity
      return
    }
    const child = adoptedChild(info, socket)
    adopted.set(child.id, child)
    draining.add(child)
    drainTimers.set(
      child,
      setTimeout(() => terminate(child), options.drainTimeout),
    )
    if (current && child.activity.sessions.length) sendTo(current, { type: 'hold', sessions: child.activity.sessions })
    events.runtimes()
  }

  const pipe = createPipeServer(options.home, {
    hello: (id, _pid, socket) => Boolean(launcher.attach(id, socket)),
    reattach: adopt,
    message: (id, message) => {
      const child = findChild(id)
      if (child) receive(child, message)
    },
    close: (id, socket) => {
      const child = findChild(id)
      if (!child || child.socket !== socket) return
      if (!stopping && !detaching && !child.drained && child !== fenced) {
        connectionLog('pipe.closed', { runtime: id, pid: child.pid, state: child.state, sessions: child.activity.sessions.length })
      }
      child.socket = undefined
      if (!child.proc) {
        adopted.delete(id)
        exited(child, child.drained ? 0 : 1)
      }
    },
  })

  const live = () => (current ? [current, ...draining] : [...draining])

  const working = () => live().some(child => running(child) && child.activity.sessions.length > 0)

  const settleRetired = () => {
    if (retired && !working()) retired.resolve()
  }

  const retire = () => {
    if (retired) return retired.promise
    retired = Promise.withResolvers<void>()
    stopping = true
    watchdog?.stop()
    backoff.clear()
    if (current) sendTo(current, { type: 'drain' })
    settleRetired()
    return retired.promise
  }

  const detach = () => {
    if (detaching || stopping) return
    detaching = true
    watchdog?.stop()
    backoff.clear()
    for (const child of live()) sendTo(child, { type: 'drain', detach: true })
  }

  const drain = (old: Child) => {
    old.state = 'draining'
    draining.add(old)
    sendTo(old, { type: 'drain' })
    drainTimers.set(
      old,
      setTimeout(() => terminate(old), options.drainTimeout),
    )
  }

  const drainerExited = (child: Child, code: number) => {
    release(child.activity.sessions)
    events.runtimes()
    if (code === 0 && child.drained) return
    if (current) events.changed({ id: current.id, reason: 'crash' })
  }

  const exited = (child: Child, code: number) => {
    clearTimeout(drainTimers.get(child))
    drainTimers.delete(child)
    settleRetired()
    if (stopping || detaching) return
    if (draining.delete(child)) return drainerExited(child, code)
    if (child !== current && child !== fenced) return
    if (child === fenced) {
      fenced = undefined
      release(child.activity.sessions)
    }
    watchdog?.stop()
    current = undefined
    backoff.unhealthy()
    events.runtimes()
    console.error(`sand runtime stopped (code ${code}); restarting`)
    backoff.schedule()
  }

  const fence = (child: Child) => {
    watchdog?.stop()
    fenced = child
    current = undefined
    child.socket?.destroy()
    forceKill(child)
    events.runtimes()
  }

  const promote = (child: Child, reason: RuntimeReason) => {
    const old = current
    current = child
    started = true
    lastError = undefined
    backoff.cancel()
    backoff.healthy()
    void child.proc!.exited.then(code => exited(child, code))
    if (old) drain(old)
    sendTo(child, { type: 'promote', held: [...held()] })
    watchdog?.stop()
    watchdog = watchRuntime(child, () => fence(child), options.heartbeatMs)
    release([...handover])
    handover.clear()
    events.runtimes()
    waiters.resolve(child)
    if (announce) events.changed({ id: child.id, reason })
    announce = true
    const safeText = safeMode.ready(child.safe)
    if (safeText) console.error(safeText)
    if (!child.safe) restoreTried = false
    if (!child.safe && !child.failed.length) events.good()
    if (child.failed.length) console.error(`Some plugins did not load: ${listFailed(child.failed)}`)
  }

  const fail = (error: string, plugins: FailedPlugin[] = []) => {
    console.error(`could not start a sand runtime: ${error}`)
    lastFailed = plugins
    if (current) {
      events.failed(error)
      return false
    }
    lastError = error
    if (safeMode.failed(error)) {
      events.failed(error)
      void swap('safe')
      return false
    }
    if (!restoreTried && !safeMode.on()) {
      restoreTried = true
      void tryRestore(error)
      return false
    }
    return retryLater(error)
  }

  const tryRestore = async (error: string) => {
    const names = await events.restore().catch((problem: unknown) => {
      console.error(`could not bring back the last working plugins: ${errorMessage(problem)}`)
      return []
    })
    if (stopping || detaching || current) return
    if (!names.length) return void retryLater(error)
    console.error(restoredText(names))
    events.failed(error)
    void swap('plugins')
  }

  const retryLater = (error: string) => {
    backoff.schedule()
    events.failed(error)
    return false
  }

  const run = async (reason: RuntimeReason) => {
    backoff.cancel()
    if (pipeListening) await pipeListening
    if (stopping || detaching) return false
    const launched = await launcher.launch(safeMode.on()).catch((error: unknown): Launched => ({ error: errorMessage(error) }))
    if (fenced) await fenced.proc!.exited
    if (stopping || detaching) return false
    if ('error' in launched) {
      lastSwap = { swapped: false, failed: launched.failed ?? [], error: launched.error }
      return fail(launched.error, launched.failed)
    }
    lastSwap = { swapped: true, failed: launched.child.failed }
    promote(launched.child, reason)
    return true
  }

  const swap = (reason: RuntimeReason): Promise<boolean> => {
    if (stopping || detaching) return Promise.resolve(false)
    if (swapping) {
      if (reason === 'crash') return swapping
      queued ??= { reason, result: Promise.withResolvers<boolean>() }
      return queued.result.promise
    }
    const next = run(reason).finally(() => {
      swapping = undefined
      const again = queued
      queued = undefined
      if (!again) return
      if (stopping || detaching) return again.result.resolve(false)
      swap(again.reason).then(again.result.resolve, () => again.result.resolve(false))
    })
    swapping = next
    return next
  }

  const runtimes: Runtimes = {
    current: () => current,
    live,
    wait: timeout => (current ? Promise.resolve(current) : waiters.wait(timeout)),
    swap,
    retire,
    swapped: () => lastSwap,
    status: () => ({
      pid: process.pid,
      runtime: current ? 'ready' : lastError ? 'failed' : started ? 'restarting' : 'starting',
      error: lastError,
      ...(!current && lastFailed.length ? { failed: lastFailed } : {}),
      draining: draining.size,
    }),
    tell(runtime, event, payload) {
      const child = findChild(runtime)
      if (!child || child === fenced) return false
      return sendTo(child, { type: 'event', name: event.id, payload })
    },
  }

  const start = () => {
    pipeListening = pipe.listen()
    void pipeListening.then(
      () => void swap('start'),
      error => void fail(errorMessage(error)),
    )
  }

  const safe = async (on: boolean) => {
    safeMode.set(on)
    if (current?.safe === on) return true
    const ok = await swap('safe')
    if (!ok && current) safeMode.set(current.safe)
    return ok
  }

  const stop = async () => {
    stopping = true
    watchdog?.stop()
    backoff.clear()
    for (const timer of drainTimers.values()) clearTimeout(timer)
    drainTimers.clear()
    waiters.resolve(undefined)
    await pipeListening?.catch(() => {})
    const all = [...launcher.all(), ...adopted.values()]
    const toStop = detaching ? all.filter(child => child.activity.sessions.length === 0) : all
    await stopAll(toStop)
    await pipe.close()
  }

  return { runtimes, start, stop, safe, detach }
}
