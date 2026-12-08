import { spawn, stream } from '@sand/process-tree'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, join } from 'node:path'
import type { IosCrashReport, IosLogEntry, IosLogLevel, IosLogsBatch } from '../contract'
import type { IosCommandExec } from './app'

interface IosLogsTailInput {
  udid: string
  limit?: number
  process?: string
  subsystem?: string
  level?: IosLogLevel
  crashesOnly?: boolean
  sinceLastAction?: boolean
}

interface IosLogsSubscribeInput {
  udid: string
  active: boolean
  process?: string
  subsystem?: string
  level?: IosLogLevel
}

interface IosLogStreamHandle {
  stop(): Promise<void>
}

type IosLogSpawner = (argv: string[], onChunk: (chunk: string) => void, onExit: () => void) => IosLogStreamHandle

interface IosLogHubOptions {
  exec: IosCommandExec
  onBatch?: (batch: IosLogsBatch) => void
  diagnosticReportsDir?: string
  maxBuffer?: number
  batchFlushMs?: number
  spawnStream?: IosLogSpawner
}

interface IosLogHub {
  ensureRunning(udid: string): Promise<void>
  markAction(udid: string): void
  tail(input: IosLogsTailInput): Promise<{ entries: IosLogEntry[]; crashes: IosCrashReport[] }>
  clear(udid: string): Promise<{ ok: boolean }>
  subscribe(input: IosLogsSubscribeInput): Promise<{ ok: boolean }>
  dispose(): Promise<void>
}

interface SubscriptionFilter {
  active: boolean
  process?: string
  subsystem?: string
  level?: IosLogLevel
}

interface UdidLogState {
  buffer: IosLogEntry[]
  seq: number
  watermarkSeq: number
  watermarkTimeMs: number
  remainder: string
  running?: IosLogStreamHandle
  subscription?: SubscriptionFilter
  pendingBatch: IosLogEntry[]
  flushTimer?: ReturnType<typeof setTimeout>
}

const DEFAULT_MAX_BUFFER = 1000
const DEFAULT_TAIL_LIMIT = 200
const DEFAULT_BATCH_FLUSH_MS = 150
const MAX_CRASH_REPORTS = 20
const MAX_STACK_FRAMES = 30

const LEVEL_RANK: Record<IosLogLevel, number> = {
  debug: 0,
  info: 1,
  default: 2,
  error: 3,
  fault: 4,
}

const COMPACT_LOG_LINE =
  /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+)\s+(Db|In|Df|Er|Ft)\s+([^\s[]+)\[(\d+):[^\]]+\]\s+(?:\[([^:\]]+):([^\]]*)\]\s+)?(.*)$/
const DEFAULT_LOG_LINE =
  /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+[+-]\d{4})\s+\S+\s+(Debug|Info|Default|Error|Fault)\s+\S+\s+(\d+)\s+\d+\s+([^:]+):\s*(?:\(([^)]+)\)\s*)?(.*)$/

const COMPACT_LEVEL_MAP: Record<string, IosLogLevel> = {
  Db: 'debug',
  In: 'info',
  Df: 'default',
  Er: 'error',
  Ft: 'fault',
}

const CRASH_PROCESS_LINE = /^Process:\s*(.+?)(?:\s+\[\d+\])?\s*$/
const CRASH_IDENTIFIER_LINE = /^Identifier:\s*(.+?)\s*$/
const CRASH_DATE_LINE = /^Date\/Time:\s*(.+?)\s*$/
const CRASH_EXC_TYPE_LINE = /^Exception Type:\s*(.+?)\s*$/
const CRASH_EXC_SUBTYPE_LINE = /^Exception Subtype:\s*(.+?)\s*$/
const CRASH_TERM_LINE = /^Termination (?:Signal|Reason):\s*(.+?)\s*$/
const CRASH_THREAD_HEADER = /^Thread\s+\d+\s+Crashed/i
const CRASH_FRAME_LINE = /^\s*\d+\s+\S+\s+0x[0-9a-fA-F]+/

function normalizeLogLevel(raw: unknown): IosLogLevel {
  if (typeof raw !== 'string') return 'default'
  const lower = raw.toLowerCase()
  if (lower === 'debug' || lower === 'info' || lower === 'default' || lower === 'error' || lower === 'fault') {
    return lower
  }
  return 'default'
}

