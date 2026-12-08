import type { Wire } from '@sand/devices-contract'
import { afterEach, describe, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import {
  androidAppAction,
  androidBuildChange,
  androidDevicesChange,
  androidDevicesList,
  androidEnv,
  androidLogBatch,
  type CrashReport,
  type LogEntry,
  type StreamSession,
} from '../src/contract'
import { NAL_IDR, NAL_PPS, NAL_SLICE, NAL_SPS, codecFromSps, createH264Decoder, splitAnnexB } from '../src/web/h264'
import { exceedsTapSlop, fittedRect, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction } from '../src/web/input'
import { createAndroidStore, filterLogs, formatCrashForChat, isAndroidFileList } from '../src/web/store'
import { pickCandidateUrl, shouldUseWebCodecs } from '../src/web/stream'

const SPS_NAL = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e])
const PPS_NAL = new Uint8Array([0x00, 0x00, 0x01, 0x68, 0xce, 0x38, 0x80])
const IDR_NAL = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21])
const SLICE_NAL = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x22, 0x10])

const concat = (...parts: Uint8Array[]) => {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.byteLength
  }
  return out
}

describe('android web h264 parser and decoder', () => {
  const originalDecoder = globalThis.VideoDecoder
  const originalChunk = globalThis.EncodedVideoChunk

  afterEach(() => {
    globalThis.VideoDecoder = originalDecoder
    globalThis.EncodedVideoChunk = originalChunk
  })

  test('splits mixed 3-byte and 4-byte Annex-B start codes and derives avc1 codec', () => {
    const units = splitAnnexB(concat(SPS_NAL, PPS_NAL, IDR_NAL, SLICE_NAL))
    expect(units.map(u => u.type)).toEqual([NAL_SPS, NAL_PPS, NAL_IDR, NAL_SLICE])
    expect(codecFromSps(SPS_NAL)).toBe('avc1.42e01e')
  })

  test('waits for SPS+PPS and first IDR before decoding delta slices', () => {
    const configured: string[] = []
    const decoded: { type: string; size: number }[] = []

    class FakeChunk {
      type: string
      data: Uint8Array
      constructor(init: { type: string; data: Uint8Array }) {
        this.type = init.type
        this.data = init.data
      }
    }

    class FakeDecoder {
      state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured'
      configure(cfg: { codec: string }) {
        configured.push(cfg.codec)
        this.state = 'configured'
      }
      decode(chunk: FakeChunk) {
        decoded.push({ type: chunk.type, size: chunk.data.byteLength })
      }
      close() {
        this.state = 'closed'
      }
    }

    globalThis.VideoDecoder = FakeDecoder as unknown as typeof VideoDecoder
    globalThis.EncodedVideoChunk = FakeChunk as unknown as typeof EncodedVideoChunk

    const decoder = createH264Decoder({ onFrame: () => {}, onError: () => {} })
    decoder.push(SLICE_NAL)
    decoder.push(SPS_NAL)
    decoder.push(PPS_NAL)
    decoder.push(SLICE_NAL)
    expect(decoded).toEqual([])

    decoder.push(IDR_NAL)
    decoder.push(SLICE_NAL)
    expect(configured).toEqual(['avc1.42e01e'])
    expect(decoded).toEqual([
      { type: 'key', size: SPS_NAL.byteLength + PPS_NAL.byteLength + IDR_NAL.byteLength },
      { type: 'delta', size: SLICE_NAL.byteLength },
    ])
    decoder.close()
  })
})

describe('android web stream transport selection', () => {
  const session: StreamSession = {
    serial: 'emulator-5554',
    wsUrls: ['wss://host.ts.net/ws?t=1', 'ws://127.0.0.1:4100/ws?t=1'],
    frameUrls: ['https://host.ts.net/frame?t=1', 'http://127.0.0.1:4100/frame?t=1'],
    width: 1080,
    height: 2400,
    codec: 'h264',
    expiresAt: Date.now() + 60_000,
  }

  test('picks protocol-matching URLs and falls back to HTTP when WebCodecs or wss is unavailable', () => {
    expect(pickCandidateUrl(session.wsUrls, 'https:')).toBe('wss://host.ts.net/ws?t=1')
    expect(pickCandidateUrl(session.wsUrls, 'http:')).toBe('ws://127.0.0.1:4100/ws?t=1')
    expect(shouldUseWebCodecs(session, 'https:', true)).toBe(true)
    expect(shouldUseWebCodecs(session, 'http:', false)).toBe(false)

    const lanOnly: StreamSession = { ...session, wsUrls: ['ws://192.168.1.5:4100/ws?t=1'] }
    expect(shouldUseWebCodecs(lanOnly, 'https:', true)).toBe(false)
    expect(shouldUseWebCodecs(lanOnly, 'http:', true)).toBe(true)
  })
})

