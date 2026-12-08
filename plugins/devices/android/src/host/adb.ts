import { runCommand, type RunCommandOptions, type RunCommandResult } from '@sand/process-tree'
import type { AndroidDevice, AndroidDeviceKind, AndroidDeviceState, ScreenSize } from '../contract'
import type { AndroidSdk } from './sdk'

interface AdbExecOptions {
  timeoutMs?: number
  signal?: AbortSignal
  cwd?: string
  stdin?: string
}

const DEFAULT_TIMEOUT_MS = 15_000
const TRANSFER_TIMEOUT_MS = 60_000
const SNAPSHOT_TIMEOUT_MS = 60_000
const PROBE_TIMEOUT_MS = 4_000

const classifyKind = (serial: string): AndroidDeviceKind => {
  if (serial.startsWith('emulator-')) return 'emulator'
  if (/^[^:\s]+:\d+$/.test(serial) || serial.includes('._adb-tls-connect._tcp')) return 'wireless'
  return 'usb'
}

const classifyState = (raw: string): AndroidDeviceState => {
  if (raw === 'device') return 'online'
  if (raw === 'unauthorized') return 'unauthorized'
  if (raw === 'connecting') return 'booting'
  return 'offline'
}

const parseDeviceTokens = (tokens: string[]) => {
  const fields = new Map<string, string>()
  for (const token of tokens) {
    const colon = token.indexOf(':')
    if (colon <= 0) continue
    fields.set(token.slice(0, colon), token.slice(colon + 1))
  }
  return fields
}

const parseDevicesOutput = (stdout: string): AndroidDevice[] => {
  const devices: AndroidDevice[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('List of devices') || line.startsWith('*')) continue
    const parts = line.split(/\s+/)
    const serial = parts[0]
    const rawState = parts[1]
    if (!serial || !rawState) continue
    const fields = parseDeviceTokens(parts.slice(2))
    const model = fields.get('model')
    devices.push({
      serial,
      kind: classifyKind(serial),
      state: classifyState(rawState),
      ...(model ? { model } : {}),
    })
  }
  return devices
}

const parseDimension = (line: string): ScreenSize | undefined => {
  const match = line.match(/(\d+)\s*x\s*(\d+)/)
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  return { width, height }
}

const parseScreenSize = (stdout: string): ScreenSize | undefined => {
  let physical: ScreenSize | undefined
  let override: ScreenSize | undefined
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (/^Override size:/i.test(line)) override = parseDimension(line)
    else if (/^Physical size:/i.test(line)) physical = parseDimension(line)
  }
  return override ?? physical
}

const parseAvdName = (stdout: string) => {
  const line = stdout
    .split(/\r?\n/)
    .map(entry => entry.trim())
    .find(entry => entry && entry !== 'OK' && !entry.startsWith('KO:'))
  return line || undefined
}

const assertOk = (label: string, result: RunCommandResult) => {
  if (result.timedOut) throw new Error(`adb ${label} timed out`)
  if (result.aborted) throw new Error(`adb ${label} aborted`)
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim() || `exit code ${result.code ?? 'unknown'}`
    throw new Error(`adb ${label} failed: ${detail}`)
  }
}

