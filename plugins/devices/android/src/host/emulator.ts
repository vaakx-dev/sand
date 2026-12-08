import { runCommand } from '@sand/process-tree'
import type { Subprocess } from 'bun'
import type { AndroidAvd, AndroidDevice } from '../contract'
import type { Adb } from './adb'
import { checkAccel, type AndroidSdk } from './sdk'

interface BootEmulatorOptions {
  avd: string
  snapshot?: string
  wipeData?: boolean
  headless?: boolean
}

const LIST_TIMEOUT_MS = 10_000
const SERIAL_WAIT_MS = 60_000
const BOOT_WAIT_MS = 150_000
const POLL_INTERVAL_MS = 1_000
const EMULATOR_LOG_LINE = /^(INFO|WARNING|WARN|ERROR|DEBUG|VERBOSE)\s*\|/i

const parseAvdManagerBlocks = (stdout: string): AndroidAvd[] => {
  const brokenIdx = stdout.indexOf('The following Android Virtual Devices could not be loaded')
  const section = brokenIdx >= 0 ? stdout.slice(0, brokenIdx) : stdout
  const blocks = section.split(/^\s*-{3,}\s*$/m)
  const avds: AndroidAvd[] = []

  for (const block of blocks) {
    const nameMatch = block.match(/^\s*Name:\s*(.+)$/m)
    if (!nameMatch?.[1]) continue
    const name = nameMatch[1].trim()
    const device = block.match(/^\s*Device:\s*(.+)$/m)?.[1]?.trim()
    const target = block.match(/^\s*Target:\s*(.+)$/m)?.[1]?.trim()
    const abiMatch = block.match(/Tag\/ABI:\s*([^\s]+)/i)
    const abi = abiMatch?.[1]?.trim()
    const apiMatch = block.match(/API level\s+(\d+)/i) ?? block.match(/\bandroid-(\d+)\b/i)
    const api = apiMatch ? Number(apiMatch[1]) : undefined

    avds.push({
      name,
      ...(target ? { target } : {}),
      ...(api !== undefined && Number.isInteger(api) ? { api } : {}),
      ...(abi ? { abi } : {}),
      ...(device ? { device } : {}),
    })
  }

  return avds
}

const parseEmulatorListLines = (stdout: string): AndroidAvd[] => {
  const avds: AndroidAvd[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || EMULATOR_LOG_LINE.test(line)) continue
    if (line.startsWith('Available Android Virtual Devices')) continue
    if (/\s/.test(line)) continue
    avds.push({ name: line })
  }
  return avds
}

const parseAvdList = (stdout: string): AndroidAvd[] => {
  if (/^\s*Name:\s+/m.test(stdout) || stdout.includes('Available Android Virtual Devices:')) {
    return parseAvdManagerBlocks(stdout)
  }
  return parseEmulatorListLines(stdout)
}

const pickGpuMode = (headless: boolean, platform = process.platform, env = process.env) => {
  if (headless) return 'swiftshader_indirect'
  if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) return 'swiftshader_indirect'
  return 'host'
}

const collectStderr = async (stream: ReadableStream<Uint8Array> | number | undefined) => {
  if (!stream || typeof stream === 'number') return ''
  try {
    return await new Response(stream).text()
  } catch {
    return ''
  }
}

