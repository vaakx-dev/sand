import type { TailscaleShare } from '@sand/devices-contract'
import type { ListenScope } from '@sand/host-gateway/contract'
import { hashSecret, randomSecret } from '@sand/util/fs'
import type { Server, ServerWebSocket } from 'bun'
import { z } from 'zod'
import { iosControlActionSchema, type IosControlAction, type IosScreenSize, type IosStreamSession } from '../contract'
import type { IosScreenshotFormat, Simctl } from './simctl'

interface IosStreamStartOptions {
  maxFps?: number
  format?: IosScreenshotFormat
}

interface IosStreamHostHttp {
  scope(): ListenScope
  addresses(): string[]
}

interface IosStreamTailscale {
  share(port: number): Promise<TailscaleShare | undefined>
}

interface IosControlResult {
  ok: boolean
  warning?: string
  imageBase64?: string
  mimeType?: string
}

interface IosStreamProxyDeps {
  hostHttp: IosStreamHostHttp
  tailscale?: () => IosStreamTailscale | undefined
  simctl?: Simctl
  captureFrame?: (udid: string, format: IosScreenshotFormat) => Promise<Uint8Array>
  screenSize?: (udid: string) => Promise<IosScreenSize | undefined>
  controlHandler?: (udid: string, action: IosControlAction) => Promise<IosControlResult>
  ticketTtlMs?: number
  frameCacheMs?: number
}

interface TicketGrant {
  device: string
  udid: string
  until: number
}

interface SocketData {
  device: string
  udid: string
}

interface FrameCacheEntry {
  bytes: Uint8Array
  codec: IosScreenshotFormat
  at: number
}

interface ActiveStream {
  udid: string
  codec: IosScreenshotFormat
  maxFps: number
  width: number
  height: number
  subscribers: Set<ServerWebSocket<SocketData>>
  lastHash: number | bigint | undefined
  lastFrame: Uint8Array | undefined
  timer: ReturnType<typeof setTimeout> | undefined
  capturing: boolean
  running: boolean
}

interface ListeningProxy {
  server: Server<SocketData>
  port: number
  scope: ListenScope
  share: Promise<TailscaleShare | undefined>
}

const HOSTNAMES: Record<ListenScope, string[]> = {
  local: ['127.0.0.1'],
  network: ['::', '0.0.0.0'],
}

const DEFAULT_TICKET_TTL_MS = 12 * 60 * 60_000
const DEFAULT_FRAME_CACHE_MS = 200
const DEFAULT_MAX_FPS = 10
const MIN_FPS = 1
const MAX_FPS = 30
const DEFAULT_SCREEN_SIZE: IosScreenSize = { width: 393, height: 852 }
const SOCKET_CLOSE_REVOKED = 4001
const SOCKET_CLOSE_STOPPED = 1000

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'cache-control': 'no-store',
}

const controlActionParser = iosControlActionSchema(z)

const originOf = (address: string, port: number) => `http://${address.includes(':') ? `[${address}]` : address}:${port}`

const contentTypeFor = (codec: IosScreenshotFormat) => (codec === 'png' ? 'image/png' : 'image/jpeg')

const clampFps = (fps: number | undefined) => {
  if (fps === undefined || !Number.isFinite(fps)) return DEFAULT_MAX_FPS
  return Math.min(MAX_FPS, Math.max(MIN_FPS, Math.round(fps)))
}

const firstListening = <T>(hostnames: string[], listen: (hostname: string) => T) => {
  const failures: unknown[] = []
  for (const hostname of hostnames) {
    try {
      return listen(hostname)
    } catch (error) {
      failures.push(error)
    }
  }
  throw new AggregateError(failures, "sand couldn't open a port for the iOS stream proxy")
}

const plainText = (text: string, status: number) =>
  new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...CORS_HEADERS },
  })

const readPngSize = (bytes: Uint8Array): IosScreenSize | undefined => {
  if (bytes.length < 24) return undefined
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  return width > 0 && height > 0 ? { width, height } : undefined
}

