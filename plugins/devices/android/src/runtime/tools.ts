import type { Caller, Request as WireRequest } from '@sand/host-hub/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import type { Act, Tool, ToolContext, ToolOutput } from '@sand/tools/contract'
import { z } from 'zod'
import {
  androidAppAction,
  androidBuildRun,
  androidBuildStatus,
  androidDeviceBoot,
  androidDeviceConnect,
  androidDeviceStop,
  androidDevicesList,
  androidEnv,
  androidKeySchema,
  androidLogsClear,
  androidLogsTail,
  androidSnapshotLoad,
  androidSnapshotSave,
  androidUiAction,
  androidUiSnapshot,
  deviceSettingsSchema,
  logLevelSchema,
  type AndroidAvd,
  type AndroidDevice,
  type AndroidEnv,
  type AppActionResult,
  type BuildDiagnostic,
  type BuildStatus,
  type CrashReport,
  type DevicesInventory,
  type LogEntry,
  type UiActionResult,
  type UiNode,
  type UiSnapshot,
} from '../contract'

interface StoredImage {
  hash: string
  size: number
  mediaType: string
  width?: number
  height?: number
}

interface AndroidToolDeps {
  host: () => HostChannel | undefined
  putImage?: (bytes: Uint8Array, mediaType: string) => StoredImage | undefined
}

const group = {
  name: 'android',
  label: 'Android',
  summary: 'emulators, USB devices, Gradle builds, semantic UI driving, app controls, and logcat',
  load: 'on-demand',
} as const

const deviceInput = z.object({
  action: z.enum(['env', 'list', 'boot', 'stop', 'connect', 'snapshot_save', 'snapshot_load']),
  refresh: z.boolean().optional(),
  avd: z.string().min(1).optional(),
  snapshot: z.string().min(1).optional(),
  wipeData: z.boolean().optional(),
  headless: z.boolean().optional(),
  serial: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
})

const buildInput = z.object({
  action: z.enum(['build', 'test', 'install_run', 'status']),
  cwd: z.string().min(1).optional(),
  task: z.string().min(1).optional(),
  module: z.string().min(1).optional(),
  variant: z.string().min(1).optional(),
  serial: z.string().min(1).optional(),
  packageName: z.string().min(1).optional(),
  activity: z.string().min(1).optional(),
  args: z.array(z.string()).optional(),
})

const uiInput = z.object({
  serial: z.string().min(1),
  action: z.enum(['snapshot', 'tap', 'fill', 'long_press', 'swipe', 'scroll_until', 'key', 'wait', 'screenshot']),
  ref: z.string().min(1).optional(),
  x: z.number().nonnegative().optional(),
  y: z.number().nonnegative().optional(),
  x2: z.number().nonnegative().optional(),
  y2: z.number().nonnegative().optional(),
  text: z.string().optional(),
  clear: z.boolean().optional(),
  direction: z.enum(['up', 'down', 'left', 'right']).optional(),
  match: z.string().min(1).optional(),
  maxScrolls: z.number().int().min(1).max(20).optional(),
  key: androidKeySchema(z).optional(),
  mode: z.enum(['stable', 'present', 'absent']).optional(),
  timeoutMs: z.number().int().min(100).max(60_000).optional(),
  durationMs: z.number().int().min(50).max(5_000).optional(),
  annotate: z.boolean().optional(),
  maxWidth: z.number().int().min(200).max(2000).optional(),
})

const appInput = z.object({
  serial: z.string().min(1),
  action: z.enum(['install', 'launch', 'stop', 'foreground', 'deep_link', 'permissions', 'clear_data', 'device_settings']),
  apkPath: z.string().min(1).optional(),
  packageName: z.string().min(1).optional(),
  activity: z.string().min(1).optional(),
  uri: z.string().min(1).optional(),
  grant: z.array(z.string().min(1)).optional(),
  revoke: z.array(z.string().min(1)).optional(),
  settings: deviceSettingsSchema(z).optional(),
})

