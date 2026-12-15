import { collectScope, disposeAll, effect, listen, onInterval, sig, untrack } from '@sand/reactive'
import type { ScreenSize } from './input'

interface Session extends ScreenSize {
  wsUrls: string[]
  frameUrls: string[]
}

interface Decoder {
  push(data: ArrayBuffer): void
  codec?(codec: string): void
  close?(): void
}

interface StreamAdapter<S extends Session, Action> {
  platform: string
  deviceName: string
  initialSize: ScreenSize
  socketMode: 'ws' | 'h264'
  start(id: string, device?: string): Promise<S>
  stop(id: string, device?: string): Promise<unknown>
  control(id: string, action: Action, device?: string): Promise<{ ok: boolean; warning?: string }>
  useSocket(session: S, protocol: string): boolean
  decode(session: S, output: {
    image(blob: Blob): void
    resize(size: ScreenSize): void
    active(): boolean
    fallback(): void
  }): Decoder
}

const HTTP_POLL_MS = 350

function pickCandidateUrl(urls: string[], pageProtocol: string) {
  if (!urls.length) return undefined
  if (pageProtocol === 'https:') {
    return urls.find(url => url.startsWith('https://') || url.startsWith('wss://')) ?? urls[0]
  }
  return urls.find(url => url.startsWith('http://') || url.startsWith('ws://')) ?? urls[0]
}

function shouldUseWebSocket(session: Session, pageProtocol: string) {
  const wsUrl = pickCandidateUrl(session.wsUrls, pageProtocol)
  if (!wsUrl) return false
  if (pageProtocol === 'https:' && wsUrl.startsWith('ws://')) return false
  return true
}

