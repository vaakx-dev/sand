import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { z } from 'zod'

type IosSimulatorState = 'booted' | 'shutdown' | 'booting' | 'shutting_down' | 'creating'

type IosUiDriverKind = 'idb' | 'axe' | 'simctl' | 'none'

type IosButton = 'home' | 'lock' | 'shake' | 'rotate_left' | 'rotate_right' | 'siri' | 'screenshot'

type IosKey = 'enter' | 'delete' | 'tab' | 'escape' | 'up' | 'down' | 'left' | 'right'

type IosBuildPhase = 'idle' | 'building' | 'testing' | 'installing' | 'failed' | 'succeeded'

type IosDiagnosticSeverity = 'error' | 'warning'

type IosDiagnosticSource = 'swift' | 'objc' | 'xcodebuild' | 'xctest' | 'spm'

type IosLogLevel = 'debug' | 'info' | 'default' | 'error' | 'fault'

type IosPrivacyAction = 'grant' | 'revoke' | 'reset'

type IosAppearance = 'light' | 'dark'

interface IosScreenSize {
  width: number
  height: number
}

interface IosRuntime {
  identifier: string
  name: string
  version: string
  available: boolean
}

interface IosDeviceType {
  identifier: string
  name: string
  productFamily?: string
}

interface IosSimulator {
  udid: string
  name: string
  runtime: string
  runtimeName?: string
  deviceType?: string
  state: IosSimulatorState
  available: boolean
  screen?: IosScreenSize
}

interface IosEnv {
  platform: NodeJS.Platform
  supported: boolean
  xcodePath?: string
  xcodeVersion?: string
  simctl?: string
  xcodebuild?: string
  idb?: string
  axe?: string
  uiDriver: IosUiDriverKind
  runtimes: IosRuntime[]
  deviceTypes: IosDeviceType[]
  diagnostics: string[]
}

interface IosInventory {
  simulators: IosSimulator[]
  runtimes: IosRuntime[]
  deviceTypes: IosDeviceType[]
}

interface IosStreamSession {
  udid: string
  wsUrls: string[]
  frameUrls: string[]
  width: number
  height: number
  codec: 'jpeg' | 'png'
  expiresAt: number
}

interface IosBuildDiagnostic {
  file?: string
  line?: number
  col?: number
  severity: IosDiagnosticSeverity
  message: string
  source: IosDiagnosticSource
}

interface IosTestFailure {
  suite?: string
  test: string
  file?: string
  line?: number
  message: string
}

interface IosBuildStatus {
  id: string
  cwd: string
  scheme?: string
  projectPath?: string
  phase: IosBuildPhase
  startedAt: number
  finishedAt?: number
  durationMs?: number
  diagnostics: IosBuildDiagnostic[]
  testFailures?: IosTestFailure[]
  summary?: string
  appPath?: string
  bundleId?: string
  crashes?: IosCrashReport[]
}

interface IosUiBounds {
  x: number
  y: number
  width: number
  height: number
}

interface IosUiNode {
  ref: string
  role: string
  label?: string
  title?: string
  value?: string
  identifier?: string
  enabled?: boolean
  focused?: boolean
  bounds: IosUiBounds
}

interface IosUiSnapshot {
  udid: string
  width: number
  height: number
  driver: IosUiDriverKind
  nodes: IosUiNode[]
  sparse: boolean
  hint?: string
  capturedAt: number
}

interface IosUiActionResult {
  ok: boolean
  detail?: string
  snapshot?: IosUiSnapshot
  matched?: IosUiNode
  imageBase64?: string
  mimeType?: string
  width?: number
  height?: number
}

interface IosAppActionResult {
  ok: boolean
  detail?: string
  pid?: number
  path?: string
  text?: string
}

interface IosLogEntry {
  seq: number
  ts: string
  pid: number
  level: IosLogLevel
  process: string
  subsystem?: string
  category?: string
  message: string
}

interface IosCrashReport {
  id: string
  file: string
  ts: string
  process?: string
  bundleId?: string
  exception?: string
  summary: string
  stack: string[]
}

interface IosLogsBatch {
  udid: string
  entries: IosLogEntry[]
  crashes: IosCrashReport[]
}

const iosButtonSchema = schema(z => z.enum(['home', 'lock', 'shake', 'rotate_left', 'rotate_right', 'siri', 'screenshot']))

const iosKeySchema = schema(z => z.enum(['enter', 'delete', 'tab', 'escape', 'up', 'down', 'left', 'right']))

const iosLogLevelSchema = schema(z => z.enum(['debug', 'info', 'default', 'error', 'fault']))

