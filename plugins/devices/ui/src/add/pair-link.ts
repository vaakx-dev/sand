import { type PairLink, pairCancel, pairLink, pairJoined } from '@sand/devices-contract'
import { useComputed,onTimeout } from '@sand/reactive'
import { errorMessage } from '@sand/util'
import { useEffect, useEffectEvent, useState } from 'react'
import type { Ui } from '../ui'

export function usePairLink(ui: Ui, kind: 'device' | 'pc', joined: (device: { id: string; name: string }) => void) {
  const { home } = ui.data
  const routes = useComputed(() => JSON.stringify([home.network.value.get()?.routes, home.tailscale.value.get()?.httpsUrl]))
  const [link, setLink] = useState<PairLink>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const retry = () => setAttempt(n => n + 1)
  const onJoin = useEffectEvent(joined)
  useEffect(() => {
    let active = true
    let token: string | undefined
    let cancelRenewal: (()=>void) | undefined
    const cancel = (token: string) => void ui.toasts.attempt('Couldn’t cancel the old link', () => ui.ctx.wire.call(pairCancel, { token }))
    const stop = ui.ctx.wire.on(pairJoined, event => {
      if (event.token !== token) return
      token = undefined
      onJoin(event.device)
    })
    setLink(undefined)
    setError('')
    void ui.ctx.wire.call(pairLink, { kind }).then(
      next => {
        if (!active) return cancel(next.token)
        token = next.token
        setLink(next)
        cancelRenewal = onTimeout(retry, Math.max(next.expires - Date.now() - 30000, 30000))
      },
      error => {
        if (active) setError(errorMessage(error))
      },
    )
    return () => {
      active = false
      stop()
      cancelRenewal?.()
      if (token) cancel(token)
    }
  }, [ui, kind, routes, attempt])
  return { link, error, retry }
}