const readJpegSize = (bytes: Uint8Array): IosScreenSize | undefined => {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++
      continue
    }
    const marker = bytes[offset + 1]
    if (marker === undefined || marker === 0xd9 || marker === 0xda) break
    if (marker >= 0xc0 && marker <= 0xc3) {
      const height = view.getUint16(offset + 5, false)
      const width = view.getUint16(offset + 7, false)
      return width > 0 && height > 0 ? { width, height } : undefined
    }
    const length = view.getUint16(offset + 2, false)
    if (length < 2) break
    offset += 2 + length
  }
  return undefined
}

const readImageSize = (bytes: Uint8Array): IosScreenSize | undefined => readPngSize(bytes) ?? readJpegSize(bytes)

const createTicketStore = (ttlMs: number) => {
  const held = new Map<string, TicketGrant>()

  const sweep = () => {
    const now = Date.now()
    for (const [hash, grant] of held) {
      if (grant.until <= now) held.delete(hash)
    }
  }

  const issue = (device: string, udid: string) => {
    sweep()
    const secret = randomSecret()
    const until = Date.now() + ttlMs
    held.set(hashSecret(secret), { device, udid, until })
    return { secret, expiresAt: until }
  }

  const verify = (secret: string, udid: string) => {
    if (!secret || !udid) return undefined
    sweep()
    const grant = held.get(hashSecret(secret))
    if (!grant || grant.udid !== udid) return undefined
    return grant
  }

  const revokeDevice = (device: string) => {
    for (const [hash, grant] of held) {
      if (grant.device === device) held.delete(hash)
    }
  }

  const clear = () => held.clear()

  return { issue, verify, revokeDevice, clear }
}