const logsInput = z.object({
  serial: z.string().min(1),
  action: z.enum(['tail', 'crashes', 'clear']),
  limit: z.number().int().min(1).max(1000).optional(),
  packageName: z.string().min(1).optional(),
  tag: z.string().min(1).optional(),
  level: logLevelSchema(z).optional(),
  sinceLastAction: z.boolean().optional(),
})

function agentCaller(context: ToolContext): Caller {
  return { device: 'agent', kind: 'agent', actor: { id: context.conversation.id } }
}

function askHost<I, O>(deps: AndroidToolDeps, request: WireRequest<I, O>, input: I, context: ToolContext): Promise<O> {
  const channel = deps.host()
  if (!channel) throw new Error('Android host service is unavailable.')
  return channel.ask(request, input, agentCaller(context))
}

function requireField<T>(value: T | undefined, field: string, action: string): T {
  if (value === undefined) throw new Error(`${action} requires ${field}.`)
  return value
}

function formatEnv(env: AndroidEnv) {
  const lines = [
    `SDK: ${env.sdkRoot ?? 'not found'}`,
    `ADB: ${env.adb ?? 'not found'}`,
    `Emulator: ${env.emulator ?? 'not found'}`,
    `AVD Manager: ${env.avdmanager ?? 'not found'}`,
    `Java: ${env.javaHome ?? 'not found'}`,
    `Acceleration: ${env.accel.ok ? 'ok' : 'unavailable'} (${env.accel.detail})`,
  ]
  if (env.accel.guidance) lines.push(`Guidance: ${env.accel.guidance}`)
  lines.push(`scrcpy cached: ${env.scrcpyCached ? 'yes' : 'no'}`)
  return lines.join('\n')
}

function formatDevice(device: AndroidDevice) {
  const details = [
    device.avd && `avd ${device.avd}`,
    device.api !== undefined && `API ${device.api}`,
    device.screen && `${device.screen.width}x${device.screen.height}`,
  ].filter(Boolean)
  const label = device.model ? ` ${device.model}` : ''
  const suffix = details.length ? ` (${details.join(', ')})` : ''
  return `- ${device.serial} [${device.state}, ${device.kind}]${label}${suffix}`
}

function formatAvd(avd: AndroidAvd) {
  const details = [
    avd.api !== undefined && `API ${avd.api}`,
    avd.abi,
    avd.device,
    avd.runningSerial && `running as ${avd.runningSerial}`,
  ].filter(Boolean)
  return `- ${avd.name}${details.length ? ` (${details.join(', ')})` : ''}`
}

function formatInventory(inventory: DevicesInventory) {
  const devices = inventory.devices.length ? inventory.devices.map(formatDevice).join('\n') : 'None'
  const avds = inventory.avds.length ? inventory.avds.map(formatAvd).join('\n') : 'None'
  return `Devices:\n${devices}\n\nAVDs:\n${avds}`
}

function formatCrash(crash: CrashReport) {
  const target = [crash.packageName, crash.pid !== undefined && `pid ${crash.pid}`].filter(Boolean).join(', ')
  const header = `[${crash.kind.toUpperCase()}] ${target ? `${target} ` : ''}${crash.ts}: ${crash.summary}`
  if (!crash.stack.length) return header
  return `${header}\n${crash.stack.map(frame => `  ${frame}`).join('\n')}`
}

function formatDiagnostic({ file, line, col, severity, source, message }: BuildDiagnostic) {
  const location = file ? [file, line, col].filter(part => part !== undefined).join(':') : source
  return `${location} [${severity}] ${message}`
}

