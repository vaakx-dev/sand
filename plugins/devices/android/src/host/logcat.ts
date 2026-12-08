import { spawn, stream } from '@sand/process-tree'
import type { CrashReport, LogEntry, LogLevel, LogsBatch } from '../contract'
import type { AdbExec } from './app'

interface LogsTailInput {
  serial: string
  limit?: number
  packageName?: string
  tag?: string
  level?: LogLevel
  crashesOnly?: boolean
  sinceLastAction?: boolean
}

interface LogsSubscribeInput {
  serial: string
  active: boolean
  packageName?: string
  level?: LogLevel
}

interface LogcatStream {
  stop(): Promise<void>
}

type LogcatSpawner = (argv: string[], onChunk: (chunk: string) => void, onExit: () => void) => LogcatStream

interface LogcatHubOptions {
  adb: AdbExec
  onBatch?: (batch: LogsBatch) => void
  maxBuffer?: number
  batchFlushMs?: number
  spawnLogcat?: LogcatSpawner
}

interface LogcatHub {
  ensureRunning(serial: string): Promise<void>
  markAction(serial: string): void
  tail(input: LogsTailInput): Promise<{ entries: LogEntry[]; crashes: CrashReport[] }>
  clear(serial: string): Promise<{ ok: boolean }>
  subscribe(input: LogsSubscribeInput): Promise<{ ok: boolean }>
  dispose(): Promise<void>
}

interface SubscriptionFilter {
  active: boolean
  packageName?: string
  level?: LogLevel
}

interface SerialLogState {
  buffer: LogEntry[]
  seq: number
  watermarkSeq: number
  remainder: string
  running?: LogcatStream
  subscription?: SubscriptionFilter
  pendingBatch: LogEntry[]
  flushTimer?: ReturnType<typeof setTimeout>
}

const DEFAULT_MAX_BUFFER = 1000
const DEFAULT_TAIL_LIMIT = 200
const DEFAULT_BATCH_FLUSH_MS = 150
const MAX_CRASH_SCAN_LINES = 80

const LEVEL_RANK: Record<LogLevel, number> = {
  V: 0,
  D: 1,
  I: 2,
  W: 3,
  E: 4,
  F: 5,
}

const THREADTIME_LINE = /^\s*(\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3})\s+(\d+)\s+(\d+)\s+([VDIWEF])\s+(.+?)\s*:\s?(.*)$/
const FATAL_HEADER = /^FATAL EXCEPTION:/
const PROCESS_PID_LINE = /^Process:\s*([A-Za-z0-9_.-]+),\s*PID:\s*(\d+)/
const ANR_HEADER = /^ANR in\s+([A-Za-z0-9_.-]+)/
const ANR_DETAIL_LINE = /^(?:PID:|Reason:|Parent:|Load:|CPU usage|Flags:|Package:|Foreground:|Activity:|\s)/
const NATIVE_HEADER = /^\*\*\*\s+\*\*\*\s+\*\*\*\s+\*\*\*\s+\*\*\*\s+\*\*\*/
const NATIVE_PROCESS_LINE = /pid:\s*(\d+),\s*tid:\s*\d+,.*>>>\s*([A-Za-z0-9_.-]+)\s*<<</
const NATIVE_SUMMARY_LINE = /^(?:signal\s+\d+|Abort message:)/
const EXCEPTION_CLASS_LINE = /^[A-Za-z0-9_.$]+(?:Exception|Error|Throwable)\b/

function parseLogLevel(value: string): LogLevel | undefined {
  if (value === 'V' || value === 'D' || value === 'I' || value === 'W' || value === 'E' || value === 'F') {
    return value
  }
  return undefined
}

