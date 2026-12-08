import { accessSync, constants } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeAtomic } from '@sand/util/fs'
import type { Socket, Subprocess } from 'bun'
import type { AndroidKey, ControlAction } from '../contract'
import type { Adb } from './adb'
import type { AndroidSdk } from './sdk'

interface NalUnit {
  data: Uint8Array
  type: number
  isKeyFrame: boolean
  isConfig: boolean
}

interface NalSplitter {
  push(chunk: Uint8Array): void
  flush(): void
  configNals(): Uint8Array[]
  reset(): void
}

interface ScrcpySessionOptions {
  serial: string
  adb: Adb
  sdk: AndroidSdk
  maxSize?: number
  maxFps?: number
  bitrate?: number
  onNal: (nal: NalUnit) => void
  onClose?: () => void
  onError?: (error: Error) => void
}

interface ScrcpySession {
  serial: string
  width: number
  height: number
  configNals(): Uint8Array[]
  sendControl(action: ControlAction): Promise<{ ok: boolean; warning?: string }>
  stop(): Promise<void>
}

interface StartCodeMatch {
  index: number
  length: number
}

const SCRCPY_VERSION = '3.1'
const SCRCPY_URL = 'https://github.com/Genymobile/scrcpy/releases/download/v3.1/scrcpy-server-v3.1'
const SCRCPY_SHA256 = 'a39d901a39982493b2195971c5c4314380c39778b46489964f4e456835d3b2b9'
const SCRCPY_REMOTE_PATH = '/data/local/tmp/scrcpy-server.jar'

const TYPE_INJECT_KEYCODE = 0
const TYPE_INJECT_TEXT = 1
const TYPE_INJECT_TOUCH_EVENT = 2
const TYPE_INJECT_SCROLL_EVENT = 3
const TYPE_ROTATE_DEVICE = 11

const KEY_ACTION_DOWN = 0
const KEY_ACTION_UP = 1

const TOUCH_ACTION_DOWN = 0
const TOUCH_ACTION_UP = 1
const TOUCH_ACTION_MOVE = 2

const AMOTION_EVENT_BUTTON_PRIMARY = 1
const MAX_PRESSURE = 0xffff
const SCROLL_SCALE = 0x7fff
const SWIPE_STEPS = 5

const NAL_TYPE_IDR = 5
const NAL_TYPE_SPS = 7
const NAL_TYPE_PPS = 8

const VIDEO_HEADER_BYTES = 13
const CONNECT_RETRIES = 40
const CONNECT_RETRY_MS = 100
const DEFAULT_MAX_SIZE = 1280
const DEFAULT_MAX_FPS = 30
const DEFAULT_BITRATE = 4_000_000

const INPUT_SECURITY_GUIDANCE =
  "Enable 'USB debugging (Security settings)' in Developer Options (MIUI/HyperOS/ColorOS/OriginOS)"

const ANDROID_KEYCODES: Record<Exclude<AndroidKey, 'rotate'>, number> = {
  back: 4,
  home: 3,
  recents: 187,
  power: 26,
  volume_up: 24,
  volume_down: 25,
  enter: 66,
  delete: 67,
  tab: 61,
  escape: 111,
}

