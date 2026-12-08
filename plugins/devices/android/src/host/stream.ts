import type { TailscaleShare } from '@sand/devices-contract'
import type { ListenScope } from '@sand/host-gateway/contract'
import { hashSecret, randomSecret } from '@sand/util/fs'
import type { Server, ServerWebSocket } from 'bun'
import { z } from 'zod'
import { controlActionSchema, type ControlAction, type StreamSession } from '../contract'
import type { Adb } from './adb'
import {
  ANDROID_KEYCODES,
  createScrcpySession,
  detectInputSecurityError,
  type NalUnit,
  type ScrcpySession,
} from './scrcpy'
import type { AndroidSdk } from './sdk'

interface StreamStartOptions {
  maxSize?: number
  maxFps?: number
  bitrate?: number
}

interface StreamHostHttp {
  scope(): ListenScope
  addresses(): string[]
}

interface StreamTailscale {
  share(port: number): Promise<TailscaleShare | undefined>
}

interface StreamSessionRequest {
  serial: string
  options: StreamStartOptions
  onNal: (nal: NalUnit) => void
  onClose: () => void
}

interface StreamProxyDeps {
  hostHttp: StreamHostHttp
  tailscale?: () => StreamTailscale | undefined
  adb?: Adb
  sdk?: AndroidSdk
  openSession?: (request: StreamSessionRequest) => Promise<ScrcpySession>
  captureFrame?: (serial: string) => Promise<Uint8Array>
  fallbackControl?: (serial: string, action: ControlAction) => Promise<{ ok: boolean; warning?: string }>
  ticketTtlMs?: number
  frameCacheMs?: number
}

interface TicketGrant {
  device: string
  serial: string
  until: number
}

interface SocketData {
  device: string
  serial: string
}

interface FrameCacheEntry {
  bytes: Uint8Array
  at: number
}

interface ActiveStream {
  session: ScrcpySession
  subscribers: Set<ServerWebSocket<SocketData>>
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
const DEFAULT_FRAME_CACHE_MS = 250
const SOCKET_CLOSE_REVOKED = 4001
const SOCKET_CLOSE_STOPPED = 1000

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'cache-control': 'no-store',
}

const controlActionParser = controlActionSchema(z)

const originOf = (address: string, port: number) => `http://${address.includes(':') ? `[${address}]` : address}:${port}`

const firstListening = <T>(hostnames: string[], listen: (hostname: string) => T) => {
  const failures: unknown[] = []
  for (const hostname of hostnames) {
    try {
      return listen(hostname)
    } catch (error) {
      failures.push(error)
    }
  }
  throw new AggregateError(failures, "sand couldn't open a port for the Android stream proxy")
}

const plainText = (text: string, status: number) =>
  new Response(text, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...CORS_HEADERS },
  })

