import type { Server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import { worktreesList, worktreesRemove, worktreesSizes, worktreesStatus } from './contract'
import type { WorktreeDeps } from './deps'
import { listWorktrees } from './list/list'
import { removeWorktree } from './remove/remove'
import type { Survey } from './status/survey'

export const serveWorktrees = (server: Server, deps: WorktreeDeps, survey: Survey) =>
  joinDisposers(
    server.handle(worktreesList, ({ cwd }) => listWorktrees(deps, cwd)),
    server.handle(worktreesRemove, request => removeWorktree(deps, request)),
    server.handle(worktreesStatus, () => survey.status()),
    server.handle(worktreesSizes, () => survey.sizes()),
  )
