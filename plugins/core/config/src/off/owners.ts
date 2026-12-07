import { isRecord } from '@sand/util'
import type { Discovered } from '../find'

const serviceIds = (module: unknown) =>
  Object.values(isRecord(module) ? module : {}).flatMap(value =>
    isRecord(value) && value.kind === 'service' && typeof value.id === 'string' ? [value.id] : [],
  )

const declaredBy = async (contract: string | undefined) => {
  if (!contract) return []
  try {
    return serviceIds(await import(contract))
  } catch {
    return []
  }
}

export const serviceOwners = async (plugins: Iterable<Pick<Discovered, 'id' | 'contract'>>) => {
  const listed = [...plugins]
  const declared = await Promise.all(listed.map(({ contract }) => declaredBy(contract)))
  return new Map(listed.flatMap(({ id }, index) => declared[index]!.map(service => [service, id] as const)))
}