const createAdb = (sdk: AndroidSdk) => {
  const toRunOptions = (options?: AdbExecOptions, defaultTimeout = DEFAULT_TIMEOUT_MS): RunCommandOptions => ({
    timeoutMs: options?.timeoutMs ?? defaultTimeout,
    signal: options?.signal,
    cwd: options?.cwd,
    stdin: options?.stdin,
  })

  const execRaw = async (args: string[], options?: AdbExecOptions) => {
    const adbPath = await sdk.requireAdb()
    return runCommand([adbPath, ...args], toRunOptions(options))
  }

  const exec = async (serial: string, args: string[], options?: AdbExecOptions) => {
    const adbPath = await sdk.requireAdb()
    return runCommand([adbPath, '-s', serial, ...args], toRunOptions(options))
  }

  const execBytes = async (serial: string, args: string[], options?: AdbExecOptions): Promise<Uint8Array> => {
    const adbPath = await sdk.requireAdb()
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const child = Bun.spawn([adbPath, '-s', serial, ...args], {
      cwd: options?.cwd,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      windowsHide: true,
    })

    let timedOut = false
    let aborted = false
    const onAbort = () => {
      aborted = true
      child.kill()
    }
    options?.signal?.addEventListener('abort', onAbort, { once: true })
    if (options?.signal?.aborted) onAbort()

    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)

    try {
      const [stdoutBuf, stderrText, code] = await Promise.all([
        new Response(child.stdout).arrayBuffer(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      if (timedOut) throw new Error(`adb ${args[0] ?? 'exec'} timed out`)
      if (aborted) throw new Error(`adb ${args[0] ?? 'exec'} aborted`)
      if (code !== 0) {
        const detail = stderrText.trim() || `exit code ${code}`
        throw new Error(`adb ${args[0] ?? 'exec'} failed: ${detail}`)
      }
      return new Uint8Array(stdoutBuf)
    } finally {
      clearTimeout(timer)
      options?.signal?.removeEventListener('abort', onAbort)
    }
  }

  const enrichDevice = async (device: AndroidDevice): Promise<AndroidDevice> => {
    if (device.state !== 'online') return device
    const [apiRes, sizeRes, avdRes] = await Promise.all([
      exec(device.serial, ['shell', 'getprop', 'ro.build.version.sdk'], { timeoutMs: PROBE_TIMEOUT_MS }).catch(() => undefined),
      exec(device.serial, ['shell', 'wm', 'size'], { timeoutMs: PROBE_TIMEOUT_MS }).catch(() => undefined),
      device.kind === 'emulator'
        ? exec(device.serial, ['emu', 'avd', 'name'], { timeoutMs: PROBE_TIMEOUT_MS }).catch(() => undefined)
        : Promise.resolve(undefined),
    ])

    const parsedApi = apiRes?.code === 0 ? Number(apiRes.stdout.trim()) : Number.NaN
    const api = Number.isInteger(parsedApi) && parsedApi > 0 ? parsedApi : undefined
    const screen = sizeRes?.code === 0 ? parseScreenSize(sizeRes.stdout) : undefined
    const avd = avdRes?.code === 0 ? parseAvdName(avdRes.stdout) : undefined

    return {
      ...device,
      ...(api !== undefined ? { api } : {}),
      ...(screen ? { screen } : {}),
      ...(avd ? { avd } : {}),
    }
  }

  const listDevices = async (): Promise<AndroidDevice[]> => {
    const result = await execRaw(['devices', '-l'])
    assertOk('devices', result)
    const parsed = parseDevicesOutput(result.stdout)
    return Promise.all(parsed.map(enrichDevice))
  }

  const connect = async (address: string) => {
    const target = address.trim()
    const result = await execRaw(['connect', target], { timeoutMs: DEFAULT_TIMEOUT_MS })
    assertOk('connect', result)
    const message = (result.stdout || result.stderr).trim()
    if (!/connected to/i.test(message)) {
      throw new Error(message || `Failed to connect to ${target}`)
    }
    const serialMatch = message.match(/connected to\s+(\S+)/i)
    return { serial: serialMatch?.[1] ?? target, message }
  }

  const saveSnapshot = async (serial: string, name: string) => {
    const result = await exec(serial, ['emu', 'avd', 'snapshot', 'save', name], { timeoutMs: SNAPSHOT_TIMEOUT_MS })
    assertOk('snapshot save', result)
    if (/\bKO:/i.test(result.stdout) || /\bKO:/i.test(result.stderr)) {
      throw new Error((result.stderr || result.stdout).trim())
    }
    return { ok: true, name }
  }

  const loadSnapshot = async (serial: string, name: string) => {
    const result = await exec(serial, ['emu', 'avd', 'snapshot', 'load', name], { timeoutMs: SNAPSHOT_TIMEOUT_MS })
    assertOk('snapshot load', result)
    if (/\bKO:/i.test(result.stdout) || /\bKO:/i.test(result.stderr)) {
      throw new Error((result.stderr || result.stdout).trim())
    }
    return { ok: true, name }
  }

  const forward = async (serial: string, localPort: number, remote: string): Promise<number> => {
    const result = await exec(serial, ['forward', `tcp:${localPort}`, remote])
    assertOk('forward', result)
    if (localPort > 0) return localPort
    const assigned = Number(result.stdout.trim())
    if (!Number.isInteger(assigned) || assigned <= 0) {
      throw new Error(`adb forward did not return a valid port: ${result.stdout.trim()}`)
    }
    return assigned
  }

  const removeForward = async (serial: string, localPort: number) => {
    const result = await exec(serial, ['forward', '--remove', `tcp:${localPort}`])
    if (result.code !== 0) return
  }

  const push = async (serial: string, localPath: string, remotePath: string) => {
    const result = await exec(serial, ['push', localPath, remotePath], { timeoutMs: TRANSFER_TIMEOUT_MS })
    assertOk('push', result)
  }

  return {
    exec,
    execRaw,
    execBytes,
    listDevices,
    connect,
    saveSnapshot,
    loadSnapshot,
    forward,
    removeForward,
    push,
  }
}

type Adb = ReturnType<typeof createAdb>

export { createAdb, parseDevicesOutput, parseScreenSize, type Adb, type AdbExecOptions }
