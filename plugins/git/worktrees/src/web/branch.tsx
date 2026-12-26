import { Watch } from '@sand/web-client/web/contract'
import type { Wire } from '@sand/devices-contract'
import { folderFacts, type RowPart } from '@sand/threads-home/contract'
import type { Kit } from '@sand/ui-kit/contract'
import type { Threads } from '@sand/web-client/contract'
import type { Context } from 'drydock'
import { worktreesChange, worktreesList } from '../contract'

const BRANCH_COOLDOWN_MS = 30_000

const pathKey = (path: string) => path.replace(/\\/g, '/').toLowerCase()

interface Lookup extends PromiseWithResolvers<string | undefined> {
  cwd: string
}

function branchLookup(wire: Wire) {
  const devices = new Map<string, Map<string, Lookup>>()

  async function load(device: string, pending: Map<string, Lookup>) {
    for (const [path, request] of pending) {
      try {
        const list = await wire.call(worktreesList, { cwd: request.cwd }, device)
        for (const tree of list) {
          const key = pathKey(tree.path)
          pending.get(key)?.resolve(key !== pathKey(tree.main) ? tree.branch : undefined)
          pending.delete(key)
        }
        pending.get(path)?.resolve(undefined)
      } catch (error) {
        request.reject(error)
      }
      pending.delete(path)
    }
    devices.delete(device)
  }

  return ({ cwd, device }: { cwd: string; device: string }) => {
    const pending = devices.get(device) ?? new Map<string, Lookup>()
    const path = pathKey(cwd)
    const current = pending.get(path)
    if (current) return current.promise
    const request = { cwd, ...Promise.withResolvers<string | undefined>() }
    pending.set(path, request)
    if (!devices.has(device)) {
      devices.set(device, pending)
      void load(device, pending)
    }
    return request.promise
  }
}

export const branchPart = (ctx: Context, kit: Kit, wire: Wire, threads: Threads): RowPart => {
  const branches = folderFacts(ctx, threads, branchLookup(wire), BRANCH_COOLDOWN_MS)
  ctx.effect(() => wire.on(worktreesChange, (_, device) => branches.reload(device), { from: 'all' }))
  return {
    id: 'branch',
    order: 10,
    render: thread => <Watch source={() => branches.get(thread)}>{branch => (branch ? kit.branchMeta(branch) : null)}</Watch>,
  }
}
