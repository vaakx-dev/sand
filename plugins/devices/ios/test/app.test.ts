import { describe, expect, test } from 'bun:test'
import {
  createIosAppController,
  parseLaunchPid,
  statusBarArgs,
  type IosCommandExec,
  type IosExecOptions,
  type IosExecResult,
} from '../src/host/app'

interface RecordedCall {
  args: string[]
  options?: Omit<IosExecOptions, 'cwd'>
}

function createFakeExec(
  responder: (args: string[], options?: Omit<IosExecOptions, 'cwd'>) => IosExecResult = () => ({
    stdout: '',
    stderr: '',
    code: 0,
  }),
): { exec: IosCommandExec; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const exec: IosCommandExec = {
    async simctl(args, options) {
      calls.push({ args, options })
      return responder(args, options)
    },
    async screenshot() {
      return new Uint8Array()
    },
    async run() {
      return { stdout: '', stderr: '', code: 0 }
    },
    async uiDriver() {
      return { kind: 'simctl' }
    },
    isMac() {
      return true
    },
  }
  return { exec, calls }
}

describe('parseLaunchPid', () => {
  test('extracts pid from simctl launch output', () => {
    expect(parseLaunchPid('com.example.demo: 48219\n')).toBe(48219)
    expect(parseLaunchPid('info line\ncom.example.demo: 9012\r\n')).toBe(9012)
    expect(parseLaunchPid('no pid here')).toBeUndefined()
  })
})

describe('statusBarArgs', () => {
  test('builds clear and full override arguments', () => {
    expect(statusBarArgs('UDID-1', { clear: true, time: '9:41' })).toEqual(['status_bar', 'UDID-1', 'clear'])
    expect(
      statusBarArgs('UDID-1', {
        time: '9:41',
        dataNetwork: '5g',
        wifiMode: 'active',
        wifiBars: 3,
        cellularMode: 'active',
        cellularBars: 4,
        operatorName: 'Carrier',
        batteryState: 'charged',
        batteryLevel: 100,
      }),
    ).toEqual([
      'status_bar',
      'UDID-1',
      'override',
      '--time',
      '9:41',
      '--dataNetwork',
      '5g',
      '--wifiMode',
      'active',
      '--wifiBars',
      '3',
      '--cellularMode',
      'active',
      '--cellularBars',
      '4',
      '--operatorName',
      'Carrier',
      '--batteryState',
      'charged',
      '--batteryLevel',
      '100',
    ])
  })
})

