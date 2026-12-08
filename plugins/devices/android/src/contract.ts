import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import type { z } from 'zod'

type AndroidDeviceKind = 'emulator' | 'usb' | 'wireless'

type AndroidDeviceState = 'online' | 'offline' | 'unauthorized' | 'booting'

type AndroidKey =
  | 'back'
  | 'home'
  | 'recents'
  | 'power'
  | 'volume_up'
  | 'volume_down'
  | 'enter'
  | 'delete'
  | 'tab'
  | 'escape'
  | 'rotate'

type BuildPhase = 'idle' | 'building' | 'testing' | 'installing' | 'failed' | 'succeeded'

type DiagnosticSeverity = 'error' | 'warning'

type DiagnosticSource = 'kotlin' | 'java' | 'xml' | 'gradle'

type LogLevel = 'V' | 'D' | 'I' | 'W' | 'E' | 'F'

type CrashKind = 'fatal' | 'anr' | 'native'

interface ScreenSize {
  width: number
  height: number
}

interface AndroidDevice {
  serial: string
  model?: string
  avd?: string
  api?: number
  kind: AndroidDeviceKind
  state: AndroidDeviceState
  screen?: ScreenSize
}

interface AndroidAvd {
  name: string
  target?: string
  api?: number
  abi?: string
  device?: string
  runningSerial?: string
}

interface AccelCheck {
  ok: boolean
  detail: string
  guidance?: string
}

interface AndroidEnv {
  sdkRoot?: string
  adb?: string
  emulator?: string
  avdmanager?: string
  javaHome?: string
  accel: AccelCheck
  scrcpyCached: boolean
}

interface DevicesInventory {
  devices: AndroidDevice[]
  avds: AndroidAvd[]
}

interface StreamSession {
  serial: string
  wsUrls: string[]
  frameUrls: string[]
  width: number
  height: number
  codec: 'h264'
  expiresAt: number
}

interface BuildDiagnostic {
  file?: string
  line?: number
  col?: number
  severity: DiagnosticSeverity
  message: string
  source: DiagnosticSource
}

interface BuildStatus {
  id: string
  cwd: string
  task: string
  phase: BuildPhase
  startedAt: number
  finishedAt?: number
  durationMs?: number
  diagnostics: BuildDiagnostic[]
  summary?: string
  apkPath?: string
  packageName?: string
  crashes?: CrashReport[]
}

interface UiBounds {
  left: number
  top: number
  right: number
  bottom: number
}

interface UiNode {
  ref: string
  role: string
  text?: string
  contentDesc?: string
  resourceId?: string
  className?: string
  clickable?: boolean
  editable?: boolean
  scrollable?: boolean
  checked?: boolean
  enabled?: boolean
  focused?: boolean
  bounds: UiBounds
}

interface UiSnapshot {
  serial: string
  width: number
  height: number
  packageName?: string
  activity?: string
  nodes: UiNode[]
  sparse: boolean
  capturedAt: number
}

interface UiActionResult {
  ok: boolean
  detail?: string
  snapshot?: UiSnapshot
  matched?: UiNode
  imageBase64?: string
  mimeType?: string
  width?: number
  height?: number
}

interface ForegroundApp {
  packageName?: string
  activity?: string
}

interface AppActionResult {
  ok: boolean
  detail?: string
  foreground?: ForegroundApp
}

interface LogEntry {
  seq: number
  ts: string
  pid: number
  tid: number
  level: LogLevel
  tag: string
  message: string
  packageName?: string
}

interface CrashReport {
  id: string
  ts: string
  kind: CrashKind
  packageName?: string
  pid?: number
  summary: string
  stack: string[]
}

interface LogsBatch {
  serial: string
  entries: LogEntry[]
  crashes: CrashReport[]
}

const androidKeySchema = schema(z =>
  z.enum(['back', 'home', 'recents', 'power', 'volume_up', 'volume_down', 'enter', 'delete', 'tab', 'escape', 'rotate']),
)

const logLevelSchema = schema(z => z.enum(['V', 'D', 'I', 'W', 'E', 'F']))

const controlActionSchema = schema(z =>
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
      pointerId: z.number().int().nonnegative().optional(),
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
      key: androidKeySchema(z),
    }),
  ]),
)

type ControlAction = z.output<ReturnType<typeof controlActionSchema>>

const deviceSettingsSchema = schema(z =>
  z.object({
    darkMode: z.boolean().optional(),
    fontScale: z.number().min(0.5).max(3).optional(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    gps: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).optional(),
    airplane: z.boolean().optional(),
    wifi: z.boolean().optional(),
    mobileData: z.boolean().optional(),
  }),
)

type DeviceSettings = z.output<ReturnType<typeof deviceSettingsSchema>>

const androidEnv = request('android.env', {
  input: z => z.object({ refresh: z.boolean().optional() }),
  output: type<AndroidEnv>(),
  callers: 'any',
})

const androidDevicesList = request('android.devices.list', {
  input: z => z.object({}),
  output: type<DevicesInventory>(),
  callers: 'any',
})

const androidDeviceBoot = request('android.device.boot', {
  input: z =>
    z.object({
      avd: z.string().min(1),
      snapshot: z.string().min(1).optional(),
      wipeData: z.boolean().optional(),
      headless: z.boolean().optional(),
    }),
  output: type<{ serial: string; avd: string }>(),
  callers: 'any',
  waitMs: 180_000,
})