function parseLogcatLine(line: string, seq: number): LogEntry | undefined {
  const match = THREADTIME_LINE.exec(line)
  if (!match) return undefined
  const ts = match[1]
  const rawPid = match[2]
  const rawTid = match[3]
  const rawLevel = match[4]
  const rawTag = match[5]
  const message = match[6]
  if (!ts || !rawPid || !rawTid || !rawLevel || !rawTag || message === undefined) return undefined
  const level = parseLogLevel(rawLevel)
  if (!level) return undefined
  return {
    seq,
    ts,
    pid: Number(rawPid),
    tid: Number(rawTid),
    level,
    tag: rawTag.trim(),
    message,
  }
}

function collectFatalCrash(
  entries: LogEntry[],
  startIndex: number,
  start: LogEntry,
): { report: CrashReport; nextIndex: number } {
  const stack: string[] = [start.message]
  let packageName = start.packageName
  let pid = start.pid
  let summary = start.message
  let index = startIndex + 1

  while (index < entries.length && stack.length < MAX_CRASH_SCAN_LINES) {
    const entry = entries[index]
    if (!entry) break
    if (entry.pid !== start.pid || entry.tag !== start.tag) break
    if (FATAL_HEADER.test(entry.message)) break

    stack.push(entry.message)
    const procMatch = PROCESS_PID_LINE.exec(entry.message)
    if (procMatch?.[1] && procMatch[2]) {
      packageName = procMatch[1]
      pid = Number(procMatch[2])
    } else if (summary === start.message && EXCEPTION_CLASS_LINE.test(entry.message.trim())) {
      summary = entry.message.trim()
    }
    index += 1
  }

  return {
    report: {
      id: `fatal-${start.seq}`,
      ts: start.ts,
      kind: 'fatal',
      packageName,
      pid,
      summary,
      stack,
    },
    nextIndex: index,
  }
}

function collectAnrCrash(
  entries: LogEntry[],
  startIndex: number,
  start: LogEntry,
  packageName: string,
): { report: CrashReport; nextIndex: number } {
  const stack: string[] = [start.message]
  let pid: number | undefined
  let summary = start.message
  let index = startIndex + 1

  while (index < entries.length && stack.length < MAX_CRASH_SCAN_LINES) {
    const entry = entries[index]
    if (!entry) break
    if (entry.tag !== start.tag || entry.pid !== start.pid) break
    if (ANR_HEADER.test(entry.message)) break
    if (!ANR_DETAIL_LINE.test(entry.message)) break

    stack.push(entry.message)
    const pidMatch = /^PID:\s*(\d+)/.exec(entry.message)
    if (pidMatch?.[1]) pid = Number(pidMatch[1])
    const reasonMatch = /^Reason:\s*(.+)/.exec(entry.message)
    if (reasonMatch?.[1]) summary = `ANR in ${packageName}: ${reasonMatch[1].trim()}`
    index += 1
  }

  return {
    report: {
      id: `anr-${start.seq}`,
      ts: start.ts,
      kind: 'anr',
      packageName,
      pid,
      summary,
      stack,
    },
    nextIndex: index,
  }
}

function collectNativeCrash(
  entries: LogEntry[],
  startIndex: number,
  start: LogEntry,
): { report: CrashReport; nextIndex: number } {
  const stack: string[] = [start.message]
  let packageName = start.packageName
  let pid: number | undefined
  let summary = 'Native crash'
  let index = startIndex + 1

  while (index < entries.length && stack.length < MAX_CRASH_SCAN_LINES) {
    const entry = entries[index]
    if (!entry) break
    if (entry.tag !== start.tag || entry.pid !== start.pid) break
    if (NATIVE_HEADER.test(entry.message)) break

    stack.push(entry.message)
    const procMatch = NATIVE_PROCESS_LINE.exec(entry.message)
    if (procMatch?.[1] && procMatch[2]) {
      pid = Number(procMatch[1])
      packageName = procMatch[2]
    }
    if (summary === 'Native crash' && NATIVE_SUMMARY_LINE.test(entry.message.trim())) {
      summary = entry.message.trim()
    }
    index += 1
  }

  return {
    report: {
      id: `native-${start.seq}`,
      ts: start.ts,
      kind: 'native',
      packageName,
      pid,
      summary,
      stack,
    },
    nextIndex: index,
  }
}

