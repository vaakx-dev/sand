import type { Effect, Tool } from '@sand/tools/contract'
import { z } from 'zod'
import type { JobsContext } from '../context'
import type { Delivery } from '../deliver'
import type { Store } from '../store'
import { group, jobLine } from './line'
import { runWait } from './wait'

const ACTIONS = ['list', 'read', 'wait', 'stop'] as const

type Action = (typeof ACTIONS)[number]

const EFFECTS: Record<Action, Effect> = {
  list: 'read',
  read: 'read',
  wait: 'read',
  stop: 'run',
}

const EARLIER_NOTE = "Some earlier jobs may be missing; find their results in this thread's earlier messages."

const input = z.object({
  action: z.enum(ACTIONS).describe('list, read, wait or stop'),
  id: z.string().min(1).optional().describe('Job id, for read, stop or wait'),
  job: z.string().optional().describe('Job id, for read or stop'),
  cursor: z.number().int().min(0).optional().describe('Cursor from your last read of this job, for read'),
  ids: z.array(z.string().min(1)).min(1).optional().describe('Job ids to wait for, for wait'),
  jobs: z.array(z.string()).min(1).optional().describe('Job ids to wait for, for wait'),
  mode: z.enum(['any', 'all']).optional().describe('Wait mode when multiple jobs are given: any (return on first completion) or all (default, wait for all)'),
  any: z.boolean().optional().describe('Return when the first job finishes instead of all, for wait'),
  until: z.string().optional().describe("Case-insensitive regex to return when output matches, like 'listening on|ready', for wait"),
  timeoutSeconds: z.number().positive().optional().describe('Optional wait timeout in seconds; omit to wait indefinitely'),
  timeout_ms: z.number().int().positive().optional().describe('Optional wait timeout in ms; omit to wait indefinitely'),
})

type Input = z.infer<typeof input>

function need<T>(value: T | undefined, field: string, action: Action): T {
  if (value === undefined) throw new Error(`${action} requires ${field}.`)
  return value
}

function waitTargets(given: Input) {
  const ids = [
    ...(given.id ? [given.id] : []),
    ...(given.job ? [given.job] : []),
    ...(given.ids ?? []),
    ...(given.jobs ?? []),
  ]
  const unique = [...new Set(ids)]
  if (!unique.length) throw new Error('wait requires id or ids.')
  return unique
}

function waitTimeoutMs(given: Input) {
  if (given.timeout_ms !== undefined) return given.timeout_ms
  if (given.timeoutSeconds !== undefined) return Math.round(given.timeoutSeconds * 1000)
  return undefined
}

function listJobs(ctx: JobsContext, store: Store, started: number, conversationId: string) {
  const jobs = store.list(conversationId)
  const lines = jobs.length ? jobs.map(jobLine) : ['No background jobs in this thread.']
  return [...lines, ...(ctx.sessions.require(conversationId).created < started ? [EARLIER_NOTE] : [])].join('\n')
}

function stopJob(store: Store, conversationId: string, job: string) {
  const entry = store.own(conversationId, job)
  if (entry.job.status !== 'running') return `${job} already ${entry.job.status}.`
  store.stop(entry.job)
  return `Stopped ${job}.`
}

function jobTool(ctx: JobsContext, store: Store, delivery: Delivery, started: number): Tool<typeof input> {
  return {
    name: 'job',
    description: "List, read output from, wait for, or stop this thread's background commands.",
    group,
    input,
    needs: ['thread'],
    timeoutMs: Infinity,
    act: ({ action }) => ({ effect: EFFECTS[action] }),
    run(given, context) {
      const { action } = given
      if (action === 'list') return listJobs(ctx, store, started, context.conversation.id)
      if (action === 'read') return store.own(context.conversation.id, need(given.id ?? given.job, 'id', action)).spec.read(given.cursor)
      if (action === 'stop') return stopJob(store, context.conversation.id, need(given.id ?? given.job, 'id', action))
      const early = given.mode === 'any' || Boolean(given.any)
      return runWait(ctx, store, delivery, { jobs: waitTargets(given), early, until: given.until, timeoutMs: waitTimeoutMs(given) }, context)
    },
  }
}

function jobTools(ctx: JobsContext, store: Store, delivery: Delivery) {
  ctx.effect(() =>
    ctx.tools.group({
      name: group,
      label: 'Background jobs',
      summary: 'list, read, wait for and stop your background commands',
      load: 'on-demand',
    }),
  )
  const started = Date.now()
  ctx.effect(() => ctx.tools.register(jobTool(ctx, store, delivery, started)))
}

export { jobTools }