function processNameFromPath(pathValue: string): string {
  const idx = Math.max(pathValue.lastIndexOf('/'), pathValue.lastIndexOf('\\'))
  return idx >= 0 ? pathValue.slice(idx + 1) : pathValue
}

function parseNdjsonLogLine(trimmed: string, seq: number): IosLogEntry | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (typeof record.eventMessage !== 'string') return undefined

  const ts = typeof record.timestamp === 'string' ? record.timestamp : ''
  const pid = typeof record.processID === 'number' ? record.processID : 0
  const level = normalizeLogLevel(record.messageType)
  const rawProcess =
    typeof record.processImagePath === 'string' && record.processImagePath
      ? processNameFromPath(record.processImagePath)
      : typeof record.process === 'string'
        ? record.process
        : ''
  const subsystem = typeof record.subsystem === 'string' && record.subsystem ? record.subsystem : undefined
  const category = typeof record.category === 'string' && record.category ? record.category : undefined

  return {
    seq,
    ts,
    pid,
    level,
    process: rawProcess,
    ...(subsystem ? { subsystem } : {}),
    ...(category ? { category } : {}),
    message: record.eventMessage,
  }
}

function parseCompactLogLine(trimmed: string, seq: number): IosLogEntry | undefined {
  const compact = COMPACT_LOG_LINE.exec(trimmed)
  if (compact?.[1] && compact[2] && compact[3] && compact[4] && compact[7] !== undefined) {
    const level = COMPACT_LEVEL_MAP[compact[2]] ?? 'default'
    return {
      seq,
      ts: compact[1],
      pid: Number(compact[4]),
      level,
      process: compact[3].trim(),
      ...(compact[5] ? { subsystem: compact[5].trim() } : {}),
      ...(compact[6] ? { category: compact[6].trim() } : {}),
      message: compact[7],
    }
  }

  const def = DEFAULT_LOG_LINE.exec(trimmed)
  if (def?.[1] && def[2] && def[3] && def[4] && def[6] !== undefined) {
    return {
      seq,
      ts: def[1],
      pid: Number(def[3]),
      level: normalizeLogLevel(def[2]),
      process: def[4].trim(),
      ...(def[5] ? { subsystem: def[5].trim() } : {}),
      message: def[6],
    }
  }

  return undefined
}

function parseUnifiedLogLine(line: string, seq: number): IosLogEntry | undefined {
  const trimmed = line.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('{')) return parseNdjsonLogLine(trimmed, seq)
  return parseCompactLogLine(trimmed, seq)
}

