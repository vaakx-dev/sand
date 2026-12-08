import type { Wire } from '@sand/devices-contract'
import { describe, expect, test } from 'bun:test'
import { createApp } from 'drydock'
import {
  iosAppAction,
  iosBuildChange,
  iosDevicesChange,
  iosDevicesList,
  iosEnv,
  iosLogBatch,
  type IosCrashReport,
  type IosLogEntry,
  type IosStreamSession,
} from '../src/contract'
import { exceedsTapSlop, fittedRect, keyToControlAction, pointerFinishAction, toDevicePoint, wheelToControlAction } from '../src/web/input'
import { createIosStore, filterLogs, formatCrashForChat, isIosFileList, parsePushPayload } from '../src/web/store'
import { pickCandidateUrl, shouldUseWebSocket } from '../src/web/stream'

describe('iOS web stream transport selection', () => {
  const session: IosStreamSession = {
    udid: 'SIM-1',
    wsUrls: ['wss://host.ts.net/ws?ticket=a&udid=SIM-1', 'ws://127.0.0.1:4200/ws?ticket=a&udid=SIM-1'],
    frameUrls: ['https://host.ts.net/frame?ticket=a&udid=SIM-1', 'http://127.0.0.1:4200/frame?ticket=a&udid=SIM-1'],
    width: 393,
    height: 852,
    codec: 'jpeg',
    expiresAt: Date.now() + 60_000,
  }

  test('picks protocol-matching URLs and falls back to HTTP when wss is unavailable over https', () => {
    expect(pickCandidateUrl(session.wsUrls, 'https:')).toBe('wss://host.ts.net/ws?ticket=a&udid=SIM-1')
    expect(pickCandidateUrl(session.wsUrls, 'http:')).toBe('ws://127.0.0.1:4200/ws?ticket=a&udid=SIM-1')
    expect(shouldUseWebSocket(session, 'https:')).toBe(true)

    const lanOnly: IosStreamSession = { ...session, wsUrls: ['ws://192.168.1.9:4200/ws?ticket=a&udid=SIM-1'] }
    expect(shouldUseWebSocket(lanOnly, 'https:')).toBe(false)
    expect(shouldUseWebSocket(lanOnly, 'http:')).toBe(true)
    expect(shouldUseWebSocket({ ...session, wsUrls: [] }, 'http:')).toBe(false)
  })
})

describe('iOS web input mapping', () => {
  const box = { left: 100, top: 50, width: 400, height: 400 }
  const device = { width: 400, height: 800 }

  test('maps pointer coordinates inside pillarboxed viewport and clamps out-of-bounds clicks', () => {
    expect(fittedRect(box, device)).toEqual({ left: 200, top: 50, width: 200, height: 400 })
    expect(toDevicePoint(300, 250, box, device)).toEqual({ x: 200, y: 400, width: 400, height: 800 })
    expect(toDevicePoint(120, 10, box, device)).toEqual({ x: 0, y: 0, width: 400, height: 800 })
  })

  test('distinguishes tap from swipe using slop threshold', () => {
    const startPoint = { x: 100, y: 200, width: 400, height: 800 }
    const origin = { clientX: 240, clientY: 130, point: startPoint, startedAt: 1000, moved: false }
    expect(exceedsTapSlop(origin, 244, 133)).toBe(false)
    expect(exceedsTapSlop(origin, 255, 130)).toBe(true)

    expect(pointerFinishAction(origin, startPoint, 1080)).toEqual({ type: 'tap', ...startPoint })
    expect(pointerFinishAction({ ...origin, moved: true }, { x: 100, y: 500, width: 400, height: 800 }, 1220)).toEqual({
      type: 'swipe',
      x1: 100,
      y1: 200,
      x2: 100,
      y2: 500,
      width: 400,
      height: 800,
      durationMs: 220,
    })
  })

  test('maps keyboard, arrow keys, and wheel events to control actions', () => {
    expect(keyToControlAction({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false })).toEqual({ type: 'key', key: 'enter' })
    expect(keyToControlAction({ key: 'ArrowUp', ctrlKey: false, metaKey: false, altKey: false })).toEqual({ type: 'key', key: 'up' })
    expect(keyToControlAction({ key: 'x', ctrlKey: false, metaKey: false, altKey: false })).toEqual({ type: 'text', text: 'x' })
    expect(keyToControlAction({ key: 'v', ctrlKey: false, metaKey: true, altKey: false })).toBeUndefined()
    expect(wheelToControlAction({ clientX: 300, clientY: 250, deltaX: 0, deltaY: 100 }, box, device)).toEqual({
      type: 'scroll',
      x: 200,
      y: 400,
      width: 400,
      height: 800,
      dx: -0,
      dy: -4,
    })
  })
})

