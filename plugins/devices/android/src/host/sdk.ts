import { accessSync, constants, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { runCommand } from '@sand/process-tree'
import type { AccelCheck, AndroidEnv } from '../contract'

interface SdkOverrides {
  sdkRoot?: string
  adb?: string
  emulator?: string
  avdmanager?: string
  scrcpyServer?: string
}

interface CandidateSdkOptions {
  override?: string
  env?: Record<string, string | undefined>
  platform?: NodeJS.Platform
  homeDir?: string
  registryRoots?: string[]
}

interface CachedPaths {
  sdkRoot?: string
  adb?: string
  emulator?: string
  avdmanager?: string
  javaHome?: string
}

const SCRCPY_CACHE_FILE = 'scrcpy-server-v3.1.jar'
const REG_TIMEOUT_MS = 2_000
const ACCEL_TIMEOUT_MS = 10_000
const REG_KEYS = ['HKLM\\SOFTWARE\\Android Studio', 'HKCU\\SOFTWARE\\Android Studio']

const executableExists = (path: string) => {
  try {
    accessSync(path, constants.F_OK)
    return true
  } catch {
    return false
  }
}

const dedupe = (items: Array<string | undefined>) => {
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of items) {
    const trimmed = item?.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

const candidateSdkRoots = ({
  override,
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  registryRoots = [],
}: CandidateSdkOptions = {}) => {
  const platformDefaults =
    platform === 'win32'
      ? [env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Android', 'Sdk') : undefined, join(homeDir, 'AppData', 'Local', 'Android', 'Sdk'), 'C:\\Android\\Sdk']
      : platform === 'darwin'
        ? [join(homeDir, 'Library', 'Android', 'sdk')]
        : [join(homeDir, 'Android', 'Sdk')]

  return dedupe([override, env.ANDROID_HOME, env.ANDROID_SDK_ROOT, ...registryRoots, ...platformDefaults])
}

const queryWindowsRegistrySdkRoots = async () => {
  if (process.platform !== 'win32') return []
  const found: string[] = []
  for (const key of REG_KEYS) {
    const result = await runCommand(['reg', 'query', key, '/v', 'SdkPath'], { timeoutMs: REG_TIMEOUT_MS }).catch(() => undefined)
    if (!result || result.code !== 0) continue
    const match = result.stdout.match(/SdkPath\s+REG_\w+\s+(.+)/i)
    if (match?.[1]) found.push(match[1].trim())
  }
  return found
}

const binName = (base: string, ext: string, platform = process.platform) => (platform === 'win32' ? `${base}${ext}` : base)

const firstExisting = (paths: Array<string | undefined>) => paths.find((path): path is string => Boolean(path && executableExists(path)))

const cmdlineToolsAvdManagers = (sdkRoot: string, platform = process.platform) => {
  const name = binName('avdmanager', '.bat', platform)
  const root = join(sdkRoot, 'cmdline-tools')
  const candidates = [join(root, 'latest', 'bin', name)]
  try {
    const versions = readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name !== 'latest')
      .map(entry => entry.name)
      .sort()
      .reverse()
    for (const version of versions) candidates.push(join(root, version, 'bin', name))
  } catch {}
  candidates.push(join(sdkRoot, 'tools', 'bin', name))
  return candidates
}

const discoverJavaHome = (env = process.env, platform = process.platform, homeDir = homedir()) => {
  if (env.JAVA_HOME?.trim() && executableExists(env.JAVA_HOME.trim())) return env.JAVA_HOME.trim()
  const jbrCandidates =
    platform === 'win32'
      ? [
          env.ProgramFiles ? join(env.ProgramFiles, 'Android', 'Android Studio', 'jbr') : undefined,
          'C:\\Program Files\\Android\\Android Studio\\jbr',
          env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Programs', 'Android Studio', 'jbr') : undefined,
        ]
      : platform === 'darwin'
        ? ['/Applications/Android Studio.app/Contents/jbr/Contents/Home', join(homeDir, 'Applications', 'Android Studio.app', 'Contents', 'jbr', 'Contents', 'Home')]
        : ['/opt/android-studio/jbr', join(homeDir, 'android-studio', 'jbr')]
  const jbr = firstExisting(jbrCandidates)
  if (jbr) return jbr
  const javaBin = Bun.which('java')
  return javaBin ? dirname(dirname(javaBin)) : undefined
}

const accelGuidance = (platform: NodeJS.Platform, detail: string) => {
  if (platform === 'win32') {
    return 'Enable "Windows Hypervisor Platform" in Windows Features, or install "Android Emulator hypervisor driver (AEHD)" from Android Studio SDK Manager.'
  }
  if (platform === 'darwin') {
    return 'Ensure macOS Hypervisor.framework (HVF) is available on macOS 10.15+ with virtualization enabled.'
  }
  if (/permission denied/i.test(detail)) {
    return 'Grant access to /dev/kvm: run "sudo usermod -aG kvm $USER" and start a new login session.'
  }
  return 'Enable CPU virtualization (VT-x/AMD-V) in BIOS/UEFI, load the kvm kernel module, and ensure /dev/kvm is accessible to your user.'
}

const parseAccelOutput = (output: string, platform: NodeJS.Platform = process.platform): AccelCheck => {
  const lines = output
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && line !== 'accel:' && line !== 'accel')

  const codeLine = lines.find(line => /^\d+$/.test(line))
  const detailLines = lines.filter(line => !/^\d+$/.test(line))
  const detail = detailLines.join(' ').trim() || 'Unable to verify emulator hardware acceleration.'
  const usable = /is installed and usable/i.test(detail) || (codeLine === '0' && /\b(WHPX|AEHD|HAXM|KVM|HVF)\b/i.test(detail))

  if (usable) return { ok: true, detail }
  return { ok: false, detail, guidance: accelGuidance(platform, detail) }
}

const checkAccel = async (emulatorPath: string): Promise<AccelCheck> => {
  const result = await runCommand([emulatorPath, '-accel-check'], { timeoutMs: ACCEL_TIMEOUT_MS })
  const combined = [result.stdout, result.stderr].filter(Boolean).join('\n')
  if (result.timedOut) {
    return {
      ok: false,
      detail: 'Timed out running emulator -accel-check.',
      guidance: accelGuidance(process.platform, combined),
    }
  }
  return parseAccelOutput(combined, process.platform)
}

const resolvePaths = async (overrides: SdkOverrides): Promise<CachedPaths> => {
  const registryRoots = await queryWindowsRegistrySdkRoots()
  const roots = candidateSdkRoots({ override: overrides.sdkRoot, registryRoots })
  const sdkRoot = firstExisting(roots)

  const adb = firstExisting([
    overrides.adb,
    sdkRoot ? join(sdkRoot, 'platform-tools', binName('adb', '.exe')) : undefined,
    Bun.which('adb') ?? undefined,
  ])

  const emulator = firstExisting([
    overrides.emulator,
    sdkRoot ? join(sdkRoot, 'emulator', binName('emulator', '.exe')) : undefined,
    Bun.which('emulator') ?? undefined,
  ])

  const avdmanager = firstExisting([
    overrides.avdmanager,
    ...(sdkRoot ? cmdlineToolsAvdManagers(sdkRoot) : []),
    Bun.which('avdmanager') ?? undefined,
  ])

  const javaHome = discoverJavaHome()
  return { sdkRoot, adb, emulator, avdmanager, javaHome }
}

const createSdk = (overrides: SdkOverrides, home: string) => {
  let cachedPaths: CachedPaths | undefined
  let cachedAccel: AccelCheck | undefined

  const scrcpyCachePath = () => join(home, 'cache', 'android', SCRCPY_CACHE_FILE)

  const scrcpyCustomPath = () => overrides.scrcpyServer?.trim() || undefined

  const loadPaths = async (refresh = false) => {
    if (!refresh && cachedPaths) return cachedPaths
    cachedPaths = await resolvePaths(overrides)
    if (refresh) cachedAccel = undefined
    return cachedPaths
  }

  const env = async (refresh = false): Promise<AndroidEnv> => {
    const paths = await loadPaths(refresh)
    let accel: AccelCheck
    if (!paths.emulator) {
      accel = {
        ok: false,
        detail: 'Android Emulator binary not found.',
        guidance: 'Install the Android Emulator package via Android Studio SDK Manager or set [plugins.android] emulator path.',
      }
    } else if (!refresh && cachedAccel) {
      accel = cachedAccel
    } else {
      accel = await checkAccel(paths.emulator)
      cachedAccel = accel
    }

    const custom = scrcpyCustomPath()
    const scrcpyCached = Boolean((custom && executableExists(custom)) || executableExists(scrcpyCachePath()))

    return {
      sdkRoot: paths.sdkRoot,
      adb: paths.adb,
      emulator: paths.emulator,
      avdmanager: paths.avdmanager,
      javaHome: paths.javaHome,
      accel,
      scrcpyCached,
    }
  }

  const requireAdb = async () => {
    const paths = await loadPaths()
    if (!paths.adb) {
      throw new Error('Android adb not found. Install Android SDK Platform-Tools or set [plugins.android] adb / sdkRoot.')
    }
    return paths.adb
  }

  const requireEmulator = async () => {
    const paths = await loadPaths()
    if (!paths.emulator) {
      throw new Error('Android emulator not found. Install the Android Emulator package or set [plugins.android] emulator / sdkRoot.')
    }
    return paths.emulator
  }

  const avdmanager = async () => (await loadPaths()).avdmanager

  return {
    env,
    requireAdb,
    requireEmulator,
    avdmanager,
    scrcpyCachePath,
    scrcpyCustomPath,
  }
}

type AndroidSdk = ReturnType<typeof createSdk>

export {
  candidateSdkRoots,
  checkAccel,
  createSdk,
  parseAccelOutput,
  type AndroidSdk,
  type CandidateSdkOptions,
  type SdkOverrides,
}
