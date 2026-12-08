import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  IosBuildDiagnostic,
  IosBuildStatus,
  IosDiagnosticSeverity,
  IosDiagnosticSource,
  IosTestFailure,
} from '../contract'
import type { IosAppController, IosCommandExec, IosExecResult } from './app'
import type { IosLogHub } from './logs'

type IosBuildActionKind = 'build' | 'test' | 'install_run'

interface IosBuildRunInput {
  cwd: string
  action: IosBuildActionKind
  scheme?: string
  workspace?: string
  project?: string
  configuration?: string
  udid?: string
  bundleId?: string
  destination?: string
  args?: string[]
}

interface DetectedIosProject {
  kind: 'workspace' | 'project' | 'package'
  path: string
  name: string
}

interface XcodeBuildRunnerOptions {
  exec: IosCommandExec
  apps: IosAppController
  logs: IosLogHub
  onStatus?: (status: IosBuildStatus) => void
}

interface XcodeBuildRunner {
  run(input: IosBuildRunInput): Promise<IosBuildStatus>
  status(cwd?: string): IosBuildStatus | undefined
}

const XCODEBUILD_TIMEOUT_MS = 540_000
const DERIVED_DATA_SUBDIR = '.sand-derived-data'

const XCTEST_ASSERT_LINE = /^(.+?):(\d+):\s*error:\s*-\[(\S+)\s+(\S+)\]\s*:\s*(.+)$/
const XCTEST_FAILED_CASE = /Test Case\s+'-\[(\S+)\s+(\S+)\]'?\s+failed\s*\(([^)]+)\)/
const COMPILER_DIAG_LINE = /^(.+?):(\d+)(?::(\d+))?:\s*(error|warning):\s*(.+)$/
const XCODEBUILD_ERROR_LINE = /^xcodebuild:\s*(error|warning):\s*(.+)$/i
const SPM_ERROR_LINE = /^error:\s*(.+)$/
const PLIST_BUNDLE_ID_XML = /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>\s*([^<\s]+)\s*<\/string>/
const BUILD_SETTING_LINE = /^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/

function sourceForFile(filePath: string): IosDiagnosticSource {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('package.swift')) return 'spm'
  if (lower.endsWith('.swift')) return 'swift'
  if (lower.endsWith('.m') || lower.endsWith('.mm') || lower.endsWith('.h') || lower.endsWith('.c') || lower.endsWith('.cpp')) {
    return 'objc'
  }
  return 'xcodebuild'
}

function severityFromWord(word: string): IosDiagnosticSeverity {
  return word.toLowerCase() === 'warning' ? 'warning' : 'error'
}

function parseSchemesJson(jsonText: string): string[] {
  try {
    const parsed: unknown = JSON.parse(jsonText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
    const record = parsed as Record<string, unknown>
    const container = (record.workspace ?? record.project) as Record<string, unknown> | undefined
    if (!container || typeof container !== 'object' || !Array.isArray(container.schemes)) return []
    return container.schemes.filter((item): item is string => typeof item === 'string' && item.length > 0)
  } catch {
    return []
  }
}

function parseXcodeDiagnostics(output: string): {
  diagnostics: IosBuildDiagnostic[]
  testFailures: IosTestFailure[]
} {
  const lines = output.replaceAll('\r\n', '\n').split('\n')
  const diagnostics: IosBuildDiagnostic[] = []
  const testFailures: IosTestFailure[] = []
  const seenDiag = new Set<string>()
  const seenTests = new Set<string>()

  function addDiagnostic(diag: IosBuildDiagnostic): void {
    const key = `${diag.source}:${diag.severity}:${diag.file ?? ''}:${diag.line ?? ''}:${diag.col ?? ''}:${diag.message}`
    if (seenDiag.has(key)) return
    seenDiag.add(key)
    diagnostics.push(diag)
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    const xcAssert = XCTEST_ASSERT_LINE.exec(line)
    if (xcAssert?.[1] && xcAssert[2] && xcAssert[3] && xcAssert[4] && xcAssert[5]) {
      const suite = xcAssert[3]
      const test = xcAssert[4]
      const file = xcAssert[1].trim()
      const lineNum = Number(xcAssert[2])
      const message = xcAssert[5].trim()
      const testKey = `${suite}.${test}`
      seenTests.add(testKey)
      testFailures.push({ suite, test, file, line: lineNum, message })
      addDiagnostic({
        file,
        line: lineNum,
        severity: 'error',
        message: `${suite}.${test}: ${message}`,
        source: 'xctest',
      })
      continue
    }

    const xcFailed = XCTEST_FAILED_CASE.exec(line)
    if (xcFailed?.[1] && xcFailed[2]) {
      const suite = xcFailed[1]
      const test = xcFailed[2]
      const testKey = `${suite}.${test}`
      if (!seenTests.has(testKey)) {
        seenTests.add(testKey)
        testFailures.push({
          suite,
          test,
          message: `Test case failed (${xcFailed[3] ?? 'unknown duration'})`,
        })
      }
      continue
    }

    const xbErr = XCODEBUILD_ERROR_LINE.exec(line)
    if (xbErr?.[1] && xbErr[2]) {
      addDiagnostic({
        severity: severityFromWord(xbErr[1]),
        message: xbErr[2].trim(),
        source: 'xcodebuild',
      })
      continue
    }

    const comp = COMPILER_DIAG_LINE.exec(line)
    if (comp?.[1] && comp[2] && comp[4] && comp[5]) {
      const file = comp[1].trim()
      addDiagnostic({
        file,
        line: Number(comp[2]),
        ...(comp[3] ? { col: Number(comp[3]) } : {}),
        severity: severityFromWord(comp[4]),
        message: comp[5].trim(),
        source: sourceForFile(file),
      })
      continue
    }

    const spm = SPM_ERROR_LINE.exec(line)
    if (spm?.[1]) {
      addDiagnostic({
        severity: 'error',
        message: spm[1].trim(),
        source: 'spm',
      })
    }
  }

  return { diagnostics, testFailures }
}

function parseBundleIdFromPlist(plistXmlOrJson: string): string | undefined {
  const trimmed = plistXmlOrJson.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const value = (parsed as Record<string, unknown>).CFBundleIdentifier
        if (typeof value === 'string' && value.trim()) return value.trim()
      }
    } catch {
      return undefined
    }
  }
  const xmlMatch = PLIST_BUNDLE_ID_XML.exec(trimmed)
  return xmlMatch?.[1]?.trim()
}

