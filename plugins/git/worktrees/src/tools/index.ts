import type { Effect, Tool, Tools } from '@sand/tools/contract'
import { bytes, joinDisposers, plural } from '@sand/util'
import { isWithin } from '@sand/util/fs'
import { resolve } from 'node:path'
import { z } from 'zod'
import type { RemoveCheck, WorktreeStatus } from '../contract'
import type { WorktreeDeps } from '../deps'
import { removeWorktree } from '../remove/remove'
import type { Survey } from '../status/survey'
import { unsaved } from '../status/unsaved'

const ACTIONS = ['list', 'remove'] as const

type Action = (typeof ACTIONS)[number]

const GROUP = 'worktrees'
const SIZE_WAIT_MS = 5_000

const EFFECTS: Record<Action, Effect> = {
  list: 'read',
  remove: 'delete',
}

const input = z.object({
  action: z.enum(ACTIONS).describe('list or remove'),
  path: z.string().optional().describe('Worktree folder from worktree list, for remove'),
  force: z
    .boolean()
    .optional()
    .describe('Remove even with uncommitted or unpushed work, which sand sets aside; only when the user said so, for remove'),
})

function saved(check: RemoveCheck) {
  const lost = unsaved(check)
  return lost ? `unsaved work: ${lost}` : 'nothing unsaved'
}

function facts(status: WorktreeStatus, size: number | undefined, cwd: string) {
  return [
    status.branch ? `branch ${status.branch}` : 'no branch',
    size === undefined ? 'size still counting' : bytes(size),
    status.ahead === undefined ? '' : `${plural(status.ahead, 'commit')} beyond ${status.base}`,
    saved(status.check),
    status.check.running ? 'a thread is working in it' : '',
    isWithin(cwd, status.path) ? 'you are in it' : '',
  ].filter(Boolean)
}

async function listWorktrees(survey: Survey, cwd: string) {
  const [statuses] = await Promise.all([survey.status(), Promise.race([survey.sizes(), Bun.sleep(SIZE_WAIT_MS)])])
  if (!statuses.length) return 'Sand has no worktrees on this PC.'
  const sized = statuses.map(status => ({ status, size: survey.known(status.path) }))
  sized.sort((a, b) => (b.size ?? -1) - (a.size ?? -1))
  return sized.map(({ status, size }) => `- ${status.path}: ${facts(status, size, cwd).join(' · ')}`).join('\n')
}

async function deleteWorktree(deps: WorktreeDeps, survey: Survey, cwd: string, path: string, force: boolean | undefined) {
  const folder = resolve(cwd, path)
  const size = survey.known(folder)
  const result = await removeWorktree(deps, { path: folder, force })
  if (result.removed) return `Removed ${folder}${size === undefined ? '' : `, freeing ${bytes(size)}`}.`
  if (result.check.running) return `Kept ${folder}. ${result.message}`
  return `Kept ${folder}. ${result.message} Commit and push that work first, or pass force: true if the user agreed.`
}

function worktreeTool(deps: WorktreeDeps, survey: Survey): Tool<typeof input> {
  return {
    name: 'worktree',
    description: 'List worktrees sand made on this PC with their size and unsaved work, or remove one to free disk space.',
    group: GROUP,
    input,
    needs: ['pc'],
    act: ({ action }) => ({ effect: EFFECTS[action] }),
    run({ action, path, force }, { cwd }) {
      if (action === 'list') return listWorktrees(survey, cwd)
      if (!path) throw new Error('remove requires path.')
      return deleteWorktree(deps, survey, cwd, path, force)
    },
  }
}

function registerTools(tools: Tools, deps: WorktreeDeps, survey: Survey) {
  return joinDisposers(
    tools.group({ name: GROUP, label: 'Worktrees', summary: 'list worktrees with their size and remove them', load: 'on-demand' }),
    tools.register(worktreeTool(deps, survey)),
  )
}

export { registerTools }
