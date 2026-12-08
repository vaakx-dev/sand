import type { AppActionResult, DeviceSettings, ForegroundApp } from '../contract'

interface AdbExecOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

interface AdbExecResult {
  stdout: string
  stderr: string
  exitCode: number
}

interface AdbExec {
  exec(serial: string, args: string[], options?: AdbExecOptions): Promise<AdbExecResult>
  execBytes(serial: string, args: string[], options?: AdbExecOptions): Promise<Uint8Array>
  adbBinary(): Promise<string>
}

type AppActionKind =
  | 'install'
  | 'launch'
  | 'stop'
  | 'foreground'
  | 'deep_link'
  | 'permissions'
  | 'clear_data'
  | 'device_settings'

interface AppActionInput {
  serial: string
  action: AppActionKind
  apkPath?: string
  packageName?: string
  activity?: string
  uri?: string
  grant?: string[]
  revoke?: string[]
  settings?: DeviceSettings
}

interface AppControllerOptions {
  adb: AdbExec
  onMutation?: (serial: string) => void
}

interface AppController {
  act(input: AppActionInput): Promise<AppActionResult>
  foreground(serial: string): Promise<ForegroundApp>
}

const FOREGROUND_PATTERNS = [
  /mCurrentFocus=Window\{[^}]*\s([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.$-]+)/,
  /topResumedActivity=ActivityRecord\{[^}]*\s([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.$-]+)/,
  /mFocusedApp=(?:AppWindowToken|ActivityRecord)\{[^}]*\s([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.$-]+)/,
  /mResumedActivity:\s*ActivityRecord\{[^}]*\s([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.$-]+)/,
]

function parseForeground(dumpsysOutput: string): ForegroundApp {
  for (const pattern of FOREGROUND_PATTERNS) {
    const match = pattern.exec(dumpsysOutput)
    if (match) {
      return { packageName: match[1], activity: match[2] }
    }
  }
  return {}
}

function outputDetail(result: AdbExecResult): string {
  const combined = `${result.stdout}\n${result.stderr}`.trim()
  return combined || `adb exited with code ${result.exitCode}`
}

