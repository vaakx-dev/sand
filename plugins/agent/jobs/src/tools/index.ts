import type { Tool } from '@sand/tools/contract'
import { joinDisposers } from '@sand/util'
import { z } from 'zod'
import type { JobsContext } from '../context'
import type { Delivery } from '../deliver'
import type { Store } from '../store'
import { group, jobLine } from './line'
import { runWait } from './wait'

const DEFAULT_LIMIT = 30
const MAX_LIMIT = 100
const EARLIER_NOTE = "Some earlier jobs may be missing; find their results in this thread's earlier messages."

const listInput = z.object({
  status: z.enum(['running', 'all']).optional().describe('Filter by status: running or all (default: all)'),
  limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`Maximum jobs to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT})`),
})

const readInput = z.object({
  id: z.string().min(1).describe('Job id'),
  cursor: z.number().int().min(0).optional().describe('Cursor from your last read of this job'),
})

const waitInput = z.object({
  id: z.string().min(1).optional().describe('Job id to wait for'),
  ids: z.array(z.string().min(1)).min(1).optional().describe('Job ids to wait for'),
  mode: z.enum(['any', 'all']).optional().describe('Wait mode when multiple jobs are given: any (return on first completion) or all (default, wait for all)'),
  until: z.string().optional().describe("Case-insensitive regex to return when output matches, like 'listening on|ready'"),
  timeoutSeconds: z.number().positive().optional().describe('Optional wait timeout in seconds; omit to wait indefinitely'),
})

const stopInput = z.object({
  id: z.string().min(1).describe('Job id to stop'),
})

type WaitInput = z.infer<typeof waitInput>

function waitTargets(given: WaitInput) {
  const unique = [...new Set([...(given.id ? [given.id] : []), ...(given.ids ?? [])])]
  if (!unique.length) throw new Error('job_wait requires id or ids.')
  return unique
}

function waitTimeoutMs(given: WaitInput) {
  return given.timeoutSeconds === undefined ? undefined : Math.round(given.timeoutSeconds * 1000)
}

function listJobs(
  ctx: JobsContext,
  store: Store,
  started: number,
  conversationId: string,
  { status = 'all', limit = DEFAULT_LIMIT }: z.infer<typeof listInput>,
) {
  const all = store.list(conversationId)
  const filtered = status === 'running' ? all.filter(job => job.status === 'running') : all
  const shown = filtered.slice(0, limit)
  const lines = shown.length ? shown.map(jobLine) : [status === 'running' ? 'No running background jobs in this thread.' : 'No background jobs in this thread.']
  if (filtered.length > shown.length) lines.push(`Showing ${shown.length} of ${filtered.length} jobs.`)
  if (ctx.sessions.require(conversationId).created < started) lines.push(EARLIER_NOTE)
  return lines.join('\n')
}

async function stopJob(store: Store, conversationId: string, job: string) {
  const entry = store.own(conversationId, job)
  if (entry.job.status !== 'running') return `${job} already ${entry.job.status}.`
  store.stop(entry.job)
  await entry.spec.stopped
  return `Stopped ${job}.`
}

function jobListTool(ctx: JobsContext, store: Store, started: number): Tool<typeof listInput> {
  return {
    name: 'job_list',
    description: "List this thread's background commands.",
    group,
    input: listInput,
    needs: ['thread'],
    parallel: true,
    act: () => ({ effect: 'read' }),
    run: (given, context) => listJobs(ctx, store, started, context.conversation.id, given),
  }
}

function jobReadTool(store: Store): Tool<typeof readInput> {
  return {
    name: 'job_read',
    description: 'Read output from a background command.',
    group,
    input: readInput,
    needs: ['thread'],
    parallel: true,
    act: () => ({ effect: 'read' }),
    run: (given, context) => store.own(context.conversation.id, given.id).spec.read(given.cursor),
  }
}

function jobWaitTool(ctx: JobsContext, store: Store, delivery: Delivery): Tool<typeof waitInput> {
  return {
    name: 'job_wait',
    description: 'Wait for one or more background commands to finish or match an output pattern.',
    group,
    input: waitInput,
    needs: ['thread'],
    timeoutMs: Infinity,
    act: () => ({ effect: 'read' }),
    run: (given, context) =>
      runWait(
        ctx,
        store,
        delivery,
        { jobs: waitTargets(given), early: given.mode === 'any', until: given.until, timeoutMs: waitTimeoutMs(given) },
        context,
      ),
  }
}

function jobStopTool(store: Store): Tool<typeof stopInput> {
  return {
    name: 'job_stop',
    description: 'Stop a running background command.',
    group,
    input: stopInput,
    needs: ['thread'],
    act: () => ({ effect: 'run' }),
    run: (given, context) => stopJob(store, context.conversation.id, given.id),
  }
}

function jobTools(ctx: JobsContext, store: Store, delivery: Delivery) {
  ctx.effect(() =>
    ctx.tools.group({
      name: group,
      label: 'Background jobs',
      summary: 'list, read, wait for and stop your background commands',
      load: 'always',
    }),
  )
  const started = Date.now()
  ctx.effect(() =>
    joinDisposers(
      ctx.tools.register(jobListTool(ctx, store, started)),
      ctx.tools.register(jobReadTool(store)),
      ctx.tools.register(jobWaitTool(ctx, store, delivery)),
      ctx.tools.register(jobStopTool(store)),
    ),
  )
}

export { jobTools }