function formatBuild(status: BuildStatus) {
  const duration = status.durationMs !== undefined ? ` in ${(status.durationMs / 1000).toFixed(1)}s` : ''
  const lines = [`Build ${status.task}: ${status.phase}${duration} (${status.cwd})`]
  if (status.summary) lines.push(status.summary)
  if (status.apkPath) lines.push(`APK: ${status.apkPath}`)
  if (status.packageName) lines.push(`Package: ${status.packageName}`)
  if (status.diagnostics.length) {
    lines.push(`Diagnostics (${status.diagnostics.length}):`)
    for (const diagnostic of status.diagnostics) lines.push(formatDiagnostic(diagnostic))
  }
  if (status.crashes?.length) {
    lines.push(`Crashes (${status.crashes.length}):`)
    for (const crash of status.crashes) lines.push(formatCrash(crash))
  }
  return lines.join('\n')
}

function nodeFlags(node: UiNode) {
  const flags: string[] = []
  if (node.clickable) flags.push('clickable')
  if (node.editable) flags.push('editable')
  if (node.scrollable) flags.push('scrollable')
  if (node.checked) flags.push('checked')
  if (node.focused) flags.push('focused')
  if (node.enabled === false) flags.push('disabled')
  return flags
}

function formatNode(node: UiNode) {
  const parts = [node.ref, node.role]
  if (node.text) parts.push(JSON.stringify(node.text))
  if (node.contentDesc) parts.push(`desc=${JSON.stringify(node.contentDesc)}`)
  if (node.resourceId) parts.push(`id=${node.resourceId}`)
  const flags = nodeFlags(node)
  if (flags.length) parts.push(`[${flags.join(',')}]`)
  const { left, top, right, bottom } = node.bounds
  parts.push(`(${left},${top})-(${right},${bottom})`)
  return parts.join(' ')
}

function formatSnapshot(snapshot: UiSnapshot) {
  const screen = [snapshot.packageName, snapshot.activity].filter(Boolean).join('/')
  const header = `Screen ${snapshot.width}x${snapshot.height}${screen ? ` (${screen})` : ''}${snapshot.sparse ? ' [sparse: true]' : ''}`
  if (!snapshot.nodes.length) return `${header}\nNo interactive nodes.`
  return `${header}\n${snapshot.nodes.map(formatNode).join('\n')}`
}

function formatScreenshot(serial: string, result: UiActionResult, deps: AndroidToolDeps): ToolOutput {
  const header = result.width && result.height ? `Screenshot ${result.width}x${result.height}` : 'Screenshot captured'
  const lines = [header]
  if (result.detail) lines.push(result.detail)
  if (result.snapshot) lines.push(formatSnapshot(result.snapshot))
  const text = lines.join('\n')
  if (!result.imageBase64) return text
  const mimeType = result.mimeType ?? 'image/png'
  const stored = deps.putImage?.(Buffer.from(result.imageBase64, 'base64'), mimeType)
  if (!stored) return `${text}\nImage bytes returned without media store.`
  return [
    { type: 'text', text },
    {
      ...stored,
      type: 'image',
      mediaType: mimeType,
      name: `${serial}.png`,
      ...(result.width !== undefined && { width: result.width }),
      ...(result.height !== undefined && { height: result.height }),
    },
  ]
}

function formatUiAction(action: string, result: UiActionResult) {
  const lines = [`${result.ok ? 'OK' : 'Failed'}: ${action}${result.detail ? ` (${result.detail})` : ''}`]
  if (result.matched) lines.push(`Matched: ${formatNode(result.matched)}`)
  if (result.snapshot) lines.push(formatSnapshot(result.snapshot))
  return lines.join('\n')
}

function formatAppAction(action: string, result: AppActionResult) {
  const lines: string[] = []
  if (result.foreground) {
    const app = [result.foreground.packageName ?? 'unknown', result.foreground.activity].filter(Boolean).join('/')
    lines.push(`Foreground: ${app}`)
  }
  if (!lines.length || !result.ok || result.detail) {
    lines.push(`${result.ok ? 'OK' : 'Failed'}: ${action}${result.detail ? ` (${result.detail})` : ''}`)
  }
  return lines.join('\n')
}

