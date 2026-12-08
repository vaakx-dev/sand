import { describe, expect, test } from 'bun:test'
import { parseDevicesOutput, parseScreenSize } from '../src/host/adb'
import { parseAvdList, pickGpuMode } from '../src/host/emulator'
import { candidateSdkRoots, parseAccelOutput } from '../src/host/sdk'

describe('parseAccelOutput', () => {
  test('recognizes usable WHPX, KVM, and HVF output', () => {
    expect(parseAccelOutput('accel:\n0\nWHPX (10.0.22631) is installed and usable.\naccel', 'win32')).toEqual({
      ok: true,
      detail: 'WHPX (10.0.22631) is installed and usable.',
    })
    expect(parseAccelOutput('accel:\n0\nKVM (version 12) is installed and usable.\naccel', 'linux')).toEqual({
      ok: true,
      detail: 'KVM (version 12) is installed and usable.',
    })
    expect(parseAccelOutput('accel:\n0\nHVF (version 1) is installed and usable.\naccel', 'darwin')).toEqual({
      ok: true,
      detail: 'HVF (version 1) is installed and usable.',
    })
  })

  test('returns platform-specific guidance when acceleration is unavailable', () => {
    const win = parseAccelOutput('accel:\n1\nWHPX is not installed on this machine\naccel', 'win32')
    expect(win.ok).toBe(false)
    expect(win.guidance).toContain('Windows Hypervisor Platform')

    const linuxPerm = parseAccelOutput('accel:\n1\n/dev/kvm device: permission denied.\naccel', 'linux')
    expect(linuxPerm.ok).toBe(false)
    expect(linuxPerm.guidance).toContain('usermod -aG kvm')

    const mac = parseAccelOutput('accel:\n1\nHVF is not available\naccel', 'darwin')
    expect(mac.ok).toBe(false)
    expect(mac.guidance).toContain('Hypervisor.framework')
  })
})

describe('candidateSdkRoots', () => {
  test('orders override, env vars, registry, and platform defaults without duplicates', () => {
    const winRoots = candidateSdkRoots({
      override: 'D:\\Custom\\Sdk',
      env: {
        ANDROID_HOME: 'C:\\Users\\dev\\AppData\\Local\\Android\\Sdk',
        ANDROID_SDK_ROOT: 'D:\\Custom\\Sdk',
        LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
      },
      platform: 'win32',
      homeDir: 'C:\\Users\\dev',
      registryRoots: ['E:\\Registry\\Sdk'],
    })
    expect(winRoots[0]).toBe('D:\\Custom\\Sdk')
    expect(winRoots[1]).toBe('C:\\Users\\dev\\AppData\\Local\\Android\\Sdk')
    expect(winRoots[2]).toBe('E:\\Registry\\Sdk')
    expect(new Set(winRoots).size).toBe(winRoots.length)

    const macRoots = candidateSdkRoots({
      env: {},
      platform: 'darwin',
      homeDir: '/Users/dev',
    })
    expect(macRoots[0]).toContain('Library')
    expect(macRoots[0]).toContain('Android')

    const linuxRoots = candidateSdkRoots({
      env: {},
      platform: 'linux',
      homeDir: '/home/dev',
    })
    expect(linuxRoots[0]).toContain('Android')
  })
})

describe('parseDevicesOutput', () => {
  test('parses emulator, usb, wireless devices and states while skipping daemon noise', () => {
    const stdout = [
      '* daemon not running; starting now at tcp:5037',
      '* daemon started successfully',
      'List of devices attached',
      'emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1',
      'R5CR123456A            device usb:1-2 product:dm1qxxx model:SM_S911B device:dm1q transport_id:2',
      '192.168.1.42:5555      offline transport_id:3',
      'adb-abc123._adb-tls-connect._tcp unauthorized transport_id:4',
      '',
    ].join('\n')

    expect(parseDevicesOutput(stdout)).toEqual([
      { serial: 'emulator-5554', kind: 'emulator', state: 'online', model: 'sdk_gphone64_x86_64' },
      { serial: 'R5CR123456A', kind: 'usb', state: 'online', model: 'SM_S911B' },
      { serial: '192.168.1.42:5555', kind: 'wireless', state: 'offline' },
      { serial: 'adb-abc123._adb-tls-connect._tcp', kind: 'wireless', state: 'unauthorized' },
    ])
  })
})

describe('parseScreenSize', () => {
  test('prefers Override size over Physical size', () => {
    expect(parseScreenSize('Physical size: 1080x2400\nOverride size: 720x1600\n')).toEqual({
      width: 720,
      height: 1600,
    })
    expect(parseScreenSize('Physical size: 1080x2400\n')).toEqual({
      width: 1080,
      height: 2400,
    })
    expect(parseScreenSize('unknown output')).toBeUndefined()
  })
})

describe('parseAvdList and pickGpuMode', () => {
  test('parses emulator -list-avds ignoring log prefixes', () => {
    const stdout = [
      'INFO    | Storing crashdata in: /tmp/emu-crash.db',
      'Pixel_8_API_35',
      'Tablet_API_34',
      '',
    ].join('\n')
    expect(parseAvdList(stdout)).toEqual([{ name: 'Pixel_8_API_35' }, { name: 'Tablet_API_34' }])
  })

  test('parses avdmanager list avd blocks and ignores unloadable section', () => {
    const stdout = [
      'Available Android Virtual Devices:',
      '    Name: Pixel_8_API_35',
      '  Device: pixel_8 (Google)',
      '    Path: /home/dev/.android/avd/Pixel_8_API_35.avd',
      '  Target: Google APIs (Google Inc.)',
      '          Based on: Android 15.0 (API level 35) Tag/ABI: google_apis/x86_64',
      '---------',
      '    Name: Medium_Phone_API_34',
      '  Device: medium_phone (Generic)',
      '  Target: Google Play (Google Inc.)',
      '          Based on: Android 14.0 (API level 34) Tag/ABI: google_apis_playstore/arm64-v8a',
      '',
      'The following Android Virtual Devices could not be loaded:',
      '    Name: Broken_AVD',
    ].join('\n')

    expect(parseAvdList(stdout)).toEqual([
      {
        name: 'Pixel_8_API_35',
        device: 'pixel_8 (Google)',
        target: 'Google APIs (Google Inc.)',
        api: 35,
        abi: 'google_apis/x86_64',
      },
      {
        name: 'Medium_Phone_API_34',
        device: 'medium_phone (Generic)',
        target: 'Google Play (Google Inc.)',
        api: 34,
        abi: 'google_apis_playstore/arm64-v8a',
      },
    ])
  })

  test('chooses swiftshader_indirect for headless or displayless linux and host otherwise', () => {
    expect(pickGpuMode(true, 'win32', {})).toBe('swiftshader_indirect')
    expect(pickGpuMode(false, 'linux', {})).toBe('swiftshader_indirect')
    expect(pickGpuMode(false, 'linux', { DISPLAY: ':0' })).toBe('host')
    expect(pickGpuMode(false, 'win32', {})).toBe('host')
  })
})
