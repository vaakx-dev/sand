import { hasChildren } from '@sand/machine'
import { spawnIn } from '@sand/util/host'
import type { Size } from '../contract'
import { shellCommand, shellEnv } from './shell'
import type { Pc, PtyEvents } from './terminals'

const spawn = (cwd: string, { cols, rows }: Size, events: PtyEvents) => {
  const decoder = new TextDecoder()
  const terminal = new Bun.Terminal({ cols, rows, data: (_, bytes) => events.output(decoder.decode(bytes, { stream: true })) })
  const command = shellCommand(process.platform, process.env, Bun.which)
  try {
    const shell = spawnIn(cwd, () => Bun.spawn(command, { cwd, env: shellEnv(process.env), terminal }))
    void shell.exited.then(code => {
      terminal.close()
      events.exit(code)
    })
    return {
      write: (data: string) => void terminal.write(data),
      resize: (size: Size) => terminal.resize(size.cols, size.rows),
      busy: () => hasChildren(shell.pid),
      kill() {
        terminal.close()
        shell.kill()
      },
    }
  } catch (error) {
    terminal.close()
    throw error
  }
}

export const system: Pc = { platform: process.platform, spawn }
