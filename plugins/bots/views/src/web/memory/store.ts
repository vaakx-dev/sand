import { botMemorySpace } from '@sand/bot-memory/contract'
import { wireHello } from '@sand/devices-contract'
import { memoryAct, memoryChangeWire, memoryHealth, memoryList, type EntryAction, type Health, type MemoryEntries, type MemoryRef } from '@sand/memory/contract'
import { collectScope, onTimeout, sig, type Sig } from '@vaakx-dev/vrui'
import type { BotsContext } from '../context'

const refOf = (bot: string): MemoryRef => ({ space: botMemorySpace, id: bot })

const slots = <T>(load: (bot: string) => void) => {
  const known = new Map<string, Sig<T | undefined>>()
  return {
    known,
    slot(bot: string) {
      const found = known.get(bot)
      if (found) return found
      const fresh = sig<T | undefined>(undefined)
      known.set(bot, fresh)
      load(bot)
      return fresh
    },
  }
}

export const botMemories = (ctx: BotsContext) => {
  let asked: string[] = []

  const keepHealth = (bot: string, found: Health | null) => healths.known.get(bot)?.set(found)
  const keepEntries = (bot: string, found: MemoryEntries) => {
    listed.known.get(bot)?.set(found)
    keepHealth(bot, found.health)
    return found
  }

  const flushHealth = () => {
    const bots = asked
    asked = []
    void ctx.wire.call(memoryHealth, { refs: bots.map(refOf) }).then(
      found => found.forEach(({ ref, health }) => keepHealth(ref.id, health)),
      error => ctx.report(error),
    )
  }
  const askHealth = (bot: string) => {
    if (!ctx.wire.ready()) return
    asked.push(bot)
    if (asked.length === 1) collectScope(() => onTimeout(flushHealth))
  }
  const loadEntries = (bot: string) => {
    if (!ctx.wire.ready()) return
    void ctx.wire.call(memoryList, refOf(bot)).then(
      found => keepEntries(bot, found),
      error => ctx.report(error),
    )
  }

  const healths = slots<Health | null>(askHealth)
  const listed = slots<MemoryEntries>(loadEntries)

  const reload = (bot: string) => (listed.known.has(bot) ? loadEntries(bot) : healths.known.has(bot) && askHealth(bot))

  ctx.on(wireHello, () => new Set([...healths.known.keys(), ...listed.known.keys()]).forEach(reload))
  ctx.effect(() => ctx.wire.on(memoryChangeWire, ([ref]) => ref.space === botMemorySpace && reload(ref.id)))

  return {
    entries: (bot: string) => listed.slot(bot).get(),
    health: (bot: string) => healths.slot(bot).get(),
    act: (bot: string, entry: string, action: EntryAction) => ctx.wire.call(memoryAct, { ...refOf(bot), entry, action }).then(found => keepEntries(bot, found)),
  }
}

export type Memories = ReturnType<typeof botMemories>