describe('iOS web store helpers and state', () => {
  test('detects Xcode and Swift workspaces', () => {
    expect(isIosFileList(['README.md', 'TrailMap.xcodeproj/project.pbxproj'])).toBe(true)
    expect(isIosFileList(['ios/App.xcworkspace/contents.xcworkspacedata'])).toBe(true)
    expect(isIosFileList(['Package.swift', 'Sources/App/Main.swift'])).toBe(true)
    expect(isIosFileList(['App/Info.plist'])).toBe(true)
    expect(isIosFileList(['package.json', 'src/index.ts'])).toBe(false)
  })

  test('filters unified logs by severity and query, formats crashes, and parses push payloads', () => {
    const entries: IosLogEntry[] = [
      { seq: 1, ts: '2026-01-01 09:41:00.000', pid: 10, level: 'debug', process: 'TrailMap', message: 'tile cache warm' },
      { seq: 2, ts: '2026-01-01 09:41:01.000', pid: 10, level: 'default', process: 'TrailMap', subsystem: 'com.trailmap.sync', message: 'loaded 3 waypoints' },
      { seq: 3, ts: '2026-01-01 09:41:02.000', pid: 10, level: 'error', process: 'TrailMap', message: 'elevation profile missing' },
    ]
    expect(filterLogs(entries, 'default', '').map(e => e.seq)).toEqual([2, 3])
    expect(filterLogs(entries, 'debug', 'sync').map(e => e.seq)).toEqual([2])

    const crash: IosCrashReport = {
      id: 'ips-1',
      file: '/tmp/TrailMap.ips',
      ts: '09:41:03',
      process: 'TrailMap',
      exception: 'EXC_BAD_ACCESS',
      summary: 'Fatal error: Unexpectedly found nil while unwrapping an Optional value',
      stack: ['0 TrailMap 0x104a2b8c0 HikeSummaryView.body.getter + 148'],
    }
    const formatted = formatCrashForChat(crash)
    expect(formatted).toContain('EXC_BAD_ACCESS crash in `TrailMap`')
    expect(formatted).toContain('HikeSummaryView.body.getter')

    expect(parsePushPayload('Order #42 shipped')).toEqual({ aps: { alert: 'Order #42 shipped', sound: 'default' } })
    expect(parsePushPayload('{"aps":{"badge":3}}')).toEqual({ aps: { badge: 3 } })
  })

  test('reacts to wire events and dispatches device tool RPCs', async () => {
    const listeners = new Map<unknown, (payload: unknown) => void>()
    const calls: { req: unknown; input: unknown }[] = []

    const fakeWire = {
      call: async (req: unknown, input: unknown) => {
        calls.push({ req, input })
        if (req === iosDevicesList) return { simulators: [], runtimes: [], deviceTypes: [] }
        if (req === iosEnv) {
          return { platform: 'darwin', supported: true, uiDriver: 'idb', runtimes: [], deviceTypes: [], diagnostics: [] }
        }
        if (req === iosAppAction) return { ok: true, text: 'copied-value' }
        return { ok: true }
      },
      on: (ev: unknown, fn: (payload: unknown) => void) => {
        listeners.set(ev, fn)
        return () => listeners.delete(ev)
      },
      fetch: async () => new Response(),
    } as unknown as Wire

    const app = createApp()
    const store = createIosStore(app, fakeWire)

    listeners.get(iosDevicesChange)?.({
      simulators: [
        {
          udid: 'SIM-16-PRO',
          name: 'iPhone 16 Pro',
          runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
          runtimeName: 'iOS 18.2',
          state: 'booted',
          available: true,
        },
      ],
      runtimes: [{ identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2', name: 'iOS 18.2', version: '18.2', available: true }],
      deviceTypes: [{ identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro', name: 'iPhone 16 Pro' }],
    })
    expect(store.selectedUdid.get()).toBe('SIM-16-PRO')
    expect(store.hasActiveSimulators()).toBe(true)

    listeners.get(iosBuildChange)?.({
      id: 'b1',
      cwd: '/repo',
      scheme: 'TrailMap',
      phase: 'building',
      startedAt: Date.now(),
      diagnostics: [],
    })
    expect(store.buildStatus.get()?.phase).toBe('building')

    listeners.get(iosLogBatch)?.({
      udid: 'SIM-16-PRO',
      entries: [{ seq: 7, ts: '09:41:05', pid: 42, level: 'error', process: 'TrailMap', message: 'boom' }],
      crashes: [{ id: 'c2', file: '/tmp/c2.ips', ts: '09:41:05', process: 'TrailMap', summary: 'boom', stack: [] }],
    })
    expect(store.logs.get()).toHaveLength(1)
    expect(store.crashes.get()).toHaveLength(1)

    await store.setAppearance('dark')
    await store.setStatusBar({ time: '9:41', dataNetwork: '5g' })
    await store.openUrl('example://orders/42')
    await store.changePrivacy('com.trailmap.app', 'location', 'grant')
    await store.sendPush('com.trailmap.app', 'Trail ready')
    await store.setLocation(37.3346, -122.009)
    await store.getClipboard()

    expect(store.clipboardText.get()).toBe('copied-value')
    const appCalls = calls.filter(c => c.req === iosAppAction)
    expect(appCalls).toHaveLength(7)

    await app.dispose()
  })
})
