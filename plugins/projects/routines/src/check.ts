import type { Vetted } from '@sand/permissions/contract'
import type { ShellRunner } from '@sand/shell/contract'
import { head } from '@sand/util'
import { homedir } from 'node:os'

type Checked = { kind: 'found'; output: string } | { kind: 'quiet'; reason: string } | { kind: 'unvetted' }

interface Checking {
  runner: ShellRunner | undefined
  vetted: Vetted
  cwd?: string
}

const TIMEOUT_MS = 60_000
const SHOWN_LENGTH = 4_000
const NO_SHELL = "This sand can't run commands, so the check can't run"
const DENIED = "A saved rule denies this project agent's shell calls, so the check can't run"

const runCheck = async ({ runner, vetted, cwd }: Checking, command: string, signal: AbortSignal): Promise<Checked> => {
  if (vetted === 'deny') return { kind: 'quiet', reason: DENIED }
  if (vetted === 'ask') return { kind: 'unvetted' }
  if (!runner) throw new Error(NO_SHELL)
  const outcome = await runner.run(command, { cwd: cwd || homedir(), signal, timeoutMs: TIMEOUT_MS })
  if (outcome.timedOut) throw new Error(`The check ran longer than ${TIMEOUT_MS / 1000} s`)
  const output = outcome.stdout.replaceAll('\r\n', '\n').trim()
  if (outcome.code !== 0) return { kind: 'quiet', reason: `The check exited with code ${outcome.code}` }
  if (!output) return { kind: 'quiet', reason: 'The check found nothing' }
  return { kind: 'found', output: head(output, SHOWN_LENGTH) }
}

export { runCheck, type Checked, type Checking }
