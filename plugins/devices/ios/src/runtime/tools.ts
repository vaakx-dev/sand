import type { Caller, Request as WireRequest } from '@sand/host-hub/contract'
import type { HostChannel } from '@sand/host-runtimes/contract'
import type { Act, Tool, ToolContext, ToolOutput } from '@sand/tools/contract'
import { z } from 'zod'
import {
  iosAppAction,
  iosBuildRun,
  iosBuildStatus,
  iosButtonSchema,
  iosDeviceBoot,
  iosDeviceCreate,
  iosDeviceErase,
  iosDeviceOpen,
  iosDevicesList,
  iosDeviceShutdown,
  iosEnv,
  iosLogLevelSchema,
  iosLogsClear,
  iosLogsTail,
  iosStatusBarSchema,
  iosUiAction,
  iosUiSnapshot,
  type IosAppActionResult,
  type IosBuildDiagnostic,
  type IosBuildStatus,
  type IosCrashReport,
  type IosEnv,
  type IosInventory,
  type IosLogEntry,
  type IosRuntime,
  type IosSimulator,
  type IosTestFailure,
  type IosUiActionResult,
  type IosUiNode,
  type IosUiSnapshot,
} from '../contract'

interface StoredImage {
  hash: string
  size: number
  mediaType: string
  width?: number
  height?: number
}

interface IosToolDeps {
  host: () => HostChannel | undefined
  putImage?: (bytes: Uint8Array, mediaType: string) => StoredImage | undefined
}

const MAX_DEVICE_TYPES_SHOWN = 20

const group = {
  name: 'ios',
  label: 'iOS Simulator',
  summary: 'Xcode Simulators, xcodebuild, semantic UI driving, app controls, and simulator logs',
  load: 'on-demand',
} as const

const deviceInput = z.object({
  action: z.enum(['env', 'list', 'boot', 'shutdown', 'erase', 'create', 'open']),
  refresh: z.boolean().optional(),
  udid: z.string().min(1).optional(),
  openApp: z.boolean().optional(),
  name: z.string().min(1).optional(),
  deviceType: z.string().min(1).optional(),
  runtime: z.string().min(1).optional(),
})

const buildInput = z.object({
  action: z.enum(['build', 'test', 'install_run', 'status']),
  cwd: z.string().min(1).optional(),
  scheme: z.string().min(1).optional(),
  workspace: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
  configuration: z.string().min(1).optional(),
  udid: z.string().min(1).optional(),
  bundleId: z.string().min(1).optional(),
  destination: z.string().min(1).optional(),
  args: z.array(z.string()).optional(),
})

const uiInput = z.object({
  udid: z.string().min(1),
  action: z.enum(['snapshot', 'tap', 'fill', 'swipe', 'scroll_until', 'button', 'wait', 'screenshot']),
  ref: z.string().min(1).optional(),
  x: z.number().nonnegative().optional(),
  y: z.number().nonnegative().optional(),
  x2: z.number().nonnegative().optional(),
  y2: z.number().nonnegative().optional(),
  text: z.string().optional(),
  direction: z.enum(['up', 'down', 'left', 'right']).optional(),
  match: z.string().min(1).optional(),
  maxScrolls: z.number().int().min(1).max(20).optional(),
  button: iosButtonSchema(z).optional(),
  mode: z.enum(['stable', 'present', 'absent']).optional(),
  timeoutMs: z.number().int().min(100).max(60_000).optional(),
  durationMs: z.number().int().min(50).max(5_000).optional(),
  annotate: z.boolean().optional(),
})

const appInput = z.object({
  udid: z.string().min(1),
  action: z.enum(['install', 'uninstall', 'launch', 'terminate', 'open_url', 'container']),
  appPath: z.string().min(1).optional(),
  bundleId: z.string().min(1).optional(),
  launchArgs: z.array(z.string()).optional(),
  url: z.string().min(1).optional(),
  container: z.enum(['app', 'data', 'groups']).optional(),
})

const simSettingsInput = z.object({
  udid: z.string().min(1),
  action: z.enum(['privacy', 'push', 'appearance', 'status_bar', 'location', 'clipboard']),
  bundleId: z.string().min(1).optional(),
  privacyAction: z.enum(['grant', 'revoke', 'reset']).optional(),
  service: z.string().min(1).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  appearance: z.enum(['light', 'dark']).optional(),
  statusBar: iosStatusBarSchema(z).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  clipboardMode: z.enum(['get', 'set']).optional(),
  text: z.string().optional(),
})

