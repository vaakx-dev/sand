import type { ProcessPriority } from './job-object'
import { drain, spawn, stream } from './tree'

interface RunCommandOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  stdin?: string
  timeoutMs?: number
  signal?: AbortSignal
  verbatim?: boolean
  priority?: ProcessPriority
  onStdout?: (text: string) => void
  onStderr?: (text: string) => void
}

interface RunCommandResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  aborted: boolean
}

const abortedResult = (): RunCommandResult => ({ code: null, stdout: '', stderr: '', timedOut: false, aborted: true })

async function runCommand(argv: string[], options: RunCommandOptions = {}): Promise<RunCommandResult> {
  if (options.signal?.aborted) return abortedResult()

  const stdin = options.stdin === undefined ? 'ignore' : new Blob([options.stdin])
  const { child, killTree } = spawn(argv, stdin, {
    cwd: options.cwd,
    env: options.env,
    verbatim: options.verbatim,
    priority: options.priority,
  })

  let stdout = ''
  let stderr = ''
  const streams = [
    stream(child.stdout, chunk => {
      stdout += chunk
      options.onStdout?.(chunk)
    }),
    stream(child.stderr, chunk => {
      stderr += chunk
      options.onStderr?.(chunk)
    }),
  ]

  let timedOut = false
  let aborted = false
  let killing: Promise<void> | undefined

  const stop = () => {
    killing ??= killTree()
  }

  const onAbort = () => {
    aborted = true
    stop()
  }

  options.signal?.addEventListener('abort', onAbort, { once: true })
  if (options.signal?.aborted) onAbort()

  const timer =
    options.timeoutMs !== undefined
      ? setTimeout(() => {
          timedOut = true
          stop()
        }, options.timeoutMs)
      : undefined

  try {
    const code = await child.exited
    if (killing) await killing
    await drain(streams)
    return { code: timedOut || aborted ? null : code, stdout, stderr, timedOut, aborted }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

export { runCommand, type RunCommandOptions, type RunCommandResult }
