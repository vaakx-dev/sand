import type {
  IosAppActionResult,
  IosAppearance,
  IosPrivacyAction,
  IosStatusBar,
  IosUiDriverKind,
} from '../contract'

interface IosExecOptions {
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
  stdin?: string
}

interface IosExecResult {
  stdout: string
  stderr: string
  code: number
}

interface IosUiDriverInfo {
  kind: IosUiDriverKind
  binary?: string
}

interface IosCommandExec {
  simctl(args: string[], options?: Omit<IosExecOptions, 'cwd'>): Promise<IosExecResult>
  screenshot(udid: string, format?: 'jpeg' | 'png'): Promise<Uint8Array>
  run(argv: string[], options?: IosExecOptions): Promise<IosExecResult>
  uiDriver(): Promise<IosUiDriverInfo>
  isMac(): boolean
}

type IosAppActionKind =
  | 'install'
  | 'uninstall'
  | 'launch'
  | 'terminate'
  | 'open_url'
  | 'privacy'
  | 'push'
  | 'appearance'
  | 'status_bar'
  | 'location'
  | 'clipboard'
  | 'container'

interface IosAppActionInput {
  udid: string
  action: IosAppActionKind
  appPath?: string
  bundleId?: string
  launchArgs?: string[]
  url?: string
  privacyAction?: IosPrivacyAction
  service?: string
  payload?: Record<string, unknown>
  appearance?: IosAppearance
  statusBar?: IosStatusBar
  lat?: number
  lon?: number
  clipboardMode?: 'get' | 'set'
  text?: string
  container?: 'app' | 'data' | 'groups'
}

interface IosAppControllerOptions {
  exec: IosCommandExec
  onMutation?: (udid: string) => void
}

interface IosAppController {
  act(input: IosAppActionInput): Promise<IosAppActionResult>
}

const LAUNCH_PID_EXPR = /:\s*(\d+)\s*$/

function outputDetail(result: IosExecResult): string {
  const combined = `${result.stdout}\n${result.stderr}`.trim()
  return combined || `simctl exited with code ${result.code}`
}

function parseLaunchPid(stdout: string): number | undefined {
  for (const line of stdout.replaceAll('\r\n', '\n').split('\n')) {
    const match = LAUNCH_PID_EXPR.exec(line.trim())
    if (match?.[1]) return Number(match[1])
  }
  return undefined
}

function statusBarArgs(udid: string, statusBar: IosStatusBar): string[] {
  if (statusBar.clear) return ['status_bar', udid, 'clear']
  const args = ['status_bar', udid, 'override']
  if (statusBar.time !== undefined) args.push('--time', statusBar.time)
  if (statusBar.dataNetwork !== undefined) args.push('--dataNetwork', statusBar.dataNetwork)
  if (statusBar.wifiMode !== undefined) args.push('--wifiMode', statusBar.wifiMode)
  if (statusBar.wifiBars !== undefined) args.push('--wifiBars', String(statusBar.wifiBars))
  if (statusBar.cellularMode !== undefined) args.push('--cellularMode', statusBar.cellularMode)
  if (statusBar.cellularBars !== undefined) args.push('--cellularBars', String(statusBar.cellularBars))
  if (statusBar.operatorName !== undefined) args.push('--operatorName', statusBar.operatorName)
  if (statusBar.batteryState !== undefined) args.push('--batteryState', statusBar.batteryState)
  if (statusBar.batteryLevel !== undefined) args.push('--batteryLevel', String(statusBar.batteryLevel))
  return args
}

function simpleResult(result: IosExecResult): IosAppActionResult {
  const ok = result.code === 0
  return ok ? { ok: true } : { ok: false, detail: outputDetail(result) }
}

