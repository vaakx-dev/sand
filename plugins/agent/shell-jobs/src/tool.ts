import type { Sessions } from '@sand/chats/contract'
import { type BackgroundJobs, newJobId } from '@sand/jobs/contract'
import { resourceInput, resourceRules } from '@sand/command-keeper/contract'
import { shellRefusal, type ShellRunner, sleepPollingError } from '@sand/shell/contract'
import type { Tool } from '@sand/tools/contract'
import { oneLine } from '@sand/util'
import type { Context } from 'drydock'
import { z } from 'zod'
import { commandWork } from './work'

const input = z.object({
  command: z.string().describe('Command to run'),
  resource: resourceInput(z),
  label: z.string().optional().describe('A short title for the job (default: the command)'),
})

export const backgroundTool = (ctx: Context, jobs: BackgroundJobs, runner: ShellRunner, sessions: Sessions): Tool<typeof input> => ({
  name: 'run_background',
  description:
    "Start a long-running command, like a dev server, watcher or long build, in the background in the shell tool's shell. Returns a job id at once; its exit arrives as a <task-notification>. " + resourceRules,
  parallel: 'immediate',
  input,
  needs: ['thread', 'pc'],
  act: ({ command }) => ({ effect: 'run', summary: command }),
  hint: () => ({ tools: ['job'], purpose: 'to wait for, read or stop it' }),
  async run({ command, label, resource }, { conversation, cwd, call, signal }) {
    const sleepError = sleepPollingError(command, jobs.list(conversation.id))
    if (sleepError) throw new Error(sleepError)
    const refusal = await ctx.bail(shellRefusal, cwd)
    if (refusal) throw new Error(refusal)
    const parent = sessions.require(conversation.id)
    const spec = { id: newJobId(), label: label ?? oneLine(command, 80), command, cwd, origin: call.id }
    const launch = { ...spec, conversation: parent.id, resource }
    const { work, onText, read, output } = commandWork(ctx, launch)
    const running = await runner.start(launch, onText, signal)
    const job = jobs.start({ ...spec, parent, work: work(running), outlives: runner.outlives, read, output, stopped: running.exited })
    return `Started ${job.id}. Its exit arrives as a <task-notification>. Wait for it with job_wait(id: "${job.id}") (or pass until), read its output with job_read(id: "${job.id}"), and stop it with job_stop(id: "${job.id}") when you no longer need it.`
  },
})
