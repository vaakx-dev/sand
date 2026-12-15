import type { EngineContext } from '../context'
import { turnChange } from '../contract'
import type { Owned } from '../owned'

export function observeExternalTurns(ctx: EngineContext, { stores, leases, announce }: Owned) {
  const { turns } = stores
  const snapshot = () => new Map(turns.foreign(leases.holder).map(row => [row.conversation, row]))
  let previous = snapshot()
  ctx.effect(() => announce.watch(info => previous.delete(info.session)))

  return () => {
    const next = snapshot()
    for (const [session, row] of next) {
      const before = previous.get(session)
      if (before?.id === row.id && before.status === row.status && before.waiting === row.waiting) continue
      const current = turns.current(session)
      if (current?.id === row.id) ctx.emit(turnChange, current, 'external')
    }
    for (const session of previous.keys()) {
      if (next.has(session)) continue
      const latest = turns.list(session, undefined, 1)[0]
      if (latest?.ended !== undefined) ctx.emit(turnChange, latest, 'external')
    }
    previous = next
  }
}
