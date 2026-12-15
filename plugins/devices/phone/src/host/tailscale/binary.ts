import { runCommand } from '@sand/process-tree'
import { errorMessage } from '@sand/util'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const macApp = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export const findTailscale = () => {
  const found = Bun.which('tailscale')
  if (found) return found
  if (process.platform === 'darwin' && existsSync(macApp)) return macApp
  if (process.platform === 'win32') {
    const windows = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')
    if (existsSync(windows)) return windows
  }
  return undefined
}

export const runTailscale = async (binary: string, args: string[], timeout: number): Promise<CommandResult> => {
  try {
    const { code, stdout, stderr, timedOut } = await runCommand([binary, ...args], { timeoutMs: timeout })
    return { code, stdout, stderr, timedOut }
  } catch (error) {
    return { code: null, stdout: '', stderr: errorMessage(error), timedOut: false }
  }
}