function parseBuildSettings(output: string): Record<string, string> {
  const settings: Record<string, string> = {}
  for (const line of output.replaceAll('\r\n', '\n').split('\n')) {
    const match = BUILD_SETTING_LINE.exec(line)
    if (match?.[1] && match[2]) settings[match[1]] = match[2]
  }
  return settings
}

async function detectIosProject(cwd: string): Promise<DetectedIosProject | undefined> {
  let entries: string[]
  try {
    entries = await readdir(cwd)
  } catch {
    return undefined
  }
  entries.sort()

  const workspace = entries.find(name => name.endsWith('.xcworkspace'))
  if (workspace) {
    return {
      kind: 'workspace',
      path: join(cwd, workspace),
      name: workspace.slice(0, -'.xcworkspace'.length),
    }
  }

  const project = entries.find(name => name.endsWith('.xcodeproj'))
  if (project) {
    return {
      kind: 'project',
      path: join(cwd, project),
      name: project.slice(0, -'.xcodeproj'.length),
    }
  }

  if (entries.includes('Package.swift')) {
    return {
      kind: 'package',
      path: join(cwd, 'Package.swift'),
      name: basename(cwd),
    }
  }

  return undefined
}

async function collectAppBundles(dir: string, depth: number, out: Array<{ path: string; mtimeMs: number }>): Promise<void> {
  if (depth > 5) return
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    return
  }

  for (const entry of entries) {
    const full = join(dir, entry)
    let info
    try {
      info = await stat(full)
    } catch {
      continue
    }
    if (!info.isDirectory()) continue
    if (entry.endsWith('.app')) {
      out.push({ path: full, mtimeMs: info.mtimeMs })
      continue
    }
    if (entry.endsWith('.dSYM') || entry.endsWith('.framework') || entry.endsWith('.xctest')) continue
    await collectAppBundles(full, depth + 1, out)
  }
}

async function findBuiltApp(searchDirs: string[], scheme?: string): Promise<string | undefined> {
  const found: Array<{ path: string; mtimeMs: number }> = []
  for (const dir of searchDirs) {
    await collectAppBundles(dir, 0, found)
  }
  if (found.length === 0) return undefined

  const schemeLower = scheme?.toLowerCase()
  found.sort((a, b) => {
    const aSim = a.path.toLowerCase().includes('iphonesimulator') ? 1 : 0
    const bSim = b.path.toLowerCase().includes('iphonesimulator') ? 1 : 0
    if (aSim !== bSim) return bSim - aSim
    if (schemeLower) {
      const aMatch = basename(a.path, '.app').toLowerCase() === schemeLower ? 1 : 0
      const bMatch = basename(b.path, '.app').toLowerCase() === schemeLower ? 1 : 0
      if (aMatch !== bMatch) return bMatch - aMatch
    }
    return b.mtimeMs - a.mtimeMs
  })
  return found[0]?.path
}