const iosControlActionSchema = schema(z =>
  z.discriminatedUnion('type', [
    z.object({
      type: z.literal('tap'),
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      width: z.number().positive(),
      height: z.number().positive(),
    }),
    z.object({
      type: z.literal('touch'),
      action: z.enum(['down', 'move', 'up']),
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      width: z.number().positive(),
      height: z.number().positive(),
    }),
    z.object({
      type: z.literal('swipe'),
      x1: z.number().nonnegative(),
      y1: z.number().nonnegative(),
      x2: z.number().nonnegative(),
      y2: z.number().nonnegative(),
      width: z.number().positive(),
      height: z.number().positive(),
      durationMs: z.number().int().positive().max(10_000).optional(),
    }),
    z.object({
      type: z.literal('scroll'),
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      width: z.number().positive(),
      height: z.number().positive(),
      dx: z.number(),
      dy: z.number(),
    }),
    z.object({
      type: z.literal('text'),
      text: z.string(),
    }),
    z.object({
      type: z.literal('key'),
      key: iosKeySchema(z),
    }),
    z.object({
      type: z.literal('button'),
      button: iosButtonSchema(z),
    }),
  ]),
)

type IosControlAction = z.output<ReturnType<typeof iosControlActionSchema>>

const iosStatusBarSchema = schema(z =>
  z.object({
    clear: z.boolean().optional(),
    time: z.string().min(1).optional(),
    dataNetwork: z.enum(['hide', 'wifi', '3g', '4g', 'lte', 'lte-a', 'lte+', '5g', '5g+', '5g-uwb', '5g-uc']).optional(),
    wifiMode: z.enum(['searching', 'failed', 'active']).optional(),
    wifiBars: z.number().int().min(0).max(3).optional(),
    cellularMode: z.enum(['notSupported', 'searching', 'failed', 'active']).optional(),
    cellularBars: z.number().int().min(0).max(4).optional(),
    operatorName: z.string().optional(),
    batteryState: z.enum(['charging', 'charged', 'discharging']).optional(),
    batteryLevel: z.number().int().min(0).max(100).optional(),
  }),
)

type IosStatusBar = z.output<ReturnType<typeof iosStatusBarSchema>>

const iosEnv = request('ios.env', {
  input: z => z.object({ refresh: z.boolean().optional() }),
  output: type<IosEnv>(),
  callers: 'any',
})

const iosDevicesList = request('ios.devices.list', {
  input: z => z.object({}),
  output: type<IosInventory>(),
  callers: 'any',
})

const iosDeviceBoot = request('ios.device.boot', {
  input: z => z.object({ udid: z.string().min(1), openApp: z.boolean().optional() }),
  output: type<{ udid: string; name: string; state: IosSimulatorState }>(),
  callers: 'any',
  waitMs: 120_000,
})