function formatLogEntry(entry: LogEntry) {
  return `${entry.ts} ${entry.level}/${entry.tag}(${entry.pid}): ${entry.message}`
}

function formatCrashes(crashes: CrashReport[]) {
  if (!crashes.length) return 'No crashes found.'
  return `Crashes (${crashes.length}):\n${crashes.map(formatCrash).join('\n')}`
}

function formatLogTail(entries: LogEntry[], crashes: CrashReport[]) {
  const sections: string[] = []
  if (crashes.length) sections.push(formatCrashes(crashes))
  if (entries.length) sections.push(entries.map(formatLogEntry).join('\n'))
  return sections.length ? sections.join('\n\n') : 'No log entries.'
}

function deviceAct({ action }: z.output<typeof deviceInput>): Act {
  return { effect: action === 'env' || action === 'list' ? 'read' : 'run' }
}

function buildAct({ action }: z.output<typeof buildInput>): Act {
  return { effect: action === 'status' ? 'read' : 'run' }
}

function uiAct({ action }: z.output<typeof uiInput>): Act {
  return { effect: action === 'snapshot' || action === 'screenshot' || action === 'wait' ? 'read' : 'run' }
}

function appAct({ action }: z.output<typeof appInput>): Act {
  return { effect: action === 'foreground' ? 'read' : 'run' }
}

function logsAct({ action }: z.output<typeof logsInput>): Act {
  return { effect: action === 'clear' ? 'run' : 'read' }
}

function deviceTool(deps: AndroidToolDeps): Tool<typeof deviceInput> {
  return {
    name: 'android_device',
    group: group.name,
    description: 'Check Android SDK environment, list devices and AVDs, boot or stop emulators, connect wireless ADB, and save or load emulator snapshots.',
    input: deviceInput,
    act: deviceAct,
    async run(input, context) {
      switch (input.action) {
        case 'env':
          return formatEnv(await askHost(deps, androidEnv, { refresh: input.refresh }, context))
        case 'list':
          return formatInventory(await askHost(deps, androidDevicesList, {}, context))
        case 'boot': {
          const avd = requireField(input.avd, 'avd', input.action)
          const res = await askHost(deps, androidDeviceBoot, { avd, snapshot: input.snapshot, wipeData: input.wipeData, headless: input.headless }, context)
          return `Booted AVD ${res.avd} as ${res.serial}.`
        }
        case 'stop': {
          const serial = requireField(input.serial, 'serial', input.action)
          const res = await askHost(deps, androidDeviceStop, { serial }, context)
          return res.ok ? `Stopped ${serial}.` : `Failed to stop ${serial}.`
        }
        case 'connect': {
          const address = requireField(input.address, 'address', input.action)
          const res = await askHost(deps, androidDeviceConnect, { address }, context)
          return res.serial ? `Connected ${res.serial}: ${res.message}` : res.message
        }
        case 'snapshot_save': {
          const serial = requireField(input.serial, 'serial', input.action)
          const name = requireField(input.name, 'name', input.action)
          const res = await askHost(deps, androidSnapshotSave, { serial, name }, context)
          return res.ok ? `Saved snapshot "${res.name}" on ${serial}.` : `Failed to save snapshot "${name}" on ${serial}.`
        }
        case 'snapshot_load': {
          const serial = requireField(input.serial, 'serial', input.action)
          const name = requireField(input.name, 'name', input.action)
          const res = await askHost(deps, androidSnapshotLoad, { serial, name }, context)
          return res.ok ? `Loaded snapshot "${res.name}" on ${serial}.` : `Failed to load snapshot "${name}" on ${serial}.`
        }
      }
    },
  }
}

