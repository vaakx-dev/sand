import { registry } from '@sand/reactive'
import type { ModelTarget, ModelTargets, TargetSource } from './contract'

export const modelTargets = (): ModelTargets => {
  const sources = registry<TargetSource>()
  return {
    source: sources.add,
    of: subject => sources.items.get().reduce<ModelTarget | undefined>((found, source) => found ?? source(subject), undefined),
  }
}
