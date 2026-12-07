import { clipResult } from '@sand/chats/contract'
import { messagedNote, type ToolContext } from '@sand/tools/contract'
import { duration } from '@sand/util'
import type { JobsContext } from '../context'
import { jobEnd, jobOutput } from '../contract'
import type { Delivery } from '../deliver'
import type { Entry, Store } from '../store'
import { jobLine } from './line'
import { showProgress } from './progress'

interface WaitInput {
  jobs: string[]
  early?: boolean
  until?: string
  timeoutMs?: number
}

interface Wait {
  entries: Entry[]
  early: boolean
  pattern?: RegExp
}

interface Stops {
  signal: AbortSignal
  messaged: AbortSignal
}

const MATCH_WINDOW = 1_000
const MATCHED_TAIL = 2_000
const MESSAGED_REASON = `${messagedNote} Running jobs keep running.`

function endReason({ entries, early }: Wait) {
  const ended = entries.filter(({ job }) => job.status !== 'running')
  if (ended.length === entries.length) return 'All finished.'
  if (early && ended.length) return `${ended.map(({ job }) => job.id).join(', ')} finished; the others keep running.`
}

function settle(ctx: JobsContext, wait: Wait, timeoutMs: number | undefined, { signal, messaged }: Stops) {
  return new Promise<string>(resolve => {
    let settled = false
    const { entries, pattern } = wait
    const matches = ({ job, spec }: Entry, length: number) => !!pattern && job.status === 'running' && pattern.test(Bun.stripANSI(spec.output(length)))
    const matched = ({ job }: Entry) => `${job.id} output matched; it keeps running.`
    const finish = (reason: string) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      for (const stop of stops) void stop()
      signal.removeEventListener('abort', abort)
      messaged.removeEventListener('abort', heard)
      resolve(reason)
    }
    const abort = () => finish('Interrupted.')
    const heard = () => finish(MESSAGED_REASON)
    const timer = timeoutMs === undefined ? undefined : setTimeout(() => finish(`Timed out after ${duration(timeoutMs)}; running jobs keep running.`), timeoutMs)
    const stops = [
      ctx.on(jobEnd, () => {
        const reason = endReason(wait)
        if (reason) finish(reason)
      }),
      ctx.on(jobOutput, (id, text) => {
        const entry = entries.find(({ job }) => job.id === id)
        if (entry && matches(entry, text.length + MATCH_WINDOW)) finish(matched(entry))
      }),
    ]
    signal.addEventListener('abort', abort, { once: true })
    messaged.addEventListener('abort', heard, { once: true })
    const ended = endReason(wait)
    const ready = entries.find(entry => matches(entry, Infinity))
    if (signal.aborted) finish('Interrupted.')
    else if (ended) finish(ended)
    else if (ready) finish(matched(ready))
    else if (messaged.aborted) finish(MESSAGED_REASON)
  })
}

async function runWait(
  ctx: JobsContext,
  store: Store,
  delivery: Delivery,
  { jobs, early = false, until, timeoutMs }: WaitInput,
  { conversation, signal, messaged, progress }: ToolContext,
) {
  const uniqueJobs = [...new Set(jobs)]
  const entries = uniqueJobs.map(id => store.own(conversation.id, id))
  const pattern = until === undefined ? undefined : new RegExp(until, 'i')
  const stopProgress = showProgress(ctx, entries, progress)
  const reason = await settle(ctx, { entries, early: early || !!pattern, pattern }, timeoutMs, { signal, messaged })
  stopProgress()
  signal.throwIfAborted()
  const reports = entries.map(({ job, spec, output }) => {
    if (job.status !== 'running') {
      delivery.withdraw(job.id)
      return `${jobLine(job)}\n${clipResult(output ?? '')}`
    }
    if (pattern) return `${jobLine(job)}\n${spec.output(MATCHED_TAIL)}`
    return jobLine(job)
  })
  return [reason, ...reports].join('\n\n')
}

export { runWait }
