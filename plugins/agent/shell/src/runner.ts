import { type Capacity, heavyCommand } from '@sand/command-keeper/contract'
import type { Commands } from './commands'
import type { ShellRunner } from './contract'
import type { Shell } from './detect'
import { run, type RunOptions } from './run'

interface Request extends RunOptions {
  resource?: string
  onWait?: (message: string) => void
}

function shellRunnerOf(shell: Shell, commands: Commands, capacity: Capacity) {
  function foreground(target: Shell, command: string, { resource, signal, onWait, ...options }: Request) {
    const heavy = heavyCommand(command)
    return commands.foreground({ signal, onWait, resource, capacity, heavy }, active => run(target.argv(command), {
      ...options, verbatim: target.verbatim, signal: active, killOnClose: heavy || !!resource,
    }))
  }

  const runner: ShellRunner = {
    name: shell.name,
    async run(command, { timeoutMs, ...options }) {
      const { stopped, stdout, stderr, code } = await foreground(shell, command, { ...options, silence: timeoutMs, limit: timeoutMs })
      return { stdout, stderr, code, timedOut: stopped !== undefined }
    },
    start: (spec, onText, onWait) => commands.start({ ...spec, capacity, argv: shell.argv(spec.command), verbatim: shell.verbatim ?? false }, onText, onWait),
    attach: commands.attach,
    follow: commands.follow,
    outlives: commands.outlives,
  }
  return { ...runner, foreground }
}

type Foreground = ReturnType<typeof shellRunnerOf>['foreground']

export { shellRunnerOf }
export type { Foreground }
