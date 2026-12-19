import type { AppTurn } from '@sand/accounts/contract'
import type { Listed } from './files'

const YIELD_BUDGET_MS = 8

interface Log<State> {
  list(signal?: AbortSignal): Promise<Listed[]>
  read(listed: Listed, grown: State | undefined, signal?: AbortSignal): Promise<State>
  turns(states: State[]): AppTurn[]
  afterScan?(): void
}

interface Known<State> {
  listed: Listed
  state: State
}

interface Scanning {
  since: number
  done: Promise<void>
  controller: AbortController
  waiters: number
}

type History = (since: number, signal?: AbortSignal) => Promise<AppTurn[]>

const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0))

const fileHistory = <State>({ list, read, turns, afterScan }: Log<State>): History => {
  const known = new Map<string, Known<State>>()
  let scanning: Scanning | undefined

  const refresh = async (listed: Listed, signal: AbortSignal) => {
    if (signal.aborted) return
    const before = known.get(listed.path)
    if (before?.listed.stamp === listed.stamp) return
    const grown = before && before.listed.size <= listed.size ? before.state : undefined
    const state = await read(listed, grown, signal).catch(() => undefined)
    if (!signal.aborted && state !== undefined) known.set(listed.path, { listed, state })
  }

  const forgetMissing = (listed: Listed[]) => {
    const present = new Set(listed.map(({ path }) => path))
    for (const path of known.keys()) if (!present.has(path)) known.delete(path)
  }

  const scan = async (since: number, signal: AbortSignal) => {
    try {
      const listed = await list(signal).catch(() => undefined)
      if (signal.aborted || !listed) return
      forgetMissing(listed)
      const recent = listed.filter(({ mtimeMs }) => mtimeMs >= since).toSorted((a, b) => b.mtimeMs - a.mtimeMs)
      let sliceStart = performance.now()
      for (const file of recent) {
        if (signal.aborted) break
        await refresh(file, signal)
        if (signal.aborted) break
        if (performance.now() - sliceStart >= YIELD_BUDGET_MS) {
          await yieldTurn()
          sliceStart = performance.now()
        }
      }
    } finally {
      afterScan?.()
    }
  }

  const attach = (entry: Scanning, signal?: AbortSignal): Promise<void> => {
    entry.waiters++
    if (!signal) {
      return entry.done.finally(() => {
        entry.waiters--
      })
    }
    if (signal.aborted) {
      entry.waiters--
      if (entry.waiters === 0) entry.controller.abort()
      return Promise.resolve()
    }
    return new Promise<void>(resolve => {
      let settled = false
      const release = () => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        entry.waiters--
        if (entry.waiters === 0 && signal.aborted) entry.controller.abort()
        resolve()
      }
      const onAbort = () => release()
      signal.addEventListener('abort', onAbort, { once: true })
      void entry.done.then(release, release)
    })
  }

  const ensureScan = (since: number): Scanning => {
    if (scanning && scanning.since <= since && !scanning.controller.signal.aborted) return scanning
    const earlier = scanning?.done.catch(() => {}) ?? Promise.resolve()
    const controller = new AbortController()
    const entry: Scanning = {
      since,
      controller,
      waiters: 0,
      done: Promise.resolve(),
    }
    entry.done = earlier
      .then(() => (controller.signal.aborted ? undefined : scan(since, controller.signal)))
      .finally(() => {
        if (scanning === entry) scanning = undefined
      })
    scanning = entry
    return entry
  }

  return async (since, signal) => {
    if (!signal?.aborted) await attach(ensureScan(since), signal)
    return turns([...known.values()].map(({ state }) => state)).filter(({ at }) => at >= since)
  }
}

export { fileHistory }
