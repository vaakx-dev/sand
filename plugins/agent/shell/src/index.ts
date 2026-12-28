import { availableParallelism } from 'node:os'
import { defaultSlots } from '@sand/command-keeper/contract'
import { hostChannel } from '@sand/host-runtimes/contract'
import { backgroundJobs } from '@sand/jobs/contract'
import { logins } from '@sand/logins/contract'
import { processes, type TrackedJob } from '@sand/processes/contract'
import { tools } from '@sand/tools/contract'
import { joinDisposers, oneLine } from '@sand/util'
import { definePlugin } from 'drydock'
import { z } from 'zod'
import { createCommands, hostKeeping, localKeeping } from './commands'
import { SHELL_TOOL, shellRunner } from './contract'
import { detect, sidePowerShell } from './detect'
import { shellRunnerOf } from './runner'
import { shellTool } from './tool'

const LABEL_CHARS = 80
const defaults = defaultSlots(availableParallelism())

const FILE_TOOLS_FIRST =
  'To find files use glob, to search file contents use grep, to read a file or list a folder use read, and to change files use edit or write: they are faster, skip gitignored files and keep output short.'

export default definePlugin({
  name: 'shell',
  inject: { tools },
  config: z.object({
    shell: z.string().optional(),
    silence_ms: z.number().int().positive().default(120_000),
    limit_ms: z.number().int().positive().default(1_200_000),
    max_output: z.number().int().positive().default(10_000),
    max_concurrent: z.number().int().positive().default(defaults.concurrent),
    max_heavy_concurrent: z.number().int().positive().default(defaults.heavy),
  }),
  apply(ctx, config) {
    const shell = detect(config.shell)
    const capacity = { concurrent: config.max_concurrent, heavy: config.max_heavy_concurrent }
    const trackFor = (conversation: string, command: string) => (pid: number, job?: TrackedJob) =>
      ctx.get(processes)?.track({ conversation, pid, label: oneLine(command, LABEL_CHARS), kind: 'command', job })
    const jobs = (conversation: string) => ctx.get(backgroundJobs)?.list(conversation) ?? []
    const powerShell = sidePowerShell(shell)
    const shells = [
      {
        spec: {
          name: SHELL_TOOL,
          description: `Run a shell command in the working directory, each call in a fresh process. ${FILE_TOOLS_FIRST}`,
          environment: `Shell: ${shell.name}`,
        },
        shell,
      },
      ...(powerShell
        ? [
            {
              spec: {
                name: 'powershell',
                description:
                  `Run PowerShell commands in the working directory, each call in a fresh process. Use it instead of calling powershell through shell. ${FILE_TOOLS_FIRST}`,
              },
              shell: powerShell,
            },
          ]
        : []),
    ]
    ctx.watch(hostChannel, channel => {
      const commands = createCommands({
        capacity,
        keeping: channel ? hostKeeping(channel) : localKeeping,
        track: ({ conversation, command }, pid) => trackFor(conversation, command)(pid),
        report: error => ctx.report(error),
      })
      const runner = shellRunnerOf(shell, commands)
      const register = ctx.watch(logins, found => {
        const options = { limits: config, logins: found, foreground: runner.foreground, trackFor, jobs }
        return joinDisposers(...shells.map(entry => ctx.tools.register(shellTool(ctx, { ...entry, ...options }))))
      })
      return joinDisposers(ctx.provide(shellRunner, runner), register, commands.close)
    })
  },
})
