import { createHandlers, type Caller, type Request as WireRequest } from '@sand/host-hub/contract'
import { hostChannel, type HostChannel } from '@sand/host-runtimes/contract'
import { skills, type Skills } from '@sand/skills/contract'
import { tools, type Tool, type ToolContext, type ToolGroup, type Tools } from '@sand/tools/contract'
import { describe, expect, test } from 'bun:test'
import { createApp, service } from 'drydock'
import {
  androidAppAction,
  androidBuildRun,
  androidBuildStatus,
  androidDeviceBoot,
  androidDeviceConnect,
  androidDeviceStop,
  androidDevicesList,
  androidEnv,
  androidLogsClear,
  androidLogsTail,
  androidSnapshotLoad,
  androidSnapshotSave,
  androidUiAction,
  androidUiSnapshot,
} from '../src/contract'
import runtimePlugin from '../src/runtime/index'
import { androidTools, group, type StoredImage } from '../src/runtime/tools'

interface RecordedCall {
  id: string
  input: unknown
  caller: Caller
}

interface TestHarness {
  toolsByName: Map<string, Tool>
  calls: RecordedCall[]
  storedImages: { bytes: Uint8Array; mediaType: string }[]
  handlers: ReturnType<typeof createHandlers>
}

function makeContext(overrides: { id?: string; cwd?: string } = {}): ToolContext {
  const id = overrides.id ?? 'conv-42'
  const cwd = overrides.cwd ?? '/workspace/sample-app'
  const controller = new AbortController()
  return {
    cwd,
    signal: controller.signal,
    messaged: controller.signal,
    conversation: {
      id,
      cwd,
      role: 'thread',
      append: () => ({ id: 'e1', session: id, parent: null, at: 0, type: 'message', data: null, seq: 1 }),
      path: () => [],
      entries: () => [],
    },
    call: { type: 'tool_call', id: 'call-1', name: 'android', input: {} },
    turn: 'turn-1',
    progress() {},
    wait: () => () => {},
  }
}

function createHarness(): TestHarness {
  const handlers = createHandlers()
  const calls: RecordedCall[] = []
  const storedImages: { bytes: Uint8Array; mediaType: string }[] = []

  const channel: HostChannel = {
    call() {
      throw new Error('Expected hostChannel.ask with agent caller')
    },
    ask<I, O>(req: WireRequest<I, O>, input: I, caller: Caller) {
      calls.push({ id: req.id, input, caller })
      return handlers.ask(req, input, caller)
    },
    on: () => () => {},
  }

  const putImage = (bytes: Uint8Array, mediaType: string): StoredImage => {
    storedImages.push({ bytes, mediaType })
    return { hash: 'img-hash-1', size: bytes.byteLength, mediaType }
  }

  const list = androidTools({ host: () => channel, putImage })
  return {
    toolsByName: new Map(list.map(tool => [tool.name, tool])),
    calls,
    storedImages,
    handlers,
  }
}

async function runTool(harness: TestHarness, name: string, rawInput: unknown, context = makeContext()) {
  const tool = harness.toolsByName.get(name)
  if (!tool) throw new Error(`Missing tool ${name}`)
  const parsed = tool.input.parse(rawInput)
  return tool.run(parsed, context)
}

