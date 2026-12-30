import type { Commands } from './commands'
import type { ShellRunner } from './contract'
import type { Shell } from './detect'
import { run, type RunOptions } from './run'

interface Request extends RunOptions {
  resource?: string
  owner?: string
}

function shellRunnerOf(shell: Shell, commands: Commands) {
  async function foreground(target: Shell, command: string, { resource, signal, owner = target.name, ...options }: Request) {
    const execute = (active: AbortSignal) => run(target.argv(command), { ...options, verbatim: target.verbatim, signal: active })
    signal.throwIfAborted()
    if (!resource) return execute(signal)
    return commands.foreground({ signal, resource, owner }, execute)
  }

  const runner: ShellRunner = {
    name: shell.name,
    async run(command, { timeoutMs, ...options }) {
      const { stopped, stdout, stderr, code } = await foreground(shell, command, { ...options, silence: timeoutMs, limit: timeoutMs })
      return { stdout, stderr, code, timedOut: stopped !== undefined }
    },
    start: (spec, onText, signal) => commands.start({ ...spec, argv: shell.argv(spec.command), verbatim: shell.verbatim ?? false }, onText, signal),
    attach: commands.attach,
    follow: commands.follow,
    outlives: commands.outlives,
  }
  return { ...runner, foreground }
}

type Foreground = ReturnType<typeof shellRunnerOf>['foreground']

export { shellRunnerOf }
export type { Foreground }
