import { runCommand, type RunCommandOptions, type RunCommandResult } from '@sand/process-tree'
import { join } from 'node:path'
import type { BuildDiagnostic, BuildStatus, DiagnosticSeverity } from '../contract'
import type { AdbExec, AppController } from './app'
import type { LogcatHub } from './logcat'

type BuildActionKind = 'build' | 'test' | 'install_run'

interface BuildRunInput {
  cwd: string
  action: BuildActionKind
  task?: string
  module?: string
  variant?: string
  serial?: string
  packageName?: string
  activity?: string
  args?: string[]
}

type ProcessRunner = (argv: string[], options?: RunCommandOptions) => Promise<RunCommandResult>

interface GradleRunnerOptions {
  adb: AdbExec
  apps: AppController
  logcat: LogcatHub
  onStatus?: (status: BuildStatus) => void
  runProcess?: ProcessRunner
}

interface GradleRunner {
  run(input: BuildRunInput): Promise<BuildStatus>
  status(cwd?: string): BuildStatus | undefined
}

const DEFAULT_MODULE = 'app'
const DEFAULT_VARIANT = 'debug'
const GRADLE_TIMEOUT_MS = 540_000

const KOTLIN_FILE_URI = /^([ew]):\s+file:\/\/\/(.+?):(\d+):(\d+)\s+(.+)$/
const KOTLIN_PAREN_LOC = /^([ew]):\s+(.+?):\s*\((\d+),\s*(\d+)\):\s*(.+)$/
const KOTLIN_COLON_LOC = /^([ew]):\s+(.+?):(\d+):(\d+):\s*(.+)$/
const AAPT_LINE = /^(.+?):(\d+)(?::(\d+))?:\s*AAPT:\s*(error|warning):\s*(.+)$/i
const JAVAC_LINE = /^(.+?):(\d+):\s*(error|warning):\s*(.+)$/
const APPLICATION_ID_EXPR = /\bapplicationId\s*=?\s*["']([A-Za-z0-9_.-]+)["']/
const NAMESPACE_EXPR = /\bnamespace\s*=?\s*["']([A-Za-z0-9_.-]+)["']/

function normalizeFileUriPath(rawPath: string): string {
  if (/^[A-Za-z]:[\\/]/.test(rawPath)) return rawPath
  return rawPath.startsWith('/') ? rawPath : `/${rawPath}`
}

function severityFromLetter(letter: string): DiagnosticSeverity {
  return letter === 'w' ? 'warning' : 'error'
}

function severityFromWord(word: string): DiagnosticSeverity {
  return word.toLowerCase() === 'warning' ? 'warning' : 'error'
}

function parseLineDiagnostic(line: string): BuildDiagnostic | undefined {
  const kotlinUri = KOTLIN_FILE_URI.exec(line)
  if (kotlinUri?.[1] && kotlinUri[2] && kotlinUri[3] && kotlinUri[4] && kotlinUri[5]) {
    return {
      file: normalizeFileUriPath(kotlinUri[2]),
      line: Number(kotlinUri[3]),
      col: Number(kotlinUri[4]),
      severity: severityFromLetter(kotlinUri[1]),
      message: kotlinUri[5].trim(),
      source: 'kotlin',
    }
  }

  const kotlinParen = KOTLIN_PAREN_LOC.exec(line)
  if (kotlinParen?.[1] && kotlinParen[2] && kotlinParen[3] && kotlinParen[4] && kotlinParen[5]) {
    return {
      file: kotlinParen[2].trim(),
      line: Number(kotlinParen[3]),
      col: Number(kotlinParen[4]),
      severity: severityFromLetter(kotlinParen[1]),
      message: kotlinParen[5].trim(),
      source: 'kotlin',
    }
  }

  const kotlinColon = KOTLIN_COLON_LOC.exec(line)
  if (kotlinColon?.[1] && kotlinColon[2] && kotlinColon[3] && kotlinColon[4] && kotlinColon[5]) {
    return {
      file: kotlinColon[2].trim(),
      line: Number(kotlinColon[3]),
      col: Number(kotlinColon[4]),
      severity: severityFromLetter(kotlinColon[1]),
      message: kotlinColon[5].trim(),
      source: 'kotlin',
    }
  }

  const aapt = AAPT_LINE.exec(line)
  if (aapt?.[1] && aapt[2] && aapt[4] && aapt[5]) {
    return {
      file: aapt[1].trim(),
      line: Number(aapt[2]),
      ...(aapt[3] ? { col: Number(aapt[3]) } : {}),
      severity: severityFromWord(aapt[4]),
      message: aapt[5].trim(),
      source: 'xml',
    }
  }

  const javac = JAVAC_LINE.exec(line)
  if (javac?.[1] && javac[2] && javac[3] && javac[4]) {
    const file = javac[1].trim()
    return {
      file,
      line: Number(javac[2]),
      severity: severityFromWord(javac[3]),
      message: javac[4].trim(),
      source: file.toLowerCase().endsWith('.xml') ? 'xml' : 'java',
    }
  }

  return undefined
}

function parseGradleDiagnostics(output: string): BuildDiagnostic[] {
  const lines = output.replaceAll('\r\n', '\n').split('\n')
  const diagnostics: BuildDiagnostic[] = []
  const seen = new Set<string>()

  function pushUnique(diag: BuildDiagnostic): void {
    const key = `${diag.source}|${diag.severity}|${diag.file ?? ''}|${diag.line ?? ''}|${diag.col ?? ''}|${diag.message}`
    if (seen.has(key)) return
    seen.add(key)
    diagnostics.push(diag)
  }

  let hasWhatWentWrong = false
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line === undefined) continue
    const parsed = parseLineDiagnostic(line)
    if (parsed) {
      pushUnique(parsed)
      continue
    }

    if (line.trim() === '* What went wrong:') {
      hasWhatWentWrong = true
      const blockLines: string[] = []
      let cursor = index + 1
      while (cursor < lines.length) {
        const next = lines[cursor]
        if (next === undefined) break
        const trimmed = next.trim()
        if (trimmed.startsWith('* Try:') || trimmed.startsWith('* Get more help') || trimmed.startsWith('BUILD FAILED')) {
          break
        }
        if (trimmed.length > 0) blockLines.push(trimmed)
        cursor += 1
      }
      if (blockLines.length > 0) {
        pushUnique({
          severity: 'error',
          message: blockLines.join('\n'),
          source: 'gradle',
        })
      }
      index = cursor - 1
    }
  }

  if (!hasWhatWentWrong) {
    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed.startsWith('FAILURE: Build failed')) {
        pushUnique({
          severity: 'error',
          message: trimmed,
          source: 'gradle',
        })
        break
      }
    }
  }

  return diagnostics
}

