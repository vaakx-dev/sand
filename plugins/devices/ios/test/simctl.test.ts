import { describe, expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import type { RunCommandResult } from '@sand/process-tree'
import { createIosEnv, type CommandRunner } from '../src/host/env'
import { createSimctl, parseSimulatorsJson } from '../src/host/simctl'

const ok = (stdout = ''): RunCommandResult => ({
  code: 0,
  stdout,
  stderr: '',
  timedOut: false,
  aborted: false,
})

const fail = (stderr: string, code = 1): RunCommandResult => ({
  code,
  stdout: '',
  stderr,
  timedOut: false,
  aborted: false,
})

const SAMPLE_LIST_JSON = JSON.stringify({
  runtimes: [
    {
      identifier: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
      name: 'iOS 18.2',
      version: '18.2',
      isAvailable: true,
    },
  ],
  devicetypes: [
    {
      identifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
      name: 'iPhone 16 Pro',
      productFamily: 'iPhone',
    },
  ],
  devices: {
    'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [
      {
        udid: 'AAA-111',
        name: 'iPhone 16 Pro',
        state: 'Booted',
        isAvailable: true,
        deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
      },
      {
        udid: 'BBB-222',
        name: 'iPhone 16',
        state: 'Shutdown',
        isAvailable: true,
      },
      {
        udid: 'CCC-333',
        name: 'Booting Sim',
        state: 'Booting',
        isAvailable: true,
      },
      {
        udid: 'DDD-444',
        name: 'Stopping Sim',
        state: 'Shutting Down',
        isAvailable: false,
      },
      {
        udid: 'EEE-555',
        name: 'New Sim',
        state: 'Creating',
        isAvailable: true,
      },
    ],
  },
})

const createMacHarness = (handler: CommandRunner) => {
  const calls: string[][] = []
  const runner: CommandRunner = async (argv, options) => {
    calls.push(argv)
    const joined = argv.join(' ')
    if (joined === 'xcode-select -p') return ok('/Applications/Xcode.app/Contents/Developer\n')
    if (joined === '/usr/bin/xcrun --find simctl') return ok('/Applications/Xcode.app/Contents/Developer/usr/bin/simctl\n')
    if (joined === '/usr/bin/xcrun --find xcodebuild') return ok('/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild\n')
    if (joined.endsWith('-version')) return ok('Xcode 16.2\n')
    if (joined === '/usr/bin/xcrun simctl list -j runtimes devicetypes') return ok(SAMPLE_LIST_JSON)
    return handler(argv, options)
  }

  const env = createIosEnv(
    {},
    {
      platform: 'darwin',
      runner,
      which: bin => (bin === 'xcrun' ? '/usr/bin/xcrun' : null),
    },
  )
  const simctl = createSimctl(env, runner)
  return { simctl, calls }
}

describe('parseSimulatorsJson', () => {
  test('parses simulators, runtimes, and device types and normalizes all simulator states', () => {
    const inventory = parseSimulatorsJson(SAMPLE_LIST_JSON)
    expect(inventory.runtimes).toHaveLength(1)
    expect(inventory.deviceTypes).toHaveLength(1)
    expect(inventory.simulators).toEqual([
      {
        udid: 'AAA-111',
        name: 'iPhone 16 Pro',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
        runtimeName: 'iOS 18.2',
        deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
        state: 'booted',
        available: true,
      },
      {
        udid: 'BBB-222',
        name: 'iPhone 16',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
        runtimeName: 'iOS 18.2',
        state: 'shutdown',
        available: true,
      },
      {
        udid: 'CCC-333',
        name: 'Booting Sim',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
        runtimeName: 'iOS 18.2',
        state: 'booting',
        available: true,
      },
      {
        udid: 'DDD-444',
        name: 'Stopping Sim',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
        runtimeName: 'iOS 18.2',
        state: 'shutting_down',
        available: false,
      },
      {
        udid: 'EEE-555',
        name: 'New Sim',
        runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
        runtimeName: 'iOS 18.2',
        state: 'creating',
        available: true,
      },
    ])
  })
})

describe('createSimctl', () => {
  test('fails fast on non-macOS hosts', async () => {
    const env = createIosEnv({}, { platform: 'win32' })
    const simctl = createSimctl(env)
    await expect(simctl.list()).rejects.toThrow(/macOS/i)
    await expect(simctl.openSimulator('AAA-111')).rejects.toThrow(/macOS/i)
  })

  test('boots simulator, waits for bootstatus, optionally opens Simulator app, and tolerates already-booted state', async () => {
    const { simctl, calls } = createMacHarness(async argv => {
      if (argv[2] === 'boot') return fail('Unable to boot device in current state: Booted', 149)
      if (argv[2] === 'bootstatus') return ok('')
      if (argv[0] === 'open') return ok('')
      if (argv[2] === 'list') return ok(SAMPLE_LIST_JSON)
      return fail(`unexpected: ${argv.join(' ')}`)
    })

    const booted = await simctl.boot('AAA-111', true)
    expect(booted).toEqual({ udid: 'AAA-111', name: 'iPhone 16 Pro', state: 'booted' })
    expect(calls).toContainEqual(['/usr/bin/xcrun', 'simctl', 'boot', 'AAA-111'])
    expect(calls).toContainEqual(['/usr/bin/xcrun', 'simctl', 'bootstatus', 'AAA-111', '-b'])
    expect(calls).toContainEqual(['open', '-a', 'Simulator', '--args', '-CurrentDeviceUDID', 'AAA-111'])
  })

  test('shuts down, erases, creates, and captures screenshot while cleaning up temp file', async () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])
    let capturedPath = ''
    const { simctl, calls } = createMacHarness(async argv => {
      if (argv[2] === 'shutdown') return ok('')
      if (argv[2] === 'erase') return ok('')
      if (argv[2] === 'create') return ok('NEW-999\n')
      if (argv[2] === 'list') return ok(SAMPLE_LIST_JSON)
      if (argv[2] === 'io' && argv[4] === 'screenshot') {
        capturedPath = argv[6] ?? ''
        await writeFile(capturedPath, fakeJpeg)
        return ok('')
      }
      return fail(`unexpected: ${argv.join(' ')}`)
    })

    expect(await simctl.shutdown('AAA-111')).toEqual({ ok: true })
    expect(await simctl.erase('BBB-222')).toEqual({ ok: true })

    const created = await simctl.create(
      'My Test iPhone',
      'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
      'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
    )
    expect(created).toEqual({
      udid: 'NEW-999',
      name: 'My Test iPhone',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-18-2',
      deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro',
      state: 'shutdown',
      available: true,
    })

    const bytes = await simctl.screenshot('AAA-111', 'jpeg')
    expect(bytes).toEqual(fakeJpeg)
    expect(capturedPath).not.toBe('')
    expect(await Bun.file(capturedPath).exists()).toBe(false)
    expect(calls.some(argv => argv.includes('--type=jpeg'))).toBe(true)
  })
})
