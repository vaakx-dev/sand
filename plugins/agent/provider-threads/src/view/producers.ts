import type { UsageRecord } from '@sand/accounts/contract'
import type { Path } from './path'

export type TurnModel = (turn: string) => string | undefined

export interface Producers {
  get(id: string): string | undefined
}

const MODEL_LIMIT = 4096

export function cachedModels(lookup: TurnModel): TurnModel {
  const models = new Map<string, string>()
  return turn => {
    const cached = models.get(turn)
    if (cached) return cached
    const model = lookup(turn)
    if (!model) return undefined
    if (models.size >= MODEL_LIMIT) models.delete(models.keys().next().value!)
    models.set(turn, model)
    return model
  }
}

export const producers = (path: Path, turnModel: TurnModel): Producers => ({
  get(id) {
    const at = path.index.get(id)
    if (at === undefined) return undefined
    const entry = path.entries[at]!
    if (entry.turn) return turnModel(entry.turn)
    const next = path.entries[at + 1]
    if (entry.type === 'message' && next?.type === 'usage') return (next.data as UsageRecord).model
    return undefined
  },
})
