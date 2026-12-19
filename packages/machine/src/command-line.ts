import { readFile } from 'node:fs/promises'
import { probe } from './probe'

const linuxCommandLine = (pid: number) =>
  readFile(`/proc/${pid}/cmdline`, 'utf8').then(
    text => text.split('\0').join(' ').trim() || undefined,
    () => undefined,
  )

const POWERSHELL_TIMEOUT_MS = 10_000

const windowsQuery = (pid: number) => `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`

const processCommandLine = (pid: number): Promise<string | undefined> => {
  if (process.platform === 'win32') return probe(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', windowsQuery(pid)], POWERSHELL_TIMEOUT_MS)
  if (process.platform === 'linux') return linuxCommandLine(pid)
  return probe(['ps', '-ww', '-o', 'command=', '-p', String(pid)])
}

export { processCommandLine }