const logsInput = z.object({
  udid: z.string().min(1),
  action: z.enum(['tail', 'crashes', 'clear']),
  limit: z.number().int().min(1).max(1000).optional(),
  process: z.string().min(1).optional(),
  subsystem: z.string().min(1).optional(),
  level: iosLogLevelSchema(z).optional(),
  sinceLastAction: z.boolean().optional(),
})

function agentCaller(context: ToolContext): Caller {
  return { device: 'agent', kind: 'agent', actor: { id: context.conversation.id } }
}

function askHost<I, O>(deps: IosToolDeps, request: WireRequest<I, O>, input: I, context: ToolContext): Promise<O> {
  const channel = deps.host()
  if (!channel) throw new Error('iOS host service is unavailable.')
  return channel.ask(request, input, agentCaller(context))
}

function requireField<T>(value: T | undefined, field: string, action: string): T {
  if (value === undefined) throw new Error(`${action} requires ${field}.`)
  return value
}

function formatEnv(env: IosEnv) {
  const xcode = env.xcodePath ? `${env.xcodePath}${env.xcodeVersion ? ` (${env.xcodeVersion})` : ''}` : 'not found'
  const availableRuntimes = env.runtimes.filter(runtime => runtime.available).length
  const lines = [
    `Platform: ${env.platform} (${env.supported ? 'supported' : 'unsupported'})`,
    `Xcode: ${xcode}`,
    `simctl: ${env.simctl ?? 'not found'}`,
    `xcodebuild: ${env.xcodebuild ?? 'not found'}`,
    `UI driver: ${env.uiDriver}`,
    `idb: ${env.idb ?? 'not found'}`,
    `axe: ${env.axe ?? 'not found'}`,
    `Runtimes: ${availableRuntimes}/${env.runtimes.length} available`,
    `Device types: ${env.deviceTypes.length}`,
  ]
  if (env.diagnostics.length) {
    lines.push('Diagnostics:')
    for (const item of env.diagnostics) lines.push(`- ${item}`)
  }
  return lines.join('\n')
}

function formatSimulator(sim: IosSimulator) {
  const details = [
    sim.runtimeName ?? sim.runtime,
    sim.deviceType,
    sim.screen && `${sim.screen.width}x${sim.screen.height}`,
    !sim.available && 'unavailable',
  ].filter(Boolean)
  const suffix = details.length ? ` (${details.join(', ')})` : ''
  return `- ${sim.udid} [${sim.state}] ${sim.name}${suffix}`
}

function formatRuntime(runtime: IosRuntime) {
  const status = runtime.available ? '' : ', unavailable'
  return `- ${runtime.name} (${runtime.identifier}${status})`
}

function formatInventory(inventory: IosInventory) {
  const simulators = inventory.simulators.length ? inventory.simulators.map(formatSimulator).join('\n') : 'None'
  const runtimes = inventory.runtimes.length ? inventory.runtimes.map(formatRuntime).join('\n') : 'None'
  const sections = [`Simulators:\n${simulators}`, `Runtimes:\n${runtimes}`]
  if (inventory.deviceTypes.length) {
    const shown = inventory.deviceTypes.slice(0, MAX_DEVICE_TYPES_SHOWN).map(dt => `- ${dt.name} (${dt.identifier})`)
    const remaining = inventory.deviceTypes.length - shown.length
    if (remaining > 0) shown.push(`... and ${remaining} more`)
    sections.push(`Device types:\n${shown.join('\n')}`)
  }
  return sections.join('\n\n')
}

function formatCrash(crash: IosCrashReport) {
  const target = [crash.process, crash.bundleId].filter(Boolean).join(' / ')
  const tag = crash.exception ? `[${crash.exception}]` : '[CRASH]'
  const header = `${tag} ${target ? `${target} ` : ''}${crash.ts} (${crash.file}): ${crash.summary}`
  if (!crash.stack.length) return header
  return `${header}\n${crash.stack.map(frame => `  ${frame}`).join('\n')}`
}

