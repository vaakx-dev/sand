import { agents } from '@sand/agents/contract'
import type { InputOf } from '@sand/host-hub/contract'
import { worktrees } from '@sand/worktrees/contract'
import type { OrchestratorContext } from './context'
import { failure, type threadUpdate } from './contract'
import { findThread } from './find'
import { rowOf } from './list'
import { matchSettings } from './settings'
import { stopThread } from './stop'

type Update = InputOf<typeof threadUpdate>

const moveToWorktree = (ctx: OrchestratorContext, id: string, branch: string | undefined) => {
  const found = ctx.get(worktrees)
  if (!found) throw failure('invalid_request', 'Worktrees are turned off')
  return found.move(id, branch)
}

const changesListing = ({ title, pinned, archived }: Update) => [title, pinned, archived].some(value => value !== undefined)

export const updateThread = async (ctx: OrchestratorContext, update: Update) => {
  const { session, title, pinned, snoozed, archived, worktree, branch, ...asked } = update
  const thread = findThread(ctx, session)
  const role = ctx.get(agents)?.get(thread.id)?.role
  if (role && role !== 'thread' && role !== 'sub' && changesListing(update))
    throw failure('invalid_request', `A ${role}'s chat has no title, pin or archive; rename it in its profile`)
  const { id } = thread
  ctx.modelSettings.change(thread, matchSettings(ctx, asked))
  if (title !== undefined) ctx.sessions.rename(id, title)
  if (pinned !== undefined) ctx.sessions.pin(id, pinned)
  if (snoozed !== undefined) ctx.sessions.snooze(id, snoozed)
  if (archived) await stopThread(ctx, thread)
  if (archived !== undefined) await ctx.sessions.archive(id, archived)
  if (worktree || branch) await moveToWorktree(ctx, id, branch)
  return rowOf(ctx, ctx.sessions.list().find(summary => summary.id === id)!)
}
