import { accessSync, constants } from 'node:fs'
import { runCommand, type RunCommandOptions, type RunCommandResult } from '@sand/process-tree'
import type { IosDeviceType, IosEnv, IosRuntime, IosUiDriverKind } from '../contract'

type CommandRunner = (argv: string[], options?: RunCommandOptions) => Promise<RunCommandResult>

interface IosEnvOverrides {
  xcodePath?: string
  xcrun?: string
  xcodebuild?: string
  idb?: string
  axe?: string
}

interface IosEnvOptions {
  platform?: NodeJS.Platform
  runner?: CommandRunner
  which?: (binary: string) => string | null
  pathExists?: (path: string) => boolean
}

interface InspectOptions {
  refresh?: boolean
}

interface RawRuntimeEntry {
  identifier?: unknown
  name?: unknown
  version?: unknown
  isAvailable?: unknown
  available?: unknown
  availability?: unknown
}

interface RawDeviceTypeEntry {
  identifier?: unknown
  name?: unknown
  productFamily?: unknown
}

const PROBE_TIMEOUT_MS = 10_000
const LIST_TIMEOUT_MS = 15_000

const defaultPathExists = (path: string) => {
  try {
    accessSync(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

const nonEmpty = (value: string | undefined) => {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

const parseJsonInput = (input: string | unknown): unknown => {
  if (typeof input !== 'string') return input
  try {
    return JSON.parse(input)
  } catch {
    return undefined
  }
}

const parseXcodeVersion = (stdout: string): string | undefined => {
  const versionMatch = stdout.match(/Xcode\s+([^\s\r\n]+)/i)
  if (!versionMatch?.[1]) return undefined
  const buildMatch = stdout.match(/Build version\s+([^\s\r\n]+)/i)
  return buildMatch?.[1] ? `${versionMatch[1]} (${buildMatch[1]})` : versionMatch[1]
}

const isEntryAvailable = (entry: RawRuntimeEntry) => {
  if (typeof entry.isAvailable === 'boolean') return entry.isAvailable
  if (typeof entry.available === 'boolean') return entry.available
  if (typeof entry.availability === 'string') return entry.availability.toLowerCase().includes('(available)')
  return false
}

const parseRuntimesJson = (input: string | unknown): IosRuntime[] => {
  const parsed = parseJsonInput(input)
  if (!parsed || typeof parsed !== 'object') return []
  const rawList = Array.isArray(parsed)
    ? parsed
    : 'runtimes' in parsed && Array.isArray((parsed as { runtimes?: unknown }).runtimes)
      ? (parsed as { runtimes: unknown[] }).runtimes
      : []

  const runtimes: IosRuntime[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const entry = item as RawRuntimeEntry
    if (typeof entry.identifier !== 'string' || typeof entry.name !== 'string') continue
    runtimes.push({
      identifier: entry.identifier,
      name: entry.name,
      version: typeof entry.version === 'string' ? entry.version : '',
      available: isEntryAvailable(entry),
    })
  }
  return runtimes
}

const parseDeviceTypesJson = (input: string | unknown): IosDeviceType[] => {
  const parsed = parseJsonInput(input)
  if (!parsed || typeof parsed !== 'object') return []
  const rawList = Array.isArray(parsed)
    ? parsed
    : 'devicetypes' in parsed && Array.isArray((parsed as { devicetypes?: unknown }).devicetypes)
      ? (parsed as { devicetypes: unknown[] }).devicetypes
      : []

  const deviceTypes: IosDeviceType[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue
    const entry = item as RawDeviceTypeEntry
    if (typeof entry.identifier !== 'string' || typeof entry.name !== 'string') continue
    const productFamily = typeof entry.productFamily === 'string' && entry.productFamily ? entry.productFamily : undefined
    deviceTypes.push({
      identifier: entry.identifier,
      name: entry.name,
      ...(productFamily ? { productFamily } : {}),
    })
  }
  return deviceTypes
}

const assertMacHost = (platform: NodeJS.Platform = process.platform) => {
  if (platform !== 'darwin') {
    throw new Error(
      `Xcode Simulators require a macOS host (current platform: ${platform}). Run sand on a Mac to use iOS Simulator tools.`,
    )
  }
}

const isCommandLineToolsPath = (xcodePath: string) => /CommandLineTools/i.test(xcodePath)

const resolveOptionalBinary = (
  override: string | undefined,
  binaryName: string,
  which: (binary: string) => string | null,
  pathExists: (path: string) => boolean,
) => {
  const explicit = nonEmpty(override)
  if (explicit) return pathExists(explicit) ? explicit : undefined
  return nonEmpty(which(binaryName) ?? undefined)
}

const chooseUiDriver = (idb: string | undefined, axe: string | undefined, simctl: string | undefined): IosUiDriverKind => {
  if (idb) return 'idb'
  if (axe) return 'axe'
  if (simctl) return 'simctl'
  return 'none'
}

const buildMacDiagnostics = ({
  xcodePath,
  simctl,
  xcodebuild,
  idb,
  axe,
  runtimes,
}: {
  xcodePath?: string
  simctl?: string
  xcodebuild?: string
  idb?: string
  axe?: string
  runtimes: IosRuntime[]
}) => {
  const diagnostics: string[] = []
  if (!xcodePath) {
    diagnostics.push(
      'Xcode is not installed or no developer directory is selected. Install Xcode from the App Store and run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer',
    )
  } else if (isCommandLineToolsPath(xcodePath)) {
    diagnostics.push(
      `Command Line Tools (${xcodePath}) are selected instead of full Xcode. Run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`,
    )
  }
  if (!simctl) {
    diagnostics.push('xcrun simctl was not found. Open Xcode once to finish installing Simulator components.')
  }
  if (!xcodebuild) {
    diagnostics.push('xcodebuild was not found. Install full Xcode to build and test iOS projects.')
  }
  if (simctl && !idb && !axe) {
    diagnostics.push(
      'Neither idb nor axe is installed. simctl screenshots and basic controls still work, but interactive UI driving requires idb (brew install idb-companion) or axe.',
    )
  }
  if (simctl && runtimes.length === 0) {
    diagnostics.push(
      'No iOS Simulator runtimes found. Download an iOS runtime in Xcode Settings > Platforms or run: xcodebuild -downloadPlatform iOS',
    )
  }
  return diagnostics
}

const createIosEnv = (overrides: IosEnvOverrides = {}, options: IosEnvOptions = {}) => {
  const platform = options.platform ?? process.platform
  const runner = options.runner ?? runCommand
  const which = options.which ?? (binary => Bun.which(binary))
  const pathExists = options.pathExists ?? defaultPathExists
  let cached: IosEnv | undefined

  const developerDir = () => nonEmpty(overrides.xcodePath)

  const commandEnv = () => {
    const dir = developerDir()
    return dir ? { ...process.env, DEVELOPER_DIR: dir } : undefined
  }

  const probeStdout = async (argv: string[], timeoutMs = PROBE_TIMEOUT_MS) => {
    const result = await runner(argv, { timeoutMs, env: commandEnv() }).catch(() => undefined)
    if (!result || result.code !== 0 || result.timedOut || result.aborted) return undefined
    return nonEmpty(result.stdout)
  }

  const probeMac = async (): Promise<IosEnv> => {
    const xcrunBin = nonEmpty(overrides.xcrun) ?? nonEmpty(which('xcrun') ?? undefined) ?? 'xcrun'
    const [xcodePath, simctl, foundXcodebuild] = await Promise.all([
      developerDir() ? Promise.resolve(developerDir()) : probeStdout(['xcode-select', '-p']),
      probeStdout([xcrunBin, '--find', 'simctl']),
      nonEmpty(overrides.xcodebuild)
        ? Promise.resolve(nonEmpty(overrides.xcodebuild))
        : probeStdout([xcrunBin, '--find', 'xcodebuild']),
    ])

    const xcodebuild = foundXcodebuild
    const idb = resolveOptionalBinary(overrides.idb, 'idb', which, pathExists)
    const axe = resolveOptionalBinary(overrides.axe, 'axe', which, pathExists)

    const [xcodeVersionRaw, simctlListRaw] = await Promise.all([
      xcodebuild ? probeStdout([xcodebuild, '-version']) : Promise.resolve(undefined),
      simctl ? probeStdout([xcrunBin, 'simctl', 'list', '-j', 'runtimes', 'devicetypes'], LIST_TIMEOUT_MS) : Promise.resolve(undefined),
    ])

    const xcodeVersion = xcodeVersionRaw ? parseXcodeVersion(xcodeVersionRaw) : undefined
    const runtimes = simctlListRaw ? parseRuntimesJson(simctlListRaw) : []
    const deviceTypes = simctlListRaw ? parseDeviceTypesJson(simctlListRaw) : []
    const supported = Boolean(simctl) && !(xcodePath ? isCommandLineToolsPath(xcodePath) : false)
    const uiDriver = chooseUiDriver(idb, axe, simctl)
    const diagnostics = buildMacDiagnostics({ xcodePath, simctl, xcodebuild, idb, axe, runtimes })

    return {
      platform,
      supported,
      ...(xcodePath ? { xcodePath } : {}),
      ...(xcodeVersion ? { xcodeVersion } : {}),
      ...(simctl ? { simctl } : {}),
      ...(xcodebuild ? { xcodebuild } : {}),
      ...(idb ? { idb } : {}),
      ...(axe ? { axe } : {}),
      uiDriver,
      runtimes,
      deviceTypes,
      diagnostics,
    }
  }

  const inspect = async (inspectOptions: InspectOptions = {}): Promise<IosEnv> => {
    if (cached && !inspectOptions.refresh) return cached
    if (platform !== 'darwin') {
      cached = {
        platform,
        supported: false,
        uiDriver: 'none',
        runtimes: [],
        deviceTypes: [],
        diagnostics: [
          `Xcode Simulators require a macOS host (running on ${platform}). Install and run sand on a Mac to use iOS Simulators.`,
        ],
      }
      return cached
    }
    cached = await probeMac()
    return cached
  }

  const requireXcrun = async () => {
    assertMacHost(platform)
    const env = await inspect()
    if (!env.supported) {
      throw new Error(env.diagnostics[0] ?? 'Xcode Simulator tools are unavailable on this macOS host.')
    }
    return nonEmpty(overrides.xcrun) ?? nonEmpty(which('xcrun') ?? undefined) ?? 'xcrun'
  }

  const requireSimctl = async () => {
    assertMacHost(platform)
    const env = await inspect()
    if (!env.supported || !env.simctl) {
      throw new Error(env.diagnostics[0] ?? 'xcrun simctl is unavailable on this macOS host.')
    }
    return env.simctl
  }

  const requireXcodebuild = async () => {
    assertMacHost(platform)
    const env = await inspect()
    if (!env.xcodebuild) {
      throw new Error(env.diagnostics[0] ?? 'xcodebuild is unavailable on this macOS host.')
    }
    return env.xcodebuild
  }

  return {
    platform,
    developerDir,
    inspect,
    requireXcrun,
    requireSimctl,
    requireXcodebuild,
  }
}

type IosEnvironment = ReturnType<typeof createIosEnv>

export {
  assertMacHost,
  createIosEnv,
  parseDeviceTypesJson,
  parseRuntimesJson,
  parseXcodeVersion,
  type CommandRunner,
  type IosEnvOptions,
  type IosEnvOverrides,
  type IosEnvironment,
}