describe('android runtime tools', () => {
  test('dispatches android_device actions with agent caller', async () => {
    const harness = createHarness()
    harness.handlers.handle(androidEnv, () => ({
      sdkRoot: '/sdk',
      adb: '/sdk/platform-tools/adb',
      emulator: '/sdk/emulator/emulator',
      accel: { ok: true, detail: 'WHPX ready' },
      scrcpyCached: true,
    }))
    harness.handlers.handle(androidDevicesList, () => ({
      devices: [
        {
          serial: 'emulator-5554',
          model: 'Pixel_8',
          avd: 'Pixel_8_API_35',
          api: 35,
          kind: 'emulator' as const,
          state: 'online' as const,
          screen: { width: 1080, height: 2400 },
        },
      ],
      avds: [{ name: 'Pixel_8_API_35', api: 35, abi: 'x86_64', runningSerial: 'emulator-5554' }],
    }))
    harness.handlers.handle(androidDeviceBoot, ({ avd }) => ({ serial: 'emulator-5556', avd }))
    harness.handlers.handle(androidDeviceStop, () => ({ ok: true }))
    harness.handlers.handle(androidDeviceConnect, ({ address }) => ({ serial: address, message: `connected to ${address}` }))
    harness.handlers.handle(androidSnapshotSave, ({ name }) => ({ ok: true, name }))
    harness.handlers.handle(androidSnapshotLoad, ({ name }) => ({ ok: true, name }))

    const context = makeContext({ id: 'conv-device' })
    const envOut = await runTool(harness, 'android_device', { action: 'env', refresh: true }, context)
    const listOut = await runTool(harness, 'android_device', { action: 'list' }, context)
    const bootOut = await runTool(harness, 'android_device', { action: 'boot', avd: 'Pixel_8_API_35', headless: true }, context)
    const stopOut = await runTool(harness, 'android_device', { action: 'stop', serial: 'emulator-5556' }, context)
    const connectOut = await runTool(harness, 'android_device', { action: 'connect', address: '192.168.1.40:5555' }, context)
    const saveOut = await runTool(harness, 'android_device', { action: 'snapshot_save', serial: 'emulator-5554', name: 'clean' }, context)
    const loadOut = await runTool(harness, 'android_device', { action: 'snapshot_load', serial: 'emulator-5554', name: 'clean' }, context)

    expect(envOut).toContain('SDK: /sdk')
    expect(envOut).toContain('Acceleration: ok (WHPX ready)')
    expect(listOut).toContain('emulator-5554 [online, emulator] Pixel_8 (avd Pixel_8_API_35, API 35, 1080x2400)')
    expect(listOut).toContain('Pixel_8_API_35 (API 35, x86_64, running as emulator-5554)')
    expect(bootOut).toBe('Booted AVD Pixel_8_API_35 as emulator-5556.')
    expect(stopOut).toBe('Stopped emulator-5556.')
    expect(connectOut).toBe('Connected 192.168.1.40:5555: connected to 192.168.1.40:5555')
    expect(saveOut).toBe('Saved snapshot "clean" on emulator-5554.')
    expect(loadOut).toBe('Loaded snapshot "clean" on emulator-5554.')

    expect(harness.calls.map(call => call.id)).toEqual([
      'android.env',
      'android.devices.list',
      'android.device.boot',
      'android.device.stop',
      'android.device.connect',
      'android.snapshot.save',
      'android.snapshot.load',
    ])
    for (const call of harness.calls) {
      expect(call.caller).toEqual({ device: 'agent', kind: 'agent', actor: { id: 'conv-device' } })
    }
  })

  test('defaults android_build cwd to conversation.cwd and formats diagnostics and crashes', async () => {
    const harness = createHarness()
    harness.handlers.handle(androidBuildRun, input => ({
      id: 'build-1',
      cwd: input.cwd,
      task: input.task ?? ':app:assembleDebug',
      phase: 'failed' as const,
      startedAt: 1000,
      finishedAt: 3500,
      durationMs: 2500,
      diagnostics: [
        {
          file: 'app/src/MainActivity.kt',
          line: 42,
          col: 15,
          severity: 'error' as const,
          source: 'kotlin' as const,
          message: 'Unresolved reference: binding',
        },
      ],
      crashes: [
        {
          id: 'c1',
          ts: '12:00:01.000',
          kind: 'fatal' as const,
          packageName: 'com.example.demo',
          pid: 2210,
          summary: 'IllegalStateException: Boom',
          stack: ['at com.example.demo.Main.run(Main.kt:12)'],
        },
      ],
    }))
    harness.handlers.handle(androidBuildStatus, ({ cwd }) => ({
      id: 'build-1',
      cwd: cwd ?? '',
      task: ':app:testDebugUnitTest',
      phase: 'succeeded' as const,
      startedAt: 1000,
      durationMs: 1200,
      diagnostics: [],
    }))

    const context = makeContext({ id: 'conv-build', cwd: '/projects/sample-android' })
    const runOut = await runTool(harness, 'android_build', { action: 'install_run', serial: 'emulator-5554' }, context)
    const statusOut = await runTool(harness, 'android_build', { action: 'status' }, context)

    expect(harness.calls[0]?.id).toBe('android.build.run')
    expect(harness.calls[0]?.input).toMatchObject({ cwd: '/projects/sample-android', action: 'install_run', serial: 'emulator-5554' })
    expect(harness.calls[1]?.id).toBe('android.build.status')
    expect(harness.calls[1]?.input).toEqual({ cwd: '/projects/sample-android' })

    expect(runOut).toContain('Build :app:assembleDebug: failed in 2.5s (/projects/sample-android)')
    expect(runOut).toContain('app/src/MainActivity.kt:42:15 [error] Unresolved reference: binding')
    expect(runOut).toContain('[FATAL] com.example.demo, pid 2210 12:00:01.000: IllegalStateException: Boom')
    expect(statusOut).toContain('Build :app:testDebugUnitTest: succeeded in 1.2s (/projects/sample-android)')
  })

  test('formats android_ui snapshot compactly and returns image block for screenshot', async () => {
    const harness = createHarness()
    const snapshot = {
      serial: 'emulator-5554',
      width: 1080,
      height: 2400,
      packageName: 'com.example.demo',
      activity: '.LoginActivity',
      sparse: true,
      capturedAt: 1234,
      nodes: [
        {
          ref: '@e1',
          role: 'button',
          text: 'Sign in',
          contentDesc: 'Sign in button',
          resourceId: 'btn_login',
          clickable: true,
          bounds: { left: 100, top: 800, right: 980, bottom: 920 },
        },
        {
          ref: '@e2',
          role: 'input',
          resourceId: 'field_email',
          editable: true,
          focused: true,
          bounds: { left: 100, top: 600, right: 980, bottom: 720 },
        },
      ],
    }

    harness.handlers.handle(androidUiSnapshot, () => snapshot)
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    harness.handlers.handle(androidUiAction, ({ action }) =>
      action === 'screenshot'
        ? {
            ok: true,
            width: 540,
            height: 1200,
            mimeType: 'image/png',
            imageBase64: Buffer.from(pngBytes).toString('base64'),
            snapshot,
          }
        : { ok: true, detail: 'Tapped @e1', matched: snapshot.nodes[0] },
    )

    const snapOut = await runTool(harness, 'android_ui', { serial: 'emulator-5554', action: 'snapshot' })
    expect(snapOut).toBe(
      [
        'Screen 1080x2400 (com.example.demo/.LoginActivity) [sparse: true]',
        '@e1 button "Sign in" desc="Sign in button" id=btn_login [clickable] (100,800)-(980,920)',
        '@e2 input id=field_email [editable,focused] (100,600)-(980,720)',
      ].join('\n'),
    )

    const shotOut = await runTool(harness, 'android_ui', { serial: 'emulator-5554', action: 'screenshot', annotate: true })
    expect(Array.isArray(shotOut)).toBe(true)
    if (!Array.isArray(shotOut)) throw new Error('Expected image content blocks')
    expect(shotOut[0]).toEqual({
      type: 'text',
      text: [
        'Screenshot 540x1200',
        'Screen 1080x2400 (com.example.demo/.LoginActivity) [sparse: true]',
        '@e1 button "Sign in" desc="Sign in button" id=btn_login [clickable] (100,800)-(980,920)',
        '@e2 input id=field_email [editable,focused] (100,600)-(980,720)',
      ].join('\n'),
    })
    expect(shotOut[1]).toEqual({
      type: 'image',
      mediaType: 'image/png',
      hash: 'img-hash-1',
      size: pngBytes.byteLength,
      width: 540,
      height: 1200,
      name: 'emulator-5554.png',
    })
    expect(harness.storedImages).toHaveLength(1)
    expect(Array.from(harness.storedImages[0]!.bytes)).toEqual(Array.from(pngBytes))

    const tapOut = await runTool(harness, 'android_ui', { serial: 'emulator-5554', action: 'tap', ref: '@e1' })
    expect(tapOut).toContain('OK: tap (Tapped @e1)')
    expect(tapOut).toContain('Matched: @e1 button "Sign in"')
  })

  test('dispatches android_app and android_logs with crash formatting', async () => {
    const harness = createHarness()
    harness.handlers.handle(androidAppAction, ({ action }) =>
      action === 'foreground'
        ? { ok: true, foreground: { packageName: 'com.example.demo', activity: '.HomeActivity' } }
        : { ok: true, detail: `ran ${action}` },
    )
    harness.handlers.handle(androidLogsTail, ({ crashesOnly }) => ({
      entries: crashesOnly
        ? []
        : [{ seq: 1, ts: '12:01:00.123', pid: 400, tid: 401, level: 'I' as const, tag: 'DemoTag', message: 'Started screen' }],
      crashes: [
        {
          id: 'crash-9',
          ts: '12:01:02.500',
          kind: 'anr' as const,
          packageName: 'com.example.demo',
          pid: 400,
          summary: 'Input dispatching timed out',
          stack: ['at android.os.MessageQueue.nativePollOnce(Native Method)', 'at android.os.Looper.loop(Looper.java:201)'],
        },
      ],
    }))
    harness.handlers.handle(androidLogsClear, () => ({ ok: true }))

    const fgOut = await runTool(harness, 'android_app', { serial: 'emulator-5554', action: 'foreground' })
    const deepOut = await runTool(harness, 'android_app', { serial: 'emulator-5554', action: 'deep_link', uri: 'example://orders/42' })
    const crashOut = await runTool(harness, 'android_logs', { serial: 'emulator-5554', action: 'crashes', sinceLastAction: true })
    const tailOut = await runTool(harness, 'android_logs', { serial: 'emulator-5554', action: 'tail', limit: 20 })
    const clearOut = await runTool(harness, 'android_logs', { serial: 'emulator-5554', action: 'clear' })

    expect(fgOut).toBe('Foreground: com.example.demo/.HomeActivity')
    expect(deepOut).toBe('OK: deep_link (ran deep_link)')
    expect(crashOut).toBe(
      [
        'Crashes (1):',
        '[ANR] com.example.demo, pid 400 12:01:02.500: Input dispatching timed out',
        '  at android.os.MessageQueue.nativePollOnce(Native Method)',
        '  at android.os.Looper.loop(Looper.java:201)',
      ].join('\n'),
    )
    expect(tailOut).toContain('12:01:00.123 I/DemoTag(400): Started screen')
    expect(clearOut).toBe('Cleared logcat on emulator-5554.')

    expect(harness.calls[2]?.id).toBe('android.logs.tail')
    expect(harness.calls[2]?.input).toMatchObject({ serial: 'emulator-5554', crashesOnly: true, sinceLastAction: true })
    expect(harness.calls[4]?.id).toBe('android.logs.clear')
  })

  test('runtime plugin registers tool group, 5 tools, and bundled skill directory', async () => {
    const app = createApp()
    const registeredGroups: ToolGroup[] = []
    const registeredTools: Tool[] = []
    const registeredSkills: string[] = []

    const fakeTools = {
      group(item: ToolGroup) {
        registeredGroups.push(item)
        return () => {}
      },
      register(tool: Tool) {
        registeredTools.push(tool)
        return () => {}
      },
    } as unknown as Tools

    const fakeSkills: Skills = {
      list: async () => [],
      register(dir) {
        registeredSkills.push(dir)
        return () => {}
      },
    }

    const mediaStore = service<{ put(bytes: Uint8Array, mediaType: string): StoredImage }>('media')
    app.provide(tools, fakeTools)
    app.provide(skills, fakeSkills)
    app.provide(mediaStore, { put: (bytes: Uint8Array, mediaType: string) => ({ hash: 'h', size: bytes.byteLength, mediaType }) })
    app.provide(hostChannel, {
      call: () => Promise.reject(new Error('unused')),
      ask: () => Promise.resolve({} as never),
      on: () => () => {},
    })

    app.plugin(runtimePlugin)
    await app.settled()

    expect(registeredGroups).toEqual([group])
    expect(registeredTools.map(tool => tool.name)).toEqual([
      'android_device',
      'android_build',
      'android_ui',
      'android_app',
      'android_logs',
    ])
    expect(registeredSkills).toHaveLength(1)
    expect(await Bun.file(`${registeredSkills[0]}/SKILL.md`).exists()).toBe(true)

    await app.dispose()
  })
})