function extractCrashes(entries: LogEntry[]): CrashReport[] {
  const crashes: CrashReport[] = []
  let index = 0

  while (index < entries.length) {
    const entry = entries[index]
    if (!entry) break
    if (entry.tag === 'AndroidRuntime' && FATAL_HEADER.test(entry.message)) {
      const collected = collectFatalCrash(entries, index, entry)
      crashes.push(collected.report)
      index = collected.nextIndex
      continue
    }

    const anrMatch = ANR_HEADER.exec(entry.message)
    if (anrMatch?.[1]) {
      const collected = collectAnrCrash(entries, index, entry, anrMatch[1])
      crashes.push(collected.report)
      index = collected.nextIndex
      continue
    }

    if (NATIVE_HEADER.test(entry.message)) {
      const collected = collectNativeCrash(entries, index, entry)
      crashes.push(collected.report)
      index = collected.nextIndex
      continue
    }

    index += 1
  }

  return crashes
}

function defaultSpawnLogcat(argv: string[], onChunk: (chunk: string) => void, onExit: () => void): LogcatStream {
  const { child, killTree } = spawn(argv, 'ignore', { killOnClose: true })
  const stdoutStream = stream(child.stdout, onChunk)
  void child.exited.then(() => onExit())
  return {
    async stop() {
      await stdoutStream.stop()
      await killTree()
    },
  }
}

function parsePidList(stdout: string): Set<number> {
  const pids = new Set<number>()
  for (const token of stdout.trim().split(/\s+/)) {
    const pid = Number(token)
    if (Number.isInteger(pid) && pid > 0) pids.add(pid)
  }
  return pids
}

function matchesLevel(entry: LogEntry, minLevel?: LogLevel): boolean {
  if (!minLevel) return true
  return LEVEL_RANK[entry.level] >= LEVEL_RANK[minLevel]
}

function matchesTag(entry: LogEntry, tag?: string): boolean {
  if (!tag) return true
  return entry.tag.toLowerCase().includes(tag.toLowerCase())
}