async function readBundleIdFromApp(appPath: string): Promise<string | undefined> {
  try {
    const plistPath = join(appPath, 'Info.plist')
    const content = await readFile(plistPath, 'utf8')
    return parseBundleIdFromPlist(content)
  } catch {
    return undefined
  }
}

function summarizeFailure(result: IosExecResult, diagnostics: IosBuildDiagnostic[], testFailures: IosTestFailure[]): string {
  const firstFailure = testFailures[0]
  if (firstFailure) {
    return `${firstFailure.suite ? `${firstFailure.suite}.` : ''}${firstFailure.test}: ${firstFailure.message}`
  }
  const firstError = diagnostics.find(d => d.severity === 'error')
  if (firstError) {
    const loc = firstError.file ? `${firstError.file}${firstError.line ? `:${firstError.line}` : ''}: ` : ''
    return `${loc}${firstError.message}`
  }
  const stderr = result.stderr.trim()
  if (stderr) return stderr.split('\n')[0] ?? stderr
  return `xcodebuild failed with exit code ${result.code}`
}

function createXcodeBuildRunner({ exec, apps, logs, onStatus }: XcodeBuildRunnerOptions): XcodeBuildRunner {
  const statuses = new Map<string, IosBuildStatus>()
  let latestCwd: string | undefined

  function emit(next: IosBuildStatus): IosBuildStatus {
    const copy: IosBuildStatus = { ...next }
    statuses.set(copy.cwd, copy)
    latestCwd = copy.cwd
    onStatus?.(copy)
    return copy
  }

  function finish(current: IosBuildStatus, patch: Partial<IosBuildStatus>): IosBuildStatus {
    const finishedAt = Date.now()
    return emit({
      ...current,
      ...patch,
      finishedAt,
      durationMs: finishedAt - current.startedAt,
    })
  }

  async function resolveProject(input: IosBuildRunInput): Promise<DetectedIosProject | undefined> {
    if (input.workspace) {
      return { kind: 'workspace', path: input.workspace, name: basename(input.workspace, '.xcworkspace') }
    }
    if (input.project) {
      return { kind: 'project', path: input.project, name: basename(input.project, '.xcodeproj') }
    }
    return detectIosProject(input.cwd)
  }

  async function resolveScheme(input: IosBuildRunInput, project?: DetectedIosProject): Promise<string | undefined> {
    if (input.scheme) return input.scheme
    const listArgs = ['xcodebuild', '-list', '-json']
    if (project?.kind === 'workspace') listArgs.push('-workspace', project.path)
    else if (project?.kind === 'project') listArgs.push('-project', project.path)
    const listed = await exec.run(listArgs, { cwd: input.cwd, timeoutMs: 30_000 })
    if (listed.code === 0) {
      const schemes = parseSchemesJson(listed.stdout)
      if (schemes[0]) return schemes[0]
    }
    return project?.name
  }

  function buildArgv(
    input: IosBuildRunInput,
    project: DetectedIosProject | undefined,
    scheme: string | undefined,
    derivedDataPath: string,
  ): string[] {
    const argv = ['xcodebuild']
    if (project?.kind === 'workspace') argv.push('-workspace', project.path)
    else if (project?.kind === 'project') argv.push('-project', project.path)
    if (scheme) argv.push('-scheme', scheme)
    if (input.configuration) argv.push('-configuration', input.configuration)

    const destination =
      input.destination ??
      (input.udid ? `platform=iOS Simulator,id=${input.udid}` : 'generic/platform=iOS Simulator')
    argv.push('-destination', destination)

    const userArgs = input.args ?? []
    if (!userArgs.includes('-derivedDataPath')) {
      argv.push('-derivedDataPath', derivedDataPath)
    }
    argv.push(input.action === 'test' ? 'test' : 'build')
    argv.push(...userArgs)
    return argv
  }

  async function locateBuiltApp(
    input: IosBuildRunInput,
    project: DetectedIosProject | undefined,
    scheme: string | undefined,
    derivedDataPath: string,
  ): Promise<{ appPath?: string; bundleId?: string }> {
    const searchDirs = [join(derivedDataPath, 'Build', 'Products'), derivedDataPath]
    let bundleId = input.bundleId

    const settingsArgs = ['xcodebuild']
    if (project?.kind === 'workspace') settingsArgs.push('-workspace', project.path)
    else if (project?.kind === 'project') settingsArgs.push('-project', project.path)
    if (scheme) settingsArgs.push('-scheme', scheme)
    if (input.configuration) settingsArgs.push('-configuration', input.configuration)
    settingsArgs.push('-derivedDataPath', derivedDataPath, '-showBuildSettings')

    const settingsResult = await exec.run(settingsArgs, { cwd: input.cwd, timeoutMs: 30_000 })
    if (settingsResult.code === 0) {
      const settings = parseBuildSettings(settingsResult.stdout)
      if (settings.TARGET_BUILD_DIR) searchDirs.unshift(settings.TARGET_BUILD_DIR)
      if (!bundleId && settings.PRODUCT_BUNDLE_IDENTIFIER) bundleId = settings.PRODUCT_BUNDLE_IDENTIFIER
    }

    const appPath = await findBuiltApp(searchDirs, scheme)
    if (appPath && !bundleId) {
      bundleId = await readBundleIdFromApp(appPath)
    }
    return { appPath, bundleId }
  }

  async function run(input: IosBuildRunInput): Promise<IosBuildStatus> {
    const project = await resolveProject(input)
    const scheme = await resolveScheme(input, project)
    const derivedDataPath = join(input.cwd, DERIVED_DATA_SUBDIR)

    let current = emit({
      id: crypto.randomUUID(),
      cwd: input.cwd,
      ...(scheme ? { scheme } : {}),
      ...(project ? { projectPath: project.path } : {}),
      phase: input.action === 'test' ? 'testing' : 'building',
      startedAt: Date.now(),
      diagnostics: [],
    })

    const argv = buildArgv(input, project, scheme, derivedDataPath)
    const result = await exec.run(argv, { cwd: input.cwd, timeoutMs: XCODEBUILD_TIMEOUT_MS })
    const { diagnostics, testFailures } = parseXcodeDiagnostics(`${result.stdout}\n${result.stderr}`)

    if (result.code !== 0) {
      return finish(current, {
        phase: 'failed',
        diagnostics,
        ...(testFailures.length > 0 ? { testFailures } : {}),
        summary: summarizeFailure(result, diagnostics, testFailures),
      })
    }

    if (input.action === 'test') {
      return finish(current, {
        phase: 'succeeded',
        diagnostics,
        ...(testFailures.length > 0 ? { testFailures } : {}),
        summary: `Tests passed${scheme ? ` (${scheme})` : ''}`,
      })
    }

    const { appPath, bundleId } = await locateBuiltApp(input, project, scheme, derivedDataPath)
    if (input.action === 'build') {
      return finish(current, {
        phase: 'succeeded',
        diagnostics,
        ...(appPath ? { appPath } : {}),
        ...(bundleId ? { bundleId } : {}),
        summary: appPath ? `Built ${appPath}` : `Build succeeded${scheme ? ` (${scheme})` : ''}`,
      })
    }

    if (!input.udid) {
      return finish(current, {
        phase: 'failed',
        diagnostics,
        ...(appPath ? { appPath } : {}),
        ...(bundleId ? { bundleId } : {}),
        summary: 'udid is required for install_run',
      })
    }

    if (!appPath) {
      return finish(current, {
        phase: 'failed',
        diagnostics,
        ...(bundleId ? { bundleId } : {}),
        summary: `Build succeeded${scheme ? ` (${scheme})` : ''} but no .app bundle was found`,
      })
    }

    current = emit({
      ...current,
      phase: 'installing',
      diagnostics,
      appPath,
      ...(bundleId ? { bundleId } : {}),
    })

    logs.markAction(input.udid)
    await logs.ensureRunning(input.udid)

    const installResult = await apps.act({ udid: input.udid, action: 'install', appPath })
    if (!installResult.ok) {
      return finish(current, {
        phase: 'failed',
        summary: installResult.detail ?? 'App installation failed',
      })
    }

    if (bundleId) {
      const launchResult = await apps.act({ udid: input.udid, action: 'launch', bundleId })
      if (!launchResult.ok) {
        return finish(current, {
          phase: 'failed',
          summary: launchResult.detail ?? `Failed to launch ${bundleId}`,
        })
      }
    }

    const crashTail = await logs.tail({
      udid: input.udid,
      sinceLastAction: true,
      crashesOnly: true,
    })
    const crashes = crashTail.crashes.length > 0 ? crashTail.crashes : undefined
    const targetLabel = bundleId ?? appPath
    const summary = crashes
      ? `Installed and launched ${targetLabel} (${crashes.length} crash(es) detected)`
      : `Installed and launched ${targetLabel}`

    return finish(current, {
      phase: 'succeeded',
      ...(crashes ? { crashes } : {}),
      summary,
    })
  }

  function status(cwd?: string): IosBuildStatus | undefined {
    if (cwd) return statuses.get(cwd)
    return latestCwd ? statuses.get(latestCwd) : undefined
  }

  return { run, status }
}

export {
  createXcodeBuildRunner,
  detectIosProject,
  findBuiltApp,
  parseBuildSettings,
  parseBundleIdFromPlist,
  parseSchemesJson,
  parseXcodeDiagnostics,
  type DetectedIosProject,
  type IosBuildActionKind,
  type IosBuildRunInput,
  type XcodeBuildRunner,
  type XcodeBuildRunnerOptions,
}
