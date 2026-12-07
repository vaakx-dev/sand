import { errorMessage } from '@sand/util'
import type { Dispose } from 'drydock'
import { isPcUnavailable } from './connection/unavailable'
import type { Peers } from './peers'

interface PeerRef {
  id: string
  name: string
}

type PeerSyncState = 'ok' | 'offline' | 'failed'

interface PeerStatusOptions {
  label: string
  failedMessage(pc: PeerRef, detail: string): string
  offlineMessage?(pc: PeerRef, detail: string): string
  recoveredMessage?(pc: PeerRef): string
  log?(line: string): void
}

interface PeerStatus {
  report(pc: PeerRef, error?: unknown): PeerSyncState
  forget(ids: ReadonlySet<string>): void
}

interface PeerSyncOptions {
  sync(linked: Peers, pc: string): Promise<void> | void
  onError?(error: unknown, pc: string, linked: Peers): void
  intervalMs?: number
}

function createPeerStatus(options: PeerStatusOptions): PeerStatus {
  const states = new Map<string, PeerSyncState>()
  const log = options.log ?? console.error
  const offlineMessage = options.offlineMessage ?? (pc => `${options.label}: ${pc.name} isn't connected`)
  const recoveredMessage = options.recoveredMessage ?? (pc => `${options.label}: ${pc.name} is back in sync`)

  return {
    report(pc: PeerRef, error?: unknown): PeerSyncState {
      const state: PeerSyncState = error === undefined ? 'ok' : isPcUnavailable(error) ? 'offline' : 'failed'
      const previous = states.get(pc.id)
      if (previous === state) return state
      if (!previous && state === 'offline') return state
      states.set(pc.id, state)
      if (state === 'offline') log(offlineMessage(pc, errorMessage(error)))
      else if (state === 'failed') log(options.failedMessage(pc, errorMessage(error)))
      else if (previous) log(recoveredMessage(pc))
      return state
    },
    forget(ids: ReadonlySet<string>): void {
      for (const id of states.keys()) if (!ids.has(id)) states.delete(id)
    },
  }
}

function createPeerSync(linked: Peers, { sync, onError, intervalMs }: PeerSyncOptions): Dispose {
  const run = (pc: string) => {
    Promise.resolve()
      .then(() => sync(linked, pc))
      .catch((error: unknown) => {
        if (!isPcUnavailable(error)) onError?.(error, pc, linked)
      })
  }

  for (const pc of linked.connected()) run(pc)
  const stopOpen = linked.onOpen(run)
  const timer = intervalMs
    ? setInterval(() => {
        for (const pc of linked.connected()) run(pc)
      }, intervalMs)
    : undefined

  return () => {
    stopOpen()
    if (timer) clearInterval(timer)
  }
}

export {
  createPeerStatus,
  createPeerSync,
  type PeerRef,
  type PeerStatus,
  type PeerStatusOptions,
  type PeerSyncOptions,
  type PeerSyncState,
}