function formatDiagnostic({ file, line, col, severity, source, message }: IosBuildDiagnostic) {
  const location = file ? [file, line, col].filter(part => part !== undefined).join(':') : source
  return `${location} [${severity}] ${message}`
}

function formatTestFailure({ suite, test, file, line, message }: IosTestFailure) {
  const name = suite ? `${suite}.${test}` : test
  const location = file ? ` (${[file, line].filter(part => part !== undefined).join(':')})` : ''
  return `${name}${location}: ${message}`
}

function formatBuild(status: IosBuildStatus) {
  const target = status.scheme ?? status.projectPath ?? 'project'
  const duration = status.durationMs !== undefined ? ` in ${(status.durationMs / 1000).toFixed(1)}s` : ''
  const lines = [`Build ${target}: ${status.phase}${duration} (${status.cwd})`]
  if (status.summary) lines.push(status.summary)
  if (status.appPath) lines.push(`App: ${status.appPath}`)
  if (status.bundleId) lines.push(`Bundle: ${status.bundleId}`)
  if (status.diagnostics.length) {
    lines.push(`Diagnostics (${status.diagnostics.length}):`)
    for (const diagnostic of status.diagnostics) lines.push(formatDiagnostic(diagnostic))
  }
  if (status.testFailures?.length) {
    lines.push(`Test failures (${status.testFailures.length}):`)
    for (const failure of status.testFailures) lines.push(formatTestFailure(failure))
  }
  if (status.crashes?.length) {
    lines.push(`Crashes (${status.crashes.length}):`)
    for (const crash of status.crashes) lines.push(formatCrash(crash))
  }
  return lines.join('\n')
}

function nodeFlags(node: IosUiNode) {
  const flags: string[] = []
  if (node.focused) flags.push('focused')
  if (node.enabled === false) flags.push('disabled')
  return flags
}

function formatNode(node: IosUiNode) {
  const parts = [node.ref, node.role]
  if (node.label) parts.push(JSON.stringify(node.label))
  if (node.title && node.title !== node.label) parts.push(`title=${JSON.stringify(node.title)}`)
  if (node.value) parts.push(`value=${JSON.stringify(node.value)}`)
  if (node.identifier) parts.push(`id=${node.identifier}`)
  const flags = nodeFlags(node)
  if (flags.length) parts.push(`[${flags.join(',')}]`)
  const { x, y, width, height } = node.bounds
  parts.push(`(${x},${y} ${width}x${height})`)
  return parts.join(' ')
}

function formatSnapshot(snapshot: IosUiSnapshot) {
  const header = `Screen ${snapshot.width}x${snapshot.height} [${snapshot.driver}]${snapshot.sparse ? ' [sparse: true]' : ''}`
  const lines = [header]
  if (snapshot.hint) lines.push(`Hint: ${snapshot.hint}`)
  if (!snapshot.nodes.length) {
    lines.push('No interactive nodes.')
    return lines.join('\n')
  }
  for (const node of snapshot.nodes) lines.push(formatNode(node))
  return lines.join('\n')
}

function formatScreenshot(udid: string, result: IosUiActionResult, deps: IosToolDeps): ToolOutput {
  const header = result.width && result.height ? `Screenshot ${result.width}x${result.height}` : 'Screenshot captured'
  const lines = [header]
  if (result.detail) lines.push(result.detail)
  if (result.snapshot) lines.push(formatSnapshot(result.snapshot))
  const text = lines.join('\n')
  if (!result.imageBase64) return text
  const mimeType = result.mimeType ?? 'image/png'
  const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png'
  const stored = deps.putImage?.(Buffer.from(result.imageBase64, 'base64'), mimeType)
  if (!stored) return `${text}\nImage bytes returned without media store.`
  return [
    { type: 'text', text },
    {
      ...stored,
      type: 'image',
      mediaType: mimeType,
      name: `${udid}.${ext}`,
      ...(result.width !== undefined && { width: result.width }),
      ...(result.height !== undefined && { height: result.height }),
    },
  ]
}

function formatUiAction(action: string, result: IosUiActionResult) {
  const lines = [`${result.ok ? 'OK' : 'Failed'}: ${action}${result.detail ? ` (${result.detail})` : ''}`]
  if (result.matched) lines.push(`Matched: ${formatNode(result.matched)}`)
  if (result.snapshot) lines.push(formatSnapshot(result.snapshot))
  return lines.join('\n')
}

