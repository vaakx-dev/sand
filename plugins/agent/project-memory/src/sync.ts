import { isPcUnavailable, peers, type Peers } from '@sand/devices-contract'
import { memoryChange } from '@sand/memory/contract'
import { server } from '@sand/server/contract'
import { joinDisposers } from '@sand/util'
import type { Context } from 'drydock'
import { projectMemoryExchange, projectMemoryPut, projectMemorySpace, type Revision } from './contract'
import type { Replica } from './replica'

const syncAcrossPcs = (ctx: Context, replica: Replica) => {
  const exchange = async (linked: Peers, pc: string) => {
    const { revisions, wanted } = await linked.call(pc, projectMemoryExchange, { versions: await replica.versions() })
    await replica.take(revisions)
    if (wanted.length) await linked.call(pc, projectMemoryPut, { revisions: await replica.revisions(wanted) })
  }

  const reportFailure = (error: unknown) => {
    if (!isPcUnavailable(error)) ctx.report(error)
  }

  const round = (linked: Peers, pc: string) => exchange(linked, pc).catch(reportFailure)

  const roundAll = (linked: Peers) => Promise.all(linked.connected().map(pc => round(linked, pc)))

  const push = async (revisions: Revision[]) => {
    const linked = ctx.get(peers)
    if (!linked) return
    const outcomes = await linked.callEach(projectMemoryPut, { revisions })
    for (const outcome of outcomes) if (!outcome.ok) reportFailure(outcome.error)
  }

  ctx.on(memoryChange, ({ space, id }, { entries, origin }) => {
    if (space === projectMemorySpace && origin !== 'sync') void push(entries.map(entry => ({ project: id, entry }))).catch(error => ctx.report(error))
  })
  ctx.watch(server, found =>
    found
      ? joinDisposers(
          found.handle(projectMemoryExchange, ({ versions }) => replica.exchange(versions)),
          found.handle(projectMemoryPut, ({ revisions }) => replica.take(revisions)),
        )
      : undefined,
  )
  ctx.watch(peers, linked => {
    if (!linked) return
    void roundAll(linked)
    return linked.onOpen(pc => void round(linked, pc))
  })
}

export { syncAcrossPcs }