function createLogcatHub({
  adb,
  onBatch,
  maxBuffer = DEFAULT_MAX_BUFFER,
  batchFlushMs = DEFAULT_BATCH_FLUSH_MS,
  spawnLogcat = defaultSpawnLogcat,
}: LogcatHubOptions): LogcatHub {
  const states = new Map<string, SerialLogState>()

  function stateFor(serial: string): SerialLogState {
    let state = states.get(serial)
    if (!state) {
      state = { buffer: [], seq: 0, watermarkSeq: 0, remainder: '', pendingBatch: [] }
      states.set(serial, state)
    }
    return state
  }

  function flushBatch(serial: string, state: SerialLogState): void {
    if (state.flushTimer !== undefined) {
      clearTimeout(state.flushTimer)
      state.flushTimer = undefined
    }
    if (state.pendingBatch.length === 0) return
    const entries = state.pendingBatch
    state.pendingBatch = []
    const filter = state.subscription
    if (!filter?.active || !onBatch) return

    const filtered = entries.filter(
      entry => matchesLevel(entry, filter.level) && (!filter.packageName || entry.packageName === filter.packageName),
    )
    if (filtered.length === 0) return
    onBatch({ serial, entries: filtered, crashes: extractCrashes(filtered) })
  }

  function pushEntry(serial: string, state: SerialLogState, entry: LogEntry): void {
    state.buffer.push(entry)
    if (state.buffer.length > maxBuffer) {
      state.buffer.splice(0, state.buffer.length - maxBuffer)
    }
    if (state.subscription?.active && onBatch) {
      state.pendingBatch.push(entry)
      state.flushTimer ??= setTimeout(() => flushBatch(serial, state), batchFlushMs)
    }
  }

  function ingestChunk(serial: string, state: SerialLogState, chunk: string): void {
    const text = state.remainder + chunk.replaceAll('\r\n', '\n')
    const lines = text.split('\n')
    state.remainder = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      const parsed = parseLogcatLine(line, state.seq + 1)
      if (!parsed) continue
      state.seq = parsed.seq
      pushEntry(serial, state, parsed)
    }
  }

  async function ensureRunning(serial: string): Promise<void> {
    const state = stateFor(serial)
    if (state.running) return
    const binary = await adb.adbBinary()
    const running = spawnLogcat(
      [binary, '-s', serial, 'logcat', '-v', 'threadtime'],
      chunk => ingestChunk(serial, state, chunk),
      () => {
        if (state.running === running) state.running = undefined
      },
    )
    state.running = running
  }

  function markAction(serial: string): void {
    const state = stateFor(serial)
    state.watermarkSeq = state.seq
  }

  async function resolvePackagePids(serial: string, packageName: string): Promise<Set<number>> {
    const result = await adb.exec(serial, ['shell', 'pidof', packageName])
    if (result.exitCode !== 0) return new Set()
    return parsePidList(result.stdout)
  }

  async function tail(input: LogsTailInput): Promise<{ entries: LogEntry[]; crashes: CrashReport[] }> {
    const state = stateFor(input.serial)
    const since = input.sinceLastAction ? state.watermarkSeq : 0
    const windowEntries = state.buffer.filter(entry => entry.seq > since)
    const pids = input.packageName ? await resolvePackagePids(input.serial, input.packageName) : undefined

    const allCrashes = extractCrashes(windowEntries)
    const crashes = input.packageName
      ? allCrashes.filter(
          crash =>
            crash.packageName === input.packageName ||
            (crash.pid !== undefined && pids !== undefined && pids.has(crash.pid)),
        )
      : allCrashes

    if (input.crashesOnly) {
      return { entries: [], crashes }
    }

    const filtered = windowEntries.filter(entry => {
      if (!matchesLevel(entry, input.level)) return false
      if (!matchesTag(entry, input.tag)) return false
      if (input.packageName) {
        return entry.packageName === input.packageName || (pids !== undefined && pids.has(entry.pid))
      }
      return true
    })

    const limit = input.limit ?? DEFAULT_TAIL_LIMIT
    const entries = filtered.length > limit ? filtered.slice(filtered.length - limit) : filtered
    return { entries, crashes }
  }

  async function clear(serial: string): Promise<{ ok: boolean }> {
    const state = stateFor(serial)
    state.buffer = []
    state.pendingBatch = []
    state.watermarkSeq = state.seq
    const result = await adb.exec(serial, ['logcat', '-c'])
    return { ok: result.exitCode === 0 }
  }

  async function subscribe(input: LogsSubscribeInput): Promise<{ ok: boolean }> {
    const state = stateFor(input.serial)
    state.subscription = {
      active: input.active,
      packageName: input.packageName,
      level: input.level,
    }
    if (input.active) await ensureRunning(input.serial)
    return { ok: true }
  }

  async function dispose(): Promise<void> {
    const stops: Promise<void>[] = []
    for (const state of states.values()) {
      if (state.flushTimer !== undefined) {
        clearTimeout(state.flushTimer)
        state.flushTimer = undefined
      }
      if (state.running) {
        const running = state.running
        state.running = undefined
        stops.push(running.stop())
      }
    }
    await Promise.all(stops)
    states.clear()
  }

  return { ensureRunning, markAction, tail, clear, subscribe, dispose }
}

export {
  createLogcatHub,
  extractCrashes,
  parseLogcatLine,
  type LogcatHub,
  type LogcatHubOptions,
  type LogcatSpawner,
  type LogcatStream,
  type LogsSubscribeInput,
  type LogsTailInput,
}