function parseApplicationId(buildGradleText: string): string | undefined {
  const appId = APPLICATION_ID_EXPR.exec(buildGradleText)
  if (appId) return appId[1]
  const ns = NAMESPACE_EXPR.exec(buildGradleText)
  if (ns) return ns[1]
  return undefined
}

function normalizeModulePath(moduleName?: string): string {
  const cleaned = (moduleName ?? DEFAULT_MODULE).replace(/^:+/, '').replaceAll(':', '/')
  return cleaned || DEFAULT_MODULE
}

function capitalize(value: string): string {
  const first = value[0]
  if (!first) return value
  return first.toUpperCase() + value.slice(1)
}

function resolveGradleTask(input: BuildRunInput): string {
  if (input.task) return input.task
  const mod = (input.module ?? DEFAULT_MODULE).replace(/^:+/, '')
  const variant = capitalize(input.variant ?? DEFAULT_VARIANT)
  if (input.action === 'test') return `:${mod}:test${variant}UnitTest`
  return `:${mod}:assemble${variant}`
}

function gradleCommand(cwd: string, task: string, extraArgs?: string[]): string[] {
  const gradleArgs = [task, '--daemon', '--console=plain', ...(extraArgs ?? [])]
  if (process.platform === 'win32') {
    return ['cmd.exe', '/c', join(cwd, 'gradlew.bat'), ...gradleArgs]
  }
  return [join(cwd, 'gradlew'), ...gradleArgs]
}

async function scanApksIn(dir: string): Promise<string[]> {
  const found: string[] = []
  const glob = new Bun.Glob('**/*.apk')
  try {
    for await (const relative of glob.scan({ cwd: dir, onlyFiles: true })) {
      found.push(join(dir, relative))
    }
  } catch {
    return []
  }
  return found
}

async function pickNewestApk(paths: string[]): Promise<string | undefined> {
  if (paths.length === 0) return undefined
  const preferred = paths.filter(path => !path.endsWith('-androidTest.apk') && !path.endsWith('-unsigned.apk'))
  const candidates = preferred.length > 0 ? preferred : paths

  const withMtime = await Promise.all(
    candidates.map(async path => {
      try {
        const stat = await Bun.file(path).stat()
        return { path, mtimeMs: stat.mtimeMs }
      } catch {
        return { path, mtimeMs: 0 }
      }
    }),
  )
  withMtime.sort((left, right) => right.mtimeMs - left.mtimeMs)
  return withMtime[0]?.path
}

async function findBuiltApk(cwd: string, module?: string, variant?: string): Promise<string | undefined> {
  const modulePath = normalizeModulePath(module)
  const variantDir = (variant ?? DEFAULT_VARIANT).toLowerCase()
  const specificDir = join(cwd, modulePath, 'build', 'outputs', 'apk', variantDir)
  const specific = await scanApksIn(specificDir)
  if (specific.length > 0) return pickNewestApk(specific)

  const moduleApkDir = join(cwd, modulePath, 'build', 'outputs', 'apk')
  const moduleApks = await scanApksIn(moduleApkDir)
  if (moduleApks.length > 0) return pickNewestApk(moduleApks)

  if (!module) {
    const anyGlob = new Bun.Glob('*/build/outputs/apk/**/*.apk')
    const fallback: string[] = []
    try {
      for await (const relative of anyGlob.scan({ cwd, onlyFiles: true })) {
        fallback.push(join(cwd, relative))
      }
    } catch {
      return undefined
    }
    return pickNewestApk(fallback)
  }

  return undefined
}