function buildTool(deps: AndroidToolDeps): Tool<typeof buildInput> {
  return {
    name: 'android_build',
    group: group.name,
    description: 'Run Gradle builds, unit or instrumented tests, install and launch an app with crash collection, or read the latest build status.',
    input: buildInput,
    act: buildAct,
    async run(input, context) {
      const cwd = input.cwd ?? context.conversation.cwd
      if (input.action === 'status') {
        const status = await askHost(deps, androidBuildStatus, { cwd }, context)
        return status ? formatBuild(status) : `No build recorded for ${cwd}.`
      }
      const status = await askHost(
        deps,
        androidBuildRun,
        {
          cwd,
          action: input.action,
          task: input.task,
          module: input.module,
          variant: input.variant,
          serial: input.serial,
          packageName: input.packageName,
          activity: input.activity,
          args: input.args,
        },
        context,
      )
      return formatBuild(status)
    },
  }
}

function uiTool(deps: AndroidToolDeps): Tool<typeof uiInput> {
  return {
    name: 'android_ui',
    group: group.name,
    description: 'Inspect semantic UI trees (@eN refs), tap, fill, long press, swipe, scroll until text matches, send keys, wait for UI states, and take screenshots.',
    input: uiInput,
    act: uiAct,
    async run(input, context) {
      if (input.action === 'snapshot') {
        return formatSnapshot(await askHost(deps, androidUiSnapshot, { serial: input.serial }, context))
      }
      const result = await askHost(
        deps,
        androidUiAction,
        {
          serial: input.serial,
          action: input.action,
          ref: input.ref,
          x: input.x,
          y: input.y,
          x2: input.x2,
          y2: input.y2,
          text: input.text,
          clear: input.clear,
          direction: input.direction,
          match: input.match,
          maxScrolls: input.maxScrolls,
          key: input.key,
          mode: input.mode,
          timeoutMs: input.timeoutMs,
          durationMs: input.durationMs,
          annotate: input.annotate,
          maxWidth: input.maxWidth,
        },
        context,
      )
      if (input.action === 'screenshot') return formatScreenshot(input.serial, result, deps)
      return formatUiAction(input.action, result)
    },
  }
}

function appTool(deps: AndroidToolDeps): Tool<typeof appInput> {
  return {
    name: 'android_app',
    group: group.name,
    description: 'Install APKs, launch or stop apps, check foreground activity, open deep links, grant or revoke permissions, clear app data, and adjust device settings.',
    input: appInput,
    act: appAct,
    async run(input, context) {
      const result = await askHost(
        deps,
        androidAppAction,
        {
          serial: input.serial,
          action: input.action,
          apkPath: input.apkPath,
          packageName: input.packageName,
          activity: input.activity,
          uri: input.uri,
          grant: input.grant,
          revoke: input.revoke,
          settings: input.settings,
        },
        context,
      )
      return formatAppAction(input.action, result)
    },
  }
}

function logsTool(deps: AndroidToolDeps): Tool<typeof logsInput> {
  return {
    name: 'android_logs',
    group: group.name,
    description: 'Tail logcat output, fetch recent fatal/ANR/native crashes, or clear the logcat buffer.',
    input: logsInput,
    act: logsAct,
    async run(input, context) {
      if (input.action === 'clear') {
        const res = await askHost(deps, androidLogsClear, { serial: input.serial }, context)
        return res.ok ? `Cleared logcat on ${input.serial}.` : `Failed to clear logcat on ${input.serial}.`
      }
      const crashesOnly = input.action === 'crashes'
      const res = await askHost(
        deps,
        androidLogsTail,
        {
          serial: input.serial,
          limit: input.limit,
          packageName: input.packageName,
          tag: input.tag,
          level: input.level,
          crashesOnly,
          sinceLastAction: input.sinceLastAction,
        },
        context,
      )
      return crashesOnly ? formatCrashes(res.crashes) : formatLogTail(res.entries, res.crashes)
    },
  }
}

function androidTools(deps: AndroidToolDeps): Tool[] {
  return [deviceTool(deps), buildTool(deps), uiTool(deps), appTool(deps), logsTool(deps)]
}

export { androidTools, group, type AndroidToolDeps, type StoredImage }
