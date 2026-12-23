import { Watch } from '@sand/web-client/web/contract'
import type { Wire } from '@sand/devices-contract'
import { folderFacts, type RowPart } from '@sand/threads-home/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Threads } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import { worktreesChange, worktreesList } from '../contract'

const BRANCH_COOLDOWN_MS = 30_000

const samePath = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()

export const branchPart = (ctx: Context, kit: Kit, wire: Wire, threads: Threads): RowPart => {
  const branches = folderFacts(ctx, threads, async ({ cwd, device }) => {
    const list = await wire.call(worktreesList, { cwd }, device)
    const found = list.find(worktree => samePath(worktree.path, cwd))
    return found && !samePath(found.path, found.main) ? found.branch : undefined
  }, BRANCH_COOLDOWN_MS)
  ctx.effect(() => wire.on(worktreesChange, (_, device) => branches.reload(device), { from: 'all' }))
  return {
    id: 'branch',
    order: 10,
    render: thread => <Watch source={() => branches.get(thread)}>{branch => (branch ? kit.branchMeta(branch) : null)}</Watch>,
  }
}
