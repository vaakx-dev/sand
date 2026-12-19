const TIMEOUT_MS = 2_000

async function probe(command: string[], timeout = TIMEOUT_MS) {
  try {
    const proc = Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', windowsHide: true, timeout, killSignal: 'SIGKILL' })
    const text = await new Response(proc.stdout).text()
    if ((await proc.exited) !== 0) return undefined
    const trimmed = text.trim()
    return trimmed || undefined
  } catch {
    return undefined
  }
}

export { probe }
