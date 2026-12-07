import { runCommand } from '@sand/process-tree'

interface GhResult {
  code: number
  out: string
  err: string
}

const quiet = { GH_NO_UPDATE_NOTIFIER: '1', GH_SPINNER_DISABLED: '1', NO_COLOR: '1' }

export const ghPath = () => Bun.which('gh') ?? undefined

export const runGh = async (path: string, args: string[], timeoutMs = 15_000): Promise<GhResult> => {
  const { code, stdout, stderr } = await runCommand([path, ...args], { env: quiet, timeoutMs })
  return { code: code ?? -1, out: stdout, err: stderr }
}