function commandFailed(result: AdbExecResult): boolean {
  if (result.exitCode !== 0) return true
  const combined = `${result.stdout}\n${result.stderr}`
  return /Failure\s+\[|Error:|Exception:/i.test(combined)
}

function settingsCommands(settings: DeviceSettings): string[][] {
  const commands: string[][] = []
  if (settings.darkMode !== undefined) {
    commands.push(['shell', 'cmd', 'uimode', 'night', settings.darkMode ? 'yes' : 'no'])
  }
  if (settings.fontScale !== undefined) {
    commands.push(['shell', 'settings', 'put', 'system', 'font_scale', String(settings.fontScale)])
  }
  if (settings.rotation !== undefined) {
    const quadrant = settings.rotation / 90
    commands.push(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'])
    commands.push(['shell', 'settings', 'put', 'system', 'user_rotation', String(quadrant)])
  }
  if (settings.gps !== undefined) {
    commands.push(['emu', 'geo', 'fix', String(settings.gps.lon), String(settings.gps.lat)])
  }
  if (settings.airplane !== undefined) {
    commands.push(['shell', 'cmd', 'connectivity', 'airplane-mode', settings.airplane ? 'enable' : 'disable'])
  }
  if (settings.wifi !== undefined) {
    commands.push(['shell', 'svc', 'wifi', settings.wifi ? 'enable' : 'disable'])
  }
  if (settings.mobileData !== undefined) {
    commands.push(['shell', 'svc', 'data', settings.mobileData ? 'enable' : 'disable'])
  }
  return commands
}

function createAppController({ adb, onMutation }: AppControllerOptions): AppController {
  async function foreground(serial: string): Promise<ForegroundApp> {
    const windowDump = await adb.exec(serial, ['shell', 'dumpsys', 'window'])
    const parsedWindow = parseForeground(windowDump.stdout)
    if (parsedWindow.packageName) return parsedWindow

    const activityDump = await adb.exec(serial, ['shell', 'dumpsys', 'activity', 'activities'])
    return parseForeground(activityDump.stdout)
  }

  async function install(serial: string, apkPath?: string): Promise<AppActionResult> {
    if (!apkPath) return { ok: false, detail: 'apkPath is required for install' }
    const result = await adb.exec(serial, ['install', '-r', '-t', apkPath])
    onMutation?.(serial)
    return { ok: !commandFailed(result), detail: outputDetail(result) }
  }

  async function launch(serial: string, packageName?: string, activity?: string): Promise<AppActionResult> {
    if (!packageName) return { ok: false, detail: 'packageName is required for launch' }
    const args = activity
      ? ['shell', 'am', 'start', '-W', '-n', activity.includes('/') ? activity : `${packageName}/${activity}`]
      : ['shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1']
    const result = await adb.exec(serial, args)
    onMutation?.(serial)
    const ok = !commandFailed(result)
    return {
      ok,
      detail: outputDetail(result),
      foreground: ok ? await foreground(serial) : undefined,
    }
  }

  async function stop(serial: string, packageName?: string): Promise<AppActionResult> {
    if (!packageName) return { ok: false, detail: 'packageName is required for stop' }
    const result = await adb.exec(serial, ['shell', 'am', 'force-stop', packageName])
    onMutation?.(serial)
    return { ok: result.exitCode === 0, detail: result.exitCode === 0 ? undefined : outputDetail(result) }
  }

  async function deepLink(serial: string, uri?: string, packageName?: string): Promise<AppActionResult> {
    if (!uri) return { ok: false, detail: 'uri is required for deep_link' }
    const args = ['shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', uri]
    if (packageName) args.push(packageName)
    const result = await adb.exec(serial, args)
    onMutation?.(serial)
    const ok = !commandFailed(result)
    return {
      ok,
      detail: outputDetail(result),
      foreground: ok ? await foreground(serial) : undefined,
    }
  }

  async function permissions(
    serial: string,
    packageName?: string,
    grant?: string[],
    revoke?: string[],
  ): Promise<AppActionResult> {
    if (!packageName) return { ok: false, detail: 'packageName is required for permissions' }
    const failures: string[] = []
    for (const permission of grant ?? []) {
      const result = await adb.exec(serial, ['shell', 'pm', 'grant', packageName, permission])
      if (commandFailed(result)) failures.push(`grant ${permission}: ${outputDetail(result)}`)
    }
    for (const permission of revoke ?? []) {
      const result = await adb.exec(serial, ['shell', 'pm', 'revoke', packageName, permission])
      if (commandFailed(result)) failures.push(`revoke ${permission}: ${outputDetail(result)}`)
    }
    onMutation?.(serial)
    return failures.length === 0 ? { ok: true } : { ok: false, detail: failures.join('; ') }
  }

  async function clearData(serial: string, packageName?: string): Promise<AppActionResult> {
    if (!packageName) return { ok: false, detail: 'packageName is required for clear_data' }
    const result = await adb.exec(serial, ['shell', 'pm', 'clear', packageName])
    onMutation?.(serial)
    return { ok: !commandFailed(result), detail: outputDetail(result) }
  }

  async function deviceSettings(serial: string, settings?: DeviceSettings): Promise<AppActionResult> {
    if (!settings) return { ok: false, detail: 'settings is required for device_settings' }
    const commands = settingsCommands(settings)
    const failures: string[] = []
    for (const args of commands) {
      const result = await adb.exec(serial, args)
      if (result.exitCode !== 0) failures.push(`${args.join(' ')}: ${outputDetail(result)}`)
    }
    onMutation?.(serial)
    return failures.length === 0 ? { ok: true } : { ok: false, detail: failures.join('; ') }
  }

  async function act(input: AppActionInput): Promise<AppActionResult> {
    switch (input.action) {
      case 'install':
        return install(input.serial, input.apkPath)
      case 'launch':
        return launch(input.serial, input.packageName, input.activity)
      case 'stop':
        return stop(input.serial, input.packageName)
      case 'foreground':
        return { ok: true, foreground: await foreground(input.serial) }
      case 'deep_link':
        return deepLink(input.serial, input.uri, input.packageName)
      case 'permissions':
        return permissions(input.serial, input.packageName, input.grant, input.revoke)
      case 'clear_data':
        return clearData(input.serial, input.packageName)
      case 'device_settings':
        return deviceSettings(input.serial, input.settings)
    }
  }

  return { act, foreground }
}

export {
  createAppController,
  parseForeground,
  type AdbExec,
  type AdbExecOptions,
  type AdbExecResult,
  type AppActionInput,
  type AppActionKind,
  type AppController,
  type AppControllerOptions,
}
