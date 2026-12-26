import {
  type ConnectionStatus,
  type ConnectOptions,
  type Freshness,
  type PcIdentity,
  PcUnavailable,
  type PublishedRoute,
  type Route,
  routesChange,
} from '@sand/devices-contract'
import { backoffDelay } from '@sand/util'
import { trace, wakeTrigger } from '../diagnostics'
import type { DialContext, DialRun } from '../dial/context'
import { type DialOutcome, dial } from '../dial/dial'
import type { Opened } from '../dial/open'
import type { LinkListener } from '../link/link'
import type { RouteBook } from '../routes/book'
import { isPublishedRoutes } from '../routes/valid'
import { timer } from '../time/timer'
import { backoffBase, backoffMax, drainMax, offlineRetry, quietAfter, restartRetry, restartWindow, steadyAfter, wakeGrace } from '../timing'
import { transportOf } from '../transport/pick'
import { type Active, connectedStatus } from './active'
import type { attemptLog } from './attempts'
import { healthWatch } from './health'
import { publishedOf } from './hello'
import { upgrader } from './upgrade'

export const lifecycle = (options: ConnectOptions, book: RouteBook, attempts: ReturnType<typeof attemptLog>) => {
  const { target, wake } = options
  const retryTimer = timer()
  const steadyTimer = timer()
  let status: ConnectionStatus = { phase: 'connecting', attempt: 1 }
  let active: Active | undefined
  let heard: number | undefined
  let identity: PcIdentity | undefined
  let lastTag: string | undefined
  let failures = 0
  let lostAt: number | undefined
  let dialing: { stop: AbortController; started: number } | undefined
  let hiddenAt: number | undefined
  let closed = false

  const name = () => identity?.name ?? target.name ?? target.id
  const unavailable = () => new PcUnavailable({ pc: target.id, name: name(), status, reason: 'disconnected' })

  const setStatus = (next: ConnectionStatus) => {
    if (next.phase !== status.phase) trace({ event: 'state', phase: next.phase })
    status = next
    options.changed()
  }

  const usableRoutes = () =>
    book
      .entries(options)
      .filter(entry => entry.usable)
      .map(entry => entry.route)

  const candidates = () => usableRoutes()

  const expected = () => {
    const publicKey = target.publicKey ?? identity?.publicKey
    return publicKey ? { id: target.id, publicKey } : { id: target.id }
  }

  const listener: LinkListener = {
    event(link, eventName, payload) {
      if (link !== active?.opened.link) return
      if (eventName === routesChange.id && isPublishedRoutes(payload)) publish(payload)
      options.event(eventName, payload)
    },
    closed(link, reason) {
      if (link === active?.opened.link) lose(reason)
    },
    closedError: unavailable,
  }

  const context: DialContext = {
    signer: options.signer,
    expected,
    transportOf: route => transportOf(options.transports, route),
    greeting: options.greeting,
    identified: next => learn(next),
    listener,
    resume: options.resume,
  }

  const dialRoutes = (routes: Route[], run: DialRun) => dial(routes, context, run, attempts.add)

  const health = healthWatch({
    current: () => active?.opened.link,
    visible: options.visible,
    measured(link, latency) {
      if (active?.opened.link !== link) return
      abandonDial()
      active.latency = latency
    },
    silent(link) {
      if (active?.opened.link !== link) return
      upgrade.stop()
      void dialNow()
    },
    failed(link) {
      if (active?.opened.link === link) replace()
    },
    changed: options.changed,
  })

  const upgrade = upgrader({
    visible: options.visible,
    current: () => active,
    candidates,
    usable: route => usableRoutes().some(known => known.key === route.key),
    dial: dialRoutes,
    adopt: opened => adopt(opened),
    lose: cause => lose(cause),
  })

  const publish = (published: PublishedRoute[] | undefined) => {
    if (!published || !book.publish(published)) return
    options.changed()
    upgrade.plan()
  }

  const learn = (next: PcIdentity) => {
    if (identity && JSON.stringify(identity) === JSON.stringify(next)) return
    identity = next
    options.identified?.(next)
  }

  const noteBlockedRoutes = () => {
    const at = Date.now()
    for (const entry of book.entries(options))
      if (entry.blocked === 'blocked-https') attempts.add({ route: entry.route, result: 'blocked-https', at })
  }

  const retryDelay = () => {
    const restarting = lostAt !== undefined && Date.now() - lostAt < restartWindow
    if (restarting) return backoffDelay(failures, { baseMs: restartRetry, maxMs: backoffMax })
    return backoffDelay(failures, { baseMs: backoffBase, maxMs: backoffMax, jitter: [0.5, 1] })
  }

  const scheduleRetry = (cause: string) => {
    const delay = retryDelay()
    failures++
    setStatus({ phase: 'reconnecting', attempt: failures, retryAt: Date.now() + delay, cause })
    if (options.visible()) retryTimer.set(delay, () => void dialNow())
  }

  const offline = () => {
    setStatus({ phase: 'offline' })
    if (options.visible()) retryTimer.set(offlineRetry, () => void dialNow())
  }

  const stuck = () => (wake.online() ? setStatus({ phase: 'blocked', reason: 'no-route' }) : offline())

  const connecting = () => setStatus({ phase: 'connecting', attempt: failures + 1 })

  const abandonDial = () => {
    dialing?.stop.abort()
    dialing = undefined
  }

  const settle = (outcome: DialOutcome) => {
    if (outcome.ok) return adopt(outcome.opened)
    if (active && !outcome.blocked) return
    if (active) drop()
    if (outcome.blocked) return setStatus({ phase: 'blocked', ...outcome.blocked })
    if (!wake.online()) return offline()
    scheduleRetry(outcome.cause)
  }

  const dialNow = async () => {
    if (closed || dialing || !options.visible()) return
    retryTimer.clear()
    noteBlockedRoutes()
    const routes = candidates()
    if (!routes.length) return active ? undefined : stuck()
    const attempt = failures + 1
    const stop = new AbortController()
    const run: DialRun = {
      signal: stop.signal,
      greeting: route => {
        if (!active) setStatus({ phase: 'greeting', route, attempt })
      },
    }
    dialing = { stop, started: Date.now() }
    if (!active) connecting()
    const outcome = await dialRoutes(routes, run)
    if (dialing?.stop !== stop) {
      if (outcome.ok) outcome.opened.link.close()
      return
    }
    dialing = undefined
    settle(outcome)
  }

  const adopt = (opened: Opened) => {
    const previous = active
    const retagged = lastTag !== undefined && lastTag !== opened.hello.tag
    lastTag = opened.hello.tag
    active = { opened, since: previous?.since ?? Date.now(), latency: opened.ms }
    lostAt = undefined
    retryTimer.clear()
    if (previous && health.silent(previous.opened.link)) {
      trace({ event: 'zombie-closed', route: previous.opened.route.kind })
      previous.opened.link.close()
    } else previous?.opened.link.retire(drainMax)
    if (!previous)
      steadyTimer.set(steadyAfter, () => {
        failures = 0
      })
    learn(opened.identity)
    publish(publishedOf(opened.hello))
    setStatus(connectedStatus(active))
    health.watch()
    upgrade.plan()
    options.greeted(opened.hello, retagged)
  }

  const drop = () => {
    const link = active?.opened.link
    heard = link?.heard() ?? heard
    lostAt ??= Date.now()
    active = undefined
    upgrade.stop()
    health.stop()
    steadyTimer.clear()
    link?.close()
  }

  const lose = (cause: string) => {
    drop()
    if (dialing) return connecting()
    scheduleRetry(cause)
  }

  const replace = () => {
    drop()
    if (dialing) return connecting()
    void dialNow()
  }

  const freshness = (): Freshness => {
    if (!active) return heard === undefined ? { state: 'stale' } : { state: 'stale', heard }
    const { link } = active.opened
    return health.checking(link) ? { state: 'checking', heard: link.heard() } : { state: 'live' }
  }

  const staleDial = () => dialing !== undefined && Date.now() - dialing.started > wakeGrace

  const woke = (cause?: string) => {
    if (closed) return
    if (!options.visible()) {
      hiddenAt ??= Date.now()
      retryTimer.clear()
      upgrade.stop()
      health.stop()
      abandonDial()
      return
    }
    const longSleep = hiddenAt !== undefined && Date.now() - hiddenAt > quietAfter
    hiddenAt = undefined
    trace({ event: 'wake', trigger: wakeTrigger(cause) })
    const networkChange = cause === 'online' || cause === 'network'
    if (active) {
      if (networkChange || longSleep) upgrade.stop()
      if (dialing && (networkChange || staleDial())) {
        abandonDial()
        void dialNow()
      }
      health.wake()
      if (longSleep) void dialNow()
      if (!dialing && (networkChange || cause === 'visible' || cause === 'resume' || !cause)) void upgrade.run()
      return
    }
    failures = 0
    if (networkChange || staleDial()) abandonDial()
    void dialNow()
  }

  const stopWake = wake.onWake(cause => woke(cause))

  return {
    status: () => (active && status.phase === 'connected' ? connectedStatus(active) : status),
    freshness,
    active: () => active,
    identity: () => identity,
    tag: () => lastTag,
    name,
    unavailable,
    start: () => queueMicrotask(woke),
    woke,
    close() {
      if (closed) return
      closed = true
      stopWake()
      retryTimer.clear()
      steadyTimer.clear()
      upgrade.stop()
      health.stop()
      abandonDial()
      active?.opened.link.close()
      active = undefined
    },
  }
}