const androidDeviceStop = request('android.device.stop', {
  input: z => z.object({ serial: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const androidDeviceConnect = request('android.device.connect', {
  input: z => z.object({ address: z.string().min(1) }),
  output: type<{ serial: string; message: string }>(),
  callers: 'any',
})

const androidSnapshotSave = request('android.snapshot.save', {
  input: z => z.object({ serial: z.string().min(1), name: z.string().min(1) }),
  output: type<{ ok: boolean; name: string }>(),
  callers: 'any',
})

const androidSnapshotLoad = request('android.snapshot.load', {
  input: z => z.object({ serial: z.string().min(1), name: z.string().min(1) }),
  output: type<{ ok: boolean; name: string }>(),
  callers: 'any',
})

const androidStreamStart = request('android.stream.start', {
  input: z =>
    z.object({
      serial: z.string().min(1),
      maxSize: z.number().int().min(320).max(2560).optional(),
      maxFps: z.number().int().min(5).max(60).optional(),
      bitrate: z.number().int().min(200_000).max(20_000_000).optional(),
    }),
  output: type<StreamSession>(),
  callers: 'any',
  waitMs: 60_000,
})

const androidStreamStop = request('android.stream.stop', {
  input: z => z.object({ serial: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const androidControl = request('android.control', {
  input: z => z.object({ serial: z.string().min(1), action: controlActionSchema(z) }),
  output: type<{ ok: boolean; warning?: string }>(),
  callers: 'any',
})

const androidBuildRun = request('android.build.run', {
  input: z =>
    z.object({
      cwd: z.string().min(1),
      action: z.enum(['build', 'test', 'install_run']),
      task: z.string().min(1).optional(),
      module: z.string().min(1).optional(),
      variant: z.string().min(1).optional(),
      serial: z.string().min(1).optional(),
      packageName: z.string().min(1).optional(),
      activity: z.string().min(1).optional(),
      args: z.array(z.string()).optional(),
    }),
  output: type<BuildStatus>(),
  callers: 'any',
  waitMs: 600_000,
})

const androidBuildStatus = request('android.build.status', {
  input: z => z.object({ cwd: z.string().min(1).optional() }),
  output: type<BuildStatus | undefined>(),
  callers: 'any',
})

const androidUiSnapshot = request('android.ui.snapshot', {
  input: z => z.object({ serial: z.string().min(1) }),
  output: type<UiSnapshot>(),
  callers: 'any',
})

const androidUiAction = request('android.ui.action', {
  input: z =>
    z.object({
      serial: z.string().min(1),
      action: z.enum(['tap', 'fill', 'long_press', 'swipe', 'scroll_until', 'key', 'wait', 'screenshot']),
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
    }),
  output: type<UiActionResult>(),
  callers: 'any',
  waitMs: 90_000,
})

const androidAppAction = request('android.app.action', {
  input: z =>
    z.object({
      serial: z.string().min(1),
      action: z.enum(['install', 'launch', 'stop', 'foreground', 'deep_link', 'permissions', 'clear_data', 'device_settings']),
      apkPath: z.string().min(1).optional(),
      packageName: z.string().min(1).optional(),
      activity: z.string().min(1).optional(),
      uri: z.string().min(1).optional(),
      grant: z.array(z.string().min(1)).optional(),
      revoke: z.array(z.string().min(1)).optional(),
      settings: deviceSettingsSchema(z).optional(),
    }),
  output: type<AppActionResult>(),
  callers: 'any',
  waitMs: 120_000,
})

const androidLogsTail = request('android.logs.tail', {
  input: z =>
    z.object({
      serial: z.string().min(1),
      limit: z.number().int().min(1).max(1000).optional(),
      packageName: z.string().min(1).optional(),
      tag: z.string().min(1).optional(),
      level: logLevelSchema(z).optional(),
      crashesOnly: z.boolean().optional(),
      sinceLastAction: z.boolean().optional(),
    }),
  output: type<{ entries: LogEntry[]; crashes: CrashReport[] }>(),
  callers: 'any',
})

const androidLogsClear = request('android.logs.clear', {
  input: z => z.object({ serial: z.string().min(1) }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const androidLogsSubscribe = request('android.logs.subscribe', {
  input: z =>
    z.object({
      serial: z.string().min(1),
      active: z.boolean(),
      packageName: z.string().min(1).optional(),
      level: logLevelSchema(z).optional(),
    }),
  output: type<{ ok: boolean }>(),
  callers: 'any',
})

const androidDevicesChange = wireEvent<DevicesInventory>('android.devices.change')

const androidBuildChange = wireEvent<BuildStatus>('android.build.change')

const androidLogBatch = wireEvent<LogsBatch>('android.log.batch')

export {
  androidAppAction,
  androidBuildChange,
  androidBuildRun,
  androidBuildStatus,
  androidControl,
  androidDeviceBoot,
  androidDeviceConnect,
  androidDeviceStop,
  androidDevicesChange,
  androidDevicesList,
  androidEnv,
  androidKeySchema,
  androidLogBatch,
  androidLogsClear,
  androidLogsSubscribe,
  androidLogsTail,
  androidSnapshotLoad,
  androidSnapshotSave,
  androidStreamStart,
  androidStreamStop,
  androidUiAction,
  androidUiSnapshot,
  controlActionSchema,
  deviceSettingsSchema,
  logLevelSchema,
  type AccelCheck,
  type AndroidAvd,
  type AndroidDevice,
  type AndroidDeviceKind,
  type AndroidDeviceState,
  type AndroidEnv,
  type AndroidKey,
  type AppActionResult,
  type BuildDiagnostic,
  type BuildPhase,
  type BuildStatus,
  type ControlAction,
  type CrashKind,
  type CrashReport,
  type DeviceSettings,
  type DevicesInventory,
  type DiagnosticSeverity,
  type DiagnosticSource,
  type ForegroundApp,
  type LogEntry,
  type LogLevel,
  type LogsBatch,
  type ScreenSize,
  type StreamSession,
  type UiActionResult,
  type UiBounds,
  type UiNode,
  type UiSnapshot,
}
