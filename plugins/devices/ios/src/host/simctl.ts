import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCommand, type RunCommandOptions, type RunCommandResult } from '@sand/process-tree'
import type { IosInventory, IosSimulator, IosSimulatorState } from '../contract'
import { assertMacHost, parseDeviceTypesJson, parseRuntimesJson, type CommandRunner, type IosEnvironment } from './env'

type IosScreenshotFormat = 'jpeg' | 'png'

interface SimctlExecOptions {
  timeoutMs?: number
  signal?: AbortSignal
  cwd?: string
  stdin?: string
}

interface RawSimulatorDevice {
  udid?: unknown
  name?: unknown
  state?: unknown
  isAvailable?: unknown
  available?: unknown
  availability?: unknown
  deviceTypeIdentifier?: unknown
}

const DEFAULT_TIMEOUT_MS = 30_000
const BOOT_TIMEOUT_MS = 120_000
const ERASE_TIMEOUT_MS = 60_000
const SCREENSHOT_TIMEOUT_MS = 15_000

const normalizeSimulatorState = (raw: unknown): IosSimulatorState => {
  if (typeof raw !== 'string') return 'shutdown'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'booted') return 'booted'
  if (normalized === 'booting') return 'booting'
  if (normalized === 'shutting down' || normalized === 'shutting_down') return 'shutting_down'
  if (normalized === 'creating') return 'creating'
  return 'shutdown'
}

const isSimulatorAvailable = (entry: RawSimulatorDevice) => {
  if (typeof entry.isAvailable === 'boolean') return entry.isAvailable
  if (typeof entry.available === 'boolean') return entry.available
  if (typeof entry.availability === 'string') return entry.availability.toLowerCase().includes('(available)')
  return false
}

const parseSimulatorsJson = (jsonText: string): IosInventory => {
  const parsed = JSON.parse(jsonText) as {
    devices?: Record<string, unknown>
    runtimes?: unknown
    devicetypes?: unknown
  }

  const runtimes = parseRuntimesJson(parsed)
  const deviceTypes = parseDeviceTypesJson(parsed)
  const runtimeNames = new Map<string, string>()
  for (const runtime of runtimes) {
    runtimeNames.set(runtime.identifier, runtime.name)
  }

  const simulators: IosSimulator[] = []
  const rawDevices = parsed.devices
  if (rawDevices && typeof rawDevices === 'object') {
    for (const [runtimeId, list] of Object.entries(rawDevices)) {
      if (!Array.isArray(list)) continue
      const runtimeName = runtimeNames.get(runtimeId)
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const entry = item as RawSimulatorDevice
        if (typeof entry.udid !== 'string' || typeof entry.name !== 'string') continue
        const deviceType = typeof entry.deviceTypeIdentifier === 'string' && entry.deviceTypeIdentifier ? entry.deviceTypeIdentifier : undefined
        simulators.push({
          udid: entry.udid,
          name: entry.name,
          runtime: runtimeId,
          ...(runtimeName ? { runtimeName } : {}),
          ...(deviceType ? { deviceType } : {}),
          state: normalizeSimulatorState(entry.state),
          available: isSimulatorAvailable(entry),
        })
      }
    }
  }

  return { simulators, runtimes, deviceTypes }
}

const assertOk = (label: string, result: RunCommandResult) => {
  if (result.timedOut) throw new Error(`simctl ${label} timed out`)
  if (result.aborted) throw new Error(`simctl ${label} aborted`)
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim() || `exit code ${result.code ?? 'unknown'}`
    throw new Error(`simctl ${label} failed: ${detail}`)
  }
}

const createSimctl = (env: IosEnvironment, runner: CommandRunner = runCommand) => {
  const buildRunOptions = (options?: SimctlExecOptions, defaultTimeout = DEFAULT_TIMEOUT_MS): RunCommandOptions => {
    const devDir = env.developerDir()
    return {
      timeoutMs: options?.timeoutMs ?? defaultTimeout,
      signal: options?.signal,
      cwd: options?.cwd,
      stdin: options?.stdin,
      ...(devDir ? { env: { ...process.env, DEVELOPER_DIR: devDir } } : {}),
    }
  }

  const exec = async (args: string[], options?: SimctlExecOptions) => {
    const xcrun = await env.requireXcrun()
    return runner([xcrun, 'simctl', ...args], buildRunOptions(options))
  }

  const list = async (): Promise<IosInventory> => {
    const result = await exec(['list', '-j', 'devices', 'runtimes', 'devicetypes'])
    assertOk('list', result)
    return parseSimulatorsJson(result.stdout)
  }

  const openSimulator = async (udid?: string) => {
    assertMacHost(env.platform)
    const argv = udid ? ['open', '-a', 'Simulator', '--args', '-CurrentDeviceUDID', udid] : ['open', '-a', 'Simulator']
    const result = await runner(argv, buildRunOptions())
    assertOk('open Simulator', result)
    return { ok: true }
  }

  const boot = async (udid: string, openApp?: boolean) => {
    const bootResult = await exec(['boot', udid])
    const alreadyBooted = bootResult.code !== 0 && /current state:\s*booted/i.test(bootResult.stderr)
    if (!alreadyBooted) assertOk('boot', bootResult)

    const statusResult = await exec(['bootstatus', udid, '-b'], { timeoutMs: BOOT_TIMEOUT_MS })
    assertOk('bootstatus', statusResult)

    if (openApp) await openSimulator(udid)

    const inventory = await list().catch(() => undefined)
    const found = inventory?.simulators.find(sim => sim.udid === udid)
    return {
      udid,
      name: found?.name ?? udid,
      state: found?.state ?? ('booted' as IosSimulatorState),
    }
  }

  const shutdown = async (udid: string) => {
    const result = await exec(['shutdown', udid])
    const alreadyShutdown = result.code !== 0 && /current state:\s*shutdown/i.test(result.stderr)
    if (!alreadyShutdown) assertOk('shutdown', result)
    return { ok: true }
  }

  const erase = async (udid: string) => {
    const result = await exec(['erase', udid], { timeoutMs: ERASE_TIMEOUT_MS })
    assertOk('erase', result)
    return { ok: true }
  }

  const create = async (name: string, deviceType: string, runtime: string): Promise<IosSimulator> => {
    const result = await exec(['create', name, deviceType, runtime])
    assertOk('create', result)
    const udid = result.stdout.trim()
    const inventory = await list().catch(() => undefined)
    const found = inventory?.simulators.find(sim => sim.udid === udid)
    if (found) return found
    return {
      udid,
      name,
      runtime,
      deviceType,
      state: 'shutdown',
      available: true,
    }
  }

  const screenshot = async (udid: string, format: IosScreenshotFormat = 'jpeg'): Promise<Uint8Array> => {
    const ext = format === 'png' ? 'png' : 'jpg'
    const tempPath = join(tmpdir(), `sand-ios-shot-${randomUUID()}.${ext}`)
    try {
      const result = await exec(['io', udid, 'screenshot', `--type=${format}`, tempPath], {
        timeoutMs: SCREENSHOT_TIMEOUT_MS,
      })
      assertOk('screenshot', result)
      return new Uint8Array(await Bun.file(tempPath).arrayBuffer())
    } finally {
      await unlink(tempPath).catch(() => undefined)
    }
  }

  return {
    exec,
    list,
    boot,
    shutdown,
    erase,
    create,
    openSimulator,
    screenshot,
  }
}

type Simctl = ReturnType<typeof createSimctl>

export {
  createSimctl,
  parseSimulatorsJson,
  type IosScreenshotFormat,
  type Simctl,
  type SimctlExecOptions,
}