function readString(record: Record<string, unknown> | undefined, key: string): string | undefined {
  if (!record) return undefined
  const value = record[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function readObject(record: Record<string, unknown> | undefined, key: string): Record<string, unknown> | undefined {
  if (!record) return undefined
  const value = record[key]
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function extractIpsStack(payload: Record<string, unknown>): string[] {
  const threads = Array.isArray(payload.threads) ? payload.threads : []
  const usedImages = Array.isArray(payload.usedImages) ? payload.usedImages : []
  const imageNames = usedImages.map(item => {
    if (!item || typeof item !== 'object') return '???'
    const rec = item as Record<string, unknown>
    return readString(rec, 'name') ?? readString(rec, 'CFBundleIdentifier') ?? '???'
  })

  const faultingIndex = typeof payload.faultingThread === 'number' ? payload.faultingThread : -1
  let targetThread: Record<string, unknown> | undefined
  for (const item of threads) {
    if (item && typeof item === 'object' && (item as Record<string, unknown>).triggered === true) {
      targetThread = item as Record<string, unknown>
      break
    }
  }
  if (!targetThread && faultingIndex >= 0 && faultingIndex < threads.length) {
    const candidate = threads[faultingIndex]
    if (candidate && typeof candidate === 'object') targetThread = candidate as Record<string, unknown>
  }
  if (!targetThread && threads[0] && typeof threads[0] === 'object') {
    targetThread = threads[0] as Record<string, unknown>
  }

  const frames = targetThread && Array.isArray(targetThread.frames) ? targetThread.frames : []
  const lines: string[] = []
  for (let i = 0; i < frames.length && lines.length < MAX_STACK_FRAMES; i += 1) {
    const frame = frames[i]
    if (!frame || typeof frame !== 'object') continue
    const rec = frame as Record<string, unknown>
    const imageIndex = typeof rec.imageIndex === 'number' ? rec.imageIndex : -1
    const image = imageIndex >= 0 && imageIndex < imageNames.length ? imageNames[imageIndex] : '???'
    const symbol = readString(rec, 'symbol') ?? (typeof rec.imageOffset === 'number' ? `+${rec.imageOffset}` : 'unknown')
    const offset = typeof rec.symbolLocation === 'number' ? ` + ${rec.symbolLocation}` : ''
    const source = readString(rec, 'sourceFile')
    const sourceLine = typeof rec.sourceLine === 'number' ? `:${rec.sourceLine}` : ''
    const loc = source ? ` (${source}${sourceLine})` : ''
    lines.push(`${i}  ${image}  ${symbol}${offset}${loc}`)
  }
  return lines
}

function parseIpsCrashReport(filePath: string, content: string): IosCrashReport | undefined {
  const normalized = content.replaceAll('\r\n', '\n').trim()
  if (!normalized.startsWith('{')) return undefined

  let header: Record<string, unknown> | undefined
  let payload: Record<string, unknown> | undefined

  const firstNewline = normalized.indexOf('\n')
  if (firstNewline > 0) {
    const firstLine = normalized.slice(0, firstNewline).trim()
    const rest = normalized.slice(firstNewline + 1).trim()
    try {
      const parsedHeader = JSON.parse(firstLine)
      const parsedPayload = JSON.parse(rest)
      if (parsedHeader && typeof parsedHeader === 'object' && parsedPayload && typeof parsedPayload === 'object') {
        header = parsedHeader as Record<string, unknown>
        payload = parsedPayload as Record<string, unknown>
      }
    } catch {
      payload = undefined
    }
  }

  if (!payload) {
    try {
      const single = JSON.parse(normalized)
      if (single && typeof single === 'object' && !Array.isArray(single)) {
        payload = single as Record<string, unknown>
      }
    } catch {
      return undefined
    }
  }

  if (!payload) return undefined

  const bundleInfo = readObject(payload, 'bundleInfo')
  const exceptionObj = readObject(payload, 'exception')
  const terminationObj = readObject(payload, 'termination')

  const process = readString(payload, 'procName') ?? readString(header, 'app_name')
  const bundleId = readString(bundleInfo, 'CFBundleIdentifier') ?? readString(header, 'bundleID')
  const ts = readString(payload, 'captureTime') ?? readString(header, 'timestamp') ?? ''
  const excParts = [
    readString(exceptionObj, 'type'),
    readString(exceptionObj, 'signal'),
    readString(exceptionObj, 'subtype'),
  ].filter((part): part is string => Boolean(part))
  const exception = excParts.length > 0 ? excParts.join(' / ') : undefined
  const indicator = readString(terminationObj, 'indicator')
  const stack = extractIpsStack(payload)

  if (!process && !exception && stack.length === 0) return undefined

  const summaryParts = [process ?? basename(filePath), exception ?? indicator ?? 'Crash report']
  if (indicator && exception && !exception.includes(indicator)) summaryParts.push(indicator)

  return {
    id: basename(filePath, extname(filePath)),
    file: filePath,
    ts,
    ...(process ? { process } : {}),
    ...(bundleId ? { bundleId } : {}),
    ...(exception ? { exception } : {}),
    summary: summaryParts.join(': '),
    stack,
  }
}

function parseLegacyCrashReport(filePath: string, content: string): IosCrashReport | undefined {
  const lines = content.replaceAll('\r\n', '\n').split('\n')
  let process: string | undefined
  let bundleId: string | undefined
  let ts = ''
  let excType: string | undefined
  let excSubtype: string | undefined
  let termination: string | undefined
  const stack: string[] = []
  let inCrashedThread = false

  for (const line of lines) {
    if (!inCrashedThread) {
      const procMatch = CRASH_PROCESS_LINE.exec(line)
      if (procMatch?.[1]) {
        process = procMatch[1].trim()
        continue
      }
      const idMatch = CRASH_IDENTIFIER_LINE.exec(line)
      if (idMatch?.[1]) {
        bundleId = idMatch[1].trim()
        continue
      }
      const dateMatch = CRASH_DATE_LINE.exec(line)
      if (dateMatch?.[1]) {
        ts = dateMatch[1].trim()
        continue
      }
      const excMatch = CRASH_EXC_TYPE_LINE.exec(line)
      if (excMatch?.[1]) {
        excType = excMatch[1].trim()
        continue
      }
      const subMatch = CRASH_EXC_SUBTYPE_LINE.exec(line)
      if (subMatch?.[1]) {
        excSubtype = subMatch[1].trim()
        continue
      }
      const termMatch = CRASH_TERM_LINE.exec(line)
      if (termMatch?.[1]) {
        termination = termMatch[1].trim()
        continue
      }
      if (CRASH_THREAD_HEADER.test(line)) {
        inCrashedThread = true
      }
      continue
    }

    if (!line.trim()) {
      if (stack.length > 0) break
      continue
    }
    if (CRASH_FRAME_LINE.test(line)) {
      if (stack.length < MAX_STACK_FRAMES) stack.push(line.trim())
    } else if (stack.length > 0) {
      break
    }
  }

  const exception = [excType, excSubtype].filter((part): part is string => Boolean(part)).join(' / ') || undefined
  if (!process && !exception && stack.length === 0) return undefined

  const summary = `${process ?? basename(filePath)}: ${exception ?? termination ?? 'Crash report'}`
  return {
    id: basename(filePath, extname(filePath)),
    file: filePath,
    ts,
    ...(process ? { process } : {}),
    ...(bundleId ? { bundleId } : {}),
    ...(exception ? { exception } : {}),
    summary,
    stack,
  }
}

function parseCrashReport(filePath: string, content: string): IosCrashReport | undefined {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.ips') || content.trimStart().startsWith('{')) {
    const ips = parseIpsCrashReport(filePath, content)
    if (ips) return ips
  }
  return parseLegacyCrashReport(filePath, content)
}

function matchesLevel(entry: IosLogEntry, minLevel?: IosLogLevel): boolean {
  if (!minLevel) return true
  return LEVEL_RANK[entry.level] >= LEVEL_RANK[minLevel]
}

function matchesFilter(value: string | undefined, query?: string): boolean {
  if (!query) return true
  if (!value) return false
  return value.toLowerCase().includes(query.toLowerCase())
}

function defaultSpawnStream(
  argv: string[],
  onChunk: (chunk: string) => void,
  onExit: () => void,
): IosLogStreamHandle {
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

async function scanCrashReports(
  dir: string,
  sinceMs: number,
  processFilter?: string,
): Promise<IosCrashReport[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }

  const candidates: Array<{ filePath: string; mtimeMs: number }> = []
  for (const name of names) {
    const lower = name.toLowerCase()
    if (!lower.endsWith('.ips') && !lower.endsWith('.crash')) continue
    const filePath = join(dir, name)
    try {
      const info = await stat(filePath)
      if (!info.isFile()) continue
      if (sinceMs > 0 && info.mtimeMs < sinceMs) continue
      candidates.push({ filePath, mtimeMs: info.mtimeMs })
    } catch {
      continue
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const reports: IosCrashReport[] = []
  for (const candidate of candidates) {
    if (reports.length >= MAX_CRASH_REPORTS) break
    try {
      const content = await readFile(candidate.filePath, 'utf8')
      const parsed = parseCrashReport(candidate.filePath, content)
      if (!parsed) continue
      if (processFilter) {
        const procMatch = matchesFilter(parsed.process, processFilter)
        const bundleMatch = matchesFilter(parsed.bundleId, processFilter)
        if (!procMatch && !bundleMatch) continue
      }
      reports.push(parsed)
    } catch {
      continue
    }
  }
  return reports
}

function createIosLogHub({
  exec,
  onBatch,
  diagnosticReportsDir = join(homedir(), 'Library', 'Logs', 'DiagnosticReports'),
  maxBuffer = DEFAULT_MAX_BUFFER,
  batchFlushMs = DEFAULT_BATCH_FLUSH_MS,
  spawnStream = defaultSpawnStream,
}: IosLogHubOptions): IosLogHub {
  const states = new Map<string, UdidLogState>()

  function stateFor(udid: string): UdidLogState {
    const existing = states.get(udid)
    if (existing) return existing
    const created: UdidLogState = {
      buffer: [],
      seq: 0,
      watermarkSeq: 0,
      watermarkTimeMs: 0,
      remainder: '',
      pendingBatch: [],
    }
    states.set(udid, created)
    return created
  }

  function flushBatch(udid: string, state: UdidLogState): void {
    state.flushTimer = undefined
    if (state.pendingBatch.length === 0) return
    const entries = state.pendingBatch
    state.pendingBatch = []
    if (!state.subscription?.active) return
    onBatch?.({ udid, entries, crashes: [] })
  }

  function pushEntry(udid: string, state: UdidLogState, entry: IosLogEntry): void {
    state.buffer.push(entry)
    if (state.buffer.length > maxBuffer) {
      state.buffer.splice(0, state.buffer.length - maxBuffer)
    }
    const sub = state.subscription
    if (
      sub?.active &&
      matchesLevel(entry, sub.level) &&
      matchesFilter(entry.process, sub.process) &&
      matchesFilter(entry.subsystem, sub.subsystem)
    ) {
      state.pendingBatch.push(entry)
      state.flushTimer ??= setTimeout(() => flushBatch(udid, state), batchFlushMs)
    }
  }

  function ingestChunk(udid: string, state: UdidLogState, chunk: string): void {
    const text = state.remainder + chunk.replaceAll('\r\n', '\n')
    const lines = text.split('\n')
    state.remainder = lines.pop() ?? ''
    for (const line of lines) {
      if (!line) continue
      const parsed = parseUnifiedLogLine(line, state.seq + 1)
      if (!parsed) continue
      state.seq = parsed.seq
      pushEntry(udid, state, parsed)
    }
  }

  async function ensureRunning(udid: string): Promise<void> {
    const state = stateFor(udid)
    if (state.running) return
    if (!exec.isMac() && spawnStream === defaultSpawnStream) return
    const running = spawnStream(
      ['xcrun', 'simctl', 'spawn', udid, 'log', 'stream', '--style', 'ndjson'],
      chunk => ingestChunk(udid, state, chunk),
      () => {
        if (state.running === running) state.running = undefined
      },
    )
    state.running = running
  }

  function markAction(udid: string): void {
    const state = stateFor(udid)
    state.watermarkSeq = state.seq
    state.watermarkTimeMs = Date.now()
  }

  async function tail(input: IosLogsTailInput): Promise<{ entries: IosLogEntry[]; crashes: IosCrashReport[] }> {
    const state = stateFor(input.udid)
    const sinceSeq = input.sinceLastAction ? state.watermarkSeq : 0
    const sinceMs = input.sinceLastAction ? state.watermarkTimeMs : 0
    const crashes = await scanCrashReports(diagnosticReportsDir, sinceMs, input.process)

    if (input.crashesOnly) {
      return { entries: [], crashes }
    }

    const filtered = state.buffer.filter(entry => {
      if (entry.seq <= sinceSeq) return false
      if (!matchesLevel(entry, input.level)) return false
      if (!matchesFilter(entry.process, input.process)) return false
      if (!matchesFilter(entry.subsystem, input.subsystem)) return false
      return true
    })

    const limit = input.limit ?? DEFAULT_TAIL_LIMIT
    const entries = filtered.length > limit ? filtered.slice(filtered.length - limit) : filtered
    return { entries, crashes }
  }

  async function clear(udid: string): Promise<{ ok: boolean }> {
    const state = stateFor(udid)
    state.buffer = []
    state.pendingBatch = []
    state.watermarkSeq = state.seq
    state.watermarkTimeMs = Date.now()
    return { ok: true }
  }

  async function subscribe(input: IosLogsSubscribeInput): Promise<{ ok: boolean }> {
    const state = stateFor(input.udid)
    state.subscription = {
      active: input.active,
      process: input.process,
      subsystem: input.subsystem,
      level: input.level,
    }
    if (input.active) await ensureRunning(input.udid)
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
  createIosLogHub,
  parseCrashReport,
  parseUnifiedLogLine,
  type IosLogHub,
  type IosLogHubOptions,
  type IosLogSpawner,
  type IosLogStreamHandle,
  type IosLogsSubscribeInput,
  type IosLogsTailInput,
}
