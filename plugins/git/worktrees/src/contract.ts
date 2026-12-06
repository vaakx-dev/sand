import type { Session, SessionInfo } from '@sand/chats/contract'
import { request, schema, type, wireEvent } from '@sand/host-hub/contract'
import { service } from 'drydock'

export { unsaved } from './status/unsaved'

export interface Worktree {
  path: string
  main: string
  branch?: string
  base?: string
  head?: string
  sand: boolean
  sessions: string[]
  created?: number
  removed?: number
}

export interface RemoveCheck {
  running: boolean
  uncommitted: number
  unpushed: number
}

export type RemoveResult = { removed: true } | { removed: false; check: RemoveCheck; message: string }

export interface WorktreeStatus {
  path: string
  main: string
  branch?: string
  base?: string
  ahead?: number
  check: RemoveCheck
}

const cwd = schema(z => z.string())

export const worktreesList = request('worktrees.list', { input: z => z.object({ cwd: cwd(z) }), output: type<Worktree[]>(), place: 'thread' })

export interface WorktreeThreadInput {
  cwd: string
  branch?: string
  from?: string
  open?: (cwd: string, project: string | null) => Session
}

export interface Worktrees {
  thread(input: WorktreeThreadInput): Promise<SessionInfo>
  move(session: string, branch?: string): Promise<void>
}

export const worktrees = service<Worktrees>('worktrees')

export const worktreesRemove = request('worktrees.remove', {
  input: z => z.object({ path: z.string(), force: z.boolean().optional() }),
  output: type<RemoveResult>(),
  place: 'thread',
})

export const worktreesStatus = request('worktrees.status', { input: z => z.object({}), output: type<WorktreeStatus[]>(), place: 'thread' })

export const worktreesSizes = request('worktrees.sizes', { input: z => z.object({}), output: type<Record<string, number>>(), place: 'thread' })

export const worktreesChange = wireEvent<{ main: string }>('worktrees.change')

