import type { Wire } from '@sand/devices-contract'
import { collectScope, disposeAll, listen, onInterval, sig, type Sig } from '@vaakx-dev/vrui'
import { androidControl, androidStreamStart, androidStreamStop, type ControlAction, type ScreenSize, type StreamSession } from '../contract'
import { createH264Decoder, supportsWebCodecs, type H264Decoder } from './h264'

type StreamMode = 'idle' | 'connecting' | 'h264' | 'http' | 'error'

interface StreamTarget {
  onVideoFrame(frame: VideoFrame): void
  onImageUrl(url: string): void
}

interface StreamController {
  mode: Sig<StreamMode>
  serial: Sig<string | undefined>
  size: Sig<ScreenSize>
  warning: Sig<string | undefined>
  error: Sig<string | undefined>
  start(serial: string, device?: string): Promise<void>
  stop(): Promise<void>
  sendControl(action: ControlAction): Promise<{ ok: boolean; warning?: string }>
  clearWarning(): void
  dispose(): void
}

const HTTP_POLL_MS = 350

const pickCandidateUrl = (urls: string[], pageProtocol: string) => {
  if (!urls.length) return undefined
  if (pageProtocol === 'https:') {
    return urls.find(url => url.startsWith('https://') || url.startsWith('wss://')) ?? urls[0]
  }
  return urls.find(url => url.startsWith('http://') || url.startsWith('ws://')) ?? urls[0]
}

const shouldUseWebCodecs = (session: StreamSession, pageProtocol: string, webCodecsAvailable = supportsWebCodecs()) => {
  if (!webCodecsAvailable) return false
  const wsUrl = pickCandidateUrl(session.wsUrls, pageProtocol)
  if (!wsUrl) return false
  if (pageProtocol === 'https:' && wsUrl.startsWith('ws://')) return false
  return true
}

const createStreamController = (wire: Wire, target: StreamTarget): StreamController => {
  const mode = sig<StreamMode>('idle')
  const serial = sig<string | undefined>(undefined)
  const size = sig<ScreenSize>({ width: 1080, height: 2400 })
  const warning = sig<string | undefined>(undefined)
  const error = sig<string | undefined>(undefined)

  let activeSerial: string | undefined
  let activeDevice: string | undefined
  let socket: WebSocket | undefined
  let decoder: H264Decoder | undefined
  let stopTransportScope: (() => void) | undefined
  let polling = false
  let lastBlobUrl: string | undefined
  let generation = 0

  const revokeLastBlob = () => {
    if (!lastBlobUrl) return
    URL.revokeObjectURL(lastBlobUrl)
    lastBlobUrl = undefined
  }

  const tearDownTransport = () => {
    stopTransportScope?.()
    stopTransportScope = undefined
    polling = false
    if (socket) {
      try {
        socket.close()
      } catch {}
      socket = undefined
    }
    decoder?.close()
    decoder = undefined
    revokeLastBlob()
  }

  const startHttpFallback = (current: StreamSession, gen: number) => {
    tearDownTransport()
    const frameUrl = pickCandidateUrl(current.frameUrls, window.location.protocol)
    if (!frameUrl) {
      mode.set('error')
      error.set('No reachable Android frame URL for this host')
      return
    }
    mode.set('http')
    const fetchOnce = async () => {
      if (polling || gen !== generation) return
      polling = true
      try {
        const res = await fetch(`${frameUrl}&t=${Date.now()}`)
        if (!res.ok || gen !== generation) return
        const blob = await res.blob()
        if (gen !== generation) return
        const url = URL.createObjectURL(blob)
        revokeLastBlob()
        lastBlobUrl = url
        target.onImageUrl(url)
      } catch {
      } finally {
        polling = false
      }
    }
    void fetchOnce()
    const { scope } = collectScope(() => onInterval(() => void fetchOnce(), HTTP_POLL_MS))
    stopTransportScope = () => disposeAll(scope)
  }

  const startWebCodecs = (current: StreamSession, gen: number) => {
    const wsUrl = pickCandidateUrl(current.wsUrls, window.location.protocol)
    if (!wsUrl) {
      startHttpFallback(current, gen)
      return
    }
    const dec = createH264Decoder({
      onFrame: frame => {
        if (gen !== generation) {
          frame.close()
          return
        }
        if (frame.displayWidth > 0 && frame.displayHeight > 0) {
          const prev = size.get()
          if (prev.width !== frame.displayWidth || prev.height !== frame.displayHeight) {
            size.set({ width: frame.displayWidth, height: frame.displayHeight })
          }
        }
        target.onVideoFrame(frame)
      },
      onError: () => {
        if (gen === generation) startHttpFallback(current, gen)
      },
    })
    decoder = dec
    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'
    socket = ws

    const { scope } = collectScope(() => {
      listen(ws, 'open', () => {
        if (gen !== generation) return
        mode.set('h264')
        error.set(undefined)
      })
      listen(ws, 'message', (event: MessageEvent) => {
        if (gen !== generation) return
        if (typeof event.data === 'string') {
          try {
            const msg = JSON.parse(event.data) as { type?: string; width?: number; height?: number; message?: string }
            if (msg.type === 'meta' && msg.width && msg.height) {
              size.set({ width: msg.width, height: msg.height })
            } else if ((msg.type === 'warning' || msg.type === 'error') && msg.message) {
              warning.set(msg.message)
            }
          } catch {}
          return
        }
        if (event.data instanceof ArrayBuffer) {
          dec.push(new Uint8Array(event.data))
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

  const start = async (nextSerial: string, device?: string) => {
    const gen = ++generation
    tearDownTransport()
    activeSerial = nextSerial
    activeDevice = device
    serial.set(nextSerial)
    mode.set('connecting')
    error.set(undefined)
    warning.set(undefined)
    try {
      const started = await wire.call(androidStreamStart, { serial: nextSerial }, device)
      if (gen !== generation) return
      size.set({ width: started.width, height: started.height })
      if (shouldUseWebCodecs(started, window.location.protocol)) {
        startWebCodecs(started, gen)
      } else {
        startHttpFallback(started, gen)
      }
    } catch (err) {
      if (gen !== generation) return
      mode.set('error')
      error.set(err instanceof Error ? err.message : String(err))
    }
  }

  const stop = async () => {
    generation++
    const prevSerial = activeSerial
    const prevDevice = activeDevice
    activeSerial = undefined
    serial.set(undefined)
    tearDownTransport()
    mode.set('idle')
    if (prevSerial) {
      await wire.call(androidStreamStop, { serial: prevSerial }, prevDevice).catch(() => {})
    }
  }

  const sendControl = async (action: ControlAction): Promise<{ ok: boolean; warning?: string }> => {
    if (!activeSerial) return { ok: false, warning: 'No active Android device' }
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(action))
      return { ok: true }
    }
    try {
      const result = await wire.call(androidControl, { serial: activeSerial, action }, activeDevice)
      if (result.warning) warning.set(result.warning)
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      warning.set(msg)
      return { ok: false, warning: msg }
    }
  }

  const clearWarning = () => warning.set(undefined)

  const dispose = () => {
    generation++
    tearDownTransport()
    activeSerial = undefined
    serial.set(undefined)
    mode.set('idle')
  }

  return { mode, serial, size, warning, error, start, stop, sendControl, clearWarning, dispose }
}

export { createStreamController, pickCandidateUrl, shouldUseWebCodecs, type StreamController, type StreamMode }