async function readApplicationIdFromProject(cwd: string, module?: string): Promise<string | undefined> {
  const modulePath = normalizeModulePath(module)
  for (const filename of ['build.gradle.kts', 'build.gradle']) {
    const file = Bun.file(join(cwd, modulePath, filename))
    if (await file.exists()) {
      const parsed = parseApplicationId(await file.text())
      if (parsed) return parsed
    }
  }
  return undefined
}

function summarizeFailure(result: RunCommandResult, diagnostics: BuildDiagnostic[]): string {
  if (result.timedOut) return 'Gradle build timed out'
  if (result.aborted) return 'Gradle build aborted'
  const firstError = diagnostics.find(diag => diag.severity === 'error')
  if (firstError) return firstError.message.split('\n')[0] ?? firstError.message
  return `Gradle exited with code ${result.code ?? -1}`
}

function createGradleRunner({
  apps,
  logcat,
  onStatus,
  runProcess = runCommand,
}: GradleRunnerOptions): GradleRunner {
  const statuses = new Map<string, BuildStatus>()
  let latestCwd: string | undefined

  function emit(next: BuildStatus): BuildStatus {
    const copy: BuildStatus = { ...next }
    statuses.set(copy.cwd, copy)
    latestCwd = copy.cwd
    onStatus?.(copy)
    return copy
  }

  function finish(current: BuildStatus, patch: Partial<BuildStatus>): BuildStatus {
    const finishedAt = Date.now()
    return emit({
      ...current,
      ...patch,
      finishedAt,
      durationMs: finishedAt - current.startedAt,
    })
  }

  async function run(input: BuildRunInput): Promise<BuildStatus> {
    const task = resolveGradleTask(input)
    let current = emit({
      id: crypto.randomUUID(),
      cwd: input.cwd,
      task,
      phase: input.action === 'test' ? 'testing' : 'building',
      startedAt: Date.now(),
      diagnostics: [],
    })

    const argv = gradleCommand(input.cwd, task, input.args)
    const result = await runProcess(argv, { cwd: input.cwd, timeoutMs: GRADLE_TIMEOUT_MS })
    const diagnostics = parseGradleDiagnostics(`${result.stdout}\n${result.stderr}`)

    if (result.code !== 0 || result.timedOut || result.aborted) {
      return finish(current, {
        phase: 'failed',
        diagnostics,
        summary: summarizeFailure(result, diagnostics),
      })
    }

    if (input.action === 'test') {
      return finish(current, {
        phase: 'succeeded',
        diagnostics,
        summary: `Tests passed (${task})`,
      })
    }

    const apkPath = await findBuiltApk(input.cwd, input.module, input.variant)
    if (input.action === 'build') {
      return finish(current, {
        phase: 'succeeded',
        diagnostics,
        apkPath,
        summary: apkPath ? `Built ${apkPath}` : `Build succeeded (${task})`,
      })
    }

    if (!input.serial) {
      return finish(current, {
        phase: 'failed',
        diagnostics,
        apkPath,
        summary: 'serial is required for install_run',
      })
    }

    if (!apkPath) {
      return finish(current, {
        phase: 'failed',
        diagnostics,
        summary: `Build succeeded (${task}) but no APK was found`,
      })
    }

    const packageName = input.packageName ?? (await readApplicationIdFromProject(input.cwd, input.module))
    current = emit({
      ...current,
      phase: 'installing',
      diagnostics,
      apkPath,
      packageName,
    })

    logcat.markAction(input.serial)
    await logcat.ensureRunning(input.serial)

    const installResult = await apps.act({
      serial: input.serial,
      action: 'install',
      apkPath,
    })
    if (!installResult.ok) {
      return finish(current, {
        phase: 'failed',
        summary: installResult.detail ?? 'APK installation failed',
      })
    }

    if (packageName) {
      const launchResult = await apps.act({
        serial: input.serial,
        action: 'launch',
        packageName,
        activity: input.activity,
      })
      if (!launchResult.ok) {
        return finish(current, {
          phase: 'failed',
          summary: launchResult.detail ?? `Failed to launch ${packageName}`,
        })
      }
    }

    const crashTail = await logcat.tail({
      serial: input.serial,
      packageName,
      sinceLastAction: true,
      crashesOnly: true,
    })
    const crashes = crashTail.crashes.length > 0 ? crashTail.crashes : undefined
    const summary = crashes
      ? `Installed and launched ${packageName ?? apkPath} (${crashes.length} crash(es) detected)`
      : `Installed and launched ${packageName ?? apkPath}`

    return finish(current, {
      phase: 'succeeded',
      crashes,
      summary,
    })
  }

  function status(cwd?: string): BuildStatus | undefined {
    if (cwd) return statuses.get(cwd)
    return latestCwd ? statuses.get(latestCwd) : undefined
  }

  return { run, status }
}

export {
  createGradleRunner,
  findBuiltApk,
  parseApplicationId,
  parseGradleDiagnostics,
  type BuildActionKind,
  type BuildRunInput,
  type GradleRunner,
  type GradleRunnerOptions,
  type ProcessRunner,
}
