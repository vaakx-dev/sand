import { createHandlers, type Caller, type Request as WireRequest } from '@sand/host-hub/contract'
import { hostChannel, type HostChannel } from '@sand/host-runtimes/contract'
import { skills, type Skills } from '@sand/skills/contract'
import { tools, type Tool, type ToolContext, type ToolGroup, type Tools } from '@sand/tools/contract'
import { describe, expect, test } from 'bun:test'
import { createApp, service } from 'drydock'
import {
  iosAppAction,
  iosBuildRun,
  iosBuildStatus,
  iosDeviceBoot,
  iosDeviceCreate,
  iosDeviceErase,
  iosDeviceOpen,
  iosDevicesList,
  iosDeviceShutdown,
  iosEnv,
  iosLogsClear,
  iosLogsTail,
  iosUiAction,
  iosUiSnapshot,
} from '../src/contract'
import runtimePlugin from '../src/runtime/index'
import { group, iosTools, type StoredImage } from '../src/runtime/tools'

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
  const cwd = overrides.cwd ?? '/workspace/sample-ios-app'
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
    call: { type: 'tool_call', id: 'call-1', name: 'ios', input: {} },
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

  const list = iosTools({ host: () => channel, putImage })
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

describe('ios runtime tools', () => {
  test('dispatches ios_device actions with agent caller', async () => {
    const harness = createHarness()
    const udid = 'SIM-UDID-1'
    harness.handlers.handle(iosEnv, () => ({
      platform: 'darwin' as const,
      supported: true,
      xcodePath: '/Applications/Xcode.app/Contents/Developer',
      xcodeVersion: '16.2',
      simctl: '/usr/bin/xcrun',
      xcodebuild: '/usr/bin/xcodebuild',
      idb: '/opt/homebrew/bin/idb',
      uiDriver: 'idb' as const,
      runtimes: [{ identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2', name: 'iOS 18.2', version: '18.2', available: true }],
      deviceTypes: [{ identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro', name: 'iPhone 16 Pro' }],
      diagnostics: [],
    }))
    harness.handlers.handle(iosDevicesList, () => ({
      simulators: [
        {
          udid,
          name: 'iPhone 16 Pro',
          runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
          runtimeName: 'iOS 18.2',
          deviceType: 'iPhone 16 Pro',
          state: 'booted' as const,
          available: true,
          screen: { width: 1206, height: 2622 },
        },
      ],
      runtimes: [{ identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2', name: 'iOS 18.2', version: '18.2', available: true }],
      deviceTypes: [{ identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro', name: 'iPhone 16 Pro' }],
    }))
    harness.handlers.handle(iosDeviceBoot, () => ({ udid, name: 'iPhone 16 Pro', state: 'booted' as const }))
    harness.handlers.handle(iosDeviceShutdown, () => ({ ok: true }))
    harness.handlers.handle(iosDeviceErase, () => ({ ok: true }))
    harness.handlers.handle(iosDeviceCreate, ({ name, runtime }) => ({
      udid: 'SIM-UDID-2',
      name,
      runtime,
      state: 'shutdown' as const,
      available: true,
    }))
    harness.handlers.handle(iosDeviceOpen, () => ({ ok: true }))

    const context = makeContext({ id: 'conv-ios-1' })
    const envOut = await runTool(harness, 'ios_device', { action: 'env', refresh: true }, context)
    const listOut = await runTool(harness, 'ios_device', { action: 'list' }, context)
    const bootOut = await runTool(harness, 'ios_device', { action: 'boot', udid, openApp: true }, context)
    const shutdownOut = await runTool(harness, 'ios_device', { action: 'shutdown', udid }, context)
    const eraseOut = await runTool(harness, 'ios_device', { action: 'erase', udid }, context)
    const createOut = await runTool(
      harness,
      'ios_device',
      {
        action: 'create',
        name: 'QA iPhone',
        deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
      },
      context,
    )
    const openOut = await runTool(harness, 'ios_device', { action: 'open', udid }, context)

    expect(envOut).toContain('Xcode: /Applications/Xcode.app/Contents/Developer (16.2)')
    expect(envOut).toContain('UI driver: idb')
    expect(listOut).toContain('SIM-UDID-1 [booted] iPhone 16 Pro (iOS 18.2, iPhone 16 Pro, 1206x2622)')
    expect(bootOut).toBe('Booted iPhone 16 Pro (SIM-UDID-1) [booted].')
    expect(shutdownOut).toBe('Shut down SIM-UDID-1.')
    expect(eraseOut).toBe('Erased SIM-UDID-1.')
    expect(createOut).toBe('Created QA iPhone (SIM-UDID-2) [shutdown].')
    expect(openOut).toBe('Opened Simulator for SIM-UDID-1.')

    expect(harness.calls.map(call => call.id)).toEqual([
      'ios.env',
      'ios.devices.list',
      'ios.device.boot',
      'ios.device.shutdown',
      'ios.device.erase',
      'ios.device.create',
      'ios.device.open',
    ])
    for (const call of harness.calls) {
      expect(call.caller).toEqual({ device: 'agent', kind: 'agent', actor: { id: 'conv-ios-1' } })
    }
  })

  test('defaults ios_build cwd to conversation cwd and formats Swift diagnostics and XCTest failures', async () => {
    const harness = createHarness()
    harness.handlers.handle(iosBuildRun, ({ cwd, scheme }) => ({
      id: 'build-1',
      cwd,
      scheme: scheme ?? 'SampleApp',
      phase: 'failed' as const,
      startedAt: 1000,
      finishedAt: 4200,
      durationMs: 3200,
      summary: '1 error, 1 test failure',
      diagnostics: [
        {
          file: 'Sources/LoginView.swift',
          line: 42,
          col: 15,
          severity: 'error' as const,
          source: 'swift' as const,
          message: 'Cannot find type Token in scope',
        },
      ],
      testFailures: [
        {
          suite: 'LoginTests',
          test: 'testSignInRedirects',
          file: 'Tests/LoginTests.swift',
          line: 27,
          message: 'XCTAssertEqual failed: ("idle") is not equal to ("signedIn")',
        },
      ],
    }))
    harness.handlers.handle(iosBuildStatus, () => undefined)

    const context = makeContext({ cwd: '/workspace/checkout-ios' })
    const runOut = await runTool(harness, 'ios_build', { action: 'test', scheme: 'CheckoutApp' }, context)
    const statusOut = await runTool(harness, 'ios_build', { action: 'status' }, context)

    expect(harness.calls[0]?.input).toMatchObject({ cwd: '/workspace/checkout-ios', action: 'test', scheme: 'CheckoutApp' })
    expect(harness.calls[1]?.input).toEqual({ cwd: '/workspace/checkout-ios' })
    expect(runOut).toContain('Build CheckoutApp: failed in 3.2s (/workspace/checkout-ios)')
    expect(runOut).toContain('Sources/LoginView.swift:42:15 [error] Cannot find type Token in scope')
    expect(runOut).toContain('LoginTests.testSignInRedirects (Tests/LoginTests.swift:27): XCTAssertEqual failed: ("idle") is not equal to ("signedIn")')
    expect(statusOut).toBe('No build recorded for /workspace/checkout-ios.')
  })

  test('formats ios_ui compact snapshot and stores screenshot as image block', async () => {
    const harness = createHarness()
    const udid = 'SIM-UDID-1'
    const sampleSnapshot = {
      udid,
      width: 393,
      height: 852,
      driver: 'idb' as const,
      sparse: false,
      capturedAt: 1000,
      nodes: [
        {
          ref: '@e1',
          role: 'Button',
          label: 'Sign in',
          identifier: 'sign_in_btn',
          enabled: true,
          bounds: { x: 24, y: 700, width: 345, height: 48 },
        },
        {
          ref: '@e2',
          role: 'TextField',
          label: 'Email',
          value: 'alex@example.com',
          focused: true,
          bounds: { x: 24, y: 200, width: 345, height: 44 },
        },
      ],
    }

    harness.handlers.handle(iosUiSnapshot, () => sampleSnapshot)
    harness.handlers.handle(iosUiAction, ({ action }) => {
      if (action === 'screenshot') {
        return {
          ok: true,
          detail: 'Annotated screenshot',
          snapshot: sampleSnapshot,
          imageBase64: Buffer.from([137, 80, 78, 71]).toString('base64'),
          mimeType: 'image/png',
          width: 393,
          height: 852,
        }
      }
      return {
        ok: true,
        detail: 'Tapped @e1',
        matched: sampleSnapshot.nodes[0],
      }
    })

    const snapOut = await runTool(harness, 'ios_ui', { udid, action: 'snapshot' })
    expect(snapOut).toBe(
      [
        'Screen 393x852 [idb]',
        '@e1 Button "Sign in" id=sign_in_btn (24,700 345x48)',
        '@e2 TextField "Email" value="alex@example.com" [focused] (24,200 345x44)',
      ].join('\n'),
    )

    const shotOut = await runTool(harness, 'ios_ui', { udid, action: 'screenshot', annotate: true })
    expect(Array.isArray(shotOut)).toBe(true)
    if (Array.isArray(shotOut)) {
      expect(shotOut).toHaveLength(2)
      expect(shotOut[0]).toEqual({
        type: 'text',
        text: [
          'Screenshot 393x852',
          'Annotated screenshot',
          'Screen 393x852 [idb]',
          '@e1 Button "Sign in" id=sign_in_btn (24,700 345x48)',
          '@e2 TextField "Email" value="alex@example.com" [focused] (24,200 345x44)',
        ].join('\n'),
      })
      expect(shotOut[1]).toEqual({
        type: 'image',
        hash: 'img-hash-1',
        size: 4,
        mediaType: 'image/png',
        name: 'SIM-UDID-1.png',
        width: 393,
        height: 852,
      })
    }
    expect(harness.storedImages).toHaveLength(1)

    const tapOut = await runTool(harness, 'ios_ui', { udid, action: 'tap', ref: '@e1' })
    expect(tapOut).toContain('OK: tap (Tapped @e1)')
    expect(tapOut).toContain('Matched: @e1 Button "Sign in" id=sign_in_btn (24,700 345x48)')
  })

  test('dispatches ios_app, ios_sim_settings, and ios_logs with crash report formatting', async () => {
    const harness = createHarness()
    const udid = 'SIM-UDID-1'
    harness.handlers.handle(iosAppAction, ({ action }) => {
      if (action === 'launch') return { ok: true, pid: 4120 }
      if (action === 'container') return { ok: true, path: '/tmp/sim/data/Container' }
      if (action === 'clipboard') return { ok: true, text: 'hello' }
      return { ok: true, detail: `ran ${action}` }
    })
    harness.handlers.handle(iosLogsTail, ({ crashesOnly }) => ({
      entries: crashesOnly
        ? []
        : [
            {
              seq: 1,
              ts: '14:02:10.120',
              pid: 4120,
              level: 'info' as const,
              process: 'SampleApp',
              subsystem: 'com.example.sample',
              category: 'auth',
              message: 'Loaded sign-in screen',
            },
          ],
      crashes: [
        {
          id: 'crash-1',
          file: 'SampleApp-2026-12-08-140212.ips',
          ts: '2026-12-08T14:02:12Z',
          process: 'SampleApp',
          bundleId: 'com.example.sample',
          exception: 'EXC_BAD_ACCESS',
          summary: 'KERN_INVALID_ADDRESS at 0x0',
          stack: ['0 SampleApp 0x1004a120c SignInController.submit()', '1 UIKitCore 0x18012ab04 -[UIApplication sendAction:to:from:forEvent:]'],
        },
      ],
    }))
    harness.handlers.handle(iosLogsClear, () => ({ ok: true }))

    const launchOut = await runTool(harness, 'ios_app', { udid, action: 'launch', bundleId: 'com.example.sample' })
    const containerOut = await runTool(harness, 'ios_app', { udid, action: 'container', bundleId: 'com.example.sample', container: 'data' })
    const appearanceOut = await runTool(harness, 'ios_sim_settings', { udid, action: 'appearance', appearance: 'dark' })
    const clipboardOut = await runTool(harness, 'ios_sim_settings', { udid, action: 'clipboard', clipboardMode: 'get' })
    const crashOut = await runTool(harness, 'ios_logs', { udid, action: 'crashes', sinceLastAction: true })
    const tailOut = await runTool(harness, 'ios_logs', { udid, action: 'tail', limit: 20 })
    const clearOut = await runTool(harness, 'ios_logs', { udid, action: 'clear' })

    expect(launchOut).toBe('PID: 4120')
    expect(containerOut).toBe('Path: /tmp/sim/data/Container')
    expect(appearanceOut).toBe('OK: appearance (ran appearance)')
    expect(clipboardOut).toBe('Clipboard: hello')
    expect(crashOut).toBe(
      [
        'Crashes (1):',
        '[EXC_BAD_ACCESS] SampleApp / com.example.sample 2026-12-08T14:02:12Z (SampleApp-2026-12-08-140212.ips): KERN_INVALID_ADDRESS at 0x0',
        '  0 SampleApp 0x1004a120c SignInController.submit()',
        '  1 UIKitCore 0x18012ab04 -[UIApplication sendAction:to:from:forEvent:]',
      ].join('\n'),
    )
    expect(tailOut).toContain('14:02:10.120 INFO SampleApp[4120] (com.example.sample/auth): Loaded sign-in screen')
    expect(clearOut).toBe('Cleared simulator logs on SIM-UDID-1.')

    expect(harness.calls[2]?.id).toBe('ios.app.action')
    expect(harness.calls[2]?.input).toMatchObject({ udid, action: 'appearance', appearance: 'dark' })
    expect(harness.calls[4]?.id).toBe('ios.logs.tail')
    expect(harness.calls[4]?.input).toMatchObject({ udid, crashesOnly: true, sinceLastAction: true })
    expect(harness.calls[6]?.id).toBe('ios.logs.clear')
  })

  test('runtime plugin registers tool group, 6 tools, and bundled skill directory', async () => {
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
      'ios_device',
      'ios_build',
      'ios_ui',
      'ios_app',
      'ios_sim_settings',
      'ios_logs',
    ])
    expect(registeredSkills).toHaveLength(1)
    expect(await Bun.file(`${registeredSkills[0]}/SKILL.md`).exists()).toBe(true)

    await app.dispose()
  })
})