function appendCacheBust(url: string) {
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}t=${Date.now()}`
}

function createStream<S extends Session, Action>(adapter: StreamAdapter<S, Action>) {
  const mode = sig<'idle' | 'connecting' | 'ws' | 'h264' | 'http' | 'error'>('idle')
  let id: string | undefined
  const size = sig<ScreenSize>(adapter.initialSize)
  const warning = sig<string | undefined>(undefined)
  const error = sig<string | undefined>(undefined)

  let activeDevice: string | undefined
  let decoder: Decoder | undefined
  let socket: WebSocket | undefined
  let stopTransportScope: (() => void) | undefined
  let lastBlobUrl: string | undefined
  let generation = 0

  function revokeLastBlob() {
    if (!lastBlobUrl) return
    URL.revokeObjectURL(lastBlobUrl)
    lastBlobUrl = undefined
  }

  function deliverBlob(blob: Blob, gen: number) {
    if (gen !== generation) return
    const url = URL.createObjectURL(blob)
    revokeLastBlob()
    lastBlobUrl = url
    for (const show of panels) show(url)
    floating?.(url)
  }

  function tearDownTransport() {
    stopTransportScope?.()
    stopTransportScope = undefined
    if (socket) {
      try {
        socket.close()
      } catch {}
      socket = undefined
    }
    decoder?.close?.()
    decoder = undefined
    revokeLastBlob()
  }

  function startHttpFallback(current: S, gen: number) {
    tearDownTransport()
    const frameUrl = pickCandidateUrl(current.frameUrls, window.location.protocol)
    if (!frameUrl) {
      mode.set('error')
      error.set(`No reachable ${adapter.platform} frame URL for this host`)
      return
    }
    mode.set('http')
    let polling = false
    const fetchOnce = async () => {
      if (polling || gen !== generation) return
      polling = true
      try {
        const res = await fetch(appendCacheBust(frameUrl))
        if (!res.ok || gen !== generation) return
        const blob = await res.blob()
        deliverBlob(blob, gen)
      } catch {
      } finally {
        polling = false
      }
    }
    void fetchOnce()
    const { scope } = collectScope(() => onInterval(() => void fetchOnce(), HTTP_POLL_MS))
    stopTransportScope = () => disposeAll(scope)
  }

  function startWebSocket(current: S, gen: number) {
    const wsUrl = pickCandidateUrl(current.wsUrls, window.location.protocol)
    if (!wsUrl) {
      startHttpFallback(current, gen)
      return
    }
    const active = () => gen === generation && socket === ws
    const fallback = () => {
      if (active()) startHttpFallback(current, gen)
    }
    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'
    socket = ws
    const frames = adapter.decode(current, {
      active,
      fallback,
      image: blob => deliverBlob(blob, gen),
      resize: next => {
        const prev = size.get()
        if (prev.width !== next.width || prev.height !== next.height) size.set(next)
      },
    })
    decoder = frames

    const { scope } = collectScope(() => {
      listen(ws, 'open', () => {
        if (gen !== generation) return
        mode.set(adapter.socketMode)
        error.set(undefined)
      })
      listen(ws, 'message', (event: MessageEvent) => {
        if (gen !== generation) return
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data) as {
              type?: string
              width?: number
              height?: number
              codec?: string
              message?: string
            }
            if (msg.type === 'meta') {
              if (msg.width && msg.height) size.set({ width: msg.width, height: msg.height })
              if (msg.codec) frames.codec?.(msg.codec)
            } else if ((msg.type === 'warning' || msg.type === 'error') && msg.message) {
              warning.set(msg.message)
            }
          } catch {}
          return
        }
        if (event.data instanceof ArrayBuffer) {
          frames.push(event.data)
        } else if (event.data instanceof Blob) {
          deliverBlob(event.data, gen)
        }
      })
      listen(ws, 'error', fallback)
      listen(ws, 'close', () => {
        if (mode.get() === 'connecting') fallback()
      })
    })
    stopTransportScope = () => disposeAll(scope)
  }

  async function start(nextId: string, device?: string) {
    const gen = ++generation
    tearDownTransport()
    activeDevice = device
    id = nextId
    mode.set('connecting')
    error.set(undefined)
    warning.set(undefined)
    try {
      const started = await adapter.start(nextId, device)
      if (gen !== generation) return
      size.set({ width: started.width, height: started.height })
      if (adapter.useSocket(started, window.location.protocol)) {
        startWebSocket(started, gen)
      } else {
        startHttpFallback(started, gen)
      }
    } catch (err) {
      if (gen !== generation) return
      mode.set('error')
      error.set(err instanceof Error ? err.message : String(err))
    }
  }

  function dispose() {
    generation++
    tearDownTransport()
    id = undefined
    mode.set('idle')
  }

  async function stop() {
    const previous = id
    const device = activeDevice
    dispose()
    if (previous) await adapter.stop(previous, device).catch(() => {})
  }

  async function sendControl(action: Action) {
    const current = id
    if (!current) return { ok: false, warning: `No active ${adapter.deviceName}` }
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(action))
      return { ok: true }
    }
    try {
      const result = await adapter.control(current, action, activeDevice)
      if (result.warning) warning.set(result.warning)
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      warning.set(msg)
      return { ok: false, warning: msg }
    }
  }

  function stageStatus(selected: () => string | undefined) {
    return {
      size: () => size.get(),
      connecting: () => mode.get() === 'connecting',
      hasError: () => mode.get() === 'error',
      errorText: () => error.get() ?? 'Stream unavailable',
      warning: () => warning.get(),
      onDismissWarning: clearWarning,
      onRetry() {
        const next = selected()
        if (next) void start(next, activeDevice)
      },
      badgeText() {
        const current = mode.get()
        if (current === 'h264') return 'H.264'
        if (current === 'ws') return 'WS'
        if (current === 'http') return 'HTTP'
      },
    }
  }

  function clearWarning() {
    warning.set(undefined)
  }

  const panels = new Set<(url: string) => void>()
  let floating: ((url: string) => void) | undefined

  function sync(selected: string | undefined, device?: string) {
    if (!selected || (!panels.size && !floating)) {
      if (mode.get() !== 'idle') void stop()
      return
    }
    if (id !== selected || mode.get() === 'idle' || mode.get() === 'error') void start(selected, device)
  }

  function watchPip(selected: () => string | undefined, visible: () => boolean, show: (url: string) => void) {
    const unwatch = effect(() => {
      floating = visible() ? show : undefined
      const current = selected()
      untrack(() => sync(current, activeDevice))
      if (lastBlobUrl) floating?.(lastBlobUrl)
    })
    return () => {
      unwatch()
      floating = undefined
      panels.clear()
      dispose()
    }
  }

  function mountPanel(show: (url: string) => void, selected: string | undefined, device?: string) {
    panels.add(show)
    sync(selected, device)
    if (lastBlobUrl) show(lastBlobUrl)
    return () => {
      panels.delete(show)
      if (!panels.size && !floating) void stop()
    }
  }

  return { mode, size, start, sendControl, stageStatus, watchPip, mountPanel }
}

export { createStream, pickCandidateUrl, shouldUseWebSocket }