function createIosAppController({ exec, onMutation }: IosAppControllerOptions): IosAppController {
  async function install(udid: string, appPath?: string): Promise<IosAppActionResult> {
    if (!appPath) return { ok: false, detail: 'appPath is required for install' }
    const result = await exec.simctl(['install', udid, appPath])
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function uninstall(udid: string, bundleId?: string): Promise<IosAppActionResult> {
    if (!bundleId) return { ok: false, detail: 'bundleId is required for uninstall' }
    const result = await exec.simctl(['uninstall', udid, bundleId])
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function launch(udid: string, bundleId?: string, launchArgs?: string[]): Promise<IosAppActionResult> {
    if (!bundleId) return { ok: false, detail: 'bundleId is required for launch' }
    const result = await exec.simctl(['launch', udid, bundleId, ...(launchArgs ?? [])])
    onMutation?.(udid)
    if (result.code !== 0) return { ok: false, detail: outputDetail(result) }
    const pid = parseLaunchPid(result.stdout)
    return { ok: true, ...(pid !== undefined ? { pid } : {}) }
  }

  async function terminate(udid: string, bundleId?: string): Promise<IosAppActionResult> {
    if (!bundleId) return { ok: false, detail: 'bundleId is required for terminate' }
    const result = await exec.simctl(['terminate', udid, bundleId])
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function openUrl(udid: string, url?: string): Promise<IosAppActionResult> {
    if (!url) return { ok: false, detail: 'url is required for open_url' }
    const result = await exec.simctl(['openurl', udid, url])
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function privacy(
    udid: string,
    privacyAction?: IosPrivacyAction,
    service?: string,
    bundleId?: string,
  ): Promise<IosAppActionResult> {
    if (!privacyAction) return { ok: false, detail: 'privacyAction is required for privacy' }
    if (!service) return { ok: false, detail: 'service is required for privacy' }
    const args = ['privacy', udid, privacyAction, service]
    if (bundleId) args.push(bundleId)
    const result = await exec.simctl(args)
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function push(
    udid: string,
    bundleId?: string,
    payload?: Record<string, unknown>,
  ): Promise<IosAppActionResult> {
    if (!bundleId) return { ok: false, detail: 'bundleId is required for push' }
    if (!payload) return { ok: false, detail: 'payload is required for push' }
    const result = await exec.simctl(['push', udid, bundleId, '-'], { stdin: JSON.stringify(payload) })
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function setAppearance(udid: string, appearance?: IosAppearance): Promise<IosAppActionResult> {
    if (!appearance) return { ok: false, detail: 'appearance is required for appearance' }
    const result = await exec.simctl(['ui', udid, 'appearance', appearance])
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function setStatusBar(udid: string, statusBar?: IosStatusBar): Promise<IosAppActionResult> {
    if (!statusBar) return { ok: false, detail: 'statusBar is required for status_bar' }
    const result = await exec.simctl(statusBarArgs(udid, statusBar))
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function setLocation(udid: string, lat?: number, lon?: number): Promise<IosAppActionResult> {
    if (lat === undefined || lon === undefined) {
      return { ok: false, detail: 'lat and lon are required for location' }
    }
    const result = await exec.simctl(['location', udid, 'set', `${lat},${lon}`])
    onMutation?.(udid)
    return simpleResult(result)
  }

  async function clipboard(
    udid: string,
    clipboardMode?: 'get' | 'set',
    text?: string,
  ): Promise<IosAppActionResult> {
    const mode = clipboardMode ?? (text !== undefined ? 'set' : 'get')
    if (mode === 'set') {
      const result = await exec.simctl(['pbcopy', udid], { stdin: text ?? '' })
      onMutation?.(udid)
      return simpleResult(result)
    }
    const result = await exec.simctl(['pbpaste', udid])
    if (result.code !== 0) return { ok: false, detail: outputDetail(result) }
    return { ok: true, text: result.stdout }
  }

  async function container(
    udid: string,
    bundleId?: string,
    kind?: 'app' | 'data' | 'groups',
  ): Promise<IosAppActionResult> {
    if (!bundleId) return { ok: false, detail: 'bundleId is required for container' }
    const args = ['get_app_container', udid, bundleId]
    if (kind) args.push(kind)
    const result = await exec.simctl(args)
    if (result.code !== 0) return { ok: false, detail: outputDetail(result) }
    return { ok: true, path: result.stdout.trim() }
  }

  async function act(input: IosAppActionInput): Promise<IosAppActionResult> {
    switch (input.action) {
      case 'install':
        return install(input.udid, input.appPath)
      case 'uninstall':
        return uninstall(input.udid, input.bundleId)
      case 'launch':
        return launch(input.udid, input.bundleId, input.launchArgs)
      case 'terminate':
        return terminate(input.udid, input.bundleId)
      case 'open_url':
        return openUrl(input.udid, input.url)
      case 'privacy':
        return privacy(input.udid, input.privacyAction, input.service, input.bundleId)
      case 'push':
        return push(input.udid, input.bundleId, input.payload)
      case 'appearance':
        return setAppearance(input.udid, input.appearance)
      case 'status_bar':
        return setStatusBar(input.udid, input.statusBar)
      case 'location':
        return setLocation(input.udid, input.lat, input.lon)
      case 'clipboard':
        return clipboard(input.udid, input.clipboardMode, input.text)
      case 'container':
        return container(input.udid, input.bundleId, input.container)
    }
  }

  return { act }
}

export {
  createIosAppController,
  parseLaunchPid,
  statusBarArgs,
  type IosAppActionInput,
  type IosAppActionKind,
  type IosAppController,
  type IosAppControllerOptions,
  type IosCommandExec,
  type IosExecOptions,
  type IosExecResult,
  type IosUiDriverInfo,
}