describe('createIosAppController', () => {
  test('executes install, uninstall, launch with pid, terminate, and open_url', async () => {
    const mutations: string[] = []
    const { exec, calls } = createFakeExec(args => {
      if (args[0] === 'launch') return { stdout: 'com.acme.app: 54321\n', stderr: '', code: 0 }
      return { stdout: '', stderr: '', code: 0 }
    })
    const controller = createIosAppController({ exec, onMutation: udid => mutations.push(udid) })

    const installRes = await controller.act({ udid: 'SIM-1', action: 'install', appPath: '/tmp/Demo.app' })
    expect(installRes.ok).toBe(true)

    const launchRes = await controller.act({
      udid: 'SIM-1',
      action: 'launch',
      bundleId: 'com.acme.app',
      launchArgs: ['-debug', '1'],
    })
    expect(launchRes).toEqual({ ok: true, pid: 54321 })

    const terminateRes = await controller.act({ udid: 'SIM-1', action: 'terminate', bundleId: 'com.acme.app' })
    expect(terminateRes.ok).toBe(true)

    const openUrlRes = await controller.act({ udid: 'SIM-1', action: 'open_url', url: 'myapp://home' })
    expect(openUrlRes.ok).toBe(true)

    const uninstallRes = await controller.act({ udid: 'SIM-1', action: 'uninstall', bundleId: 'com.acme.app' })
    expect(uninstallRes.ok).toBe(true)

    expect(calls.map(c => c.args)).toEqual([
      ['install', 'SIM-1', '/tmp/Demo.app'],
      ['launch', 'SIM-1', 'com.acme.app', '-debug', '1'],
      ['terminate', 'SIM-1', 'com.acme.app'],
      ['openurl', 'SIM-1', 'myapp://home'],
      ['uninstall', 'SIM-1', 'com.acme.app'],
    ])
    expect(mutations).toHaveLength(5)
  })

  test('executes privacy, push, appearance, status_bar, location, clipboard, and container', async () => {
    const { exec, calls } = createFakeExec(args => {
      if (args[0] === 'pbpaste') return { stdout: 'copied text', stderr: '', code: 0 }
      if (args[0] === 'get_app_container') return { stdout: '/var/mobile/Containers/Data/App\n', stderr: '', code: 0 }
      return { stdout: '', stderr: '', code: 0 }
    })
    const controller = createIosAppController({ exec })

    expect(
      (
        await controller.act({
          udid: 'SIM-2',
          action: 'privacy',
          privacyAction: 'grant',
          service: 'photos',
          bundleId: 'com.acme.app',
        })
      ).ok,
    ).toBe(true)

    expect(
      (
        await controller.act({
          udid: 'SIM-2',
          action: 'push',
          bundleId: 'com.acme.app',
          payload: { aps: { alert: 'Hello' } },
        })
      ).ok,
    ).toBe(true)

    expect((await controller.act({ udid: 'SIM-2', action: 'appearance', appearance: 'dark' })).ok).toBe(true)

    expect(
      (await controller.act({ udid: 'SIM-2', action: 'status_bar', statusBar: { time: '9:41', batteryLevel: 85 } }))
        .ok,
    ).toBe(true)

    expect((await controller.act({ udid: 'SIM-2', action: 'location', lat: 37.3318, lon: -122.0312 })).ok).toBe(true)

    expect(
      (await controller.act({ udid: 'SIM-2', action: 'clipboard', clipboardMode: 'set', text: 'secret' })).ok,
    ).toBe(true)

    expect(await controller.act({ udid: 'SIM-2', action: 'clipboard', clipboardMode: 'get' })).toEqual({
      ok: true,
      text: 'copied text',
    })

    expect(
      await controller.act({ udid: 'SIM-2', action: 'container', bundleId: 'com.acme.app', container: 'data' }),
    ).toEqual({
      ok: true,
      path: '/var/mobile/Containers/Data/App',
    })

    expect(calls[0]?.args).toEqual(['privacy', 'SIM-2', 'grant', 'photos', 'com.acme.app'])
    expect(calls[1]?.args).toEqual(['push', 'SIM-2', 'com.acme.app', '-'])
    expect(calls[1]?.options?.stdin).toBe('{"aps":{"alert":"Hello"}}')
    expect(calls[2]?.args).toEqual(['ui', 'SIM-2', 'appearance', 'dark'])
    expect(calls[3]?.args).toEqual(['status_bar', 'SIM-2', 'override', '--time', '9:41', '--batteryLevel', '85'])
    expect(calls[4]?.args).toEqual(['location', 'SIM-2', 'set', '37.3318,-122.0312'])
    expect(calls[5]?.args).toEqual(['pbcopy', 'SIM-2'])
    expect(calls[5]?.options?.stdin).toBe('secret')
    expect(calls[6]?.args).toEqual(['pbpaste', 'SIM-2'])
    expect(calls[7]?.args).toEqual(['get_app_container', 'SIM-2', 'com.acme.app', 'data'])
  })

  test('returns validation errors when required parameters are missing', async () => {
    const { exec, calls } = createFakeExec()
    const controller = createIosAppController({ exec })

    expect((await controller.act({ udid: 'SIM-1', action: 'install' })).ok).toBe(false)
    expect((await controller.act({ udid: 'SIM-1', action: 'push', bundleId: 'com.acme.app' })).ok).toBe(false)
    expect((await controller.act({ udid: 'SIM-1', action: 'location', lat: 10 })).ok).toBe(false)
    expect(calls).toHaveLength(0)
  })
})
