import type { Json } from '@sand/app-plan'
import type { AcpClient, startAcp } from './acp'

interface SessionHandlers {
  onNotify(method: string, params: Json): void
  onRequest(method: string, params: Json): Promise<unknown>
  onExit(error: Error): void
}

interface PoolKey {
  folder?: string
  agent?: string
  cwd?: string
}

interface PoolOptions {
  idleMs?: number
}

interface AcpLease {
  client: AcpClient
  bind(sessionId: string, handlers: SessionHandlers): void
  release(): Promise<void>
}

interface AcpPool {
  acquire(key: PoolKey): Promise<AcpLease>
  close(): Promise<void>
}

interface Entry {
  key: string
  sessions: Map<string, SessionHandlers>
  leases: number
  closed: boolean
  idle?: Timer
  client?: AcpClient
  starting: Promise<AcpClient>
}

const DEFAULT_IDLE_MS = 30_000

function keyOf({ folder, agent }: PoolKey): string {
  return JSON.stringify([folder ?? '', agent ?? ''])
}

function sessionIdOf(params: Json): string {
  return typeof params.sessionId === 'string' ? params.sessionId : ''
}

function createAcpPool(connect: typeof startAcp, { idleMs = DEFAULT_IDLE_MS }: PoolOptions = {}): AcpPool {
  const entries = new Map<string, Entry>()

  function drop(entry: Entry) {
    clearTimeout(entry.idle)
    entry.idle = undefined
    if (entries.get(entry.key) === entry) entries.delete(entry.key)
  }

  async function shutdown(entry: Entry) {
    if (entry.closed) return
    entry.closed = true
    drop(entry)
    const client = entry.client ?? (await entry.starting.catch(() => undefined))
    await client?.close()
  }

  function handleExit(entry: Entry, error: Error) {
    if (entry.closed) return
    entry.closed = true
    drop(entry)
    const active = [...entry.sessions.values()]
    entry.sessions.clear()
    for (const session of active) session.onExit(error)
  }

  function openEntry(key: string, { folder, agent, cwd }: PoolKey): Entry {
    const sessions = new Map<string, SessionHandlers>()
    const entry: Entry = {
      key,
      sessions,
      leases: 0,
      closed: false,
      starting: connect({
        folder,
        agent,
        cwd,
        onNotify(method, params) {
          sessions.get(sessionIdOf(params))?.onNotify(method, params)
        },
        async onRequest(method, params) {
          const handler = sessions.get(sessionIdOf(params))
          return handler ? handler.onRequest(method, params) : {}
        },
        onExit(error) {
          handleExit(entry, error)
        },
      }).then(
        client => {
          entry.client = client
          return client
        },
        error => {
          entry.closed = true
          drop(entry)
          throw error
        },
      ),
    }
    entries.set(key, entry)
    return entry
  }

  function scheduleIdle(entry: Entry) {
    if (entry.closed || entry.leases > 0) return
    if (idleMs <= 0) return shutdown(entry)
    entry.idle = setTimeout(() => {
      void shutdown(entry)
    }, idleMs)
    entry.idle.unref?.()
    return undefined
  }

  async function acquire(options: PoolKey): Promise<AcpLease> {
    const key = keyOf(options)
    const existing = entries.get(key)
    const entry = existing && !existing.closed ? existing : openEntry(key, options)
    clearTimeout(entry.idle)
    entry.idle = undefined
    entry.leases++
    let client: AcpClient
    try {
      client = await entry.starting
    } catch (error) {
      entry.leases--
      throw error
    }
    let boundId: string | undefined
    let released = false
    return {
      client,
      bind(sessionId, handlers) {
        if (released) return
        if (boundId) entry.sessions.delete(boundId)
        boundId = sessionId
        entry.sessions.set(sessionId, handlers)
      },
      async release() {
        if (released) return
        released = true
        if (boundId) entry.sessions.delete(boundId)
        entry.leases = Math.max(0, entry.leases - 1)
        await scheduleIdle(entry)
      },
    }
  }

  async function close() {
    const open = [...entries.values()]
    entries.clear()
    await Promise.all(open.map(shutdown))
  }

  return { acquire, close }
}

export { createAcpPool }
export type { AcpLease, AcpPool, SessionHandlers }
