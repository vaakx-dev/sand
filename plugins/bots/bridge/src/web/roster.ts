import { botRoster, type BotRoster } from '@sand/bots/contract'
import { wireHello } from '@sand/devices-contract'
import { sig } from '@vaakx-dev/vrui'
import { botSubagentWire, botSubagents } from '../contract'
import type { BridgeWeb } from './context'

export const createRoster = (ctx: BridgeWeb) => {
  const bots = sig<BotRoster | undefined>(undefined)
  const starters = sig<Record<string, string>>({})
  let needed = false
  let loaded = false
  let stale = false
  let loading = false

  ctx.watch(botRoster, found => bots.set(found))
  const load = () => {
    if (loading || !ctx.wire.ready()) return
    loading = true
    void ctx.wire
      .call(botSubagents, {})
      .then(
        started => {
          loaded = true
          stale = false
          starters.set(started)
        },
        error => ctx.report(error),
      )
      .finally(() => {
        loading = false
      })
  }
  ctx.on(wireHello, () => {
    if (loaded) stale = true
    else if (needed) load()
  })
  ctx.effect(() => ctx.wire.on(botSubagentWire, ([subagent, bot]) => starters.update(current => ({ ...current, [subagent]: bot }))))

  return {
    list: () => bots.get()?.list() ?? [],
    find: (id: string) => bots.get()?.find(id),
    starterOf: (subagent: string) => {
      needed = true
      const found = starters.get()[subagent]
      if (!loaded || (stale && found === undefined)) load()
      return found
    },
  }
}

export type Roster = ReturnType<typeof createRoster>