function formatAppAction(action: string, result: IosAppActionResult) {
  const lines: string[] = []
  if (result.pid !== undefined) lines.push(`PID: ${result.pid}`)
  if (result.path) lines.push(`Path: ${result.path}`)
  if (result.text !== undefined) lines.push(`Clipboard: ${result.text}`)
  if (!lines.length || !result.ok || result.detail) {
    lines.push(`${result.ok ? 'OK' : 'Failed'}: ${action}${result.detail ? ` (${result.detail})` : ''}`)
  }
  return lines.join('\n')
}

function formatLogEntry(entry: IosLogEntry) {
  const scope = [entry.subsystem, entry.category].filter(Boolean).join('/')
  const origin = scope ? `${entry.process}[${entry.pid}] (${scope})` : `${entry.process}[${entry.pid}]`
  return `${entry.ts} ${entry.level.toUpperCase()} ${origin}: ${entry.message}`
}

function formatCrashes(crashes: IosCrashReport[]) {
  if (!crashes.length) return 'No crashes found.'
  return `Crashes (${crashes.length}):\n${crashes.map(formatCrash).join('\n')}`
}

function formatLogTail(entries: IosLogEntry[], crashes: IosCrashReport[]) {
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
  return { effect: action === 'container' ? 'read' : 'run' }
}

function simSettingsAct({ action, clipboardMode }: z.output<typeof simSettingsInput>): Act {
  return { effect: action === 'clipboard' && clipboardMode === 'get' ? 'read' : 'run' }
}

function logsAct({ action }: z.output<typeof logsInput>): Act {
  return { effect: action === 'clear' ? 'run' : 'read' }
}

function deviceTool(deps: IosToolDeps): Tool<typeof deviceInput> {
  return {
    name: 'ios_device',
    group: group.name,
    description: 'Check Xcode and Simulator environment, list simulators and runtimes, boot, shut down, erase, create, or open Simulator.',
    input: deviceInput,
    act: deviceAct,
    async run(input, context) {
      switch (input.action) {
        case 'env':
          return formatEnv(await askHost(deps, iosEnv, { refresh: input.refresh }, context))
        case 'list':
          return formatInventory(await askHost(deps, iosDevicesList, {}, context))
        case 'boot': {
          const udid = requireField(input.udid, 'udid', input.action)
          const res = await askHost(deps, iosDeviceBoot, { udid, openApp: input.openApp }, context)
          return `Booted ${res.name} (${res.udid}) [${res.state}].`
        }
        case 'shutdown': {
          const udid = requireField(input.udid, 'udid', input.action)
          const res = await askHost(deps, iosDeviceShutdown, { udid }, context)
          return res.ok ? `Shut down ${udid}.` : `Failed to shut down ${udid}.`
        }
        case 'erase': {
          const udid = requireField(input.udid, 'udid', input.action)
          const res = await askHost(deps, iosDeviceErase, { udid }, context)
          return res.ok ? `Erased ${udid}.` : `Failed to erase ${udid}.`
        }
        case 'create': {
          const name = requireField(input.name, 'name', input.action)
          const deviceType = requireField(input.deviceType, 'deviceType', input.action)
          const runtime = requireField(input.runtime, 'runtime', input.action)
          const sim = await askHost(deps, iosDeviceCreate, { name, deviceType, runtime }, context)
          return `Created ${sim.name} (${sim.udid}) [${sim.state}].`
        }
        case 'open': {
          const res = await askHost(deps, iosDeviceOpen, { udid: input.udid }, context)
          return res.ok ? `Opened Simulator${input.udid ? ` for ${input.udid}` : ''}.` : 'Failed to open Simulator.'
        }
      }
    },
  }
}

function buildTool(deps: IosToolDeps): Tool<typeof buildInput> {
  return {
    name: 'ios_build',
    group: group.name,
    description: 'Run xcodebuild builds, XCTest suites, install and launch an app with crash collection, or read the latest build status.',
    input: buildInput,
    act: buildAct,
    async run(input, context) {
      const cwd = input.cwd ?? context.conversation.cwd
      if (input.action === 'status') {
        const status = await askHost(deps, iosBuildStatus, { cwd }, context)
        return status ? formatBuild(status) : `No build recorded for ${cwd}.`
      }
      const status = await askHost(
        deps,
        iosBuildRun,
        {
          cwd,
          action: input.action,
          scheme: input.scheme,
          workspace: input.workspace,
          project: input.project,
          configuration: input.configuration,
          udid: input.udid,
          bundleId: input.bundleId,
          destination: input.destination,
          args: input.args,
        },
        context,
      )
      return formatBuild(status)
    },
  }
}

