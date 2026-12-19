import type { HubSocket } from '.'
import type { Traffic } from './traffic'

export type Encoding = 'plain' | 'native' | 'gzip'
const snapshots = new Set(['agent.change', 'session.head', 'session.update', 'turn.change', 'usage.thread.change', 'context.change'])
const barriers = new Set(['session.entry', 'session.remove', 'turn.start', 'turn.end', 'agent.remove'])
const backgroundLimit = 256 * 1024
const batchLimit = 32 * 1024
const urgentLimit = 8 * 1024 * 1024
const resync = '{"type":"event","name":"hub.resync"}'

interface Frame {
  raw: string
  name: string
  bytes: number
  at: number
  id?: number
  entity?: string
}

function entityOf(name: string, raw: string) {
  const { payload } = JSON.parse(raw)
  const value = Array.isArray(payload) ? payload[0] : payload
  const id = typeof value === 'string' ? value : value?.$session?.id ?? (name === 'usage.thread.change' ? value?.session : value?.id)
  return typeof id === 'string' ? id : undefined
}

export function createOutbound(socket: HubSocket, traffic: Traffic, encoding: Encoding = 'plain') {
  const high: Frame[] = []
  const normal = new Map<string | number, Frame>()
  let sequence = 0
  let urgentBytes = 0
  let backgroundBytes = 0
  let blocked = false
  let closed = false
  let pendingResync = false
  let batch = 0
  let timer: Timer | undefined
  let coalesced = 0
  let dropped = 0
  let maxWaitMs = 0
  let peakDepth = 0
  let peakBytes = 0

  const snapshot = () => {
    const first = normal.values().next().value
    const now = performance.now()
    return {
      depth: high.length + normal.size, bytes: urgentBytes + backgroundBytes, peakDepth, peakBytes, coalesced, dropped,
      buffered: closed ? 0 : socket.getBufferedAmount?.() ?? 0,
      maxWaitMs: Math.ceil(Math.max(maxWaitMs, now - (first?.at ?? now), now - (high[0]?.at ?? now))),
    }
  }
  traffic.observe(snapshot)

  function close() {
    closed = true
    clearTimeout(timer)
    traffic.flush()
    high.length = 0
    normal.clear()
    urgentBytes = backgroundBytes = 0
  }

  function terminate() {
    close()
    socket.terminate()
  }

  function write(frame: Frame): void {
    const { raw, bytes, name } = frame
    maxWaitMs = Math.max(maxWaitMs, performance.now() - frame.at)
    const compress = bytes >= 256
    const gzip = compress && encoding === 'gzip' && socket.sendBinary ? Bun.gzipSync(raw, { level: 1 }) : undefined
    const binary = gzip && gzip.byteLength < bytes ? gzip : undefined
    const native = compress && encoding === 'native'
    const sent = binary ? socket.sendBinary!(binary, false) : socket.send(raw, native)
    if (sent === 0) {
      if (frame.id === undefined) return terminate()
      const error = JSON.stringify({ type: 'result', id: frame.id, error: 'The response was too large to send over the WebSocket' })
      return write({ name, raw: error, bytes: Buffer.byteLength(error), at: frame.at })
    }
    if (raw === resync) pendingResync = false
    blocked = sent === -1
    traffic.record('out ' + name, bytes, native ? null : binary?.byteLength ?? bytes)
  }

  function pump() {
    if (closed || blocked) return
    while (high.length && !blocked && !closed) {
      if ((socket.getBufferedAmount?.() ?? 0) >= batchLimit) return
      const next = high.shift()!
      urgentBytes -= next.bytes
      write(next)
    }
    if (timer || blocked || closed) return
    for (const [key, frame] of normal) {
      if ((socket.getBufferedAmount?.() ?? 0) > 0) return
      normal.delete(key)
      backgroundBytes -= frame.bytes
      write(frame)
      batch += frame.bytes
      if (batch >= batchLimit && !closed) {
        timer = setTimeout(() => {
          timer = undefined
          batch = 0
          pump()
        }, 0)
      }
      if (blocked || timer || closed) return
    }
  }

  function urgent(frame: Frame) {
    if (closed) return
    if (high.length >= 512 || (urgentBytes && urgentBytes + frame.bytes > urgentLimit)) return terminate()
    high.push(frame)
    urgentBytes += frame.bytes
  }

  function overflow() {
    for (const [key, frame] of normal) {
      if (typeof key !== 'string') continue
      normal.delete(key)
      backgroundBytes -= frame.bytes
      dropped++
    }
    if (normal.size > 512 || backgroundBytes > backgroundLimit) return terminate()
    if (pendingResync) return
    pendingResync = true
    urgent({ raw: resync, name: 'hub.resync', bytes: resync.length, at: performance.now() })
  }

  function send(raw: string, name: string, id?: number, session?: string) {
    if (closed) return
    const frame: Frame = { raw, name, id, bytes: Buffer.byteLength(raw), at: performance.now() }
    const replaceable = id === undefined && snapshots.has(name)
    if (replaceable || (id === undefined && name.startsWith('job.'))) {
      const queued = blocked || timer || normal.size || high.length || socket.getBufferedAmount?.()
      if (replaceable && queued) frame.entity = entityOf(name, raw)
      const key = frame.entity ? name + ':' + frame.entity : ++sequence
      const old = normal.get(key)
      if (old) {
        coalesced++
        backgroundBytes -= old.bytes
        normal.delete(key)
      }
      normal.set(key, frame)
      backgroundBytes += frame.bytes
      if ((queued && backgroundBytes > backgroundLimit) || normal.size > 512) overflow()
    } else {
      if (normal.size && (session || (id === undefined && barriers.has(name)))) {
        const entity = session ?? entityOf(name, raw)
        for (const [key, queued] of normal) {
          if (!entity || queued.entity !== entity) continue
          normal.delete(key)
          backgroundBytes -= queued.bytes
          urgent(queued)
        }
      }
      urgent(frame)
    }
    peakDepth = Math.max(peakDepth, high.length + normal.size)
    peakBytes = Math.max(peakBytes, urgentBytes + backgroundBytes)
    pump()
  }

  function drain() {
    blocked = false
    batch = 0
    clearTimeout(timer)
    timer = undefined
    pump()
  }

  return { send, snapshot, close, drain }
}

export type Outbound = ReturnType<typeof createOutbound>
