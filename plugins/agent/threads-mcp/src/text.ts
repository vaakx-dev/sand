import type { Compacted } from '@sand/compaction/contract'
import type { PendingAction, ThreadRow } from '@sand/orchestrator/contract'
import { timestamp } from '@sand/util'

const PENDING_DONE: Record<PendingAction, string> = { withdraw: 'Withdrew', hold: 'Held', release: 'Released' }

const flagsOf = ({ status, pinned, archived, snoozed }: ThreadRow) =>
  [status, pinned && 'pinned', archived && 'archived', snoozed && `snoozed until ${timestamp(snoozed)}`].filter(Boolean).join(', ')

const placeOf = ({ cwd, project, pc }: ThreadRow) => [`in ${cwd}`, project && `project ${project}`, pc && `on ${pc}`].filter(Boolean).join(', ')

const threadLine = (row: ThreadRow) => `${row.thread} "${row.title}": ${flagsOf(row)}; ${placeOf(row)}; updated ${timestamp(row.updated)}`

const threadsText = (rows: ThreadRow[]) => (rows.length ? rows.map(row => `- ${threadLine(row)}`).join('\n') : 'No threads.')

const stopText = (thread: string, stopped: boolean) => (stopped ? `Stopped thread ${thread}.` : `Thread ${thread} had no running turn.`)

const pendingText = ({ thread, pending, action, changed }: { thread: string; pending: string; action: PendingAction; changed: boolean }) =>
  changed ? `${PENDING_DONE[action]} pending ${pending} of thread ${thread}.` : `Thread ${thread} has no pending ${pending} to ${action}.`

const compactText = ({ before, after }: Compacted) => `Compacted from ${before.toLocaleString('en')} to ${after.toLocaleString('en')} tokens.`

export { compactText, pendingText, stopText, threadLine, threadsText }
