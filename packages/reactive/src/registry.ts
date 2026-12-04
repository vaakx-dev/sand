import { byOrder } from '@sand/util'
import { sig } from '@vaakx-dev/vrui'
import type { Dispose } from 'drydock'

const arranged = <T>(arrange: (all: T[]) => T[]) => {
  const items = sig<T[]>([])
  return {
    items,
    add(item: T): Dispose {
      items.update(all => arrange([...all, item]))
      return () => items.update(all => all.filter(other => other !== item))
    },
  }
}

const registry = <T>() => arranged<T>(all => all)

const sortedRegistry = <T extends { order?: number }>() => arranged<T>(all => all.sort(byOrder))

type Registry<T> = ReturnType<typeof registry<T>>

export { registry, sortedRegistry, type Registry }
