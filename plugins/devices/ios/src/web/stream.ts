import type { Wire } from '@sand/devices-contract'
import { collectScope, disposeAll, listen, onInterval, sig, type Sig } from '@vaakx-dev/vrui'
import { iosControl, iosStreamStart, iosStreamStop, type IosControlAction, type IosScreenSize, type IosStreamSession } from '../contract'

type StreamMode = 'idle' | 'connecting' | 'ws' | 'http' | 'error'

interface StreamTarget {
  onImageUrl(url: string): void
}

interface StreamController {
  mode: Sig<StreamMode>
  udid: Sig<string | undefined>
  size: Sig<IosScreenSize>
  warning: Sig<string | undefined>
  error: Sig<string | undefined>
  start(udid: string, device?: string): Promise<void>
  stop(): Promise<void>
  sendControl(action: IosControlAction): Promise<{ ok: boolean; warning?: string }>
  clearWarning(): void
  dispose(): void
}

const HTTP_POLL_MS = 350
const DEFAULT_SIZE: IosScreenSize = { width: 393, height: 852 }

function pickCandidateUrl(urls: string[], pageProtocol: string) {
  if (!urls.length) return undefined
  if (pageProtocol === 'https:') {
    return urls.find(url => url.startsWith('https://') || url.startsWith('wss://')) ?? urls[0]
  }
  return urls.find(url => url.startsWith('http://') || url.startsWith('ws://')) ?? urls[0]
}

function shouldUseWebSocket(session: IosStreamSession, pageProtocol: string) {
  const wsUrl = pickCandidateUrl(session.wsUrls, pageProtocol)
  if (!wsUrl) return false
  if (pageProtocol === 'https:' && wsUrl.startsWith('ws://')) return false
  return true
}

function mimeForCodec(codec: 'jpeg' | 'png') {
  return codec === 'png' ? 'image/png' : 'image/jpeg'
}

function appendCacheBust(url: string) {
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}t=${Date.now()}`
}

function createStreamController(wire: Wire, target: StreamTarget): StreamController {
  const mode = sig<StreamMode>('idle')
  const udid = sig<string | undefined>(undefined)
  const size = sig<IosScreenSize>(DEFAULT_SIZE)
  const warning = sig<string | undefined>(undefined)
  const error = sig<string | undefined>(undefined)

  let activeUdid: string | undefined
  let activeDevice: string | undefined
  let activeCodec: 'jpeg' | 'png' = 'jpeg'
  let socket: WebSocket | undefined
  let stopTransportScope: (() => void) | undefined
  let polling = false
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
    target.onImageUrl(url)
  }

  function tearDownTransport() {
    stopTransportScope?.()
    stopTransportScope = undefined
    polling = false
    if (socket) {
      try {
        socket.close()
      } catch {}
      socket = undefined
    }
    revokeLastBlob()
  }

  function startHttpFallback(current: IosStreamSession, gen: number) {
    tearDownTransport()
    const frameUrl = pickCandidateUrl(current.frameUrls, window.location.protocol)
    if (!frameUrl) {
      mode.set('error')
      error.set('No reachable iOS frame URL for this host')
      return
    }
    mode.set('http')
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

  function startWebSocket(current: IosStreamSession, gen: number) {
    const wsUrl = pickCandidateUrl(current.wsUrls, window.location.protocol)
    if (!wsUrl) {
      startHttpFallback(current, gen)
      return
    }
    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'
    socket = ws

    const { scope } = collectScope(() => {
      listen(ws, 'open', () => {
        if (gen !== generation) return
        mode.set('ws')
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
              codec?: 'jpeg' | 'png'
              message?: string
            }
            if (msg.type === 'meta') {
              if (msg.width && msg.height) size.set({ width: msg.width, height: msg.height })
              if (msg.codec === 'jpeg' || msg.codec === 'png') activeCodec = msg.codec
            } else if ((msg.type === 'warning' || msg.type === 'error') && msg.message) {
              warning.set(msg.message)
            }
          } catch {}
          return
        }
        if (event.data instanceof ArrayBuffer) {
          deliverBlob(new Blob([event.data], { type: mimeForCodec(activeCodec) }), gen)
        } else if (event.data instanceof Blob) {
          deliverBlob(event.data, gen)
        }
      })
      listen(ws, 'error', () => {
        if (gen === generation) startHttpFallback(current, gen)
      })
      listen(ws, 'close', () => {
        if (gen === generation && mode.get() === 'connecting') startHttpFallback(current, gen)
      })
    })
    stopTransportScope = () => disposeAll(scope)
  }

  async function start(nextUdid: string, device?: string) {
    const gen = ++generation
    tearDownTransport()
    activeUdid = nextUdid
    activeDevice = device
    udid.set(nextUdid)
    mode.set('connecting')
    error.set(undefined)
    warning.set(undefined)
    try {
      const started = await wire.call(iosStreamStart, { udid: nextUdid }, device)
      if (gen !== generation) return
      activeCodec = started.codec
      size.set({ width: started.width, height: started.height })
      if (shouldUseWebSocket(started, window.location.protocol)) {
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

  async function stop() {
    generation++
    const prevUdid = activeUdid
    const prevDevice = activeDevice
    activeUdid = undefined
    udid.set(undefined)
    tearDownTransport()
    mode.set('idle')
    if (prevUdid) {
      await wire.call(iosStreamStop, { udid: prevUdid }, prevDevice).catch(() => {})
    }
  }

  async function sendControl(action: IosControlAction): Promise<{ ok: boolean; warning?: string }> {
    if (!activeUdid) return { ok: false, warning: 'No active iOS Simulator' }
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(action))
      return { ok: true }
    }
    try {
      const result = await wire.call(iosControl, { udid: activeUdid, action }, activeDevice)
      if (result.warning) warning.set(result.warning)
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      warning.set(msg)
      return { ok: false, warning: msg }
    }
  }

  function clearWarning() {
    warning.set(undefined)
  }

  function dispose() {
    generation++
    tearDownTransport()
    activeUdid = undefined
    udid.set(undefined)
    mode.set('idle')
  }

  return { mode, udid, size, warning, error, start, stop, sendControl, clearWarning, dispose }
}

export { createStreamController, pickCandidateUrl, shouldUseWebSocket, type StreamController, type StreamMode }
