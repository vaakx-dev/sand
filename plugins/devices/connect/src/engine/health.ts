import { connectionPing } from '@sand/devices-contract'
import { trace } from '../diagnostics'
import type { Link } from '../link/link'
import { timer } from '../time/timer'
import { pingTimeout, quietAfter, wakeGrace, wakePingTimeout } from '../timing'

export interface HealthTarget {
  current(): Link | undefined
  visible(): boolean
  measured(link: Link, latency: number): void
  silent(link: Link): void
  failed(link: Link): void
  changed(): void
}

export const healthWatch = (target: HealthTarget) => {
  const checkTimer = timer()
  const grace = timer()
  let pending: { link: Link; wake: boolean; silent: boolean } | undefined

  const stop = () => {
    checkTimer.clear()
    grace.clear()
    pending = undefined
  }

  const ping = async (link: Link, wake: boolean) => {
    stop()
    const started = Date.now()
    const probe = { link, wake, silent: false }
    pending = probe
    if (wake) {
      grace.set(wakeGrace, () => {
        probe.silent = true
        trace({ event: 'silent', ms: Date.now() - started })
        target.silent(link)
      })
      target.changed()
    }
    try {
      await link.call(connectionPing, {}, wake ? wakePingTimeout : pingTimeout(link.route))
    } catch {
      if (pending !== probe) return
      stop()
      trace({ event: 'ping-failed', ms: Date.now() - started })
      return target.failed(link)
    }
    if (pending !== probe) return
    stop()
    const ms = Date.now() - started
    if (wake) trace({ event: 'ping', route: link.route.kind, ms })
    target.measured(link, ms)
    if (wake) target.changed()
    check()
  }

  const check = () => {
    const link = target.current()
    if (!link || pending || !target.visible()) return
    const quiet = Date.now() - link.heard()
    if (quiet < quietAfter) return checkTimer.set(quietAfter - quiet, check)
    void ping(link, false)
  }

  return {
    watch() {
      stop()
      check()
    },
    wake() {
      const link = target.current()
      if (link && target.visible() && !pending?.wake) void ping(link, true)
    },
    silent: (link: Link) => pending?.link === link && pending.silent,
    checking: (link: Link) => pending?.link === link && pending.wake,
    stop,
  }
}
