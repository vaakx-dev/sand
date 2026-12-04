import { sortedRegistry } from '@sand/reactive'
import type { PlusEntry } from '../contract'

interface Ranked {
  entry: PlusEntry
  order: number
}

export const createPlus = () => {
  const ranked = sortedRegistry<Ranked>()
  const entries = ranked.items.map(all => all.map(({ entry }) => entry))

  const add = (entry: PlusEntry, order = 0) => {
    const remove = ranked.add({ entry, order })
    return () => {
      entry.open.set(false)
      remove()
    }
  }

  return { entries, add }
}

export type Plus = ReturnType<typeof createPlus>
