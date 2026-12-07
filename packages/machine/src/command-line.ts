import { readFile } from 'node:fs/promises'

const commandOutput = async (command: string[]) => {
  try {
    const proc = Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', windowsHide: true })
    const text = await new Response(proc.stdout).text()
    if ((await proc.exited) !== 0) return undefined
    const trimmed = text.trim()
    return trimmed || undefined
  } catch {
    return undefined
  }
}

const linuxCommandLine = (pid: number) =>
  readFile(`/proc/${pid}/cmdline`, 'utf8').then(
    text => text.split('\0').join(' ').trim() || undefined,
    () => undefined,
  )

const windowsQuery = (pid: number) => `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`

const processCommandLine = (pid: number): Promise<string | undefined> => {
  if (process.platform === 'win32') return commandOutput(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', windowsQuery(pid)])
  if (process.platform === 'linux') return linuxCommandLine(pid)
  return commandOutput(['ps', '-ww', '-o', 'command=', '-p', String(pid)])
}

export { processCommandLine }