const iosDeviceShutdown = request('ios.device.shutdown', {
  input: z => z.object({ udid: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const iosDeviceErase = request('ios.device.erase', {
  input: z => z.object({ udid: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
  waitMs: 60_000,
})

const iosDeviceCreate = request('ios.device.create', {
  input: z =>
    z.object({
      name: z.string().min(1),
      deviceType: z.string().min(1),
      runtime: z.string().min(1),
    }),
  output: type<IosSimulator>(),
  callers: 'any',
})

const iosDeviceOpen = request('ios.device.open', {
  input: z => z.object({ udid: z.string().min(1).optional() }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const iosStreamStart = request('ios.stream.start', {
  input: z =>
    z.object({
      udid: z.string().min(1),
      maxFps: z.number().int().min(1).max(30).optional(),
      format: z.enum(['jpeg', 'png']).optional(),
    }),
  output: type<IosStreamSession>(),
  callers: 'any',
  waitMs: 30_000,
})

const iosStreamStop = request('ios.stream.stop', {
  input: z => z.object({ udid: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const iosControl = request('ios.control', {
  input: z => z.object({ udid: z.string().min(1), action: iosControlActionSchema(z) }),
  output: type<{ ok: boolean; warning?: string; imageBase64?: string; mimeType?: string }>(),
  callers: 'any',
})

const iosBuildRun = request('ios.build.run', {
  input: z =>
    z.object({
      cwd: z.string().min(1),
      action: z.enum(['build', 'test', 'install_run']),
      scheme: z.string().min(1).optional(),
      workspace: z.string().min(1).optional(),
      project: z.string().min(1).optional(),
      configuration: z.string().min(1).optional(),
      udid: z.string().min(1).optional(),
      bundleId: z.string().min(1).optional(),
      destination: z.string().min(1).optional(),
      args: z.array(z.string()).optional(),
    }),
  output: type<IosBuildStatus>(),
  callers: 'any',
  waitMs: 600_000,
})

const iosBuildStatus = request('ios.build.status', {
  input: z => z.object({ cwd: z.string().min(1).optional() }),
  output: type<IosBuildStatus | undefined>(),
  callers: 'any',
})

const iosUiSnapshot = request('ios.ui.snapshot', {
  input: z => z.object({ udid: z.string().min(1) }),
  output: type<IosUiSnapshot>(),
  callers: 'any',
})

const iosUiAction = request('ios.ui.action', {
  input: z =>
    z.object({
      udid: z.string().min(1),
      action: z.enum(['tap', 'fill', 'swipe', 'scroll_until', 'button', 'wait', 'screenshot']),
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
    }),
  output: type<IosUiActionResult>(),
  callers: 'any',
  waitMs: 90_000,
})

const iosAppAction = request('ios.app.action', {
  input: z =>
    z.object({
      udid: z.string().min(1),
      action: z.enum([
        'install',
        'uninstall',
        'launch',
        'terminate',
        'open_url',
        'privacy',
        'push',
        'appearance',
        'status_bar',
        'location',
        'clipboard',
        'container',
      ]),
      appPath: z.string().min(1).optional(),
      bundleId: z.string().min(1).optional(),
      launchArgs: z.array(z.string()).optional(),
      url: z.string().min(1).optional(),
      privacyAction: z.enum(['grant', 'revoke', 'reset']).optional(),
      service: z.string().min(1).optional(),
      payload: z.record(z.string(), z.unknown()).optional(),
      appearance: z.enum(['light', 'dark']).optional(),
      statusBar: iosStatusBarSchema(z).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lon: z.number().min(-180).max(180).optional(),
      clipboardMode: z.enum(['get', 'set']).optional(),
      text: z.string().optional(),
      container: z.enum(['app', 'data', 'groups']).optional(),
    }),
  output: type<IosAppActionResult>(),
  callers: 'any',
  waitMs: 120_000,
})

const iosLogsTail = request('ios.logs.tail', {
  input: z =>
    z.object({
      udid: z.string().min(1),
      limit: z.number().int().min(1).max(1000).optional(),
      process: z.string().min(1).optional(),
      subsystem: z.string().min(1).optional(),
      level: iosLogLevelSchema(z).optional(),
      crashesOnly: z.boolean().optional(),
      sinceLastAction: z.boolean().optional(),
    }),
  output: type<{ entries: IosLogEntry[]; crashes: IosCrashReport[] }>(),
  callers: 'any',
})

const iosLogsClear = request('ios.logs.clear', {
  input: z => z.object({ udid: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const iosLogsSubscribe = request('ios.logs.subscribe', {
  input: z =>
    z.object({
      udid: z.string().min(1),
      active: z.boolean(),
      process: z.string().min(1).optional(),
      subsystem: z.string().min(1).optional(),
      level: iosLogLevelSchema(z).optional(),
    }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const iosDevicesChange = wireEvent<IosInventory>('ios.devices.change')

const iosBuildChange = wireEvent<IosBuildStatus>('ios.build.change')

const iosLogBatch = wireEvent<IosLogsBatch>('ios.log.batch')

export {
  iosAppAction,
  iosBuildChange,
  iosBuildRun,
  iosBuildStatus,
  iosButtonSchema,
  iosControl,
  iosControlActionSchema,
  iosDeviceBoot,
  iosDeviceCreate,
  iosDeviceErase,
  iosDeviceOpen,
  iosDevicesChange,
  iosDevicesList,
  iosDeviceShutdown,
  iosEnv,
  iosKeySchema,
  iosLogBatch,
  iosLogLevelSchema,
  iosLogsClear,
  iosLogsSubscribe,
  iosLogsTail,
  iosStatusBarSchema,
  iosStreamStart,
  iosStreamStop,
  iosUiAction,
  iosUiSnapshot,
  type IosAppActionResult,
  type IosAppearance,
  type IosBuildDiagnostic,
  type IosBuildPhase,
  type IosBuildStatus,
  type IosButton,
  type IosControlAction,
  type IosCrashReport,
  type IosDeviceType,
  type IosDiagnosticSeverity,
  type IosDiagnosticSource,
  type IosEnv,
  type IosInventory,
  type IosKey,
  type IosLogEntry,
  type IosLogLevel,
  type IosLogsBatch,
  type IosPrivacyAction,
  type IosRuntime,
  type IosScreenSize,
  type IosSimulator,
  type IosSimulatorState,
  type IosStatusBar,
  type IosStreamSession,
  type IosTestFailure,
  type IosUiActionResult,
  type IosUiBounds,
  type IosUiDriverKind,
  type IosUiNode,
  type IosUiSnapshot,
}