describe('android web input mapping', () => {
  const box = { left: 100, top: 50, width: 400, height: 400 }
  const device = { width: 1000, height: 2000 }

  test('maps pointer coordinates inside pillarboxed canvas and clamps out-of-bounds clicks', () => {
    const fitted = fittedRect(box, device)
    expect(fitted).toEqual({ left: 200, top: 50, width: 200, height: 400 })
    expect(toDevicePoint(300, 250, box, device)).toEqual({ x: 500, y: 1000, width: 1000, height: 2000 })
    expect(toDevicePoint(120, 10, box, device)).toEqual({ x: 0, y: 0, width: 1000, height: 2000 })
  })

  test('distinguishes tap from swipe using slop threshold', () => {
    const startPoint = { x: 200, y: 400, width: 1000, height: 2000 }
    const origin = { clientX: 240, clientY: 130, point: startPoint, startedAt: 1000, moved: false }
    expect(exceedsTapSlop(origin, 244, 133)).toBe(false)
    expect(exceedsTapSlop(origin, 255, 130)).toBe(true)

    expect(pointerFinishAction(origin, startPoint, 1080)).toEqual({ type: 'tap', ...startPoint })
    const movedOrigin = { ...origin, moved: true }
    expect(pointerFinishAction(movedOrigin, { x: 200, y: 900, width: 1000, height: 2000 }, 1220)).toEqual({
      type: 'swipe',
      x1: 200,
      y1: 400,
      x2: 200,
      y2: 900,
      width: 1000,
      height: 2000,
      durationMs: 220,
    })
  })

  test('maps keyboard and wheel events to control actions', () => {
    expect(keyToControlAction({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false })).toEqual({ type: 'key', key: 'enter' })
    expect(keyToControlAction({ key: 'a', ctrlKey: false, metaKey: false, altKey: false })).toEqual({ type: 'text', text: 'a' })
    expect(keyToControlAction({ key: 'c', ctrlKey: true, metaKey: false, altKey: false })).toBeUndefined()
    expect(wheelToControlAction({ clientX: 300, clientY: 250, deltaX: 0, deltaY: 100 }, box, device)).toEqual({
      type: 'scroll',
      x: 500,
      y: 1000,
      width: 1000,
      height: 2000,
      dx: -0,
      dy: -4,
    })
  })
})

describe('android web store helpers and state', () => {
  test('detects Android Gradle and manifest workspaces', () => {
    expect(isAndroidFileList(['README.md', 'app/build.gradle.kts', 'settings.gradle.kts'])).toBe(true)
    expect(isAndroidFileList(['app/src/main/AndroidManifest.xml'])).toBe(true)
    expect(isAndroidFileList(['src/AndroidManifest.xml'])).toBe(true)
    expect(isAndroidFileList(['package.json', 'src/index.ts'])).toBe(false)
  })

  test('filters logcat by severity and search query and formats crashes for chat', () => {
    const entries: LogEntry[] = [
      { seq: 1, ts: '2026-01-01 10:00:00.000', pid: 1, tid: 1, level: 'D', tag: 'Net', message: 'ping' },
      { seq: 2, ts: '2026-01-01 10:00:01.000', pid: 1, tid: 1, level: 'W', tag: 'Auth', message: 'token expired', packageName: 'com.acme.shop' },
      { seq: 3, ts: '2026-01-01 10:00:02.000', pid: 1, tid: 1, level: 'E', tag: 'AndroidRuntime', message: 'NullPointerException' },
    ]
    expect(filterLogs(entries, 'W', '').map(e => e.seq)).toEqual([2, 3])
    expect(filterLogs(entries, 'D', 'acme').map(e => e.seq)).toEqual([2])

    const crash: CrashReport = {
      id: 'c1',
      ts: '10:00:02',
      kind: 'fatal',
      packageName: 'com.acme.shop',
      summary: 'java.lang.NullPointerException: missing cart',
      stack: ['at com.acme.shop.CartScreen.open(CartScreen.kt:42)'],
    }
    const formatted = formatCrashForChat(crash)
    expect(formatted).toContain('Android FATAL crash in `com.acme.shop`')
    expect(formatted).toContain('CartScreen.kt:42')
  })

  test('reacts to wire device, build, and log events and dispatches device tool RPCs', async () => {
    const listeners = new Map<unknown, (payload: unknown) => void>()
    const calls: { req: unknown; input: unknown }[] = []

    const fakeWire = {
      call: async (req: unknown, input: unknown) => {
        calls.push({ req, input })
        if (req === androidDevicesList) return { devices: [], avds: [] }
        if (req === androidEnv) return { accel: { ok: true, detail: 'WHPX' }, scrcpyCached: true }
        if (req === androidAppAction) return { ok: true, foreground: { packageName: 'com.acme.shop' } }
        return { ok: true }
      },
      on: (ev: unknown, fn: (payload: unknown) => void) => {
        listeners.set(ev, fn)
        return () => listeners.delete(ev)
      },
      fetch: async () => new Response(),
    } as unknown as Wire

    const app = createApp()
    const store = createAndroidStore(app, fakeWire)

    listeners.get(androidDevicesChange)?.({
      devices: [{ serial: 'emulator-5554', avd: 'Pixel_8_API_35', kind: 'emulator', state: 'online' }],
      avds: [{ name: 'Pixel_8_API_35', runningSerial: 'emulator-5554' }],
    })
    expect(store.selectedSerial.get()).toBe('emulator-5554')
    expect(store.hasActiveDevices()).toBe(true)

    listeners.get(androidBuildChange)?.({
      id: 'b1',
      cwd: '/repo',
      task: ':app:assembleDebug',
      phase: 'building',
      startedAt: Date.now(),
      diagnostics: [],
    })
    expect(store.buildStatus.get()?.phase).toBe('building')

    listeners.get(androidLogBatch)?.({
      serial: 'emulator-5554',
      entries: [{ seq: 9, ts: '10:00:05', pid: 42, tid: 42, level: 'E', tag: 'App', message: 'boom' }],
      crashes: [{ id: 'c2', ts: '10:00:05', kind: 'fatal', summary: 'boom', stack: [] }],
    })
    expect(store.logs.get()).toHaveLength(1)
    expect(store.crashes.get()).toHaveLength(1)

    await store.applyDeviceSettings({ darkMode: false, fontScale: 1.15 })
    expect(calls.some(c => c.req === androidAppAction)).toBe(true)

    await app.dispose()
  })
})
