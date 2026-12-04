import { registry } from '@sand/reactive'
import { derive } from '@vaakx-dev/vrui'

type Source = () => string | undefined

export const createPlaceholders = (fallback: () => string) => {
  const sources = registry<Source>()
  return {
    text: derive(() => sources.items.get().map(source => source()).findLast(Boolean) ?? fallback()),
    add: sources.add,
  }
}
