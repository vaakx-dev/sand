import { isPcUnavailable, pcHello, type Wire } from '@sand/devices-contract'
import { collectScope, hasScope, listen, onInterval, onTimeout, registerInScope, sig, type Sig, untrack } from '@sand/reactive'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { type GitLive, type GitPlace, type GitStatus, gitLocalChange, gitRemoteChange, gitWatch, placeKey } from '../contract'

interface Followed {
  place: GitPlace
  status: Sig<GitStatus | undefined>
  readers: number
  idle?: () => void
}

const renewMs = 2 * 60_000
const idleMs = 5_000

export const liveStatus = (ctx: Context, link: Wire): GitLive => {
  const followed = new Map<string, Followed>()

  const watch = (entry: Followed) => {
    const { place } = entry
    if (document.visibilityState !== 'visible') return
    const key = placeKey(place)
    void link.call(gitWatch, { cwd: place.cwd }, place.device).then(
      status => {
        if (followed.get(key) === entry) entry.status.set(status)
      },
      error => {
        if (!isPcUnavailable(error)) ctx.report(error)
      },
    )
  }

  const release = (key: string) => {
    const entry = followed.get(key)
    if (!entry || --entry.readers > 0) return
    entry.idle = collectScope(() =>
      onTimeout(() => {
        followed.delete(key)
        entry.status.set(undefined)
      }, idleMs),
    ).value
  }

  const hold = (place: GitPlace) => {
    const key = placeKey(place)
    const entry = followed.get(key)
    if (entry) {
      entry.idle?.()
      entry.readers++
    } else {
      const made = { place, readers: 1, status: sig<GitStatus | undefined>(undefined) }
      followed.set(key, made)
      watch(made)
    }
    registerInScope(() => release(key))
  }

  ctx.effect(() =>
    joinDisposers(
      link.on(
        gitLocalChange,
        ({ cwd, local }, device) => {
          const key = placeKey({ device, cwd })
          followed.get(key)?.status.update(status => ({ ...status, cwd, local }))
        },
        { from: 'all' },
      ),
      link.on(
        gitRemoteChange,
        ({ cwd, remote }, device) => {
          const key = placeKey({ device, cwd })
          followed.get(key)?.status.update(status => status && { ...status, remote })
        },
        { from: 'all' },
      ),
    ),
  )
  ctx.on(pcHello, device => {
    for (const entry of followed.values()) if (entry.place.device === device) watch(entry)
  })
  ctx.effect(() => {
    const renew = () => followed.forEach(watch)
    let stop: (() => void) | undefined
    const sync = () => {
      stop?.()
      stop = undefined
      if (document.visibilityState !== 'visible') return
      renew()
      stop = onInterval(renew, renewMs)
    }
    sync()
    return joinDisposers(listen(document, 'visibilitychange', sync), () => stop?.())
  })
  ctx.effect(() => () => followed.forEach(entry => entry.idle?.()))

  return {
    status(device, cwd) {
      const place = { device, cwd }
      if (hasScope()) untrack(() => hold(place))
      return followed.get(placeKey(place))?.status.get()
    },
  }
}