const fileExists = (path: string) => {
  try {
    accessSync(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

const sha256Hex = (data: Uint8Array) => new Bun.CryptoHasher('sha256').update(data).digest('hex')

const ensureScrcpyServer = async (sdk: AndroidSdk): Promise<string> => {
  const custom = sdk.scrcpyCustomPath()
  if (custom) {
    if (!fileExists(custom)) throw new Error(`Configured scrcpy-server file not found: ${custom}`)
    return custom
  }

  const cachePath = sdk.scrcpyCachePath()
  if (fileExists(cachePath)) {
    const existing = new Uint8Array(await Bun.file(cachePath).arrayBuffer())
    if (sha256Hex(existing) === SCRCPY_SHA256) return cachePath
  }

  const response = await fetch(SCRCPY_URL)
  if (!response.ok) {
    throw new Error(`Failed to download scrcpy-server v${SCRCPY_VERSION}: HTTP ${response.status}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const actualHash = sha256Hex(bytes)
  if (actualHash !== SCRCPY_SHA256) {
    throw new Error(`scrcpy-server v${SCRCPY_VERSION} SHA-256 mismatch: expected ${SCRCPY_SHA256}, got ${actualHash}`)
  }

  await mkdir(dirname(cachePath), { recursive: true })
  await writeAtomic(cachePath, bytes)
  return cachePath
}

const findStartCode = (buffer: Uint8Array, from: number): StartCodeMatch | undefined => {
  const limit = buffer.length - 2
  for (let i = from; i < limit; i++) {
    if (buffer[i] !== 0 || buffer[i + 1] !== 0) continue
    if (buffer[i + 2] === 1) return { index: i, length: 3 }
    if (i + 3 < buffer.length && buffer[i + 2] === 0 && buffer[i + 3] === 1) {
      return { index: i, length: 4 }
    }
  }
  return undefined
}

const concatBytes = (first: Uint8Array, second: Uint8Array) => {
  if (first.length === 0) return second
  if (second.length === 0) return first
  const combined = new Uint8Array(first.length + second.length)
  combined.set(first, 0)
  combined.set(second, first.length)
  return combined
}

const createNalSplitter = (onNal: (nal: NalUnit) => void): NalSplitter => {
  let buffer: Uint8Array = new Uint8Array(0)
  let sps: Uint8Array | undefined
  let pps: Uint8Array | undefined

  const emitUnit = (slice: Uint8Array, startCodeLength: number) => {
    if (slice.length <= startCodeLength) return
    const copy = slice.slice()
    const type = copy[startCodeLength]! & 0x1f
    if (type === NAL_TYPE_SPS) sps = copy
    else if (type === NAL_TYPE_PPS) pps = copy
    onNal({
      data: copy,
      type,
      isKeyFrame: type === NAL_TYPE_IDR,
      isConfig: type === NAL_TYPE_SPS || type === NAL_TYPE_PPS,
    })
  }

  const push = (chunk: Uint8Array) => {
    if (chunk.length === 0) return
    buffer = concatBytes(buffer, chunk)
    let first = findStartCode(buffer, 0)
    if (!first) {
      if (buffer.length > 3) buffer = buffer.slice(buffer.length - 3)
      return
    }

    while (true) {
      const next = findStartCode(buffer, first.index + first.length)
      if (!next) break
      emitUnit(buffer.subarray(first.index, next.index), first.length)
      first = next
    }

    buffer = buffer.slice(first.index)
  }

  const flush = () => {
    const first = findStartCode(buffer, 0)
    if (first && buffer.length > first.index + first.length) {
      emitUnit(buffer.subarray(first.index), first.length)
    }
    buffer = new Uint8Array(0)
  }

  const configNals = () => {
    const list: Uint8Array[] = []
    if (sps) list.push(sps)
    if (pps) list.push(pps)
    return list
  }

  const reset = () => {
    buffer = new Uint8Array(0)
    sps = undefined
    pps = undefined
  }

  return { push, flush, configNals, reset }
}

const encodeKeyEvent = (action: number, keycode: number): Uint8Array => {
  const bytes = new Uint8Array(14)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, TYPE_INJECT_KEYCODE)
  view.setUint8(1, action)
  view.setUint32(2, keycode, false)
  view.setUint32(6, 0, false)
  view.setUint32(10, 0, false)
  return bytes
}

const encodeTextEvent = (text: string): Uint8Array => {
  const encoded = new TextEncoder().encode(text)
  const bytes = new Uint8Array(5 + encoded.length)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, TYPE_INJECT_TEXT)
  view.setUint32(1, encoded.length, false)
  bytes.set(encoded, 5)
  return bytes
}

const encodeTouchEvent = (
  action: number,
  pointerId: bigint,
  x: number,
  y: number,
  width: number,
  height: number,
): Uint8Array => {
  const bytes = new Uint8Array(32)
  const view = new DataView(bytes.buffer)
  const isUp = action === TOUCH_ACTION_UP
  const isMove = action === TOUCH_ACTION_MOVE
  view.setUint8(0, TYPE_INJECT_TOUCH_EVENT)
  view.setUint8(1, action)
  view.setBigInt64(2, pointerId, false)
  view.setInt32(10, Math.round(x), false)
  view.setInt32(14, Math.round(y), false)
  view.setUint16(18, Math.max(1, Math.round(width)), false)
  view.setUint16(20, Math.max(1, Math.round(height)), false)
  view.setUint16(22, isUp ? 0 : MAX_PRESSURE, false)
  view.setUint32(24, isMove ? 0 : AMOTION_EVENT_BUTTON_PRIMARY, false)
  view.setUint32(28, isUp ? 0 : AMOTION_EVENT_BUTTON_PRIMARY, false)
  return bytes
}

const clampScroll = (value: number) => {
  const clamped = Math.max(-1, Math.min(1, value))
  return Math.round(clamped * SCROLL_SCALE)
}

const encodeScrollEvent = (x: number, y: number, width: number, height: number, dx: number, dy: number): Uint8Array => {
  const bytes = new Uint8Array(21)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, TYPE_INJECT_SCROLL_EVENT)
  view.setInt32(1, Math.round(x), false)
  view.setInt32(5, Math.round(y), false)
  view.setUint16(9, Math.max(1, Math.round(width)), false)
  view.setUint16(11, Math.max(1, Math.round(height)), false)
  view.setInt16(13, clampScroll(dx), false)
  view.setInt16(15, clampScroll(dy), false)
  view.setUint32(17, 0, false)
  return bytes
}

const encodeControlMessage = (action: ControlAction): Uint8Array[] => {
  if (action.type === 'tap') {
    return [
      encodeTouchEvent(TOUCH_ACTION_DOWN, 0n, action.x, action.y, action.width, action.height),
      encodeTouchEvent(TOUCH_ACTION_UP, 0n, action.x, action.y, action.width, action.height),
    ]
  }
  if (action.type === 'touch') {
    const code = action.action === 'down' ? TOUCH_ACTION_DOWN : action.action === 'move' ? TOUCH_ACTION_MOVE : TOUCH_ACTION_UP
    return [encodeTouchEvent(code, BigInt(action.pointerId ?? 0), action.x, action.y, action.width, action.height)]
  }
  if (action.type === 'swipe') {
    const messages: Uint8Array[] = [
      encodeTouchEvent(TOUCH_ACTION_DOWN, 0n, action.x1, action.y1, action.width, action.height),
    ]
    for (let step = 1; step <= SWIPE_STEPS; step++) {
      const ratio = step / (SWIPE_STEPS + 1)
      const x = action.x1 + (action.x2 - action.x1) * ratio
      const y = action.y1 + (action.y2 - action.y1) * ratio
      messages.push(encodeTouchEvent(TOUCH_ACTION_MOVE, 0n, x, y, action.width, action.height))
    }
    messages.push(encodeTouchEvent(TOUCH_ACTION_UP, 0n, action.x2, action.y2, action.width, action.height))
    return messages
  }
  if (action.type === 'scroll') {
    return [encodeScrollEvent(action.x, action.y, action.width, action.height, action.dx, action.dy)]
  }
  if (action.type === 'text') {
    return [encodeTextEvent(action.text)]
  }
  if (action.key === 'rotate') {
    return [new Uint8Array([TYPE_ROTATE_DEVICE])]
  }
  const keycode = ANDROID_KEYCODES[action.key]
  return [encodeKeyEvent(KEY_ACTION_DOWN, keycode), encodeKeyEvent(KEY_ACTION_UP, keycode)]
}

const detectInputSecurityError = (output: string): string | undefined => {
  if (!output) return undefined
  if (/SecurityException/i.test(output) && /(INJECT_EVENTS|injectInputEvent|permission|MIUI|Security settings)/i.test(output)) {
    return INPUT_SECURITY_GUIDANCE
  }
  if (/java\.lang\.SecurityException/i.test(output) && /input/i.test(output)) {
    return INPUT_SECURITY_GUIDANCE
  }
  return undefined
}

const randomScid = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  bytes[0] = bytes[0]! & 0x7f
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

const connectVideoSocket = async (
  port: number,
  splitter: NalSplitter,
  onClose: () => void,
  onError: (error: Error) => void,
): Promise<{ socket: Socket<undefined>; width: number; height: number }> => {
  for (let attempt = 0; attempt < CONNECT_RETRIES; attempt++) {
    try {
      const result = await new Promise<{ socket: Socket<undefined>; width: number; height: number }>((resolve, reject) => {
        let headerBuf: Uint8Array = new Uint8Array(0)
        let headerReady = false
        let settled = false

        const fail = (error: Error) => {
          if (settled) return
          settled = true
          reject(error)
        }

        void Bun.connect({
          hostname: '127.0.0.1',
          port,
          socket: {
            data(socket, chunk) {
              const data = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
              if (!headerReady) {
                headerBuf = concatBytes(headerBuf, data)
                if (headerBuf.length < VIDEO_HEADER_BYTES) return
                const view = new DataView(headerBuf.buffer, headerBuf.byteOffset, headerBuf.byteLength)
                const width = view.getUint32(5, false)
                const height = view.getUint32(9, false)
                headerReady = true
                settled = true
                resolve({ socket, width, height })
                const rest = headerBuf.subarray(VIDEO_HEADER_BYTES)
                headerBuf = new Uint8Array(0)
                if (rest.length > 0) splitter.push(rest)
                return
              }
              splitter.push(data)
            },
            close() {
              if (!headerReady) {
                fail(new Error('scrcpy video socket closed before handshake completed'))
                return
              }
              splitter.flush()
              onClose()
            },
            error(_socket, error) {
              if (!headerReady) fail(error)
              else onError(error)
            },
            connectError(_socket, error) {
              fail(error)
            },
          },
        }).catch(error => fail(error instanceof Error ? error : new Error(String(error))))
      })
      return result
    } catch (error) {
      if (attempt === CONNECT_RETRIES - 1) throw error
      await Bun.sleep(CONNECT_RETRY_MS)
    }
  }
  throw new Error('Failed to connect to scrcpy video socket')
}

const connectControlSocket = async (port: number): Promise<Socket<undefined>> =>
  Bun.connect({
    hostname: '127.0.0.1',
    port,
    socket: {
      data() {},
      close() {},
      error() {},
    },
  })

const drainProcessOutput = (
  stream: ReadableStream<Uint8Array> | number | undefined,
  onChunk: (text: string) => void,
) => {
  if (!stream || typeof stream === 'number') return
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        onChunk(decoder.decode(value, { stream: true }))
      }
    } catch {}
  })()
}

const createScrcpySession = async ({
  serial,
  adb,
  sdk,
  maxSize = DEFAULT_MAX_SIZE,
  maxFps = DEFAULT_MAX_FPS,
  bitrate = DEFAULT_BITRATE,
  onNal,
  onClose,
  onError,
}: ScrcpySessionOptions): Promise<ScrcpySession> => {
  const jarPath = await ensureScrcpyServer(sdk)
  await adb.push(serial, jarPath, SCRCPY_REMOTE_PATH)

  const scid = randomScid()
  const localPort = await adb.forward(serial, 0, `localabstract:scrcpy_${scid}`)
  const adbPath = await sdk.requireAdb()

  let securityWarning: string | undefined
  let serverLog = ''
  let closed = false
  let videoSocket: Socket<undefined> | undefined
  let controlSocket: Socket<undefined> | undefined
  let serverProcess: Subprocess | undefined

  const notifyClose = () => {
    if (closed) return
    closed = true
    onClose?.()
  }

  const splitter = createNalSplitter(onNal)

  const serverArgs = [
    adbPath,
    '-s',
    serial,
    'shell',
    `CLASSPATH=${SCRCPY_REMOTE_PATH}`,
    'app_process',
    '/',
    'com.genymobile.scrcpy.Server',
    SCRCPY_VERSION,
    `scid=${scid}`,
    'tunnel_forward=true',
    'audio=false',
    'control=true',
    'send_device_meta=false',
    'send_frame_meta=false',
    'send_dummy_byte=true',
    'video_codec=h264',
    `max_size=${maxSize}`,
    `max_fps=${maxFps}`,
    `video_bit_rate=${bitrate}`,
  ]

  const cleanup = async () => {
    try {
      videoSocket?.end()
    } catch {}
    try {
      controlSocket?.end()
    } catch {}
    try {
      serverProcess?.kill()
    } catch {}
    await adb.removeForward(serial, localPort).catch(() => undefined)
    notifyClose()
  }

  try {
    serverProcess = Bun.spawn(serverArgs, {
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      windowsHide: true,
    })

    const onOutput = (text: string) => {
      serverLog += text
      securityWarning ??= detectInputSecurityError(serverLog)
    }
    drainProcessOutput(serverProcess.stdout, onOutput)
    drainProcessOutput(serverProcess.stderr, onOutput)

    const video = await connectVideoSocket(localPort, splitter, notifyClose, error => onError?.(error))
    videoSocket = video.socket
    controlSocket = await connectControlSocket(localPort)

    void serverProcess.exited.then(() => notifyClose())

    const sendControl = async (action: ControlAction) => {
      if (closed || !controlSocket) {
        return { ok: false, warning: securityWarning ?? 'scrcpy control socket is closed' }
      }
      const messages = encodeControlMessage(action)
      const stepDelay = action.type === 'swipe' && action.durationMs ? Math.max(10, Math.round(action.durationMs / messages.length)) : 0
      for (let i = 0; i < messages.length; i++) {
        controlSocket.write(messages[i]!)
        if (stepDelay > 0 && i < messages.length - 1) await Bun.sleep(stepDelay)
      }
      return securityWarning ? { ok: true, warning: securityWarning } : { ok: true }
    }

    return {
      serial,
      width: video.width,
      height: video.height,
      configNals: () => splitter.configNals(),
      sendControl,
      stop: cleanup,
    }
  } catch (error) {
    await cleanup()
    const security = detectInputSecurityError(serverLog)
    if (security) throw new Error(security)
    throw error
  }
}

export {
  ANDROID_KEYCODES,
  SCRCPY_SHA256,
  SCRCPY_URL,
  SCRCPY_VERSION,
  createNalSplitter,
  createScrcpySession,
  detectInputSecurityError,
  encodeControlMessage,
  ensureScrcpyServer,
  type NalSplitter,
  type NalUnit,
  type ScrcpySession,
  type ScrcpySessionOptions,
}