const createEmulators = (sdk: AndroidSdk, adb: Adb) => {
  const processes = new Map<string, Subprocess>()
  const pending = new Set<Subprocess>()

  const listAvds = async (runningDevices: AndroidDevice[]): Promise<AndroidAvd[]> => {
    const avdmanagerPath = await sdk.avdmanager()
    let avds: AndroidAvd[] = []

    if (avdmanagerPath) {
      const result = await runCommand([avdmanagerPath, 'list', 'avd'], { timeoutMs: LIST_TIMEOUT_MS }).catch(() => undefined)
      if (result && result.code === 0) avds = parseAvdList(result.stdout)
    }

    if (avds.length === 0) {
      const env = await sdk.env()
      if (env.emulator) {
        const result = await runCommand([env.emulator, '-list-avds'], { timeoutMs: LIST_TIMEOUT_MS }).catch(() => undefined)
        if (result && result.code === 0) avds = parseAvdList(result.stdout)
      }
    }

    const runningByAvd = new Map<string, string>()
    for (const device of runningDevices) {
      if (device.kind === 'emulator' && device.avd) runningByAvd.set(device.avd, device.serial)
    }

    return avds.map(avd => {
      const runningSerial = runningByAvd.get(avd.name)
      return runningSerial ? { ...avd, runningSerial } : avd
    })
  }

  const waitForNewSerial = async (existing: Set<string>, child: Subprocess, stderrPromise: Promise<string>) => {
    const deadline = Date.now() + SERIAL_WAIT_MS
    let exitedCode: number | undefined
    void child.exited.then(code => {
      exitedCode = code
    })

    while (Date.now() < deadline) {
      if (exitedCode !== undefined) {
        const detail = (await stderrPromise).trim()
        throw new Error(`Android emulator exited early (code ${exitedCode})${detail ? `: ${detail}` : ''}`)
      }
      const devices = await adb.listDevices().catch(() => [])
      const created = devices.find(device => device.kind === 'emulator' && !existing.has(device.serial))
      if (created) return created.serial
      await Bun.sleep(POLL_INTERVAL_MS)
    }

    child.kill()
    throw new Error('Timed out waiting for Android emulator to appear in adb devices.')
  }

  const waitForBootComplete = async (serial: string, child: Subprocess, stderrPromise: Promise<string>) => {
    const deadline = Date.now() + BOOT_WAIT_MS
    let exitedCode: number | undefined
    void child.exited.then(code => {
      exitedCode = code
    })

    while (Date.now() < deadline) {
      if (exitedCode !== undefined) {
        const detail = (await stderrPromise).trim()
        throw new Error(`Android emulator ${serial} exited before boot completed (code ${exitedCode})${detail ? `: ${detail}` : ''}`)
      }
      const result = await adb.exec(serial, ['shell', 'getprop', 'sys.boot_completed'], { timeoutMs: 4_000 }).catch(() => undefined)
      if (result?.code === 0 && result.stdout.trim() === '1') return
      await Bun.sleep(POLL_INTERVAL_MS)
    }

    throw new Error(`Timed out waiting for Android emulator ${serial} to finish booting.`)
  }

  const boot = async ({ avd, snapshot, wipeData, headless = false }: BootEmulatorOptions) => {
    const emulatorPath = await sdk.requireEmulator()
    const accel = await checkAccel(emulatorPath)
    if (!accel.ok) {
      const suffix = accel.guidance ? ` ${accel.guidance}` : ''
      throw new Error(`Emulator acceleration unavailable: ${accel.detail}${suffix}`)
    }

    const before = await adb.listDevices().catch(() => [])
    const alreadyRunning = before.find(device => device.kind === 'emulator' && device.avd === avd && device.state === 'online')
    if (alreadyRunning && !wipeData && !snapshot) {
      return { serial: alreadyRunning.serial, avd }
    }

    const existingSerials = new Set(before.filter(device => device.kind === 'emulator').map(device => device.serial))
    const args = ['-avd', avd, '-no-boot-anim', '-no-audio', '-gpu', pickGpuMode(headless)]
    if (snapshot) args.push('-snapshot', snapshot)
    if (wipeData) args.push('-wipe-data')
    if (headless) args.push('-no-window')

    const child = Bun.spawn([emulatorPath, ...args], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'pipe',
      windowsHide: true,
    })
    pending.add(child)
    const stderrPromise = collectStderr(child.stderr)

    try {
      const serial = await waitForNewSerial(existingSerials, child, stderrPromise)
      pending.delete(child)
      processes.set(serial, child)
      void child.exited.then(() => {
        if (processes.get(serial) === child) processes.delete(serial)
      })
      await waitForBootComplete(serial, child, stderrPromise)
      return { serial, avd }
    } catch (error) {
      pending.delete(child)
      child.kill()
      throw error
    }
  }

  const stop = async (serial: string) => {
    await adb.exec(serial, ['emu', 'kill'], { timeoutMs: 5_000 }).catch(() => undefined)
    const child = processes.get(serial)
    if (child) {
      processes.delete(serial)
      try {
        child.kill()
      } catch {}
    }
    return { ok: true }
  }

  const dispose = () => {
    for (const child of pending) {
      try {
        child.kill()
      } catch {}
    }
    pending.clear()
    for (const child of processes.values()) {
      try {
        child.kill()
      } catch {}
    }
    processes.clear()
  }

  return {
    listAvds,
    boot,
    stop,
    dispose,
  }
}

type Emulators = ReturnType<typeof createEmulators>

export { createEmulators, parseAvdList, pickGpuMode, type BootEmulatorOptions, type Emulators }