const escapeAdbText = (text: string) =>
  text
    .replace(/ /g, '%s')
    .replace(/([\\"'`$&|;<>()!~*?[\]{}])/g, '\\$1')

const runAdbControl = async (adb: Adb, serial: string, action: ControlAction): Promise<{ ok: boolean; warning?: string }> => {
  let args: string[] | undefined
  if (action.type === 'tap') {
    args = ['shell', 'input', 'tap', String(Math.round(action.x)), String(Math.round(action.y))]
  } else if (action.type === 'touch') {
    if (action.action !== 'up') return { ok: true }
    args = ['shell', 'input', 'tap', String(Math.round(action.x)), String(Math.round(action.y))]
  } else if (action.type === 'swipe') {
    const duration = action.durationMs ?? 250
    args = [
      'shell',
      'input',
      'swipe',
      String(Math.round(action.x1)),
      String(Math.round(action.y1)),
      String(Math.round(action.x2)),
      String(Math.round(action.y2)),
      String(duration),
    ]
  } else if (action.type === 'scroll') {
    const x1 = Math.round(action.x)
    const y1 = Math.round(action.y)
    const x2 = Math.round(action.x + action.dx * 200)
    const y2 = Math.round(action.y + action.dy * 200)
    args = ['shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), '180']
  } else if (action.type === 'text') {
    args = ['shell', 'input', 'text', escapeAdbText(action.text)]
  } else if (action.key === 'rotate') {
    args = ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']
  } else {
    args = ['shell', 'input', 'keyevent', String(ANDROID_KEYCODES[action.key])]
  }

  const result = await adb.exec(serial, args)
  const combined = `${result.stdout}\n${result.stderr}`
  const security = detectInputSecurityError(combined)
  if (security) return { ok: false, warning: security }
  if (result.code !== 0) {
    return { ok: false, warning: (result.stderr || result.stdout).trim() || `adb input failed (${result.code})` }
  }
  return { ok: true }
}

const createTicketStore = (ttlMs: number) => {
  const held = new Map<string, TicketGrant>()

  const sweep = () => {
    const now = Date.now()
    for (const [hash, grant] of held) {
      if (grant.until <= now) held.delete(hash)
    }
  }

  const issue = (device: string, serial: string) => {
    sweep()
    const secret = randomSecret()
    const until = Date.now() + ttlMs
    held.set(hashSecret(secret), { device, serial, until })
    return { secret, expiresAt: until }
  }

  const verify = (secret: string, serial: string) => {
    if (!secret || !serial) return undefined
    sweep()
    const grant = held.get(hashSecret(secret))
    if (!grant || grant.serial !== serial) return undefined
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

const createStreamProxy = (deps: StreamProxyDeps) => {
  const ticketTtlMs = deps.ticketTtlMs ?? DEFAULT_TICKET_TTL_MS
  const frameCacheMs = deps.frameCacheMs ?? DEFAULT_FRAME_CACHE_MS
  const tickets = createTicketStore(ticketTtlMs)
  const streams = new Map<string, ActiveStream>()
  const frameCache = new Map<string, FrameCacheEntry>()
  const frameInFlight = new Map<string, Promise<Uint8Array>>()
  const allSockets = new Set<ServerWebSocket<SocketData>>()
  let listening: ListeningProxy | undefined

  const capturePng = async (serial: string): Promise<Uint8Array> => {
    const now = Date.now()
    const cached = frameCache.get(serial)
    if (cached && now - cached.at < frameCacheMs) return cached.bytes

    const pending = frameInFlight.get(serial)
    if (pending) return pending

    const fetcher = (async () => {
      const bytes = deps.captureFrame
        ? await deps.captureFrame(serial)
        : deps.adb
          ? await deps.adb.execBytes(serial, ['exec-out', 'screencap', '-p'])
          : (() => {
              throw new Error('No frame capture provider configured')
            })()
      frameCache.set(serial, { bytes, at: Date.now() })
      return bytes
    })()

    frameInFlight.set(serial, fetcher)
    try {
      return await fetcher
    } finally {
      frameInFlight.delete(serial)
    }
  }

  const control = async (serial: string, action: ControlAction): Promise<{ ok: boolean; warning?: string }> => {
    const active = streams.get(serial)
    if (active) {
      const result = await active.session.sendControl(action)
      if (result.ok || result.warning?.includes('Security settings')) return result
    }
    if (deps.fallbackControl) return deps.fallbackControl(serial, action)
    if (deps.adb) return runAdbControl(deps.adb, serial, action)
    return { ok: false, warning: 'No active control channel for this device' }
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
    void control(socket.data.serial, parsed.data)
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
    const serial = url.searchParams.get('serial') ?? ''
    const grant = tickets.verify(ticket, serial)
    if (!grant) return plainText('Unauthorized or expired stream ticket', 401)

    if (url.pathname === '/frame') {
      try {
        const png = await capturePng(serial)
        return new Response(new Uint8Array(png), {
          status: 200,
          headers: { 'content-type': 'image/png', ...CORS_HEADERS },
        })
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return plainText(`Failed to capture frame: ${detail}`, 502)
      }
    }

    if (url.pathname === '/ws') {
      if (!streams.has(serial)) return plainText('Stream is not active for this device', 404)
      if (server.upgrade(request, { data: { device: grant.device, serial } })) return undefined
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
            const active = streams.get(socket.data.serial)
            if (!active) {
              socket.close(SOCKET_CLOSE_STOPPED, 'Stream stopped')
              return
            }
            active.subscribers.add(socket)
            socket.send(
              JSON.stringify({
                type: 'meta',
                width: active.session.width,
                height: active.session.height,
                codec: 'h264',
              }),
            )
            for (const nal of active.session.configNals()) socket.send(nal)
          },
          message: handleWsMessage,
          close(socket) {
            allSockets.delete(socket)
            streams.get(socket.data.serial)?.subscribers.delete(socket)
          },
        },
      }),
    )
    const port = server.port ?? 0
    const share = deps.tailscale?.()?.share(port) ?? Promise.resolve(undefined)
    listening = { server, port, scope, share }
    return listening
  }

  const ensureSession = async (serial: string, options: StreamStartOptions): Promise<ActiveStream> => {
    const existing = streams.get(serial)
    if (existing) return existing

    const subscribers = new Set<ServerWebSocket<SocketData>>()
    const broadcast = (nal: NalUnit) => {
      for (const socket of subscribers) {
        try {
          socket.send(nal.data)
        } catch {}
      }
    }

    const onClose = () => {
      const current = streams.get(serial)
      if (!current || current.subscribers !== subscribers) return
      streams.delete(serial)
      for (const socket of subscribers) {
        try {
          socket.close(SOCKET_CLOSE_STOPPED, 'Stream ended')
        } catch {}
      }
      subscribers.clear()
    }

    let session: ScrcpySession
    if (deps.openSession) {
      session = await deps.openSession({ serial, options, onNal: broadcast, onClose })
    } else if (deps.adb && deps.sdk) {
      session = await createScrcpySession({
        serial,
        adb: deps.adb,
        sdk: deps.sdk,
        maxSize: options.maxSize,
        maxFps: options.maxFps,
        bitrate: options.bitrate,
        onNal: broadcast,
        onClose,
      })
    } else {
      throw new Error('No scrcpy session provider configured')
    }

    const active: ActiveStream = { session, subscribers }
    streams.set(serial, active)
    return active
  }

  const start = async (serial: string, device: string, opts: StreamStartOptions = {}): Promise<StreamSession> => {
    const proxy = ensureServer()
    const active = await ensureSession(serial, opts)
    const { secret, expiresAt } = tickets.issue(device, serial)
    const query = `?ticket=${encodeURIComponent(secret)}&serial=${encodeURIComponent(serial)}`
    const tailnet = await proxy.share
    const origins = [
      ...(tailnet ? [tailnet.url] : []),
      ...deps.hostHttp.addresses().map(address => originOf(address, proxy.port)),
    ]

    return {
      serial,
      wsUrls: origins.map(origin => `${origin.replace(/^http/, 'ws')}/ws${query}`),
      frameUrls: origins.map(origin => `${origin}/frame${query}`),
      width: active.session.width,
      height: active.session.height,
      codec: 'h264',
      expiresAt,
    }
  }

  const stop = async (serial: string) => {
    frameCache.delete(serial)
    const active = streams.get(serial)
    if (!active) return { ok: true }
    streams.delete(serial)
    for (const socket of active.subscribers) {
      try {
        socket.close(SOCKET_CLOSE_STOPPED, 'Stream stopped')
      } catch {}
    }
    active.subscribers.clear()
    await active.session.stop().catch(() => undefined)
    return { ok: true }
  }

  const revokeDevice = (device: string) => {
    tickets.revokeDevice(device)
    for (const socket of [...allSockets]) {
      if (socket.data.device !== device) continue
      allSockets.delete(socket)
      streams.get(socket.data.serial)?.subscribers.delete(socket)
      try {
        socket.close(SOCKET_CLOSE_REVOKED, 'Device revoked')
      } catch {}
    }
  }

  const dispose = async () => {
    tickets.clear()
    frameCache.clear()
    for (const serial of [...streams.keys()]) {
      await stop(serial)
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

type StreamProxy = ReturnType<typeof createStreamProxy>

export {
  createStreamProxy,
  type StreamHostHttp,
  type StreamProxy,
  type StreamProxyDeps,
  type StreamSessionRequest,
  type StreamStartOptions,
  type StreamTailscale,
}
