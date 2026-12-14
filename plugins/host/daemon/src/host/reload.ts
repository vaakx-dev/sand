import type { Peers } from '@sand/devices-contract'
import type { Hub } from '@sand/host-hub/contract'
import { errorMessage } from '@sand/util'
import { hostReload, hostReloading, type HostReloadPeerResult, type ReloadEpoch } from '../contract'

const RELOAD_DELAY_MS = 150
const PEER_RELOAD_TIMEOUT_MS = 5_000

export interface ReloadHandlerDeps {
  epoch: ReloadEpoch
  peers: () => Peers | undefined
  restart: () => void
  delayMs?: number
  peerTimeoutMs?: number
}

export const handleReload = (hub: Hub, deps: ReloadHandlerDeps) => {
  let restarting = false
  const delayMs = deps.delayMs ?? RELOAD_DELAY_MS
  const peerTimeoutMs = deps.peerTimeoutMs ?? PEER_RELOAD_TIMEOUT_MS

  return hub.handle(hostReload, async (input, caller) => {
    if (restarting) return { epoch: deps.epoch.current() }
    restarting = true
    let next: string
    try {
      next = await deps.epoch.bump()
    } catch (error) {
      restarting = false
      throw error
    }
    hub.broadcast(hostReloading, { epoch: next })

    const fanOut = input.peers ?? caller.kind !== 'pc'
    let peerResults: HostReloadPeerResult[] | undefined
    if (fanOut) {
      const linked = deps.peers()
      if (linked) {
        try {
          const outcomes = await linked.callEach(hostReload, { peers: false }, { timeout: peerTimeoutMs })
          peerResults = outcomes.map(outcome =>
            outcome.ok ? { pc: outcome.pc, ok: true } : { pc: outcome.pc, ok: false, error: errorMessage(outcome.error) },
          )
        } catch (error) {
          console.error(`could not fan out reload to peers: ${errorMessage(error)}`)
        }
      }
    }

    setTimeout(deps.restart, delayMs)
    return peerResults ? { epoch: next, peers: peerResults } : { epoch: next }
  })
}
