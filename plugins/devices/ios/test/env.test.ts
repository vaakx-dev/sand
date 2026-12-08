import { describe, expect, test } from 'bun:test'
import type { RunCommandResult } from '@sand/process-tree'
import {
  assertMacHost,
  createIosEnv,
  parseDeviceTypesJson,
  parseRuntimesJson,
  parseXcodeVersion,
  type CommandRunner,
} from '../src/host/env'

const ok = (stdout: string): RunCommandResult => ({
  code: 0,
  stdout,
  stderr: '',
  timedOut: false,
  aborted: false,
})

const fail = (stderr = 'not found', code = 1): RunCommandResult => ({
  code,
  stdout: '',
  stderr,
  timedOut: false,
  aborted: false,
})

const SAMPLE_SIMCTL_JSON = JSON.stringify({
  runtimes: [
    {
      identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
      name: 'iOS 18.2',
      version: '18.2',
      isAvailable: true,
    },
    {
      identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-17-5',
      name: 'iOS 17.5',
      version: '17.5',
      availability: '(unavailable, runtime profile not found)',
    },
  ],
  devicetypes: [
    {
      identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
      name: 'iPhone 16 Pro',
      productFamily: 'iPhone',
    },
    {
      identifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M2',
      name: 'iPad Air 11-inch (M2)',
      productFamily: 'iPad',
    },
  ],
})

describe('iOS env parsers', () => {
  test('parseXcodeVersion extracts version and optional build number', () => {
    expect(parseXcodeVersion('Xcode 16.2\nBuild version 16C5032a\n')).toBe('16.2 (16C5032a)')
    expect(parseXcodeVersion('Xcode 15.4\n')).toBe('15.4')
    expect(parseXcodeVersion('xcode-select: error: tool xcodebuild requires Xcode')).toBeUndefined()
  })

  test('parseRuntimesJson and parseDeviceTypesJson normalize simctl JSON and handle malformed input', () => {
    const runtimes = parseRuntimesJson(SAMPLE_SIMCTL_JSON)
    expect(runtimes).toEqual([
      {
        identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
        name: 'iOS 18.2',
        version: '18.2',
        available: true,
      },
      {
        identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-17-5',
        name: 'iOS 17.5',
        version: '17.5',
        available: false,
      },
    ])

    const deviceTypes = parseDeviceTypesJson(SAMPLE_SIMCTL_JSON)
    expect(deviceTypes).toEqual([
      {
        identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
        name: 'iPhone 16 Pro',
        productFamily: 'iPhone',
      },
      {
        identifier: 'com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M2',
        name: 'iPad Air 11-inch (M2)',
        productFamily: 'iPad',
      },
    ])

    expect(parseRuntimesJson('{invalid')).toEqual([])
    expect(parseDeviceTypesJson('{invalid')).toEqual([])
  })
})

describe('createIosEnv', () => {
  test('returns graceful unsupported diagnostics on non-macOS hosts without running commands', async () => {
    let calls = 0
    const runner: CommandRunner = async () => {
      calls++
      return ok('')
    }

    const winEnv = createIosEnv({}, { platform: 'win32', runner })
    const inspected = await winEnv.inspect()
    expect(inspected).toEqual({
      platform: 'win32',
      supported: false,
      uiDriver: 'none',
      runtimes: [],
      deviceTypes: [],
      diagnostics: [expect.stringContaining('macOS')],
    })
    expect(calls).toBe(0)
    expect(() => assertMacHost('win32')).toThrow(/macOS/i)
    expect(() => assertMacHost('linux')).toThrow(/macOS/i)
    await expect(winEnv.requireXcrun()).rejects.toThrow(/macOS/i)
  })

  test('discovers full macOS Xcode toolchain, runtimes, device types, and idb driver', async () => {
    const runner: CommandRunner = async argv => {
      const joined = argv.join(' ')
      if (joined === 'xcode-select -p') return ok('/Applications/Xcode.app/Contents/Developer\n')
      if (joined === '/usr/bin/xcrun --find simctl') return ok('/Applications/Xcode.app/Contents/Developer/usr/bin/simctl\n')
      if (joined === '/usr/bin/xcrun --find xcodebuild') return ok('/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild\n')
      if (joined === '/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild -version') {
        return ok('Xcode 16.2\nBuild version 16C5032a\n')
      }
      if (joined === '/usr/bin/xcrun simctl list -j runtimes devicetypes') return ok(SAMPLE_SIMCTL_JSON)
      return fail(`unexpected: ${joined}`)
    }

    const env = createIosEnv(
      {},
      {
        platform: 'darwin',
        runner,
        which: bin => (bin === 'xcrun' ? '/usr/bin/xcrun' : bin === 'idb' ? '/opt/homebrew/bin/idb' : null),
      },
    )

    const inspected = await env.inspect()
    expect(inspected.supported).toBe(true)
    expect(inspected.xcodePath).toBe('/Applications/Xcode.app/Contents/Developer')
    expect(inspected.xcodeVersion).toBe('16.2 (16C5032a)')
    expect(inspected.simctl).toBe('/Applications/Xcode.app/Contents/Developer/usr/bin/simctl')
    expect(inspected.xcodebuild).toBe('/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild')
    expect(inspected.idb).toBe('/opt/homebrew/bin/idb')
    expect(inspected.uiDriver).toBe('idb')
    expect(inspected.runtimes).toHaveLength(2)
    expect(inspected.deviceTypes).toHaveLength(2)
    expect(inspected.diagnostics).toEqual([])
    expect(await env.requireXcrun()).toBe('/usr/bin/xcrun')
    expect(await env.requireXcodebuild()).toBe('/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild')
  })

  test('reports actionable diagnostics when Command Line Tools are selected or idb/axe are missing', async () => {
    const cltRunner: CommandRunner = async argv => {
      if (argv[0] === 'xcode-select') return ok('/Library/Developer/CommandLineTools\n')
      return fail('tool requires Xcode')
    }
    const cltEnv = createIosEnv({}, { platform: 'darwin', runner: cltRunner, which: () => null })
    const cltResult = await cltEnv.inspect()
    expect(cltResult.supported).toBe(false)
    expect(cltResult.uiDriver).toBe('none')
    expect(cltResult.diagnostics.some(line => line.includes('Command Line Tools'))).toBe(true)
    expect(cltResult.diagnostics.some(line => line.includes('xcode-select -s'))).toBe(true)

    const simctlOnlyRunner: CommandRunner = async argv => {
      const joined = argv.join(' ')
      if (joined === 'xcode-select -p') return ok('/Applications/Xcode.app/Contents/Developer\n')
      if (joined.endsWith('--find simctl')) return ok('/Applications/Xcode.app/Contents/Developer/usr/bin/simctl\n')
      if (joined.endsWith('--find xcodebuild')) return ok('/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild\n')
      if (joined.endsWith('-version')) return ok('Xcode 16.1\n')
      if (joined.includes('simctl list -j')) return ok(SAMPLE_SIMCTL_JSON)
      return fail()
    }
    const simctlOnlyEnv = createIosEnv({}, { platform: 'darwin', runner: simctlOnlyRunner, which: () => null })
    const simctlOnly = await simctlOnlyEnv.inspect()
    expect(simctlOnly.supported).toBe(true)
    expect(simctlOnly.uiDriver).toBe('simctl')
    expect(simctlOnly.diagnostics.some(line => line.includes('brew install idb-companion'))).toBe(true)
  })
})