const createIosStreamProxy = (deps: IosStreamProxyDeps) => {
  const ticketTtlMs = deps.ticketTtlMs ?? DEFAULT_TICKET_TTL_MS
  const frameCacheMs = deps.frameCacheMs ?? DEFAULT_FRAME_CACHE_MS
  const tickets = createTicketStore(ticketTtlMs)
  const streams = new Map<string, ActiveStream>()
  const frameCache = new Map<string, FrameCacheEntry>()
  const frameInFlight = new Map<string, Promise<Uint8Array>>()
  const allSockets = new Set<ServerWebSocket<SocketData>>()
  let listening: ListeningProxy | undefined

  const captureRaw = async (udid: string, codec: IosScreenshotFormat): Promise<Uint8Array> => {
    if (deps.captureFrame) return deps.captureFrame(udid, codec)
    if (deps.simctl) return deps.simctl.screenshot(udid, codec)
    throw new Error('No iOS frame capture provider configured')
  }

  const captureCachedFrame = async (udid: string, codec: IosScreenshotFormat): Promise<Uint8Array> => {
    const now = Date.now()
    const cached = frameCache.get(udid)
    if (cached && cached.codec === codec && now - cached.at < frameCacheMs) return cached.bytes

    const flightKey = `${udid}:${codec}`
    const pending = frameInFlight.get(flightKey)
    if (pending) return pending

    const fetcher = (async () => {
      const bytes = await captureRaw(udid, codec)
      frameCache.set(udid, { bytes, codec, at: Date.now() })
      return bytes
    })()

    frameInFlight.set(flightKey, fetcher)
    try {
      return await fetcher
    } finally {
      frameInFlight.delete(flightKey)
    }
  }

  const stopTimer = (active: ActiveStream) => {
    if (active.timer !== undefined) {
      clearTimeout(active.timer)
      active.timer = undefined
    }
  }

  const scheduleCapture = (active: ActiveStream, delayMs: number) => {
    stopTimer(active)
    if (!active.running || active.subscribers.size === 0) return
    active.timer = setTimeout(() => {
      active.timer = undefined
      void runCaptureTick(active)
    }, delayMs)
  }

  const runCaptureTick = async (active: ActiveStream) => {
    if (!active.running || active.subscribers.size === 0 || active.capturing) return
    active.capturing = true
    const startedAt = Date.now()
    const intervalMs = Math.max(1, Math.floor(1000 / active.maxFps))
    try {
      const bytes = await captureRaw(active.udid, active.codec)
      if (!active.running) return
      frameCache.set(active.udid, { bytes, codec: active.codec, at: Date.now() })
      const hash = Bun.hash(bytes)
      if (hash !== active.lastHash) {
        active.lastHash = hash
        active.lastFrame = bytes
        for (const socket of active.subscribers) {
          try {
            socket.send(bytes)
          } catch {}
        }
      }
    } catch {
    } finally {
      active.capturing = false
      if (active.running && active.subscribers.size > 0) {
        const elapsed = Date.now() - startedAt
        scheduleCapture(active, Math.max(0, intervalMs - elapsed))
      }
    }
  }

  const control = async (udid: string, action: IosControlAction): Promise<IosControlResult> => {
    if (deps.controlHandler) return deps.controlHandler(udid, action)
    return { ok: false, warning: 'No control handler configured for this simulator' }
  }

  const handleWsMessage = (socket: ServerWebSocket<SocketData>, message: string | Buffer) => {
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message)
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(raw)
    } catch {
      socket.send(JSON.stringify({ type: 'error', message: 'Invalid JSON control payload' }))
      return
    }
    const parsed = controlActionParser.safeParse(parsedJson)
    if (!parsed.success) {
      socket.send(JSON.stringify({ type: 'error', message: 'Invalid control action' }))
      return
    }
    void control(socket.data.udid, parsed.data)
      .then(result => {
        if (result.warning) socket.send(JSON.stringify({ type: 'warning', message: result.warning }))
      })
      .catch(error => {
        const detail = error instanceof Error ? error.message : String(error)
        socket.send(JSON.stringify({ type: 'error', message: detail }))
      })
  }

  const handleRequest = async (request: Request, server: Server<SocketData>) => {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const ticket = url.searchParams.get('ticket') ?? ''
    const udid = url.searchParams.get('udid') ?? ''
    const grant = tickets.verify(ticket, udid)
    if (!grant) return plainText('Unauthorized or expired stream ticket', 401)

    if (url.pathname === '/frame') {
      const requestedFormat = url.searchParams.get('format')
      const active = streams.get(udid)
      const codec: IosScreenshotFormat =
        requestedFormat === 'png' || requestedFormat === 'jpeg' ? requestedFormat : (active?.codec ?? 'jpeg')
      try {
        const bytes = await captureCachedFrame(udid, codec)
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: { 'content-type': contentTypeFor(codec), ...CORS_HEADERS },
        })
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return plainText(`Failed to capture frame: ${detail}`, 502)
      }
    }

    if (url.pathname === '/ws') {
      if (!streams.has(udid)) return plainText('Stream is not active for this simulator', 404)
      if (server.upgrade(request, { data: { device: grant.device, udid } })) return undefined
      return plainText('Expected WebSocket upgrade', 400)
    }

    return plainText('Not found', 404)
  }

  const closeServer = () => {
    if (!listening) return
    const current = listening
    listening = undefined
    current.server.stop(true)
    void current.share.then(share => share?.stop())
  }

  const ensureServer = (): ListeningProxy => {
    const scope = deps.hostHttp.scope()
    if (listening && listening.scope === scope) return listening
    closeServer()
    const server = firstListening(HOSTNAMES[scope], hostname =>
      Bun.serve<SocketData>({
        hostname,
        port: 0,
        ipv6Only: false,
        fetch: handleRequest,
        websocket: {
          open(socket) {
            allSockets.add(socket)
            const active = streams.get(socket.data.udid)
            if (!active || !active.running) {
              socket.close(SOCKET_CLOSE_STOPPED, 'Stream stopped')
              return
            }
            active.subscribers.add(socket)
            socket.send(
              JSON.stringify({
                type: 'meta',
                width: active.width,
                height: active.height,
                codec: active.codec,
              }),
            )
            if (active.lastFrame) {
              try {
                socket.send(active.lastFrame)
              } catch {}
            }
            if (!active.capturing && active.timer === undefined) {
              scheduleCapture(active, 0)
            }
          },
          message: handleWsMessage,
          close(socket) {
            allSockets.delete(socket)
            const active = streams.get(socket.data.udid)
            if (!active) return
            active.subscribers.delete(socket)
            if (active.subscribers.size === 0) stopTimer(active)
          },
        },
      }),
    )
    const port = server.port ?? 0
    const share = deps.tailscale?.()?.share(port) ?? Promise.resolve(undefined)
    listening = { server, port, scope, share }
    return listening
  }

  const resolveInitialMetrics = async (udid: string, codec: IosScreenshotFormat) => {
    const provided = deps.screenSize ? await deps.screenSize(udid).catch(() => undefined) : undefined
    if (provided) return { size: provided, initialFrame: undefined }
    const initialFrame = await captureRaw(udid, codec).catch(() => undefined)
    const detected = initialFrame ? readImageSize(initialFrame) : undefined
    return { size: detected ?? DEFAULT_SCREEN_SIZE, initialFrame }
  }

  const ensureStream = async (udid: string, opts: IosStreamStartOptions): Promise<ActiveStream> => {
    const existing = streams.get(udid)
    if (existing) {
      if (opts.maxFps !== undefined) existing.maxFps = clampFps(opts.maxFps)
      if (opts.format !== undefined && opts.format !== existing.codec) {
        existing.codec = opts.format
        existing.lastHash = undefined
        existing.lastFrame = undefined
      }
      return existing
    }

    const codec: IosScreenshotFormat = opts.format ?? 'jpeg'
    const maxFps = clampFps(opts.maxFps)
    const { size, initialFrame } = await resolveInitialMetrics(udid, codec)
    const active: ActiveStream = {
      udid,
      codec,
      maxFps,
      width: size.width,
      height: size.height,
      subscribers: new Set(),
      lastHash: initialFrame ? Bun.hash(initialFrame) : undefined,
      lastFrame: initialFrame,
      timer: undefined,
      capturing: false,
      running: true,
    }
    streams.set(udid, active)
    return active
  }

  const start = async (udid: string, device: string, opts: IosStreamStartOptions = {}): Promise<IosStreamSession> => {
    const proxy = ensureServer()
    const active = await ensureStream(udid, opts)
    const { secret, expiresAt } = tickets.issue(device, udid)
    const query = `?ticket=${encodeURIComponent(secret)}&udid=${encodeURIComponent(udid)}`
    const tailnet = await proxy.share
    const origins = [
      ...(tailnet ? [tailnet.url] : []),
      ...deps.hostHttp.addresses().map(address => originOf(address, proxy.port)),
    ]

    return {
      udid,
      wsUrls: origins.map(origin => `${origin.replace(/^http/, 'ws')}/ws${query}`),
      frameUrls: origins.map(origin => `${origin}/frame${query}`),
      width: active.width,
      height: active.height,
      codec: active.codec,
      expiresAt,
    }
  }

  const stop = async (udid: string) => {
    frameCache.delete(udid)
    const active = streams.get(udid)
    if (!active) return { ok: true }
    active.running = false
    stopTimer(active)
    streams.delete(udid)
    for (const socket of active.subscribers) {
      try {
        socket.close(SOCKET_CLOSE_STOPPED, 'Stream stopped')
      } catch {}
    }
    active.subscribers.clear()
    return { ok: true }
  }

  const revokeDevice = (device: string) => {
    tickets.revokeDevice(device)
    for (const socket of [...allSockets]) {
      if (socket.data.device !== device) continue
      allSockets.delete(socket)
      const active = streams.get(socket.data.udid)
      if (active) {
        active.subscribers.delete(socket)
        if (active.subscribers.size === 0) stopTimer(active)
      }
      try {
        socket.close(SOCKET_CLOSE_REVOKED, 'Device revoked')
      } catch {}
    }
  }

  const dispose = async () => {
    tickets.clear()
    frameCache.clear()
    for (const udid of [...streams.keys()]) {
      await stop(udid)
    }
    for (const socket of [...allSockets]) {
      try {
        socket.close(SOCKET_CLOSE_STOPPED, 'Proxy closed')
      } catch {}
    }
    allSockets.clear()
    closeServer()
  }

  return {
    start,
    stop,
    control,
    revokeDevice,
    dispose,
  }
}

type IosStreamProxy = ReturnType<typeof createIosStreamProxy>

export {
  createIosStreamProxy,
  readImageSize,
  type IosControlResult,
  type IosStreamHostHttp,
  type IosStreamProxy,
  type IosStreamProxyDeps,
  type IosStreamStartOptions,
  type IosStreamTailscale,
}