function uiTool(deps: IosToolDeps): Tool<typeof uiInput> {
  return {
    name: 'ios_ui',
    group: group.name,
    description: 'Inspect semantic UI trees (@eN refs), tap, fill, swipe, scroll until text matches, press hardware buttons, wait for UI states, and take screenshots.',
    input: uiInput,
    act: uiAct,
    async run(input, context) {
      if (input.action === 'snapshot') {
        return formatSnapshot(await askHost(deps, iosUiSnapshot, { udid: input.udid }, context))
      }
      const result = await askHost(
        deps,
        iosUiAction,
        {
          udid: input.udid,
          action: input.action,
          ref: input.ref,
          x: input.x,
          y: input.y,
          x2: input.x2,
          y2: input.y2,
          text: input.text,
          direction: input.direction,
          match: input.match,
          maxScrolls: input.maxScrolls,
          button: input.button,
          mode: input.mode,
          timeoutMs: input.timeoutMs,
          durationMs: input.durationMs,
          annotate: input.annotate,
        },
        context,
      )
      if (input.action === 'screenshot') return formatScreenshot(input.udid, result, deps)
      return formatUiAction(input.action, result)
    },
  }
}

function appTool(deps: IosToolDeps): Tool<typeof appInput> {
  return {
    name: 'ios_app',
    group: group.name,
    description: 'Install or uninstall apps, launch or terminate, open URLs, or inspect app containers.',
    input: appInput,
    act: appAct,
    async run(input, context) {
      const result = await askHost(
        deps,
        iosAppAction,
        {
          udid: input.udid,
          action: input.action,
          appPath: input.appPath,
          bundleId: input.bundleId,
          launchArgs: input.launchArgs,
          url: input.url,
          container: input.container,
        },
        context,
      )
      return formatAppAction(input.action, result)
    },
  }
}

function simSettingsTool(deps: IosToolDeps): Tool<typeof simSettingsInput> {
  return {
    name: 'ios_sim_settings',
    group: group.name,
    description: 'Manage simulator privacy permissions, send simulated push notifications, change light/dark appearance, override the status bar, mock GPS location, or read and write the clipboard.',
    input: simSettingsInput,
    act: simSettingsAct,
    async run(input, context) {
      const result = await askHost(
        deps,
        iosAppAction,
        {
          udid: input.udid,
          action: input.action,
          bundleId: input.bundleId,
          privacyAction: input.privacyAction,
          service: input.service,
          payload: input.payload,
          appearance: input.appearance,
          statusBar: input.statusBar,
          lat: input.lat,
          lon: input.lon,
          clipboardMode: input.clipboardMode,
          text: input.text,
        },
        context,
      )
      return formatAppAction(input.action, result)
    },
  }
}

function logsTool(deps: IosToolDeps): Tool<typeof logsInput> {
  return {
    name: 'ios_logs',
    group: group.name,
    description: 'Tail unified simulator logs, fetch recent .ips/.crash reports, or clear the log buffer.',
    input: logsInput,
    act: logsAct,
    async run(input, context) {
      if (input.action === 'clear') {
        const res = await askHost(deps, iosLogsClear, { udid: input.udid }, context)
        return res.ok ? `Cleared simulator logs on ${input.udid}.` : `Failed to clear simulator logs on ${input.udid}.`
      }
      const crashesOnly = input.action === 'crashes'
      const res = await askHost(
        deps,
        iosLogsTail,
        {
          udid: input.udid,
          limit: input.limit,
          process: input.process,
          subsystem: input.subsystem,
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

function iosTools(deps: IosToolDeps): Tool[] {
  return [deviceTool(deps), buildTool(deps), uiTool(deps), appTool(deps), simSettingsTool(deps), logsTool(deps)]
}

export { group, iosTools, type IosToolDeps, type StoredImage }
